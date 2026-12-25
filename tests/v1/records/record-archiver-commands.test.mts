import { readingOccurrences } from "../../../src/core/records/reading-sequence.mts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, writeFile, readdir, rm, realpath, lstat, rename, utimes } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createRecordLibrary } from "../../../src/adapters/library-data/record-library.mts";
import { createRuntimeCacheSession } from "../../../src/adapters/storage/runtime-cache.mts";
import { recordImportOriginPath } from "../../../src/adapters/library-data/record-source-import.mts";
import { RecordArchiverEngineCommands } from "../../../src/engine/record-archiver-commands.mts";
import { RecordLibraryEngineCommands } from "../../../src/engine/record-library-commands.mts";
import { RecordSystemLogEngineCommands } from "../../../src/engine/record-system-log-commands.mts";
import { readRecordCatalog } from "../../../src/adapters/library-data/record-catalog.mts";
import { updateRecordSystemLog, readRecordSystemLog } from "../../../src/adapters/library-data/record-system-log.mts";
import { scanRecordSources, recordParseFailure } from "../../../src/adapters/library-data/record-parse-status.mts";
import { renameInboxFile } from "../../../src/adapters/library-data/record-source-rename.mts";
import { commitRecords, withRecordSnapshot, recoverRecords, pendingRecordOperations } from "../../../src/adapters/storage/record-store.mts";
import { uuidV7 } from "../../../src/core/records/ids.mts";
import { extractClaudeRecord } from "../../../src/app/parser/record-source.mts";
import { assembleConversationRecord } from "../../../src/app/parser/conversation-record.mts";
import { savePreparedRecord } from "../../../src/adapters/library-data/record-parser-commit.mts";
import { PARSER_VERSION } from "../../../src/app/parser/registry.mts";
import { sourceRecycleFiles } from "../../../src/adapters/library-data/source-recycle.mts";
import type { RecordSource } from "../../../src/adapters/library-data/record-parse-status.mts";
import { fixtureZip } from "../parser/zip-fixture.mts";
import { assertIpcValue, type EngineCommandHandler } from "../../../src/engine/protocol.mts";
import type { JsonObject } from "../../../src/core/contracts/types.mts";

const base = path.resolve("tests/private/schema-rebuild"), fixture = path.resolve("tests/fixtures/chatgpt-light-items-v2.html"), timestamp = "2026-09-11T18:00:00Z", obj = (v: unknown) => v as JsonObject, items = (v: JsonObject) => v["items"] as JsonObject[];
const call = (engine: { handlers(): Readonly<Record<string, EngineCommandHandler>> }, events: JsonObject[] = []) => async (name: string, payload: JsonObject) => { assertIpcValue(payload); const result = await engine.handlers()[name]!(payload, { request: "q_archiver", signal: new AbortController().signal, emit: async e => { assertIpcValue(e); events.push(e); } }); assertIpcValue(result); return obj(result); };

test("source recycling preserves common Codex ancestors and orders all selected leaves before their base",()=>{
  const physical = (path:string) => ({path:"Inbox/"+path,bytes:10,sha256:"f".repeat(64)});
  const chain = (leaf:string):RecordSource => ({...physical(leaf),modifiedAt:timestamp,format:"jsonl",platform:"codex",stamp:"root\n"+leaf,
    agentParts:[physical("root"),physical(leaf)],agentShards:["Inbox/root","Inbox/"+leaf]});
  const a=chain("a"), b=chain("b");
  const one=sourceRecycleFiles([a],[a,b]); assert.equal(one.retained,1); assert.deepEqual(one.files.map(f=>f.path),["Inbox/a"]);
  const both=sourceRecycleFiles([a,b],[a,b]); assert.equal(both.retained,0); assert.deepEqual(both.files.map(f=>f.path),["Inbox/a","Inbox/b","Inbox/root"]);
});

test("an official ZIP recycle preview counts individual conversations, including after a partial parse",async()=>temporary(async(root,_runtime,engine)=>{
  const req=call(engine);
  const entries=["one","two"].map(id=>({name:"chat-"+id+".json",data:JSON.stringify([{id:"u",chatId:id,version:0,role:"user",content:"Question",createdAt:timestamp}])}));
  await writeFile(path.join(root,"Inbox/official.zip"),fixtureZip(entries));
  const src=items(await req("archiver.sources.query",{offset:0,limit:10}))[0]!["capability"]!;
  async function remaining() {
    const {selection}=await req("archiver.sources.select",{sources:[src]});
    const p=await req("archiver.sources.recycle.preview",{selection:selection!});
    await req("archiver.sources.recycle.finish",{plan:p["plan"]!});
    return items(p)[0]!["remaining"];
  }
  assert.equal(await remaining(),2);
  const {container}=await req("archiver.claude.index",{source:src});
  const rows=items(await req("archiver.claude.records.query",{container:container!,offset:0,limit:10}));
  for(const [i,row] of rows.entries()){
    const p=await req("archiver.claude.extract.preview",{container:container!,selectors:[row["selector"]!]});
    assert.equal((await req("archiver.claude.extract.commit",{plans:[p["plan"]!]}))["completed"],1);
    assert.equal(await remaining(),1-i);
  }
}));

test("recycling forgets only successful Inbox removals and refuses changed files even if the filename is reused",async()=>temporary(async(root,_runtime,engine)=>{
  const req=call(engine), a=path.join(root,"Inbox/A.txt"), b=path.join(root,"Inbox/B.txt");
  await writeFile(a,"old"); await writeFile(b,"");
  const list=await req("archiver.sources.query",{offset:0,limit:10,sort:"title"});
  const {selection}=await req("archiver.sources.select",{sources:items(list).map(r=>r["capability"]!)});
  const preview=await req("archiver.sources.recycle.preview",{selection:selection!});
  const rows=items(preview), indexA=rows.findIndex(r=>r["filename"]==="A.txt"),indexB=rows.findIndex(r=>r["filename"]==="B.txt");
  assert.equal(rows.length,2); assert.equal(preview["bytes"],3);
  await writeFile(a,"new");
  await assert.rejects(req("archiver.sources.recycle.take",{plan:preview["plan"]!,index:indexA}));
  await assert.rejects(req("archiver.sources.recycle.take",{plan:preview["plan"]!,index:indexB,path:"Conversations/anything.json"}));
  const target=await req("archiver.sources.recycle.take",{plan:preview["plan"]!,index:indexB}); assert.equal(target["path"],"Inbox/B.txt"); assert.equal(target["bytes"],0);
  await rename(b,path.join(root,"Exports","recycled-test-copy"));
  await req("archiver.sources.recycle.release",{plan:preview["plan"]!,index:indexB,recycled:true});
  assert.equal((await req("archiver.sources.recycle.finish",{plan:preview["plan"]!}))["dismissed"],1);
  assert.equal(await readFile(a,"utf8"),"new");
  assert.deepEqual(items(await req("archiver.sources.query",{offset:0,limit:10})).map(r=>r["source_file"]),["A.txt"]);
}));

test("source snapshot pages and chunked selection cover more than a single IPC selection, but stale sources cannot be planned", async () => temporary(async (root, _runtime, engine) => {
  const html = await readFile(fixture);
  for (let i = 0; i < 1003; i++) await writeFile(path.join(root, `Inbox/Page${String(i).padStart(4, "0")}.html`), html);
  const request = call(engine), first = await request("archiver.sources.query", { offset: 0, limit: 200, sort: "title" }), selected = items(first).map(r => r["capability"]!);
  for (let offset = 200; offset < Number(first["total"]); offset += 200) selected.push(...items(await request("archiver.sources.query", { snapshot: first["snapshot"]!, offset, limit: 200 })).map(r => r["capability"]!));
  assert.equal(new Set(selected).size, 1003);
  await assert.rejects(request("archiver.sources.query", { snapshot: first["snapshot"]!, offset: 0, limit: 200, sort: "title" }));
  await assert.rejects(request("archiver.parse.plan", { sources: selected }));
  let selection: string | undefined;
  for (let offset = 0; offset < selected.length; offset += 500) {
    const payload = { sources: selected.slice(offset, offset + 500), ...(selection ? { selection } : {}) };
    assert(Buffer.byteLength(JSON.stringify(payload)) < 65536);
    const saved = await request("archiver.sources.select", payload); selection = String(saved["selection"]);
  }
  const plan = await request("archiver.parse.plan", { selection: selection! }); assert.equal(plan["total"], 1003);
  await assert.rejects(request("archiver.parse.plan", { selection: selection! }), { code: "CLOUDIG_SOURCE_CAPABILITY_STALE" });
  const old = await request("archiver.sources.select", { sources: [selected[0]!] });
  await writeFile(path.join(root, "Inbox/Page0000.html"), `${html.toString()}\nchanged`);
  assert.equal(items(await request("archiver.sources.query", { snapshot: first["snapshot"]!, offset: 0, limit: 1 }))[0]!["capability"], selected[0], "paging remains a view, not a silent refresh");
  await assert.rejects(request("archiver.parse.plan", { selection: old["selection"]! }), { code: "CLOUDIG_SOURCE_CAPABILITY_STALE" });
  assert.equal((await readdir(path.join(root, "Conversations"))).length, 0, "selection and preview never parse files");
}));

test("a replaced same-name output directory invalidates the confirmed plan before workers or files start", async () => temporary(async (root, runtime, engine) => {
  await copyFile(fixture, path.join(root, "Inbox/One.html")); await mkdir(path.join(root, "Conversations/Folder"));
  const request = call(engine), list = await request("archiver.sources.query", { offset: 0, limit: 200 });
  const plan = await request("archiver.parse.plan", { sources: [items(list)[0]!["capability"]!], directory: "d_folder" });
  await rename(path.join(root, "Conversations/Folder"), path.join(root, "Conversations/Original")); await mkdir(path.join(root, "Conversations/Folder"));
  await assert.rejects(request("archiver.parse.commit", { plan: plan["plan"]! }), /Output directory changed/);
  assert.deepEqual(await readdir(path.join(root, "Conversations/Folder")), []); assert(!await lstat(path.join(runtime, "Parser")).catch(() => undefined));
}));
async function temporary(run: (root: string, runtime: string, engine: RecordArchiverEngineCommands) => Promise<void>) {
  await mkdir(base, { recursive: true }); const root = await mkdtemp(path.join(base, "record-archiver-")); let passed = false;
  await createRecordLibrary(root, { timestamp, anchor: { date: "2026-09-11", offset: "Z" } }); const cache = await createRuntimeCacheSession(path.join(root, "cache"), root);
  const engine = new RecordArchiverEngineCommands({ libraryRoot: root, runtimeRoot: cache.root, clock: () => timestamp, resolveDirectory: cap => { if (cap !== "d_folder") throw new TypeError("unknown directory"); return "Folder"; } });
  try { await run(root, cache.root, engine); passed = true; } finally { await engine.close(); await cache.close(); if (passed) { assert.equal(path.dirname(await realpath(root)), await realpath(base)); assert(!(await lstat(root)).isSymbolicLink()); await rm(root, { recursive: true }); } else console.error(`Retained Archiver test: ${root}`); }
}

