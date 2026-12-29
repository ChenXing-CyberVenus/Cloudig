import { deliveryOrder } from "../../core/records/delivery-order.mts";
import { dotTimeline } from "./chatgpt-dot.mts";
import { dotEvents } from "./source-marks.mts";
import { canonicalizeJcs } from "../../core/contracts/deterministic-json.mts";
import type { JsonObject, JsonValue } from "../../core/contracts/types.mts";
import { isJsonObject } from "../../core/contracts/types.mts";
import type { AdapterManifest, AdapterParseContext, SourceAdapter } from "../../app/parser/adapter.mts";
import { embeddedBase64DataUrl, embeddedImageDataUrl } from "./embedded-data.mts";
import { normalizeMermaidSource, projectMarkdownWithDiagrams } from "./markdown-diagrams.mts";
import { extractMermaidCardsFromFragment } from "./reading-evidence.mts";
import { parseFragment, serialize, serializeOuter, type DefaultTreeAdapterTypes } from "parse5";
import { compactCapturedMath, inertHtmlEvidence } from "./inert-html.mts";
import { chatGptNative, isChatGptNative } from "./chatgpt-native.mts";
import { ChatGptIntelligentUi } from "./chatgpt-intelligent.mts";
import { SpaceSnapshots } from "./chatgpt-visualize.mts";
import { ChatGptWork } from "./chatgpt-work.mts";
import { taskView, ownedTaskView } from "../../core/records/chatgpt-task.mts";
import { isSourceSummary, prepareChatGptActivities, sourceSummaryIsDerived } from "./chatgpt-activity.mts";

export const CHATGPT_LIGHT_MANIFEST: AdapterManifest = {
  id: "chatgpt-light-items-v2",
  version: "3.0.30",
  family: "chatgpt",
  routes: [{
    format: "exporter-html",
    platform: "chatgpt",
    payload: "osis.chatgpt.chat-export/light-items-v2",
    profile: "light"
  }],
  target: "cloudig/conversation/1.0.5",
  update_from: [{
    adapter: "chatgpt-light-items-v2",
    version: "1.3.0",
    action: "reparse_source"
  }, ...["2.0.0", "2.0.1", "3.0.0", "3.0.1", "3.0.2", "3.0.3", "3.0.4", "3.0.5", "3.0.6", "3.0.7", "3.0.8", "3.0.9", "3.0.10", "3.0.11", "3.0.12", "3.0.13", "3.0.14", "3.0.15", "3.0.16", "3.0.17", "3.0.18", "3.0.19", "3.0.20", "3.0.21", "3.0.22", "3.0.23", "3.0.24", "3.0.25", "3.0.26", "3.0.27", "3.0.28", "3.0.29"].map(version => ({ adapter: "chatgpt-light-items-v2", version, action: "reparse_source" as const }))]
};

function object(value: JsonValue | undefined): JsonObject | undefined {
  return isJsonObject(value) ? value : undefined;
}

function values(value: JsonValue | undefined): JsonValue[] {
  return Array.isArray(value) ? value : [];
}

function sourceText(value: JsonValue | undefined): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function positiveNumber(value: JsonValue | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function nonNegativeInteger(value: JsonValue | undefined): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function httpUrl(value: JsonValue | undefined): string | undefined {
  const text = sourceText(value);
  if (!text) return undefined;
  try {
    const parsed = new URL(text);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? text : undefined;
  } catch {
    return undefined;
  }
}

function timestamp(value: JsonValue | undefined): string | undefined {
  let date: Date;
  if (typeof value === "number" && Number.isFinite(value)) {
    date = new Date(value > 0 && value < 10_000_000_000 ? value * 1000 : value);
  } else if (typeof value === "string" && value.length > 0) {
    date = new Date(value);
  } else {
    return undefined;
  }
  return Number.isFinite(date.valueOf()) ? date.toISOString() : undefined;
}


function slug(value: string): string {
  const normalized = value.toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "");
  return /^[a-z]/u.test(normalized) ? normalized.slice(0, 128) : `unknown-${normalized || "item"}`.slice(0, 128);
}

function messageCreatedAt(item: JsonObject): string | undefined {
  const dots = object(item["dots_times"])?.["created_at"];
  return (typeof dots === "string" && /(?:Z|[+-]\d\d:\d\d)$/iu.test(dots) ? timestamp(dots) : undefined)
    ?? timestamp(item["created_at"]);
}

type HtmlElement = DefaultTreeAdapterTypes.Element;
function htmlElements(root: DefaultTreeAdapterTypes.ParentNode): HtmlElement[] {
  return root.childNodes.flatMap(node => "tagName" in node ? [node, ...htmlElements(node)] : []);
}
function htmlAttribute(node: HtmlElement, name: string): string | undefined { return node.attrs.find(attribute => attribute.name === name)?.value; }
function htmlClass(node: HtmlElement, name: string): boolean { return (htmlAttribute(node, "class") ?? "").split(/\s+/u).includes(name); }
function htmlText(node: DefaultTreeAdapterTypes.ParentNode): string { return node.childNodes.map(child => "value" in child ? child.value : "childNodes" in child ? htmlText(child) : "").join(""); }
function readingBodyMap(context: AdapterParseContext): ReadonlyMap<string, string> {
  const result = new Map((context.reading?.fragments ?? []).map(fragment => [fragment.messageId, fragment.html]));
  for (const [turn, raw] of Object.entries(object(context.payload["rendered_turns"]) ?? {})) {
    if (typeof raw !== "string") continue;
    for (const article of htmlElements(parseFragment(raw)).filter(node => node.tagName === "article")) {
      const id = htmlAttribute(article, "data-message-id");
      if (id) result.set(`${turn}\0${id}`, serialize(article));
    }
  }
  return result;
}

function recordedTextBody(item: JsonObject, ownerIds: readonly string[], reading: ReadonlyMap<string, string> | undefined,
  resources: ResourcePool, mermaid: MermaidEvidence): JsonObject[] | undefined {
  const parts = values(item["parts"]);
  if (!reading || parts.length === 0 || parts.some(raw => object(raw)?.["type"] !== "md")) return undefined;
  const ids = [sourceText(item["message_id"]), sourceText(item["node_id"])].filter((id): id is string => Boolean(id));
  const raw = [...ownerIds.flatMap(owner => ids.map(id => `${owner}\0${id}`)), ...ids].map(id => reading.get(id)).find(Boolean);
  if (!raw) return undefined;
  const tree = parseFragment(raw);
  const body = htmlElements(tree).find(node => htmlClass(node, item["kind"] === "user" ? "user-bubble" : "answer"));
  if (!body) return undefined;
  const elements = htmlElements(body);
  // The exporter also places a static Site preview in the reading HTML.
  // Only remove its explicit carrier when an owned structured card replaces it.
  for (const node of elements) {
    if (node.tagName !== "aside" || !htmlClass(node,"cloudig-site-card") || !node.parentNode) continue;
    const marker = htmlElements(node).find(child => child.tagName === "cloudig-site");
    const project = marker && htmlAttribute(marker,"data-project");
    if (project && ids.some(id => resources.work.ownsSite(id,project))) {
      const children = node.parentNode.childNodes;
      const at = children.indexOf(node);
      if (at >= 0) children.splice(at,1);
    }
  }
  if (elements.some(node => node.tagName === "img" || htmlClass(node, "attachment"))) return undefined;
  if (elements.some(node => (htmlClass(node, "osis-mermaid-card") || htmlClass(node, "writing-block")) && node.parentNode !== body)) return undefined;
  compactCapturedMath(body);
  const result: JsonObject[] = [];
  let pending = "";
  const flush = () => { const html = inertHtmlEvidence(pending).html; if (html) result.push({ type: "html", html }); pending = ""; };
  for (const node of body.childNodes) {
    if ("tagName" in node && htmlClass(node, "osis-mermaid-card")) {
      flush();
      const code = htmlElements(node).find(child => child.tagName === "code");
      const source = code ? htmlText(code) : "";
      const preview = mermaid.take(unique([...ownerIds, ...ids]), source);
      if (source || preview) result.push({ type: "diagram", format: "mermaid", ...(source ? { source } : {}), ...(preview ? { rendered: resources.addRenderedDiagram(preview.dataUrl) } : {}) });
    } else if ("tagName" in node && htmlClass(node, "writing-block")) {
      flush();
      const html = inertHtmlEvidence(serializeOuter(node)).html;
      if (html) result.push({ type: "diagram", format: "writing-block", html });
    } else if (resources.interactive && "tagName" in node && isChatGptNative(node)) {
      flush();
      result.push(chatGptNative(node, svg => resources.addRenderedDiagram(`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`)));
    } else pending += serializeOuter(node);
  }
  flush();
  return result.length > 0 ? result : undefined;
}

