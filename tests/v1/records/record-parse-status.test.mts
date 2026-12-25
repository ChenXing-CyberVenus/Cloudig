import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, writeFile, readdir, lstat, realpath, rm, unlink } from "node:fs/promises";
import path from "node:path";
import { zstdCompressSync } from "node:zlib";
import test from "node:test";
import { createRecordLibrary } from "../../../src/adapters/library-data/record-library.mts";
import { scanRecordSources, readRecordParseStatuses, recordParseFailure, clearRecordParseFailure, dismissMissingRecordSources, unitKey, selectRecordParseRange, type RecordParseStatus } from "../../../src/adapters/library-data/record-parse-status.mts";
import { prepareRecordParsePlan } from "../../../src/app/parser/record-plan.mts";
import { runRecordParseBatch } from "../../../src/app/parser/record-batch.mts";
import { adapterBundleSnapshot } from "../../../src/app/parser/registry.mts";
import { indexRecordClaudeContainer } from "../../../src/adapters/parser/record-claude-index.mts";
import { updateRecordSystemLog, readRecordSystemLog, removeRecordSystemLogGroups } from "../../../src/adapters/library-data/record-system-log.mts";
import { recordHistoryKey, recordHistoryPath, savePreparedRecord } from "../../../src/adapters/library-data/record-parser-commit.mts";
import { uuidV7 } from "../../../src/core/records/ids.mts";
import type { JsonObject } from "../../../src/core/contracts/types.mts";

const base = path.resolve("tests/private/schema-rebuild"), fixture = path.resolve("tests/fixtures/chatgpt-light-items-v2.html"), timestamp = "2026-09-11T21:00:00Z";
const obj = (value: unknown): JsonObject => value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {};

test("all three one-click scope switches include Agent units but exclude official containers", () => {
  const rows = [
    ["pending.json", "json", "ready", false], ["selected.json", "json", "parsed", false],
    ["outdated.jsonl", "jsonl", "parsed", true], ["official.json", "json-container", "ready", false],
    ["official.zip", "zip-container", "parsed", true]
  ].map(([name, format, status, outdated]) => ({ unit: { source: { path: `Inbox/${name}`, format, platform: "codex", bytes: 1, sha256: "a".repeat(64), stamp: "1", modifiedAt: timestamp } }, status, outdated })) as RecordParseStatus[];
  const selected = new Set(rows.filter((_, index) => index === 1 || index >= 3).map(row => JSON.stringify(unitKey(row.unit))));
  const names = (settings: { include_unparsed: boolean; include_selected: boolean; include_outdated: boolean }) => selectRecordParseRange(rows, selected, settings, "parser").map(unit => unit.source.path);
  assert.deepEqual(names({ include_unparsed: true, include_selected: false, include_outdated: false }), ["Inbox/pending.json"]);
  assert.deepEqual(names({ include_unparsed: false, include_selected: true, include_outdated: false }), ["Inbox/selected.json"]);
  assert.deepEqual(names({ include_unparsed: false, include_selected: false, include_outdated: true }), ["Inbox/outdated.jsonl"]);
  assert.equal(names({ include_unparsed: true, include_selected: true, include_outdated: true }).length, 3);
});
async function temporary(run: (root: string) => Promise<void>) {
  await mkdir(base, { recursive: true }); const root = await mkdtemp(path.join(base, "parse-status-")); let passed = false;
  try { await createRecordLibrary(root, { timestamp, anchor: { date: "2026-09-11", offset: "Z" } }); await copyFile(fixture, path.join(root, "Inbox/One.html")); await run(root); passed = true; }
  finally { if (passed) { assert.equal(path.dirname(await realpath(root)), await realpath(base)); assert(!(await lstat(root)).isSymbolicLink()); await rm(root, { recursive: true }); } else console.error(`Retained parse status test: ${root}`); }
}

test("an HTML locator is source metadata, while a container locator identifies a separate parse unit", () => {
  const source = { path: "Inbox/One.html", format: "exporter-html" as const, platform: "claude", bytes: 1, sha256: "a".repeat(64), modifiedAt: timestamp, stamp: "test" };
  assert.deepEqual(recordHistoryKey(source.path, { source: { format: source.format, locator: "platform-conversation" }, platform: source.platform }), unitKey({ source }));
  const container = { ...source, path: "Inbox/conversations.json", format: "json-container" as const };
  for (const locator of ["record-a", "record-b"]) assert.deepEqual(recordHistoryKey(container.path, { source: { format: container.format, locator }, platform: "claude" }), unitKey({ source: container, locator }));
  assert.notDeepEqual(unitKey({ source: container, locator: "record-a" }), unitKey({ source: container, locator: "record-b" }));
});

