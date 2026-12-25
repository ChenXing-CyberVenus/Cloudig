import { createHash } from "node:crypto";
import type { JsonObject, JsonValue } from "../../core/contracts/types.mts";
import type { AdapterManifest, SourceMessageFacts } from "../../app/parser/adapter.mts";
import type { CapturedSourceTime, ExtractedRecord } from "../../app/parser/record-source.mts";
import { list, object, text, metadataResource, officialSelector } from "./official-record.mts";
import { base64Chunks } from "./embedded-data.mts";

export type SessionPlatform = "dsh" | "antigravity";
export type SessionSource = { file: string; bytes: number; sha256: string };
export type SessionInputs = {
  sessionId?: string;
  title?: string;
  selfName?: string;
  child?: boolean;
  toolSteps?: ReadonlyMap<
    number,
    { calls?: { id: string; name: string }[]; result?: { id: string; name: string } }
  >;
  stepOutputs?: ReadonlyMap<number, string>;
  readOutput?: (key: string) => Promise<Buffer>;
  missingChildren?: readonly string[];
  stepMedia?: ReadonlyMap<number, { name: string; mime: string; key: string }[]>;
  loadAsset?: (key: string, mime: string, name?: string) => Promise<Buffer | undefined>;
};

function manifest(platform: SessionPlatform): AdapterManifest {
  const id = platform + "-session";
  return {
    id,
    family: platform,
    version: platform==="antigravity"?"1.0.1":"1.0.0",
    target: "cloudig/conversation/1.0.3",
    update_from: platform==="antigravity"?[{adapter:id,version:"1.0.0",action:"reparse_source"}]:[],
    routes: (["jsonl", "zip-container"] as const).map((format) => ({
      format,
      platform,
      payload: id,
      profile: "container",
    })),
  };
}
export const sessionAdapters = { dsh: manifest("dsh"), antigravity: manifest("antigravity") };
export function isDshHeader(r: JsonObject): boolean {
  return (
    r["type"] === "session" &&
    r["version"] === 4 &&
    typeof r["id"] === "string" &&
    (typeof r["createdAt"] === "number" || typeof r["createdAt"] === "string") &&
    typeof r["delegationDepth"] === "number"
  );
}
export function isAntigravityStep(r: JsonObject): boolean {
  return (
    Number.isSafeInteger(r["step_index"]) &&
    typeof r["source"] === "string" &&
    typeof r["type"] === "string" &&
    typeof r["status"] === "string" &&
    typeof r["created_at"] === "string"
  );
}
const time = (value: unknown) => {
  if (typeof value !== "number" && typeof value !== "string") return undefined;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) ? date.toISOString() : undefined;
};
const markdown = (s: string): JsonObject => ({ type: "markdown", text: s });
const tools = (
  kind: "call" | "result" | "activity",
  title: string,
  call?: string,
  data: JsonObject = {},
): JsonObject => ({ type: "tool", kind, title, ...(call ? { call } : {}), ...data });
// The native envelope distinguishes the request from device context and settings.
export function antigravityRequest(value: string): { body: string; context?: string } {
  const match = /^\s*<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>([\s\S]*)$/u.exec(value);
  if (!match || (match[2]!.trim() && !/^<(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>/u.test(match[2]!.trim())))
    return { body: value };
  return { body: match[1]!, ...(match[2]!.trim() ? { context: match[2]!.trim() } : {}) };
}
const previewTitle = (s: string) => s.trim().split(/\r?\n/u)[0]!.slice(0, 120);

export async function extractSession(
  platform: SessionPlatform,
  rows: AsyncIterable<JsonObject>,
  source: SessionSource,
  format: "jsonl" | "zip-container",
  context: SessionInputs = {},
  captured?: CapturedSourceTime,
): Promise<ExtractedRecord> {
  const messages: JsonObject[] = [],
    facts: SourceMessageFacts[] = [],
    resources: JsonObject[] = [],
    limitations: JsonObject[] = [];
  const ids = new Set<string>(),
    assets = new Map<string, string>(),
    models = new Set<string>();
  let title = context.title,
    firstPrompt: string | undefined,
    sessionId = context.sessionId,
    created: string | undefined;
  let self = context.child && sessionId ? "agent-thread:" + sessionId : undefined;
  const add = (
    id: string,
    role: string,
    content: JsonObject[],
    timestamp: string | undefined,
    who: Pick<SourceMessageFacts, "name" | "sourceId" | "model"> = {},
  ) => {
    if (!content.length) return;
    if (ids.has(id)) throw new TypeError("Duplicate Agent message identity");
    ids.add(id);
    const parent = facts.at(-1)?.id;
    messages.push({ id, role, ...(parent ? { parent } : {}), ...(timestamp ? { timestamp } : {}), content });
    facts.push({ id, role, ...(parent ? { parent } : {}), ...who });
    if (who.model) models.add(who.model);
  };
  async function asset(
    key: string,
    mime: string,
    name?: string,
    expectedBytes?: number,
    provided?: Buffer,
  ): Promise<JsonObject> {
    let rid = assets.get(key);
    const kind = mime.startsWith("image/")
      ? "image"
      : mime.startsWith("audio/")
        ? "audio"
        : mime.startsWith("video/")
          ? "video"
          : "file";
    if (!rid) {
      rid = metadataResource(resources, {
        kind,
        mime,
        ...(name ? { name } : {}),
        ...(Number.isSafeInteger(expectedBytes) ? { bytes: expectedBytes! } : {}),
      });
      const r = resources.at(-1)!;
      assets.set(key, rid);
      const data = provided ?? (await context.loadAsset?.(key, mime, name));
      if (data) {
        const hash = createHash("sha256").update(data).digest("hex");
        if (
          (key.startsWith("sha256:") && key !== "sha256:" + hash) ||
          (expectedBytes !== undefined && data.length !== expectedBytes)
        )
          throw new TypeError("Agent attachment fingerprint mismatch");
        Object.assign(r, {
          availability: "embedded",
          bytes: data.length,
          sha256: hash,
          ...(data.length ? { data_base64: base64Chunks(data) } : {}),
        });
      }
    }
    return kind === "image"
      ? { type: "image", resource: rid, ...(name ? { alt: name } : {}) }
      : { type: "attachment", resource: rid, ...(name ? { text: name } : {}) };
  }
  async function dshBlocks(value: JsonValue | undefined): Promise<JsonObject[]> {
    if (typeof value === "string") return value ? [markdown(value)] : [];
    const blocks: JsonObject[] = [];
    for (const raw of list(value)) {
      const p = object(raw),
        s = text(p["text"]);
      if (p["type"] === "text" && s) blocks.push(markdown(s));
      else if (p["type"] === "reasoning" && s) blocks.push({ type: "reasoning", text: s });
      else if (p["type"] === "tool-call" && text(p["name"]))
        blocks.push(tools("call", String(p["name"]), text(p["id"]), { input: p["arguments"] ?? null }));
      else if (p["attachment"]) {
        const att = object(p["attachment"]),
          key = text(att["attachmentId"]);
        if (key)
          blocks.push(
            await asset(
              key,
              text(att["mediaType"]) ?? "application/octet-stream",
              text(att["name"]),
              typeof att["bytes"] === "number" ? att["bytes"] : undefined,
            ),
          );
      }
    }
    return blocks;
  }
  // A committed assistant message and tool/call may encode the same call in either order.
  // Resolve mirrors by call ID in this session, retaining the original content order.
  const mirrored = new Set<string>(),
    standalones = new Map<string, { id: string }>();
  const callNames = new Map<string, string>(),
    seenRows = new Set<number>();
  let ordinal = 0;
  for await (const row of rows) {
    if (platform === "dsh") {
      if (ordinal++ === 0) {
        if (!isDshHeader(row)) throw new TypeError("Unsupported DSH session header");
        if (sessionId && row["id"] !== sessionId) throw new TypeError("DSH session ID disagrees with its member");
        sessionId = String(row["id"]);
        created = time(row["createdAt"]);
        if (row["origin"] === "subagent") self = "agent-thread:" + sessionId;
        continue;
      }
      if (!Number.isSafeInteger(row["seq"]) || seenRows.has(Number(row["seq"])))
        throw new TypeError("Invalid DSH event sequence");
      seenRows.add(Number(row["seq"]));
      const data = object(row["data"]),
        msg = object(data["message"]),
        origin = object(msg["source"]),
        id = "event-" + String(row["seq"]),
        at = time(row["time"]);
      if (row["type"] === "session/title") {
        title = text(data["title"]) ?? title;
        continue;
      }
      if (row["type"] === "user/message") {
        const sender = object(data["source"]),
          kind = text(sender["kind"]),
          thread = text(sender["senderSessionId"]);
        const role = kind === "user" ? "user" : thread ? "assistant" : "system";
        const blocks = await dshBlocks(data["content"]);
        if (kind === "subagent-settled") {
          const boundary = blocks.findIndex(
            (b) => b["type"] === "markdown" && b["text"] === "Its closing message:",
          );
          if (boundary >= 0 && thread && text(sender["summary"]) === blocks[0]?.["text"]) {
            add(id, "system", blocks.slice(0, boundary), at);
            add(id + "-reply", "assistant", blocks.slice(boundary + 1), at, {
              sourceId: "agent-thread:" + thread,
            });
          } else add(id, "system", blocks, at);
          continue;
        }
        if (role === "user") firstPrompt ??= text(blocks.find((b) => b["type"] === "markdown")?.["text"]);
        add(id, role, blocks, at, thread ? { sourceId: "agent-thread:" + thread } : {});
        continue;
      }
      if (row["type"] === "system/message" || row["type"] === "developer/message") {
        add(id, "system", await dshBlocks(msg["content"] ?? data["content"]), at);
        continue;
      }
      if (row["type"] === "assistant/message") {
        const blocks = await dshBlocks(msg["content"]);
        for (const b of blocks)
          if (b["type"] === "tool" && text(b["call"])) {
            mirrored.add(String(b["call"]));
            callNames.set(String(b["call"]), String(b["title"]));
          }
        const model = text(origin["model"]);
        add(id, "assistant", blocks, at, {
          ...(model ? { model } : {}),
          ...(self ? { sourceId: self } : {}),
        });
        continue;
      }
      if (row["type"] === "tool/call") {
        const call = text(data["callId"]),
          name = text(data["name"]) ?? "Tool";
        if (call) {
          callNames.set(call, name);
          if (mirrored.has(call)) continue;
          standalones.set(call, { id });
        }
        add(
          id,
          "assistant",
          [tools("call", name, call, { input: data["arguments"] ?? null })],
          at,
          self ? { sourceId: self } : {},
        );
        continue;
      }
      if (row["type"] === "tool/result") {
        const call = text(msg["toolCallId"]),
          name = (call && callNames.get(call)) || text(msg["name"]) || "Tool";
        const blocks = await dshBlocks(msg["content"]);
        const output = blocks
          .filter((b) => b["type"] === "markdown")
          .map((b) => b["text"])
          .join("\n");
        add(
          id,
          "tool",
          [
            tools("result", name, call, {
              output,
              ...(typeof msg["isError"] === "boolean" ? { success: !msg["isError"] } : {}),
            }),
            ...blocks.filter((b) => b["type"] !== "markdown"),
          ],
          at,
          { name },
        );
      }
    } else {
      if (!isAntigravityStep(row)) throw new TypeError("Invalid Antigravity transcript step");
      const idx = Number(row["step_index"]);
      if (seenRows.has(idx)) throw new TypeError("Duplicate Antigravity step");
      seenRows.add(idx);
      const id = "step-" + idx,
        at = time(row["created_at"]),
        s = text(row["content"]),
        model = text(row["model"]),
        db = context.toolSteps?.get(idx);
      const blocks: JsonObject[] = [],
        calls = list(row["tool_calls"]).map(object);
      if (text(row["thinking"])) blocks.push({ type: "reasoning", text: row["thinking"]! });
      const role =
        row["source"] === "USER_EXPLICIT"
          ? "user"
          : row["source"] === "SYSTEM" || row["type"] === "SYSTEM_MESSAGE"
            ? "system"
            : row["type"] === "GENERIC" || !!db?.result
              ? "tool"
              : row["source"] === "MODEL"
                ? "assistant"
                : "system";
      const request = role === "user" && s ? antigravityRequest(s) : undefined;
      if (request) firstPrompt ??= request.body;
      if (s && role !== "tool" && (request?.body ?? s)) blocks.push(markdown(request?.body ?? s));
      if (role === "tool")
        blocks.push(
          tools(db?.result ? "result" : "activity", db?.result?.name ?? "Antigravity", db?.result?.id, {
            ...(s ? { output: s } : {}),
          }),
        );
      for (const [i, call] of calls.entries()) {
        const ev = db?.calls?.[i],
          name = text(call["name"]) ?? "Tool";
        blocks.push(tools("call", name, ev?.name === name ? ev.id : undefined, { input: call["args"] ?? null }));
      }
      const outputKey = context.stepOutputs?.get(idx);
      if (outputKey && context.readOutput) {
        const data = await context.readOutput(outputKey);
        if (data.length && !s?.includes(data.toString("utf8").trim())) {
          const attachment = await asset(outputKey, "text/plain", "output.txt", data.length, data);
          const result = blocks.find((block) => block["type"] === "tool" && block["kind"] !== "call");
          if (result) result["output_resource"] = attachment["resource"]!;
          else blocks.push(attachment);
        }
      }
      for (const file of context.stepMedia?.get(idx) ?? [])
        blocks.push(await asset(file.key, file.mime, file.name));
      if (list(row["truncated_fields"]).length)
        limitations.push({
          code: "source_fields_truncated",
          ...(blocks.length ? { at: "/messages/items/" + messages.length } : {}),
          detail: list(row["truncated_fields"]).join(", "),
        });
      add(
        id,
        role,
        blocks,
        at,
        role === "assistant"
          ? { ...(model ? { model } : {}), ...(self ? { sourceId: self, ...(context.selfName ? { name: context.selfName } : {}) } : {}) }
          : role === "tool" && db?.result
            ? { name: db.result.name }
            : {},
      );
      if (request?.context) add(id + "-context", "system", [markdown(request.context)], at);
    }
  }
  for (const child of context.missingChildren ?? [])
    limitations.push({ code: "missing_subagent_transcript", detail: child });
  const drops = new Set([...standalones].filter(([call]) => mirrored.has(call)).map(([, v]) => v.id));
  const keep = messages.map((m, i) => ({ m, f: facts[i]! })).filter(({ m }) => !drops.has(String(m["id"])));
  for (const [i, { m, f }] of keep.entries()) {
    const parent = keep[i - 1]?.f.id;
    delete m["parent"];
    const copy = { ...f };
    delete copy.parent;
    if (parent) {
      m["parent"] = parent;
      copy.parent = parent;
    }
    keep[i]!.f = copy;
  }
  const dates = keep.flatMap(({ m }) => text(m["timestamp"]) ?? []).sort();
  const nativeTitle = title ?? (firstPrompt ? previewTitle(firstPrompt) : undefined);
  if (!keep.length) limitations.push({ code: "source_no_message_content" });
  return {
    parsed: {
      adapter: sessionAdapters[platform],
      sourceFingerprint: { bytes: source.bytes, sha256: source.sha256 },
      systemLogErrors: [],
      draft: {
        platform,
        source: {
          ...source,
          format,
          ...(sessionId
            ? { locator: format === "zip-container" ? officialSelector(platform, sessionId) : sessionId }
            : {}),
          ...(created ? { conversation_created_at: created } : {}),
        },
        ...(nativeTitle ? { title: nativeTitle } : {}),
        messages: keep.map((v) => v.m),
        ...(models.size ? { models: [...models] } : {}),
        ...(dates.length ? { message_time: { start: dates[0]!, end: dates.at(-1)! } } : {}),
        ...(resources.length ? { resources } : {}),
        ...(limitations.length ? { limitations } : {}),
      },
    },
    facts: {
      messages: keep.map((v) => v.f),
      ...(nativeTitle &&
      format === "jsonl" &&
      /^(?:session\.v4|transcript(?:_full)?)(?: \(\d+\))?\.jsonl(?:\.zstd?)?$/iu.test(source.file)
        ? { genericFilename: true }
        : {}),
      ...(captured ? { captured } : {}),
    },
  };
}
