import { TrustBook } from "./file-trust.mts";
import { isInboxSource } from "../../core/records/layout.mts";
import { readingOccurrences } from "../../core/records/reading-sequence.mts";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { assembleConversationRecord } from "../../app/parser/conversation-record.mts";
import type { ExtractedRecord } from "../../app/parser/record-source.mts";
import { parseRecordJson } from "../../core/records/index.mts";
import { prepareRecordEncoding } from "../../core/records/encoding.mts";
import { confinedRelativePath } from "../../core/records/layout.mts";
import type { JsonObject } from "../../core/contracts/types.mts";
import { isJsonObject } from "../../core/contracts/types.mts";
import { chooseNoReplaceLeaf, safeWindowsLeaf } from "../storage/names.mts";
import { commitRecords, readStoredRecord, readStoredConversationMetadata, resolveRecordPath, withRecordSnapshot, recordFileIdentity, RecordStoreConflict, type RecordFileIdentity, type RecordReadGuard, type RecordSourceReads } from "../storage/record-store.mts";
import { readRecordCatalog, rememberCommittedHeader, indexConversationsById, ConversationIdConflict, type CatalogConversation } from "./record-catalog.mts";
import { upgradeLibraryMetadata } from "./record-preferences.mts";
import { isDeepStrictEqual } from "node:util";
import { CONVERSATION_SCHEMA, LIBRARY_SCHEMA } from "../../core/records/schema-registry.mts";

const hash = (v: Uint8Array | string): string => createHash("sha256").update(v).digest("hex");
const object = (v: unknown): JsonObject => isJsonObject(v) ? v : {};
export type RecordSourcePart = Readonly<{ path: string; bytes: number; sha256: string }>;
export function recordSourcePartsFingerprint(parts: readonly RecordSourcePart[]): { bytes: number; sha256: string } {
  const paths = new Set<string>(), digest=createHash("sha256"); let bytes=0;
  for(const part of parts){
    confinedRelativePath(part.path);
    if(!isInboxSource(part.path)||paths.has(part.path)||!Number.isSafeInteger(part.bytes)||part.bytes<0||!/^[a-f0-9]{64}$/u.test(part.sha256))throw new TypeError("Invalid source shard fingerprint");
    paths.add(part.path);bytes+=part.bytes;digest.update(`${part.path}\0${part.sha256}\0${part.bytes}\n`,"utf8");
  }
  if(!parts.length||!Number.isSafeInteger(bytes))throw new TypeError("Invalid source shard total");
  return {bytes,sha256:digest.digest("hex")};
}
export function recordSourceUnitKey(path: string, format: string, platform: string, locator?: string): JsonObject {
  // An ordinary HTML file is one unit. Only a multi-record container needs a
  // locator to distinguish units; its platform conversation ID is just fact.
  return { path, format, platform, ...(["json-container", "zip-container"].includes(format) && locator ? { locator } : {}) };
}
export function recordHistoryKey(sourcePath: string, conversation: JsonObject): JsonObject {
  const source = object(conversation["source"]), locator = source["locator"];
  return recordSourceUnitKey(sourcePath, String(source["format"]), String(conversation["platform"]), typeof locator === "string" ? locator : undefined);
}
// The legacy combined fingerprint includes each part's path. Reconstruct it
// only for the renamed representative, with every actual byte hash unchanged.
export function matchesSourceDigest(history: JsonObject, path: string, parts: readonly RecordSourcePart[] | undefined, old: unknown, current: unknown) {
  if (old === current) return true;
  const from = history["renamed_from"];
  if (!parts?.length || typeof from !== "string" || !isInboxSource(from)
    || from.slice(0, from.lastIndexOf("/")) !== path.slice(0, path.lastIndexOf("/"))
    || !parts.some(p => p.path === path) || parts.some(p => p.path === from)) return false;
  return recordSourcePartsFingerprint(parts.map(p => p.path === path ? {...p,path:from} : p)).sha256 === old;
}
export const recordHistoryPath = (key: JsonObject): string => `appdata/parse-history/${hash(JSON.stringify(key))}.json`;
export function recordHistoryMatches(value: JsonObject, key: JsonObject): boolean {
  const source = object(value["source"]);
  return value["schema"] === "cloudig/parse-history/1.0.0" && source["path"] === key["path"] && source["format"] === key["format"] && source["platform"] === key["platform"]
    && (!["json-container", "zip-container"].includes(String(key["format"])) || source["locator"] === key["locator"]);
}
type StoredHistory = Readonly<{ path: string; value: JsonObject; sha256: string }>;
async function readHistory(root: string, path: string): Promise<StoredHistory | undefined> {
  try {
    const bytes = await readFile(await resolveRecordPath(root, path));
    let value: JsonObject = {};
    try { value = object(parseRecordJson(bytes.toString("utf8"))); }
    catch (e) { if (!(e instanceof TypeError || e instanceof SyntaxError)) throw e; }
    // Unreadable history gives no right to replace a Conversation. Keep its
    // actual fingerprint so an explicit successful parse can replace the
    // damaged history atomically, without treating an existing file as absent.
    return { path, value, sha256: hash(bytes) };
  }
  catch (e) { if (e instanceof Error && "code" in e && e.code === "ENOENT") return; throw e; }
}
async function* historyEntries(root: string) {
  let entries;
  try { entries = await readdir(await resolveRecordPath(root, "appdata/parse-history"), { withFileTypes: true }); }
  catch (e) { if (e instanceof Error && "code" in e && e.code === "ENOENT") return; throw e; }
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink() || !/^[a-f0-9]{64}\.json$/u.test(entry.name)) continue;
    let stored;
    try { stored = await readHistory(root, `appdata/parse-history/${entry.name}`); }
    catch (e) { if (e instanceof TypeError || e instanceof SyntaxError) continue; throw e; }
    if (stored) yield stored;
  }
}
/** Read-only compatibility: old HTML histories included a non-unit locator.
 * At most one legacy-directory scan per query; never infer ownership by title,
 * URL or matching content, and never choose between ambiguous old histories. */