test("source-index 1.11 rechecks an unchanged JSON file that was not recognized as a ChatGPT shard", async () => temporary(async root => {
  const file="Inbox/conversations-001.json";
  await writeFile(path.join(root,file),JSON.stringify([{}, {conversation_id:"record",current_node:"node",mapping:{}}]));
  await scanRecordSources(root);
  const indexPath=path.join(root,"appdata/indexes/sources.json"),index=JSON.parse(await readFile(indexPath,"utf8"));
  index.schema="cloudig/source-index/1.11.0";
  delete index.files[file].platform;delete index.files[file].adapterId;
  await writeFile(indexPath,JSON.stringify(index));
  const entry=(await scanRecordSources(root)).find(row=>row.path===file);
  assert.equal(entry?.platform,"chatgpt");
  assert(entry?.adapterId);
}));

test("source-index 1.6 upgrades reuse unchanged observations and only reprobe newly supported Zstd files", async () => temporary(async root => {
  await writeFile(path.join(root,"Inbox","official.json"),JSON.stringify([{uuid:"sample",name:"Example",chat_messages:[]}]));
  const compressed=path.join(root,"Inbox","compressed.jsonl.zst");
  await writeFile(compressed,zstdCompressSync(Buffer.from(JSON.stringify({type:"session_meta",payload:{id:"00000000-0000-7000-8000-000000000001"}})+'\n')));
  await scanRecordSources(root);
  const indexPath=path.join(root,"appdata/indexes/sources.json"),index=JSON.parse(await readFile(indexPath,"utf8"));
  index.schema="cloudig/source-index/1.6.0";
  const oldObservation={...index.files["Inbox/official.json"],captured:{at:"2026-09-01T00:00:00Z",from:"filesystem:creation_time"}};
  index.files["Inbox/official.json"]=oldObservation;
  index.files["Inbox/compressed.jsonl.zst"]={...index.files["Inbox/compressed.jsonl.zst"],format:"unknown"};
  delete index.files["Inbox/compressed.jsonl.zst"].platform;delete index.files["Inbox/compressed.jsonl.zst"].adapterId;
  await writeFile(indexPath,JSON.stringify(index));
  const migrated=await scanRecordSources(root);
  assert.deepEqual(migrated.find(s=>s.path==="Inbox/official.json"),oldObservation,"unchanged existing formats must not be re-inspected on a compatible index upgrade");
  const zstd=migrated.find(s=>s.path==="Inbox/compressed.jsonl.zst")!;
  assert.equal(zstd.format,"jsonl");assert.equal(zstd.platform,"codex");
  assert.equal(JSON.parse(await readFile(indexPath,"utf8")).schema,"cloudig/source-index/1.13.0");
}));

