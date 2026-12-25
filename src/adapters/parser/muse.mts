import { museProjects } from "./muse-project.mts";
import { MuseReplyTargets } from "../../core/records/muse-replies.mts";
import { emojiGroups } from "./source-marks.mts";
import { createHash } from "node:crypto";
import type { JsonObject, JsonValue } from "../../core/contracts/types.mts";
import type { AdapterParseContext, SourceAdapter } from "../../app/parser/adapter.mts";
import { projectMarkdownWithDiagrams } from "./markdown-diagrams.mts";
import { SurfaceRecord, iso, list, obj, safeVirtualPath, str, web } from "./surface-record.mts";

const hash = (source: string) => createHash("sha256").update(source.replace(/\r\n?/gu, "\n").trim()).digest("hex");
const lines = (...parts: unknown[]) => parts.map(str).filter(Boolean).join("\n\n");
const keyOf = (item: JsonObject) => str(item["widget_id"] ?? item["id"]);
const description = (v: JsonValue | undefined) => str(v) || (v && typeof v === "object" ? JSON.stringify(v, null, 2) : "");
const cardType = (kind: string) => "muse.ai_" + kind.replace(/\s+/gu, "-");

const marker = (s: JsonObject) => s["kind"]==="subagent_started" || s["kind"]==="subagent_finished";
const actorId = (s: JsonObject) => str(s["agent_id"]) || (marker(s) ? str(s["subject_id"]) : "");
const delegated = (s: JsonObject) => marker(s) || Number(s["agent_depth"]) > 0;

// A goal timestamp may mark completion, not the position at which delegation
// started. Explicit linked_seq takes precedence over either clock.
function activityTime(item: JsonObject): string | undefined {
  let time=iso(item["timestamp"]);
  const steps=list(obj(item["details"])["goal_actions"]);
  if (steps.some(delegated)) for(const step of steps) {
    const at=iso(step["created_at"]);
    if (at && (!time || at<time)) time=at;
  }
  return time;
}

function activity(out: SurfaceRecord, item: JsonObject, media: MuseResources): JsonObject {
  const d = obj(item["details"]), goal = obj(d["goal"]), root=str(d["activity_thread_agent_id"]);
  const actions=list(d["goal_actions"]);
  const actors=new Set(actions.filter(delegated).map(actorId).filter(id=>id && id!==root));
  const steps = actions.map((step): JsonObject => {
    const result: JsonObject = {
      type: "tool", kind: "activity", name: str(step["kind"]) || "Muse",
      title: str(step["title"] || step["kind"] || item["title"]) || "Muse",
      ...(step["status"] ? { status: str(step["status"]) } : {}),
      output: media.restoreReport(step)
    };
    const actor = actorId(step);
    return actors.has(actor) ? out.observe(result, { role: "assistant", sourceId: "agent-thread:" + actor }) : result;
  });
  const title = str(item["title"] || goal["name"] || item["type"]) || "Muse";
  const text = lines(item["subtitle"], item["status_title"], d["finish_message"]);
  const summary = lines(item["subtitle"], item["status_title"]);
  if (steps.length && summary) steps.unshift({ type: "markdown", text: summary });
  if (steps.length && d["finish_message"]) steps.push({ type: "markdown", text: str(d["finish_message"]) });
  return { type: "status", title, ...(steps.length ? { content: steps } : text ? { text, format: "markdown" } : {}) };
}

function byOwner(entries: JsonObject[]): Map<string, JsonObject[]> {
  const groups = new Map<string, JsonObject[]>();
  for (const item of entries) {
    const id = str(item["owner"]);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(item);
  }
  return groups;
}