export function createRecordHistoryReader(root: string): (key: JsonObject, legacyLocator?: string | null) => Promise<StoredHistory | undefined> {
  let legacy: Promise<Map<string, StoredHistory[]>> | undefined;
  return async (key, legacyLocator) => {
    const exact = await readHistory(root, recordHistoryPath(key));
    if (exact || key["format"] !== "exporter-html") return exact;
    // A writer already has the extracted locator: use its exact old address,
    // rather than rescanning the history directory for every newly saved file.
    if (legacyLocator !== undefined) return legacyLocator ? readHistory(root, recordHistoryPath({ ...key, locator: legacyLocator })) : undefined;
    legacy ??= (async () => {
      const byUnit = new Map<string, StoredHistory[]>();
      for await (const stored of historyEntries(root)) {
        const source = object(stored.value["source"]);
        if (stored.value["schema"] !== "cloudig/parse-history/1.0.0" || source["format"] !== "exporter-html"
          || typeof source["path"] !== "string" || typeof source["platform"] !== "string" || typeof source["locator"] !== "string" || !source["locator"]
          || stored.path !== recordHistoryPath(source)) continue;
        const unit = recordHistoryPath(recordSourceUnitKey(source["path"], source["format"], source["platform"]));
        const found = byUnit.get(unit) ?? []; found.push(stored); byUnit.set(unit, found);
      }
      return byUnit;
    })();
    const found = (await legacy).get(recordHistoryPath(key));
    return found?.length === 1 ? found[0] : undefined;
  };
}
function outputLeaf(record: JsonObject): string {
  const title = object(record["title"]), raw = String(title["filename"] ?? title["original"] ?? "Conversation");
  let stem = raw.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, " ").trim().replace(/[ .]+$/u, "") || "Conversation";
  // Windows counts UTF-16 units; do not split a surrogate pair at the bound.
  while (stem.length > 225) stem = Array.from(stem).slice(0, -1).join("");
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu.test(stem)) stem = `_${stem}`;
  return safeWindowsLeaf(`${stem}.json`, "Conversation filename");
}
function newer(saved: JsonObject, current: JsonObject): boolean {
  const compare = (a: unknown, b: unknown): number | undefined => {
    if (typeof a !== "string" || typeof b !== "string" || !/^\d+(?:\.\d+)*$/u.test(a) || !/^\d+(?:\.\d+)*$/u.test(b)) return undefined;
    const aa = a.split(".").map(BigInt), bb = b.split(".").map(BigInt);
    for (let i = 0; i < Math.max(aa.length, bb.length); i++) if ((aa[i] ?? 0n) !== (bb[i] ?? 0n)) return (aa[i] ?? 0n) > (bb[i] ?? 0n) ? 1 : -1;
    return 0;
  };
  const oldAdapter = object(saved["adapter"]), adapter = object(current["adapter"]);
  // Unknown/different adapter lineage is not permission to overwrite.
  return oldAdapter["id"] !== adapter["id"] || (compare(saved["version"], current["version"]) ?? 1) > 0 || (compare(oldAdapter["version"], adapter["version"]) ?? 1) > 0;
}

