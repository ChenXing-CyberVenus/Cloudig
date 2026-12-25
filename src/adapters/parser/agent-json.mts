// The source-specific wire formats are intentionally parsed as untrusted JSON.
// Their optional fields are normalized into the typed Conversation boundary at
// `fromMessages`; keep this adapter's probing code permissive rather than
// duplicating a second schema type for every vendor's event envelope.
// @ts-nocheck
import { embeddedBase64DataUrl, inferImageMime } from "./embedded-data.mts";
import { isDeepStrictEqual } from "node:util";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { extractSession, isDshHeader, isAntigravityStep, sessionAdapters } from "./agent-session.mts";
import { streamAgentJsonl } from "./agent-jsonl-stream.mts";
import { claudeTranscript } from "./claude-code-transcript.mts";
import { kimiCodeMessages } from "./kimi-code.mts";
import { planCodexChain, codexChainRecords } from "./codex-storage-chain.mts";
import { CodexVisualizations } from "./codex-visualize.mts";
import type { JsonObject, JsonValue } from "../../core/contracts/types.mts";
import { isJsonObject } from "../../core/contracts/types.mts";
import type { AdapterManifest, SourceMessageFacts } from "../../app/parser/adapter.mts";
import type { CapturedSourceTime, ExtractedRecord } from "../../app/parser/record-source.mts";

/**
 * Agent-tool exports are one logical conversation per JSON/JSONL source in
 * V1.0.4.  The detector is deliberately structural: a filename is never
 * enough to select an adapter.  This module only projects source facts into
 * the existing Conversation draft; it does not create a second Reader model.
 */
export type AgentFamily = "cline-api" | "cline-ui" | "sillytavern" | "kimi-code" | "claude-code" | "codex" | "dsh" | "antigravity";

type AgentProbe = Readonly<{ family: AgentFamily; format: "json" | "jsonl"; platform: string; payload: string; adapter: AdapterManifest }>;

const manifests: Readonly<Record<AgentFamily, AdapterManifest>> = {
  ...sessionAdapters,
  "cline-api": { id: "cline-api-json", version: "1.0.3", family: "cline", routes: [{ format: "json", platform: "cline", payload: "cline-api-json", profile: "container" }], target: "cloudig/conversation/1.0.0", update_from: ["1.0.0", "1.0.1", "1.0.2"].map(version=>({adapter:"cline-api-json",version,action:"reparse_source" as const})) },
  "cline-ui": { id: "cline-ui-messages-json", version: "1.0.3", family: "cline", routes: [{ format: "json", platform: "cline", payload: "cline-ui-messages-json", profile: "container" }], target: "cloudig/conversation/1.0.0", update_from: ["1.0.0", "1.0.1", "1.0.2"].map(version=>({adapter:"cline-ui-messages-json",version,action:"reparse_source" as const})) },
  sillytavern: { id: "sillytavern-message-jsonl", version: "1.0.3", family: "sillytavern", routes: [{ format: "jsonl", platform: "sillytavern", payload: "sillytavern-message-jsonl", profile: "container" }], target: "cloudig/conversation/1.0.0", update_from: ["1.0.0", "1.0.1", "1.0.2"].map(version=>({adapter:"sillytavern-message-jsonl",version,action:"reparse_source" as const})) },
  "kimi-code": { id: "kimi-code-wire-jsonl", version: "1.0.6", family: "kimi-code", routes: [{ format: "jsonl", platform: "kimi-code", payload: "kimi-code-wire-jsonl", profile: "container" }], target: "cloudig/conversation/1.0.0", update_from: ["1.0.0", "1.0.1", "1.0.2", "1.0.3", "1.0.4", "1.0.5"].map(version=>({adapter:"kimi-code-wire-jsonl",version,action:"reparse_source" as const})) },
  "claude-code": { id: "claude-code-session-jsonl", version: "1.0.5", family: "claude-code", routes: [{ format: "jsonl", platform: "claude-code", payload: "claude-code-session-jsonl", profile: "container" }], target: "cloudig/conversation/1.0.0", update_from: ["1.0.0", "1.0.1", "1.0.2", "1.0.3", "1.0.4"].map(version=>({adapter:"claude-code-session-jsonl",version,action:"reparse_source" as const})) },
  codex: { id: "codex-rollout-jsonl", version: "1.0.11", family: "codex", routes: [{ format: "jsonl", platform: "codex", payload: "codex-rollout-jsonl", profile: "container" }], target: "cloudig/conversation/1.0.0", update_from: ["1.0.0", "1.0.1", "1.0.2", "1.0.3", "1.0.4", "1.0.5", "1.0.6", "1.0.7", "1.0.8", "1.0.9", "1.0.10"].map(version=>({adapter:"codex-rollout-jsonl",version,action:"reparse_source" as const})) }
};

const object = (value: unknown): JsonObject => isJsonObject(value) ? value : {};
const list = (value: unknown): JsonValue[] => Array.isArray(value) ? value : [];
const text = (value: unknown): string | undefined => typeof value === "string" && value.length > 0 ? value : undefined;
const finiteTime = (value: unknown): string | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(value < 10_000_000_000 ? value * 1000 : value);
    return Number.isFinite(date.valueOf()) ? date.toISOString() : undefined;
  }
  if (typeof value === "string" && value.trim()) { const date = new Date(value); return Number.isFinite(date.valueOf()) ? date.toISOString() : undefined; }
  return undefined;
};
const stem = (file: string): string => path.parse(file.replace(/\.jsonl\.zst$/iu, ".jsonl")).name;

