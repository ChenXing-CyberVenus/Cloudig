import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import { posix } from "node:path";
import { isJsonObject, type JsonObject } from "../../core/contracts/types.mts";
import { isInboxImportLocation, isInboxSource } from "../../core/records/layout.mts";
import { parseRecordJson } from "../../core/records/json.mts";
import { inboxFileSuffix, safeWindowsLeaf } from "../storage/names.mts";
import { commitRecords, recordFileIdentity, resolveRecordPath, withRecordSnapshot,
  type RecordChange, type RecordRelocation, type RecordStoreFault } from "../storage/record-store.mts";
import { officialAssetDirectory } from "../parser/official-json-assets.mts";
import { recordImportOriginPath } from "./record-source-import.mts";
import { renameArrival } from "./inbox-arrivals.mts";
import { TrustBook } from "./file-trust.mts";
import type { RecordSource } from "./record-parse-status.mts";
import { recordSourcePartsFingerprint } from "./record-parser-commit.mts";

const missing = (e: unknown) => e instanceof Error && "code" in e && e.code === "ENOENT";
const conflict = () => new Error("该名称已被文件、附件或解析记录占用，请换一个名称。 / This name is already in use. Choose another name.");
const hash = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const binary = (path:string, value:JsonObject, expected:string|null):RecordChange => ({
  action:"binary",path,expected,data:Buffer.from(JSON.stringify(value,null,2)+"\n")
});

async function optionalJson(root:string, relative:string) {
  let data: Buffer;
  try { data = await readFile(await resolveRecordPath(root, relative)); }
  catch(e) { if (missing(e)) return; throw e; }
  const value = parseRecordJson(data.toString("utf8"));
  if (!isJsonObject(value)) throw new TypeError("Invalid source metadata: " + relative);
  return { value, digest:hash(data) };
}

async function names(root:string, dir:string, pattern:RegExp) {
  try {
    return (await readdir(await resolveRecordPath(root,dir), {withFileTypes:true}))
      .filter(e => e.isFile() && pattern.test(e.name)).map(e => dir+"/"+e.name);
  } catch(e) { if (missing(e)) return []; throw e; }
}

// One container may own many independently parsed records. Match the exact old
// receipt key, not a title, URL, matching file bytes, or a container's current page.
async function moveReceipts(root:string, source:RecordSource, to:string, changes:RecordChange[], signal?:AbortSignal) {
  const from = source.path;
  for (const [dir,schema] of [["appdata/parse-history","cloudig/parse-history/1.0.0"],
    ["appdata/parse-failures","cloudig/parse-failure/1.0.0"]] as const) {
    const paths = await names(root,dir,/^[a-f0-9]{64}\.json$/u);
    const occupied = new Set(paths);
    const receiptPath = (key: JsonObject) => dir+"/"+hash(JSON.stringify(key))+".json";
    for(let start=0;start<paths.length;start+=12) {
      signal?.throwIfAborted();
      const chunk = paths.slice(start,start+12);
      const receipts = await Promise.all(chunk.map(p => optionalJson(root,p).catch(error => {
        if(error instanceof TypeError || error instanceof SyntaxError) return undefined;
        throw error;
      })));
      for(const [i, prior] of receipts.entries()){
        if(!prior || prior.value["schema"]!==schema) continue;
        const key=prior.value["source"], file=chunk[i]!;
        if(!isJsonObject(key) || (key["path"]!==from && key["path"]!==to) || receiptPath(key)!==file) continue;
        // A previously removed source can still own records at an apparently free name.
        if(key["path"]===to) throw conflict();
        const next = { ...key, path:to }, target=receiptPath(next);
        if(occupied.has(target)) throw conflict();
        const value:JsonObject = {...prior.value,source:next};
        if (dir==="appdata/parse-history") value["renamed_from"] ??= from;
        else if (source.agentParts && value["source_sha256"]===source.sha256)
          value["source_sha256"]=recordSourcePartsFingerprint(source.agentParts.map(p=>p.path===from?{...p,path:to}:p)).sha256;
        changes.push(binary(target,value,null),{action:"delete",path:file,expected:prior.digest});
      }
    }
  }
}

