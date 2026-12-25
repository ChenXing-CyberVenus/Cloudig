import { renameInboxFile } from "../adapters/library-data/record-source-rename.mts";
import { isInboxSource } from "../core/records/layout.mts";
import { setTrust, TrustBook } from "../adapters/library-data/file-trust.mts";
import { directoryOptions, updateDirectory } from "../adapters/library-data/trust-directories.mts";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import type { JsonObject, JsonValue } from "../core/contracts/types.mts";
import { isJsonObject } from "../core/contracts/types.mts";
import { inspectOfficialZip } from "../adapters/parser/official-zip.mts";
import { scanRecordSources, readRecordParseStatuses, dismissMissingRecordSources, unitKey, type RecordSource, type RecordParseStatus } from "../adapters/library-data/record-parse-status.mts";
import { writeRecordInternalJson } from "../adapters/storage/record-projection.mts";
import { LocalAgentSessions } from "../adapters/library-data/local-agent-sessions.mts";
import { importRecordPicker } from "../adapters/library-data/record-source-import.mts";
import { prepareRecordPicker, RECORD_PICKER_LIMITS } from "../adapters/library-data/record-picker.mts";
import { collectOfficialCompanions } from "../adapters/parser/official-json-assets.mts";
import { readRecordCatalog } from "../adapters/library-data/record-catalog.mts";
import { readRecordSystemLog, updateRecordSystemLog } from "../adapters/library-data/record-system-log.mts";
import { indexRecordOfficialContainer, type RecordOfficialIndex } from "../adapters/parser/record-official-index.mts";
import { resolveRecordPath, withRecordSnapshot, acquireRecordSnapshot, recordFileIdentity, RecordStoreConflict } from "../adapters/storage/record-store.mts";
import { fileCaptureTime } from "../app/parser/record-source.mts";
import { prepareRecordParsePlan, type RecordParsePlan } from "../app/parser/record-plan.mts";
import { runRecordParseBatch } from "../app/parser/record-batch.mts";
import { PARSER_VERSION, adapterBundleSnapshot } from "../app/parser/registry.mts";
import { parserErrorMessage } from "../app/parser/diagnostics.mts";
import { EngineCommandError, type EngineCommandHandler, type EngineCommandContext } from "./protocol.mts";
import resourceLimits from "../core/contracts/machine/resource-limits.json" with { type: "json" };
import { QueryPages } from "./query-pages.mts";
import { ContainerIndexRequests } from "./container-index-requests.mts";
import { companionRecycleFiles, checkSourceRecycleStamp, sourceRecycleFiles, type SourceRecycleFile } from "../adapters/library-data/source-recycle.mts";

export const RECORD_ARCHIVER_LIMITS = Object.freeze({ page: 200, sourceSelection: Math.floor(resourceLimits.ipc_json_nodes_max / 20), selectionChunk: 500, retainedSelections: 8, selectorsPerPreview: 500, retainedPlans: 512, imports: 100, searchCharacters: 1024, progressIntervalMs: 80 });
const token = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;
const sourceKey = (s: RecordSource) => JSON.stringify([s.path, s.sha256, s.stamp, !!s.missing]);
const obj = (value: unknown): JsonObject => isJsonObject(value) ? value : {};
function exact(v: JsonValue | undefined, required: string[], optional: string[] = []): JsonObject {
  if (!isJsonObject(v) || required.some(k => !Object.hasOwn(v, k)) || Object.keys(v).some(k => !required.includes(k) && !optional.includes(k))) throw new EngineCommandError("CLOUDIG_IPC_PAYLOAD_INVALID", "Unexpected Archiver fields"); return v;
}
function pagination(p: JsonObject) {
  const offset = p["offset"], limit = p["limit"]; if (!Number.isSafeInteger(offset) || Number(offset) < 0 || !Number.isSafeInteger(limit) || Number(limit) < 1 || Number(limit) > RECORD_ARCHIVER_LIMITS.page) throw new TypeError("Invalid page range"); return { offset: Number(offset), limit: Number(limit) };
}
function strings(value: JsonValue | undefined, limit: number, allowEmpty = true): string[] {
  if (!Array.isArray(value) || !allowEmpty && !value.length || value.length > limit || value.some(v => typeof v !== "string") || new Set(value).size !== value.length) throw new TypeError("Invalid or duplicate selection"); return value as string[];
}
const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/"));
// A filter can only narrow the scanned sources. Never use it as a filesystem target.
function inboxFilter(value: JsonValue | undefined) {
  if (value === undefined) return () => true;
  const scope = exact(value, ["trees", "direct"]);
  const trees = new Set(strings(scope["trees"], RECORD_ARCHIVER_LIMITS.sourceSelection));
  const direct = new Set(strings(scope["direct"], RECORD_ARCHIVER_LIMITS.sourceSelection));
  if (!trees.size && !direct.size || trees.has("Inbox") ||
      [...trees, ...direct].some(path => path !== "Inbox" && !isInboxSource(path))) throw new TypeError("Invalid Inbox folder selection");
  const contains = (path:string) => {
    const folder = parentOf(path);
    if (direct.has(folder)) return true;
    for (let p = folder; p && p !== "Inbox"; p = parentOf(p)) if (trees.has(p)) return true;
    return false;
  };
  // A split session is one operation. Selecting the leader alone must not
  // authorize a batch action on parts in another, unchecked folder.
  return (source:RecordSource) => contains(source.path) && (source.agentShards?.every(contains) ?? true);
}
const matches = (text: string, query: string) => text.normalize("NFKC").toLocaleLowerCase("und").includes(query.trim().normalize("NFKC").toLocaleLowerCase("und"));
function search(p: JsonObject): string { const v = p["search"]; if (v !== undefined && (typeof v !== "string" || v.length > RECORD_ARCHIVER_LIMITS.searchCharacters)) throw new TypeError("Invalid title search"); return typeof v === "string" ? v : ""; }
function wireStatus(row: RecordParseStatus, claude = false): string { return claude ? row.status === "parsed" && row.outdated ? "update" : row.status : row.status === "ready" ? "pending" : row.status === "parsed" ? row.outdated ? "update_action" : "complete" : row.status; }
function sourceRow(source: RecordSource, row: RecordParseStatus, capability: string): JsonObject {
  const filename = source.path.slice(6), bookmark = source.format === "exporter-html" && !!source.declaration, adapter = adapterBundleSnapshot().adapters.find(a => a.id === source.adapterId);
  return { capability, filename: bookmark ? filename.replace(/\.html?$/iu, "") : filename, source_file: filename, bytes: source.bytes,
    mtime_ns: String(BigInt(Date.parse(source.modifiedAt)) * 1000000n), captured_at: source.captured?.at ?? null, imported_at: source.importedAt ?? null,
    ...(source.captured ? { captured_from: source.captured.from } : {}), status: wireStatus(row), kind: ["json-container", "zip-container"].includes(source.format) ? "claude_json" : ["json", "jsonl"].includes(source.format) ? "agent_json" : bookmark ? "bookmark_html" : "other",
    ...(source.platform ? { platform: source.platform } : {}), ...(source.exporterVersion ? { exporter_version: source.exporterVersion } : {}), ...(adapter ? { adapter: { id: adapter.id, version: adapter.version } } : {}), ...(row.error ? { error: row.error } : {}) };
}
type Container = { source: RecordSource; index: RecordOfficialIndex };
type Plan = { value: RecordParsePlan; sourcePath?: string };
function planItems(value: RecordParsePlan, offset: number, limit: number): JsonObject[] {
  return value.preview.slice(offset, offset + limit).map((p, i) => ({ index: offset + i + 1, filename: p.filename, ...(p.title ? { title: p.title } : {}), ...(p.locator ? { selector: p.locator } : {}), action: "parse", reason: "confirmed_source_unit" }));
}