export function agentFamilyForAdapter(id:string): AgentFamily | undefined {
  return (Object.keys(manifests) as AgentFamily[]).find(family => manifests[family].id === id);
}
export function agentManifest(family: AgentFamily): AdapterManifest { return manifests[family]; }

function looksLikeClineUi(value: unknown): boolean {
  if (!Array.isArray(value) || !value.length) return false;
  return value.some(raw => { const item = object(raw); return item["type"] === "say" && item["say"] === "task" && Number.isFinite(item["ts"]); });
}
function looksLikeClineApi(value: unknown): boolean {
  if (!Array.isArray(value) || !value.length) return false;
  return value.some(raw => { const item = object(raw); return ["user", "assistant", "system"].includes(String(item["role"])) && (typeof item["content"] === "string" || Array.isArray(item["content"])) && item["ts"] !== undefined; });
}
function looksLikeSilly(value: unknown): boolean {
  const item = object(value); return Object.hasOwn(item, "chat_metadata") || (Object.hasOwn(item, "mes") && typeof item["is_user"] === "boolean");
}
function looksLikeClaudeCode(value: unknown): boolean {
  const item = object(value); return typeof item["sessionId"] === "string" && typeof item["uuid"] === "string" && isJsonObject(item["message"]);
}
function looksLikeKimi(value: unknown): boolean {
  const item = object(value); return item["protocol_version"] !== undefined || item["type"] === "turn.prompt" || item["type"] === "context.append_loop_event";
}
function looksLikeCodex(value: unknown): boolean {
  const item = object(value); return ["session_meta", "response_item", "event_msg", "compacted", "turn_context"].includes(String(item["type"]));
}

export function probeAgentJson(value: unknown): AgentProbe | undefined {
  if (looksLikeClineUi(value)) return { family: "cline-ui", format: "json", platform: "cline", payload: "cline-ui-messages-json", adapter: manifests["cline-ui"] };
  if (looksLikeClineApi(value)) return { family: "cline-api", format: "json", platform: "cline", payload: "cline-api-json", adapter: manifests["cline-api"] };
  return undefined;
}

export function probeAgentJsonl(values: readonly JsonObject[]): AgentProbe | undefined {
  const first=values[0];
  const family = first && isDshHeader(first) ? "dsh" : first && isAntigravityStep(first) ? "antigravity" : undefined;
  if (family) return { family, format:"jsonl", platform:family, payload:manifests[family].id, adapter:manifests[family] };
  if (values.some(looksLikeClaudeCode)) return { family: "claude-code", format: "jsonl", platform: "claude-code", payload: "claude-code-session-jsonl", adapter: manifests["claude-code"] };
  if (values.some(looksLikeKimi) && values.some(v => v["type"] === "turn.prompt")) return { family: "kimi-code", format: "jsonl", platform: "kimi-code", payload: "kimi-code-wire-jsonl", adapter: manifests["kimi-code"] };
  if (values.some(looksLikeCodex)) return { family: "codex", format: "jsonl", platform: "codex", payload: "codex-rollout-jsonl", adapter: manifests.codex };
  if (values.some(looksLikeSilly)) return { family: "sillytavern", format: "jsonl", platform: "sillytavern", payload: "sillytavern-message-jsonl", adapter: manifests.sillytavern };
  return undefined;
}

async function* agentJsonlRecords(filePath: string, signal?: AbortSignal, onProgress?: (bytes: number) => void): AsyncGenerator<JsonObject> {
  let count = 0;
  for await (const row of streamAgentJsonl(filePath, { signal, onProgress })) { count++; yield row.value; }
  if (!count) throw new TypeError("Agent JSONL source is empty");
}
export async function readAgentJsonl(filePath: string, signal?: AbortSignal, onProgress?: (bytes: number) => void): Promise<JsonObject[]> {
  const values: JsonObject[] = [];
  for await (const value of agentJsonlRecords(filePath, signal, onProgress)) values.push(value);
  return values;
}

async function readRoot(filePath: string, format: "json" | "jsonl", signal?: AbortSignal, onProgress?: (bytes: number) => void): Promise<unknown> {
  if (format === "jsonl") return readAgentJsonl(filePath, signal, onProgress);
  const bytes = await readFile(filePath); signal?.throwIfAborted(); onProgress?.(bytes.length);
  const value = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/u, ""));
  return value;
}