test("legacy HTML histories restore completed status without parsing or rewriting originals, and keep safe reparse ownership", async () => temporary(async root => {
  const plan = await prepareRecordParsePlan(root, { mode: "parser", selected: new Set() });
  const run = await runRecordParseBatch(root, plan.jobs, { parserVersion: "1.1.1", timestamp, units: plan.units });
  const item = run.items[0]!; assert.equal(item.status, "created"); if (!("path" in item)) throw new Error("missing output");
  const conversation = JSON.parse(await readFile(path.join(root, item.path), "utf8")) as JsonObject;
  (conversation["source"] as JsonObject)["locator"] = "platform-conversation";
  const saved = await savePreparedRecord(root, { conversation, sourcePath: "Inbox/One.html" }); assert(saved.replaced);
  const canonical = recordHistoryPath(unitKey(plan.units[0]!));
  const history = JSON.parse(await readFile(path.join(root, canonical), "utf8"));
  history.source.locator = "platform-conversation";
  const legacy = recordHistoryPath(history.source), legacyBytes = JSON.stringify(history, null, 2) + "\n";
  await writeFile(path.join(root, legacy), legacyBytes); await unlink(path.join(root, canonical));
  const before = await readFile(path.join(root, saved.path));
  const markId = uuidV7(), markPath = "Marks/" + markId + ".json";
  const mark = JSON.stringify({ schema: "cloudig/mark/1.0.0", mark_id: markId, target: saved.conversation["conversation_id"], edited_at: timestamp, conversation_title: "Keep my title" });
  await writeFile(path.join(root, markPath), mark);
  await copyFile(path.join(root, "Inbox/One.html"), path.join(root, "Inbox/One(1).html"));
  const units = (await scanRecordSources(root)).map(source => ({ source }));
  for (let refresh = 0; refresh < 2; refresh++) {
    const statuses = await readRecordParseStatuses(root, units);
    assert.deepEqual(Object.fromEntries(statuses.map(r => [r.unit.source.path, r.status])), { "Inbox/One(1).html": "ready", "Inbox/One.html": "parsed" });
    assert.deepEqual(await readFile(path.join(root, saved.path)), before);
    assert.equal(await readFile(path.join(root, legacy), "utf8"), legacyBytes);
    assert.equal(await readFile(path.join(root, markPath), "utf8"), mark);
    assert(!(await lstat(path.join(root, canonical)).catch(() => undefined)), "read-only status does not migrate history");
  }
  const pending = await prepareRecordParsePlan(root, { mode: "parser", selected: new Set() }); assert.deepEqual(pending.preview.map(r => r.filename), ["One(1).html"]);
  const current = adapterBundleSnapshot().adapters.map(a => ({ ...a, version: a.id === plan.units[0]!.source.adapterId ? "99.0.0" : a.version }));
  const outdated = (await readRecordParseStatuses(root, [plan.units[0]!], { adapters: current }))[0]!; assert.equal(outdated.status, "parsed"); assert(outdated.outdated);
  const reparsed = await savePreparedRecord(root, { conversation, sourcePath: "Inbox/One.html" });
  assert(reparsed.replaced); assert.equal(reparsed.conversation["conversation_id"], saved.conversation["conversation_id"]);
  assert.equal((reparsed.conversation["lifecycle"] as JsonObject)["first_parsed_at"], (saved.conversation["lifecycle"] as JsonObject)["first_parsed_at"]);
  assert.equal(await readFile(path.join(root, markPath), "utf8"), mark); assert.equal((await readdir(path.join(root, "Conversations"))).length, 1);
  assert(!JSON.parse(await readFile(path.join(root, canonical), "utf8")).source.locator);
  await writeFile(path.join(root, "Inbox/One.html"), (await readFile(path.join(root, "Inbox/One.html"), "utf8")) + "\nchanged");
  const changed = (await scanRecordSources(root)).find(s => s.path === "Inbox/One.html")!;
  assert.equal((await readRecordParseStatuses(root, [{ source: changed }]))[0]!.status, "ready");
  await unlink(path.join(root, saved.path)); assert.equal((await readRecordParseStatuses(root, [plan.units[0]!]))[0]!.status, "ready");
}));

test("an adapter reparse follows parse-history output even when the catalog has duplicate conversation IDs", async () => temporary(async root => {
  const plan = await prepareRecordParsePlan(root, { mode: "parser", selected: new Set() });
  const firstRun = await runRecordParseBatch(root, plan.jobs, { parserVersion: "1.1.1", timestamp, units: plan.units });
  const first = firstRun.items[0]!; assert.equal(first.status, "created"); if (!("path" in first)) throw new Error("missing initial output");
  const originalPath = path.join(root, first.path), original = JSON.parse(await readFile(originalPath, "utf8")) as JsonObject;
  await copyFile(originalPath, path.join(root, "Conversations/duplicate.json"));
  const candidate = structuredClone(original) as JsonObject;
  candidate["parser"] = { ...obj(candidate["parser"]), version: "1.1.2" };
  candidate["lifecycle"] = { ...obj(candidate["lifecycle"]), last_parsed_at: "2026-09-11T21:01:00Z", cloudig_edited_at: "2026-09-11T21:01:00Z" };
  const saved = await savePreparedRecord(root, { conversation: candidate, sourcePath: "Inbox/One.html" });
  assert.equal(saved.replaced, true);
  assert.equal(saved.path, first.path, "an adapter reparse must replace the parse-history output, not allocate a no-replace leaf");
  assert.equal((await readdir(path.join(root, "Conversations"))).filter(name => name.endsWith(".json")).length, 2);
  assert.equal(JSON.parse(await readFile(originalPath, "utf8")).parser.version, "1.1.2");
}));

