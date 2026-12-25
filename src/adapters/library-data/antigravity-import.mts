import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, lstat,open } from "node:fs/promises";
import { DatabaseSync, backup } from "node:sqlite";
import { decodedZstdFrames } from "../parser/zstd-frames.mts";
import { Readable } from "node:stream";
import { Zip, type ZipInputFile } from "fflate";
import {crc32,createDeflateRaw,deflateRawSync} from "node:zlib";
import {mapAgentFiles,type AgentProgress} from "./agent-progress.mts";
import { resolveRecordPath } from "../storage/record-store.mts";
import { writeOwnedStagingFile } from "../storage/stream.mts";
import { importLocalPayload } from "./record-source-import.mts";
import { OFFICIAL_ZIP_LIMITS } from "../parser/official-zip.mts";

const providers = ["antigravity", "antigravity-cli", "antigravity-ide"] as const;
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu;
const missing = (error: unknown) => error instanceof Error && "code" in error && error.code === "ENOENT";
type Entry = { key: string; title: string; parent: string; modified: string; complete: boolean };
export type Member = { name: string; file: string; comment?: string; decompress?: boolean };

async function readDescriptor(file:string) {
  try { return JSON.parse(await readFile(file,"utf8")); }
  catch (error) { if (error instanceof SyntaxError || missing(error)) return null; throw error; }
}