function part(kind: "text" | "markdown" | "reasoning" | "tool", value: string, extra: JsonObject = {}): JsonObject {
  if (kind === "tool") return { type: "tool", kind: "activity", title: value, ...extra };
  return { type: kind === "reasoning" ? "reasoning" : kind === "markdown" ? "markdown" : "text", text: value, ...extra };
}
function contentValue(value: unknown, kind: "text" | "reasoning" = "text"): JsonObject[] {
  if (typeof value === "string" && value.length) return [part(kind === "reasoning" ? "reasoning" : "markdown", value)];
  if (Array.isArray(value)) return value.flatMap(item => {
    const block = object(item), type = String(block["type"] ?? "text");
    if (type === "thinking" || type === "think" || type === "reasoning" || type === "summary_text" || type === "summary") return contentValue(block["thinking"] ?? block["think"] ?? block["text"] ?? block["content"], "reasoning");
    if (type === "text" || type === "output_text" || type === "input_text") return contentValue(block["text"] ?? block["content"], "text");
    if (type === "tool_use" || type === "server_tool_use" || type === "function_call") { const call = text(block["id"]) ?? text(block["call_id"]), name = text(block["name"]) ?? "tool"; return [part("tool", name, { kind: "call", title: name, ...(call ? { call } : {}), input: block["input"] ?? block["arguments"] ?? null })]; }
    if (type === "tool_result" || type === "function_call_output") { const call = text(block["tool_use_id"]) ?? text(block["call_id"]), output = block["content"] ?? block["output"] ?? null; return [part("tool", "tool result", { kind: "result", ...(call ? { call } : {}), output })]; }
    if (type === "refusal" && text(block["refusal"] ?? block["text"])) return [part("markdown",block["refusal"] ?? block["text"])];
    if (type === "redacted_thinking") return [{type:"reasoning",title:"Redacted reasoning"}];
    if (["image","input_image","document","file"].includes(type)) {
      const src = object(block["source"]), url = text(block["image_url"]) ?? text(src["url"]);
      const encoded = text(src["data"]) ?? text(block["data"]);
      const mime = text(src["media_type"]) ?? text(block["mime_type"]) ?? (encoded ? inferImageMime(encoded) : undefined);
      const uri = url?.startsWith("data:") ? url : encoded && (src["type"] === "base64" || mime) ? "data:"+(mime || "application/octet-stream")+";base64,"+encoded : undefined;
      if (uri) try {
        const bytes = embeddedBase64DataUrl(uri);
        return [{type:"embedded-agent-resource", bytes, name:text(block["filename"]) ?? text(block["title"]) ?? text(src["name"])}];
      } catch { /* Preserve unrecognized input below without inventing image bytes. */ }
    }
    return [{type:"unknown",kind:type || "unrecognized",text:text(block["text"]) ?? JSON.stringify(block)}];
  });
  return [];
}

function wireText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(wireText).filter(Boolean).join("\n");
  if (isJsonObject(value)) return wireText(value["text"] ?? value["content"] ?? value["message"] ?? value["output"] ?? "");
  return "";
}

/**
 * Codex writes some authored messages twice: once as an event_msg transport
 * notification and once as the canonical response_item. This comparison is
 * deliberately local and lossless. It normalizes only line endings and the
 * outer whitespace; it must never become a content-based global deduper,
 * because two distinct authored messages may legitimately have identical
 * text.
 */
function transportComparableText(value: unknown): string {
  return wireText(value).replace(/\r\n?/gu, "\n").trim();
}

// Codex puts several desktop/system injections into response_item messages
// whose wire role is nevertheless `user`. Classify by the stable envelope
// markers, not by filenames or by the first visible speaker.
function isCodexSystemContext(value: unknown): boolean {
  const body = wireText(value).trimStart();
  return /^(?:<(?:app-context|recommended_plugins|environment_context|permissions instructions|skills_instructions|multi_agent_mode|collaboration_mode|oai-mem-citation)\b|<system-reminder\b)/iu.test(body);
}

/**
 * A Codex desktop rollout carries an incoming message from another Agent as
 * a user-role response_item wrapped in a delegation envelope.  The wire role
 * describes the transport direction, not the speaker in the conversation.
 * Keep the source thread as the local source key, but do not invent a model
 * when the envelope does not provide one.
 */
export function codexExternalAgentEnvelope(value: unknown): Readonly<{ sourceThreadId?: string; text: string; kind: "delegation" | "question" }> | undefined {
  const body = wireText(value).trim();
  const delegation = /^<codex_delegation>\s*([\s\S]*?)\s*<\/codex_delegation>\s*$/iu.exec(body);
  const question = /^<send_user_message_question_reply>\s*([\s\S]*?)\s*<\/send_user_message_question_reply>\s*$/iu.exec(body);
  const match = delegation ?? question;
  if (!match) return undefined;
  const inner = match[1] ?? "";
  const sourceThreadId = /<source_thread_id>\s*([\s\S]*?)\s*<\/source_thread_id>/iu.exec(inner)?.[1]?.trim() || undefined;
  if (delegation) {
    const input = /<input>\s*([\s\S]*?)\s*<\/input>/iu.exec(inner)?.[1]?.trim();
    return { ...(sourceThreadId ? { sourceThreadId } : {}), text: input || inner.trim(), kind: "delegation" };
  }
  const answer = /<answer>\s*([\s\S]*?)\s*<\/answer>/iu.exec(inner)?.[1]?.trim();
  const prompt = /<question>\s*([\s\S]*?)\s*<\/question>/iu.exec(inner)?.[1]?.trim();
  return { ...(sourceThreadId ? { sourceThreadId } : {}), text: answer || prompt || inner.trim(), kind: "question" };
}

/** Codex appends its memory citation envelope after the authored answer. It is
 * transport/process metadata, not conversation prose; keep it as a collapsible
 * status block so it remains auditable without polluting the正文 Markdown. */
function codexContentValue(value: unknown): JsonObject[] {
  return contentValue(value).flatMap(block => {
    const kind = text(block["type"]), body = text(block["text"]);
    if (!body || !["markdown", "text"].includes(kind ?? "")) return [block];
    const match = /(?:^|\n)\s*<oai-mem-citation>[\s\S]*?<\/oai-mem-citation>\s*$/iu.exec(body);
    if (!match) return [block];
    const prose = body.slice(0, match.index ?? 0).trimEnd(), citation = match[0].trim();
    return [
      ...(prose ? [{ type: "markdown", text: prose }] : []),
      { type: "status", title: "Codex memory citation", text: citation, format: "text" }
    ];
  });
}