test("a deleted historical output is recreated instead of failing the next parse", async () => temporary(async root => {
  const plan = await prepareRecordParsePlan(root, { mode: "parser", selected: new Set() });
  const firstRun = await runRecordParseBatch(root, plan.jobs, { parserVersion: "1.1.1", timestamp, units: plan.units });
  const first = firstRun.items[0]!; assert.equal(first.status, "created"); if (!("path" in first)) throw new Error("missing initial output");
  await rm(path.join(root, first.path));
  const nextPlan = await prepareRecordParsePlan(root, { mode: "parser", selected: new Set() });
  assert.equal(nextPlan.jobs.length, 1, "a missing output must be parseable again");
  const next = await runRecordParseBatch(root, nextPlan.jobs, { parserVersion: "1.1.2", timestamp: "2026-09-11T21:01:00Z", units: nextPlan.units });
  assert.equal(next.items[0]!.status, "created");
  assert.equal((await readdir(path.join(root, "Conversations"))).filter(name => name.endsWith(".json")).length, 1);
}));

test("ambiguous old HTML histories are not guessed into a completed result", async () => temporary(async root => {
  const plan = await prepareRecordParsePlan(root, { mode: "parser", selected: new Set() });
  await runRecordParseBatch(root, plan.jobs, { parserVersion: "1.1.1", timestamp, units: plan.units });
  const canonical = recordHistoryPath(unitKey(plan.units[0]!)), history = JSON.parse(await readFile(path.join(root, canonical), "utf8"));
  for (const locator of ["old-a", "old-b"]) {
    history.source.locator = locator; await writeFile(path.join(root, recordHistoryPath(history.source)), JSON.stringify(history));
  }
  await unlink(path.join(root, canonical));
  assert.equal((await readRecordParseStatuses(root, plan.units))[0]!.status, "ready");
  assert.equal((await readdir(path.join(root, "Conversations"))).length, 1);
}));

test("official JSON records keep independent completed and unparsed states", async () => temporary(async root => {
  await writeFile(path.join(root, "Inbox/conversations.json"), JSON.stringify([
    { uuid: "record-a", name: "A", chat_messages: [{ uuid: "a1", sender: "human", text: "A" }] },
    { uuid: "record-b", name: "B", chat_messages: [{ uuid: "b1", sender: "human", text: "B" }] }
  ]));
  const index = (await indexRecordClaudeContainer(root, "Inbox/conversations.json")).index;
  const plan = await prepareRecordParsePlan(root, { mode: "claude_json", selected: new Set(), claudeIndex: index });
  const result = await runRecordParseBatch(root, plan.jobs.slice(0, 1), { parserVersion: "1.1.1", timestamp, units: plan.units.slice(0, 1) }); assert.equal(result.items[0]!.status, "created");
  assert.deepEqual((await readRecordParseStatuses(root, plan.units)).map(r => r.status), ["parsed", "ready"]);
  const pending = await prepareRecordParsePlan(root, { mode: "claude_json", selected: new Set(), claudeIndex: index }); assert.equal(pending.units.length, 1); assert.equal(pending.units[0]!.locator, plan.units[1]!.locator);
}));

test("missing-record cleanup rechecks the disk after selection and does not write when a source has returned", async () => temporary(async root => {
  await scanRecordSources(root);
  await unlink(path.join(root, "Inbox/One.html"));
  const selected = await scanRecordSources(root, { includeMissing: true });
  assert.equal(selected[0]!.missing, true);
  const before = await readFile(path.join(root, "appdata/indexes/sources.json"));
  await copyFile(fixture, path.join(root, "Inbox/One.html"));
  assert.equal(await dismissMissingRecordSources(root, selected), 0);
  assert.deepEqual(await readFile(path.join(root, "appdata/indexes/sources.json")), before);
  assert.deepEqual(await readFile(path.join(root, "Inbox/One.html")), await readFile(fixture));
}));

test("preview unions settings, excludes the Claude container and never extracts before confirmation", async () => temporary(async root => {
  await writeFile(path.join(root, "Inbox/conversations.json"), JSON.stringify([{ uuid: "c1", name: "Claude record", chat_messages: [] }]));
  const plan = await prepareRecordParsePlan(root, { mode: "parser", selected: new Set() });
  assert.deepEqual(plan.preview.map(p => p.filename), ["One.html"]); assert.equal(plan.directory, "Conversations");
  assert.deepEqual(await readdir(path.join(root, "Conversations")), []); assert.deepEqual(await readdir(path.join(root, "cache")), []);
  const run = await runRecordParseBatch(root, plan.jobs, { parserVersion: "1.1.0", timestamp, units: plan.units }); assert.equal(run.items[0]!.status, "created"); assert.deepEqual(run.maintenanceWarnings, []);
  const next = await prepareRecordParsePlan(root, { mode: "parser", selected: new Set() }); assert.equal(next.jobs.length, 0);
  const selected = new Set([JSON.stringify(unitKey(plan.units[0]!))]); const again = await prepareRecordParsePlan(root, { mode: "parser", selected }); assert.equal(again.jobs.length, 1);
  const index = (await indexRecordClaudeContainer(root, "Inbox/conversations.json")).index;
  const claude = await prepareRecordParsePlan(root, { mode: "claude_json", selected: new Set(), claudeIndex: index }); assert.equal(claude.jobs.length, 1); assert.equal(claude.preview[0]!.title, "Claude record");
}));

