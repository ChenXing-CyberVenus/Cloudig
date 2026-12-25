import { isDeepStrictEqual } from "node:util";
import { RECORD_TEXT_LIMITS, withinRecordTextLimit } from "../../core/records/text-limits.mts";
import { isJsonObject, type JsonObject } from "../../core/contracts/types.mts";

const text = (v: unknown) => typeof v === "string" && v.length ? v : undefined;
const obj = (v: unknown): JsonObject => isJsonObject(v) ? v : {};
const kinds = new Set(["system", "user", "assistant"]);

type Row = { id: string; raw: JsonObject; parent?: string };
const sourceParent = (raw: JsonObject) => text(raw["parentUuid"]) ??
  (raw["subtype"] === "compact_boundary" ? text(raw["logicalParentUuid"]) : undefined);

// A resumed transcript can repeat the same UUID with a different working
// directory, usage receipt or truncated history. Compare message evidence,
// not the session envelope. Different UUIDs are never deduplicated.
function sameMessage(a: JsonObject, b: JsonObject): boolean {
  const left = obj(a["message"]), right = obj(b["message"]);
  for (const field of ["sessionId", "agentId", "type", "subtype", "sourceToolAssistantUUID"]) {
    if (a[field] !== b[field]) return false;
  }
  for (const flag of ["isMeta", "isCompactSummary", "isSidechain", "isApiErrorMessage"]) {
    if ((a[flag] === true) !== (b[flag] === true)) return false;
  }
  return left["role"] === right["role"] && left["model"] === right["model"] && left["id"] === right["id"] &&
    isDeepStrictEqual(left["content"], right["content"]) && isDeepStrictEqual(a["content"], b["content"]);
}

function messageRow(raw: JsonObject, formal: Set<string>): JsonObject | undefined {
  const type = text(raw["type"]);
  if (type === "system" || ((!type || kinds.has(type)) && kinds.has(String(obj(raw["message"])["role"])))) return raw;
  const att = obj(raw["attachment"]);
  if (type !== "attachment" || att["type"] !== "queued_command" ||
      obj(att["origin"])["kind"] !== "human" || formal.has(String(att["source_uuid"]))) return;
  const prompt = att["prompt"];
  if (!text(prompt) && !Array.isArray(prompt)) return;
  return { ...raw, type: "user", message: { role: "user", content: prompt! } };
}

// Shared by the bounded local picker preview and the full transcript reader.
export function claudeCodeTitle(input: readonly JsonObject[], sessions: ReadonlySet<string>): string | undefined {
  if (sessions.size > 1) return;
  let custom: string | undefined, generated: string | undefined;
  for (const row of input) {
    if (row["type"] !== "custom-title" && row["type"] !== "ai-title") continue;
    if (sessions.size && row["sessionId"] && !sessions.has(String(row["sessionId"]))) continue;
    if (row["type"] === "custom-title") custom = text(row["customTitle"])?.trim();
    else generated = text(row["aiTitle"])?.trim();
  }
  return custom || generated;
}

export function claudeTranscript(input: JsonObject[]) {
  const known = new Map<string, Row>(), links = new Map<string, string | undefined>();
  const formal = new Set<string>(), sessions = new Set<string>();
  const limits = new Map<string, number>();
  const count = (code: string) => limits.set(code, (limits.get(code) ?? 0) + 1);
  for (const r of input) {
    if (!kinds.has(String(r["type"])) && (r["type"] || !obj(r["message"])["role"])) continue;
    const id = text(r["uuid"]), session = text(r["sessionId"]);
    if (id) formal.add(id);
    if (session) sessions.add(session);
  }
  let title = claudeCodeTitle(input, sessions);
  if (title && !withinRecordTextLimit(title, RECORD_TEXT_LIMITS.title)) {
    count("claude_code_title_too_long");
    title = undefined;
  }
  for (const [i, row] of input.entries()) {
    const type = row["type"], uuid = text(row["uuid"]);
    const raw = messageRow(row, formal);
    if (!raw) {
      // Non-message events may be real links in the parent chain. Do not copy
      // request blobs, environment snapshots, hook output or source files.
      if (uuid && !links.has(uuid)) links.set(uuid, sourceParent(row));
      if (type === "attachment") count("claude_code_context_omitted");
      if (typeof type === "string" && /^(?:api-request(?:-|$)|tools-used$)/u.test(type)) count("claude_code_telemetry_omitted");
      continue;
    }
    const id = uuid ?? "cc-row-" + (i + 1);
    const previous = known.get(id);
    if (previous) {
      if (!sameMessage(previous.raw, raw)) throw new TypeError("Claude Code 消息编号冲突，保留原件 / Conflicting message ID");
      if (previous.parent !== sourceParent(raw)) count("claude_code_replayed_parent");
      continue;
    }
    const parent = sourceParent(raw);
    known.set(id, { id, raw, ...(parent ? { parent } : {}) });
    links.set(id, parent);
    if (raw["toolUseResult"] !== undefined) count("claude_code_tool_metadata_omitted");
  }

  // Only emitted messages can own a child. Bridge omitted events by following
  // recorded links; never adopt an adjacent line merely because it came first.
  function project(rows: Row[]) {
    const kept = new Set(rows.map(r => r.id));
    for (const row of rows) {
      let p = row.parent;
      const path = new Set<string>();
      while (p && !kept.has(p) && links.has(p) && !path.has(p)) {
        path.add(p);
        p = links.get(p);
      }
      if (p && (!kept.has(p) || p === row.id)) {
        count("claude_code_parent_unavailable");
        p = undefined;
      }
      if (p) row.parent = p;
      else delete row.parent;
    }
    orderParallelResults(rows);
    return [...limits].map(([code, n]) => ({ code, detail: String(n) }));
  }
  return { rows: [...known.values()], title, project };
}

function block(row: Row, kind: string) {
  const content = obj(row.raw["message"])["content"];
  if (!Array.isArray(content) || content.length !== 1) return;
  const b = obj(content[0]);
  return b["type"] === kind ? b : undefined;
}

// Claude Code stores parallel tool returns as children of their respective
// calls. That edge is already represented by tool.call. A complete group
// from the same assistant message is one reading sequence, not alternatives.
function orderParallelResults(rows: Row[]) {
  for (let i = 0; i < rows.length; i++) {
    const first = rows[i]!, msg = text(obj(first.raw["message"])["id"]);
    if (!msg || !block(first, "tool_use")) continue;
    const pending = new Map<string, string>();
    let j = i, calls = 0;
    for (; j < rows.length && (j === i || pending.size); j++) {
      const row = rows[j]!, prior = rows[j - 1]?.id;
      // Streaming can insert a new call after one sibling has already returned.
      const call = text(block(row, "tool_use")?.["id"]);
      if (call && obj(row.raw["message"])["id"] === msg && (j === i || row.parent === prior)) {
        if (pending.has(call)) break;
        pending.set(call, row.id);
        calls++;
        continue;
      }
      if (row.raw["isMeta"] === true && row.parent === prior && !block(row, "tool_result")) continue;
      const result = text(block(row, "tool_result")?.["tool_use_id"]);
      if (!result || !pending.has(result) || pending.get(result) !== row.parent ||
          (row.raw["sourceToolAssistantUUID"] && row.raw["sourceToolAssistantUUID"] !== row.parent)) break;
      pending.delete(result);
    }
    if (calls > 1 && !pending.size) {
      for (let k = i + 1; k < j; k++) rows[k]!.parent = rows[k - 1]!.id;
    }
    if (j > i) i = j - 1;
  }
}