function codexToolTitle(output: unknown): string {
  const body = wireText(output).trimStart();
  if (body.startsWith("<codex_delegation>")) return "Agent delegation";
  if (body.startsWith("<send_user_message_question_reply>")) return "Agent question";
  return "tool result";
}

function isClaudeCodeLocalCommand(value: unknown): boolean {
  const body = wireText(value).trimStart();
  return /^(?:<(?:local-command-(?:caveat|stdout|stderr)|command-name|command-message|command-args)\b)/iu.test(body);
}

function isClaudeCodeToolResult(value: unknown): boolean {
  return Array.isArray(value) && value.some(item => isJsonObject(item) && (item["type"] === "tool_result" || item["tool_use_id"] !== undefined));
}

function isClaudeCodeCompactionSummary(value: unknown): boolean {
  const body = wireText(value).trimStart();
  return /^This session is being continued from a previous conversation that ran out of context\./iu.test(body);
}

function claudeCodeSystemText(raw: JsonObject): string {
  const body = wireText(raw["content"] ?? raw["message"] ?? raw["text"] ?? raw["error"]);
  if (body) return body;
  const subtype = text(raw["subtype"]);
  return subtype ? `Claude Code system event: ${subtype}` : "Claude Code system event";
}

function sourceFor(input: Readonly<{ file: string; bytes: number; sha256: string }>, format: "json" | "jsonl", platform: string): JsonObject {
  return { ...input, format, platform };
}

function fromMessages(input: Readonly<{ family: AgentFamily; source: Readonly<{ file: string; bytes: number; sha256: string }>; format: "json" | "jsonl"; platform: string; resources?: JsonObject[]; messages: JsonObject[]; facts: SourceMessageFacts[]; title?: string; models?: string[]; captured?: CapturedSourceTime }>): ExtractedRecord {
  const manifest = manifests[input.family], dates = input.messages.flatMap(m => typeof m["timestamp"] === "string" ? [String(m["timestamp"])] : []).sort();
  const defaultTitle = stem(input.source.file).replace(/-life\d+(?:-\d+)?$/iu, "");
  const resources = input.resources ?? [], byHash = new Map(resources.filter(r => r.sha256).map(r => [r.sha256, r.id]));
  for (const m of input.messages) m.content = m.content.map(block => {
    if (block.type !== "embedded-agent-resource") return block;
    const {bytes,name}=block, kind=bytes.mime.startsWith("image/")?"image":"file";
    let resource = byHash.get(bytes.sha256);
    if (!resource) {
      resource="r"+(resources.length+1);
      byHash.set(bytes.sha256,resource);
      resources.push({id:resource,kind,availability:"embedded",mime:bytes.mime,bytes:bytes.byteLength,sha256:bytes.sha256,
        ...(name?{name}:{}),...(bytes.byteLength?{data_base64:bytes.dataBase64}:{})});
    }
    return {type:kind==="image"?"image":"attachment",resource};
  });
  const draft: JsonObject = { ...(resources.length?{resources}:{}), platform: input.platform, source: sourceFor(input.source, input.format, input.platform), title: input.title ?? defaultTitle, messages: input.messages,
    ...(input.models?.length ? { models: [...new Set(input.models)] } : {}), ...(dates.length ? { message_time: { start: dates[0]!, end: dates.at(-1)! } } : {}) };
  return { parsed: { draft, adapter: manifest, sourceFingerprint: input.source, systemLogErrors: [] }, facts: { messages: input.facts, ...(input.captured ? { captured: input.captured } : {}) } };
}

function clineApi(root: JsonObject[], source: Readonly<{ file: string; bytes: number; sha256: string }>, captured?: CapturedSourceTime): ExtractedRecord {
  const messages: JsonObject[] = [], facts: SourceMessageFacts[] = [], models: string[] = [];
  for (const [index, raw] of root.entries()) { const role = text(raw["role"]) ?? "assistant", model = text(raw["model"]); if (model) models.push(model);
    const timestamp = finiteTime(raw["ts"]), content = contentValue(raw["content"]); messages.push({ id: `m${index + 1}`, ...(index ? { parent: `m${index}` } : {}), role, ...(timestamp ? { timestamp } : {}), content }); facts.push({ id: `m${index + 1}`, ...(index ? { parent: `m${index}` } : {}), role, ...(model ? { model } : {}) }); }
  return fromMessages({ family: "cline-api", source, format: "json", platform: "cline", messages, facts, models, captured });
}