test("one-click includes Agent JSON/JSONL and selected reparses while official containers stay separate", async () => temporary(async (root, _runtime, engine) => {
  await writeFile(path.join(root, "Inbox/Agent.json"), JSON.stringify([{ role: "user", content: "Question", ts: 1 }, { role: "assistant", content: "Answer", ts: 2 }]));
  await writeFile(path.join(root, "Inbox/Codex.jsonl"), [{ type: "session_meta", payload: {} }, { type: "event_msg", payload: { type: "user_message", message: "Question" } }, { type: "event_msg", payload: { type: "agent_message", message: "Answer" } }].map(r => JSON.stringify(r)).join("\n"));
  await writeFile(path.join(root, "Inbox/conversations.json"), "[]");
  const request = call(engine);
  const pending = await request("archiver.parse.plan", { sources: [], one_click: true });
  assert.deepEqual(items(pending).map(row => row["filename"]).sort(), ["Agent.json", "Codex.jsonl"]);
  const parsed = await request("archiver.parse.commit", { plan: pending["plan"]! });
  assert.equal(parsed["completed"], 2); assert.equal(parsed["failed"], 0);
  const paths = await readdir(path.join(root, "Conversations"));
  const list = await request("archiver.sources.query", { offset: 0, limit: 20 });
  const selected = items(list).filter(row => row["kind"] === "agent_json").map(row => row["capability"]!);
  const empty = await request("archiver.parse.plan", { sources: [], one_click: true }); assert.equal(empty["total"], 0);
  const repeat = await request("archiver.parse.plan", { sources: selected, one_click: true }); assert.equal(repeat["total"], 2);
  const updated = await request("archiver.parse.commit", { plan: repeat["plan"]! }); assert.equal(updated["completed"], 2);
  assert.deepEqual(await readdir(path.join(root, "Conversations")), paths, "selected reparse updates the original output, without a second file");
}));

test("metadata-only one-click covers all pages and stored scope/default output; ordinary parsing excludes official containers", async () => temporary(async (root, runtime, engine) => {
  const html = await readFile(fixture); for (let i = 0; i < 213; i++) await writeFile(path.join(root, `Inbox/Page${i}.html`), html);
  await writeFile(path.join(root, "Inbox/conversations.json"), "[]"); await mkdir(path.join(root, "Conversations/Folder"));
  const prefs = call(new RecordLibraryEngineCommands(root)), settings = await prefs("library.preferences.query", {}); await prefs("library.preferences.commit", { expected_revision: settings["revision"]!, default_output_directory: "Conversations/Folder", workflow_parser: { sort: "time_asc" } });
  const request = call(engine), query = await request("archiver.sources.query", { offset: 0, limit: 200 }), first = items(query).find(row => row["platform"] === "chatgpt")!;
  assert.equal(query["total"], 214); assert.equal(items(query).length, 200); assert.equal(obj(query["stats"])["bookmark_html"], 213); assert.equal(obj(query["statuses"])["pending"], 214);
  assert.equal(first["platform"], "chatgpt"); assert.equal(first["exporter_version"], "fixture"); assert(!String(first["filename"]).endsWith(".html"));
  const plan = await request("archiver.parse.plan", { sources: [], one_click: true }); assert.equal(plan["total"], 213); assert.equal(items(plan).length, 200); assert.equal(plan["directory"], "Conversations/Folder");
  const remaining = await request("archiver.parse.items", { plan: plan["plan"]!, offset: 200, limit: 200 }); assert.equal(items(remaining).length, 13); assert.equal(new Set([...items(plan), ...items(remaining)].map(r => r["filename"])).size, 213);
  assert.deepEqual(await readdir(path.join(root, "Conversations")), ["Folder"]); assert(!await lstat(path.join(runtime, "Parser")).catch(() => undefined));
  const single = await request("archiver.parse.plan", { sources: [first["capability"]!], directory: "root" }); assert.equal(items(single).length, 1); assert.equal(single["directory"], "Conversations");
}));

test("explicit parse/reparse preserves source identity and Mark; preserve-previous makes a different Conversation without copying Mark", async () => temporary(async (root, _runtime, engine) => {
  await copyFile(fixture, path.join(root, "Inbox/Title(1).html")); await copyFile(fixture, path.join(root, "Inbox/Title(2).html")); const events: JsonObject[] = [], request = call(engine, events);
  const list = await request("archiver.sources.query", { offset: 0, limit: 200, sort: "title" }), selected = items(list).map(r => r["capability"]!);
  const plan = await request("archiver.parse.plan", { sources: selected }); assert.equal(events.length, 0);
  const result = await request("archiver.parse.commit", { plan: plan["plan"]! }); assert(items(result).every(r => r["status"] === "created"));
  assert(events.some(e => obj(e["items"])["completed"] === 0)); assert(events.some(e => e["bytes"] && Number.isFinite(Number(obj(e["bytes"])["completed"]))));
  assert.deepEqual([...new Set(events.filter(e => e["bytes"] && Number(obj(e["bytes"])["completed"]) > 0).map(e => obj(e["file"])["index"]))].sort(), [1, 2]);
  const normalized = events.filter(e => e["phase"] === "normalize"); assert(normalized.length > 0);
  assert(normalized.every(e => !e["bytes"] && Number(obj(e["items"])["total"]) > 0), "message counts are not byte counts");
  let catalog = await withRecordSnapshot(root, () => readRecordCatalog(root)); assert.equal(catalog.conversations.length, 2); assert.notEqual(catalog.conversations[0]!.header["conversation_id"], catalog.conversations[1]!.header["conversation_id"]);
  assert.deepEqual(catalog.conversations.map(c => obj(c.header["title"])["filename"]).sort(), ["Title(1)", "Title(2)"]);
  const originalId = String(catalog.conversations[0]!.header["conversation_id"]), markId = uuidV7(), markPath = `Marks/${markId}.json`, mark: JsonObject = { schema: "cloudig/mark/1.0.0", mark_id: markId, target: originalId, edited_at: timestamp, conversation_title: "User title", models: [] };
  await commitRecords(root, [{ action: "write", kind: "mark", path: markPath, value: mark, expected: null }]); const beforeMark = await readFile(path.join(root, markPath));
  const after = await request("archiver.sources.query", { offset: 0, limit: 200, sort: "title" }); assert(items(after).every(r => r["status"] === "complete"));
  const again = await request("archiver.parse.plan", { sources: [items(after)[0]!["capability"]!] }); await request("archiver.parse.commit", { plan: again["plan"]! }); assert.deepEqual(await readFile(path.join(root, markPath)), beforeMark);
  const preserve = await request("archiver.parse.plan", { sources: [items(after)[0]!["capability"]!], preserve_previous: true }); await request("archiver.parse.commit", { plan: preserve["plan"]! });
  catalog = await withRecordSnapshot(root, () => readRecordCatalog(root)); assert.equal(catalog.conversations.length, 3); assert.equal(catalog.marks.length, 1); assert(catalog.conversations.some(c => c.header["conversation_id"] === originalId));
  await assert.rejects(request("archiver.parse.commit", { plan: preserve["plan"]! }), { code: "CLOUDIG_PARSE_PLAN_STALE" });
}));

test("single-file destination changes keep the preview scope and move only its safe reparse with UUID and Mark intact", async () => temporary(async (root, runtime, engine) => {
  await copyFile(fixture, path.join(root, "Inbox/Single.html")); await mkdir(path.join(root, "Conversations/Folder"));
  const settings = await readFile(path.join(root, "CloudigLibrary.json")), request = call(engine);
  const selected = items(await request("archiver.sources.query", { offset: 0, limit: 200 }))[0]!["capability"]!;
  const initial = await request("archiver.parse.plan", { sources: [selected] });
  await assert.rejects(request("archiver.parse.retarget", { plans: [initial["plan"]!], directory: "unknown" }));
  const retarget = await request("archiver.parse.retarget", { plans: [initial["plan"]!], directory: "d_folder" });
  assert.equal(retarget["directory"], "Conversations/Folder");
  assert.deepEqual(await readdir(path.join(root, "Conversations/Folder")), []); assert(!await lstat(path.join(runtime, "Parser")).catch(() => undefined));
  await assert.rejects(request("archiver.parse.commit", { plan: initial["plan"]! }), { code: "CLOUDIG_PARSE_PLAN_STALE" });
  await copyFile(fixture, path.join(root, "Inbox/ArrivedAfterPreview.html"));
  const parsed = await request("archiver.parse.commit", { plan: (retarget["plans"] as string[])[0]! }); assert.equal(parsed["completed"], 1);
  const output = items(parsed)[0]!, originalId = output["archive"]!, outputPath = String(output["path"]);
  assert.equal(outputPath, "Conversations/Folder/Single.json");
  const original = JSON.parse(await readFile(path.join(root, outputPath), "utf8"));
  const markId = uuidV7(), markPath = "Marks/" + markId + ".json";
  await commitRecords(root, [{ action: "write", kind: "mark", path: markPath, expected: null, value: { schema: "cloudig/mark/1.0.0", mark_id: markId, target: originalId, edited_at: timestamp, conversation_title: "Keep" } }]);
  const markBefore = await readFile(path.join(root, markPath));
  const unchangedTarget = await request("archiver.parse.plan", { sources: [selected] });
  assert.equal(items(await request("archiver.parse.commit", { plan: unchangedTarget["plan"]! }))[0]!["path"], outputPath, "default reparse remains in place");
  const other = { ...original, conversation_id: uuidV7() }, otherBytes = JSON.stringify(other);
  await writeFile(path.join(root, "Conversations/Single.json"), otherBytes);
  const second = await request("archiver.parse.plan", { sources: [selected] });
  const rootTarget = await request("archiver.parse.retarget", { plans: [second["plan"]!], directory: "root" });
  const moved = items(await request("archiver.parse.commit", { plan: (rootTarget["plans"] as string[])[0]! }))[0]!;
  assert.equal(moved["archive"], originalId); assert.equal(moved["path"], "Conversations/Single (2).json");
  assert(!(await lstat(path.join(root, outputPath)).catch(() => undefined)));
  assert.equal(await readFile(path.join(root, "Conversations/Single.json"), "utf8"), otherBytes); assert.deepEqual(await readFile(path.join(root, markPath)), markBefore);
  const fresh = JSON.parse(await readFile(path.join(root, String(moved["path"])), "utf8")); assert.equal(fresh.lifecycle.first_parsed_at, original.lifecycle.first_parsed_at);
  assert.deepEqual(await readFile(path.join(root, "CloudigLibrary.json")), settings);
  const list = await request("archiver.sources.query", { offset: 0, limit: 200 }); assert.equal(list["statuses"] && obj(list["statuses"])["pending"], 1);
}));