function sparseKey(values: Readonly<Record<string, JsonValue | undefined>>): JsonObject {
  const result: JsonObject = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

class ResourcePool {
  readonly values: JsonObject[] = [];
  readonly interactive: boolean;
  readonly work: ChatGptWork;
  readonly space:SpaceSnapshots;
  readonly intelligent: ChatGptIntelligentUi | undefined;
  readonly #byKey = new Map<string, string>();
  readonly #sourceById = new Map<string, JsonObject>();

  constructor(context: AdapterParseContext, rawResources?: JsonValue) {
    const interactive = !!context.record, intelligent = context.extensions?.chatgptIntelligentUi, scheduled = object(context.payload["scheduled_components"]) ?? {};
    this.space=new SpaceSnapshots(interactive?context.extensions?.chatgptSpaceFiles:undefined, intelligent);
    this.work = new ChatGptWork(context.payload, interactive ? context.extensions?.chatgptSites : undefined, context.record, interactive ? context.extensions?.chatgptSpaceFiles : undefined);
    this.interactive = interactive;
    this.intelligent = intelligent && interactive ? new ChatGptIntelligentUi(intelligent, part => this.addPart(part), scheduled) : undefined;
    for (const [key, raw] of objectEntries(rawResources)) {
      const id = sourceText(raw["id"]) ?? key;
      if (!id) throw new TypeError("ChatGPT resource has no source id");
      if (this.#sourceById.has(id)) throw new TypeError("ChatGPT resource source id is duplicated");
      this.#sourceById.set(id, raw);
    }
  }

  addPart(raw: JsonObject, link?: string, sandboxPath?: string): string | undefined {
    const resourceId = sourceText(raw["resource_id"]);
    const source = resourceId ? this.#sourceById.get(resourceId) : undefined;
    const sourceData = sourceText(source?.["src"]);
    const resolved: JsonObject = source ? {
      ...source,
      ...raw,
      ...(sourceData?.startsWith("data:") ? { src: sourceData } : {})
    } : raw;
    const type = sourceText(resolved["type"] ?? raw["type"]);
    if (type === "img") return this.#addImage(resolved);
    if (type === "attachment") return this.#addAttachment(resolved, link, sandboxPath);
    return undefined;
  }

  media(resource: string, tag: "audio"|"video", title: string): JsonObject {
    const entry = "player.html", path = "media";
    const html = '<'+tag+' controls preload="none" src="'+path+'"></'+tag+'>';
    const player = this.#addAttachment({name:entry,src:"data:text/html;base64,"+Buffer.from(html).toString("base64")});
    return { type:"box", source:"chatgpt.com_media", format:"html", entry, ...(title ? {title} : {}),
      files:[{path:entry,resource:player},{path,resource}] };
  }

  isEmbedded(id: string): boolean {
    return this.values[Number(id.slice(1)) - 1]?.["availability"] === "embedded";
  }

  addRenderedDiagram(dataUrl: string): string {
    const embedded = embeddedImageDataUrl(dataUrl);
    const sha256 = embedded.sha256;
    return this.#allocate(`diagram\u0000${embedded.mime}\u0000${sha256}`, {
      kind: "diagram",
      availability: "embedded",
      mime: embedded.mime,
      bytes: embedded.byteLength,
      sha256,
      ...(embedded.byteLength === 0 ? {} : { data_base64: embedded.dataBase64 })
    });
  }

  #allocate(key: string, resource: Omit<JsonObject, "id">): string {
    // Equal bytes do not make filenames, dimensions or source facts equal.
    // Do not hash the large Base64 body again: its digest is already in key.
    const metadata = { ...resource }; delete metadata["data_base64"];
    const identity = `${key}\u0000${canonicalizeJcs(metadata)}`;
    const existing = this.#byKey.get(identity);
    if (existing) return existing;
    const id = `r${this.values.length + 1}`;
    this.values.push({ id, ...resource });
    this.#byKey.set(identity, id);
    return id;
  }

  #addImage(raw: JsonObject): string {
    const source = sourceText(raw["src"]);
    const declaredMime = sourceText(raw["mime_type"])?.toLowerCase();
    if (source?.startsWith("data:")) {
      const embedded = embeddedImageDataUrl(source);
      if (declaredMime && declaredMime.split(";", 1)[0]!.trim() !== embedded.mime) throw new TypeError("ChatGPT image MIME metadata disagrees with embedded bytes");
      const embeddedSize = nonNegativeInteger(raw["embedded_size"]);
      if (embeddedSize !== undefined && embeddedSize !== embedded.byteLength) {
        throw new TypeError("ChatGPT image embedded size disagrees with its bytes");
      }
      const sha256 = embedded.sha256;
      const width = nonNegativeInteger(raw["width"]);
      const height = nonNegativeInteger(raw["height"]);
      return this.#allocate(`embedded\u0000${embedded.mime}\u0000${sha256}`, {
        kind: "image",
        availability: "embedded",
        ...(sourceText(raw["name"]) ? { name: sourceText(raw["name"])! } : {}),
        mime: embedded.mime,
        bytes: embedded.byteLength,
        sha256,
        ...(embedded.byteLength === 0 ? {} : { data_base64: embedded.dataBase64 }),
        ...(width !== undefined && height !== undefined ? { dimensions: { width, height } } : {}),
        ...(sourceText(raw["mime_type"]) ? { original_mime: sourceText(raw["mime_type"])! } : {}),
        ...(nonNegativeInteger(raw["source_size"]) !== undefined ? { original_bytes: nonNegativeInteger(raw["source_size"])! } : {})
      });
    }
    const url = httpUrl(raw["src"]);
    const key = sourceText(raw["id"]) ?? canonicalizeJcs(sparseKey({ type: "img", name: raw["name"], mime: declaredMime, url }));
    return this.#allocate(`image\u0000${key}`, {
      kind: "image",
      availability: url ? "external" : raw["availability"] === "missing" ? "missing" : "metadata_only",
      ...(sourceText(raw["name"]) ? { name: sourceText(raw["name"])! } : {}),
      ...(declaredMime ? { mime: declaredMime } : {}),
      ...(url ? { url } : {})
    });
  }

  #addAttachment(raw: JsonObject, link?:string, sandboxPath?:string): string {
    const source = sourceText(raw["src"]);
    const declaredMime = sourceText(raw["mime_type"])?.toLowerCase();
    // Keep the full source URI as evidence, never as an external open action.
    const original = httpUrl(raw["source_url"]) ?? (sandboxPath ? "sandbox:" + sandboxPath : undefined);
    const origin = original ? { original:{ url:original } } : {};
    if (source?.startsWith("data:")) {
      const embedded = embeddedBase64DataUrl(source);
      if (declaredMime && declaredMime.split(";", 1)[0]!.trim() !== embedded.mime) throw new TypeError("ChatGPT attachment MIME metadata disagrees with embedded bytes");
      const embeddedSize = nonNegativeInteger(raw["embedded_size"]);
      if (embeddedSize !== undefined && embeddedSize !== embedded.byteLength) {
        throw new TypeError("ChatGPT attachment embedded size disagrees with its bytes");
      }
      const sha256 = embedded.sha256;
      return this.#allocate(`file\u0000${embedded.mime}\u0000${sha256}`, {
        kind: "file",
        availability: "embedded",
        ...origin,
        ...(declaredMime && declaredMime !== embedded.mime ? {original_mime: sourceText(raw["mime_type"])!} : {}),
        ...(sourceText(raw["name"]) ? { name: sourceText(raw["name"])! } : {}),
        mime: embedded.mime,
        bytes: embedded.byteLength,
        sha256,
        ...(embedded.byteLength === 0 ? {} : { data_base64: embedded.dataBase64 })
      });
    }
    const skill = raw["skill_source"];
    if (sandboxPath && /^SKILL\.md$/iu.test(String(raw["name"])) && typeof skill === "string"
      && skill.trim() && !skill.includes("\0") && Buffer.byteLength(skill) <= 1024 * 1024) {
      const bytes = Buffer.from(skill, "utf8");
      if (bytes.toString("utf8") === skill) {
        const copy = embeddedBase64DataUrl("data:text/markdown;base64," + bytes.toString("base64"));
        return this.#allocate("skill:" + copy.sha256, { kind:"file", name:String(raw["name"]), availability:"embedded",
          mime:copy.mime, bytes:copy.byteLength, sha256:copy.sha256, data_base64:copy.dataBase64, ...origin });
      }
    }
    const key = sourceText(raw["id"]) ?? canonicalizeJcs(sparseKey({
      type: "attachment",
      name: raw["name"],
      mime: raw["mime_type"],
      bytes: raw["size_bytes"]
    }));
    return this.#allocate(`attachment\u0000${key}`, {
      kind: "file",
      ...origin,
      availability: raw["availability"] === "missing" || sourceText(raw["error"]) ? "missing" : "metadata_only",
      ...(sourceText(raw["name"]) ? { name: sourceText(raw["name"])! } : {}),
      ...(declaredMime ? { mime: declaredMime } : {}),
      ...(link ? {url:link} : {}),
      ...(nonNegativeInteger(raw["size_bytes"]) !== undefined ? { bytes: nonNegativeInteger(raw["size_bytes"])! } : {})
    });
  }
}