export async function saveExtractedRecord(root: string, input: Readonly<{
  extracted: ExtractedRecord; sourcePath: string; parserVersion: string; timestamp: string; keepPrevious?: boolean; directory?: string; signal?: AbortSignal; sourceReads?: RecordSourceReads;
}>): Promise<Readonly<{ path: string; conversation: JsonObject; replaced: boolean; newVersion?: boolean; maintenanceWarnings: readonly string[] }>> {
  return savePreparedRecord(root, { ...input, conversation: assembleConversationRecord({ ...input.extracted, parserVersion: input.parserVersion, timestamp: input.timestamp }) });
}

/** Build one lookup per batch. Only a successful write reserves an origin.
 * Later copies can trigger a hint but must not replace that batch's own output. */
export class ParseCandidates {
  #byId?: Map<string, CatalogConversation | null>;
  #byOrigin = new Map<string, CatalogConversation[]>();
  #written = new Map<string, string>();
  #historyPaths?: Map<string, string | null>;

  // Conversation.source.file is a portable leaf. A parse receipt binds an
  // actual Inbox path to one exact output. Never claim a namesake by filename.
  async proof(root: string, candidate: CatalogConversation, current: string) {
    const source = object(candidate.header["source"]), leaf = String(source["file"]);
    const lookup = createRecordHistoryReader(root);
    const verify = async (path: string) => {
      if (!isInboxSource(path)) return;
      const key = recordHistoryKey(path, candidate.header);
      const proof = await lookup(key, String(source["locator"]));
      const saved = object(proof?.value["output"]);
      if (!path.endsWith("/" + leaf) && !(typeof proof?.value["renamed_from"] === "string" && proof.value["renamed_from"].endsWith("/" + leaf))) return;
      if (proof && recordHistoryMatches(proof.value, key) && saved["sha256"] === candidate.sha256
          && saved["conversation_id"] === candidate.header["conversation_id"]) return proof;
    };
    const direct = await verify(current) ?? await verify("Inbox/" + leaf);
    if (direct) return direct;
    // Older receipts don't have a reverse index. Build it once per batch on
    // demand, then reread and revalidate the receipt before any replacement.
    if (!this.#historyPaths) {
      const paths = new Map<string, string | null>();
      for await (const entry of historyEntries(root)) {
        const origin = object(entry.value["source"]), output = object(entry.value["output"]);
        const path = origin["path"], digest = output["sha256"];
        if (typeof path !== "string" || !isInboxSource(path) || typeof digest !== "string"
            || entry.path !== recordHistoryPath(origin) || entry.value["covered_source_sha256"]) continue;
        paths.set(digest, paths.has(digest) && paths.get(digest) !== path ? null : path);
      }
      this.#historyPaths = paths;
    }
    const path = this.#historyPaths.get(candidate.sha256);
    return path ? verify(path) : undefined;
  }