test("Claude single-record destination changes retain the selected record and reject a replaced target", async () => temporary(async (root, runtime, engine) => {
  await writeFile(path.join(root, "Inbox/conversations.json"), JSON.stringify([
    { uuid: "a", name: "A", chat_messages: [{ uuid: "u-a", sender: "human", text: "A" }] },
    { uuid: "b", name: "B", chat_messages: [{ uuid: "u-b", sender: "human", text: "B" }] }
  ])); await mkdir(path.join(root, "Conversations/Folder"));
  const request = call(engine), source = items(await request("archiver.sources.query", { offset: 0, limit: 200 }))[0]!;
  const indexed = await request("archiver.claude.index", { source: source["capability"]! });
  const records = items(await request("archiver.claude.records.query", { container: indexed["container"]!, offset: 0, limit: 200 }));
  const plan = await request("archiver.claude.extract.preview", { container: indexed["container"]!, selectors: [records[0]!["selector"]!] });
  const target = await request("archiver.parse.retarget", { plans: [plan["plan"]!], directory: "d_folder" });
  assert.deepEqual(await readdir(path.join(root, "Conversations/Folder")), []);
  const result = await request("archiver.claude.extract.commit", { plans: target["plans"]! }); assert.equal(result["completed"], 1);
  assert(String(items(result)[0]!["path"]).startsWith("Conversations/Folder/"));
  const after = items(await request("archiver.claude.records.query", { container: indexed["container"]!, offset: 0, limit: 200 })); assert.equal(after.filter(r => r["status"] === "parsed").length, 1); assert.equal(after.filter(r => r["status"] === "ready").length, 1);
  const second = await request("archiver.claude.extract.preview", { container: indexed["container"]!, selectors: [records[1]!["selector"]!] });
  const stale = await request("archiver.parse.retarget", { plans: [second["plan"]!], directory: "d_folder" });
  await rename(path.join(root, "Conversations/Folder"), path.join(root, "Conversations/Previous")); await mkdir(path.join(root, "Conversations/Folder"));
  await assert.rejects(request("archiver.claude.extract.commit", { plans: stale["plans"]! }), /Output directory changed/);
  assert.deepEqual(await readdir(path.join(root, "Conversations/Folder")), []);
}));

for (const kind of ['html', 'claude'] as const) test(`${kind}: explicit preview destination moves a safe reparse without a second directory change`, async () => temporary(async (root, _runtime, engine) => {
  await mkdir(path.join(root, 'Conversations/Folder'));
  if (kind === 'html') await copyFile(fixture, path.join(root, 'Inbox/Move.html'));
  else await writeFile(path.join(root, 'Inbox/conversations.json'), JSON.stringify([{ uuid: 'move', name: 'Move', chat_messages: [{ uuid: 'u', sender: 'human', text: 'Keep content' }] }]));
  const request = call(engine), source = items(await request('archiver.sources.query', { offset: 0, limit: 200 }))[0]!;
  let scope: JsonObject = { sources: [source['capability']!] };
  if (kind === 'claude') {
    const indexed = await request('archiver.claude.index', { source: source['capability']! });
    const rows = items(await request('archiver.claude.records.query', { container: indexed['container']!, offset: 0, limit: 200 }));
    scope = { container: indexed['container']!, selectors: [rows[0]!['selector']!] };
  }
  const parse = async (extra: JsonObject) => {
    const p = await request(kind === 'html' ? 'archiver.parse.plan' : 'archiver.claude.extract.preview', { ...scope, ...extra });
    const result = await request(kind === 'html' ? 'archiver.parse.commit' : 'archiver.claude.extract.commit', kind === 'html' ? { plan: p['plan']! } : { plans: [p['plan']!] });
    const row = items(result)[0]!; assert(!row['error'], JSON.stringify(row)); return row;
  };
  const first = await parse({}), originalPath = String(first['path']), original = JSON.parse(await readFile(path.join(root, originalPath), 'utf8'));
  const markId = uuidV7(), markPath = `Marks/${markId}.json`;
  await commitRecords(root, [{ action: 'write', kind: 'mark', path: markPath, expected: null, value: { schema: 'cloudig/mark/1.0.0', mark_id: markId, target: first['archive']!, edited_at: timestamp, conversation_title: 'User title' } }]);
  const markBytes = await readFile(path.join(root, markPath));
  const moved = await parse({ directory: 'd_folder' });
  assert.equal(moved['archive'], first['archive']); assert(String(moved['path']).startsWith('Conversations/Folder/'));
  assert(!(await lstat(path.join(root, originalPath)).catch(() => undefined)));
  assert.equal((await parse({}))['path'], moved['path'], 'An unspecified internal destination does not silently relocate');
  const returned = await parse({ directory: 'root' }); assert.equal(returned['path'], originalPath); assert.equal(returned['archive'], first['archive']);
  assert(!(await lstat(path.join(root, String(moved['path']))).catch(() => undefined)));
  assert.deepEqual(await readFile(path.join(root, markPath)), markBytes);
  assert.equal(JSON.parse(await readFile(path.join(root, originalPath), 'utf8')).lifecycle.first_parsed_at, original.lifecycle.first_parsed_at);
  const retained = await parse({ directory: 'd_folder', preserve_previous: true });
  assert.notEqual(retained['archive'], first['archive']); assert(await lstat(path.join(root, originalPath)));
  assert.deepEqual(await readFile(path.join(root, markPath)), markBytes);
}));

test("partially parsed containers expose only their old Adapter outputs as updates, then clear them after reparse", async () => temporary(async (root, _runtime, engine) => {
  const originals = ['Old', 'Current', 'Unparsed'].map(name => ({ uuid: name, name, chat_messages: [{ uuid: name + '-u', sender: 'human', text: name }] }));
  await writeFile(path.join(root, 'Inbox/conversations.json'), JSON.stringify(originals));
  const source = (await scanRecordSources(root))[0]!;
  for (const [i, record] of originals.slice(0, 2).entries()) {
    const conversation = assembleConversationRecord({ ...extractClaudeRecord({ record, source: { file: 'conversations.json', bytes: source.bytes, sha256: source.sha256 } }), timestamp, parserVersion: PARSER_VERSION });
    const parser = obj(conversation['parser']);
    if (i === 0) obj(parser['adapter'])['version'] = '0.0.1';
    else parser['version'] = '0.0.1'; // Total Parser version alone is not an update signal.
    await savePreparedRecord(root, { conversation, sourcePath: source.path });
  }
  const request = call(engine), sources = await request('archiver.sources.query', { offset: 0, limit: 200 });
  const indexed = await request('archiver.claude.index', { source: items(sources)[0]!['capability']! });
  const query = (statuses?: string[]) => request('archiver.claude.records.query', { container: indexed['container']!, offset: 0, limit: 200, ...(statuses ? { statuses } : {}) });
  const before = await query(); assert.deepEqual(before['statuses'], { update: 1, parsed: 1, ready: 1 });
  const old = items(await query(['update'])); assert.equal(old.length, 1); assert.equal(old[0]!['title'], 'Old');
  const plan = await request('archiver.claude.extract.preview', { container: indexed['container']!, selectors: [old[0]!['selector']!] });
  const result = await request('archiver.claude.extract.commit', { plans: [plan['plan']!] }); assert.equal(result['completed'], 1);
  assert.equal(items(await query(['update'])).length, 0);
  assert.deepEqual((await query())['statuses'], { parsed: 2, ready: 1 });
  assert.equal((await withRecordSnapshot(root, () => readRecordCatalog(root))).conversations.length, 2, 'Updating does not parse the remaining record or duplicate the old output');
  await request("archiver.sources.rename",{source:items(sources)[0]!["capability"]!,stem:"Book"});
  const updated=items(await request("archiver.sources.query",{offset:0,limit:20}))[0]!;
  const again=await request("archiver.claude.index",{source:updated["capability"]!});
  assert.deepEqual((await request("archiver.claude.records.query",{container:again["container"]!,offset:0,limit:200}))["statuses"],{parsed:2,ready:1});
}));

test("missing source rows survive refresh until explicitly dismissed; retry limits and replacements use their own source bytes", async () => temporary(async (root, _runtime, engine) => {
  await copyFile(fixture, path.join(root, "Inbox/One.html")); const request = call(engine), first = items(await request("archiver.sources.query", { offset: 0, limit: 200 }))[0]!;
  const unit = { source: (await scanRecordSources(root))[0]! }; await recordParseFailure(root, unit, "bad content", true); assert.equal(items(await request("archiver.sources.query", { offset: 0, limit: 200 }))[0]!["status"], "failed");
  await recordParseFailure(root, unit, "bad content", true); const unsupported = items(await request("archiver.sources.query", { offset: 0, limit: 200 }))[0]!; assert.equal(unsupported["status"], "unsupported");
  assert.equal(items(await request("archiver.parse.plan", { sources: [unsupported["capability"]!] })).length, 0);
  await rm(path.join(root, "Inbox/One.html")); let missing = items(await request("archiver.sources.query", { offset: 0, limit: 200 }))[0]!; assert.equal(missing["status"], "missing");
  assert.equal(items(await request("archiver.sources.query", { offset: 0, limit: 200 }))[0]!["status"], "missing"); await request("archiver.source.dismissMissing", { source: missing["capability"]! }); assert.equal((await request("archiver.sources.query", { offset: 0, limit: 200 }))["total"], 0);
  await copyFile(fixture, path.join(root, "Inbox/One.html")); await assert.rejects(request("archiver.parse.plan", { sources: [first["capability"]!] }), { code: "CLOUDIG_SOURCE_CAPABILITY_STALE" });
}));