class SourcePool {
  readonly values: JsonObject[] = [];
  readonly #byKey = new Map<string, string>();

  add(raw: JsonObject, fallbackKind: "web" | "past_chat" | "saved_memory" | "file"): string | undefined {
    const declared = sourceText(raw["kind"]);
    const kind = declared === "past_chat" || declared === "saved_memory" ? declared : fallbackKind;
    const url = httpUrl(raw["url"]);
    if (kind === "web" && !url) return undefined;
    const title = sourceText(raw["title"]);
    const snippet = sourceText(raw["snippet"]);
    const key = canonicalizeJcs(sparseKey({ citation_uuid: raw["citation_uuid"], kind, title, snippet, url }));
    const existing = this.#byKey.get(key);
    if (existing) return existing;
    const id = `s${this.values.length + 1}`;
    this.values.push({
      id,
      kind,
      ...(title ? { title } : {}),
      ...(url ? { url } : {}),
      ...(snippet ? { snippet } : {})
    });
    this.#byKey.set(key, id);
    return id;
  }
}

type MermaidRecord = Readonly<{ messageId: string; source: string; dataUrl: string }>;

class MermaidEvidence {
  readonly #records: Array<{ record: MermaidRecord; used: boolean }>;

  constructor(records: readonly MermaidRecord[]) {
    this.#records = records.map((record) => ({ record, used: false }));
  }

  take(ownerIds: readonly string[], source: string): MermaidRecord | undefined {
    const normalized = normalizeMermaidSource(source);
    const found = this.#records.find((entry) => (
      !entry.used
      && ownerIds.includes(entry.record.messageId)
      && normalizeMermaidSource(entry.record.source) === normalized
    ));
    if (!found) return undefined;
    found.used = true;
    return found.record;
  }

  remaining(): readonly MermaidRecord[] {
    return this.#records.filter((entry) => !entry.used).map((entry) => entry.record);
  }
}

function attachRemainingMermaid(
  mermaid: MermaidEvidence,
  contentBySourceId: ReadonlyMap<string, JsonObject[]>,
  resources: ResourcePool,
  limitations: JsonObject[]
): void {
  let orphaned = 0;
  for (const record of mermaid.remaining()) {
    const content = contentBySourceId.get(record.messageId);
    if (content) {
      content.push({ type: "diagram", format: "mermaid", ...(record.source?{source:record.source}:{}), rendered: resources.addRenderedDiagram(record.dataUrl) });
    } else {
      orphaned += 1;
    }
  }
  if (orphaned > 0) limitations.push({ code: "chatgpt-unowned-mermaid-preview", detail: `${orphaned} reading preview(s) lacked a message owner` });
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function sourceIds(raw: JsonValue | undefined, pool: SourcePool, kind: "web" | "past_chat" | "saved_memory"): string[] {
  return unique(values(raw).flatMap((entry) => {
    const source = object(entry);
    const id = source ? pool.add(source, kind) : undefined;
    return id ? [id] : [];
  }));
}

function memorySourceIds(raw: JsonValue | undefined, pool: SourcePool): string[] {
  return unique(values(raw).flatMap((entry) => {
    const source = object(entry);
    if (!source) return [];
    const kind = source["kind"] === "past_chat" ? "past_chat" : "saved_memory";
    const id = pool.add(source, kind);
    return id ? [id] : [];
  }));
}

type ScheduleState = Readonly<{
  components: JsonObject;
  tasks: ReadonlyMap<string, JsonObject>;
  listsByMessage: ReadonlyMap<string, readonly JsonObject[]>;
  current?: JsonObject;
}>;

function objectEntries(value: JsonValue | undefined): Array<readonly [string, JsonObject]> {
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => {
      const record = object(entry);
      return record ? [[String(index), record] as const] : [];
    });
  }
  const record = object(value);
  return record
    ? Object.entries(record).flatMap(([key, entry]) => {
      const child = object(entry);
      return child ? [[key, child] as const] : [];
    })
    : [];
}

function scheduleState(payload: JsonObject): ScheduleState {
  const tasks = new Map<string, JsonObject>();
  const components = object(payload["scheduled_components"]);
  for (const [key, task] of objectEntries(components?.["tasks"])) {
    const id = sourceText(task["id"]) ?? key;
    if (id) tasks.set(id, task);
  }
  const current = object(payload["scheduled_task"]);
  const currentId = sourceText(current?.["id"]);
  if (current && currentId) tasks.set(currentId, current);
  const listsByMessage = new Map<string, JsonObject[]>();
  for (const [, list] of objectEntries(components?.["lists"])) {
    const messageId = sourceText(list["message_id"]);
    if (!messageId) continue;
    const existing = listsByMessage.get(messageId) ?? [];
    existing.push(list);
    listsByMessage.set(messageId, existing);
  }
  return { components: components ?? {}, tasks, listsByMessage, ...(current ? { current } : {}) };
}

function scheduleTaskTitle(task: JsonObject | undefined, fallback?: JsonObject): string | undefined {
  return sourceText(task?.["title"] ?? task?.["display_title"] ?? fallback?.["title"]);
}

function scheduleTaskView(task: JsonObject | undefined, fallback?: JsonObject): JsonObject {
  return taskView(task, fallback);
}