test("content failures consume one retry, system failures do not, source/adapter changes reopen only their own gate", async () => temporary(async root => {
  const unit = { source: (await scanRecordSources(root))[0]! };
  await recordParseFailure(root, unit, "content", true); assert.equal((await readRecordParseStatuses(root, [unit]))[0]!.status, "failed");
  await recordParseFailure(root, unit, "disk", false); assert.equal((await readRecordParseStatuses(root, [unit]))[0]!.status, "failed");
  await recordParseFailure(root, unit, "content", true); assert.equal((await readRecordParseStatuses(root, [unit]))[0]!.status, "unsupported");
  const unrelated = adapterBundleSnapshot().adapters.map(a => ({ ...a, version: a.family === "gemini" ? "99.0.0" : a.version }));
  assert.equal((await readRecordParseStatuses(root, [unit], { adapters: unrelated }))[0]!.status, "unsupported");
  const changed = adapterBundleSnapshot().adapters.map(a => ({ ...a, version: a.id === unit.source.adapterId ? "99.0.0" : a.version }));
  assert.equal((await readRecordParseStatuses(root, [unit], { adapters: changed }))[0]!.status, "ready");
  await writeFile(path.join(root, unit.source.path), (await readFile(path.join(root, unit.source.path), "utf8")) + "\n");
  const fresh = { source: (await scanRecordSources(root))[0]! }; assert.equal((await readRecordParseStatuses(root, [fresh]))[0]!.status, "ready");
  await clearRecordParseFailure(root, unit); assert.deepEqual(await readdir(path.join(root, "appdata/parse-failures")), []);
}));

test("outdated is adapter-specific, neither total Parser changes nor an older adapter make every file stale", async () => temporary(async root => {
  const plan = await prepareRecordParsePlan(root, { mode: "parser", selected: new Set() }); await runRecordParseBatch(root, plan.jobs, { parserVersion: "1.1.0", timestamp, units: plan.units });
  const current = adapterBundleSnapshot().adapters;
  const status = (adapters: typeof current) => readRecordParseStatuses(root, plan.units, { adapters, bundle: "a different total Parser bundle" });
  assert.equal((await status(current))[0]!.outdated, false);
  assert.equal((await status(current.map(a => ({ ...a, version: a.family === "gemini" ? "99.0.0" : a.version }))))[0]!.outdated, false);
  assert.equal((await status(current.map(a => ({ ...a, version: a.id === plan.units[0]!.source.adapterId ? "99.0.0" : a.version }))))[0]!.outdated, true);
  assert.equal((await status(current.map(a => ({ ...a, version: "0.1.0" }))))[0]!.outdated, false);
}));

test("partial Claude success keeps other record errors; deleting log groups does not delete files; missing paths retire their log", async () => temporary(async root => {
  const file = "Inbox/conversations.json"; await writeFile(path.join(root, file), "[]");
  await updateRecordSystemLog(root, [{ path: file, locator: "a", recorded_at: timestamp, errors: [{ source: "parser", message: "A" }] }, { path: file, locator: "b", recorded_at: timestamp, errors: [{ source: "exporter", message: "B" }] }]);
  await updateRecordSystemLog(root, [{ path: file, locator: "b", recorded_at: timestamp, errors: [] }]);
  const groups = (await readRecordSystemLog(root))["files"] as Array<Record<string, unknown>>; assert.equal(groups.length, 1); assert.equal((groups[0]!["errors"] as Array<Record<string, unknown>>)[0]!["message"], "A");
  await removeRecordSystemLogGroups(root, new Set([file])); assert.equal(await readFile(path.join(root, file), "utf8"), "[]"); assert.deepEqual((await readRecordSystemLog(root))["files"], []);
  await updateRecordSystemLog(root, [{ path: file, recorded_at: timestamp, errors: [{ source: "parser", message: "deleted" }] }]); await unlink(path.join(root, file)); assert.deepEqual((await readRecordSystemLog(root))["files"], []);
}));