export async function renameInboxFile(root:string, source:RecordSource, stem:string, options:{
  signal?:AbortSignal; fault?:(point:RecordStoreFault)=>void|Promise<void>;
}={}) {
  const from=source.path, suffix=inboxFileSuffix(from);
  if(source.missing || !isInboxSource(from) || !isInboxImportLocation(from) || !suffix) throw new Error("来源文件不可用，请刷新。 / Refresh the source list.");
  if(!stem.trim() || stem!==stem.trim() || /[. ]$/u.test(stem)) throw new Error("请输入有效的文件名。 / Enter a valid filename.");
  let leaf:string;
  try { leaf=safeWindowsLeaf(stem+suffix,"source filename"); }
  catch { throw new Error("文件名太长或包含 Windows 不允许的字符或保留名。 / Invalid or reserved Windows filename, or name too long."); }
  const parent=posix.dirname(from), to=parent+"/"+leaf;
  if(from===to) return {status:"unchanged",path:from};
  const part=source.agentParts?.find(p=>p.path===from) ?? source;
  const sha=part.sha256, index=source.agentParts?.findIndex(p=>p.path===from)??0;
  const plan=await withRecordSnapshot(root,async()=>{
    const before=await lstat(await resolveRecordPath(root,from),{bigint:true});
    if(!before.isFile() || source.stamp.split("\n")[index]!==[before.dev,before.ino,before.size,before.mtimeNs,before.ctimeNs].join(":"))
      throw new Error("文件已变化，请刷新后重试。 / Source changed. Refresh and retry.");
    const siblings=await readdir(await resolveRecordPath(root,parent));
    if(siblings.some(n=>n.toLowerCase()===leaf.toLowerCase() || n.toLowerCase()===(leaf+".assets").toLowerCase()))throw conflict();
    const moves:RecordRelocation[]=[{from,to,kind:"file",sha256:sha,identity:await recordFileIdentity(root,from,"file")}];
    if(suffix.toLowerCase()===".json"){
      const assets=officialAssetDirectory(from);
      if(siblings.some(n=>n.toLowerCase()===posix.basename(assets).toLowerCase()))
        moves.push({from:assets,to:officialAssetDirectory(to),kind:"directory",identity:await recordFileIdentity(root,assets,"directory")});
    }
    const changes:RecordChange[]=[await renameArrival(root,from,to,sha)];
    const book=await TrustBook.read(root), level=await book.observe(part);
    book.retire(to); book.retire(from,sha); book.set({path:to,sha256:sha},level);
    changes.push(book.change());
    const oldPath=recordImportOriginPath(from), newPath=recordImportOriginPath(to);
    const origin=await optionalJson(root,oldPath), other=await optionalJson(root,newPath);
    const original = origin?.value["path"]===from && origin.value["sha256"]===sha ? origin : undefined;
    // Some raw Codex pages encode their physical storage ID only in the original leaf.
    // Keep this evidence tied to the observed bytes, never to the user's new label.
    const codex = source.platform==="codex" && source.format==="jsonl";
    if(original || codex) {
      const value:JsonObject={schema:"cloudig/source-import/1.0.0", ...original?.value, path:to, sha256:sha};
      if (codex) value["storage_name"] ??= posix.basename(from);
      changes.push(binary(newPath,value,other?.digest??null));
      if(original)changes.push({action:"delete",path:oldPath,expected:original.digest});
    } else if(other) changes.push({action:"delete",path:newPath,expected:other.digest});
    for(const file of await names(root,"appdata/indexes",/^local-import-[a-z0-9-]+\.json$/u)){
      const entries=await optionalJson(root,file);
      if(!entries)continue;
      let changed=false;
      for(const record of Object.values(entries.value)){
        if(!isJsonObject(record)||!Array.isArray(record["files"]))continue;
        for(const f of record["files"])if(isJsonObject(f)&&f["name"]===from.slice(6)&&f["sha"]===sha){
          f["name"]=to.slice(6);f["renamed"]=true;changed=true;
        }
      }
      if(changed)changes.push(binary(file,entries.value,entries.digest));
    }
    await moveReceipts(root,source,to,changes,options.signal);
    return {changes,moves};
  });
  const result=await commitRecords(root,plan.changes,{...options,relocations:plan.moves});
  return {status:"renamed",path:to,maintenanceWarnings:[...(result?.maintenanceWarnings??[])]};
}
