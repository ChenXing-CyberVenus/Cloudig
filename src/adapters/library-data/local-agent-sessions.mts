import path from "node:path";
import os from "node:os";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, readdir, open, mkdir, rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { resolveRecordPath, withRecordSnapshot } from "../storage/record-store.mts";
import { writeRecordProjection } from "../storage/record-projection.mts";
import { fingerprintFile, writeOwnedStagingFile } from "../storage/stream.mts";
import {importLocalPayload} from "./record-source-import.mts";
import {mapAgentFiles,type AgentProgress} from "./agent-progress.mts";
import {createZstdCompress,constants} from "node:zlib";
import { antigravitySessions, importAntigravitySession, zipBytes, type Member } from "./antigravity-import.mts";
import {
  inspectCodexHeader,
  resolveCodexChain,
  codexChainRecords, codexStorageIndex,
  type CodexHeader,
} from "../parser/codex-storage-chain.mts";
import { streamAgentJsonl } from "../parser/agent-jsonl-stream.mts";
import { isJsonObject, type JsonObject } from "../../core/contracts/types.mts";
import { claudeCodeTitle } from "../parser/claude-code-transcript.mts";
import { probeAgentJsonl } from "../parser/agent-json.mts";
import {isInboxImportLocation,isInboxSource} from "../../core/records/layout.mts";
import { readRecordCatalog } from "./record-catalog.mts";