test("changed source after preview is not silently parsed as the confirmed bytes", async () => temporary(async root => {
  const plan = await prepareRecordParsePlan(root, { mode: "parser", selected: new Set() });
  await writeFile(path.join(root, "Inbox/One.html"), (await readFile(fixture, "utf8")) + "\n");
  const result = await runRecordParseBatch(root, plan.jobs, { parserVersion: "1.1.0", timestamp, units: plan.units });
  assert.equal(result.items[0]!.status, "failed"); assert.deepEqual(await readdir(path.join(root, "Conversations")), []);
}));

test("a reused Inbox filename cannot claim a different conversation, even after moving the previous output to Archives", async()=>temporary(async root=>{
 const plan=await prepareRecordParsePlan(root,{mode:"parser",selected:new Set()});
 const results=await runRecordParseBatch(root,plan.jobs,{parserVersion:"1.1.69",timestamp,units:plan.units});
 const item=results.items[0]!;
 if(!("path" in item))throw Error("missing output");
 const bytes=await readFile(path.join(root,item.path)), a=JSON.parse(bytes.toString());
 const {createHash}=await import("node:crypto");
 const sameName=async(body:string,locator:string)=>{
   const b=structuredClone(a);b.conversation_id=uuidV7();b.source.locator=locator;
   b.source.sha256=createHash("sha256").update(body).digest("hex");b.source.bytes=Buffer.byteLength(body);
   await writeFile(path.join(root,"Inbox/One.html"),body);return b;
 };
 const b=await sameName("unrelated","unrelated-session");
 const different=await savePreparedRecord(root,{sourcePath:"Inbox/One.html",conversation:b,incremental:true});
 assert(!different.replaced);assert.notEqual(item.path,different.path);assert.notEqual(a.conversation_id,different.conversation["conversation_id"]);
 assert.deepEqual(await readFile(path.join(root,item.path)),bytes);
 const {rename}=await import("node:fs/promises");
 const oldPath=path.join(root,"Archives","retained.json");
 await rename(path.join(root,different.path),oldPath);
 const old=await readFile(oldPath);const c=structuredClone(b);c.conversation_id=uuidV7();
 const again=await savePreparedRecord(root,{sourcePath:"Inbox/One.html",conversation:c,relocateExisting:true});
 assert(!again.replaced);assert.deepEqual(await readFile(oldPath),old);
}));

test("newer files update only a proven complete extension when opted in",async()=>temporary(async root=>{
 const {createHash}=await import("node:crypto");
 const plan=await prepareRecordParsePlan(root,{mode:"parser",selected:new Set()});
 const result=await runRecordParseBatch(root,plan.jobs,{parserVersion:"1.1.69",timestamp,units:plan.units});
 const first=result.items[0]!;if(!("path" in first))throw Error("missing");
 const a=JSON.parse(await readFile(path.join(root,first.path),"utf8"));
 a.source.locator="stable-id";await savePreparedRecord(root,{sourcePath:"Inbox/One.html",conversation:a});
 const b=structuredClone(a);b.conversation_id=uuidV7();b.source.file="Two.html";b.source.sha256=createHash("sha256").update("next").digest("hex");b.source.bytes=4;
 b.messages.push({...structuredClone(a.messages.at(-1)),id:"new-message"});
 const {completeExtension}=await import("../../../src/adapters/library-data/record-parser-commit.mts");
 assert(completeExtension(a,b));
 const withPickerId = (row:typeof a)=>({...row,source:{...row.source,locator:"agent:"+"a".repeat(64)}});
 assert(!completeExtension(withPickerId(a),withPickerId(b)), "legacy path hashes do not prove session identity");
 const lost=structuredClone(b);lost.messages[0].content=[];assert(!completeExtension(a,lost));
 assert(!completeExtension({...a,resources:[{id:"old",sha256:"old"}]},b));
 await writeFile(path.join(root,"Inbox/Two.html"),"next");
 const extended=await savePreparedRecord(root,{sourcePath:"Inbox/Two.html",conversation:b,incremental:true});
 assert(extended.replaced);assert.equal(extended.path,first.path);assert.equal(extended.conversation["conversation_id"],a.conversation_id);
 const prior=await readFile(path.join(root,first.path));
 const oldStatus=await readRecordParseStatuses(root,[plan.units[0]!]);assert.equal(oldStatus[0]?.status,"parsed","an extension must not make its original pending again");
 const independent=await savePreparedRecord(root,{sourcePath:"Inbox/One.html",conversation:{...a,conversation_id:uuidV7()}});
 assert(!independent.replaced);assert.notEqual(independent.path,first.path);assert.deepEqual(await readFile(path.join(root,first.path)),prior);
}));

