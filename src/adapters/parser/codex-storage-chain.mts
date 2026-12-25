import path from "node:path";
import { isJsonObject, type JsonObject } from "../../core/contracts/types.mts";
import { streamAgentJsonl } from "./agent-jsonl-stream.mts";

export type CodexHeader = Readonly<{
  storageId?: string; sessionId?: string; ordinal?: number;
  localKind?:"review"|"subagent";parentId?:string;
  base?: { id: string; ordinal: number; bytes: number };
}>;
export type CodexSegment = Readonly<{ file: string; header: CodexHeader; end?: number; nextOrdinal?: number }>;
const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const storageName = new RegExp(`(?:^|-)(${uuid})(?: \\(\\d+\\))?\\.jsonl(?:\\.zst)?$`, "i");
// New rollouts carry both the logical session and the physical page in their filename.
const pagedStorageName = new RegExp(`(?:^|-)(${uuid})_(${uuid})(?: \\(\\d+\\))?\\.jsonl(?:\\.zst)?$`, "i");
const validId = (value: unknown): value is string => typeof value === "string" && new RegExp(`^${uuid}$`, "i").test(value);

export async function inspectCodexHeader(file: string, signal?: AbortSignal, storageNameHint?: string): Promise<CodexHeader> {
  for await (const { value } of streamAgentJsonl(file, { ...(signal ? { signal } : {}) })) {
    if (value["type"] !== "session_meta" || !isJsonObject(value["payload"])) return {};
    const p = value["payload"], raw = p["history_base"], session = p["session_id"] ?? p["id"];
    const sessionId = validId(session) ? session : undefined;
    let base: CodexHeader["base"];
    if (raw !== undefined && raw !== null) {
      if (!isJsonObject(raw) || !validId(raw["thread_id"]) || !Number.isSafeInteger(raw["end_ordinal_exclusive"]) || Number(raw["end_ordinal_exclusive"]) < 0
        || !Number.isSafeInteger(raw["end_byte_offset"]) || Number(raw["end_byte_offset"]) < 0)
        throw new TypeError("Codex history_base 格式无效 / invalid history_base");
      base = { id: raw["thread_id"], ordinal: Number(raw["end_ordinal_exclusive"]), bytes: Number(raw["end_byte_offset"]) };
    }
    // Root session identity is a storage identity only without inheritance.
    // A renamed continuation cannot obtain physical identity from its logical session_id.
    const leaf = path.basename(storageNameHint ?? file), paged = pagedStorageName.exec(leaf);
    const physical = paged && paged[1]?.toLowerCase() === sessionId?.toLowerCase() ? paged[2] : undefined;
    const storageId = validId(p["storage_id"]) ? p["storage_id"] : physical ?? storageName.exec(leaf)?.[1] ?? (!base ? sessionId : undefined);
    const subagent=isJsonObject(p["source"])?p["source"]["subagent"]:undefined;
    const review=p["thread_source"]==="guardian_review"||isJsonObject(subagent)&&subagent["other"]==="guardian";
    const delegated=review||p["thread_source"]==="subagent"||!!subagent;
    return { ...(delegated?{localKind:review?"review" as const:"subagent" as const}:{}),
      ...(validId(p["parent_thread_id"])?{parentId:p["parent_thread_id"]}:{}), ...(storageId ? { storageId } : {}), ...(sessionId ? { sessionId } : {}),
      ...(Number.isSafeInteger(value["ordinal"]) ? { ordinal: Number(value["ordinal"]) } : {}), ...(base ? { base } : {}) };
  }
  return {};
}

/** A selected leaf may use only explicitly supplied siblings. No private manifests,
 * filesystem-wide search, filename sequence guesses or automatic tail merging. */
export async function planCodexChain(leaf: string, files: readonly string[], signal?: AbortSignal, storageNames?: readonly string[]): Promise<CodexSegment[]> {
  const headers = new Map<string, CodexHeader>();
  const original = new Map(files.map((file,index)=>[file,storageNames?.[index]]));
  for (const file of new Set([leaf, ...files])) headers.set(file, await inspectCodexHeader(file, signal, original.get(file)));
  return resolveCodexChain(leaf, headers);
}

export function codexStorageIndex(headers:ReadonlyMap<string,CodexHeader>){
  const positions=new Map<string,string|null>();
  for(const [file,h] of headers)if(h.storageId)positions.set(h.storageId,positions.has(h.storageId)?null:file);
  return positions;
}

export function resolveCodexChain(leaf: string, headers: ReadonlyMap<string, CodexHeader>, positions=codexStorageIndex(headers)): CodexSegment[] {
  if (!headers.has(leaf)) throw new TypeError("Codex source is not in the observed shard set");
  const chain: CodexSegment[] = [], visited = new Set<string>();
  let file = leaf, end: number | undefined, nextOrdinal: number | undefined;
  while (true) {
    if (visited.has(file)) throw new TypeError("Codex 分片继承成环 / cyclic history_base");
    visited.add(file);
    const header = headers.get(file)!;
    chain.unshift({ file, header, ...(end !== undefined ? { end } : {}), ...(nextOrdinal !== undefined ? { nextOrdinal } : {}) });
    if (!header.base) break;
    if (header.ordinal !== header.base.ordinal) throw new TypeError("Codex 续片首 ordinal 与继承边界不一致 / continuation ordinal mismatch");
    const parent = positions.get(header.base.id);
    if (!parent) throw new TypeError(`Codex ${parent===null ? "分片身份重复" : "缺少前序分片"}：${header.base.id}。请一并导入保留原始 rollout 名称的分片。 / Missing or ambiguous Codex storage shard: ${header.base.id}`);
    end = header.base.bytes; nextOrdinal = header.base.ordinal; file = parent;
  }
  return chain;
}

export async function* codexChainRecords(chain: readonly CodexSegment[], options: {
  signal?: AbortSignal; onDecoded?:(bytes:Buffer)=>void; onSegmentEnd?:()=>void; onProgress?: (bytes: number) => void;
} = {}): AsyncGenerator<JsonObject> {
  let physical = 0;
  for (const segment of chain) {
    let read = 0, lastOrdinal: number | undefined;
    for await (const { value } of streamAgentJsonl(segment.file, {
      ...(segment.end !== undefined ? { end: segment.end } : {}), ...(options.signal ? { signal: options.signal } : {}),
      ...(options.onDecoded?{onDecoded:options.onDecoded}:{}),
      onProgress: bytes => { read = bytes; options.onProgress?.(physical + read); }
    })) {
      const ordinal = value["ordinal"];
      if (ordinal !== undefined) {
        if (!Number.isSafeInteger(ordinal) || Number(ordinal) < 0 || (lastOrdinal !== undefined && Number(ordinal) !== lastOrdinal + 1))
          throw new TypeError("Codex 分片 ordinal 不连续 / discontinuous shard ordinal");
        lastOrdinal = Number(ordinal);
      }
      yield value;
    }
    if (segment.nextOrdinal !== undefined && (lastOrdinal === undefined || lastOrdinal + 1 !== segment.nextOrdinal))
      throw new TypeError("Codex 字节范围与 ordinal 边界不匹配 / inherited byte and ordinal ranges disagree");
    options.onSegmentEnd?.();
    physical += read;
  }
}