  async #index(root: string) {
    if (!this.#byId) {
      const catalog = await readRecordCatalog(root);
      this.#byId = indexConversationsById(catalog);
      for (const row of catalog.conversations) {
        const key = originKey(row.header);
        if (!key) continue;
        const rows = this.#byOrigin.get(key) ?? [];
        rows.push(row);
        this.#byOrigin.set(key, rows);
      }
    }
    return this.#byId;
  }

  async unique(root: string, id: string) {
    const row = (await this.#index(root)).get(id);
    if (row === null) throw new ConversationIdConflict();
    return row;
  }

  async find(root: string, conversation: JsonObject): Promise<{ newVersion: boolean; candidate?: CatalogConversation }> {
    const key = originKey(conversation);
    if (!key) return { newVersion: false };
    const sha = object(conversation["source"])["sha256"];
    if (this.#written.has(key)) return { newVersion: this.#written.get(key) !== sha };
    const index = await this.#index(root);
    const matches = this.#byOrigin.get(key) ?? [];
    const newVersion = matches.some(row => object(row.header["source"])["sha256"] !== sha);
    // A retained archive may produce a hint but is never an update target.
    const active = matches.filter(row => row.path.startsWith("Conversations/"));
    const only = active.length === 1 ? active[0] : undefined;
    return only && index.get(String(only.header["conversation_id"])) === only
      ? { newVersion, candidate: only } : { newVersion };
  }

  remember(conversation: JsonObject) {
    const key = originKey(conversation);
    if (key) this.#written.set(key, String(object(conversation["source"])["sha256"]));
  }
}

// A location is a candidate, never by itself permission to replace a file.
function originKey(c: JsonObject): string | undefined {
  const s = object(c["source"]), locator = s["locator"];
  // Early preview builds used agent:<hash of local path>. A new chat can reuse that path.
  if (typeof locator !== "string" || !locator.trim() || /^agent:[a-f0-9]{64}$/iu.test(locator) || /^(?:null|undefined|unknown|default|index[:_-]?\d*|\d{1,5})$/iu.test(locator)) return;
  return JSON.stringify([c["platform"],s["format"],s["profile"] ?? null,locator]);
}
// Only the previously open final segment may acquire an end. All closed
// segments, storage/file identities and other limitation fields must match.
function extendsCodexRanges(a:unknown,b:unknown):boolean {
  if(!isJsonObject(a)||!isJsonObject(b)||a["code"]!=="codex_inherited_ranges")return false;
  const {detail:left,...old}=a,{detail:right,...next}=b;
  if(!isDeepStrictEqual(old,next)||typeof left!=="string"||typeof right!=="string")return false;
  function chain(text:string):JsonObject[]|undefined{
    let list:unknown;
    try{list=JSON.parse(text)}catch{return}
    if(!Array.isArray(list)||list.length<2)return;
    const ids=new Set<string>();
    let ordinal=-1;
    for(const [i,s] of list.entries()){
      if(!isJsonObject(s)||typeof s["file"]!=="string"||!s["file"])return;
      const id=s["storage_id"],end=s["decoded_end_exclusive"],limit=s["ordinal_end_exclusive"];
      if(typeof id!=="string"||!id||ids.has(id))return;
      ids.add(id);
      if(i===list.length-1){if(end!==null||limit!==null)return}
      else{
        if(typeof end!=="number"||!Number.isSafeInteger(end)||end<=0||
           typeof limit!=="number"||!Number.isSafeInteger(limit)||limit<=ordinal)return;
        ordinal=limit;
      }
    }
    return list;
  }
  const before=chain(left),after=chain(right);
  if(!before||!after||after.length<=before.length)return false;
  return before.every((part,i)=>isDeepStrictEqual(part,i===before.length-1
    ? {...after[i],decoded_end_exclusive:null,ordinal_end_exclusive:null} : after[i]));
}

export function completeExtension(previous: JsonObject, incoming: JsonObject): boolean {
  const key = originKey(previous);
  if (!key || key !== originKey(incoming)) return false;
  const before = object(previous["source"]), after = object(incoming["source"]);
  for (const k of ["url","conversation_created_at"]) if (before[k] && before[k] !== after[k]) return false;
  const rows = (v: unknown) => Array.isArray(v) ? v.map(object) : [];
  const span=(v:JsonObject)=>{
    const time=object(v["message_time"]);
    return typeof time["start"]==="string" ? [Date.parse(time["start"]),Date.parse(String(time["end"]??time["start"]))] as const : undefined;
  };
  const originalTime=span(previous), newerTime=span(incoming);
  if (originalTime && (!newerTime || newerTime[0]>originalTime[0] || newerTime[1]<originalTime[1])) return false;
  const positions = (v: JsonObject) => Array.isArray(v["messages"])
    ? readingOccurrences(rows(v["messages"])).map(({chosen: _selected, has_children: _children, ...m})=>m)
    : rows(object(v["messages"])["items"]);
  const old = positions(previous), next = positions(incoming);
  if (!old.length || next.length <= old.length) return false;
  // Compare the whole tree, including non-current branches and exact speaker assignments.
  const contains = (a: JsonObject[], b: JsonObject[], id: string) => {
    const byId = new Map(b.map(item => [item[id],item]));
    return a.every(item => isDeepStrictEqual(item,byId.get(item[id])));
  };
  let last=-1;
  const indexes=new Map(next.map((m,i)=>[m["id"],i]));
  for(const m of old){
    const i=indexes.get(m["id"]); if (i===undefined || i<=last) return false;
    last=i;
  }
  if (!contains(old,next,"id") || !contains(rows(previous["identity"]),rows(incoming["identity"]),"source_id")
      || !contains(rows(previous["references"]),rows(incoming["references"]),"id")) return false;
  const resources = (c: JsonObject) => rows(c["resources"]).map(({ data_base64: _, ...meta }) => meta);
  if (!contains(resources(previous),resources(incoming),"id")) return false;
  return ["models","limitations","marks"].every(k => {
    const a = previous[k], b = incoming[k];
    return !Array.isArray(a) || (Array.isArray(b) && a.every(v=>b.some(w=>isDeepStrictEqual(v,w) || (k==="limitations" && previous["platform"]==="codex" && extendsCodexRanges(v,w)))));
  });
}

export async function savePreparedRecord(root: string, input: Readonly<{
  conversation: JsonObject; sourcePath: string; candidates?: ParseCandidates; incremental?: boolean; keepPrevious?: boolean; directory?: string; directoryIdentity?: RecordFileIdentity; relocateExisting?: boolean; signal?: AbortSignal; sourceReads?: RecordSourceReads; sourceParts?: readonly RecordSourcePart[];
}>): Promise<Readonly<{ path: string; conversation: JsonObject; replaced: boolean; newVersion?: boolean; maintenanceWarnings: readonly string[] }>> {
  confinedRelativePath(input.sourcePath);
  if (!isInboxSource(input.sourcePath)) throw new TypeError("Parser source must be in Inbox");
  const prepared = await withRecordSnapshot(root, async () => {
    const library = await readStoredRecord(root, "library", "CloudigLibrary.json");
    const directory = input.directory ?? String(object(library.value["settings"])["default_output_directory"]);
    confinedRelativePath(directory);
    if (directory !== "Conversations" && !directory.startsWith("Conversations/")) throw new TypeError("Output directory must be in Conversations");
    // Local picker keys identify a path in this device's list, never a conversation.
    const batch = input.candidates ?? new ParseCandidates();
    const trust=await TrustBook.read(root,library.value);
    const origin={path:input.sourcePath,sha256:String(object(input.conversation["source"])["sha256"])};
    const incoming=(await trust.sourceView(origin,input.sourceParts)).trust;
    const key = recordHistoryKey(input.sourcePath, input.conversation);
    const historyPath = recordHistoryPath(key);
    const locator = object(input.conversation["source"])["locator"];
    const storedHistory = await createRecordHistoryReader(root)(key, typeof locator === "string" ? locator : null), history = storedHistory?.value ?? {};
    const historySha = storedHistory?.path === historyPath ? storedHistory.sha256 : null;
    const validHistory = recordHistoryMatches(history, key);
    const output = validHistory ? object(history["output"]) : {};
    let previous: JsonObject | undefined, previousPath: string | undefined, previousSha: string | undefined;
    if (!input.keepPrevious && typeof output["conversation_id"] === "string") {
      // Parse history already records the exact archive path produced for this
      // source unit. Prefer that path over a title/ID catalog lookup: a stale
      // or duplicated catalog must not turn an adapter reparse into a second
      // `(2)` archive. A missing path may mean the user moved/renamed it:
      // resolve its unique UUID, then recheck the actual bytes below. An
      // occupied but changed path is not permission to choose another copy.
      const outputPath = typeof output["path"] === "string" && output["path"].startsWith("Conversations/") ? output["path"] : undefined;
      const candidates = outputPath ? [outputPath] : [];
      const locateById = async () => {
        const found = await batch.unique(root, String(output["conversation_id"]));
        if (found && found.path.startsWith("Conversations/") && !candidates.includes(found.path)) candidates.push(found.path);
      };
      if (!outputPath) await locateById();
      for (const candidatePath of candidates) {
        let actual;
        try {
          actual = await readStoredConversationMetadata(root, candidatePath);
        } catch (error) {
          // Resolve a moved original before treating it as deleted. An
          // ambiguous UUID remains a conflict, never a guessed winner;
          // a truly missing original is still created again.
          if (error instanceof Error && "code" in error && error.code === "ENOENT") {
            if (candidatePath === outputPath) await locateById();
            continue;
          }
          throw error;
        }
        if (matchesSourceDigest(history, input.sourcePath, input.sourceParts, object(actual.value["source"])["sha256"], object(input.conversation["source"])["sha256"]) && actual.value["conversation_id"] === output["conversation_id"] && actual.sha256 === output["sha256"] && !newer(object(actual.value["parser"]), object(input.conversation["parser"]))) {
          previous = actual.value; previousPath = candidatePath; previousSha = actual.sha256; break;
        }
      }
    }
    // Only the history + source digest match above proves a byte-identical reparse.
    // A growing chain can reuse the same receipt and has no "covered" entry.
    let sourceMatch: "same-source" | "complete-extension" | undefined = previous ? "same-source" : undefined;
    let covered: {action:"binary";path:string;data:Buffer;expected:string}|undefined;
    let newVersion = false;
    if (!previous) {
      const match = await batch.find(root, input.conversation);
      newVersion = match.newVersion;
      const candidate = match.candidate;
      if (!input.keepPrevious && newVersion && input.incremental && candidate?.path.startsWith("Conversations/") && incoming!=="untrusted"
          && trust.view(candidate,await trust.observe(candidate)).trust===incoming) {
        const prior = object(candidate.header["source"]);
        const proof = await batch.proof(root, candidate, input.sourcePath);
        if (proof && !newer(object(candidate.header["parser"]),object(input.conversation["parser"]))) {
          const actual = await readStoredConversationMetadata(root,candidate.path);
          if (actual.sha256 === candidate.sha256 && completeExtension(actual.value,input.conversation)) {
            previous = actual.value; previousPath = candidate.path; previousSha = actual.sha256;
            sourceMatch = "complete-extension";
            // An older file still in Inbox remains parsed after its content was
            // proved to be included. It can never overwrite the newer revision.
            if (proof.path!==historyPath && proof.path!==storedHistory?.path) {
              covered={action:"binary",path:proof.path,expected:proof.sha256,
                data:Buffer.from(JSON.stringify({...proof.value,covered_source_sha256:prior["sha256"]},null,2)+"\n")};
            }
          }
        }
      }
    }
    const conversation = { ...input.conversation };
    if (previous) {
      conversation["conversation_id"] = previous["conversation_id"]!;
      if (conversation["schema"] === "cloudig/conversation/1.0.0" && !Array.isArray(previous["messages"])) conversation["schema"] = previous["schema"]!;
      conversation["lifecycle"] = { ...object(conversation["lifecycle"]), first_parsed_at: object(previous["lifecycle"])["first_parsed_at"]! };
      const title = { ...object(conversation["title"]) }, oldTitle = object(previous["title"]);
      delete title["filename"]; if (Object.hasOwn(oldTitle, "filename")) title["filename"] = oldTitle["filename"]!;
      if (Object.keys(title).length) conversation["title"] = title;
      else delete conversation["title"];
    }
    const relocating = !!previousPath && input.relocateExisting === true && previousPath.slice(0, previousPath.lastIndexOf("/")) !== directory;
    let target = relocating ? undefined : previousPath;
    if (!target) {
      let occupied: string[] = [];
      try { occupied = await readdir(await resolveRecordPath(root, directory)); }
      catch (e) { if (!(e instanceof Error && "code" in e && e.code === "ENOENT")) throw e; }
      const leaf = relocating ? previousPath!.slice(previousPath!.lastIndexOf("/") + 1) : outputLeaf(conversation);
      target = `${directory}/${chooseNoReplaceLeaf(leaf, new Set(occupied))}`;
    }
    const source=object(input.conversation["source"]);
    if(input.sourceParts){const combined=recordSourcePartsFingerprint(input.sourceParts);
      if(!input.sourceParts.some(p=>p.path===input.sourcePath)||source["sha256"]!==combined.sha256||source["bytes"]!==combined.bytes)throw new TypeError("Source shard manifest disagrees with parsed Conversation");}
    const reads: RecordReadGuard[] = [ { path: "CloudigLibrary.json", expected: library.sha256 },
      ...(input.sourceParts?input.sourceParts.map(part=>({path:part.path,expected:part.sha256})):[{ path: input.sourcePath, expected: String(source["sha256"]) }]) ];
    if (storedHistory && storedHistory.path !== historyPath) reads.push({ path: storedHistory.path, expected: storedHistory.sha256 });
    // Only an explicit successful write of the new format upgrades the Library
    // declaration, in the same transaction. Reads and ordinary old-format
    // parses never rewrite Library settings or unrelated Conversation files.
    const libraryUpgrade = conversation["schema"] === CONVERSATION_SCHEMA && library.value["schema"] !== LIBRARY_SCHEMA
      ? { action: "write" as const, kind: "library" as const, path: "CloudigLibrary.json", expected: library.sha256,
        value: { ...upgradeLibraryMetadata(library.value),
          edited_at: object(conversation["lifecycle"])["last_parsed_at"]! } }
      : undefined;
    return { target, conversation, newVersion, covered, sourceMatch, previousSha, previousPath, relocating, historyPath, historySha, key, reads, libraryUpgrade,trust,origin };
  });
  // Same human-readable bytes used for write and parse-history fingerprint.
  const encoding = prepareRecordEncoding("conversation", prepared.conversation);
  const history = { schema: "cloudig/parse-history/1.0.0", source: prepared.key,
    output: { path: prepared.target, conversation_id: prepared.conversation["conversation_id"], sha256: encoding.fingerprint.sha256 },
    parser: prepared.conversation["parser"], parsed_at: object(prepared.conversation["lifecycle"])["last_parsed_at"] };
  await prepared.trust.parsed(prepared.origin,input.sourceParts,{path:prepared.target,sha256:encoding.fingerprint.sha256},
    prepared.previousPath && prepared.previousSha ? {path:prepared.previousPath,sha256:prepared.previousSha} : undefined,
    prepared.sourceMatch);
  const saved = await commitRecords(root, [
    prepared.trust.change(),
    ...(prepared.libraryUpgrade ? [prepared.libraryUpgrade] : []),
    ...(prepared.covered ? [prepared.covered] : []),
    { action: "write", path: prepared.target, kind: "conversation", value: prepared.conversation, encoding, expected: prepared.relocating ? null : prepared.previousSha ?? null },
    ...(prepared.relocating ? [{ action: "delete" as const, path: prepared.previousPath!, expected: prepared.previousSha! }] : []),
    { action: "binary", path: prepared.historyPath, data: Buffer.from(JSON.stringify(history, null, 2) + "\n"), expected: prepared.historySha }
  ], { reads: prepared.libraryUpgrade ? prepared.reads.filter(read => read.path !== "CloudigLibrary.json") : prepared.reads, ...(input.sourceReads ? { sourceReads: input.sourceReads } : {}), ...(input.signal ? { signal: input.signal } : {}),
    ...(input.directoryIdentity ? { preflight: async () => {
      if (!input.directory) throw new TypeError("Output identity requires a directory");
      const actual = await recordFileIdentity(root, input.directory, "directory");
      if (actual.device !== input.directoryIdentity!.device || actual.inode !== input.directoryIdentity!.inode) throw new RecordStoreConflict("Output directory changed after preview; select it again");
    } } : {}) });
  rememberCommittedHeader(root, prepared.target, prepared.conversation, encoding.fingerprint.sha256);
  input.candidates?.remember(prepared.conversation);
  return { path: prepared.target, conversation: prepared.conversation, replaced: prepared.previousSha !== undefined, ...(prepared.newVersion ? {newVersion:true} : {}), maintenanceWarnings: saved?.maintenanceWarnings ?? [] };
}