test("an incremental update follows proven history in a nested Inbox without claiming its root namesake",async()=>temporary(async root=>{
  const nested="Inbox/Team/Notes/One.html";
  await mkdir(path.dirname(path.join(root,nested)),{recursive:true});
  await copyFile(fixture,path.join(root,nested));
  const plan=await prepareRecordParsePlan(root,{mode:"parser",selected:new Set()});
  const parsed=await runRecordParseBatch(root,plan.jobs,{parserVersion:"1.1.83",timestamp,units:plan.units});
  assert.equal(parsed.items.length,2);
  const history=(file:string)=>{
    const key=recordHistoryKey(file,{platform:"chatgpt",source:{format:"exporter-html"}});
    return path.join(root,recordHistoryPath(key));
  };
  const rootHistory=history("Inbox/One.html"), nestedHistory=history(nested);
  const rootBefore=await readFile(rootHistory);
  const first=JSON.parse(await readFile(nestedHistory,"utf8")).output;
  const a=JSON.parse(await readFile(path.join(root,first.path),"utf8"));
  assert.equal(a.source.file,"One.html");
  a.source.locator="nested-stable-id";
  assert((await savePreparedRecord(root,{sourcePath:nested,conversation:a})).replaced);
  const b=structuredClone(a);
  const {createHash}=await import("node:crypto");
  b.conversation_id=uuidV7();b.source.file="One.html";b.source.sha256=createHash("sha256").update("next").digest("hex");b.source.bytes=4;
  b.messages.push({...structuredClone(a.messages.at(-1)),id:"added"});
  const sourcePath="Inbox/Team/One.html";
  await writeFile(path.join(root,sourcePath),"next");
  const updated=await savePreparedRecord(root,{sourcePath,conversation:b,incremental:true});
  assert(updated.replaced);assert.equal(updated.path,first.path);
  assert.equal(updated.conversation["conversation_id"],a.conversation_id);
  assert.equal(obj(updated.conversation["lifecycle"])["first_parsed_at"],a.lifecycle.first_parsed_at);
  assert.equal(JSON.parse(await readFile(nestedHistory,"utf8")).covered_source_sha256,a.source.sha256);
  assert.deepEqual(await readFile(rootHistory),rootBefore);
  assert.equal((await readdir(path.join(root,"Conversations"))).length,2);
}));

test("keep previous wins over incremental and a retained archive does not block the unique active successor",()=>temporary(async root=>{
  const {createHash}=await import("node:crypto");
  const {rename}=await import("node:fs/promises");
  const plan=await prepareRecordParsePlan(root,{mode:"parser",selected:new Set()});
  const result=await runRecordParseBatch(root,plan.jobs,{parserVersion:"1.1.69",timestamp,units:plan.units});
  const first=result.items[0]!;if(!("path" in first))throw Error("missing");
  const original=path.join(root,first.path), a=JSON.parse(await readFile(original,"utf8"));
  a.source.locator="archive-stable";await savePreparedRecord(root,{sourcePath:"Inbox/One.html",conversation:a});
  const bytes=await readFile(original);
  const next=async(source:typeof a,file:string,keepPrevious:boolean)=>{
    const b=structuredClone(source);b.conversation_id=uuidV7();b.source.file=file;b.source.sha256=createHash("sha256").update(file).digest("hex");b.source.bytes=file.length;
    b.messages.push({...structuredClone(b.messages.at(-1)),id:file});
    await writeFile(path.join(root,"Inbox",file),file);
    return savePreparedRecord(root,{sourcePath:"Inbox/"+file,conversation:b,incremental:true,keepPrevious});
  };
  const second=await next(a,"Two.html",true);
  assert(!second.replaced);assert.notEqual(second.path,first.path);
  assert.deepEqual(bytes,await readFile(original));
  const archived=path.join(root,"Archives","saved.json");await rename(original,archived);
  const third=await next(second.conversation,"Three.html",false);
  assert(third.replaced);assert.equal(third.path,second.path);
  assert.equal(third.conversation["conversation_id"],second.conversation["conversation_id"]);
  assert.deepEqual(bytes,await readFile(archived));
}));

