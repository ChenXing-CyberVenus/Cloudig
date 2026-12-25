import { createHash, createHmac, randomBytes } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { posix } from "node:path";
import { isJsonObject, type JsonObject } from "../../core/contracts/types.mts";
import { isInboxSource, isConversationLocation, confinedRelativePath } from "../../core/records/layout.mts";
import { RecordSourceReads, commitRecords, readStoredRecord, resolveRecordPath, withRecordSnapshot, type RecordChange } from "../storage/record-store.mts";
import { writeRecordInternalJson } from "../storage/record-projection.mts";

import { directoryDefaults, permitsTrustedDefault, upgradeLibraryMetadata } from "./record-preferences.mts";

export type Level = "standard" | "trusted" | "untrusted";
export type TrustFile = {path:string;sha256:string};
export type TrustRow = {sha:string;level:Level;grant?:string};
const file = "appdata/trust.json";
const levels: Level[] = ["untrusted","standard","trusted"];
export const isLevel = (x: unknown): x is Level => levels.includes(x as Level);
const lower = (a:Level,b:Level):Level => levels.indexOf(a)<levels.indexOf(b)?a:b;
const missing = (e:unknown) => e instanceof Error && "code" in e && e.code==="ENOENT";
const key = process.env["CLOUDIG_LOCAL_TRUST_KEY"];
delete process.env["CLOUDIG_LOCAL_TRUST_KEY"];
// A bare test/CLI engine has no device authority beyond this process.
const local = key && /^[a-f0-9]{64}$/iu.test(key) ? Buffer.from(key,"hex") : randomBytes(32);
const seal = (domain:string, value:string) => createHmac("sha256",local).update(domain+"\0"+value).digest("hex");
const digest = (data:Buffer) => createHash("sha256").update(data).digest("hex");
export function trustFolder(path:string) {
  confinedRelativePath(path);
  if (!/^(Inbox|Conversations|Archives)(\/|$)/u.test(path) || /\.json\.assets(?:\/|$)/iu.test(path)) throw new TypeError("Invalid managed directory");
  return path;
}
export function assertDirectoryLevel(dir:string,level:unknown):asserts level is Level|null {
  trustFolder(dir);
  if(level!==null&&!isLevel(level))throw new TypeError("Invalid directory trust");
  if(level==="trusted"&&!permitsTrustedDefault(dir))
    throw new TypeError("最外层目录不能设为信任，请选择子目录或单个文件。 / Trust a subfolder or an individual file instead of a root folder.");
}
function checkFile(f:TrustFile) {
  confinedRelativePath(f.path);
  if (!(isInboxSource(f.path)||isConversationLocation(f.path)) || !/^[a-f0-9]{64}$/u.test(f.sha256)) throw new TypeError("Invalid trust target");
}
function cleanLevel(row:TrustRow): Level {
  if(row.level!=="trusted") return row.level;
  return row.grant===seal("file",row.sha)?"trusted":"standard";
}
function record(sha:string,level:Level):TrustRow {
  return {sha,level,...(level==="trusted"?{grant:seal("file",sha)}:{})};
}
// Keep the registered spelling on disk and when checking a local approval.
// Windows path comparisons must not depend on how Explorer cased the path.
const pathKey=(p:string)=>p.toLowerCase();
export const withinTrustFolder=(p:string,dir:string)=>pathKey(p).startsWith(pathKey(dir)+"/");
class WindowsPaths<T> extends Map<string,T>{
  #keys=new Map<string,string>();
  stored(p:string){return this.#keys.get(pathKey(p))??p}
  override has(p:string){return this.#keys.has(pathKey(p))}
  override get(p:string){return super.get(this.stored(p))}
  override set(p:string,v:T){
    const stored=this.stored(p);
    this.#keys.set(pathKey(p),stored);
    return super.set(stored,v);
  }
  override delete(p:string){
    const stored=this.stored(p);
    this.#keys.delete(pathKey(p));return super.delete(stored);
  }
  override clear(){this.#keys.clear();super.clear()}
}
export class TrustBook {
  readonly rows = new WindowsPaths<TrustRow>();
  // Keep only negative decisions for a restored original. A new file reusing
  // the deleted name is independent. Never carry a grant across deletion.
  readonly #restricted=new Set<string>();
  readonly #departed=new Map<string,Level>();
  readonly pathsByDigest=new Map<string,Set<string>>();
  readonly dirs = new WindowsPaths<Level>();
  readonly approvals = new Map<string,string>();
  readonly root:string;
  expected:string|null=null;
  changed=false;
  constructor(root:string){this.root=root}
  static async read(root:string,library?:JsonObject){
    const book=new TrustBook(root);
    const settings=(library??(await readStoredRecord(root,"library","CloudigLibrary.json")).value)["settings"];
    if(isJsonObject(settings))
      for(const [path,level] of Object.entries(directoryDefaults(settings)))if(isLevel(level))book.dirs.set(trustFolder(path),lower(level,book.dirs.get(path)??level));
    let bytes:Buffer;
    try {bytes=await readFile(await resolveRecordPath(root,file));}
    catch(e){if(missing(e))return book;throw e}
    book.expected=digest(bytes);
    const data=JSON.parse(bytes.toString("utf8"));
    if (data?.version!==1||!isJsonObject(data.files)||!isJsonObject(data.folders))throw Error("信任记录无法读取 / Invalid trust registry");
    if(Array.isArray(data.restricted))for(const key of data.restricted)
      if(typeof key==="string"&&/^(?:inbox|archive):[a-f0-9]{64}$/u.test(key))book.#restricted.add(key);
    for(const [p,row] of Object.entries(data.files)){
      if(!isJsonObject(row)||typeof row["sha"]!=="string"||!isLevel(row["level"]))throw Error("Invalid trust entry");
      checkFile({path:p,sha256:row["sha"]});
      const prior=book.rows.get(p);
      // Conflicting old aliases cannot promote a file.
      if(prior){
        const level=lower(cleanLevel(prior),cleanLevel(row as TrustRow));
        book.rows.set(p,record(row["sha"],prior.sha===row["sha"]?level:lower("standard",level)));
      }else book.rows.set(p,row as TrustRow);
      book.track(book.rows.stored(p),row["sha"]);
    }
    for(const [p,proof] of Object.entries(data.folders))if(permitsTrustedDefault(p)&&typeof proof==="string")book.approvals.set(p,proof);
    return book;
  }
  directory(path:string):Level{
    for(let p=path;p!=="."&&p!=="";p=posix.dirname(p)){
      const level=this.dirs.get(p);if(!level)continue;
      const stored=this.dirs.stored(p);
      return level==="trusted" && this.approvals.get(stored)!==seal("directory",stored)?"standard":level;
    }
    return "standard";
  }
  // Defaults decide the first grade. Isolation is a separate, live constraint:
  // a closer trusted default cannot cancel an untrusted ancestor.
  isolation(path:string):string|undefined{
    for(let p=path;p!=="."&&p!=="";p=posix.dirname(p))if(this.dirs.get(p)==="untrusted")return p;
    return undefined;
  }
  folderView(path:string){
    const level=this.directory(path), restricted=this.isolation(path);
    return {level,trust:restricted?"untrusted" as const:level,...(restricted?{isolated_by:restricted}:{})};
  }
  view(file:TrustFile,level:Level,parts?:readonly TrustFile[]){
    const paths=parts?.length?parts:[file];
    for(const part of paths){
      const folder=this.isolation(posix.dirname(part.path));
      if(folder)return {trust:"untrusted" as const,file_trust:level,isolated_by:folder};
    }
    return {trust:level};
  }
  async sourceView(file:TrustFile,parts?:readonly TrustFile[]){
    return this.view(file,await this.source(file,parts),parts);
  }
  setDirectory(p:string,level:Level|null){
    assertDirectoryLevel(p,level);
    p=this.dirs.stored(p);
    if(level===null)this.dirs.delete(p);else this.dirs.set(p,level);
    if(level==="trusted")this.approvals.set(p,seal("directory",p));else this.approvals.delete(p);
    this.changed=true;
  }
  retire(path:string,expected?:string){
    const row=this.rows.get(path);
    if(!row||expected!==undefined&&row.sha!==expected)return;
    if(row.level==="untrusted")this.#restricted.add((isInboxSource(path)?"inbox:":"archive:")+row.sha);
    this.pathsByDigest.get(row.sha)?.delete(this.rows.stored(path));
    this.rows.delete(path);this.changed=true;
  }
  // Run after matching moves, with the complete file list, never a filtered page.
  async removeAbsent(inbox:boolean,files:readonly TrustFile[]){
    const live=new Set(files.map(f=>pathKey(f.path)));
    for(const p of this.rows.keys()){
      if(isInboxSource(p)!==inbox||live.has(pathKey(p)))continue;
      try{await lstat(await resolveRecordPath(this.root,p))}
      catch(e){if(missing(e))this.retire(p);else throw e}
    }
  }
  private track(path:string,sha:string){
    let entries=this.pathsByDigest.get(sha);
    if(!entries)this.pathsByDigest.set(sha,entries=new Set());
    entries.add(path);
  }
  set(f:TrustFile,level:Level){
    checkFile(f);if(!isLevel(level))throw Error("Invalid trust level");
    this.pathsByDigest.get(this.rows.get(f.path)?.sha??f.sha256)?.delete(this.rows.stored(f.path));
    this.rows.set(f.path,record(f.sha256,level));this.changed=true;
  }
  // Only a departed path may transfer its decision. Identical copies which
  // coexist at different paths are independent. A replaced file never inherits
  // a higher grant from its old name, UUID, or an earlier parse.
  async observe(f:TrustFile):Promise<Level>{
    checkFile(f);
    const old=this.rows.get(f.path);
    // A path seen in this snapshot cannot also be the old location of another copy.
    const candidates=this.pathsByDigest.get(f.sha256);
    if(old?.sha===f.sha256){candidates?.delete(this.rows.stored(f.path));return cleanLevel(old)}
    // When multiple new copies share a departed source, its restriction must
    // survive the first match. Never multiply a positive grant across copies.
    const family=(isInboxSource(f.path)?"inbox:":"archive:")+f.sha256;
    let prior:Level|undefined;
    for(const p of candidates??[]){
      const row=this.rows.get(p);
      if(row?.sha!==f.sha256||isInboxSource(p)!==isInboxSource(f.path))continue;
      try {await lstat(await resolveRecordPath(this.root,p));continue;}catch(e){if(!missing(e))throw e;}
      prior=prior===undefined?cleanLevel(row):lower(prior,cleanLevel(row));
      candidates?.delete(p);
      this.rows.delete(p);
    }
    const ceiling=this.#departed.get(family);
    let level=prior??this.directory(posix.dirname(f.path));
    if(!prior && this.#restricted.has(family))level="untrusted";
    if(ceiling)level=lower(level,ceiling);
    if(prior)this.#departed.set(family,lower(ceiling??"standard",prior));
    if(old)level=lower(lower(level,cleanLevel(old)),"standard");
    this.set(f,level);return level;
  }
  async source(f:TrustFile,parts?:readonly TrustFile[]){
    if(!parts?.length)return this.observe(f);
    let level:Level="trusted";for(const part of parts)level=lower(level,await this.observe(part));
    return level;
  }
  async parsed(source:TrustFile,parts:readonly TrustFile[]|undefined,target:TrustFile,
    previous?:TrustFile, match?:"same-source"|"complete-extension"){
    // A new conversation cannot leave an isolated Inbox with automatic execution.
    // The destination's own restriction is checked on read, never stored here.
    const level=(await this.sourceView(source,parts)).trust;
    let result=level;
    if(previous){
      const prior=await this.observe(previous);
      if(match==="complete-extension"){
        // The parser verified continuity. Only carry a matching effective grade
        // to the new digest, never an isolated file's underlying grant.
        if(level==="untrusted" || this.view(previous,prior).trust!==level)
          throw new Error("Trust changed during incremental update");
        result=level;
      }else{
        result=level==="untrusted"?"untrusted":match==="same-source"?prior:lower("standard",lower(prior,level));
      }
      if(previous.path!==target.path)this.rows.delete(previous.path);
    }
    this.set(target,result);
  }
  bytes(){return Buffer.from(JSON.stringify({version:1,files:Object.fromEntries(this.rows),folders:Object.fromEntries(this.approvals),...(this.#restricted.size?{restricted:[...this.#restricted]}:{})})+"\n")}
  change():RecordChange {return {action:"binary",path:file,expected:this.expected,data:this.bytes()}}
  // First sight only, under the existing single-writer snapshot. Explicit
  // decisions and parser output participate in the normal transaction.
  async flush(){if(this.changed){const bytes=this.bytes();await writeRecordInternalJson(this.root,file,bytes.toString("utf8"));this.expected=digest(bytes);this.changed=false}}
  applySettings(library:JsonObject,at:string){
    const value=upgradeLibraryMetadata(library);value["edited_at"]=at;
    (value["settings"] as JsonObject)["directory_trust"]=Object.fromEntries(this.dirs);
    return value;
  }
}

export async function setTrust(root:string,targets:readonly TrustFile[],level:unknown){
  if(!isLevel(level)||!targets.length||targets.length>2000)throw new TypeError("Invalid trust selection");
  const change=await withRecordSnapshot(root,async()=>{
    const book=await TrustBook.read(root);
    for(const f of targets){checkFile(f);book.set(f,level)}
    return book.change();
  });
  await commitRecords(root,[change],{sourceReads:new RecordSourceReads("trust"),reads:targets.map(f=>({path:f.path,expected:f.sha256}))});
  return {level};
}
export async function setDirectoryTrust(root:string,path:string,level:unknown,at:string,apply:boolean,files:TrustFile[]){
  assertDirectoryLevel(path,level);
  const prepared=await withRecordSnapshot(root,async()=>{
    if(!(await lstat(await resolveRecordPath(root,trustFolder(path)))).isDirectory())throw Error("Directory no longer exists");
    const library=await readStoredRecord(root,"library","CloudigLibrary.json");
    const book=await TrustBook.read(root,library.value);
    const existing=files.filter(f=>withinTrustFolder(f.path,path));
    for(const f of existing)await book.observe(f);
    book.setDirectory(path,level);
    if(apply)for(const f of existing){
      const next=book.directory(path);
      // Applying an explicit untrusted level can lower file trust. Otherwise
      // leave decisions inside an isolation boundary alone.
      if(next!=="untrusted" && book.isolation(posix.dirname(f.path)))continue;
      book.set(f,next);
    }
    return {existing,changes:[book.change(),{action:"write" as const,kind:"library" as const,path:"CloudigLibrary.json",value:book.applySettings(library.value,at),expected:library.sha256}]};
  });
  await commitRecords(root,prepared.changes,{sourceReads:new RecordSourceReads("trust"),reads:apply?prepared.existing.map(f=>({path:f.path,expected:f.sha256})):[]});
  return {status:"updated"};
}

export async function trustForReading(root:string,target:TrustFile){
  return withRecordSnapshot(root,async()=>{
    const book=await TrustBook.read(root);
    const {trust:level,...restriction}=book.view(target,await book.observe(target));await book.flush();
    return {level,key:target.sha256,...restriction};
  });
}
