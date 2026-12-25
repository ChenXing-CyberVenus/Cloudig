import { isJsonObject, type JsonObject, type JsonValue } from "../../core/contracts/types.mts";
import type { RecordExtractionObserver } from "../../app/parser/adapter.mts";

const rows = (value: JsonValue | undefined): JsonObject[] => Array.isArray(value) ? value.filter(isJsonObject) : [];
const text = (value: JsonValue | undefined): string => typeof value === "string" ? value : "";

/** Both item exports and the tree carry these source-local IDs. Thread IDs
 * designate speakers; completion IDs designate turns within that speaker. */
export class ChatGptWork {
  private readonly threads = new Map<string, JsonObject>();
  private readonly sites = new Map<string, JsonObject>();
  private readonly deliveries = new Map<string, JsonObject[]>();
  private readonly pages = new Map<string, JsonObject[]>();
  private readonly pageLinks = new Map<string, JsonObject[]>();
  private readonly fileParts = new Map<string, JsonObject>();

  private readonly record: RecordExtractionObserver | undefined;
  constructor(payload: JsonObject, sites?: JsonObject, record?: RecordExtractionObserver, space?: JsonObject) {
    this.record = record;
    for (const page of rows(space?.["pages"])) this.pages.set(text(page["page_id"]), rows(page["files"]));
    for (const link of rows(space?.["messages"])) {
      const owner = text(link["message_id"]);
      if (owner) this.pageLinks.set(owner, [...this.pageLinks.get(owner) ?? [], link]);
    }
    if (this.pages.size) {
      for (const item of rows(payload["items"])) for (const part of rows(item["parts"])) {
        if (part["type"] === "attachment" && text(part["src"]).startsWith("data:") && text(part["id"])) this.fileParts.set(text(part["id"]), part);
      }
    }
    for (const card of rows(payload["subagent_cards"])) this.threads.set(text(card["thread_id"]), card);
    for (const project of rows(sites?.["projects"])) this.sites.set(text(project["project_id"]), project);
    for (const link of rows(sites?.["messages"])) {
      const id = text(link["message_id"]);
      if (id) this.deliveries.set(id, [...this.deliveries.get(id) ?? [], link]);
    }
  }

  // Each caller supplies exactly one linear path or one tree turn. A link
  // must name a unique group and step here. Never join across branches.
  readonly #operations = new WeakMap<JsonObject, JsonObject[]>();
  readonly #joined = new WeakSet<JsonObject>();
  linkSteps(items: JsonObject[]): void {
    let first = 0;
    for (let i = 0; i <= items.length; i++) {
      if (i < items.length && items[i]!["kind"] !== "user") continue;
      if (first < i) this.#linkRun(items.slice(first, i));
      first = i + 1;
    }
  }