test("bulk missing-record cleanup covers the whole queue, keeps restored files and never changes the archive", async () => temporary(async (root, _runtime, engine) => {
  const request = call(engine), html = await readFile(fixture);
  await writeFile(path.join(root, "Inbox/Parsed.html"), html);
  await writeFile(path.join(root, "Inbox/Keep.html"), html);
  await writeFile(path.join(root, "Inbox/Restored.html"), html);
  for (let i = 0; i < 202; i++) await writeFile(path.join(root, "Inbox/Missing-" + i + ".txt"), "owned fixture");
  const observed = await request("archiver.sources.query", { offset: 0, limit: 200, search: "Parsed" });
  const plan = await request("archiver.parse.plan", { sources: [items(observed)[0]!["capability"]!] });
  const parsed = await request("archiver.parse.commit", { plan: plan["plan"]! });
  const archive = String(items(parsed)[0]!["path"]), archiveBefore = await readFile(path.join(root, archive));
  const settingsBefore = await readFile(path.join(root, "CloudigLibrary.json"));
  await rm(path.join(root, "Inbox/Parsed.html")); await rm(path.join(root, "Inbox/Restored.html"));
  for (let i = 0; i < 202; i++) await rm(path.join(root, "Inbox/Missing-" + i + ".txt"));
  const filtered = await request("archiver.sources.query", { offset: 0, limit: 1, search: "Restored", statuses: ["missing"] });
  assert.equal(items(filtered).length, 1);
  await writeFile(path.join(root, "Inbox/Restored.html"), html);
  const result = await request("archiver.source.dismissMissing", { source: items(filtered)[0]!["capability"]!, all_missing: true });
  assert.equal(result["dismissed"], 203);
  const remaining = await request("archiver.sources.query", { offset: 0, limit: 200 });
  assert.deepEqual(items(remaining).map(r => r["source_file"]).sort(), ["Keep.html", "Restored.html"]);
  assert.deepEqual(await readFile(path.join(root, archive)), archiveBefore);
  assert.deepEqual(await readFile(path.join(root, "CloudigLibrary.json")), settingsBefore);
  assert.deepEqual(await readFile(path.join(root, "Inbox/Restored.html")), html);
  await assert.rejects(request("archiver.source.dismissMissing", { source: items(remaining)[0]!["capability"]!, all_missing: "yes" }));
}));

test("Claude indexing keeps identical containers independent; title/date selection and partial batches produce ordinary Tree records", async () => temporary(async (root, _runtime, engine) => {
  const data = [{ uuid: "a", name: "Alpha", created_at: "2020-01-02T00:00:00Z", updated_at: "2022-01-01T00:00:00Z", chat_messages: [{ uuid: "u", sender: "human", text: "Question" }, { uuid: "a1", parent_message_uuid: "u", sender: "assistant", text: "One" }, { uuid: "a2", parent_message_uuid: "u", sender: "assistant", text: "Two" }] }, { uuid: "b", name: "Beta", created_at: "2021-01-01T00:00:00Z", updated_at: "2021-01-01T00:00:00Z", chat_messages: [] }];
  for (const name of ["First", "Second"]) await writeFile(path.join(root, `Inbox/${name}.json`), JSON.stringify(data)); const request = call(engine), list = await request("archiver.sources.query", { offset: 0, limit: 200, sort: "title" });
  const a = await request("archiver.claude.index", { source: items(list)[0]!["capability"]! }), b = await request("archiver.claude.index", { source: items(list)[1]!["capability"]! }); assert.notEqual(a["container"], b["container"]);
  const query = { container: a["container"]!, offset: 0, limit: 200, time_field: "created_at", direction: "asc" }, rows = await request("archiver.claude.records.query", query); assert.deepEqual(items(rows).map(r => r["title"]), ["Alpha", "Beta"]);
  assert.equal(items(await request("archiver.claude.records.query", { container: a["container"]!, snapshot: rows["snapshot"]!, offset: 1, limit: 1 }))[0]!["title"], "Beta");
  await assert.rejects(request("archiver.claude.records.query", { container: b["container"]!, snapshot: rows["snapshot"]!, offset: 1, limit: 1 }), { code: "CLOUDIG_QUERY_EXPIRED" });
  assert.equal(items(await request("archiver.claude.records.query", { ...query, search: "Question" })).length, 0, "title search never leaks into body");
  const selected = items(rows)[0]!["selector"]!, plan = await request("archiver.claude.extract.preview", { container: a["container"]!, selectors: [selected] }); assert.equal(items(plan).length, 1); await request("archiver.claude.extract.commit", { plans: [plan["plan"]!] });
  const fresh = await request("archiver.claude.records.query", query); assert.deepEqual(items(fresh).map(r => r["status"]), ["parsed", "ready"]);
  const second = await request("archiver.claude.records.query", { ...query, container: b["container"]! }); assert(items(second).every(r => r["status"] === "ready"));
  const catalog = await withRecordSnapshot(root, () => readRecordCatalog(root)), c = JSON.parse(await readFile(path.join(root, catalog.conversations[0]!.path), "utf8")); assert.deepEqual((readingOccurrences(c.messages) as any[]).map((m: JsonObject) => [m["id"], m["parent"] ?? null]), [["u", null], ["a1", "u"], ["a2", "u"]]);
}));

test("legacy invalid capture falls back across lists and Claude parsing; explicit repair preserves UUID/Mark", async () => temporary(async (root, _runtime, engine) => {
  const data = JSON.stringify([{ uuid: "a", name: "Capture repair", created_at: "2024-01-02T00:00:00Z", chat_messages: [{ uuid: "u", sender: "human", text: "Original message", created_at: "2024-01-02T00:00:00Z" }] }]);
  const hash = createHash("sha256").update(data).digest("hex"); await mkdir(path.join(root, "appdata/imports"), { recursive: true });
  for (const [name, at] of [["Unknown", "1980-01-01T00:00:00Z"], ["Older", "2024-01-02T00:00:00Z"], ["Newer", "2026-01-02T00:00:00Z"]]) {
    const file = `Inbox/${name}.json`; await writeFile(path.join(root, file), data);
    await utimes(path.join(root, file), new Date("1980-01-01T00:00:00Z"), new Date("1980-01-01T00:00:00Z"));
    await writeFile(path.join(root, recordImportOriginPath(file)), JSON.stringify({ schema: "cloudig/source-import/1.0.0", path: file, sha256: hash, captured: { at, from: "filesystem:last_write_time" } }));
  }
  const request = call(engine), capturedAt = new Date((await lstat(path.join(root, "Inbox/Unknown.json"))).birthtimeMs).toISOString();
  for (const sort of ["captured_asc", "captured_desc", "modified_asc", "modified_desc"]) {
    const rows = items(await request("archiver.sources.query", { offset: 0, limit: 200, sort }));
    // All three filesystem mtimes are 1980. Only capture order uses the import receipts.
    assert.deepEqual(rows.map(r => r["filename"]), sort.startsWith("modified") ? ["Newer.json","Older.json","Unknown.json"]
      : sort.endsWith("asc") ? ["Older.json", "Newer.json", "Unknown.json"] : ["Unknown.json", "Newer.json", "Older.json"]);
    assert.equal(rows.find(r => r["filename"] === "Unknown.json")!["captured_at"], capturedAt);
  }
  const list = await request("archiver.sources.query", { offset: 0, limit: 200, sort: "title" });
  const source = items(list).find(row => row["filename"] === "Unknown.json")!;
  const indexed = await request("archiver.claude.index", { source: source["capability"]! }); assert.equal(obj(indexed["source"])["captured_at"], capturedAt);
  const query = { container: indexed["container"]!, offset: 0, limit: 200 };
  const row = items(await request("archiver.claude.records.query", query))[0]!;
  const parse = async () => { const plan = await request("archiver.claude.extract.preview", { container: indexed["container"]!, selectors: [row["selector"]!] }); return request("archiver.claude.extract.commit", { plans: [plan["plan"]!] }); };
  await parse();
  const catalog = await withRecordSnapshot(root, () => readRecordCatalog(root)), saved = catalog.conversations[0]!, file = path.join(root, saved.path);
  const original = JSON.parse(await readFile(file, "utf8")); assert.equal(original.source.captured_at, capturedAt); assert.equal(original.source.captured_from, "filesystem:creation_time");
  const markId = uuidV7(), markPath = `Marks/${markId}.json`, mark = { schema: "cloudig/mark/1.0.0", mark_id: markId, target: original.conversation_id, edited_at: timestamp, conversation_title: "My title" };
  await commitRecords(root, [{ action: "write", kind: "mark", path: markPath, value: mark, expected: null }]); const markBytes = await readFile(path.join(root, markPath));
  original.source.captured_at = "1980-01-01T00:00:00.000Z"; original.source.captured_from = "filesystem:last_write_time";
  original.parser.adapter.version = "2.0.2";
  const oldBytes = JSON.stringify(original); await writeFile(file, oldBytes);
  // Seed a consistent old-version result and its history, not a user-edited file.
  for (const entry of await readdir(path.join(root, "appdata/parse-history"))) {
    const historyFile = path.join(root, "appdata/parse-history", entry), history = JSON.parse(await readFile(historyFile, "utf8"));
    if (history.output.conversation_id === original.conversation_id) { history.output.sha256 = createHash("sha256").update(oldBytes).digest("hex"); history.parser = original.parser; await writeFile(historyFile, JSON.stringify(history)); }
  }
  assert.equal(items(await request("archiver.claude.records.query", query))[0]!["status"], "update", "new Adapter waterline offers explicit repair");
  assert.equal(JSON.parse(await readFile(file, "utf8")).source.captured_at, original.source.captured_at, "listing is not migration");
  await parse();
  const repaired = JSON.parse(await readFile(file, "utf8")); assert.equal(repaired.source.captured_at, capturedAt); assert.equal(repaired.source.captured_from, "filesystem:creation_time");
  assert.equal(repaired.conversation_id, original.conversation_id); assert.equal(repaired.lifecycle.first_parsed_at, original.lifecycle.first_parsed_at);
  assert.deepEqual(repaired.messages, original.messages); assert.deepEqual(await readFile(path.join(root, markPath)), markBytes);
}));

