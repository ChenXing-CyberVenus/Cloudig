import { mkdir, readdir } from "node:fs/promises";
import { posix } from "node:path";
import { permitsTrustedDefault } from "./record-preferences.mts";
import { withinTrustFolder, TrustBook, trustFolder, assertDirectoryLevel, setDirectoryTrust, type TrustFile } from "./file-trust.mts";
import { commitRecords, readStoredRecord, recordFileIdentity, resolveRecordPath, withRecordSnapshot, type RecordChange } from "../storage/record-store.mts";
import { safeWindowsLeaf } from "../storage/names.mts";
import { isInboxSource } from "../../core/records/layout.mts";
import { readRecordCatalog } from "./record-catalog.mts";
import { scanRecordSources } from "./record-parse-status.mts";
import { type JsonObject } from "../../core/contracts/types.mts";

async function paths(root:string) {
  const result=["Inbox","Conversations","Archives"];
  for(let i=0;i<result.length;i++){
    const path=result[i]!;
    for(const item of await readdir(await resolveRecordPath(root,path),{withFileTypes:true})){
      if(!item.isDirectory()||item.isSymbolicLink()||/\.json\.assets$/iu.test(item.name))continue;
      const sub=path+"/"+item.name;
      try{trustFolder(sub);await resolveRecordPath(root,sub)}catch{continue}
      result.push(sub);
    }
  }
  return result.sort((a,b)=>a.localeCompare(b));
}
export async function directoryOptions(root:string) {
  return withRecordSnapshot(root,async()=>{
    const book=await TrustBook.read(root);
    return {directories:(await paths(root)).map(path=>({path,allowTrusted:permitsTrustedDefault(path),...book.folderView(path),own:book.dirs.has(path),
      pending:book.dirs.get(path)==="trusted" && book.directory(path)!=="trusted"}))};
  });
}

// Keep explicit folder rules and their local confirmations in the same
// transaction as the directory rename/removal. File decisions remain intact.
export async function renameTrust(root:string,from:string,to:string|undefined,at:string,changes:RecordChange[]) {
  const library=await readStoredRecord(root,"library","CloudigLibrary.json"), book=await TrustBook.read(root,library.value);
  for(const [p,row] of [...book.rows])if(withinTrustFolder(p,from)){
    if(!to){book.retire(p);continue}
    book.rows.delete(p);book.rows.set(to+p.slice(from.length),row);book.changed=true;
  }
  for(const [p,value] of [...book.dirs]) if(p.toLowerCase()===from.toLowerCase()||withinTrustFolder(p,from)){
    const effective=book.directory(p);
    book.setDirectory(p,null);
    if(to)book.setDirectory(to+p.slice(from.length),value==="trusted"?effective:value);
  }
  if(!book.changed)return;
  const edit=changes.find(c=>c.action==="write"&&c.kind==="library");
  const state=book.applySettings(edit?.action==="write"?edit.value:library.value,at);
  if(edit?.action==="write")Object.assign(edit.value,state);
  else changes.push({action:"write",kind:"library",path:"CloudigLibrary.json",value:state,expected:library.sha256});
  changes.push(book.change());
}
/** Create without replacing a namesake. The same writer that applies an
 * explicit default must first succeed at creating this exact new directory. */
export async function createManagedDirectory(root:string,parent:string,name:string,level:unknown,at:string,signal?:AbortSignal){
  if(parent!=="Conversations" && parent!=="Inbox" && !isInboxSource(parent))throw new TypeError("Invalid parent directory");
  safeWindowsLeaf(name,"directory name");
  const target=trustFolder(parent+"/"+name);
  const value=level===undefined?null:level;
  assertDirectoryLevel(target,value);
  const create=async()=>{
    signal?.throwIfAborted();
    await mkdir(await resolveRecordPath(root,target),{recursive:false});
  };
  const plan=await withRecordSnapshot(root,async()=>{
    const library=await readStoredRecord(root,"library","CloudigLibrary.json");
    const book=await TrustBook.read(root,library.value);
    if(value===null&&!book.dirs.has(target)){
      await create();return;
    }
    book.setDirectory(target,value);
    return [book.change(),{action:"write" as const,kind:"library" as const,path:"CloudigLibrary.json",expected:library.sha256,value:book.applySettings(library.value,at)}];
  });
  if(plan)await commitRecords(root,plan,{...(signal?{signal}:{}),preflight:create});
}

export async function updateDirectory(root:string,p:JsonObject,at:string,signal:AbortSignal){
  const dir=trustFolder(String(p["path"]));
  if(p["action"]==="level"){
    if(typeof p["apply"]!=="boolean")throw new TypeError("Invalid scope");
    assertDirectoryLevel(dir,p["level"]);
    const files:TrustFile[]=dir==="Inbox"||dir.startsWith("Inbox/")
      ? (await scanRecordSources(root)).flatMap(s=>s.agentParts??[s])
      : [...await withRecordSnapshot(root,async()=>(await readRecordCatalog(root)).conversations)];
    signal.throwIfAborted();
    return setDirectoryTrust(root,dir,p["level"],at,p["apply"],files);
  }
  if(dir!=="Inbox"&&!isInboxSource(dir))throw Error("Not an Inbox directory");
  const action=p["action"];
  if(action!=="create" && action!=="rename" && action!=="delete")throw Error("Invalid folder operation");
  if(dir==="Inbox"&&action!=="create")throw Error("Cannot remove Inbox");
  const name=String(p["name"]??"");
  if(action==="create"){
    await createManagedDirectory(root,dir,name,p["level"],at,signal);
    return {status:"updated"};
  }
  if(action!=="delete"){
    safeWindowsLeaf(name,"directory");
    if(/\.json\.assets$/iu.test(name))throw Error("Reserved companion folder");
  }
  const entry=await withRecordSnapshot(root,async()=>{
    const identity=await recordFileIdentity(root,dir,"directory");
    if(action==="delete" && (await readdir(await resolveRecordPath(root,dir))).length)throw Error("只能删除空目录 / Directory must be empty");
    const to=action==="delete"?undefined:posix.dirname(dir)+"/"+name;
    const changes:RecordChange[]=[];
    await renameTrust(root,dir,to,at,changes);
    return {identity,to,changes};
  });
  await commitRecords(root,entry.changes,{signal,relocations:[{from:dir,identity:entry.identity,...(entry.to?{kind:"directory" as const,to:entry.to}:{kind:"empty_directory" as const})}]});
  return {status:"updated"};
}