function clineUi(root: JsonObject[], source: Readonly<{ file: string; bytes: number; sha256: string }>, captured?: CapturedSourceTime): ExtractedRecord {
  const messages: JsonObject[] = [], facts: SourceMessageFacts[] = [], models: string[] = [];
  let activeModel: string | undefined, lastCommand: string | undefined;
  for (const [index, raw] of root.entries()) {
    const event = text(raw["say"]) ?? text(raw["ask"]), explicit = text(object(raw["modelInfo"])["modelId"]);
    if (explicit) activeModel = explicit;
    // Transport/accounting records repeat prompts; they are not new speech.
    if (["api_req_started", "api_req_finished", "deleted_api_reqs", "checkpoint_created"].includes(String(event))) continue;
    const value = text(raw["text"]); if (!value) continue;
    let parsed: unknown = value; try { parsed = JSON.parse(value); } catch { /* Plain text is authoritative. */ }
    const data = object(parsed), role = raw["type"] === "say" && ["task", "user_feedback"].includes(String(event)) ? "user" : "assistant";
    let content: JsonObject[];
    if (role === "user" || ["text", "completion_result"].includes(String(event))) content = contentValue(value);
    else if (["plan_mode_respond", "followup"].includes(String(event))) content = contentValue(data["response"] ?? data["question"] ?? value);
    else if (event === "reasoning") content = contentValue(value, "reasoning");
    else if (event === "command") {
      lastCommand = `cline-command-${index + 1}`;
      content = [part("tool", "execute_command", { kind: "call", call: lastCommand, input: value })];
    } else if (event === "command_output") content = [part("tool", "execute_command", { kind: "result", ...(lastCommand ? { call: lastCommand } : {}), output: value })];
    else if (event === "tool") content = [part("tool", text(data["tool"]) ?? "Cline tool", { kind: "activity", input: parsed as JsonValue })];
    else content = [part("tool", `Cline · ${event ?? raw["type"]}`, { kind: "activity", output: parsed as JsonValue })];
    if (!content.length) continue;
    const id = `m${index + 1}`, parent = text(messages.at(-1)?.["id"]), timestamp = finiteTime(raw["ts"]);
    messages.push({ id, ...(parent ? { parent } : {}), role, ...(timestamp ? { timestamp } : {}), content });
    facts.push({ id, ...(parent ? { parent } : {}), role, ...(role === "assistant" && activeModel ? { model: activeModel } : {}) });
    if (role === "assistant" && activeModel) models.push(activeModel);
  }
  return fromMessages({ family: "cline-ui", source, format: "json", platform: "cline", messages, facts, models, captured });
}

function sillyTavern(root: JsonObject[], source: Readonly<{ file: string; bytes: number; sha256: string }>, captured?: CapturedSourceTime): ExtractedRecord {
  const messages: JsonObject[] = [], facts: SourceMessageFacts[] = [], models: string[] = [];
  let selectedParent: string | undefined;
  for (const [index, raw] of root.entries()) {
    if (!Object.hasOwn(raw, "mes")) continue;
    const role = raw["is_system"] === true ? "system" : raw["is_user"] === true ? "user" : "assistant";
    const swipes = list(raw["swipes"]), selected = Number.isInteger(raw["swipe_id"]) && Number(raw["swipe_id"]) >= 0 && Number(raw["swipe_id"]) < swipes.length ? Number(raw["swipe_id"]) : 0;
    const alternatives = swipes.length ? swipes.map((v, i) => i === selected ? raw["mes"] : v) : [raw["mes"]];
    for (const [i, value] of alternatives.entries()) {
      const info = object(list(raw["swipe_info"])[i]), extra = i === selected ? object(raw["extra"]) : object(info["extra"]);
      const model = text(extra["model"]), reasoning = text(extra["reasoning"]), id = `m${index + 1}${swipes.length > 1 ? `-s${i + 1}` : ""}`;
      const content = [...(reasoning ? [part("reasoning", reasoning)] : []), ...contentValue(value)], timestamp = finiteTime(i === selected ? raw["send_date"] : info["send_date"]);
      messages.push({ id, ...(selectedParent ? { parent: selectedParent } : {}), role, ...(timestamp ? { timestamp } : {}), content });
      facts.push({ id, ...(selectedParent ? { parent: selectedParent } : {}), role, ...(model ? { model } : {}), ...(text(raw["name"]) ? { name: text(raw["name"]) } : {}) });
      if (role === "assistant" && model) models.push(model);
    }
    selectedParent = `m${index + 1}${swipes.length > 1 ? `-s${selected + 1}` : ""}`;
  }
  const result = fromMessages({ family: "sillytavern", source, format: "jsonl", platform: "sillytavern", messages, facts, models, captured });
  if (selectedParent) result.parsed.draft["current_message"] = selectedParent;
  return result;
}

function claudeCode(root: JsonObject[], source: Readonly<{ file: string; bytes: number; sha256: string }>, captured?: CapturedSourceTime): ExtractedRecord {
  const transcript = claudeTranscript(root);
  const messages: JsonObject[] = [], facts: SourceMessageFacts[] = [], models: string[] = [];
  const emitted: typeof transcript.rows = [];
  for (const row of transcript.rows) {
    const { id, raw } = row;
    const message = object(raw["message"]), value = message["content"];
    const role = raw["type"] === "system" ? "system" : text(message["role"]);
    const model = text(message["model"]), timestamp = finiteTime(raw["timestamp"]);
    const tool = role === "user" && isClaudeCodeToolResult(value);
    const status = tool ? undefined : claudeCodeStatus(raw, role, value);
    const speaker = tool ? "tool" : status ? "system" : role;
    const content = status ? [status] : claudeCodeContent(value);
    if (!content.length) continue;
    const actualModel = speaker === "assistant" && model && model !== "<synthetic>" ? model : undefined;
    if (actualModel) models.push(actualModel);
    emitted.push(row);
    messages.push({ id, role: speaker, ...(timestamp ? { timestamp } : {}), content });
    facts.push({ id, role: speaker, ...(actualModel ? { model: actualModel } : {}) });
  }

  const limits = transcript.project(emitted);
  for (const [i, row] of emitted.entries()) if (row.parent) {
    messages[i]!["parent"] = row.parent;
    facts[i] = { ...facts[i]!, parent: row.parent };
  }
  const result = fromMessages({ family: "claude-code", source, format: "jsonl", platform: "claude-code",
    messages, facts, models, captured, title: transcript.title });
  if (limits.length) result.parsed.draft["limitations"] = limits;
  // Preserve meaningful filenames while letting native UUID filenames yield to the actual title.
  if (transcript.title && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?: \(\d+\))?\.jsonl$/iu.test(source.file))
    return { ...result, facts: { ...result.facts, genericFilename: true } };
  return result;
}

