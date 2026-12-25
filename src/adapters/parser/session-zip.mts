import path from "node:path";
import { Readable } from "node:stream";
import { writeOwnedStagingFile } from "../storage/stream.mts";
import { mkdtemp, rm } from "node:fs/promises";
import { object, text, officialSelector } from "./official-record.mts";
import {
  extractSession,
  antigravityRequest,
  isDshHeader,
  isAntigravityStep,
  type SessionPlatform,
  type SessionInputs,
  type SessionSource,
} from "./agent-session.mts";
import type { JsonObject } from "../../core/contracts/types.mts";
import { streamAgentJsonl } from "./agent-jsonl-stream.mts";
import type { OfficialZip } from "./official-zip.mts";
import { antigravityToolSteps } from "./antigravity-steps.mts";
import type { CapturedSourceTime } from "../../app/parser/record-source.mts";

const agEntry = /^brain\/([\w-]+)\/\.system_generated\/logs\/transcript(_full)?\.jsonl$/u;
const dshLog = /^(?:subagents\/[\w-]+\/)*session\.v4\.jsonl$/u;
export function agentZipLayout(names: string[]): { platform: SessionPlatform; jsonEntries: string[] } | undefined {
  const dsh = names.filter((n) => dshLog.test(n)),
    ag = names.filter((n) => agEntry.test(n));
  if (ag.length && dsh.length) throw new TypeError("ZIP contains multiple Agent formats");
  if (dsh.includes("session.v4.jsonl"))
    return {
      platform: "dsh",
      jsonEntries: dsh.sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b)),
    };
  if (!ag.length) return;
  const selected = new Map<string, string>();
  for (const n of ag) {
    const match = agEntry.exec(n)!;
    if (!selected.has(match[1]!) || match[2]) selected.set(match[1]!, n);
  }
  return { platform: "antigravity", jsonEntries: [...selected.values()].sort() };
}
async function* values(file: string, signal?: AbortSignal) {
  for await (const { value } of streamAgentJsonl(file, signal ? { signal } : {})) yield value;
}
export async function summarizeSessionMember(
  platform: SessionPlatform,
  file: string,
  entry: string,
  ordinal: number,
  bytes: number,
  hash: string,
  signal?: AbortSignal,
): Promise<JsonObject> {
  let id = platform === "antigravity" ? agEntry.exec(entry)?.[1] : undefined,
    title: string | undefined,
    prompt: string | undefined,
    created: string | undefined,
    updated: string | undefined,
    count = 0,
    records = 0;
  for await (const row of values(file, signal)) {
    if (platform === "dsh") {
      if (records++ === 0) {
        if (!isDshHeader(row)) throw new TypeError("Invalid DSH ZIP member");
        id = String(row["id"]);
        const parent = entry.split("/").at(-2);
        if (parent && (parent !== id || row["origin"] !== "subagent"))
          throw new TypeError("DSH member identity mismatch");
        const headerDate = new Date(row["createdAt"] as string | number);
        created = Number.isFinite(+headerDate) ? headerDate.toISOString() : undefined;
        continue;
      }
      const d = object(row["data"]);
      if (row["type"] === "session/title") title = text(d["title"]) ?? title;
      if (row["type"] === "user/message" && object(d["source"])["kind"] === "user" && Array.isArray(d["content"]))
        prompt ??= text(object(d["content"][0])["text"]);
      if (
        ["user/message", "assistant/message", "system/message", "developer/message", "tool/result"].includes(
          String(row["type"]),
        )
      )
        count++;
    } else {
      if (!isAntigravityStep(row)) throw new TypeError("Invalid Antigravity ZIP member");
      if (row["type"] === "USER_INPUT") prompt ??= antigravityRequest(text(row["content"]) ?? "").body;
      if (row["content"] || row["thinking"] || row["tool_calls"]) count++;
      records++;
    }
    const at = row["created_at"] ?? row["time"];
    if (typeof at === "number" || typeof at === "string") {
      const date = new Date(at);
      if (Number.isFinite(date.valueOf())) {
        const iso = date.toISOString();
        created ??= iso;
        updated = iso;
      }
    }
  }
  if (!id || !records) throw new TypeError("Missing Agent session header");
  return {
    schema: "cloudig/container-record/1.0.0",
    selector: officialSelector(platform, id),
    ordinal,
    offset: 0,
    length: bytes,
    item_sha256: hash,
    title: (title ?? prompt?.trim().split(/\r?\n/u)[0]?.slice(0, 120)) || id,
    messages: count,
    ...(created && Number.isFinite(Date.parse(created)) ? { created_at: new Date(created).toISOString() } : {}),
    ...(updated ? { updated_at: updated } : {}),
  };
}
const mediaTypes: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  mp4: "video/mp4",
  webm: "video/webm",
  pdf: "application/pdf",
  txt: "text/plain",
};
const imageTypes: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
};
export async function extractSessionMember(
  platform: SessionPlatform,
  zip: OfficialZip,
  file: string,
  entry: string,
  source: SessionSource,
  title: string,
  captured: CapturedSourceTime | undefined,
  signal?: AbortSignal,
) {
  const sessionId = platform === "antigravity" ? agEntry.exec(entry)![1] : entry.split("/").at(-2);
  const context: SessionInputs = { ...(sessionId ? { sessionId } : {}), title };
  let staging: string | undefined;
  try {
    if (platform === "dsh") {
      context.loadAsset = async (key, mime, leaf) => {
        const digest = /^sha256:([0-9a-f]{64})$/u.exec(key)?.[1];
        if (!digest) return;
        const clean = (leaf ?? "file").replace(/[\\/\u0000-\u001f\u007f]/gu, "_");
        const paths = [
          ...(imageTypes[mime] ? [`media/${key}.${imageTypes[mime]}`] : []),
          `files/${digest.slice(0, 2)}/${digest}/${!clean || clean === "." || clean === ".." ? "file" : clean}`,
        ];
        const name = paths.find((n) => zip.entries.has(n));
        return name ? zip.bytes(name, signal) : undefined;
      };
    } else {
      const base = `brain/${sessionId}/.system_generated/`,
        dbName = `conversations/${sessionId}.db`;
      if (zip.entries.has(dbName)) {
        staging = await mkdtemp(path.join(path.dirname(file), "ag-"));
        const dbFile = path.join(staging, "steps.db");
        await writeOwnedStagingFile(Readable.from(zip.chunks(dbName, signal)), dbFile, {
          durable: false,
          ...(signal ? { signal } : {}),
        });
        context.toolSteps = antigravityToolSteps(path.toNamespacedPath(dbFile), sessionId!);
      }
      const outputs = new Map<number, string>();
      const media = new Map<number, { key: string; name: string; mime: string }[]>();
      for (const name of zip.entries.keys()) {
        if (!name.startsWith(base + "steps/")) continue;
        const output = /^steps\/(\d+)\/output\.txt$/u.exec(name.slice(base.length));
        if (output) {
          outputs.set(Number(output[1]), name);
          continue;
        }
        const m = /^steps\/(\d+)\/(media_[\w.-]+)$/iu.exec(name.slice(base.length));
        if (!m) continue;
        const idx = Number(m[1]);
        const images = media.get(idx) ?? [];
        images.push({
          key: name,
          name: m[2]!,
          mime: mediaTypes[path.posix.extname(m[2]!).slice(1).toLowerCase()] ?? "application/octet-stream",
        });
        media.set(idx, images);
      }
      context.stepOutputs = outputs;
      context.readOutput = (key) => zip.bytes(key, signal);
      context.stepMedia = media;
      context.loadAsset = (key) => zip.bytes(key, signal);
      for (const key of zip.entries.keys())
        if (/^brain\/[\w-]+\/\.system_generated\/subagents\/[\w-]+\.json$/u.test(key)) {
          const descriptor = object(await zip.metadata(key, signal));
          const childId = text(descriptor["conversationId"]);
          if (
            key.startsWith(base + "subagents/") &&
            childId &&
            ![...zip.entries.keys()].some((p) => agEntry.exec(p)?.[1] === childId)
          )
            context.missingChildren = [...(context.missingChildren ?? []), childId];
          if (descriptor["conversationId"] === sessionId) {
            context.child = true;
            const name = text(object(descriptor["subagentDescriptor"])["typeName"]);
            if (name) context.selfName = name;
          }
        }
    }
    return await extractSession(platform, values(file, signal), source, "zip-container", context, captured);
  } finally {
    if (staging) await rm(staging, { recursive: true, force: true });
  }
}