test("System Log capabilities reject changed groups and deletion never deletes Inbox or another record's diagnostics", async () => temporary(async root => {
  const file = "Inbox/errors.json"; await writeFile(path.join(root, file), "[]"); const logs = new RecordSystemLogEngineCommands(root), request = call(logs);
  await updateRecordSystemLog(root, [{ path: file, locator: "a", recorded_at: timestamp, errors: [{ source: "parser", message: "A" }] }]); const first = items(await request("systemLog.list", { offset: 0, limit: 100 }))[0]!;
  assert.equal((await request("systemLog.reveal", { file: first["capability"]! }))["path"], file);
  await updateRecordSystemLog(root, [{ path: file, locator: "b", recorded_at: timestamp, errors: [{ source: "parser", message: "B" }] }]); await assert.rejects(request("systemLog.delete", { file: first["capability"]! }), { code: "CLOUDIG_SYSTEM_LOG_CAPABILITY_STALE" });
  const fresh = items(await request("systemLog.list", { offset: 0, limit: 100 }))[0]!; assert.equal((fresh["errors"] as JsonObject[]).length, 2); await request("systemLog.delete", { file: fresh["capability"]! }); assert.equal(await readFile(path.join(root, file), "utf8"), "[]"); assert.deepEqual((await readRecordSystemLog(root))["files"], []); logs.close();
}));

test("native-style staged bytes import through the real Engine, then parse; failed Claude indexing enters only System Log", async () => temporary(async (root, runtime, engine) => {
  const bytes = await readFile(fixture), picker = `p_${"a".repeat(43)}`, directory = path.join(runtime, "Pickers", picker); await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "payload.bin"), bytes); await writeFile(path.join(directory, "manifest.json"), JSON.stringify({ schema: "cloudig/picker/1.0.0", picker, filename: "Imported(2).html", bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), captured_at: "2020-01-01T00:00:00Z", captured_from: "filesystem:creation_time", modified_at: "2021-01-01T00:00:00Z" }));
  const events: JsonObject[] = [], request = call(engine, events), imported = await request("source.import", { pickers: [picker] }); assert.equal(imported["state"], "completed"); assert.equal(items(imported)[0]!["filename"], "Imported(2).html"); assert(events.some(e => e["bytes"]));
  const list = await request("archiver.sources.query", { offset: 0, limit: 200 }), plan = await request("archiver.parse.plan", { sources: [items(list)[0]!["capability"]!] }); await request("archiver.parse.commit", { plan: plan["plan"]! });
  const catalog = await withRecordSnapshot(root, () => readRecordCatalog(root)); assert.equal(obj(catalog.conversations[0]!.header["title"])["filename"], "Imported(2)"); assert.deepEqual(await readFile(path.join(root, "Inbox/Imported(2).html")), bytes);
  await writeFile(path.join(root, "Inbox/bad.json"), "{}"); const bad = items(await request("archiver.sources.query", { offset: 0, limit: 200 })).find(r => r["source_file"] === "bad.json")!;
  await assert.rejects(request("archiver.claude.index", { source: bad["capability"]! }), { code: "CLOUDIG_ARCHIVER_OPERATION_FAILED" });
  const log = await readRecordSystemLog(root); assert.equal((log["files"] as JsonObject[])[0]!["path"], "Inbox/bad.json"); assert.equal(obj(((log["files"] as JsonObject[])[0]!["errors"] as JsonObject[])[0])["code"], "claude-index-failed");
  await writeFile(path.join(root, "Inbox/bad.json"), "[]"); const fixed = items(await request("archiver.sources.query", { offset: 0, limit: 200 })).find(r => r["source_file"] === "bad.json")!; await request("archiver.claude.index", { source: fixed["capability"]! }); assert.deepEqual((await readRecordSystemLog(root))["files"], []);
}));

test("a newer download offers incremental settings exactly once per device and keeps the independent copies",async()=>temporary(async(root,_,engine)=>{
  const request=call(engine),id=uuidV7();
  for(let n=1;n<=3;n++){
    const rows:JsonObject[]=[{type:"session",version:4,id,createdAt:timestamp,delegationDepth:0}];
    for(let i=0;i<n;i++)rows.push({seq:i+1,type:"user/message",data:{source:{kind:"user"},content:"row "+i}});
    await writeFile(path.join(root,"Inbox","session.v4.jsonl"),rows.map(r=>JSON.stringify(r)).join("\n")+"\n");
    const scan=await request("archiver.sources.query",{offset:0,limit:50});
    const plan=await request("archiver.parse.plan",{sources:[items(scan)[0]!["capability"]!]});
    const result=await request("archiver.parse.commit",{plan:plan["plan"]!});
    assert.equal(result["completed"],1);
    assert.equal(Boolean(result["offer_incremental"]),n===2);
    assert.equal(items(result)[0]!["status"],"created");
  }
  assert.equal((await readdir(path.join(root,"Conversations"))).length,3);
}));

test("two versions in the first batch are both saved, prompt once and isolate a restored UUID conflict", async () => temporary(async (root, _runtime, engine) => {
  const request = call(engine);
  const query = async () => items(await request("archiver.sources.query", { offset: 0, limit: 20 }));
  const parse = async (sources: string[]) => {
    const plan = await request("archiver.parse.plan", { sources, one_click: !sources.length });
    return request("archiver.parse.commit", { plan: plan["plan"]! });
  };
  const write = async (file: string, n: number) => {
    const rows = [{ type:"session", version:4, id:"7ad01234-7437-4000-bd06-3481ea229874", createdAt:timestamp, delegationDepth:0 },
      ...Array.from({ length:n }, (_,i) => ({seq:i+1, type:"user/message", data:{source:{kind:"user"},content:"Step "+i}}))];
    await writeFile(path.join(root,"Inbox",file),rows.map(row=>JSON.stringify(row)).join("\n")+"\n");
  };
  await write("first.jsonl",1); await write("second.jsonl",2);
  const batch = await parse([]);
  assert.equal(batch["completed"],2);
  assert.equal(new Set(items(batch).map(item=>item["archive"])).size,2);
  assert.equal(batch["new_versions"],1);
  assert.equal(batch["offer_incremental"],true);
  const original = path.join(root,String(items(batch)[0]!["path"]));
  const duplicate = path.join(root,"Archives","recovered.json");
  const bytes = await readFile(original);
  await copyFile(original,duplicate);
  assert.deepEqual((await query()).map(row=>row["status"]),["complete","complete"],"the proven output is still present");
  const moved = path.join(root,"Conversations","moved.json");
  await rename(original,moved);
  await write("third.jsonl",3);
  const rows = await query();
  assert.deepEqual(rows.map(row=>row["status"]).sort(),["complete","failed","pending"]);
  const conflict = rows.find(row=>row["status"]==="failed")!;
  assert.match(String(conflict["error"]),/UUID conflict/);
  const retry = await parse([String(conflict["capability"])]);
  assert.equal(retry["failed"],1);
  assert.match(String(items(retry)[0]!["message"]),/UUID conflict/);
  const other = await parse([]);
  assert.equal(other["completed"],1);
  assert.equal(other["offer_incremental"],undefined);
  assert.deepEqual(await readFile(moved),bytes);
  assert.deepEqual(await readFile(duplicate),bytes);
  await rename(duplicate, path.join(root,"recovered-copy.json"));
  assert.deepEqual((await query()).map(row=>row["status"]),["complete","complete","complete"]);
}));

test("one-click confirmation only removes rows from the original plan, including across preview pages",async()=>temporary(async(root,runtime,engine)=>{
  const request=call(engine);
  for(const name of ["One","Two","Three"])await copyFile(fixture,path.join(root,"Inbox",name+".html"));
  const plan=await request("archiver.parse.plan",{sources:[],one_click:true});
  assert.equal(plan["total"],3);
  const args={plans:[plan["plan"]!],directory:"root"};
  for(const include of ["000","1","0111","x01",true])await assert.rejects(request("archiver.parse.retarget",{...args,include}));
  const part=items(await request("archiver.parse.items",{plan:plan["plan"]!,offset:1,limit:1}))[0]!;
  await copyFile(fixture,path.join(root,"Inbox/After.html"));
  const shrunk=await request("archiver.parse.retarget",{plans:args.plans,include:"010"});
  const cap=(shrunk["plans"] as string[])[0]!;
  const preview=await request("archiver.parse.items",{plan:cap,offset:0,limit:10});
  assert.equal(preview["total"],1);
  assert.equal(items(preview)[0]!["filename"],part["filename"]);
  assert.equal((await request("archiver.parse.commit",{plan:cap}))["completed"],1);
  assert.equal((await readdir(path.join(root,"Conversations"))).filter(n=>n.endsWith(".json")).length,1);
  assert.equal((await request("archiver.parse.plan",{sources:[],one_click:true}))["total"],3);
}));