function claudeCodeContent(value: unknown): JsonObject[] {
  if (!Array.isArray(value)) return contentValue(value);
  return value.flatMap(block => {
    if (block?.type === "thinking" && text(block.signature) && ![block.thinking, block.text, block.content].some(v => text(v)?.trim()))
      return [{ type: "reasoning", title: "Reasoning content unavailable" }];
    return contentValue([block]);
  });
}

function claudeCodeStatus(raw: JsonObject, role: string, value: unknown) {
  const status = (title: string, body: string) => ({ type: "status", title, ...(body ? {text: body} : {}), format: "text" });
  if (role === "system") {
    const sub = text(raw["subtype"]);
    const title = sub && /compact/iu.test(sub) ? "Claude Code compaction"
      : sub ? "Claude Code system event · " + sub : "Claude Code system event";
    return status(title, claudeCodeSystemText(raw));
  }
  if (role === "assistant") {
    if (raw["isApiErrorMessage"] === true) return status("Claude Code API error", wireText(value));
    if (object(raw["message"])["model"] === "<synthetic>" && /^No response requested\.?$/iu.test(wireText(value).trim()))
      return status("Claude Code synthetic event", wireText(value));
    return;
  }
  if (role !== "user") return;
  const body = wireText(value), trimmed = body.trim();
  if (raw["isCompactSummary"] === true || isClaudeCodeCompactionSummary(value))
    return status("Claude Code compaction summary", body);
  if (isClaudeCodeLocalCommand(value)) return status("Claude Code local command", body);
  if (/^\[Request interrupted by user(?: for tool use)?\]$/iu.test(trimmed))
    return status("Claude Code interruption", body);
  if (raw["isMeta"] === true || /^<system-reminder(?:\s[^>]*)?>[\s\S]*<\/system-reminder>$/iu.test(trimmed))
    return status("Claude Code context", body);
}

function kimiCode(root: JsonObject[], source: Readonly<{ file: string; bytes: number; sha256: string }>, captured?: CapturedSourceTime): ExtractedRecord {
  return fromMessages({ family: "kimi-code", source, format: "jsonl", platform: "kimi-code", captured,
    ...kimiCodeMessages(root, contentValue, finiteTime) });
}