/** Provide a bounded stream of phase updates, never private file paths or message text. */
function agentProgress(ctx:EngineCommandContext){
  let tail=Promise.resolve(),last=0,previous="";
  const report=(phase:string,completed=0,total=0)=>{
    if(ctx.signal.aborted)return;
    const now=Date.now();
    if(phase===previous&&now-last<RECORD_ARCHIVER_LIMITS.progressIntervalMs)return;
    previous=phase;last=now;
    tail=tail.then(()=>ctx.emit({phase,completed,total})).catch(()=>{});
  };
  return {report,flush:()=>tail};
}

/** Metadata plans do not extract messages. The same S3 batch runs only after confirmation. */
export class RecordArchiverEngineCommands {
  readonly #root: string; readonly #runtime: string; readonly #clock: () => string; readonly #directory: ((capability: string) => string) | undefined;
  readonly #sources = new Map<string, RecordSource>(); readonly #sourceKeys = new Map<string, string>(); readonly #containers = new Map<string, Container>(); readonly #containerKeys = new Map<string, string>(); readonly #plans = new Map<string, Plan>();
  readonly #localAgents = new LocalAgentSessions();
  readonly #pages = new QueryPages(); readonly #selections = new Map<string, Set<string>>();
  readonly #indexRequests = new ContainerIndexRequests<Awaited<ReturnType<typeof indexRecordOfficialContainer>>>();
  #sourceRecycle: {id:string; files:SourceRecycleFile[]; attempted:Set<number>; parents:Map<string,string>; keep:Set<string>; codex:RecordSource[]} | undefined;
  #sourceLease: Awaited<ReturnType<typeof acquireRecordSnapshot>> | undefined;
  constructor(input: { libraryRoot: string; runtimeRoot: string; clock?: () => string; resolveDirectory?: (capability: string) => string }) { this.#root = input.libraryRoot; this.#runtime = input.runtimeRoot; this.#clock = input.clock ?? (() => new Date().toISOString()); this.#directory = input.resolveDirectory; }
  async #scan(onDirectory?: (path:string) => void): Promise<readonly RecordSource[]> {
    const sources = await scanRecordSources(this.#root, { includeMissing: true, ...(onDirectory ? {onDirectory} : {}) }), keep = new Set(sources.map(sourceKey));
    for (const [key, cap] of this.#sourceKeys) if (!keep.has(key)) { this.#sourceKeys.delete(key); this.#sources.delete(cap); }
    for (const source of sources) { const key = sourceKey(source); let cap = this.#sourceKeys.get(key); if (!cap) { cap = token("s"); this.#sourceKeys.set(key, cap); } this.#sources.set(cap, source); }
    for (const [cap, c] of this.#containers) if (!keep.has(sourceKey(c.source))) { this.#containers.delete(cap); this.#containerKeys.delete(sourceKey(c.source)); }
    return sources;
  }
  #source(value: JsonValue | undefined): RecordSource { const source = typeof value === "string" ? this.#sources.get(value) : undefined; if (!source) throw new EngineCommandError("CLOUDIG_SOURCE_CAPABILITY_STALE", "Source changed; refresh the source list"); return source; }
  async #container(value: JsonValue | undefined): Promise<Container> { await this.#scan(); const found = typeof value === "string" ? this.#containers.get(value) : undefined; if (!found) throw new EngineCommandError("CLOUDIG_CONTAINER_CAPABILITY_STALE", "Claude source changed; reopen its index"); return found; }
  #output(payload: JsonObject): string | undefined {
    const value = payload["directory"]; if (value === undefined) return undefined; if (value === "root") return "Conversations";
    if (typeof value !== "string" || !this.#directory) throw new TypeError("Invalid output directory"); return `Conversations/${this.#directory(value)}`;
  }
  #remember(plan: Plan, prefix: string): string { while (this.#plans.size >= RECORD_ARCHIVER_LIMITS.retainedPlans) this.#plans.delete(this.#plans.keys().next().value!); const cap = token(prefix); this.#plans.set(cap, plan); return cap; }
  async #prepare(payload: JsonObject, claude: boolean): Promise<JsonObject> {
    exact(payload, claude ? ["container", "selectors"] : [], ["directory", "preserve_previous", "one_click", ...(claude ? [] : ["sources", "selection", "inbox_scope"])]);
    if (!claude && Object.hasOwn(payload, "sources") === Object.hasOwn(payload, "selection")) throw new TypeError("Provide exactly one source selection");
    if (payload["preserve_previous"] !== undefined && typeof payload["preserve_previous"] !== "boolean" || payload["one_click"] !== undefined && typeof payload["one_click"] !== "boolean") throw new TypeError("Invalid parse settings");
    const within = inboxFilter(payload["inbox_scope"]);
    const observations = claude ? undefined : (await this.#scan()).filter(within);
    const container = claude ? await this.#container(payload["container"]) : undefined;
    const selected = new Set<string>();
    if (container) {
      const ids = strings(payload["selectors"], RECORD_ARCHIVER_LIMITS.selectorsPerPreview); const valid = new Set(container.index.records.map(r => r["selector"]));
      for (const locator of ids) { if (!valid.has(locator)) throw new TypeError("Claude record is outside this container"); selected.add(JSON.stringify(unitKey({ source: container.source, locator }))); }
    } else {
      const caps = payload["selection"] === undefined ? strings(payload["sources"], RECORD_ARCHIVER_LIMITS.sourceSelection) : this.#selections.get(String(payload["selection"]));
      if (!caps) throw new EngineCommandError("CLOUDIG_SOURCE_CAPABILITY_STALE", "Selection expired; select the source files again");
      for (const cap of caps) {
        const source = this.#source(cap);
        if (!within(source)) throw new TypeError("Selection outside the current Inbox folders");
        selected.add(JSON.stringify(unitKey({ source })));
      }
    }
    const directory = this.#output(payload), settings = { include_unparsed: false, include_selected: true, include_outdated: false, keep_previous: payload["preserve_previous"] === true };
    let value = await prepareRecordParsePlan(this.#root, { mode: claude ? "claude_json" : "parser", selected, ...(observations ? { observations } : {}), ...(container ? { claudeIndex: container.index } : {}), ...(directory ? { directory } : {}), ...(payload["one_click"] === true ? {} : { settings }) });
    if (payload["preserve_previous"] !== undefined) value = { ...value, settings: { ...value.settings, keep_previous: payload["preserve_previous"] as boolean } };
    const cap = this.#remember({ value, ...(container ? { sourcePath: container.source.path } : {}) }, claude ? "ep" : "pp");
    if (typeof payload["selection"] === "string") this.#selections.delete(payload["selection"]);
    return { state: "ready", plan: cap, directory: value.directory, preserve_previous: value.settings.keep_previous, total: value.preview.length, items: planItems(value, 0, RECORD_ARCHIVER_LIMITS.page) };
  }
  async #commit(payload: JsonObject, context: EngineCommandContext, claude: boolean): Promise<JsonObject> {
    exact(payload, claude ? ["plans"] : ["plan"]); const caps = claude ? strings(payload["plans"], RECORD_ARCHIVER_LIMITS.retainedPlans, false) : [String(payload["plan"])];
    const plans = caps.map(cap => { const p = this.#plans.get(cap); if (!p || claude !== !!p.sourcePath) throw new EngineCommandError("CLOUDIG_PARSE_PLAN_STALE", "Parse preview expired; confirm the range again"); return p; });
    const first = plans[0]!; if (plans.some(p => p.sourcePath !== first.sourcePath || p.value.directory !== first.value.directory || p.value.relocateExisting !== first.value.relocateExisting || JSON.stringify(p.value.directoryIdentity) !== JSON.stringify(first.value.directoryIdentity) || JSON.stringify(p.value.settings) !== JSON.stringify(first.value.settings))) throw new TypeError("Parse previews do not belong to the same batch");
    const units = plans.flatMap(p => p.value.units), jobs = plans.flatMap(p => p.value.jobs); if (new Set(units.map(u => JSON.stringify(unitKey(u)))).size !== units.length) throw new TypeError("Parse previews contain duplicate records");
    for (const cap of caps) this.#plans.delete(cap);
    let tail = Promise.resolve();
    const result = await runRecordParseBatch(this.#root, jobs, { parserVersion: PARSER_VERSION, timestamp: this.#clock(), directory: first.value.directory, directoryIdentity: first.value.directoryIdentity, ...(first.value.relocateExisting ? { relocateExisting: true } : {}), keepPrevious: first.value.settings.keep_previous, incremental: first.value.settings.incremental_update === true, units, signal: context.signal,
      onProgress: event => {
        // Workers already throttle each file and preserve phase boundaries/final values.
        // A second batch-wide throttle loses another worker's entire short-file progress.
        const detail = event.detail, normalization = detail?.phase === "normalize";
        const update: JsonObject = { phase: detail?.phase ?? event.phase, file: { index: event.index + 1, completed: event.completed, total: event.total },
          items: normalization ? { completed: detail.completed, total: detail.total } : { completed: event.completed, total: event.total },
          ...(detail && !normalization ? { bytes: { completed: detail.completed, total: detail.total } } : {}) };
        tail = tail.then(() => context.emit(update));
      } });
    await tail;
    let offer = false;
    const distinct = result.items.filter(i => i.status === "created" && i.newVersion).length;
    if (distinct && !first.value.settings.incremental_update) {
      // A missing hint receipt must never affect the success of a completed parse.
      try {
        offer = await withRecordSnapshot(this.#root,async()=>{
          const key = "appdata/device/incremental-guide.json";
          try {await readFile(await resolveRecordPath(this.#root,key));return false}
          catch(e){if(!(e instanceof Error && "code" in e && e.code==="ENOENT"))throw e}
          await writeRecordInternalJson(this.#root,key,'{"shown":true}\n');
          return true;
        });
      } catch {offer = true}
    }
    return { state: result.state, ...(offer?{offer_incremental:true}:{}), new_versions: distinct, total: result.items.length, completed: result.items.filter(i => i.status === "created" || i.status === "updated").length, failed: result.items.filter(i => i.status === "failed").length, items: result.items.slice(0, RECORD_ARCHIVER_LIMITS.page).map(item => ({ index: item.index + 1, status: item.status,
      ...("conversationId" in item ? { archive: item.conversationId, path: item.path } : {}), ...(item.status === "failed" ? { code: "CLOUDIG_PARSE_FAILED", message: item.message } : {}) })),
      ...(result.maintenanceWarnings.length ? { maintenance_warnings: [...result.maintenanceWarnings] } : {}) };
  }
  handlers(): Readonly<Record<string, EngineCommandHandler>> {
    const guard = (handler: EngineCommandHandler): EngineCommandHandler => async (p, c) => { try { c.signal.throwIfAborted(); return await handler(p, c); } catch (e) { if (e instanceof EngineCommandError || e instanceof Error && e.name === "AbortError") throw e; throw new EngineCommandError("CLOUDIG_ARCHIVER_OPERATION_FAILED", e instanceof Error ? e.message : "Archiver operation failed"); } };
    return {
      "archiver.agent.sessions": guard(async (payload,context) => {
        exact(payload, ["offset","limit"], ["platform","snapshot"]);
        const {offset,limit} = pagination(payload), platform=String(payload["platform"]??"antigravity");
        if(payload["snapshot"])return this.#pages.read("agent:"+platform,payload["snapshot"],offset,limit);
        const progress=agentProgress(context);
        const result=await this.#localAgents.list(this.#root,platform,context.signal,undefined,progress.report);
        await progress.flush();
        return this.#pages.create("agent:"+platform,result.items,{total:result.items.length, problems:result.problems,custom:result.custom},offset,limit);
      }),
      "archiver.agent.import": guard(async (payload,context) => {
        exact(payload,["key"],["inbox"]);
        const inbox=payload["inbox"]??"Inbox";
        if(typeof payload["key"]!=="string"||typeof inbox!=="string") throw new TypeError("Invalid session selection");
        const progress=agentProgress(context);
        try{return await this.#localAgents.import(this.#root,this.#runtime,payload["key"],context.signal,progress.report,inbox)}
        finally{await progress.flush()}
      }),
      "trust.directories": guard(async payload=>{exact(payload,[]);return directoryOptions(this.#root);}),
      "trust.directory.update": guard(async (payload,ctx)=>updateDirectory(this.#root,exact(payload,["path","action"],["apply","level","name"]),this.#clock(),ctx.signal)),
      "archiver.trust.set": guard(async payload=>{
        exact(payload,["sources","level"]);
        const caps=strings(payload["sources"],1000,false);
        const files=caps.flatMap(c=>{const s=this.#source(c);if(s.missing)throw Error("Source missing");return s.agentParts??[s]});
        return setTrust(this.#root,[...new Map(files.map(f=>[f.path,f])).values()],payload["level"]);
      }),
      "archiver.sources.rename": guard(async (payload, context) => {
        exact(payload, ["source","stem"]);
        if (typeof payload["stem"] !== "string") throw new TypeError("Invalid source name");
        const selected = this.#source(payload["source"]);
        const result = await renameInboxFile(this.#root, selected, payload["stem"], { signal:context.signal });
        if (result.status === "renamed") {
          this.#sourceKeys.delete(sourceKey(selected));
          this.#sources.delete(String(payload["source"]));
          this.#pages.clear();
        }
        return result;
      }),
      "archiver.sources.query": guard(async payload => {
        if (Object.hasOwn(payload, "snapshot")) { exact(payload, ["snapshot", "offset", "limit"]); const p = pagination(payload); return this.#pages.read("sources", payload["snapshot"], p.offset, p.limit); }
        exact(payload, ["offset", "limit"], ["search", "statuses", "sort", "inbox_scope"]); const page = pagination(payload), needle = search(payload), statuses = payload["statuses"] === undefined ? [] : strings(payload["statuses"], 6), sort = payload["sort"] ?? "imported_desc";
        if (statuses.some(s => !["pending", "complete", "update_action", "failed", "missing", "unsupported"].includes(s)) || !["imported_desc", "imported_asc", "captured_desc", "captured_asc", "modified_desc", "modified_asc", "title"].includes(String(sort))) throw new TypeError("Invalid source filter or order");
        const within = inboxFilter(payload["inbox_scope"]);
        const counts = new Map<string, number>();
        const all = await this.#scan(path => counts.set(path, 0));
        for (const source of all) {
          const path = parentOf(source.path);
          counts.set(path, (counts.get(path) ?? 0) + 1);
        }
        const folders: JsonObject[] = [];
        const sources = all.filter(within), parsed = await readRecordParseStatuses(this.#root, sources.map(source => ({ source }))), rows = sources.map((s, i) => sourceRow(s, parsed[i]!, this.#sourceKeys.get(sourceKey(s))!));
        await withRecordSnapshot(this.#root,async()=>{
          const book=await TrustBook.read(this.#root);
          for (const [path,count] of counts) folders.push({ path, count, trust:book.folderView(path).trust });
          for(const [index,s] of sources.entries())if(!s.missing)Object.assign(rows[index]!,await book.sourceView(s,s.agentParts));
          if(sources.length===all.length)await book.removeAbsent(true,all.filter(f=>!f.missing).flatMap(f=>f.agentParts??[f]));
          await book.flush();
        });
        const visible = rows.filter(r => (!statuses.length || statuses.includes(String(r["status"]))) && matches(String(r["filename"]), needle));
        // Discovery is a batch fact. Order equal arrivals by the original capture
        // instant without inventing sub-millisecond arrival times or rewriting receipts.
        const byArrival = String(sort).startsWith("imported_");
        const direction = String(sort).endsWith("_asc") ? 1 : -1;
        const byTime = (left: unknown, right: unknown) => {
          const a = typeof left === "string" ? Date.parse(left) : NaN;
          const b = typeof right === "string" ? Date.parse(right) : NaN;
          // Unknown dates stay at the bottom in both directions.
          if (!Number.isFinite(a) || !Number.isFinite(b)) return Number(!Number.isFinite(a)) - Number(!Number.isFinite(b));
          return (a - b) * direction;
        };
        visible.sort((a, b) => {
          const titleOrder = String(a["filename"]).localeCompare(String(b["filename"]), "und");
          if (sort === "title") return titleOrder;
          if (sort === "modified_asc" || sort === "modified_desc") {
            const l = BigInt(String(a["mtime_ns"] ?? "0")), r=BigInt(String(b["mtime_ns"] ?? "0"));
            return l===r ? titleOrder : (l<r?-1:1)*(sort==="modified_asc"?1:-1);
          }
          return (byArrival && byTime(a["imported_at"], b["imported_at"]))
            || byTime(a["captured_at"], b["captured_at"])
            || direction * titleOrder;
        });
        const totals: JsonObject = {}; for (const row of rows) totals[String(row["status"])] = Number(totals[String(row["status"])] ?? 0) + 1;
        return this.#pages.create("sources", visible, { degraded: false, total: visible.length, folders, statuses: totals, stats: { files: sources.filter(s => !s.missing).length, bytes: sources.filter(s => !s.missing).reduce((sum, s) => sum + s.bytes, 0), bookmark_html: rows.filter(r => r["status"] !== "missing" && r["kind"] === "bookmark_html").length, claude_json: rows.filter(r => r["status"] !== "missing" && r["kind"] === "claude_json").length } }, page.offset, page.limit);
      }),
      "archiver.sources.select": guard(async payload => {
        exact(payload, ["sources"], ["selection"]);
        const caps = strings(payload["sources"], RECORD_ARCHIVER_LIMITS.selectionChunk);
        for (const cap of caps) this.#source(cap);
        let selection = typeof payload["selection"] === "string" ? payload["selection"] : undefined;
        if (Object.hasOwn(payload, "selection") && (!selection || !this.#selections.has(selection))) throw new EngineCommandError("CLOUDIG_SOURCE_CAPABILITY_STALE", "Selection expired; select the source files again");
        if (!selection) {
          while (this.#selections.size >= RECORD_ARCHIVER_LIMITS.retainedSelections) this.#selections.delete(this.#selections.keys().next().value!);
          selection = token("ss"); this.#selections.set(selection, new Set());
        }
        const selected = this.#selections.get(selection)!; for (const cap of caps) selected.add(cap);
        return { selection, total: selected.size };
      }),
      "source.assets.plan": guard(async (payload, context) => {
        exact(payload, ["picker"]); if (typeof payload["picker"] !== "string") throw new TypeError("Invalid source picker");
        const picker = await prepareRecordPicker(this.#runtime, payload["picker"]);
        if (/\.zip$/iu.test(picker.filename)) { const zip = await inspectOfficialZip(picker.payloadPath, context.signal); return { available: false, platform: zip.platform, files: 0 }; }
        const plan = await collectOfficialCompanions(picker.payloadPath, context.signal);
        if (!plan.keys.length) return { available: false, platform: plan.platform };
        const data = Buffer.from(JSON.stringify({ schema: "cloudig/picker-assets-plan/1.0.0", source_sha256: picker.fingerprint.sha256, ...plan }));
        if (plan.keys.length > RECORD_PICKER_LIMITS.companionFiles || data.length > RECORD_PICKER_LIMITS.companionManifestBytes) throw new TypeError("Official attachment selection exceeds its configured limit");
        context.signal.throwIfAborted(); await writeFile(await resolveRecordPath(this.#runtime, `Pickers/${picker.picker}/assets-plan.json`), data, { flag: "wx" });
        return { available: true, platform: plan.platform, files: plan.keys.length };
      }),
      "source.import": guard(async (payload, context) => {
        exact(payload, ["pickers"],["inbox"]); const pickers = strings(payload["pickers"], RECORD_ARCHIVER_LIMITS.imports, false), items: JsonObject[] = []; let recovery = false;
        for (const [index, picker] of pickers.entries()) {
          context.signal.throwIfAborted(); await context.emit({ phase: "import", file: { index: index + 1, total: pickers.length }, items: { completed: index, total: pickers.length } }); let tail = Promise.resolve(), last = 0;
          try { const result = await importRecordPicker(this.#root, this.#runtime, picker, { ...(typeof payload["inbox"]==="string"?{folder:payload["inbox"]}:{}), signal: context.signal, onProgress: (completed, total) => { const now = Date.now(); if (completed !== total && now - last < RECORD_ARCHIVER_LIMITS.progressIntervalMs) return; last = now; tail = tail.then(() => context.emit({ phase: "import", file: { index: index + 1, total: pickers.length }, bytes: { completed, total } })); } });
            await tail; items.push({ index: index + 1, status: "imported", filename: result.filename, ...result.fingerprint, ...(result.maintenanceWarnings.length ? { maintenance_warnings: [...result.maintenanceWarnings] } : {}) });
          } catch (error) { await tail; if (context.signal.aborted) throw error; items.push({ index: index + 1, status: "failed", code: "CLOUDIG_SOURCE_IMPORT_FAILED" }); if (error instanceof RecordStoreConflict && error.operationId) { recovery = true; break; } }
        }
        await context.emit({ phase: "done", items: { completed: items.length, total: pickers.length } }); return { state: recovery ? "recovery_required" : items.some(i => i["status"] === "failed") ? "mixed" : "completed", items };
      }),
      "indexes.rebuild": guard(async (payload, context) => {
        exact(payload, []); await context.emit({ phase: "index", items: { completed: 0 } });
        const catalog = await withRecordSnapshot(this.#root, () => readRecordCatalog(this.#root, { force: true })), sources = await this.#scan();
        await context.emit({ phase: "index", items: { completed: catalog.conversations.length, total: catalog.conversations.length } });
        return { state: "completed", archives: catalog.conversations.length, sources: sources.filter(s => !s.missing).length, issues: catalog.issues.length };
      }),
      "archiver.sources.recycle.preview": guard(async (payload, context) => {
        exact(payload, ["selection"]);
        const caps = this.#selections.get(String(payload["selection"]));
        if (!caps || this.#sourceLease) throw new TypeError("Source selection expired or busy");
        const visible = await this.#scan(), selected = [...caps].map(cap => this.#source(cap));
        const {files, retained, parents} = sourceRecycleFiles(selected, visible);
        const byPath = new Map(files.map(f => [f.path,f]));
        for (const source of selected) {
          const file = byPath.get(source.path);
          if (!file || !["json-container","zip-container"].includes(source.format)) continue;
          try {
            const {index} = await indexRecordOfficialContainer(this.#root,source.path,{signal:context.signal});
            if (index.source.sha256 !== source.sha256) throw new TypeError("Source changed");
            const statuses = await readRecordParseStatuses(this.#root,index.records.map(record => ({source,locator:String(record["selector"])})));
            file.remaining = statuses.filter(r => r.status !== "parsed").length;
          } catch { context.signal.throwIfAborted(); file.remaining = null; }
          const companions=await companionRecycleFiles(this.#root,source,context.signal);
          for(const companion of companions) parents.set(companion.path,file.path);
          files.unshift(...companions);
          await checkSourceRecycleStamp(this.#root,file);
        }
        const id = token("sr");
        if (this.#sourceLease) throw new TypeError("Source recycle is busy");
        this.#sourceRecycle = {id, files, attempted:new Set(), parents, keep:new Set(), codex:selected.filter(s=>s.platform === "codex" || s.agentParts)};
        this.#selections.delete(String(payload["selection"]));
        const rows = files.map(f => ({filename:f.path.slice(6),bytes:f.bytes,...(f.remaining !== undefined ? {remaining:f.remaining} : {})}));
        return this.#pages.create("source-recycle",rows,{plan:id, total:files.length, retained, bytes:files.reduce((n,f)=>n+f.bytes,0)},0,RECORD_ARCHIVER_LIMITS.page);
      }),
      "archiver.sources.recycle.items": guard(async payload => {
        exact(payload, ["snapshot","offset","limit"]); const page = pagination(payload);
        return this.#pages.read("source-recycle",payload["snapshot"],page.offset,page.limit);
      }),
      // Only the native host can obtain a physical file from the confirmed plan.
      "archiver.sources.recycle.take": guard(async payload => {
        exact(payload,["plan","index"]);
        const plan = this.#sourceRecycle, index = payload["index"];
        if (!plan || plan.id !== payload["plan"] || typeof index !== "number" || !Number.isSafeInteger(index) || !plan.files[index] || plan.attempted.has(index) || this.#sourceLease)
          throw new TypeError("Source recycle plan expired");
        const file = plan.files[index]!;
        if (plan.codex.length) {
          const now = await this.#scan(), keys = new Set(plan.codex.map(sourceKey));
          const owned = now.filter(source=>keys.has(sourceKey(source)));
          const safe = new Set(sourceRecycleFiles(owned, now).files.map(f=>f.path));
          for (const original of plan.codex) for (const member of original.agentShards ?? [original.path]) if (!safe.has(member)) plan.keep.add(member);
          plan.codex = [];
        }
        if (plan.keep.has(file.path)) throw new TypeError("此分片仍被其他对话使用。 / This shard is still in use.");
        const lease = await acquireRecordSnapshot(this.#root,{waitForLocal:true});
        try {
          if (this.#sourceRecycle !== plan || plan.attempted.has(index)) throw new TypeError("Source recycle plan expired");
          if(file.path.includes(".assets/")){
            const parent=plan.files.find(f=>f.path===plan.parents.get(file.path));
            if(!parent)throw new TypeError("Companion source missing");
            await checkSourceRecycleStamp(this.#root,parent);
          }
          await checkSourceRecycleStamp(this.#root,file);
          plan.attempted.add(index); this.#sourceLease = lease;
          return {path:file.path,bytes:file.bytes,sha256:file.sha256};
        } catch (e) {
          for (let path = plan.parents.get(file.path); path; path = plan.parents.get(path)) plan.keep.add(path);
          await lease.release(); throw e;
        }
      }),
      "archiver.sources.recycle.release": guard(async payload => {
        exact(payload,["plan","index","recycled"]);
        const plan = this.#sourceRecycle, index = payload["index"];
        if (!plan || plan.id !== payload["plan"] || typeof index !== "number" || !plan.files[index]) throw new TypeError("Source recycle plan expired");
        if (payload["recycled"] !== true) {
          for (let path = plan.parents.get(plan.files[index]!.path); path; path = plan.parents.get(path)) plan.keep.add(path);
        }
        await this.#sourceLease?.release(); this.#sourceLease = undefined;
        return {};
      }),
      "archiver.sources.recycle.finish": guard(async payload => {
        exact(payload,["plan"]); const plan = this.#sourceRecycle;
        if (!plan || plan.id !== payload["plan"] || this.#sourceLease) throw new TypeError("Source recycle plan expired");
        const dismissed = await dismissMissingRecordSources(this.#root,[...plan.attempted].filter(i=>isInboxSource(plan.files[i]!.path)).map(i => ({...plan.files[i]!,missing:true})));
        this.#sourceRecycle = undefined; return {dismissed};
      }),
      "archiver.source.dismissMissing": guard(async payload => {
        exact(payload, ["source"], ["all_missing","inbox_scope"]);
        if (typeof payload["source"] !== "string" || payload["all_missing"] !== undefined && typeof payload["all_missing"] !== "boolean") throw new TypeError("Invalid missing-record scope");
        const sources = await this.#scan();
        const within = inboxFilter(payload["inbox_scope"]);
        const selected = payload["all_missing"] === true ? sources.filter(source => source.missing && within(source)) : [this.#source(payload["source"])];
        if (selected.some(source=>!within(source))) throw new TypeError("Missing source outside the current Inbox folders");
        const dismissed = await dismissMissingRecordSources(this.#root, selected);
        await readRecordSystemLog(this.#root);
        return { status: dismissed ? "dismissed" : "unchanged", dismissed };
      }),
      "archiver.claude.index": guard(async (payload, context) => {
        exact(payload, ["source"], ["rebuild"]); if (payload["rebuild"] !== undefined && typeof payload["rebuild"] !== "boolean") throw new TypeError("Invalid rebuild choice"); await this.#scan(); const source = this.#source(payload["source"]);
        if (source.missing || !["json-container", "zip-container"].includes(source.format)) throw new TypeError("Select an available platform JSON or ZIP file");
        const warnings: string[] = [];
        let tail = Promise.resolve(), last = 0;
        const result = await this.#indexRequests.run(JSON.stringify([sourceKey(source), payload["rebuild"] === true]), context.signal,
          e => { const now = Date.now(); if (e.phase !== "ready" && e.bytes !== 0 && now - last < RECORD_ARCHIVER_LIMITS.progressIntervalMs) return; last = now; tail = tail.then(() => context.emit({ phase: "index", bytes: { completed: e.bytes, total: e.total }, items: { completed: e.records } })); },
          (signal, onProgress) => indexRecordOfficialContainer(this.#root, source.path, {signal, onProgress, ...(payload["rebuild"] === true ? {rebuild:true} : {})})).catch(async error => {
          await tail;
          if (!context.signal.aborted && !(error instanceof Error && error.name === "AbortError")) await updateRecordSystemLog(this.#root, [{ path: source.path, recorded_at: this.#clock(), errors: [{ source: "parser", code: `${source.platform ?? 'claude'}-index-failed`, message: parserErrorMessage(error, "Platform JSON indexing failed") }] }]).catch(() => undefined);
          throw error;
        }); await tail;
        await updateRecordSystemLog(this.#root, [{ path: source.path, recorded_at: this.#clock(), errors: [] }]).catch(() => { warnings.push("Index succeeded; System Log cleanup is pending"); });
        const key = sourceKey(source); let cap = this.#containerKeys.get(key); if (!cap) { cap = token("c"); this.#containerKeys.set(key, cap); } this.#containers.set(cap, { source, index: result.index });
        return { state: "completed", status: result.reused ? "reused" : "indexed", container: cap, source: { filename: source.path.slice(6), bytes: source.bytes, captured_at: (await fileCaptureTime(await resolveRecordPath(this.#root, source.path), source.sha256))?.at ?? null }, records: result.index.records.length, built_at: result.index.built_at!, ...(warnings.length ? { maintenance_warnings: warnings } : {}) };
      }),
      "archiver.claude.records.query": guard(async payload => {
        if (Object.hasOwn(payload, "snapshot")) { exact(payload, ["container", "snapshot", "offset", "limit"]); const p = pagination(payload); return this.#pages.read(`claude:${String(payload["container"])}`, payload["snapshot"], p.offset, p.limit); }
        exact(payload, ["container", "offset", "limit"], ["search", "statuses", "time_field", "sort", "direction"]); const page = pagination(payload), needle = search(payload), c = await this.#container(payload["container"]), statuses = payload["statuses"] === undefined ? [] : strings(payload["statuses"], 5), time = payload["time_field"] ?? "updated_at", sort = payload["sort"] ?? "time", direction = payload["direction"] ?? "desc";
        if (statuses.some(s => !["ready", "parsed", "update", "failed", "unsupported"].includes(s)) || !["created_at", "updated_at"].includes(String(time)) || !["time", "title"].includes(String(sort)) || !["asc", "desc"].includes(String(direction))) throw new TypeError("Invalid Claude filter or order");
        const facts = await readRecordParseStatuses(this.#root, c.index.records.map(r => ({ source: c.source, locator: String(r["selector"]) }))), totals: JsonObject = {};
        const rows = c.index.records.map((r, i) => { const status = wireStatus(facts[i]!, true); totals[status] = Number(totals[status] ?? 0) + 1; return { selector: r["selector"]!, ordinal: r["ordinal"]!, title: r["title"]!, messages: r["messages"]!, empty_messages: r["empty_messages"] ?? 0, branches: r["branches"] ?? 0,
          ...(typeof r["created_at"] === "string" ? { created_at: r["created_at"] } : {}), ...(typeof r["updated_at"] === "string" ? { updated_at: r["updated_at"] } : {}), status, ...(facts[i]!.error ? { error: facts[i]!.error! } : {}) } as JsonObject; });
        const visible = rows.filter(r => (!statuses.length || statuses.includes(String(r["status"]))) && matches(String(r["title"]), needle));
        visible.sort((a, b) => (sort === "title" ? String(a["title"]).localeCompare(String(b["title"]), "und") : (Date.parse(String(a[String(time)])) || 0) - (Date.parse(String(b[String(time)])) || 0)) * (direction === "asc" ? 1 : -1) || Number(a["ordinal"]) - Number(b["ordinal"]));
        return this.#pages.create(`claude:${String(payload["container"])}`, visible, { container: payload["container"]!, source: { filename: c.source.path.slice(6), bytes: c.source.bytes, captured_at: (await fileCaptureTime(await resolveRecordPath(this.#root, c.source.path), c.source.sha256))?.at ?? null }, built_at: c.index.built_at!, total: rows.length, visible: visible.length, statuses: totals }, page.offset, page.limit);
      }),
      "archiver.parse.plan": guard(payload => this.#prepare(payload, false)),
      "archiver.parse.retarget": guard(async payload => {
        exact(payload, ["plans"], ["directory", "include"]);
        const caps = strings(payload["plans"], RECORD_ARCHIVER_LIMITS.retainedPlans, false);
        const plans = caps.map(cap => { const plan = this.#plans.get(cap); if (!plan) throw new EngineCommandError("CLOUDIG_PARSE_PLAN_STALE", "Parse preview expired; confirm the range again"); return plan; });
        const directory = this.#output(payload);
        if (!directory && payload["include"] === undefined) throw new TypeError("Choose an output directory or selection");
        const target = directory ? {directory, directoryIdentity: await recordFileIdentity(this.#root, directory, "directory"), relocateExisting: true} : undefined;
        // Offsets are bound to the immutable plan, never filenames or the current source list.
        const include = payload["include"];
        if (include !== undefined) {
          const original = plans[0]!;
          if (plans.length !== 1 || original.sourcePath || typeof include !== "string" || include.length !== original.value.preview.length ||
              /[^01]/u.test(include) || !include.includes("1")) throw new TypeError("Invalid parse confirmation selection");
          const keep = (_: unknown, index: number) => include[index] === "1";
          const v = original.value;
          plans[0] = { ...original, value: { ...v, units:v.units.filter(keep), jobs:v.jobs.filter(keep), preview:v.preview.filter(keep) } };
        }
        // No parsing, output writes or persistent preference changes occur here.
        for (const cap of caps) this.#plans.delete(cap);
        const updated = plans.map(plan => this.#remember({ ...plan, value: { ...plan.value, ...target } }, plan.sourcePath ? "ep" : "pp"));
        return { plans: updated, directory: directory ?? plans[0]!.value.directory };
      }),
      "archiver.parse.items": guard(async payload => {
        exact(payload, ["plan", "offset", "limit"]); const page = pagination(payload), plan = typeof payload["plan"] === "string" ? this.#plans.get(payload["plan"]) : undefined;
        if (!plan) throw new EngineCommandError("CLOUDIG_PARSE_PLAN_STALE", "Parse preview expired; confirm the range again");
        return { ...page, total: plan.value.preview.length, items: planItems(plan.value, page.offset, page.limit) };
      }),
      "archiver.parse.commit": guard((payload, context) => this.#commit(payload, context, false)),
      "archiver.claude.extract.preview": guard(payload => this.#prepare(payload, true)),
      "archiver.claude.extract.commit": guard((payload, context) => this.#commit(payload, context, true))
    };
  }
  async close(): Promise<void> { await this.#sourceLease?.release(); this.#sourceLease = undefined; await this.#indexRequests.close(); this.#pages.clear(); this.#selections.clear(); this.#plans.clear(); this.#sources.clear(); this.#sourceKeys.clear(); this.#containers.clear(); this.#containerKeys.clear(); }
}