class MuseResources {
  readonly byOwner: Map<string, JsonObject[]>;
  readonly byId = new Map<string, JsonObject>();
  readonly #previews = new Map<string, Set<string>>();
  readonly #pool: SurfaceRecord;
  readonly #blobs: JsonObject;
  readonly #resolved = new Map<JsonObject, string>();
  constructor(payload: JsonObject, pool: SurfaceRecord) {
    this.#pool = pool;
    for(const event of list(payload["system_events"])) {
      const details=obj(obj(event["item"])["details"]);
      for(const task of list(details["tasks"])) {
        const id=str(task["agent_id"]);
        const preview=str(task["response_preview"]).replace(/(?:\.{3}|…)$/u,"").trim();
        if(!id || !preview.includes("\n")) continue;
        const options=this.#previews.get(id) ?? new Set<string>();
        options.add(preview);this.#previews.set(id,options);
      }
    }
    this.#blobs = obj(payload["blobs"]);
    const rows = list(payload["resources"]);
    this.byOwner = byOwner(rows);
    for (const row of rows) {
      const id = str(row["id"]);
      if (!id || this.byId.has(id)) throw new TypeError("Invalid Muse resource id");
      this.byId.set(id, row);
    }
  }
  // The service sometimes flattens a Markdown file into the last paragraph
  // of a report. Recover only whitespace from a uniquely matching local body.
  restoreReport(step: JsonObject): JsonObject {
    const raw=step["report"];
    if (step["kind"]!=="subagent_finished" || typeof raw!=="string" || /[\r\n]/u.test(raw)) return step;
    const previews=this.#previews.get(actorId(step));
    const matches=previews && [...previews].filter(p=>raw.startsWith(p.replace(/\s+/gu," ")));
    const lead=matches?.length===1 ? matches[0] : undefined;
    const restoredLead=lead ? lead + raw.slice(lead.replace(/\s+/gu," ").length) : raw;
    const fallback=lead ? {...step,report:restoredLead} : step;
    if(!raw.includes("sandbox://"))return fallback;
    const paths=new Set([...raw.matchAll(/\]\(sandbox:\/\/\/?([^()\s]+)\)/gu)].map(m=>m[1]));
    const trimmed=restoredLead.trimEnd();
    let match: string | undefined;
    for(const file of this.byId.values()) {
      const path=str(file["path"]).replace(/^\//u,"");
      if(!paths.has(path) || !(file["mime"]==="text/markdown" || /\.(?:md|mdown|markdown)$/iu.test(path))) continue;
      const digest=str(file["blob_id"]), uri=str(this.#blobs[digest]);
      if(!uri || !uri.startsWith("data:")) continue;
      const bytes=Buffer.from(uri.slice(uri.indexOf(",")+1),"base64");
      if(createHash("sha256").update(bytes).digest("hex")!==digest) continue;
      let source:string;
      try {source=new TextDecoder("utf-8",{fatal:true}).decode(bytes).trim();} catch { continue; }
      if(!source.includes("\n"))continue;
      const flat=source.replace(/\s+/gu," ");
      if(!flat || !trimmed.endsWith(flat))continue;
      const prefix=trimmed.slice(0,-flat.length);
      if(prefix && !/\s$/u.test(prefix))continue;
      const restored=prefix.trimEnd() + (prefix.trim() ? "\n\n" : "") + source;
      if(match && match!==restored)return fallback;
      match=restored;
    }
    return match ? {...step,report:match} : fallback;
  }
  resolve(row: JsonObject): string {
    const existing = this.#resolved.get(row);
    if (existing) return existing;
    const hash = str(row["blob_id"]), name = str(row["name"]);
    let uri = str(this.#blobs[hash]), mime = (str(row["stored_type"]) || str(row["mime"])).split(";")[0]!;
    if (!mime || mime === "application/octet-stream") {
      const inferred = /\.md$/iu.test(name) ? "text/markdown" : /\.csv$/iu.test(name) ? "text/csv" : /\.txt$/iu.test(name) ? "text/plain" : "";
      if (inferred) {
        mime = inferred;
        uri = uri.replace(/^data:(?:application\/octet-stream)?;/iu,"data:"+mime+";");
      }
    }
    const kind = /^(audio|video|image)\//u.test(mime) ? mime.split("/")[0]! : "file";
    const original: JsonObject = {};
    if (typeof row["source_size"] === "number" && Number.isSafeInteger(row["source_size"]) && row["source_size"] >= 0) original["bytes"] = row["source_size"];
    if (/^[a-f0-9]{64}$/u.test(str(row["source_sha256"]))) original["sha256"] = row["source_sha256"]!;
    const evidence = Object.keys(original).length ? original : undefined;
    if (row["status"] === "embedded" && (!uri || !hash)) throw new TypeError("Missing embedded Muse resource");
    const id = uri ? this.#pool.dataUri(uri, kind, name, hash, typeof row["stored_bytes"] === "number" ? row["stored_bytes"] : undefined, evidence)
      : this.#pool.unavailable(kind, name, mime, str(row["status"]), web(row["url"]), evidence);
    this.#resolved.set(row, id);
    return id;
  }
  attachment(row: JsonObject): JsonObject {
    const resource = this.resolve(row), name = str(row["name"]);
    return row["kind"] === "image" && row["status"] === "embedded"
      ? { type: "image", resource, ...(name ? { alt: name } : {}) }
      : { type: "attachment", resource, ...(name ? { text: name } : {}) };
  }
}

async function parseMuse(ctx: AdapterParseContext, profile: "light" | "full"): Promise<JsonObject> {
  const { manifest, payload } = ctx;
  const out = new SurfaceRecord(ctx), media = new MuseResources(payload, out);
  const rows = list(payload["messages"]), models = new Set<string>();
  const projects=museProjects(payload,out),rootId=str(payload["agent_id"]),agent=obj(payload["agent_profile"]);
  const rootName=rootId && agent["agent_id"]===rootId ? str(agent["name"]).trim() : "";
  const spaces = new Map(list(payload["spaces"]).map(s => [str(s["slug"]), s]));
  const schedules = new Map(list(payload["schedules"]).map(s => [str(s["id"]), s]));
  const systems = byOwner(list(payload["system_events"]));
  const linked = new Map<string, JsonObject[]>(), targets = new MuseReplyTargets();
  for (const row of rows) {
    const event = obj(row["event"]), id = str(event["message_id"]);
    targets.add(id || "event:" + str(row["key"]), event["role"] === "assistant",
      str(row["view_id"]), str(obj(event["payload"])["host_message_id"]));
  }
  // The source sequence is authoritative, including messages with identical or inverted clocks.
  // Only unlinked activity records are inserted by time, never re-sort the messages.
  const independent: { item: JsonObject; time: string | undefined }[] = [], sequence = new Set(rows.map(r => str(obj(r["event"])["seq"])));
  for (const a of list(payload["activities"])) {
    const seq = str(a["linked_seq"]);
    if (seq && sequence.has(seq)) {
      if (!linked.has(seq)) linked.set(seq, []);
      linked.get(seq)!.push(a);
    } else independent.push({item:a,time:activityTime(a)});
  }
  // Undated entries must not block the dated queue. The clocks are ISO UTC.
  independent.sort((a,b) => a.time===b.time ? 0 : !a.time ? 1 : !b.time || a.time < b.time ? -1 : 1);
  let next = 0;
  function flush(before?: string) {
    while (next < independent.length) {
      const {item:a,time} = independent[next]!;
      if (before && (!time || time >= before)) break;
      out.push("activity:" + (str(a["message_id"]) || next), "system", time, [activity(out, a, media)]);
      next++;
    }
  }
  const citations = new Map<string, string>();
  function citationKey(e: JsonObject) {
    const t = str(obj(obj(e["payload"])["metadata"])["root_message_execution_id"]);
    return t ? JSON.stringify([t,list(e["resources"]).filter(c => c["kind"] === "citation")]) : "";
  }
  for (const row of rows) {
    const key = citationKey(obj(row["event"]));
    if (key) citations.set(key, str(row["key"]));
  }
  for (const [index, row] of rows.entries()) {
    const key = str(row["key"]), e = obj(row["event"]), p = obj(e["payload"]), meta = obj(p["metadata"]);
    const id = str(e["message_id"]) || "event:" + key, time = iso(e["occurred_at_ms"] ?? meta["started_at_ms"]);
    if (time) flush(time);
    const role = meta["message_kind"] === "subscription_callback_delivery" ? "system" : str(e["role"]) || "system";
    const origin = obj(meta["message_origin"]);
    const model = role === "assistant" ? str(meta["model_name"]) : "";
    if (model) models.add(model);
    const sources = media.byOwner.get(key) ?? [], at = (slot: string) => sources.filter(r => r["slot"] === slot);
    const blocks: JsonObject[] = [];
    const receipts: JsonObject[] = [];
    for (const system of systems.get(key) ?? []) {
      const item = obj(system["item"]), title = str(item["title"] || item["type"]) || "Muse";
      const destination = role==="user" && item["type"]==="task_running" ? receipts : blocks;
      destination.push(out.observe({ type: "tool", kind: "activity", name: str(item["type"]) || "Muse", title, output: item }, { role: "system" }));
    }
    const quote = obj(p["reply_to_target"]), ref = targets.resolve(str(quote["message_id"] || p["reply_to_message_id"] || e["reply_to_message_id"]));
    const quoteText = str(quote["text"] ?? p["reply_to_text"]);
    if (quoteText && (!ref || ref===id)) {
      const excerpt = quoteText.replace(/\[\[hatch_widget:[^\]]+\]\]/gu, "▣").trim();
      blocks.push({ type: "box", source: "muse.ai_reply", format: "structured", data: { text: excerpt } });
    }
    if (str(p["source"]).startsWith("runtime.voice")) blocks.push({ type: "box", source: "muse.ai_voice", format: "structured", data: { origin: p["source"]! } });
    if (role === "user" && origin["kind"] === "options_widget" && origin["widget_id"]) {
      blocks.push({ type: "box", source: "muse.ai_choice", format: "structured", data: { origin } });
    }
    const cards = [...(p["kind"] && p["data"] ? [p] : []), ...list(p["widgets"])];
    const shown = new Set<number>();
    function card(position: number) {
      if (shown.has(position)) return;
      shown.add(position);
      const b = cards[position]!, d = obj(b["data"]), kind = str(b["kind"]) || "card", slot = "c" + position;
      const title = str(d["title"] ?? d["display_name"] ?? d["name"]);
      const saved = list(row["current_states"]).find(s => s["id"] && str(s["id"]) === keyOf(b));
      const state = obj(obj(saved?.["state"] ?? b["state"])["data"]);
      const owned = sources.filter(r => r["slot"] === slot || str(r["slot"]).startsWith(slot + "."));
      const direct = at(slot);
      if (["file", "video", "audio", "image"].includes(kind) && direct.length) {
        // Keep the document as a real attachment (search, Markdown and save).
        // Thumbnails and service icons are separate from its original bytes.
        const decor = owned.filter(r => r["kind"] === "preview");
        if (decor.length) blocks.push({ type: "box", format: "structured", source: "muse.ai_file_cover",
          data: { name: str(direct[0]?.["name"]) }, files: decor.map(r => ({ path: str(r["slot"]) + "/" + str(r["id"]), resource: media.resolve(r) })) });
        for(const file of direct.filter(r=>!decor.includes(r))){
          blocks.push(media.attachment(file),...projects(str(file["id"])));
        }
        return;
      }
      const files: JsonObject[] = [];
      const add = (path: string, resource: string) => {
        if (safeVirtualPath(path) && !files.some(f => f["path"] === path)) files.push({ path, resource });
      };
      const imagePaths: string[] = [];
      for (const r of owned) {
        const path = "media/" + str(r["id"]);
        add(path, media.resolve(r));
        const part = str(r["slot"]).slice(slot.length + 1);
        if (/^\d+$/u.test(part)) imagePaths[Number(part)] = path;
        else imagePaths.push(path);
      }
      const source = cardType(kind);
      const data: JsonObject = { ...d, state, ...(imagePaths.length ? { media: Array.from(imagePaths, v => v ?? "") } : {}) };
      if (kind === "html" && str(d["html"]).trim()) {
        add("index.html", out.file(str(d["html"]), "index.html"));
        blocks.push({ type: "box", source, format: "html", files, entry: "index.html", data: { state }, ...(title ? { title } : {}) });
        return;
      }
      if (kind === "space_build_completed") {
        const s = obj(d["spaceBuildCompleted"] ?? d), space = spaces.get(str(s["slug"] || s["space_slug"]));
        const owner = list(space?.["owners"]).find(o => o["key"] === key);
        const preview = direct.find(r => r["kind"] === "preview");
        const versions = new Set(list(space?.["owners"]).map(o => str(o["version"])).filter(Boolean));
        const canOpen = space && owner && str(space["html"]) && (versions.size <= 1 || str(owner["version"]) === str(space["version"]) && !!space["version"]);
        if (canOpen) {
          add("index.html", out.file(str(space["html"]), "index.html"));
          for (const icon of at("space-icon")) add("icons/" + str(icon["id"]), media.resolve(icon));
          for (const asset of list(space["assets"])) {
            const r = media.byId.get(str(asset["id"]));
            if (r && r["owner"] === "space:" + space["slug"]) add(str(asset["subpath"]), media.resolve(r));
          }
          const exported = media.byId.get(str(space["export_id"]));
          if (exported?.["owner"] === "space:" + space["slug"]) add("export.html", media.resolve(exported));
          const heading = str(s["display_name"] || s["name"] || title);
          blocks.push({ type: "window", source, title: heading || "Muse Space", format: "html", files, entry: "index.html",
            ...(preview ? { preview: media.resolve(preview) } : {}), data: { state, version: owner["version"] ?? "", server_backed: !!space["server_backed"], queries: space["queries"] ?? [] } });
          return;
        }
      }
      if (kind === "local_map") {
        const map = direct.find(r => r["kind"] === "map");
        if (map) { data["camera"] = map["camera"] ?? {}; data["attribution"] = map["attribution"] ?? ""; }
        delete data["html"];
      }
      if (kind === "navigation") {
        const task = schedules.get(str(obj(obj(d["ui_control"])["params"])["task_id"]));
        if (task) data["task"] = task;
      }
      if (kind === "image_options" && state["selectedPath"]) {
        const selected = direct.findIndex(r => r["path"] === state["selectedPath"]);
        if (selected >= 0) data["selectedIndex"] = selected;
      }
      const fallback = str(b["fallback_text"] || b["display_text"] || e["display_text"]);
      if (fallback) data["fallback"] = fallback;
      blocks.push({ type: "box", source, format: "structured", data, ...(files.length ? { files } : {}), ...(title ? { title } : {}) });
    }
    let graph = 0;
    const markdown = (text: string) => blocks.push(...projectMarkdownWithDiagrams(text, source => {
      const row = at("mermaid." + graph++).find(r => r["definition_sha256"] === hash(source) && r["status"] === "embedded");
      return row ? media.resolve(row) : undefined;
    }));
    function mixed(text: string) {
      let start = 0;
      for (const marker of text.matchAll(/\[\[hatch_widget:([^\]]+)\]\]/gu)) {
        const i = cards.findIndex(b => keyOf(b) === marker[1]);
        if (i < 0) continue;
        markdown(text.slice(start,marker.index)); card(i);
        start = marker.index + marker[0].length;
      }
      markdown(text.slice(start));
    }
    if (p["deleted"] || p["is_deleted"] || p["isDeleted"]) {
      blocks.push({ type: "box", source: "muse.ai_deleted", format: "structured", data: { deleted: true } });
    } else {
      const uploads = at("upload");
      const segments = list(p["segments"]).map(s => obj(s["segment"] ?? s));
      if (segments.length && segments.every(s => typeof s["text"] === "string" || s["product"])) {
        let pic = 0;
        for (const s of segments) {
          if (!s["product"]) { mixed(str(s["text"])); continue; }
          const r = at("product")[pic++];
          blocks.push({ type: "box", source: "muse.ai_shopping_results", format: "structured",
            data: { products: [s["product"]], media: r ? ["product"] : [] }, ...(r ? { files: [{ path: "product", resource: media.resolve(r) }] } : {}) });
        }
      } else if (e["event_name"] !== "delta.presentation") {
        const text = str(p["content"]) || str(e["display_text"] || row["view_text"]);
        let cursor = 0;
        const used = new Set<JsonObject>();
        for (const match of text.matchAll(/\[(?:image|file|audio|video):[^\s\]]+\s+([^\]\r\n]+)\]/gu)) {
          const upload = uploads.find(r => !used.has(r) && str(r["path"]) === match[1]);
          if (!upload) continue;
          mixed(text.slice(cursor,match.index)); blocks.push(media.attachment(upload)); used.add(upload);
          cursor = match.index + match[0].length;
        }
        mixed(text.slice(cursor));
        for (const upload of uploads) if (!used.has(upload)) blocks.push(media.attachment(upload));
      }
      if (segments.length || e["event_name"] === "delta.presentation") {
        for (const upload of uploads) {
          const asset = media.attachment(upload);
          if (!blocks.some(b => b["resource"] === asset["resource"])) blocks.push(asset);
        }
      }
      for (const i of cards.keys()) card(i);
      for (const r of at("resource")) blocks.push(media.attachment(r));
      if (!blocks.length) markdown(str(p["fallback_text"] || e["display_text"] || row["view_text"]));
      for (const source of [p,meta]) for (const [name,value] of Object.entries(source)) {
        if (!value || !/^(summary|thinking_summary|reasoning_summary|thought_summary|tool_calls?|tool_results?|system_files?|result_summary)$/iu.test(name)) continue;
        if (/summary/iu.test(name)) blocks.push({ type: "reasoning_summary", text: description(value), format: "markdown" });
        else blocks.push({ type: "tool", kind: "activity", name, title: name, output: value });
      }
    }
    const cite = citationKey(e);
    if (!cite || citations.get(cite) === key) {
      const refs = list(e["resources"]).filter(c => c["kind"] === "citation" && web(c["uri"])).map(c => out.source(web(c["uri"]), str(c["label"])));
      if (refs.length) blocks.push({ type: "citations", references: refs });
    }
    const symbols=new Set([str(e["reaction_emoji"]),...(Array.isArray(row["view_reactions"])?row["view_reactions"].map(str):[])].filter(Boolean));
    const marks=emojiGroups([...symbols].map(symbol=>{
      const who=list(row["reaction_evidence"]).find(a=>a["emoji"]===symbol)?.["actor_kind"];
      return {symbol,count:1,...(who==="agent"||who==="viewer"?{author:{role:who==="agent"?"assistant":"user"}}:{})};
    }));
    blocks.push(...receipts);
    for (const a of linked.get(str(e["seq"])) ?? []) blocks.push(out.observe(activity(out, a, media), { role: "system" }));
    const actor = str(e["agent_id"] || p["agent_id"]);
    const root = role==="assistant" && rootName && (actor===rootId || !actor && e["parent_agent_id"]===rootId);
    const child = role==="assistant" && actor && actor!==rootId && e["parent_agent_id"];
    out.push(id, role, time, blocks, { ...(model ? { model } : {}),
      ...(root ? { sourceId:rootId, name:rootName } : child ? { sourceId:"agent-thread:"+actor } : {}) });
    const saved=out.messages.at(-1)!;
    if(marks.length)saved["marks"]=marks;
    if(ref&&ref!==id)saved["refs"]=[{kind:"reply_to",id:ref,...(quoteText?{excerpt:quoteText}:{})}];
    if ((index & 31) === 31 || index === rows.length-1) await ctx.onProgress?.(index+1,rows.length);
  }
  flush();
  return out.finish("muse", profile, str(payload["conversation_id"] || manifest["conversation_id"]), str(payload["title"] || manifest["title"]), str(manifest["source_url"]), models);
}

export function museAdapter(profile: "light" | "full"): SourceAdapter {
  return {
    manifest: { id: "muse-" + profile + "-v1", version: "1.0.7", family: "muse",
      routes: [{ format: "exporter-html", platform: "muse", payload: "osis.muse.chat-export/" + profile + "-v1", profile }],
      target: "cloudig/conversation/1.0.5", update_from: ["1.0.0","1.0.1","1.0.2", "1.0.3", "1.0.4", "1.0.5", "1.0.6"].map(version=>({adapter:"muse-"+profile+"-v1",version,action:"reparse_source" as const})) },
    readingEvidence: "none", parse: ctx => parseMuse(ctx,profile)
  };
}