async function codex(root: AsyncIterable<JsonObject>, source: Readonly<{ file: string; bytes: number; sha256: string }>, captured?: CapturedSourceTime): Promise<ExtractedRecord> {
  const messages: JsonObject[] = [], facts: SourceMessageFacts[] = [], models: string[] = [];
  const formalIds = new Set<string>(), seenIds = new Map<string, number>(), agents = new Map<string, JsonObject>(), limitations: JsonObject[] = [];
  const visualizations = new CodexVisualizations();
  let lastSession: string | undefined;
  let activeModel: string | undefined, eventMirror = false, lastPair: { index: number; event: boolean; role: string; signature: string } | undefined;
  const isCodexBoundary = (raw: JsonObject | undefined): boolean => {
    const type = text(raw?.["type"]), payload = object(raw?.["payload"]);
    return type === "turn_context" || type === "session_meta" || (type === "event_msg" && ["task_started", "task_complete", "thread_rolled_back"].includes(text(payload["type"]) ?? ""));
  };
  const add = (role: string, content: JsonObject[], id?: string, model?: string, timestamp?: string, extra: JsonObject = {}) => {
    if (!content.length) return;
    const signature = JSON.stringify([content, extra.sourceId ?? null]);
    // Only opposite wire representations may pair by adjacent content. Two
    // canonical messages (even identical ones) are never text-deduplicated.
    const paired = id ? seenIds.get(id) : undefined;
    const local = lastPair && lastPair.event !== eventMirror && lastPair.role === role && lastPair.signature === signature ? lastPair.index : undefined;
    if (paired !== undefined && !eventMirror && formalIds.has(id)) {
      const prior = messages[paired];
      if (prior.role !== role || !isDeepStrictEqual(prior.content,content) || facts[paired]?.sourceId !== extra.sourceId)
        throw new TypeError("Codex 消息编号冲突，保留原件 / Conflicting message ID");
    }
    if (id && !eventMirror) formalIds.add(id);
    const existing = paired ?? local;
    if (existing !== undefined) {
      if (!eventMirror) {
        const message = messages[existing];
        if (content.some(block => typeof block.text === "string" && block.text.length > 0 || block.type !== "reasoning")) message.content = content;
        if (id) { message.id = id; facts[existing] = { ...facts[existing], id }; seenIds.set(id, existing); }
        if (model) { facts[existing] = { ...facts[existing], model }; models.push(model); }
      }
      lastPair = undefined;
      return;
    }
    if (id) seenIds.set(id, messages.length);
    const messageId = id ?? `m${messages.length + 1}`, parent = messages.at(-1)?.["id"];
    messages.push({ id: messageId, ...(parent ? { parent } : {}), role, ...(timestamp ? { timestamp } : {}), content }); facts.push({ id: messageId, ...(parent ? { parent } : {}), role, ...(model ? { model } : {}), ...extra });
    if (model && role === "assistant") models.push(model);
    lastPair = { index: messages.length - 1, event: eventMirror, role, signature };
  };
  for await (let raw of root) {
    if (isCodexBoundary(raw)) lastPair = undefined;
    if (raw.type==="session_meta") {
      const meta=object(raw.payload), sid=text(meta.session_id ?? meta.id);
      if(sid)lastSession=sid;
    }
    eventMirror = false;
    if (raw.type === "turn_context") activeModel = text(object(raw.payload).model);
    if (raw.type === "event_msg") {
      const p = object(raw.payload), item = object(p.item), kind = text(item.type);
      if (p.type === "item_completed" && kind === "FileChange") visualizations.observe(item);
      if (p.type === "item_completed" && kind === "SubAgentActivity" && text(item.agent_path))
        agents.set(item.agent_path, { ...(text(item.agent_thread_id) ? { thread: item.agent_thread_id } : {}), ...(text(item.model) ? { model: item.model } : {}) });
      if (p.type === "item_completed" && ["UserMessage", "AgentMessage", "Reasoning"].includes(kind)) {
        const content = list(item.content).map(v => isJsonObject(v) && v.type === "Text" ? { ...v, type: "text" } : v);
        raw = { ...raw, type: "response_item", payload: kind === "Reasoning"
          ? { type: "reasoning", id: item.id, summary: list(item.summary_text).map(t => ({ type: "summary_text", text: t })), content: item.raw_content }
          : { type: "message", id: item.id, phase: item.phase, role: kind === "UserMessage" ? "user" : "assistant", content, ...(item.model ? { model: item.model } : {}) } };
        eventMirror = true;
      } else if (["user_message", "agent_message"].includes(p.type)) {
        raw = { ...raw, type: "response_item", payload: { ...p, type: "message", role: p.type === "user_message" ? "user" : "assistant", content: p.message ?? p.text } };
        eventMirror = true;
      }
    }
    const type = text(raw["type"]), payload = object(raw["payload"]), event = object(payload["payload"]), role = text(payload["role"]);
    const sender = text(payload["agent_name"]) ?? text(payload["sender"]) ?? text(payload["source_agent"]);
    if (type === "response_item") {
      const kind = text(payload["type"]), model = text(payload["model"]) ?? activeModel, timestamp = finiteTime(raw["timestamp"]);
      if (kind === "agent_message") {
        const author = text(payload.author) ?? sender ?? "codex-external", known = agents.get(author) ?? {};
        const blocks = list(payload.content), plaintext = blocks.filter(b => object(b).type !== "encrypted_content");
        const body = wireText(plaintext).replace(/^Message Type:[^\n]*\nTask name:[^\n]*\nSender:[^\n]*\nPayload:\s*\n?/u, "");
        const encrypted = blocks.some(b => object(b).type === "encrypted_content");
        const sourceId = text(known.thread) ? `agent-thread:${known.thread}` : `agent:${author}`;
        const content = codexContentValue(body);
        if (encrypted) { content.push({ type: "status", title: "Encrypted Agent message", text: "原文件未提供此段来信的明文 / This source contains encrypted content without plaintext.", format: "text" }); limitations.push({ code: "encrypted_agent_content", detail: `Source message ${text(payload.id) ?? "unknown"}; sender ${author}` }); }
        // SubAgentActivity.model is launch configuration, not proof of which
        // model authored a later message (fallback/switching may occur).
        add("assistant", content, text(payload.id), text(payload.model), timestamp, { sourceId, name: author });
        continue;
      }
      if (role && ["user", "assistant", "system", "developer"].includes(role)) {
        const value = payload["content"] ?? payload["text"];
        const external = role === "user" ? codexExternalAgentEnvelope(value) : undefined;
        if (external) {
          const sourceId = external.sourceThreadId ? `agent-thread:${external.sourceThreadId}` : sender ? `agent:${sender}` : "agent:codex-external";
          const explicitModel = text(payload["model"]);
          const explicitSender = text(payload["agent_name"]) ?? text(payload["sender"]);
          add("assistant", codexContentValue(external.text), text(payload["id"]), explicitModel, timestamp, {
            sourceId,
            ...(explicitSender ? { name: explicitSender } : {})
          });
        } else {
          const normalizedRole = role === "developer" || (role === "user" && isCodexSystemContext(value)) ? "system" : role;
          const blocks = codexContentValue(value);
          // Older writers omitted phase. A progress message with a literal
          // example must not turn into a second runnable work.
          const present = normalizedRole === "assistant" && (payload.phase == null || payload.phase === "final_answer");
          const content = present ? blocks.flatMap(block => visualizations.project(block)) : blocks;
          add(normalizedRole, content, text(payload["id"]), sender ? text(payload["model"]) : model, timestamp, sender ? { name: sender, sourceId: `agent:${sender}` } : {});
        }
      }
      else if (kind === "reasoning") { const summary = contentValue(payload["summary"], "reasoning"), reasoning = summary.length ? summary : contentValue(payload["content"] ?? payload["text"], "reasoning"); add("assistant", reasoning.length ? reasoning : text(payload["encrypted_content"]) ? [{ type: "reasoning", title: "Codex encrypted reasoning" }] : [], text(payload["id"]), model, timestamp); }
      else if (["function_call", "tool_search_call", "web_search_call", "custom_tool_call"].includes(String(kind))) { const call = text(payload["call_id"]) ?? text(payload["id"]), name = text(payload["name"]) ?? text(payload["tool_name"]) ?? kind; add("assistant", [part("tool", name, { kind: "call", title: name, ...(call ? { call } : {}), input: payload["arguments"] ?? payload["input"] ?? payload["action"] ?? payload["query"] ?? null })], text(payload["id"]), model, timestamp); }
      else if (["function_call_output", "tool_search_output", "web_search_output", "custom_tool_call_output"].includes(String(kind))) {
        const call = text(payload["call_id"]) ?? text(payload["id"]), output = payload["output"] ?? payload["result"] ?? payload["tools"] ?? payload["action"] ?? null;
        const external = kind === "function_call_output" ? codexExternalAgentEnvelope(output) : undefined;
        if (external) {
          const sourceId = external.sourceThreadId ? `agent-thread:${external.sourceThreadId}` : sender ? `agent:${sender}` : "agent:codex-external";
          const explicitModel = text(payload["model"]), explicitSender = text(payload["agent_name"]) ?? text(payload["sender"]);
          add("assistant", codexContentValue(external.text), text(payload["id"]), explicitModel, timestamp, {
            sourceId,
            ...(explicitSender ? { name: explicitSender } : {})
          });
        } else {
          add("tool", [part("tool", codexToolTitle(output), { kind: "result", ...(call ? { call } : {}), output })], text(payload["id"]), model, timestamp);
        }
      }
    }
  }
  // A canonical ID may replace an immediately preceding event's generated ID.
  for (let i = 1; i < messages.length; i++) { messages[i].parent = messages[i - 1].id; facts[i] = { ...facts[i], parent: messages[i - 1].id }; }
  const result = fromMessages({ family: "codex", source, format: "jsonl", platform: "codex", resources: visualizations.resources, messages, facts, models, captured });
  if (limitations.length) result.parsed.draft.limitations = limitations;
  if (lastSession) result.parsed.draft.source.locator=lastSession;
  return result;
}