test("trust follows the original through nested Inbox, parsing, moves and replacement",async()=>temporary(async(root,_runtime,engine)=>{
  const {TrustBook,trustForReading,setTrust}=await import("../../../src/adapters/library-data/file-trust.mts");
  const req=call(engine);
  const query=async()=>items(await req("archiver.sources.query",{offset:0,limit:20}));
  await req("trust.directory.update",{path:"Inbox",action:"create",name:"Mine"});
  await copyFile(fixture,path.join(root,"Inbox/Mine/old.html"));
  await req("trust.directory.update",{path:"Inbox/Mine",action:"level",level:"trusted",apply:false});
  assert.equal((await query())[0]!["trust"],"standard");
  await copyFile(fixture,path.join(root,"Inbox/Mine/new.html"));
  let rows=await query();assert.equal(rows.length,2);assert.deepEqual(rows.map(row=>row["trust"]).sort(),["standard","trusted"]);
  const cap=rows.find(row=>row["trust"]==="trusted")!["capability"]!;
  const plan=await req("archiver.parse.plan",{sources:[cap]});
  await req("archiver.parse.commit",{plan:plan["plan"]!});
  const item=(await withRecordSnapshot(root,()=>readRecordCatalog(root))).conversations[0]!;
  // Older prompt preferences are inert. Only the device-verified file grant matters.
  const legacy=path.join(root,"appdata/device/work-prompts.json");
  await mkdir(path.dirname(legacy),{recursive:true});
  await writeFile(legacy,'{"approved":null}');
  assert.deepEqual(await trustForReading(root,item),{level:"trusted",key:item.sha256});
  assert.equal(await readFile(legacy,"utf8"),'{"approved":null}');
  const proofFile=path.join(root,"appdata/trust.json");
  const proof=JSON.parse(await readFile(proofFile,"utf8"));
  proof.files[item.path].grant="foreign";
  proof.folders["Inbox/Mine"]="foreign";
  await writeFile(proofFile,JSON.stringify(proof));
  assert.equal((await trustForReading(root,item)).level,"standard");
  assert.equal((await TrustBook.read(root)).directory("Inbox/Mine"),"standard");
  await setTrust(root,[item],"untrusted");
  assert.equal((await trustForReading(root,item)).level,"untrusted");
  const original=await readFile(path.join(root,item.path));
  await req("trust.directory.update",{path:"Inbox/Mine",action:"level",level:"untrusted",apply:true});
  await req("trust.directory.update",{path:"Inbox/Mine",action:"rename",name:"Shared"});
  rows=await query();assert.ok(rows.every(r=>r["trust"]==="untrusted"));assert.equal(rows.length,2);
  assert.ok(items(await req("archiver.sources.query",{offset:0,limit:20})).every(r=>r["trust"]==="untrusted"));
  assert.equal((await TrustBook.read(root)).directory("Inbox/Shared"),"untrusted");
  await assert.rejects(req("trust.directory.update",{path:"Inbox/Shared",action:"delete"}));
  await assert.rejects(req("trust.directory.update",{path:"Inbox/../Conversations",action:"level",level:"trusted",apply:true}));
  await req("archiver.trust.set",{sources:rows.map(r=>r["capability"]!),level:"trusted"});
  await rename(path.join(root,"Inbox/Shared/new.html"),path.join(root,"Inbox/test.html"));
  const afterMove=await query();
  assert.equal(afterMove.find(r=>r["source_file"]==="test.html")?.["trust"],"trusted");
  const locked=afterMove.find(r=>r["source_file"]==="Shared/old.html")!;
  assert.deepEqual([locked["trust"],locked["file_trust"],locked["isolated_by"]],["untrusted","trusted","Inbox/Shared"]);
  await writeFile(path.join(root,"Inbox/test.html"),"different");
  assert.equal((await query()).filter(r=>r["trust"]==="trusted").length,0);
  assert.deepEqual(await readFile(path.join(root,item.path)),original);
  assert.equal((await trustForReading(root,item)).level,"untrusted");
}));

test("roots never grant blanket trust, even in older settings; explicit subfolders and file grants survive",async()=>temporary(async(root,_runtime,engine)=>{
  const req=call(engine),roots=["Inbox","Conversations","Archives"];
  const {TrustBook}=await import("../../../src/adapters/library-data/file-trust.mts");
  const {upgradeLibraryMetadata}=await import("../../../src/adapters/library-data/record-preferences.mts");
  const file=path.join(root,"CloudigLibrary.json");
  const old=JSON.parse(await readFile(file,"utf8"));
  old.settings.directory_trust=Object.fromEntries(roots.map(dir=>[dir,"trusted"]));
  await writeFile(file,JSON.stringify(old));
  const before=await readFile(file),book=await TrustBook.read(root);
  const corrected=obj(obj(upgradeLibraryMetadata(old)["settings"])["directory_trust"]);
  for(const dir of roots){
    assert.equal(book.dirs.get(dir),"standard");
    assert.equal(book.directory(dir),"standard");
    assert.equal(book.directory(dir+"/new"),"standard");
    assert.equal(corrected[dir],"standard");
    assert.throws(()=>book.setDirectory(dir,"trusted"),/root folder/);
    for(const apply of [false,true])await assert.rejects(req("trust.directory.update",{path:dir,action:"level",level:"trusted",apply}),/root folder/);
  }
  for(const row of (await req("trust.directories",{}))["directories"] as JsonObject[]){
    if(roots.includes(String(row["path"])))assert.deepEqual([row["allowTrusted"],row["pending"],row["level"]],[false,false,"standard"]);
  }
  assert.deepEqual(await readFile(file),before);
  await req("trust.directory.update",{path:"Inbox",action:"create",name:"Verified"});
  await req("trust.directory.update",{path:"Inbox/Verified",action:"level",level:"trusted",apply:false});
  await req("trust.directory.update",{path:"Inbox",action:"level",level:"untrusted",apply:false});
  await copyFile(fixture,path.join(root,"Inbox/a.html"));
  await copyFile(fixture,path.join(root,"Inbox/Verified/b.html"));
  const query=async()=>items(await req("archiver.sources.query",{offset:0,limit:10}));
  const files=await query();
  assert.equal(files.find(row=>row["source_file"]==="a.html")?.["trust"],"untrusted");
  const sub=files.find(row=>row["source_file"]==="Verified/b.html")!;
  assert.deepEqual([sub["trust"],sub["file_trust"],sub["isolated_by"]],["untrusted","trusted","Inbox"]);
  const plan=await req("archiver.parse.plan",{sources:[sub["capability"]!]});
  await req("archiver.parse.commit",{plan:plan["plan"]!});
  const [saved]=(await withRecordSnapshot(root,()=>readRecordCatalog(root))).conversations;
  assert.equal(await (await TrustBook.read(root)).observe(saved!), "untrusted");
  await req("archiver.trust.set",{sources:files.map(row=>row["capability"]!),level:"trusted"});
  await req("trust.directory.update",{path:"Inbox",action:"level",level:"standard",apply:false});
  assert.ok((await query()).every(row=>row["trust"]==="trusted"));
  assert.equal((await TrustBook.read(root)).directory("Inbox/Verified"),"trusted");
}));

test("folder shields apply at creation without upgrading duplicates or changing the parent",async()=>temporary(async(root,_runtime,engine)=>{
  const req=call(engine), {TrustBook}=await import("../../../src/adapters/library-data/file-trust.mts");
  const {createRecordDirectory}=await import("../../../src/adapters/library-data/record-file-operations.mts");
  for(const parent of ["Inbox","Conversations"]){
    const create=(name:string,level?:string)=>parent==="Inbox"?
      req("trust.directory.update",{path:parent,action:"create",name,...(level?{level}:{})}):
      createRecordDirectory(root,name,undefined,level);
    await req("trust.directory.update",{path:parent,action:"level",level:"untrusted",apply:false});
    await create("Inherit");await create("Basic","standard");await create("Allowed","trusted");
    await assert.rejects(create("Basic","trusted"));
    await assert.rejects(create("Invalid","other"));
    assert(!(await readdir(path.join(root,parent))).includes("Invalid"));
    const book=await TrustBook.read(root);
    assert.equal(book.directory(parent),"untrusted");
    assert.equal(book.directory(parent+"/Inherit"),"untrusted");
    assert.equal(book.dirs.has(parent+"/Inherit"),false);
    assert.equal(book.directory(parent+"/Basic"),"standard");
    assert.equal(book.directory(parent+"/Allowed"),"trusted");
  }
  await req("trust.directory.update",{path:"Inbox/Allowed",action:"create",name:"Child",level:"untrusted"});
  assert.equal((await TrustBook.read(root)).directory("Inbox/Allowed/Child"),"untrusted");
}));

test("Inbox folders bound counts, snapshots, one-click plans and clear-missing independently of output folders", async () => temporary(async (root,_runtime,engine) => {
  const request=call(engine);
  for(const dir of ["Work/A/Nested","Work/B","Work2","Empty"]) await mkdir(path.join(root,"Inbox",dir),{recursive:true});
  for(const file of ["Top","Work/Own","Work/A/Nested/Inner","Work/B/Other","Work2/Outside"]) await copyFile(fixture,path.join(root,"Inbox",file+".html"));
  await writeFile(path.join(root,"Inbox/Work/A/raw.txt"),"unsupported");
  const query=(extra:JsonObject={})=>request("archiver.sources.query",{offset:0,limit:200,...extra});
  const all=await query();
  const outside=items(all).find(r=>r["source_file"]==="Work2/Outside.html")!["capability"]!;
  const work={trees:["Inbox/Work"],direct:[]};
  const sub={trees:["Inbox/Work/A"],direct:["Inbox/Work"]};
  const filtered=await query({inbox_scope:sub,limit:1,sort:"title"});
  assert.equal(filtered["total"],3);
  assert.equal(obj(filtered["stats"])["files"],3);
  assert.equal(obj(filtered["statuses"])["pending"],2);
  assert.equal(obj(filtered["statuses"])["unsupported"],1);
  assert.ok((filtered["folders"] as JsonObject[]).some(d=>d["path"]==="Inbox/Empty" && d["count"]===0));
  const rest=await request("archiver.sources.query",{snapshot:filtered["snapshot"]!,offset:1,limit:200});
  assert.deepEqual([...items(filtered),...items(rest)].map(r=>r["source_file"]).sort(),["Work/A/Nested/Inner.html","Work/A/raw.txt","Work/Own.html"]);
  assert.equal((await query({inbox_scope:work,statuses:["pending"]}))["total"],3);
  assert.equal((await query({inbox_scope:{trees:[],direct:["Inbox"]}}))["total"],1);
  const plan=(scope:JsonObject,sources:string[]=[])=>request("archiver.parse.plan",{sources,one_click:true,inbox_scope:scope});
  assert.deepEqual(items(await plan(work)).map(r=>r["filename"]).sort(),["Work/A/Nested/Inner.html","Work/B/Other.html","Work/Own.html"]);
  await assert.rejects(plan(sub,[String(outside)]));
  for(const bad of [{trees:[],direct:[]},{trees:["Inbox/../Work"],direct:[]},{trees:["Conversations"],direct:[]}])await assert.rejects(plan(bad));
  assert.equal((await plan({trees:["Inbox/Gone"],direct:[]}))["total"],0);
  const ready=await plan(sub);
  assert.deepEqual(items(ready).map(r=>r["filename"]).sort(),["Work/A/Nested/Inner.html","Work/Own.html"]);
  await request("archiver.parse.commit",{plan:ready["plan"]!});
  assert.deepEqual(items(await plan(work)).map(r=>r["filename"]),["Work/B/Other.html"]);
  for(const leaf of ["Work/Own.html","Work2/Outside.html"])await rename(path.join(root,"Inbox",leaf),path.join(root,path.basename(leaf)));
  const missing=await query({statuses:["missing"],inbox_scope:work});
  assert.equal(missing["total"],1);
  await request("archiver.source.dismissMissing",{source:items(missing)[0]!["capability"]!,all_missing:true,inbox_scope:work});
  assert.deepEqual(items(await query({statuses:["missing"]})).map(r=>r["source_file"]),["Work2/Outside.html"]);
}));