async function directory(folder: string) {
  try {
    return await readdir(folder, { withFileTypes: true });
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}
async function regular(file: string) {
  try {
    const info = await stat(file);
    return info.isFile() ? info : undefined;
  } catch (error) {
    if (missing(error)) return;
    throw error;
  }
}
async function transcript(base: string, id: string) {
  for (const name of ["transcript_full.jsonl", "transcript.jsonl"]) {
    const member = "brain/" + id + "/.system_generated/logs/" + name;
    const file = await resolveRecordPath(base, member),
      info = await regular(file);
    if (info) return { file, name: member, info, complete: name === "transcript_full.jsonl" };
  }
}
function summaryRows(file: string) {
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
  try {
    db.exec("PRAGMA busy_timeout=800; PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
    return db
      .prepare(
        "SELECT conversation_id,title,parent_conversation_id,last_modified_time FROM conversation_summaries",
      )
      .all();
  } finally {
    db.close();
  }
}

export async function antigravitySessions(home = os.homedir(), custom?: string,signal?:AbortSignal): Promise<Entry[]> {
  const result: Entry[] = [];
  for (const provider of (custom ? ["local"] : providers)) {
    const base = custom ?? await resolveRecordPath(home, ".gemini/" + provider);
    if (!(await directory(base)).some((d) => d.name === "brain" && d.isDirectory())) continue;
    const summaries = new Map<string, { title: string; parent: string; modified: string }>();
    const db = await resolveRecordPath(base, "conversation_summaries.db");
    if (await regular(db)) {
      try {
        for (const row of summaryRows(db))
          summaries.set(String(row["conversation_id"]), {
            title: String(row["title"] ?? ""),
            parent: String(row["parent_conversation_id"] ?? ""),
            modified: String(row["last_modified_time"] ?? ""),
          });
      } catch (error) {
        if (!(error instanceof Error && /no such (?:column|table)|database is (?:busy|locked)|SQLITE_BUSY/iu.test(error.message))) throw error;
      }
    }
    for (const item of await directory(await resolveRecordPath(base, "brain"))) {
      signal?.throwIfAborted();
      if (!item.isDirectory() || !uuid.test(item.name)) continue;
      const log = await transcript(base, item.name);
      if (!log) continue;
      const row = summaries.get(item.name);
      result.push({
        key: provider + "/" + item.name,
        title: row?.title || item.name,
        parent: row?.parent || "",
        modified: row?.modified || log.info.mtime.toISOString(),
        complete: log.complete,
      });
    }
  }
  return result.sort((a, b) => b.modified.localeCompare(a.modified) || a.key.localeCompare(b.key));
}

// A batch bounds open handles and memory. Small tool outputs are read in parallel;
// the ZIP directory, CRC and order are still deterministic. Large files stream.
async function inspectMember(member:Member,signal?:AbortSignal){
  const before=await lstat(member.file,{bigint:true});
  if(!before.isFile()||before.isSymbolicLink())throw new TypeError("Invalid session member");
  let data:Buffer|undefined;
  if(!member.decompress&&before.size<=262144n){
    signal?.throwIfAborted();
    const h=await open(member.file,"r");
    try{
      data=Buffer.alloc(Number(before.size));
      let off=0;
      while(off<data.length){
        const {bytesRead}=await h.read(data,off,data.length-off,off);
        if(!bytesRead)throw Error("对话文件未读完 / Incomplete session member");
        off+=bytesRead;
      }
    }finally{await h.close()}
  }
  return {member,before,data};
}

export async function* zipBytes(members: Member[], signal?: AbortSignal,progress?:AgentProgress) {
  let chunks: Uint8Array[] = [];
  const zip = new Zip((error, data) => {
    if (error) throw error;
    chunks.push(data);
  });
  let done=0;
  progress?.("compress",done,members.length);
  try {
    for(let offset=0;offset<members.length;offset+=12){
      const group=await mapAgentFiles(members.slice(offset,offset+12),signal,m=>inspectMember(m,signal));
      for (const {member,before,data} of group) {
        signal?.throwIfAborted();
        const entry:ZipInputFile={filename:member.name,compression:8,crc:0,size:0,mtime:new Date(2000,0,1)};
        if(member.comment)entry.comment=member.comment;
        zip.add(entry);
        if(data){
          entry.size=data.length;entry.crc=crc32(data);
          entry.ondata!(null,deflateRawSync(data,{level:1}),true);
        }else{
          async function* content(){
            const input=member.decompress?decodedZstdFrames(member.file,signal):createReadStream(member.file,{signal,highWaterMark:512*1024});
            for await(const bytes of input){
              signal?.throwIfAborted();
              entry.crc=crc32(bytes,entry.crc);
              entry.size+=bytes.length;
              if(entry.size>=OFFICIAL_ZIP_LIMITS.memberBytes)throw Error("Session file exceeds ZIP limit");
              yield bytes;
            }
          }
          const packed=Readable.from(content(),{objectMode:false}).compose(createDeflateRaw({level:1,chunkSize:128*1024}));
          try{
            for await(const part of packed){
              entry.ondata!(null,part,false);
              yield* chunks;chunks=[];
            }
            entry.ondata!(null,new Uint8Array(),true);
          }finally{packed.destroy()}
        }
        yield* chunks; chunks=[];
        progress?.("compress",++done,members.length);
      }
      await mapAgentFiles(group,signal,async({member,before})=>{
        const after=await lstat(member.file,{bigint:true});
        if(before.size!==after.size||before.dev!==after.dev||before.ino!==after.ino||before.mtimeNs!==after.mtimeNs||before.ctimeNs!==after.ctimeNs)
          throw new Error("对话正在写入，请稍后重试。 / The session changed during import. Try again.");
      });
    }
    zip.end();
    yield* chunks;
  } finally {zip.terminate()}
}

export async function importAntigravitySession(
  root: string,
  runtime: string,
  key: string,
  signal?: AbortSignal,
  home = os.homedir(), custom?: string,progress?:AgentProgress,folderPath="Inbox",
) {
  const [provider, id, ...rest] = key.split("/");
  if ((custom ? provider !== "local" : !providers.some((p) => p === provider)) || !id || !uuid.test(id) || rest.length)
    throw new TypeError("Invalid Antigravity selection");
  const base = custom ?? await resolveRecordPath(home, ".gemini/" + provider);
  const first = await transcript(base, id);
  if (!first) throw new Error("找不到所选对话。 / The selected conversation is unavailable.");
  const token = "p_" + randomBytes(32).toString("base64url");
  const folder = await resolveRecordPath(runtime, "Pickers/" + token);
  await mkdir(path.dirname(folder), { recursive: true });
  await mkdir(folder);
  try {
    progress?.("collect",0);
    const catalog = new Map((await antigravitySessions(home,custom,signal)).map((r) => [r.key, r]));
    const members: Member[] = [];
    const parentId = catalog.get(key)?.parent;
    if (parentId && uuid.test(parentId)) {
      // A child selected on its own still carries its native identity declaration.
      const parentDir = "brain/" + parentId + "/.system_generated/subagents";
      for (const entry of await directory(await resolveRecordPath(base, parentDir))) {
        if (!entry.isFile() || !/^[\w-]+\.json$/u.test(entry.name)) continue;
        const name = parentDir + "/" + entry.name,
          file = await resolveRecordPath(base, name);
        if ((await stat(file)).size > OFFICIAL_ZIP_LIMITS.metadataBytes) continue;
        const descriptor = await readDescriptor(file);
        if (descriptor?.conversationId === id) {
          members.push({ name, file });
          break;
        }
      }
    }
    const visited = new Set<string>(),
      queue = [id];
    for (let i = 0; i < queue.length; i++) {
      signal?.throwIfAborted();
      const current = queue[i]!;
      if (visited.has(current)) continue;
      visited.add(current);
      const log = current === id ? first : await transcript(base, current);
      if (!log) continue;
      const title = catalog.get(provider + "/" + current)?.title;
      members.push({ ...log, ...(title && title !== current ? { comment: title.slice(0, 4096) } : {}) });
      const dbName = "conversations/" + current + ".db",
        dbFile = await resolveRecordPath(base, dbName);
      if (await regular(dbFile)) {
        const db = new DatabaseSync(dbFile, { readOnly: true, allowExtension: false });
        const snapshot = path.join(folder, current + ".db");
        try {
          db.exec("PRAGMA busy_timeout=800");
          progress?.("snapshot",0);
          await backup(db,snapshot,{rate:512,progress:({totalPages,remainingPages})=>{
            signal?.throwIfAborted();progress?.("snapshot",totalPages-remainingPages,totalPages)
          }});
        } finally {
          db.close();
        }
        members.push({ name: dbName, file: snapshot });
      }
      const prefix = "brain/" + current + "/.system_generated/";
      for (const descriptor of await directory(await resolveRecordPath(base, prefix + "subagents"))) {
        if (!descriptor.isFile() || !/^[\w-]+\.json$/u.test(descriptor.name)) continue;
        const name = prefix + "subagents/" + descriptor.name,
          file = await resolveRecordPath(base, name);
        if ((await stat(file)).size > OFFICIAL_ZIP_LIMITS.metadataBytes)
          throw new Error("Antigravity descriptor exceeds the ZIP metadata limit");
        const child: unknown = await readDescriptor(file);
        if (
          !child ||
          typeof child !== "object" ||
          !("conversationId" in child) ||
          typeof child.conversationId !== "string" ||
          !uuid.test(child.conversationId)
        )
          continue;
        members.push({ name, file });
        queue.push(child.conversationId);
      }
      const steps=(await directory(await resolveRecordPath(base,prefix+"steps"))).filter(step=>step.isDirectory()&&/^\d+$/u.test(step.name));
      let count=0;
      progress?.("collect",count,steps.length);
      const groups=await mapAgentFiles(steps,signal,async step=>{
        const dir=prefix+"steps/"+step.name;
        const absolute=await resolveRecordPath(base,dir);
        const found:Member[]=[];
        for(const item of await directory(absolute)){
          if(!item.isFile()||!(item.name==="output.txt"||/^media_[\w.-]+$/u.test(item.name)))continue;
          found.push({name:dir+"/"+item.name,file:path.join(absolute,item.name)});
        }
        progress?.("collect",++count,steps.length);
        return found;
      });
      for(const group of groups)members.push(...group);
    }
    const fingerprint = await writeOwnedStagingFile(
      Readable.from(
        zipBytes(
          [...new Map(members.map(m=>[m.name,m])).values()].sort((a, b) => a.name.localeCompare(b.name)),
          signal, progress,
        ),{objectMode:false,highWaterMark:512*1024}
      ),
      path.join(folder, "payload.bin"),
      { durable: false, ...(signal ? { signal } : {}) },
    );
    return await importLocalPayload(root,{filename:"Antigravity-"+id+".zip",payloadPath:path.join(folder,"payload.bin"),fingerprint,
      createdAt:first.info.birthtime.toISOString(),modifiedAt:first.info.mtime.toISOString()},
      {folder:folderPath,...(signal?{signal}:{}),onProgress:(n,total)=>progress?.(n===total?"verify":"save",n,total)});
  } finally {
    // This randomly allocated picker directory belongs exclusively to this operation.
    await rm(await resolveRecordPath(runtime, "Pickers/" + token), { recursive: true, force: true });
  }
}