export async function extractAgentRecord(input: Readonly<{ filePath: string; source: Readonly<{ file: string; bytes: number; sha256: string }>; format: "json" | "jsonl"; family: AgentFamily; shards?: readonly string[]; storageNames?: readonly string[]; captured?: CapturedSourceTime; signal?: AbortSignal; onProgress?: (phase: string, completed: number, total: number) => void }>): Promise<ExtractedRecord> {
  if (input.family === "dsh" || input.family === "antigravity") return extractSession(input.family, agentJsonlRecords(input.filePath,input.signal,bytes=>input.onProgress?.("scan",bytes,input.source.bytes)),input.source,"jsonl",{},input.captured);
  if (input.family === "codex") {
    const chain = await planCodexChain(input.shards?.at(-1) ?? input.filePath, input.shards ?? [], input.signal, input.storageNames);
    const result = await codex(codexChainRecords(chain, { signal: input.signal, onProgress: bytes => input.onProgress?.("scan", Math.min(bytes, input.source.bytes), input.source.bytes) }), input.source, input.captured);
    if (chain.length > 1) result.parsed.draft.limitations = [...(result.parsed.draft.limitations ?? []), { code: "codex_inherited_ranges", detail: JSON.stringify(chain.map(s => ({ file: path.basename(s.file), storage_id: s.header.storageId ?? null, decoded_end_exclusive: s.end ?? null, ordinal_end_exclusive: s.nextOrdinal ?? null }))) }];
    if (!result.parsed.draft.messages?.length) throw new TypeError("Agent source codex contains no visible conversation messages");
    return result;
  }
  const files = input.shards?.length ? input.shards : [input.filePath], values: unknown[] = [];
  for (const file of files) { const value = await readRoot(file, input.format, input.signal, completed => input.onProgress?.("scan", completed, input.source.bytes)); if (input.format === "jsonl") values.push(...(value as JsonObject[])); else values.push(value); }
  const root = input.format === "jsonl" ? values as JsonObject[] : values.flatMap(value => Array.isArray(value) ? value.map(object) : [object(value)]);
  const result = input.family === "cline-api" ? clineApi(root, input.source, input.captured)
    : input.family === "cline-ui" ? clineUi(root, input.source, input.captured)
    : input.family === "sillytavern" ? sillyTavern(root, input.source, input.captured)
    : input.family === "kimi-code" ? kimiCode(root, input.source, input.captured)
    : input.family === "claude-code" ? claudeCode(root, input.source, input.captured)
    : await codex((async function* () { yield* root; })(), input.source, input.captured);
  const sessionIds = new Set(root.flatMap(r=>text(r.sessionId) ? [r.sessionId] : []));
  if (sessionIds.size===1) result.parsed.draft.source.locator=[...sessionIds][0];
  if (!result.parsed.draft["messages"] || !(result.parsed.draft["messages"] as JsonValue[]).length) throw new TypeError(`Agent source ${input.family} contains no visible conversation messages`);
  return result;
}

export async function probeAgentFile(filePath: string, format: "json" | "jsonl", signal?: AbortSignal): Promise<AgentProbe | undefined> {
  if (format === "json") return probeAgentJson(JSON.parse((await readFile(filePath)).toString("utf8").replace(/^\uFEFF/u, "")));
  const values: JsonObject[] = [];
  for await (const { value } of streamAgentJsonl(filePath, { signal })) { values.push(value); if (values.length >= 32) break; }
  return probeAgentJsonl(values);
}