test("archive isolation caps an existing grant without overwriting it, including nested folders and reparse",async()=>temporary(async(root,_runtime,engine)=>{
  const req=call(engine);
  const {TrustBook,trustForReading,setTrust}=await import("../../../src/adapters/library-data/file-trust.mts");
  const {moveRecordConversation}=await import("../../../src/adapters/library-data/record-file-operations.mts");
  const {recordFileIdentity}=await import("../../../src/adapters/storage/record-store.mts");
  const setDir=(path:string,level:string,apply=false)=>req("trust.directory.update",{action:"level",path,level,apply});
  const current=async()=>(await withRecordSnapshot(root,()=>readRecordCatalog(root))).conversations[0]!;
  const move=async(name?:string)=>{
    const c=await current();
    await moveRecordConversation(root,{id:String(c.header["conversation_id"]),path:c.path,conversationSha:c.sha256,markSha:null},"Conversations",
      name?{name,identity:await recordFileIdentity(root,"Conversations/"+name,"directory")}:undefined);
  };
  await mkdir(path.join(root,"Conversations/Folder"));
  await setDir("Conversations/Folder","untrusted");
  await copyFile(fixture,path.join(root,"Inbox/a.html"));
  const row=items(await req("archiver.sources.query",{offset:0,limit:10}))[0]!;
  await req("archiver.trust.set",{sources:[row["capability"]!],level:"trusted"});
  const parse=async()=>{const p=await req("archiver.parse.plan",{sources:[row["capability"]!],directory:"d_folder"});
    assert.equal((await req("archiver.parse.commit",{plan:p["plan"]!}))["completed"],1)};
  await parse();
  for(let pass=0;pass<2;pass++){
    const locked=await trustForReading(root,await current());
    assert.deepEqual([locked.level,locked.file_trust,locked.isolated_by],["untrusted","trusted","Conversations/Folder"]);
    if(!pass)await parse();
  }
  await move(); assert.equal((await trustForReading(root,await current())).level,"trusted");
  await move("Folder");assert.equal((await trustForReading(root,await current())).level,"untrusted");
  await setDir("Conversations/Folder","trusted");
  await setDir("Conversations","untrusted");
  const locked=await trustForReading(root,await current());
  assert.deepEqual([locked.level,locked.isolated_by],["untrusted","Conversations"]);
  await setTrust(root,[await current()],"standard");
  assert.equal((await trustForReading(root,await current())).level,"untrusted");
  await setDir("Conversations","standard");
  assert.equal((await trustForReading(root,await current())).level,"standard");
  await setDir("Conversations/Folder","untrusted",true);
  await move();assert.equal((await trustForReading(root,await current())).level,"untrusted");
}));

test("directory isolation survives case changes and excludes nested restrictions from bulk grants",()=>temporary(async(root,_runtime,engine)=>{
  const {TrustBook}=await import("../../../src/adapters/library-data/file-trust.mts");
  const req=call(engine);
  const level=(dir:string,level:string,apply=false)=>req("trust.directory.update",{action:"level",path:dir,level,apply});
  const name="Inbox/Parent/Locked/Sub/file.html";
  await mkdir(path.dirname(path.join(root,name)),{recursive:true});
  await copyFile(fixture,path.join(root,name));
  const file={path:name,sha256:createHash("sha256").update(await readFile(fixture)).digest("hex")};
  await level("Inbox/Parent/Locked","untrusted");
  await level("Inbox/Parent","trusted",true);
  await level("Inbox/Parent/Locked/Sub","trusted",true);
  const book=await TrustBook.read(root);
  assert.equal(book.folderView("Inbox/PARENT/locked/SUB").trust,"untrusted");
  assert.equal(book.directory("Inbox/parent"),"trusted");
  assert.equal(await book.observe({...file,path:"Inbox/PARENT/LOCKED/sub/FILE.html"}),"standard");
  assert.equal(book.rows.size,1);
  book.set(file,"untrusted");
  assert.equal(await book.observe({...file,path:name.toUpperCase().replace("INBOX/","Inbox/")}),"untrusted");
  await level("Inbox/Parent/Locked","standard");
  assert.equal(await (await TrustBook.read(root)).observe(file),"standard");
}));

test("a second copy cannot consume a departed file's restriction or an unrelated family candidate",()=>temporary(async root=>{
  const {TrustBook}=await import("../../../src/adapters/library-data/file-trust.mts");
  const sha256="a".repeat(64);
  const initial=new TrustBook(root);
  initial.set({path:"Inbox/gone.html",sha256},"untrusted");
  initial.set({path:"Conversations/gone.json",sha256},"untrusted");
  initial.setDirectory("Inbox/Own","trusted");await initial.flush();
  const book=await TrustBook.read(root);
  for(const file of ["Inbox/first.html","Inbox/Own/second.html","Conversations/new.json"])
    assert.equal(await book.observe({path:file,sha256}),"untrusted");
}));

test("Windows removal, restoration and same-name replacement keep trust bound to content",()=>temporary(async(root,_runtime,engine)=>{
  const req=call(engine),query=async()=>items(await req("archiver.sources.query",{offset:0,limit:200}));
  const relative="Inbox/My files/export.html",location=path.join(root,relative);
  await req("trust.directory.update",{path:"Inbox",action:"create",name:"My files"});
  await req("trust.directory.update",{path:"Inbox/My files",action:"level",level:"trusted",apply:false});
  const source=await readFile(fixture);
  await writeFile(location,source);
  const row=async()=>(await query()).find(v=>v["source_file"]==="My files/export.html")!;
  const first=await row();assert.equal(first["trust"],"trusted");
  await req("archiver.trust.set",{sources:[first["capability"]!],level:"untrusted"});
  const outside=path.join(root,"outside.html");
  await rename(location,outside);assert.equal((await row())["status"],"missing");
  const index=JSON.parse(await readFile(path.join(root,"appdata/trust.json"),"utf8"));
  assert(!Object.hasOwn(index.files,relative));
  await rename(outside,location);assert.equal((await row())["trust"],"untrusted","same bytes restored");
  await rename(location,outside);await query();
  await writeFile(location,Buffer.concat([source,Buffer.from(" ")]));
  assert.equal((await row())["trust"],"trusted","different file after confirmed absence");
  await writeFile(location,Buffer.concat([source,Buffer.from("  ")]));
  assert.equal((await row())["trust"],"standard","in-place replacement cannot inherit a grant");
}));

test("local sessions respect the chosen Inbox, nested isolation, collisions and old root receipts",()=>temporary(async(root,runtime,engine)=>{
  const req=call(engine),directory=path.join(runtime,"test-origin");
  await mkdir(directory);
  await mkdir(path.join(root,"appdata/device"),{recursive:true});
  await writeFile(path.join(root,"appdata/device/agent-sillytavern.json"),JSON.stringify({directory}));
  const body=JSON.stringify({chat_metadata:{},user_name:"Test",character_name:"Bot"})+"\n"+
    JSON.stringify({is_user:true,name:"Test",mes:"Morning clouds"})+"\n";
  await writeFile(path.join(directory,"garden.jsonl"),body);
  const row=async()=>items(await req("archiver.agent.sessions",{platform:"sillytavern",offset:0,limit:10}))[0]!;
  const key=(await row())["key"]!;
  const initial=await req("archiver.agent.import",{key});
  assert.equal(initial["savedPath"],"Inbox/garden.jsonl");
  assert.equal((await row())["savedPath"],initial["savedPath"]);
  for(const inbox of ["Conversations","Inbox/../Conversations","Inbox/garden.jsonl","Inbox/x.json.assets","Inbox/missing"]){
    await assert.rejects(req("archiver.agent.import",{key,inbox}));
  }
  const inbox="Inbox/Personal/Texts";
  await req("trust.directory.update",{action:"create",path:"Inbox",name:"Personal",level:"untrusted"});
  await req("trust.directory.update",{action:"create",path:"Inbox/Personal",name:"Texts"});
  await writeFile(path.join(root,inbox,"garden.jsonl"),"untouched");
  const saved=await req("archiver.agent.import",{key,inbox});
  const target=inbox+"/"+String(saved["filename"]);
  assert.notEqual(saved["filename"],"garden.jsonl");
  assert.equal(saved["savedPath"],target);
  assert.equal(await readFile(path.join(root,target),"utf8"),body);
  assert.equal(await readFile(path.join(root,inbox,"garden.jsonl"),"utf8"),"untouched");
  const prior=await row();assert.equal(prior["status"],"imported");assert.equal(prior["savedPath"],target);
  const listed=items(await req("archiver.sources.query",{offset:0,limit:100}));
  assert.equal(listed.find(r=>"Inbox/"+r["source_file"]===target)?.["trust"],"untrusted");
  const selected=listed.find(r=>"Inbox/"+r["source_file"]===target)!;
  await req("archiver.sources.rename",{source:selected["capability"]!,stem:"Imported"});
  assert.equal((await row())["savedPath"],inbox+"/Imported.jsonl");
  assert.equal((await row())["status"],"imported");
  assert.equal(items(await req("archiver.sources.query",{offset:0,limit:100})).find(r=>r["source_file"]==="Personal/Texts/Imported.jsonl")?.["trust"],"untrusted");
  await rename(path.join(root,inbox,"Imported.jsonl"),path.join(directory,"renamed.txt"));
  assert.equal((await row())["savedPath"],undefined);
}));

