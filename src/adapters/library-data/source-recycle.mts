import { isInboxSource } from "../../core/records/layout.mts";
import { collectOfficialCompanions, officialAssetDirectory, officialAssetLeaf } from "../parser/official-json-assets.mts";
import { fingerprintFile } from "../storage/stream.mts";
import { lstat } from "node:fs/promises";
import type { RecordSource } from "./record-parse-status.mts";
import { resolveRecordPath } from "../storage/record-store.mts";

export type SourceRecycleFile = {path:string; stamp:string; bytes:number; sha256:string; remaining?:number|null};

/** The list may show a logical Codex session backed by several physical Inbox files. */
export function sourceRecycleFiles(selected: readonly RecordSource[], visible: readonly RecordSource[]) {
  const picked = new Set(selected.map(s => s.path));
  const shared = new Set(visible.filter(s => !s.missing && !picked.has(s.path)).flatMap(s => s.agentShards ?? [s.path]));
  const files = new Map<string, SourceRecycleFile>(), retained = new Set<string>();
  const parents = new Map<string,string>(), depth = new Map<string,number>();
  for (const source of selected) {
    if (source.missing) continue;
    const parts = source.agentParts ?? [source], stamps = source.stamp.split("\n");
    for (let i = parts.length - 1; i >= 0; i--) {
      const part = parts[i]!;
      if (shared.has(part.path)) { retained.add(part.path); continue; }
      if (!isInboxSource(part.path) || !stamps[i]) throw new TypeError("Invalid source file selection");
      depth.set(part.path,i);
      if (i > 0) parents.set(part.path,parts[i-1]!.path);
      files.set(part.path,{path:part.path, bytes:part.bytes, sha256:part.sha256, stamp:stamps[i]!});
    }
  }
  return {files:[...files.values()].sort((a,b)=>depth.get(b.path)! - depth.get(a.path)!), retained:retained.size, parents};
}

export async function checkSourceRecycleStamp(root: string, file: SourceRecycleFile) {
  const s = await lstat(await resolveRecordPath(root,file.path), {bigint:true});
  if (!s.isFile() || [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(":") !== file.stamp)
    throw new TypeError("来源文件已变化，请刷新后重新选择。 / Source changed. Refresh and select it again.");
}

/** Never infer ownership of an adjacent folder. Resolve only keys actually
 * referenced by the selected legacy JSON and verify their exact files. */
export async function companionRecycleFiles(root:string,source:RecordSource,signal:AbortSignal){
  const files:SourceRecycleFile[]=[];
  if (source.format !== "json-container" || !["grok","mistral"].includes(String(source.platform))) return files;
  const dir=officialAssetDirectory(source.path);
  try {
    if(!(await lstat(await resolveRecordPath(root,dir))).isDirectory())return files;
  } catch (e) {if(e instanceof Error && "code" in e && e.code==="ENOENT")return files;throw e}
  const {keys,platform}=await collectOfficialCompanions(await resolveRecordPath(root,source.path),signal);
  if(platform!==source.platform)throw new TypeError("Source platform changed");
  for(const key of new Set(keys)){
    const path=dir+"/"+officialAssetLeaf(platform,key),full=await resolveRecordPath(root,path);
    try {
      const s=await lstat(full,{bigint:true});
      if(!s.isFile())continue;
      const fp=await fingerprintFile(full,signal);
      files.push({path,stamp:[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(":"),...fp});
    }catch(e){if(e instanceof Error && "code" in e && e.code==="ENOENT")continue;throw e}
  }
  return files;
}