function scheduleListBlocks(item: JsonObject, state: ScheduleState, resources: ResourcePool): JsonObject[] {
  if (item["kind"] !== "assistant") return [];
  const messageId = sourceText(item["message_id"] ?? item["node_id"]);
  if (!messageId) return [];
  return (state.listsByMessage.get(messageId) ?? []).flatMap((list) => {
    const tasks = values(list["tasks"]).flatMap((value) => {
      const row = object(value);
      if (!row) return [];
      const id = sourceText(row["id"]) ?? "";
      if (list["inline"] === true && resources.intelligent?.hasTask(messageId, id)) return [];
      const view = ownedTaskView(state.components, id, row);
      return Object.keys(view).length > 0 ? [view] : [];
    });
    if (tasks.length === 0) return [];
    const allTasksUrl = httpUrl(list["all_tasks_url"]);
    const input: JsonObject = {
      kind: "task-list",
      tasks,
      ...(allTasksUrl ? { all_tasks_url: allTasksUrl } : {})
    };
    return [{
      type: "tool",
      kind: "activity",
      name: "schedule",
      ...(sourceText(list["heading"]) ? { title: sourceText(list["heading"])! } : {}),
      input
    }];
  });
}

function scheduledTaskName(items: readonly JsonObject[], state: ScheduleState): string | undefined {
  const ids = unique(items.flatMap((item) => sourceText(item["scheduled_task_id"]) ? [sourceText(item["scheduled_task_id"])!] : []));
  if (ids.length !== 1) return undefined;
  return scheduleTaskTitle(state.tasks.get(ids[0]!));
}

function scheduledTaskHeader(payload: JsonObject, state: ScheduleState): JsonObject | undefined {
  if (payload["entry_surface"] !== "scheduled_task" || !state.current) return undefined;
  const input = scheduleTaskView(state.current);
  if (Object.keys(input).length === 0) return undefined;
  return {
    type: "tool",
    kind: "activity",
    name: "schedule",
    ...(scheduleTaskTitle(state.current) ? { title: scheduleTaskTitle(state.current)! } : {}),
    input: { kind: "scheduled-task", ...input }
  };
}