test("Inbox defaults to latest arrival even for a much older source; capture sort stays independent", async()=>temporary(async(root,_runtime,engine)=>{
  const request=call(engine), query=(sort?:string)=>request("archiver.sources.query",{offset:0,limit:200,...(sort?{sort}:{})});
  const place=async(name:string,date:string)=>{
    const file=path.join(root,"Inbox",name);await writeFile(file,"[]");await utimes(file,new Date(date),new Date(date));
  };
  await place("A.json","2024-01-01T00:00:00Z");
  const first = items(await query())[0]!;
  await place("Z.json","2022-01-01T00:00:00Z");
  assert.deepEqual(items(await query()).map(r=>r["filename"]),["Z.json","A.json"]);
  assert.equal(items(await query("imported_asc"))[0]!["imported_at"],first["imported_at"]);
  assert.equal(items(await query("captured_desc"))[0]!["filename"],"A.json");
  assert.equal(items(await query("captured_asc"))[0]!["filename"],"Z.json");
}));

test("same-scan arrivals use capture time then name in both directions, including across pages", async()=>temporary(async(root,_runtime,engine)=>{
  const request=call(engine);
  for(const [name,day] of [["A",2],["B",1],["C",3],["D",2]] as const){
    const file=path.join(root,"Inbox",name+".json"),d=new Date(Date.UTC(2024,0,day));
    await writeFile(file,"[]");await utimes(file,d,d);
  }
  const inbox=async(sort:string)=>{
    const first=await request("archiver.sources.query",{sort,offset:0,limit:2});
    const last=await request("archiver.sources.query",{snapshot:first["snapshot"]!,offset:2,limit:2});
    const all=[...items(first),...items(last)];
    assert.equal(new Set(all.map(r=>r["imported_at"])).size,1);
    return all.map(r=>r["filename"]);
  };
  assert.deepEqual(await inbox("imported_desc"),["C.json","D.json","A.json","B.json"]);
  assert.deepEqual(await inbox("imported_asc"),["B.json","A.json","D.json","C.json"]);
  assert.deepEqual(await inbox("title"),["A.json","B.json","C.json","D.json"]);
}));

test("rename a parsed Inbox source twice, keep trust, arrival, history, original archive and Mark",async()=>temporary(async(root,_runtime,engine)=>{
  const request=call(engine),list=async()=>items(await request("archiver.sources.query",{offset:0,limit:100}));
  await copyFile(fixture,path.join(root,"Inbox/Initial.html"));
  const first=(await list())[0]!,source=first["capability"]!;
  await request("archiver.trust.set",{sources:[source],level:"trusted"});
  async function parse(cap:JsonObject[string]){
    const plan=await request("archiver.parse.plan",{sources:[cap]});
    const result=await request("archiver.parse.commit",{plan:plan["plan"]!});
    assert.equal(result["completed"],1); return items(result)[0]!;
  }
  const output=await parse(source), file=path.join(root,String(output["path"])), original=await readFile(file);
  const markId=uuidV7(),mark="Marks/"+markId+".json";
  await commitRecords(root,[{action:"write",kind:"mark",path:mark,expected:null,value:{schema:"cloudig/mark/1.0.0",mark_id:markId,target:output["archive"]!,edited_at:timestamp,conversation_title:"Edited"}}]);
  const savedMark=await readFile(path.join(root,mark));
  for(const stem of ["../unsafe","A/B","CON"," ", "bad.","A:bad"]) await assert.rejects(request("archiver.sources.rename",{source,stem}));
  await request("archiver.sources.rename",{source,stem:"重命名"});
  await assert.rejects(request("archiver.sources.rename",{source,stem:"stale"}));
  const mid=(await list())[0]!;
  await request("archiver.sources.rename",{source:mid["capability"]!,stem:"新的名称"});
  const result=await list();assert.equal(result.length,1);
  const next=result[0]!;
  assert.equal(next["source_file"],"新的名称.html");assert.equal(next["status"],"complete");assert.equal(next["trust"],"trusted");
  assert.equal(next["imported_at"],first["imported_at"]);assert.equal(next["captured_at"],first["captured_at"]);
  assert.deepEqual(await readFile(file),original);assert.deepEqual(await readFile(path.join(root,"Inbox/新的名称.html")),await readFile(fixture));
  const after=await parse(next["capability"]!);assert.equal(after["archive"],output["archive"]);
  assert.deepEqual(await readFile(path.join(root,mark)),savedMark);assert.equal((await readdir(path.join(root,"Conversations"))).length,1);
}));

test("rename keeps a JSON companion and capture evidence together, refuses collisions, recovers interrupted moves",async()=>temporary(async(root,_runtime,engine)=>{
  const req=call(engine), from="Inbox/Example.json",to="Inbox/Named.json";
  const source=path.join(root,from),data=Buffer.from("[]"),sha=createHash("sha256").update(data).digest("hex");
  await writeFile(source,data); await mkdir(source+".assets");
  const assetName="f".repeat(64)+".bin";
  await writeFile(path.join(source+".assets",assetName),"original");
  await mkdir(path.join(root,"appdata/imports"),{recursive:true});
  await writeFile(path.join(root,recordImportOriginPath(from)),JSON.stringify({schema:"cloudig/source-import/1.0.0",path:from,sha256:sha,captured:{at:timestamp,from:"filesystem:last_write_time"}}));
  const selection=(await scanRecordSources(root))[0]!;
  await writeFile(path.join(root,to),"occupied");
  await assert.rejects(renameInboxFile(root,selection,"Named"));assert.equal(await readFile(path.join(root,to),"utf8"),"occupied");
  await rm(path.join(root,to));
  await assert.rejects(renameInboxFile(root,selection,"Named",{fault:p=>{if(p==="relocated_0")throw Error("interrupted");}}));
  const operations=await pendingRecordOperations(root);assert.equal(operations.length,1);
  await recoverRecords(root,operations[0]!,"rollback");
  assert.deepEqual(await readFile(source),data);
  assert.equal(await readFile(path.join(source+".assets",assetName),"utf8"),"original");
  const row=items(await req("archiver.sources.query",{offset:0,limit:100}))[0]!;
  await req("archiver.sources.rename",{source:row["capability"]!,stem:"Named"});
  assert.deepEqual(await readFile(path.join(root,to)),data);
  assert.equal(await readFile(path.join(root,to+".assets",assetName),"utf8"),"original");
  const next=(await scanRecordSources(root))[0]!;
  assert.equal(next.captured?.at,new Date(timestamp).toISOString());assert.deepEqual(next.captured,selection.captured);assert.equal(next.importedAt,selection.importedAt);
}));

test("rename preserves compound suffix and refuses an externally replaced Inbox file",async()=>temporary(async(root,_runtime,engine)=>{
  const req=call(engine),target=path.join(root,"Inbox/long.jsonl.zst");await writeFile(target,"test");
  const row=async()=>items(await req("archiver.sources.query",{offset:0,limit:100}))[0]!;
  const old=await row();await writeFile(target,"changed");
  await assert.rejects(req("archiver.sources.rename",{source:old["capability"]!,stem:"Stale"}));
  await req("archiver.sources.rename",{source:(await row())["capability"]!,stem:"Life.01"});
  assert.equal(await readFile(path.join(root,"Inbox/Life.01.jsonl.zst"),"utf8"),"changed");
}));

test("renaming a Codex shard keeps filename-only storage IDs through the worker and reparses in place",async()=>temporary(async(root,_runtime,engine)=>{
  const session=uuidV7(), storage=uuidV7(), child=uuidV7();
  const prefix=Buffer.from([
    {ordinal:0,type:"session_meta",payload:{id:session}},
    {ordinal:1,type:"event_msg",payload:{type:"user_message",message:"first"}}
  ].map(v=>JSON.stringify(v)).join("\n")+"\n");
  const continuation=[
    {ordinal:2,type:"session_meta",payload:{session_id:session,history_base:{thread_id:storage,end_ordinal_exclusive:2,end_byte_offset:prefix.length}}},
    {ordinal:3,type:"event_msg",payload:{type:"agent_message",message:"later"}}
  ].map(v=>JSON.stringify(v)).join("\n")+"\n";
  await writeFile(path.join(root,"Inbox","rollout-"+session+"_"+storage+".jsonl"),prefix);
  await writeFile(path.join(root,"Inbox","rollout-"+session+"_"+child+".jsonl"),continuation);
  const req=call(engine),list=async()=>items(await req("archiver.sources.query",{offset:0,limit:50}));
  const parse=async(row:JsonObject)=>{
    const p=await req("archiver.parse.plan",{sources:[row["capability"]!]});
    const r=await req("archiver.parse.commit",{plan:p["plan"]!});
    assert.equal(r["completed"],1);return items(r)[0]!;
  };
  const initial=await list();assert.equal(initial.length,1);
  const saved=await parse(initial[0]!);
  await req("archiver.sources.rename",{source:initial[0]!["capability"]!,stem:"New"});
  const renamed=await list();assert.equal(renamed.length,1);
  assert.equal(renamed[0]!["status"],"complete");
  assert.equal((await parse(renamed[0]!))["archive"],saved["archive"]);
  assert.equal((await readdir(path.join(root,"Conversations"))).length,1);
}));

test("an unparsed rename cannot adopt the receipts of a removed source",async()=>temporary(async(root,_runtime,engine)=>{
  const req=call(engine),list=async()=>items(await req("archiver.sources.query",{offset:0,limit:100}));
  await copyFile(fixture,path.join(root,"Inbox/Previously.html"));
  const plan=await req("archiver.parse.plan",{sources:[(await list())[0]!["capability"]!]});
  assert.equal((await req("archiver.parse.commit",{plan:plan["plan"]!}))["completed"],1);
  await rename(path.join(root,"Inbox/Previously.html"),path.join(root,"previous.copy"));
  await copyFile(fixture,path.join(root,"Inbox/Fresh.html"));
  const fresh=(await list()).find(r=>r["source_file"]==="Fresh.html")!;
  await assert.rejects(req("archiver.sources.rename",{source:fresh["capability"]!,stem:"Previously"}));
  assert.deepEqual(await readFile(path.join(root,"Inbox/Fresh.html")),await readFile(fixture));
  assert.equal((await readdir(path.join(root,"Conversations"))).length,1);
}));