  #linkRun(items: JsonObject[]): void {
    const steps = new Map<string, JsonObject | null>();
    for (const item of items) {
      const group = item["activity_group"], owner = text(item["message_id"]);
      if (item["kind"] !== "thinking" || !owner || !isJsonObject(group)) continue;
      for (const step of rows(group["items"])) {
        const key = JSON.stringify([owner, step["id"]]);
        steps.set(key, steps.has(key) ? null : step);
      }
    }
    for (const item of items) {
      const data = item["tool_activity"];
      if (!isJsonObject(data) || !text(data["group_step_id"])) continue;
      const step = steps.get(JSON.stringify([data["group_message_id"], data["group_step_id"]]));
      if (!step || item["text"] || item["kind"] !== "tool") continue;
      const operations = this.#operations.get(step) ?? [];
      operations.push(...this.operations(item));
      this.#operations.set(step, operations);
      this.#joined.add(item);
    }
  }
  operations(item: JsonObject): JsonObject[] {
    const data = item["tool_activity"];
    if (!isJsonObject(data) || this.#joined.has(item)) return [];
    const tool = isJsonObject(data["invoked_resource"]) ? data["invoked_resource"] : {};
    const name = text(item["name"]) || text(tool["app_name"]);
    const screens = rows(data["browser_screenshots"]);
    const details = screens.map(r => text(r["tool_summary"])).filter(Boolean);
    const providers = [...new Set(screens.map(r => text(r["provider"])).filter(Boolean))];
    const status = text(data["status"]);
    const output = [text(item["text"]), ...providers, status].filter(Boolean).join("\n");
    return [{ type: "tool", kind: "activity", ...(name ? {name} : {}),
      ...(details.length ? {title:details.join("\n")} : name ? {title:name} : {}),
      ...(status ? {status} : {}), ...(output ? {output} : {}) }];
  }

  publicSteps(item: JsonObject, reference: (source: JsonObject) => string | undefined): JsonObject | undefined {
    const group = item["activity_group"];
    if (!isJsonObject(group)) return;
    const content: JsonObject[] = [];
    for (const step of rows(group["items"])) {
      const title = text(step["label"]) || text(step["toolName"]) || text(step["type"]);
      const queries = Array.isArray(step["queries"]) ? step["queries"].map(q => isJsonObject(q) ? text(q["query"] ?? q["text"]) : text(q)).filter(Boolean) : [];
      const service=text(step["namespace"])||text(step["connectorId"]);
      const detail = [...new Set([service,text(step["toolName"]),...queries].filter(v=>v&&v!==title))].join("\n");
      const refs = [...new Set(rows(step["resources"]).flatMap(row => reference(row) ?? []))];
      if (title) content.push({ type: "text", text: [title, detail].filter(Boolean).join("\n") });
      else if (detail) content.push({ type: "text", text: detail });
      content.push(...this.#operations.get(step) ?? []);
      if (refs.length) content.push({ type: "citations", sources: refs });
    }
    if (content.length) return { type: "status", title: text(group["title"]) || text(item["title"]) || "Work", content };
  }

  // Only an existing attachment can offer a Space version. A text-only page
  // reference is not evidence that these files belonged to that earlier reply.
  fileBlock(owner: string, part: JsonObject, originalResource: string, embedded: (p: JsonObject) => string | undefined): JsonObject | undefined {
    const name = text(part["name"]), original = text(part["id"] ?? part["resource_id"]);
    if (!name) return;
    const files: JsonObject[] = [], versions: JsonObject[] = [], seen = new Set<string>();
    for (const link of this.pageLinks.get(owner) ?? []) {
      const page = text(link["page_id"]), originals = link["originals"];
      for (const file of this.pages.get(page) ?? []) {
        const id = text(file["file_id"]), ref = text(file["resource_id"]);
        if (!id || file["name"] !== name || file["error"]) continue;
        const mapped = isJsonObject(originals) ? text(originals[id]) : "";
        if (mapped && mapped !== original) continue;
        const direct = text(file["src"]), referred = this.fileParts.get(ref);
        const candidate = direct.startsWith("data:") ? {type:"attachment", name, src:direct, embedded_size:file["size_bytes"] ?? null}
          : referred ?? (ref ? {type:"attachment", name, resource_id:ref} : undefined);
        if (!candidate) continue;
        const resource = embedded(candidate);
        if (!resource) continue;
        if (mapped && mapped === original) return {type:"attachment", resource};
        if (seen.has(id)) continue;
        seen.add(id);
        const path = "version-" + (files.length + 1);
        files.push({path, resource});
        versions.push({path, name, page_id:page, file_id:id});
      }
    }
    if (files.length) return {type:"box", source:"chatgpt.com_space_files", format:"structured", title:name,
      files:[{path:"original",resource:originalResource}, ...files], data:{versions}};
  }

  activity(item: JsonObject, addPart?: (part: JsonObject) => string | undefined): JsonObject {
    const event = isJsonObject(item["subagent_event"]) ? item["subagent_event"] : {};
    const raw = isJsonObject(event["raw"]) ? event["raw"] : {};
    const thread = text(event["thread"]), card = this.threads.get(thread);
    const name = text(card?.["displayName"]) || text(card?.["agent_path"]) || text(raw["agentPath"]);
    const action = text(event["action"]) || "activity";
    const block: JsonObject = { type: "status", title: `Subagent · ${action}${name ? " · " + name : ""}` };
    const content: JsonObject[] = [];
    const icon = text(card?.["icon_data"]);
    if (icon.startsWith("data:image/") && addPart) {
      const resource = addPart({type:"img",src:icon});
      if (resource) content.push({type:"image",purpose:"agent_icon",resource});
    }
    if (action === "started" && text(card?.["prompt"])) content.push({type:"markdown",text:card!["prompt"]!});
    // Only a completed event owns its final. A pending/interrupted thread can
    // supply a status, but a parent's description is never the child's answer.
    const turns = rows(card?.["turns"]);
    const id = text(raw["id"]);
    const turn = turns.find(t => id === "subagent-completed-" + t["id"])
      ?? (action === "completed" && !id.startsWith("subagent-completed-") && turns.length === 1 ? turns[0] : undefined);
    if (action === "completed" && turn) {
      const answer = rows(turn["items"]).filter(i => i["type"] === "agentMessage" && i["phase"] === "final_answer" && text(i["text"])).at(-1);
      if (answer) content.push({ type: "markdown", text: answer["text"]! });
    } else if (action === "started" && turns.length === 1 && turns[0]?.["status"] === "interrupted") {
      block["title"] = `Subagent · interrupted${name ? " · " + name : ""}`;
    }
    if (content.length) block["content"] = content;
    if (thread) this.record?.block(block, { role: "assistant", sourceId: "agent-thread:" + thread, ...(name ? { name } : {}) });
    return block;
  }

  ownsSite(message: string, project: string): boolean {
    return this.sites.has(project) && !!this.deliveries.get(message)?.some(link => link["project_id"] === project);
  }

  siteBlocks(item: JsonObject, addPart: (part: JsonObject) => string | undefined): JsonObject[] {
    const result: JsonObject[] = [];
    for (const link of this.deliveries.get(text(item["message_id"])) ?? []) {
      const project = this.sites.get(text(link["project_id"]));
      if (!project) continue;
      const title = text(project["title"]) || "ChatGPT Site";
      const preview = text(project["preview"]);
      const image = preview.startsWith("data:image/") ? addPart({ type: "img", src: preview, name: title }) : undefined;
      const data: JsonObject = { project_id: link["project_id"]! };
      for (const key of ["url", "version_at_capture"]) if (project[key] !== undefined) data[key] = project[key]!;
      if (link["deployment_id"]) data["deployment_id"] = link["deployment_id"]!;
      result.push({ type: "box", source: "chatgpt.com_site", format: "structured", title, data,
        ...(image ? { files: [{ path: "preview", resource: image }] } : {}) });
      const document = text(project["document"]);
      if (document.startsWith("data:text/html")) {
        const resource = addPart({ type: "attachment", name: "index.html", src: document, embedded_size: project["document_bytes"] ?? null });
        if (resource) result.push({ type: "window", source: "chatgpt.com_site", format: "html", title, data,
          files: [{ path: "index.html", resource }], entry: "index.html" });
      }
    }
    return result;
  }
}
