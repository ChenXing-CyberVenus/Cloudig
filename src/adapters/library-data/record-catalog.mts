import { join } from "node:path";
import type { BigIntStats, Dirent } from "node:fs";
import { confinedRelativePath } from "../../core/records/layout.mts";
import { fingerprintFile } from "../storage/stream.mts";
import { messageDefinitions } from "../../core/records/sequence.mts";
import { readdir, lstat, readFile } from "node:fs/promises";
import { readStoredRecord, readStoredConversationMetadata, resolveRecordPath } from "../storage/record-store.mts";
import type { JsonObject } from "../../core/contracts/types.mts";
import { parseRecordJson } from "../../core/records/index.mts";
import { validateConversationHeader } from "../../core/records/schema-registry.mts";
import { writeRecordProjection } from "../storage/record-projection.mts";
import { RecordSchemaError } from "../../core/records/errors.mts";

export type CatalogRecord = Readonly<{ path: string; value: JsonObject; sha256: string }>;
export type CatalogConversation = Readonly<{ path: string; header: JsonObject; sha256: string; bytes: number; mtimeNs: string; messageCount: number; resourceCount: number }>;
export type RecordCatalog = Readonly<{ conversations: readonly CatalogConversation[]; marks: readonly CatalogRecord[]; issues: readonly { path: string; error: string; code?: string }[] }>;
type IndexedHeader = { stamp: string; sha256: string; header: JsonObject; messageCount: number; resourceCount: number };
// Keep only small headers between a successful parser transaction and the
// next catalogue read. Never trust this hint without hashing the installed file.
const COMMITTED_HEADER_LIMIT = 512;
const committed = new Map<string, Omit<IndexedHeader,"stamp">>();
const headerKey = (root:string,file:string)=>root+"\0"+file;
function summary(value:JsonObject,sha256:string) {
  const { messages, resources, references, limitations, marks, ...header } = value;
  return {sha256,header,messageCount:messageDefinitions(value).length,resourceCount:Array.isArray(resources)?resources.length:0};
}
export function rememberCommittedHeader(root:string,file:string,value:JsonObject,sha256:string):void {
  // Bounded, process-local and disposable. Never retain the original body or resource bytes.
  try {
    const hint=summary(value,sha256);
    if (committed.size>=COMMITTED_HEADER_LIMIT) committed.delete(committed.keys().next().value!);
    committed.set(headerKey(root,file),{...hint,header:structuredClone(hint.header)});
  } catch {
    // The transaction already succeeded. A missing hint falls back to a disk read.
    committed.delete(headerKey(root,file));
  }
}
const INDEX = "appdata/indexes/conversations.json";
const isMissing = (e: unknown): boolean => e instanceof Error && "code" in e && e.code === "ENOENT";

async function indexFile(root: string): Promise<{ text: string; files: Record<string, IndexedHeader> }> {
  try {
    const text = await readFile(await resolveRecordPath(root, INDEX), "utf8"), value = parseRecordJson(text) as JsonObject;
    if (value["schema"] !== "cloudig/conversation-index/1.0.0" || !value["files"] || typeof value["files"] !== "object" || Array.isArray(value["files"])) return { text, files: {} };
    const files: Record<string, IndexedHeader> = Object.create(null);
    for (const [key, raw] of Object.entries(value["files"])) {
      const r = raw as unknown as IndexedHeader;
      if (r && typeof r.stamp === "string" && /^[a-f0-9]{64}$/u.test(r.sha256) && validateConversationHeader(r.header) && [r.messageCount, r.resourceCount].every(n => Number.isSafeInteger(n) && n >= 0)) files[key] = r;
    }
    return { text, files };
  } catch (e) { if (isMissing(e) || e instanceof SyntaxError || e instanceof TypeError) return { text: "", files: {} }; throw e; }
}

// A delete run needs a fresh directory listing for every selection, but
// need not rewrite and parse the entire on-disk index between two removals.
// Reuse only unchanged records. The final list refresh reconciles the index.
export type DeletionScan = {
  files?: Record<string, IndexedHeader>;
  marks?: Map<string, { stamp: string; record: CatalogRecord }>;
};
const stamp = (info: BigIntStats): string => [info.size, info.mtimeNs, info.ctimeNs, info.dev, info.ino].join(":");
async function directoryStamps(directory: string, entries: Dirent[]) {
  const result = new Map<string, BigIntStats>();
  const files = entries.filter(e => e.isFile() && !e.isSymbolicLink() && /\.json$/iu.test(e.name));
  for (let offset = 0; offset < files.length; offset += 32) {
    await Promise.all(files.slice(offset, offset + 32).map(async e => {
      // Fall back to the normal per-record diagnostic if a file has
      // disappeared or cannot be inspected. Do not hide unrelated rows.
      const info = await lstat(join(directory, e.name), { bigint: true }).catch(() => undefined);
      if (info?.isFile() && !info.isSymbolicLink()) result.set(e.name, info);
    }));
  }
  return result;
}