// A later download may have another filename. Only a proven extension with
// matching effective grades can replace the current conversation in place.
for(const [existing,incoming,mode,expected] of [
  ["trusted","trusted","normal","trusted"],
  ["standard","standard","normal","standard"],
  ["trusted","standard","normal",null],
  ["standard","trusted","normal",null],
  ["untrusted","untrusted","normal",null],
  ["untrusted","trusted","normal",null],
  ["trusted","untrusted","normal",null],
  ["trusted","trusted","isolate-target",null],
  ["trusted","trusted","isolate-source",null],
  ["trusted","trusted","expired-grant",null],
  ["trusted","trusted","missing-content",null],
] as const) test(`download to a new path: ${existing} + ${incoming} (${mode})`,()=>temporary(async root=>{
  const {createHash}=await import("node:crypto");
  const {setTrust,trustForReading,setDirectoryTrust}=await import("../../../src/adapters/library-data/file-trust.mts");
  const sha=(bytes:Buffer|string)=>createHash("sha256").update(bytes).digest("hex");
  const plan=await prepareRecordParsePlan(root,{mode:"parser",selected:new Set()});
  const parsed=await runRecordParseBatch(root,plan.jobs,{parserVersion:"1.1.87",timestamp,units:plan.units});
  const first=parsed.items[0]!;if(!("path" in first))throw Error("missing");
  const file=path.join(root,first.path), a=JSON.parse(await readFile(file,"utf8"));
  a.source.locator="stable-download";
  await savePreparedRecord(root,{sourcePath:"Inbox/One.html",conversation:a});
  const prior=await readFile(file);
  const b=structuredClone(a), sourcePath="Inbox/Two.html";
  b.conversation_id=uuidV7();b.source.file="Two.html";b.source.sha256=sha("next");b.source.bytes=4;
  b.messages.push({...structuredClone(a.messages.at(-1)),id:"next"});
  if(mode==="missing-content")b.messages[0].content=[{type:"text",text:"changed"}];
  await writeFile(path.join(root,sourcePath),"next");
  await setTrust(root,[{path:first.path,sha256:sha(prior)}],existing);
  await setTrust(root,[{path:sourcePath,sha256:b.source.sha256}],incoming);
  if(mode==="isolate-target"||mode==="isolate-source")
    await setDirectoryTrust(root,mode==="isolate-target"?"Conversations":"Inbox","untrusted",timestamp,false,[]);
  if(mode==="expired-grant"){
    const book=path.join(root,"appdata/trust.json"), data=JSON.parse(await readFile(book,"utf8"));
    delete data.files[sourcePath].grant;
    await writeFile(book,JSON.stringify(data));
  }
  const saved=await savePreparedRecord(root,{sourcePath,conversation:b,incremental:true});
  assert.equal(saved.replaced,expected!==null);
  if(expected===null){
    assert.notEqual(saved.path,first.path);
    assert.notEqual(saved.conversation["conversation_id"],a.conversation_id);
    assert.deepEqual(await readFile(file),prior);
  }else{
    assert.equal(saved.path,first.path);
    assert.equal(saved.conversation["conversation_id"],a.conversation_id);
    const sha256=sha(await readFile(file));assert.notEqual(sha256,sha(prior));
    assert.equal((await trustForReading(root,{path:saved.path,sha256})).level,expected);
  }
}));

test("only a proven continuation can carry two grants to a different source digest",()=>temporary(async root=>{
  const {TrustBook}=await import("../../../src/adapters/library-data/file-trust.mts");
  const book=await TrustBook.read(root);
  const original={path:"Conversations/one.json",sha256:"1".repeat(64)};
  const source={path:"Inbox/new.html",sha256:"2".repeat(64)};
  const target={path:original.path,sha256:"3".repeat(64)};
  book.set(source,"trusted");book.set(original,"trusted");
  await book.parsed(source,undefined,target,original);
  assert.equal(await book.observe(target),"standard","unverified replacement");
  book.set(original,"trusted");book.set(source,"standard");
  await book.parsed(source,undefined,target,original,"same-source");
  assert.equal(await book.observe(target),"trusted","a same-source reparse retains the archive decision");
  book.set(original,"trusted");book.set(source,"untrusted");
  await book.parsed(source,undefined,target,original,"same-source");
  assert.equal(await book.observe(target),"untrusted","an untrusted input overrides the archive decision");
}));