const defaults = {
  codex: [".codex/sessions", ".codex/archived_sessions"],
  "claude-code": [".claude/projects"],
  "kimi-code": [".kimi-code/sessions", ".kimi/sessions"],
  cline: [
    ".cline/data/tasks",
    ...["Code", "Code - Insiders", "Cursor", "VSCodium"].map(
      (app) => "AppData/Roaming/" + app + "/User/globalStorage/saoudrizwan.claude-dev/tasks",
    ),
  ],
  dsh: [".dsh/sessions"],
  sillytavern: ["SillyTavern/data", "Documents/SillyTavern/data"],
  antigravity: [],
};
type Platform = keyof typeof defaults;
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const receipt = (p: Platform) => "appdata/indexes/local-import-" + p + ".json";
type Receipt = { stamp: string; files: { name: string; sha: string; stamp: string; renamed?: boolean }[] };
type Row = {
  key: string;
  title: string;
  modified: string;
  bytes: number;
  parent: string;
  kind?:"review"|"subagent"|"archived";
  parts?:number;
  savedPath?:string;
  complete: boolean;
  status: string;
  error?: string;
};
type Choice = { row: Row; files: string[]; platform: Platform; stamp: string; native?: string; base?: string };
type Info = { stamp: string; size: number; mtime: number; created: number };
const isMissing = (e: unknown) => e instanceof Error && "code" in e && e.code === "ENOENT";
async function info(file: string): Promise<Info> {
  const s = await lstat(file, { bigint: true });
  if (!s.isFile() || s.isSymbolicLink()) throw new TypeError("Invalid session file");
  return {
    stamp: [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":"),
    size: Number(s.size),
    mtime: Number(s.mtimeMs),
    created: Number(s.birthtimeMs),
  };
}
async function folder(dir: string) {
  try {
    const st = await lstat(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) return [];
    return await readdir(dir, { withFileTypes: true });
  } catch (e) {
    if (isMissing(e)) return [];
    throw e;
  }
}
async function* walk(base: string, p: Platform, signal: AbortSignal, depth = 0): AsyncGenerator<string> {
  const entries = await folder(base);
  for (const e of entries) {
    signal.throwIfAborted();
    if (e.isSymbolicLink()) continue;
    const f = path.join(base, e.name);
    if (
      e.isDirectory() &&
      depth < 5 &&
      !/^(?:\.git|node_modules|cache|attachments|tool-results|file-history|logs|plugins|\.system_generated)$/iu.test(
        e.name,
      )
    ) {
      if (p === "codex" && !/^\d{2,4}$/u.test(e.name)) continue;
      if ((p === "cline" && depth > 0) || (p === "dsh" && e.name === "subagents")) continue;
      yield* walk(f, p, signal, depth + 1);
    } else if (e.isFile()) {
      if (
        p === "cline"
          ? /^(?:api_conversation_history|ui_messages)\.json$/iu.test(e.name)
          : p === "dsh"
            ? /^session\.v4\.jsonl(?:\.zstd?)?$/iu.test(e.name)
            : p === "kimi-code"
              ? e.name === "wire.jsonl"
              : p === "codex"
                ? /^rollout-.+\.jsonl(?:\.zst)?$/iu.test(e.name)
                : e.name.endsWith(".jsonl")
      )
        yield f;
    }
  }
}
async function readJson(file: string, otherwise: any) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (e) {
    if (isMissing(e) || e instanceof SyntaxError) return otherwise;
    throw e;
  }
}
async function first(file: string, tail = false) {
  const handle = await open(file, "r");
  try {
    const buf = Buffer.alloc(16384);
    const size = tail ? (await handle.stat()).size : 0;
    if (tail && size <= buf.length) return "";
    const { bytesRead } = await handle.read(buf, 0, buf.length, tail ? size - buf.length : 0);
    return buf.toString("utf8", 0, bytesRead);
  } finally {
    await handle.close();
  }
}
const clean = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/gu, " ").trim().slice(0, 106) : "");
async function label(p: Platform, f: string, head: JsonObject[] = []) {
  const fallback = path.basename(f).replace(/\.jsonl?(?:\.zstd?)?$/iu, "");
  if (p === "cline") {
    const head = await first(f);
    const m = head.match(/"(?:text|content)"\s*:\s*("(?:\\.|[^"\\])*")/u);
    const extra = f.endsWith("ui_messages.json") ? "UI" : "API";
    const prompt = m
      ? clean(JSON.parse(m[1]!))
          .replace(/^<task>\s*/iu, "")
          .replace(/<\/task>$/iu, "")
      : "";
    return extra + " · " + (prompt || path.basename(path.dirname(f)));
  }
  if (p === "kimi-code") {
    const session = path.basename(path.dirname(f)) === "main" ? path.resolve(f, "../../..") : path.dirname(f);
    const state = await readJson(path.join(session, "state.json"), {});
    return clean(state.title || state.name) || path.basename(session);
  }
  if (p === "sillytavern") return fallback;
  if (p === "dsh") {
    let n = 0,
      prompt = "";
    for await (const { value } of streamAgentJsonl(f)) {
      const data = value["data"] as any;
      if (value["type"] === "session/title" && data?.title) return clean(data.title);
      if (!prompt && value["type"] === "user/message" && data?.source?.kind === "user")
        prompt = clean(Array.isArray(data.content) ? data.content[0]?.text : data.content);
      if (++n >= 64) break;
    }
    return (
      prompt ||
      "DSH · " +
        path
          .basename(path.dirname(f))
          .replace(/^session-/u, "")
          .slice(0, 10)
    );
  }
  // Claude Code normally appends title updates. Keep the picker bounded even for long logs.
  const tail = (await first(f, true)).split("\n").flatMap(line => {
    try {
      const row = JSON.parse(line);
      return row?.type === "custom-title" || row?.type === "ai-title" ? [row] : [];
    } catch { return []; }
  });
  const sessions = new Set(head.flatMap(r => r?.["message"] && typeof r["sessionId"] === "string" ? [r["sessionId"]] : []));
  const title = clean(claudeCodeTitle([...head, ...tail], sessions));
  if (title) return title;
  for (const item of head) {
    if (item?.["type"] !== "user" || item["isMeta"] || item["isCompactSummary"] || !isJsonObject(item["message"])) continue;
    const body = item["message"]["content"];
    const prompt = clean(Array.isArray(body) ? body.find((v): v is JsonObject => isJsonObject(v) && v["type"] === "text")?.["text"] : body);
    if (prompt && !/^(?:<(?:local-command-|command-|system-reminder)|\[Request interrupted by user)/iu.test(prompt)) return prompt;
  }
  return fallback;
}

// Native trees are only inspected on demand. These are generated picker payloads,
// never the tool's database, configuration or working directory.
async function dshMembers(choice: Choice, signal: AbortSignal) {
  const main = choice.files[0]!;
  const members: Member[] = choice.files.map((file) => ({
    file,
    name: path
      .relative(path.dirname(main), file)
      .replaceAll("\\", "/")
      .replace(/\.zstd?$/iu, ""),
    decompress: /\.zstd?$/iu.test(file),
  }));
  const base = choice.base;
  if (
    !base ||
    !(await folder(base)).some((e) => e.name === "attachments" && e.isDirectory() && !e.isSymbolicLink())
  )
    return members;
  const found = new Set<string>();
  for (const file of choice.files)
    for await (const { value } of streamAgentJsonl(file, { signal })) {
      const data = value["data"] as any;
      for (const blocks of [data?.content, data?.message?.content]) {
        if (!Array.isArray(blocks)) continue;
        for (const part of blocks) {
          const a = part?.attachment,
            id = /^sha256:([a-f0-9]{64})$/u.exec(a?.attachmentId)?.[1];
          if (!id) continue;
          const leaf = String(a.name || "file").replace(/[/\\\x00-\x1f\x7f]/gu, "_");
          const name =
            "files/" + id.slice(0, 2) + "/" + id + "/" + ([".", ".."].includes(leaf) ? "file" : leaf);
          if (found.has(name)) continue;
          const object = await resolveRecordPath(base, "attachments/v1/objects/" + id.slice(0, 2) + "/" + id);
          try {
            const meta = await info(object);
            if (Number.isSafeInteger(a.bytes) && meta.size !== a.bytes)
              throw new Error("DSH attachment size mismatch");
            if ((await fingerprintFile(object, signal)).sha256 !== id)
              throw new Error("DSH attachment fingerprint mismatch");
            members.push({ file: object, name });
            found.add(name);
          } catch (e) {
            if (!isMissing(e)) throw e;
          }
        }
      }
    }
  return members;
}
// Only the final, uncompressed Codex log is allowed to grow during a copy.
// The prefix must be complete and verified against the same physical file.
async function verifyPrefix(file:string,before:Info,expected:string,signal:AbortSignal){
  const after=await info(file),identity=(s:Info)=>s.stamp.split(":").slice(0,2).join(":");
  if(identity(after)!==identity(before)||after.size<=before.size||!before.size)return false;
  const hash=createHash("sha256");
  let last=0,read=0;
  for await(const b of createReadStream(file,{signal,end:before.size-1,highWaterMark:1024*1024})){
    hash.update(b);read+=b.length;last=b.at(-1);
  }
  return last===10&&read===before.size&&hash.digest("hex")===expected&&identity(await info(file))===identity(before);
}

async function stage(root:string,runtime:string,choice:Choice,signal:AbortSignal,progress:AgentProgress|undefined,folder:string){
  const p=choice.platform;
  if(p==="antigravity")return importAntigravitySession(root,runtime,choice.native!,signal,os.homedir(),choice.base,progress,folder);
  const paths=choice.files,main=paths[0]!,tail=paths.at(-1)!;
  const observed=await Promise.all(paths.map(info)),original=observed[0]!,leaf=observed.at(-1)!;
  if(stampOf(paths,observed)!==choice.stamp)throw new Error("对话已变化，请刷新 / Session changed. Refresh first.");
  const mayGrow=p==="codex"&&/\.jsonl$/iu.test(tail)&&leaf.size>0;
  let name=path.basename(main),bytes:Readable;
  const members=p==="dsh"?await dshMembers(choice,signal):[];
  const prefix=createHash("sha256");
  const multi=p==="codex"&&paths.length>1;
  if(members.length>1){
    name="DSH-"+choice.row.key.slice(0,12)+".zip";
    bytes=Readable.from(zipBytes(members,signal,progress),{objectMode:false,highWaterMark:512*1024});
  }else if(multi){
    const headers=new Map<string,CodexHeader>();
    for(const file of paths)headers.set(file,await inspectCodexHeader(file,signal));
    const chain=resolveCodexChain(tail,headers);
    // Freeze the active tip at the opening byte count, not at a moving EOF.
    if(mayGrow)chain[chain.length-1]={...chain.at(-1)!,end:leaf.size};
    const compressed=paths.some(f=>/\.zst$/iu.test(f));
    async function* joined(){
      let parts:Buffer[]=[],size=0,last=10,index=0;
      const take=(chunk:Buffer)=>{parts.push(chunk);size+=chunk.length;last=chunk[chunk.length-1]!};
      // These bytes are private staging only. No commit until the final ordinal,
      // decoded boundary, file stamps and hash checks have all succeeded.
      for await(const _ of codexChainRecords(chain,{
        signal,onProgress:n=>progress?.("validate",Math.min(n,choice.row.bytes),choice.row.bytes),
        onDecoded:b=>{if(mayGrow&&index===chain.length-1)prefix.update(b);take(b)},
        onSegmentEnd:()=>{if(last!==10)take(Buffer.from("\n"));index++}
      })){
        if(size>=512*1024){yield Buffer.concat(parts,size);parts=[];size=0}
      }
      if(size)yield Buffer.concat(parts,size);
    }
    name="Codex-"+choice.row.key.slice(0,16)+".jsonl"+(compressed?".zst":"");
    async function* encoded(){
      if(!compressed){yield* joined();return}
      // Attach the consumer before opening the first shard. A cancelled read
      // can otherwise emit an error while the staging folder is still opening.
      const input=Readable.from(joined(),{objectMode:false,highWaterMark:1024*1024});
      const output=input.compose(createZstdCompress({params:{[constants.ZSTD_c_compressionLevel]:1},chunkSize:256*1024}));
      try{yield* output}finally{output.destroy();input.destroy()}
    }
    bytes=Readable.from(encoded(),{objectMode:false,highWaterMark:1024*1024});
  }else if(!mayGrow){
    // Plain files and native compressed logs already have a stable source.
    // Hash once, then stream straight to the transaction, which checks its own
    // written bytes before installation. Never create another full picker copy.
    const hash=createHash("sha256");
    let read=0;
    for await(const chunk of createReadStream(main,{signal,highWaterMark:1024*1024})){
      hash.update(chunk);read+=chunk.length;progress?.("read",read,original.size);
    }
    if(read!==original.size||(await stamp(paths))!==choice.stamp)throw new Error("原文件已变化，请刷新 / Source changed. Refresh and retry.");
    return importLocalPayload(root,{filename:name,payloadPath:main,fingerprint:{bytes:read,sha256:hash.digest("hex")},
      createdAt:new Date(original.created).toISOString(),modifiedAt:choice.row.modified},
      {folder,signal,onProgress:(n,total)=>progress?.(n===total?"verify":"save",n,total)});
  }else{
    async function* bounded(){yield* createReadStream(main,{signal,highWaterMark:1024*1024,end:leaf.size-1})}
    bytes=Readable.from(bounded(),{objectMode:false});
  }
  const token="p_"+randomBytes(32).toString("base64url"),dir=await resolveRecordPath(runtime,"Pickers/"+token);
  await mkdir(path.dirname(dir),{recursive:true});await mkdir(dir);
  try{
    const payloadPath=path.join(dir,"payload.bin");
    const fingerprint=await writeOwnedStagingFile(bytes,payloadPath,{durable:false,signal,
      ...(!multi&&members.length<=1?{onProgress:(n:number)=>progress?.("read",n,original.size)}:{})});
    const current=await Promise.all(paths.map(info));
    const changed=stampOf(paths,current)!==choice.stamp;
    if(changed){
      progress?.("verify");
      if(!mayGrow||current.slice(0,-1).some((x,i)=>x.stamp!==observed[i]!.stamp)||
         !(await verifyPrefix(tail,leaf,multi?prefix.digest("hex"):fingerprint.sha256,signal)))
        throw new Error("对话正在写入，请刷新再试 / Session changed. Refresh and retry.");
    }
    const saved=await importLocalPayload(root,{filename:name,payloadPath,fingerprint,
      createdAt:new Date(original.created).toISOString(),modifiedAt:choice.row.modified},
      {folder,signal,onProgress:(n,total)=>progress?.(n===total?"verify":"save",n,total)});
    return {...saved,snapshot:changed};
  }finally{
    bytes.destroy();
    await rm(dir,{recursive:true,force:true});
  }
}
function stampOf(files:string[],infos:Info[]){
  return digest(files.map((f,i)=>f+":"+infos[i]!.stamp).join("\n"));
}
async function stamp(files: string[]) {
  return digest((await Promise.all(files.map(async (f) => f + ":" + (await info(f)).stamp))).join("\n"));
}
export class LocalAgentSessions {
  #choices = new Map<string, Choice>();
  #verifiedRenames = new Map<string, string>();
  #headers = new Map<string, { stamp: string; value: CodexHeader }>();
  async list(root: string, provider: string, signal: AbortSignal, home = os.homedir(), progress?:AgentProgress) {
    if (!Object.hasOwn(defaults, provider)) throw new TypeError("Unknown Agent Tool");
    const p = provider as Platform;
    const pref = await readJson(await resolveRecordPath(root, "appdata/device/agent-" + p + ".json"), {});
    const custom =
      typeof pref.directory === "string" &&
      path.isAbsolute(pref.directory) &&
      path.parse(pref.directory).root !== pref.directory
        ? pref.directory
        : undefined;
    const roots = custom ? [custom] : defaults[p].map((d) => path.join(home, d));
    const saved = (await readJson(await resolveRecordPath(root, receipt(p)), {})) as Record<string, Receipt>;
    const metadata=new Map<string,Info>();
    const choices = new Map<string, Choice>(),
      problems: string[] = [];
    const add = async (
      files: string[],
      id: string,
      title: string,
      parent = "",
      native?: string,
      complete = true,
      error?: string,
      kind?:Row["kind"],
    ) => {
      const key = digest(p + "\0" + id),
        infos = await Promise.all(files.map(f=>metadata.get(f)??info(f))),
        keyStamp = digest(files.map((f, i) => f + ":" + infos[i]!.stamp).join("\n"));
      const prior = saved[key];
      let status = "new",savedPath:string|undefined;
      if (prior?.files?.length) {
        try {
          // Earlier receipts store a bare filename; nested ones are also Inbox-relative.
          const file = prior.files[0]!,relative="Inbox/"+file.name;
          if(!isInboxImportLocation(relative))throw new TypeError("Invalid session receipt");
          const actual=await info(await resolveRecordPath(root,relative));
          // Rename can change ctime or the filesystem ID. Only a receipt moved by
          // our transaction may fall back to a content check. Memoize by exact stamp.
          const proofKey = relative + ":" + file.sha;
          if (file.renamed && actual.stamp !== file.stamp && this.#verifiedRenames.get(proofKey) !== actual.stamp) {
            const digest = await fingerprintFile(await resolveRecordPath(root, relative));
            if (digest.sha256 === file.sha) this.#verifiedRenames.set(proofKey, actual.stamp);
          }
          if (actual.stamp === file.stamp || file.renamed && this.#verifiedRenames.get(proofKey) === actual.stamp) {
            savedPath=relative;
            status = prior.stamp === keyStamp ? "imported" : "updated";
          }
        } catch {
          /* Removed Inbox copy can be imported again. */
        }
      }
      const row: Row = {
        key,
        title,
        modified: new Date(Math.max(...infos.map((i) => i.mtime))).toISOString(),
        bytes: infos.reduce((s, i) => s + i.size, 0),
        parent,
        ...(kind?{kind}:{}),
        ...(savedPath?{savedPath}:{}),
        ...(p==="codex"&&files.length>1?{parts:files.length}:{}),
        complete,
        status,
        ...(error ? { error } : {}),
      };
      const storage =
        p === "dsh"
          ? custom
            ? path.basename(custom) === "sessions"
              ? path.dirname(custom)
              : custom
            : path.join(home, ".dsh")
          : custom;
      choices.set(key, {
        row,
        files,
        stamp: keyStamp,
        platform: p,
        ...(native ? { native } : {}),
        ...(storage ? { base: storage } : {}),
      });
    };
    const warn = (err: unknown) => {
      signal.throwIfAborted();
      if (problems.length < 4) problems.push(err instanceof Error ? err.message : "Unreadable session");
    };
    if (p === "antigravity") {
      for (const row of await antigravitySessions(home, custom,signal)) {
        const [folder, id] = row.key.split("/");
        const dir = custom ?? path.join(home, ".gemini", folder!);
        try {
          await add(
            [
              await resolveRecordPath(
                dir,
                "brain/" +
                  id +
                  "/.system_generated/logs/" +
                  (row.complete ? "transcript_full" : "transcript") +
                  ".jsonl",
              ),
            ],
            row.key,
            row.title,
            row.parent,
            row.key,
            row.complete,
          );
        } catch (e) {
          warn(e);
        }
      }
    } else {
      const headers = new Map<string, CodexHeader>(),rollouts:string[]=[];
      let scanned=0;
      for (const base of roots) {
        try {
          for await (const f of walk(base, p, signal)) {
            try {
              if (p === "codex") {rollouts.push(f);continue}
              progress?.("discover",++scanned);
              let lines;
              if (p === "sillytavern" || p === "claude-code") {
                lines = (await first(f)).split("\n").flatMap((l) => {
                  try {
                    const data: unknown = JSON.parse(l);
                    return isJsonObject(data) ? [data] : [];
                  } catch {
                    return [];
                  }
                });
                if (
                  probeAgentJsonl(lines)?.platform !== p &&
                  !(p === "claude-code" && /^[0-9a-f-]{36}\.jsonl$/iu.test(path.basename(f)))
                )
                  continue;
              }
              const files = [f];
              if (p === "dsh") {
                const collect = async (dir: string, depth: number): Promise<void> => {
                  if (depth > 12) return;
                  for (const child of await folder(path.join(dir, "subagents"))) {
                    if (!child.isDirectory() || child.isSymbolicLink() || !/^[\w-]+$/u.test(child.name))
                      continue;
                    const sub = path.join(dir, "subagents", child.name);
                    const file = (await folder(sub)).find(
                      (item) => item.isFile() && /^session\.v4\.jsonl(?:\.zstd?)?$/iu.test(item.name),
                    );
                    if (file) {
                      files.push(path.join(sub, file.name));
                      await collect(sub, depth + 1);
                    }
                  }
                };
                await collect(path.dirname(f), 0);
              }
              await add(files, f, await label(p, f, lines), /[/\\]subagents[/\\]/u.test(f) ? "child" : "");
            } catch (e) {
              warn(e);
            }
          }
        } catch (e) {
          warn(e);
        }
      }
      if (p === "codex") {
        const loaded=await mapAgentFiles(rollouts,signal,async f=>{
          try{
            const i=await info(f),old=this.#headers.get(f);
            metadata.set(f,i);
            const h=old?.stamp===i.stamp?old.value:await inspectCodexHeader(f,signal);
            this.#headers.set(f,{stamp:i.stamp,value:h});
            return h;
          }catch(e){warn(e);return undefined}
          finally{progress?.("discover",++scanned,rollouts.length)}
        });
        loaded.forEach((h,i)=>{if(h)headers.set(rollouts[i]!,h)});
        for(const file of this.#headers.keys())if(!headers.has(file))this.#headers.delete(file);
        const positions=codexStorageIndex(headers);
        const titles = new Map<string, string>();
        try {
          for await (const { value: v } of streamAgentJsonl(path.join(home, ".codex", "session_index.jsonl"), {
            signal,
          })) {
            if (typeof v["id"] === "string" && v["thread_name"]) titles.set(v["id"], clean(v["thread_name"]));
          }
        } catch (e) {
          if (!isMissing(e)) warn(e);
        }
        const parents = new Set([...headers.values()].map((x) => x.base?.id).filter(Boolean));
        for (const [file, h] of headers) {
          if (h.storageId && parents.has(h.storageId)) continue;
          const id = h.sessionId || h.storageId || path.basename(file);
          const archived=path.relative(custom??path.join(home,".codex"),file).split(path.sep).includes("archived_sessions");
          const kind=h.localKind??(archived?"archived":undefined);
          const title=(h.localKind?(h.storageId&&h.storageId!==id?titles.get(h.storageId):undefined):titles.get(id)) ||
            (h.localKind?h.storageId:undefined)||path.basename(file).replace(/\.jsonl(?:\.zst)?$/iu,"");
          const owner=h.localKind?h.parentId||id:"";
          try {
            const parts = resolveCodexChain(file, headers,positions).map((s) => s.file);
            await add(parts,id+"\0"+file,title,owner,undefined,true,undefined,kind);
          } catch (e) {
            await add(
              [file],
              file,
              title,
              owner,
              undefined,
              false,
              e instanceof Error ? e.message : "Missing session part",kind,
            );
          }
        }
      }
    }
    if (choices.size && Object.keys(saved).length) {
      const parsed = await withRecordSnapshot(
        root,
        async () =>
          new Set((await readRecordCatalog(root)).conversations.map((c) => (c.header["source"] as any).sha256)),
      );
      for (const { row } of choices.values())
        if (row.status === "imported" && parsed.has(saved[row.key]?.files[0]?.sha)) row.status = "parsed";
    }
    signal.throwIfAborted();
    this.#choices = choices;
    return {
      items: [...choices.values()].map((c) => c.row).sort((a, b) => b.modified.localeCompare(a.modified)),
      problems,
      custom: !!custom,
    };
  }
  async import(root: string, runtime: string, key: string, signal: AbortSignal,progress?:AgentProgress,folder="Inbox") {
    if(folder!=="Inbox"&&!isInboxSource(folder))throw new TypeError("Invalid Inbox directory");
    if(!(await lstat(await resolveRecordPath(root,folder))).isDirectory())throw new TypeError("导入目录不可用，请刷新 / Destination unavailable. Refresh first.");
    const c = this.#choices.get(key);
    if (!c || c.row.error || (await stamp(c.files)) !== c.stamp)
      throw new Error("对话已变化或不可用，请刷新 / Session changed or unavailable. Refresh first.");
    progress?.("collect",0);
    const result = await stage(root, runtime, c, signal,progress,folder);
    progress?.("finish");
    const file = await info(await resolveRecordPath(root, result.path));
    await withRecordSnapshot(root, async () => {
      const relative = receipt(c.platform),
        saved = await readJson(await resolveRecordPath(root, relative), {});
      saved[key] = {
        stamp: c.stamp,
        files: [{ name: result.path.slice("Inbox/".length), stamp: file.stamp, sha: result.fingerprint.sha256 }],
      };
      await writeRecordProjection(root, relative, JSON.stringify(saved));
    });
    this.#choices.delete(key);
    return { filename: result.filename,savedPath:result.path,...("snapshot" in result&&result.snapshot?{snapshot:true}:{}) };
  }
}