function thoughtBlocks(item: JsonObject): JsonObject[] {
  const thoughts = values(item["thoughts"]).flatMap((raw) => {
    const thought = object(raw);
    if (!thought) return [];
    const summary = sourceText(thought["summary"]);
    const body = sourceText(thought["content"]);
    return summary || body ? [{ summary, body }] : [];
  });
  const withBody = new Set(thoughts.filter((entry) => entry.summary && entry.body).map((entry) => entry.summary));
  const seen = new Set<string>();
  const result: JsonObject[] = [];
  for (const thought of thoughts) {
    if (thought.summary && !thought.body && withBody.has(thought.summary)) continue;
    const key = `${thought.summary ?? ""}\u0000${thought.body ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      type: thought.summary ? "reasoning_summary" : "reasoning",
      ...(thought.body ? { text: thought.body } : {}),
      ...(thought.summary ? { title: thought.summary } : {}),
      ...(sourceText(item["effort"]) ? { effort: sourceText(item["effort"])! } : {})
    });
  }
  return result;
}

function recapBlock(item: JsonObject): JsonObject | undefined {
  let title = sourceText(item["text"]);
  if (!title) return undefined;
  const duration = positiveNumber(item["seconds"]);
  if (duration !== undefined && (/^思考了\s*/u.test(title) || /^(?:worked|thought|thinking)\s+for\s+/iu.test(title))) title = "思考";
  return {
    type: "status",
    title,
    ...(duration !== undefined ? { duration } : {}),
    ...(sourceText(item["effort"]) ? { effort: sourceText(item["effort"])! } : {})
  };
}

// Offsets refer to the unmodified text, not the normalized Markdown. Keep
// repeated mentions separate and never infer a skill from an ordinary @name.
function skillMentions(item:JsonObject, blocks:JsonObject[]):JsonObject[] {
  const refs=values(item["skill_mentions"]).filter(isJsonObject).filter(v=>v["symbol"]==="skillMention");
  if(item["kind"]!=="user" || !refs.length)return blocks;
  const parts=values(item["parts"]).filter(isJsonObject).filter(p=>p["type"]==="md");
  const raw=parts.length===1 ? sourceText(parts[0]!["text"]) : undefined;
  if(!raw)return blocks;
  const facts=refs.map(row=>({id:sourceText(row["id"]),start:nonNegativeInteger(row["startIndex"]),end:nonNegativeInteger(row["endIndex"])}))
    .sort((a,b)=>(a.start??0)-(b.start??0));
  let last=0;
  for(const {id,start,end} of facts){
    if(!id||start===undefined||end===undefined||start<last||end<=start||raw[start]!=="@"||end>raw.length)return blocks;
    last=end;
  }
  const html=blocks.filter(b=>b["type"]==="html");
  const plain=blocks.find(b=>b["type"]==="markdown" && b["text"]===raw);
  const escape=(value:string)=>value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
  // Prefer the captured Markdown styling. Only synthesize spans for a plain
  // single body when its export lacks the original rendered article.
  if (!html.length && plain && !/[\x60*_\[\]<>\\$~]|^\s*(?:#|[-+] |\d+\. )/mu.test(raw)) {
    let offset=0, saved="";
    for(const {id,start,end} of facts) {
      saved+=escape(raw.slice(offset,start))+'<span class="cg-skill" data-skill-id="'+escape(id!)+'">'+escape(raw.slice(start,end))+'</span>';
      offset=end!;
    }
    saved+=escape(raw.slice(offset));
    plain["type"]="html";plain["html"]="<p>"+saved.replace(/\r?\n/gu,"<br>")+"</p>";delete plain["text"];
    html.push(plain);
  }
  if(html.length!==1)return blocks;
  const body=parseFragment(String(html[0]!["html"]));
  const spans=htmlElements(body).filter(n=>n.tagName==="span"&&htmlClass(n,"cg-skill"));
  if(spans.length!==facts.length || spans.some((n,i)=>htmlAttribute(n,"data-skill-id")!==facts[i]!.id ||
    htmlText(n)!==raw.slice(facts[i]!.start,facts[i]!.end)))return blocks;
  spans.forEach((node,i)=>{
    const meta=facts[i]!;
    node.attrs.push({name:"data-skill-start",value:String(meta.start)},{name:"data-skill-end",value:String(meta.end)});
    if(Array.isArray(item["selected_hazelnuts"])&&item["selected_hazelnuts"].includes(meta.id!))
      node.attrs.push({name:"data-skill-selected",value:"true"});
  });
  html[0]!["html"]=serialize(body);
  return blocks;
}

function projectParts(
  item: JsonObject,
  resources: ResourcePool,
  limitations: JsonObject[],
  mermaid: MermaidEvidence,
  additionalOwnerIds: readonly string[] = [],
  reading?: ReadonlyMap<string, string>
): JsonObject[] {
  const origin = object(item["assistant_origin"]);
  const commentary = item["kind"] === "assistant" && item["presentation"] === "public_preamble" && origin?.["channel"] === "commentary";
  const completion = (part: JsonObject | undefined): string | undefined => {
    if (!commentary || part?.["type"] !== "md" || typeof part["text"] !== "string") return;
    const match = /^::browser-complete\{title=("(?:[^"\\\r\n]|\\.)*")\}$/u.exec(part["text"].trim());
    if (!match) return;
    try { return sourceText(JSON.parse(match[1]!)); } catch { return; }
  };
  const recorded = values(item["parts"]).some(raw => completion(object(raw))) ? undefined : recordedTextBody(item, additionalOwnerIds, reading, resources, mermaid);
  if (recorded) return skillMentions(item, recorded);
  // Full exports may store a sandbox image only once as a downloadable
  // attachment. Match complete paths on this reply, never just the basename.
  const candidates = values(item["parts"]).filter(isJsonObject).filter(p => (p["type"] === "attachment" || p["type"] === "img") && p["sandbox_path"]
    && (!p["message_id"] || p["message_id"] === item["message_id"]));
  // Library links and sandbox paths are distinct namespaces. An independent
  // native link may stand between paragraphs even when parts stores the file last.
  const library = values(item["parts"]).filter(isJsonObject).filter(p =>
    p["type"] === "attachment" && sourceText(p["library_file_id"])
    && (!p["message_id"] || p["message_id"] === item["message_id"]));
  const placed = new Map<JsonObject,string>(), downloads = new Set<JsonObject>();
  const add = (part: JsonObject, link?: string) => resources.addPart(part, link,
    candidates.includes(part) ? sourceText(part["sandbox_path"]) : undefined);
  const attachment = (part:JsonObject, resource:string):JsonObject => {
    const page = part["type"] === "attachment" && !resources.isEmbedded(resource)
      ? resources.work.fileBlock(sourceText(item["message_id"]) ?? "", part, resource, candidate => {
          const id = resources.addPart(candidate);
          return id && resources.isEmbedded(id) ? id : undefined;
        }) : undefined;
    return page ?? {type:part["type"] === "img" ? "image" : "attachment", resource};
  };
  const paths = new Map<JsonObject,string>(), inline = new Set<JsonObject>();
  function download(part:JsonObject, block:JsonObject, preview=false):JsonObject {
    if(block["type"]==="attachment" && typeof part["sandbox_path"]==="string" && candidates.includes(part)){
      paths.set(block,part["sandbox_path"]);
      if(preview)inline.add(block);
    }
    return block;
  }
  const fileLine = (line:string):JsonObject | undefined => {
    const link = library.length && /^ {0,3}\[([^\]]*)\]\((https:\/\/chatgpt\.com\/library\/?\?[^\s)]+)\)\s*$/iu.exec(line);
    if (link) {
      let url:URL;
      try { url = new URL(link[2]!.replaceAll("&amp;","&")); } catch { return; }
      const ids = url.searchParams.getAll("file_id");
      if(ids.length !== 1 || !ids[0]) return;
      const found=library.filter(p=>p["library_file_id"]===ids[0]);
      if(found.length!==1)return;
      const part=found[0]!;
      const resource=placed.get(part) ?? resources.addPart({...part,source_url:part["source_url"]??url.href},url.href,
        candidates.includes(part) ? sourceText(part["sandbox_path"]) : undefined);
      if(!resource)return;
      placed.set(part,resource); downloads.add(part);
      const block=attachment(part,resource);
      if(block["type"]==="attachment" && link[1])block["text"]=link[1];
      return block;
    }
    const match = /^ {0,3}(!?)\[([^\]]*)\]\(sandbox:([^)]+)\)\s*$/u.exec(line);
    if (!match) return;
    let path = match[3]!;
    try { path = decodeURIComponent(path); } catch { return; }
    const found = candidates.filter(p => p["sandbox_path"] === path);
    if (found.length !== 1) return;
    const part = found[0]!;
    if (match[1] && part["type"]==="attachment" && part["availability"]==="metadata_only" && !part["src"] && !part["resource_id"]) {
      const resource = add(part);
      if (!resource) return;
      downloads.add(part);
      return download(part,{type:"attachment",resource,...(match[2] ? {text:match[2]}:{})});
    }
    if (!match[1] && placed.has(part) && part["availability"]==="embedded_thumbnail") {
      // A link to the original can survive in Light even when only the
      // thumbnail did. Never offer its preview bytes as the linked file.
      const original = resources.addPart({type:"attachment",name:part["name"] ?? match[2]!,id:part["id"] ?? path,availability:"metadata_only"},undefined,path);
      if (original) return download(part,{type:"attachment",resource:original},true);
    }
    const mime = String(part["mime_type"]).toLowerCase();
    const image = /^image\/(?:png|jpeg|gif|webp)$/u.test(mime);
    const tag = /^video\//u.test(mime) ? "video" : /^audio\//u.test(mime) ? "audio" : undefined;
    if (!image && !(resources.interactive && tag)) return;
    if (!match[1] && !placed.has(part)) return;
    const resource = placed.get(part) ?? (image ? resources.addPart({...part, type:"img"}) : add(part));
    if (!resource || !resources.isEmbedded(resource)) return;
    placed.set(part,resource);
    if (part["type"]==="img") downloads.add(part);
    if (match[1] && tag) return resources.media(resource, tag, match[2] || String(part["name"] ?? ""));
    if (!match[1]) { downloads.add(part); return download(part,{type:"attachment", resource, ...(match[2] ? {text:match[2]}:{})},part["type"]==="attachment"); }
    return {type:"image", resource, ...(match[2] ? {alt:match[2]} : {})};
  };
  const result: JsonObject[] = [];
  const ownerIds = unique([
    ...additionalOwnerIds,
    ...[sourceText(item["message_id"]), sourceText(item["node_id"])].filter((entry): entry is string => entry !== undefined)
  ]);
  for (const raw of values(item["parts"])) {
    const part = object(raw);
    if (!part) continue;
    const type = sourceText(part["type"]);
    const completed = completion(part);
    if (completed) { result.push({ type: "status", title: completed }); continue; }
    const intelligent = resources.intelligent?.project(part, ownerIds, source => { const evidence = mermaid.take(ownerIds, source); return evidence ? resources.addRenderedDiagram(evidence.dataUrl) : undefined; });
    const markdown=(text:string) => projectMarkdownWithDiagrams(text, source=>{
      const match=mermaid.take(ownerIds,source);
      return match?resources.addRenderedDiagram(match.dataUrl):undefined;
    }, undefined, candidates.length || library.length ? fileLine : undefined);
    if (intelligent) result.push(...intelligent.flatMap(block=>block["type"]==="markdown"&&typeof block["text"]==="string"?markdown(block["text"]):[block]));
    else if (type === "html") {
      const html = inertHtmlEvidence(sourceText(part["html"]) ?? "").html;
      if (html) result.push({ type: "html", html });
      else if (sourceText(part["markdown"])) result.push(...markdown(String(part["markdown"])));
    } else if (type === "md") {
      const text = sourceText(part["text"]);
      if (text) result.push(...markdown(text));
    } else if (type === "img" || type === "attachment") {
      if (downloads.has(part)) continue;
      const resource = placed.get(part) ?? add(part);
      if (resource) result.push(download(part,attachment(part,resource)));
    } else {
      const text = sourceText(part["text"]);
      if (text) result.push({ type: "unknown", kind: slug(type ?? "chatgpt-part"), text });
      else limitations.push({ code: "chatgpt-unknown-part" });
    }
  }
  return skillMentions(item, paths.size ? deliveryOrder(result,new Map(),paths,inline) : result);
}

function projectItem(
  item: JsonObject,
  resources: ResourcePool,
  sources: SourcePool,
  limitations: JsonObject[],
  mermaid: MermaidEvidence,
  schedule: ScheduleState,
  additionalOwnerIds: readonly string[] = [],
  reading?: ReadonlyMap<string, string>
): JsonObject[] {
  const kind = sourceText(item["kind"]);
  const result: JsonObject[] = [];
  const summary = isSourceSummary(item);
  if (summary) {
    // The canonical references below retain URL/title/excerpt. Preserve any
    // non-derived text too, without inventing a tool invocation or tool Front.
    if (!sourceSummaryIsDerived(item)) {
      const escape = (s: string) => s.replace(/[&<>"']/gu, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
      const body = sourceText(item["text"]);
      if (body) result.push({ type: "html", html: `<details><summary>${escape(sourceText(item["name"]) ?? "检索来源")}</summary><pre>${escape(body)}</pre></details>` });
    }
  } else if (kind === "subagent_activity") {
    result.push(resources.work.activity(item, part => resources.addPart(part)));
  } else if (kind === "thinking") {
    const group = resources.interactive && resources.work.publicSteps(item, row => sources.add(row, "web"));
    if (group) result.push(group);
    result.push(...thoughtBlocks(item).filter(thought => !group || thought["text"] || thought["title"] !== group["title"]));
  } else if (kind === "recap") {
    const recap = recapBlock(item);
    if (recap) result.push(recap);
  } else if (kind === "code" && sourceText(item["recipient"])) {
    result.push({
      type: "tool",
      kind: "call",
      ...(sourceText(item["analysis_call_id"]) ? { call: item["analysis_call_id"]! } : {}),
      ...(sourceText(item["reasoning_title"]) || values(item["reasoning_titles"]).some(v => sourceText(v))
        ? { title: unique([...values(item["reasoning_titles"]), item["reasoning_title"]].flatMap(v => sourceText(v) ? [sourceText(v)!] : [])).join(" · ") } : {}),
      ...(sourceText(item["recipient"]) ? { name: sourceText(item["recipient"])! } : {}),
      ...(sourceText(item["text"]) ? { input: sourceText(item["text"])! } : {})
    });
  } else if (kind === "code") {
    const code = sourceText(item["text"]);
    if (code) result.push({ type: "code", code, ...(sourceText(item["lang"]) ? { language: sourceText(item["lang"])! } : {}) });
  } else if (kind === "tool" && resources.interactive && isJsonObject(item["tool_activity"])) {
    result.push(...resources.work.operations(item));
  } else if (kind === "tool") {
    const output = sourceText(item["text"]);
    const name = sourceText(item["name"]);
    if (output || name) result.push({ type: "tool", kind: "result", ...(sourceText(item["analysis_call_id"]) ? { call: item["analysis_call_id"]! } : {}), ...(name ? { name } : {}), ...(output ? { output } : {}) });
  } else if (kind === "user" || kind === "assistant" || kind === "assistant_asset") {
    result.push(...projectParts(item, resources, limitations, mermaid, additionalOwnerIds, reading));
    result.push(...resources.work.siteBlocks(item, part => resources.addPart(part)));
    if(kind==="assistant")result.push(...resources.space.forReply(sourceText(item["message_id"])??"",part=>resources.addPart(part)));
  } else if (kind==="merged_duplicate" && item["merged_into"]) {
    // Its parent already carries the reply. Keep only newly attributed citations below.
  } else {
    const text = sourceText(item["text"]);
    if (text) result.push({ type: "unknown", kind: slug(kind ?? "chatgpt-item"), text });
    else limitations.push({ code: "chatgpt-unknown-item" });
  }

  result.push(...scheduleListBlocks(item, schedule, resources));

  const web = sourceIds(item["sources"], sources, "web");
  const memory = memorySourceIds(item["memory_sources"], sources);
  const queries = unique(values(item["queries"]).flatMap((value) => sourceText(value) ? [sourceText(value)!] : []));
  if (queries.length > 0) {
    for (const query of queries) result.push({ type: "search", query, ...(web.length > 0 ? { sources: web } : {}) });
  } else if (kind === "tool" && !summary && web.length > 0) {
    result.push({ type: "search", sources: web });
  } else if (web.length > 0) {
    result.push({ type: "citations", sources: web, ...(summary ? { label: sourceText(item["name"]) ?? "检索来源" } : {}) });
  }
  if (memory.length > 0) result.push({ type: "citations", sources: memory });
  const library=values(item["file_citations"]).flatMap(raw=>{
    const file=object(raw),ref=object(file?.["reference"]),citation=object(ref?.["citation"]);
    if(!file||!ref||!citation||file["message_id"]!==item["message_id"]||ref["deleted"]===true)return [];
    const title=sourceText(citation["title"])??sourceText(file["file_id"]);
    const id=title && sources.add({title,citation_uuid:ref["citation_uuid"]??file["file_id"]??null,snippet:citation["snippet"]??""},"file");
    return id?[id]:[];
  });
  if(library.length)result.push({type:"citations",sources:unique(library)});
  return result;
}

async function groupMessages(
  items: JsonValue[],
  resources: ResourcePool,
  sources: SourcePool,
  limitations: JsonObject[],
  mermaid: MermaidEvidence,
  schedule: ScheduleState,
  onProgress?: (completed: number, total: number) => void | Promise<void>,
  reading?: ReadonlyMap<string, string>,
  record?: AdapterParseContext["record"],
  offset = 0,
  dots?: JsonObject, roomIds?:string[]
): Promise<JsonObject[]> {
  const messages: JsonObject[] = [];
  const contentBySourceId = new Map<string, JsonObject[]>();
  let assistant: { content: JsonObject[]; items: JsonObject[]; models: string[]; timestamps: string[]; answerTimestamps: string[] } | undefined;
  let previousId = offset > 0 ? "schedule:header" : undefined;
  const dotEvent=dots?dotEvents(dots):undefined;
  const observe = (id: string, role: string, model?: string): JsonObject => {
    const event=dotEvent?.(id); roomIds?.push(id);
    record?.message(messages.length + offset, { id, ...(previousId ? { parent: previousId } : {}), role:event?.role??role, ...(event?.sourceId?{sourceId:event.sourceId}:{}), ...(event?.name?{name:event.name}:{}), ...(model ? { model } : {}) }); previousId = id;
    return {...(event?.marks?.length?{marks:event.marks}:{}),...(event?.refs?.length?{refs:event.refs}:{})};
  };
  const flushAssistant = (): void => {
    if (!assistant) return;
    const model = assistant.models[0];
    const timestamp = assistant.answerTimestamps.sort().at(-1) ?? assistant.timestamps.sort()[0];
    const name = scheduledTaskName(assistant.items, schedule);
    const answer = assistant.items.find(item => item["kind"] === "assistant" || item["kind"] === "assistant_asset") ?? assistant.items[0];
    const links=observe(sourceText(answer?.["message_id"] ?? answer?.["node_id"]) ?? `group:${messages.length + offset + 1}`, "assistant", model);
    messages.push({ ...links, role: "assistant", ...(name ? { name } : {}), ...(model ? { model } : {}), ...(timestamp ? { timestamp } : {}), content: assistant.content });
    assistant = undefined;
  };
  const prepared = prepareChatGptActivities(items.map(raw => { const item = object(raw); if (!item) throw new TypeError("ChatGPT item sequence contains a non-object entry"); return item; }));
  if (resources.interactive) resources.work.linkSteps(prepared);
  for (const [index, raw] of prepared.entries()) {
    const item = object(raw);
    if (!item) throw new TypeError("ChatGPT item sequence contains a non-object entry");
    if (assistant) {
      const run = sourceText(item["scheduled_task_id"]) ? sourceText(item["message_id"] ?? item["node_id"]) : undefined;
      const priorRun = assistant.items.find(part => sourceText(part["scheduled_task_id"]));
      const priorId = sourceText(priorRun?.["message_id"] ?? priorRun?.["node_id"]);
      const nextId=sourceText(item["message_id"]??item["node_id"]);
      const firstId=sourceText(assistant.items[0]?.["message_id"]??assistant.items[0]?.["node_id"]);
      if ((run || priorId) && run !== priorId || dots && nextId && firstId && nextId!==firstId) flushAssistant();
    }
    if (item["kind"] === "user") {
      flushAssistant();
      const time = messageCreatedAt(item);
      const content = projectItem(item, resources, sources, limitations, mermaid, schedule, [], reading);
      const links=observe(sourceText(item["message_id"] ?? item["node_id"]) ?? `group:${messages.length + offset + 1}`, "user");
      messages.push({ ...links, role: "user", ...(time ? { timestamp: time } : {}), content });
      for (const id of [sourceText(item["message_id"]), sourceText(item["node_id"])]) if (id) contentBySourceId.set(id, content);
    } else {
      assistant ??= { content: [], items: [], models: [], timestamps: [], answerTimestamps: [] };
      assistant.items.push(item);
      const projected = projectItem(item, resources, sources, limitations, mermaid, schedule, [], reading);
      const declaredModel = sourceText(item["model"]);
      if (declaredModel && item["kind"] !== "subagent_activity") for (const block of projected) record?.block(block, { role: "assistant", model: declaredModel });
      assistant.content.push(...projected);
      for (const id of [sourceText(item["message_id"]), sourceText(item["node_id"])]) if (id) contentBySourceId.set(id, assistant.content);
      const model = sourceText(item["model"]);
      if (model && !assistant.models.includes(model)) assistant.models.push(model);
      const time = messageCreatedAt(item);
      if (time) {
        assistant.timestamps.push(time);
        if (item["kind"] === "assistant" || item["kind"] === "assistant_asset") assistant.answerTimestamps.push(time);
      }
    }
    await onProgress?.(index + 1, items.length);
  }
  flushAssistant();
  attachRemainingMermaid(mermaid, contentBySourceId, resources, limitations);
  return messages;
}

type ChatGptRoute = Readonly<{ payload: string; profile: "light" | "full" | "tree" }>;

function chatGptDraft(input: Readonly<{
  context: AdapterParseContext;
  route: ChatGptRoute;
  messages: JsonObject[];
  resources: ResourcePool;
  sources: SourcePool;
  limitations: JsonObject[];
  models: string[];
  currentMessage?: string;
}>): JsonObject {
  const { context, route, messages, resources, sources, limitations, models } = input;
  const messageTimes = messages.flatMap((message) => typeof message["timestamp"] === "string" ? [message["timestamp"] as string] : []).sort();
  const capturedAt = timestamp(context.manifest["captured_at"] ?? context.manifest["exported_at"])
    ?? context.source.fileSystemCapturedAt;
  const title = sourceText(context.payload["title"] ?? context.manifest["title"]);
  const sourceUrl = httpUrl(context.manifest["source_url"] ?? object(context.manifest["source"])?.["url"]);
  const exporterVersion = sourceText(context.manifest["exporter_version"] ?? object(context.manifest["exporter"])?.["version"]);
  const conversationKey = publicSnapshotKey(context) ?? sourceText(context.manifest["conversation_key"]);
  const firstMessageTime = messageTimes[0];
  return {
    source: {
      file: context.source.file,
      sha256: context.source.sha256,
      bytes: context.source.bytes,
      format: "exporter-html",
      payload: route.payload.replaceAll("/", "."),
      profile: route.profile,
      ...(exporterVersion ? { exporter: { id: "chatgpt-bookmarklet", version: exporterVersion } } : {}),
      ...(sourceUrl ? { url: sourceUrl } : {}),
      ...(conversationKey ? { locator: { kind: "exporter_conversation_key", value: conversationKey } } : {}),
      ...(capturedAt ? { captured_at: { value: capturedAt, basis: context.source.fileSystemCapturedAt === capturedAt ? "file_system_earliest" : "manifest" } } : {})
    },
    content_time: { basis: "unavailable" },
    provider: "openai",
    platform: "chatgpt",
    ...(title ? { title } : {}),
    ...(models.length > 0 ? { models } : {}),
    ...(messageTimes.length > 0 ? { message_time: { start: messageTimes[0]!, ...(messageTimes.at(-1) !== messageTimes[0] ? { end: messageTimes.at(-1)! } : {}) } } : {}),
    ...(input.currentMessage ? { current_message: input.currentMessage } : {}),
    messages,
    ...(resources.values.length > 0 ? { resources: resources.values } : {}),
    ...(sources.values.length > 0 ? { sources: sources.values } : {}),
    ...(limitations.length > 0 ? { limitations: unique(limitations.map((entry) => canonicalizeJcs(entry))).map((entry) => JSON.parse(entry) as JsonObject) } : {})
  };
}

// Public snapshots can be exported by any profile. Never infer one from a
// missing graph: a damaged private tree must still fail its graph checks.
function publicSnapshotKey({ manifest, payload }: AdapterParseContext): string | undefined {
  if (manifest["scope"] !== "shared_snapshot" || payload["entry_surface"] !== "public_share") return;
  const snapshot = object(payload["shared_snapshot"]), id = sourceText(snapshot?.["id"]);
  if (!id || !Array.isArray(snapshot?.["rows"]) || !Array.isArray(payload["items"])
    || payload["conversation_id"] !== "shared:" + id || manifest["conversation_id"] !== payload["conversation_id"]) {
    throw new TypeError("ChatGPT shared snapshot identity or rows are inconsistent");
  }
  return "shared:" + id;
}

function publicSnapshotItems(payload: JsonObject): JsonValue[] {
  const byId = new Map<string, JsonValue[]>();
  for (const item of values(payload["items"])) {
    const id = sourceText(object(item)?.["message_id"]);
    if (!id) throw new TypeError("ChatGPT shared item has no message id");
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id)!.push(item);
  }
  const ordered: JsonValue[] = [];
  for (const row of values(object(payload["shared_snapshot"])?.["rows"])) {
    const id = sourceText(object(row)?.["id"]);
    if (!id || !byId.has(id)) throw new TypeError("ChatGPT shared row is missing or repeated");
    ordered.push(...byId.get(id)!);
    byId.delete(id);
  }
  if (byId.size) throw new TypeError("ChatGPT shared items have no matching rows");
  return ordered;
}

export async function parseChatGptItems(context: AdapterParseContext, route: ChatGptRoute): Promise<JsonObject> {
  const resources = new ResourcePool(context);
  const sources = new SourcePool();
  const limitations: JsonObject[] = [];
  const items = publicSnapshotKey(context) ? publicSnapshotItems(context.payload) : values(context.payload["items"]);
  const mermaid = new MermaidEvidence(context.reading?.mermaid ?? []);
  const schedule = scheduleState(context.payload);
  const header = scheduledTaskHeader(context.payload, schedule);
  const roomIds:string[]=header?["schedule:header"]:[];
  if (header) context.record?.message(0, { id: "schedule:header", role: "system" });
  const messages = [
    ...(header ? [{
      role: "system",
      ...(sourceText(header["title"]) ? { name: sourceText(header["title"])! } : {}),
      content: [header]
    }] : []),
    ...await groupMessages(items, resources, sources, limitations, mermaid, schedule, context.onProgress, readingBodyMap(context), context.record, header ? 1 : 0, object(context.payload["dots_timeline"]) ?? (context.payload["entry_surface"]==="dots"?{}:undefined),roomIds)
  ];
  const models = unique(items.flatMap((value) => {
    const item = object(value);
    return item && sourceText(item["model"]) ? [sourceText(item["model"])!] : [];
  }));
  const dot=context.record && context.payload["entry_surface"]==="dots" && context.payload["dots_timeline"] ? dotTimeline(context.payload,messages,roomIds,context.record,part=>resources.addPart(part)) : {};
  return {...chatGptDraft({ context, route, messages, resources, sources, limitations, models }),...dot};
}

function stringValues(value: JsonValue | undefined): string[] {
  return values(value).flatMap((entry) => typeof entry === "string" && entry.length > 0 ? [entry] : []);
}

type TreeTurn = Readonly<{
  key: string;
  value: JsonObject;
  parent?: string;
  children: readonly string[];
  nodes: readonly string[];
}>;

function orderedTreeTurns(payload: JsonObject, limitations: JsonObject[]): TreeTurn[] {
  const record = object(payload["turns"]);
  if (!record) throw new TypeError("ChatGPT Tree payload has no turn graph");
  const turns = new Map<string, TreeTurn>();
  for (const [key, raw] of Object.entries(record)) {
    const value = object(raw);
    if (!value) throw new TypeError("ChatGPT Tree contains a non-object turn");
    const declared = sourceText(value["id"]);
    if (declared && declared !== key) throw new TypeError("ChatGPT Tree turn key and id disagree");
    turns.set(key, {
      key,
      value,
      ...(sourceText(value["parent"]) ? { parent: sourceText(value["parent"])! } : {}),
      children: stringValues(value["children"]),
      nodes: stringValues(value["node_ids"])
    });
  }

  const roots: string[] = [];
  const addRoot = (key: string): void => {
    if (turns.has(key) && !roots.includes(key)) roots.push(key);
  };
  for (const key of stringValues(payload["turn_roots"])) addRoot(key);
  for (const turn of turns.values()) {
    if (!turn.parent) {
      addRoot(turn.key);
    } else if (!turns.has(turn.parent)) {
      addRoot(turn.key);
      limitations.push({ code: "source_parent_omitted", detail: "A ChatGPT Tree turn referenced a parent omitted by the source payload" });
    } else if (!turns.get(turn.parent)!.children.includes(turn.key)) {
      throw new TypeError("ChatGPT Tree parent and child lists disagree");
    }
    const seenChildren = new Set<string>();
    for (const child of turn.children) {
      if (seenChildren.has(child)) throw new TypeError("ChatGPT Tree contains a duplicate child link");
      seenChildren.add(child);
      const target = turns.get(child);
      if (!target) {
        limitations.push({ code: "source_child_omitted", detail: "A ChatGPT Tree turn referenced a child omitted by the source payload" });
      } else if (target.parent !== turn.key) {
        throw new TypeError("ChatGPT Tree child and parent links disagree");
      }
    }
  }

  const ordered: TreeTurn[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (key: string): void => {
    const current = state.get(key);
    if (current === "done") return;
    if (current === "visiting") throw new TypeError("ChatGPT Tree turn graph contains a cycle");
    const turn = turns.get(key);
    if (!turn) return;
    state.set(key, "visiting");
    ordered.push(turn);
    for (const child of turn.children) visit(child);
    state.set(key, "done");
  };
  for (const root of roots) visit(root);
  if (ordered.length !== turns.size) throw new TypeError("ChatGPT Tree has no complete parent-first traversal");
  return ordered;
}

function treeRole(value: JsonValue | undefined): Readonly<{ role: "user" | "assistant" | "system" | "tool" | "other"; name?: string }> {
  const role = sourceText(value);
  if (role === "user" || role === "assistant" || role === "system" || role === "tool") return { role };
  return { role: "other", name: role ?? "ChatGPT" };
}

function treeRenderedMermaid(payload: JsonObject): readonly Readonly<{ messageId: string; source: string; dataUrl: string }>[] {
  const rendered = object(payload["rendered_turns"]);
  if (!rendered) return [];
  return Object.entries(rendered).flatMap(([turn, value]) => (
    typeof value === "string" ? extractMermaidCardsFromFragment(value, turn) : []
  ));
}

export async function parseChatGptTree(context: AdapterParseContext, route: ChatGptRoute): Promise<JsonObject> {
  if (publicSnapshotKey(context)) return parseChatGptItems(context, route);
  if (context.payload["entry_surface"] === "scheduled_task" && Array.isArray(context.payload["items"])) {
    return parseChatGptItems(context, route);
  }
  const resources = new ResourcePool(context, context.payload["resources"]);
  const sources = new SourcePool();
  const limitations: JsonObject[] = [];
  const renderedMermaid = treeRenderedMermaid(context.payload);
  const mermaid = new MermaidEvidence(renderedMermaid.length > 0 ? renderedMermaid : context.reading?.mermaid ?? []);
  const schedule = scheduleState(context.payload);
  const turns = orderedTreeTurns(context.payload, limitations);
  const reading = readingBodyMap(context);
  const messageIds = new Map(turns.map((turn, index) => [turn.key, `m${index + 1}`]));
  const itemsByNode = object(context.payload["items_by_node"]) ?? {};
  const contentBySourceId = new Map<string, JsonObject[]>();
  const allModels: string[] = [];
  const totalItems = turns.reduce((total, turn) => total + turn.nodes.reduce((count, node) => count + values(itemsByNode[node]).length, 0), 0);
  let completedItems = 0;
  const messages: JsonObject[] = [];

  for (const [index, turn] of turns.entries()) {
    const items = prepareChatGptActivities(turn.nodes.flatMap((node) => {
      const rawItems = itemsByNode[node];
      if (rawItems === undefined) return [];
      if (!Array.isArray(rawItems)) throw new TypeError("ChatGPT Tree node items are not an array");
      return rawItems.map((value) => {
        const item = object(value);
        if (!item) throw new TypeError("ChatGPT Tree node contains a non-object item");
        return item;
      });
    }));
    const content: JsonObject[] = [];
    const models: string[] = [];
    const timestamps: string[] = [];
    const answerTimestamps: string[] = [];
    if (resources.interactive) resources.work.linkSteps(items);
    for (const item of items) {
      const projected = projectItem(item, resources, sources, limitations, mermaid, schedule, [turn.key], reading);
      const declaredModel = sourceText(item["model"]);
      if (declaredModel && item["kind"] !== "subagent_activity") for (const block of projected) context.record?.block(block, { role: "assistant", model: declaredModel });
      content.push(...projected);
      for (const id of [sourceText(item["message_id"]), sourceText(item["node_id"])]) if (id) contentBySourceId.set(id, content);
      const model = sourceText(item["model"]);
      if (model && !models.includes(model)) models.push(model);
      if (model && !allModels.includes(model)) allModels.push(model);
      const time = messageCreatedAt(item);
      if (time) {
        timestamps.push(time);
        if (item["kind"] === "assistant" || item["kind"] === "assistant_asset") answerTimestamps.push(time);
      }
      completedItems += 1;
      await context.onProgress?.(completedItems, totalItems);
    }
    contentBySourceId.set(turn.key,content);
    const role = treeRole(turn.value["role"]);
    const parent = turn.parent ? messageIds.get(turn.parent) : undefined;
    context.record?.message(index, { id: turn.key, ...(turn.parent ? { parent: turn.parent } : {}), role: role.role, ...(models[0] ? { model: models[0] } : {}) });
    const time = role.role === "assistant"
      ? answerTimestamps.sort().at(-1) ?? timestamps.sort()[0]
      : timestamps.sort()[0];
    const name = role.role === "assistant" ? scheduledTaskName(items, schedule) : role.name;
    messages.push({
      id: messageIds.get(turn.key)!,
      ...(parent ? { parent } : {}),
      role: role.role,
      ...(name ? { name } : {}),
      ...(models.length === 1 ? { model: models[0]! } : {}),
      ...(time ? { timestamp: time } : {}),
      content
    });
  }
  attachRemainingMermaid(mermaid, contentBySourceId, resources, limitations);
  const currentTurn = sourceText(context.payload["current_turn"]);
  const currentMessage = currentTurn ? messageIds.get(currentTurn) : undefined;
  return chatGptDraft({
    context,
    route,
    messages,
    resources,
    sources,
    limitations,
    models: allModels,
    ...(currentMessage ? { currentMessage } : {})
  });
}

export const chatGptLightAdapter: SourceAdapter = Object.freeze({
  manifest: CHATGPT_LIGHT_MANIFEST,
  parse: (context) => parseChatGptItems(context, {
    payload: "osis.chatgpt.chat-export/light-items-v2",
    profile: "light"
  })
});