/** Caller holds the snapshot/writer lock. Only the rebuildable small index is written. */
export async function readRecordCatalog(root: string, options: Readonly<{ force?: boolean; deletion?: DeletionScan; onInspect?: (path: string) => void }> = {}): Promise<RecordCatalog> {
  const conversations: CatalogConversation[] = [], marks: CatalogRecord[] = [], issues: { path: string; error: string; code?: string }[] = [];
  const deletion = options.force ? undefined : options.deletion;
  const nextMarks: NonNullable<DeletionScan["marks"]> = new Map();
  const prior = deletion?.files ? { files: deletion.files, text: "" } : await indexFile(root), next: Record<string, IndexedHeader> = Object.create(null);
  for (const area of ["Conversations", "Archives", "Marks"]) {
    const todo = [area];
    while (todo.length) {
      const directory = todo.pop()!;
      let entries, parent;
      try { parent = await resolveRecordPath(root, directory); entries = await readdir(parent, { withFileTypes: true }); }
      catch (e) { if (e instanceof Error && "code" in e && e.code === "ENOENT") continue; throw e; }
      const stats = deletion ? await directoryStamps(parent, entries) : undefined;
      for (const entry of entries) {
        const file = `${directory}/${entry.name}`;
        if (entry.isSymbolicLink()) { issues.push({ path: file, error: "Linked content is outside the managed record set" }); continue; }
        if (entry.isDirectory()) { if (area !== "Marks") todo.push(file); continue; }
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".json")) continue;
        try {
          const quick = stats?.get(entry.name);
          if (quick) confinedRelativePath(file);
          if (area === "Marks") {
            const priorMark = deletion?.marks?.get(file);
            if (quick && priorMark && priorMark.stamp === stamp(quick)) {
              marks.push(priorMark.record); nextMarks.set(file, priorMark); continue;
            }
            const record = { path: file, ...await readStoredRecord(root, "mark", file) };
            if (quick) {
              if (stamp(quick) !== stamp(await lstat(await resolveRecordPath(root,file), { bigint: true }))) throw new TypeError("Mark changed during catalog inspection");
              nextMarks.set(file, { stamp: stamp(quick), record });
            }
            marks.push(record); continue;
          }
          let absolute: string | undefined;
          let before = quick;
          if (!before) {
            absolute = await resolveRecordPath(root, file);
            before = await lstat(absolute, { bigint: true });
          }
          let indexed = options.force ? undefined : prior.files[file];
          if (!indexed || indexed.stamp !== stamp(before)) {
            absolute ??= await resolveRecordPath(root, file);
            options.onInspect?.(file);
            const key=headerKey(root,file),hint=committed.get(key);
            committed.delete(key);
            if (!options.force && hint && (await fingerprintFile(absolute)).sha256===hint.sha256) {
              indexed={...hint,stamp:stamp(before)};
            } else {
              const record = await readStoredConversationMetadata(root,file);
              indexed={...summary(record.value,record.sha256),stamp:stamp(before)};
            }
            if(stamp(before)!==stamp(await lstat(absolute,{bigint:true})))throw new TypeError("Conversation changed during catalog inspection");
          }
          next[file] = indexed; conversations.push({ path: file, header: indexed.header, sha256: indexed.sha256, bytes: Number(before.size), mtimeNs: String(before.mtimeNs), messageCount: indexed.messageCount, resourceCount: indexed.resourceCount });
        } catch (e) { issues.push({ path: file, error: e instanceof Error ? e.message : String(e), ...(e instanceof RecordSchemaError ? { code: e.code } : {}) }); }
      }
    }
  }
  if (deletion) {
    deletion.files = next;
    deletion.marks = nextMarks;
    return { conversations, marks, issues };
  }
  const text = JSON.stringify({ schema: "cloudig/conversation-index/1.0.0", files: Object.fromEntries(Object.keys(next).sort().map(k => [k, next[k]])) }, null, 2) + "\n";
  if (text !== prior.text) try { await writeRecordProjection(root, INDEX, text); } catch (e) { issues.push({ path: INDEX, error: `Index refresh could not be saved: ${e instanceof Error ? e.message : String(e)}` }); }
  return { conversations, marks, issues };
}

// Bulk queries keep ambiguity local to that UUID. A null entry forbids choosing
// either copy, including when one is still at its original output path.
export function indexConversationsById(catalog: RecordCatalog): Map<string, CatalogConversation | null> {
  const result = new Map<string, CatalogConversation | null>();
  for (const row of catalog.conversations) {
    const id = String(row.header["conversation_id"]);
    result.set(id, result.has(id) ? null : row);
  }
  return result;
}
export const CONVERSATION_ID_CONFLICT = "多份档案编号相同，已全部保留。请先核对重复副本。 / Conversation UUID conflict; all copies preserved. Check duplicates first.";
export class ConversationIdConflict extends TypeError {
  constructor() { super(CONVERSATION_ID_CONFLICT); }
}
export function uniqueConversation(catalog: RecordCatalog, id: string): CatalogConversation | undefined {
  const found = catalog.conversations.filter(r => r.header["conversation_id"] === id);
  if (found.length > 1) throw new ConversationIdConflict();
  return found[0];
}
export function uniqueMark(catalog: RecordCatalog, id: string): CatalogRecord | undefined {
  const found = catalog.marks.filter(r => r.value["target"] === id);
  if (found.length > 1) throw new TypeError("Multiple Marks target this Conversation; no automatic winner is chosen");
  return found[0];
}
