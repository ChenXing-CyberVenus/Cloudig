import { messageDefinitions } from "../../../src/core/records/sequence.mts";
import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { mkdir, mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { zstdCompressSync } from "node:zlib";
import { LocalAgentSessions } from "../../../src/adapters/library-data/local-agent-sessions.mts";
import { createRecordLibrary } from "../../../src/adapters/library-data/record-library.mts";
import { scanRecordSources } from "../../../src/adapters/library-data/record-parse-status.mts";
import { prepareRecordParsePlan } from "../../../src/app/parser/record-plan.mts";
import { runRecordParseBatch } from "../../../src/app/parser/record-batch.mts";
import { PARSER_VERSION } from "../../../src/app/parser/registry.mts";
import { readRecordCatalog } from "../../../src/adapters/library-data/record-catalog.mts";
const timestamp = "2026-12-13T12:00:00.000Z",
  id = "7ad01234-7437-4000-bd06-3481ea229874";
test("local tool picker imports checked copies only, remembers states, protects originals and rejects a changed selection", async (t) => {
  const parent = path.resolve("tests/private/local-agent-import");
  await mkdir(parent, { recursive: true });
  const dir = await mkdtemp(path.join(parent, "own-"));
  t.after(async () => {
    assert.equal(path.dirname(dir), parent);
    await rm(dir, { recursive: true });
  });
  const root = path.join(dir, "library"),
    runtime = path.join(dir, "runtime"),
    home = path.join(dir, "home");
  await Promise.all([root, runtime, home].map((p) => mkdir(p)));
  await createRecordLibrary(root, { timestamp, anchor: { date: "2026-12-13", offset: "Z" } });
  const sessions = new LocalAgentSessions(),
    signal = new AbortController().signal;
  const base = [
    [
      "cline",
      ".cline/data/tasks/123/ui_messages.json",
      [{ type: "say", say: "task", text: "one", ts: 1111111111000 }],
    ],
    [
      "sillytavern",
      "SillyTavern/data/user/chats/person/story.jsonl",
      [
        { chat_metadata: {}, user_name: "User", character_name: "AI" },
        { is_user: true, name: "User", mes: "hello" },
      ],
    ],
    [
      "claude-code",
      ".claude/projects/test/chat.jsonl",
      [
        {
          type: "user",
          uuid: "u1",
          sessionId: id,
          message: {
            role: "user",
            content: [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: "image/png",
                  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+V9HkAAAAASUVORK5CYII=",
                },
              },
              { type: "future_block", text: "visible fallback" },
            ],
          },
        },
      ],
    ],
    [
      "kimi-code",
      ".kimi-code/sessions/work/session_" + id + "/agents/main/wire.jsonl",
      [{ type: "turn.prompt", prompt: "hello", time: timestamp }],
    ],
    [
      "codex",
      ".codex/sessions/2026/12/12/rollout-test-" + id + ".jsonl",
      [
        { type: "session_meta", payload: { id } },
        {
          type: "response_item",
          payload: {
            type: "message",
            id: "user",
            role: "user",
            content: [{ type: "input_text", text: "hello" }],
          },
        },
      ],
    ],
    [
      "dsh",
      ".dsh/sessions/project/" + id + "/session.v4.jsonl.zstd",
      [
        { type: "session", version: 4, id, createdAt: timestamp, delegationDepth: 0 },
        { seq: 1, type: "user/message", data: { source: { kind: "user" }, content: "hello" } },
      ],
    ],
  ] as const;
  for (const [p, rel, rows] of base) {
    const target = path.join(home, rel);
    await mkdir(path.dirname(target), { recursive: true });
    const raw = Buffer.from(
      p === "cline" ? JSON.stringify(rows) : rows.map((v) => JSON.stringify(v)).join("\n") + "\n",
    );
    const bytes = p === "dsh" ? zstdCompressSync(raw) : p === "claude-code" ? Buffer.concat([raw,
      Buffer.from(JSON.stringify({type:"api-request-blob",data:"x".repeat(18000)})+"\n"+
        JSON.stringify({type:"custom-title",customTitle:"Local title",sessionId:id})+"\n")]) : raw;
    await writeFile(target, bytes);
    const catalog = await sessions.list(root, p, signal, home);
    assert.equal(catalog.items.length, 1, p);
    if (p === "claude-code") assert.equal(catalog.items[0]!.title,"Local title");
    assert.equal(catalog.items[0]!.status, "new");
    const imported = await sessions.import(root, runtime, catalog.items[0]!.key, signal);
    assert.deepEqual(await readFile(path.join(root, "Inbox", imported.filename)), bytes);
    assert.equal((await sessions.list(root, p, signal, home)).items[0]!.status, "imported", p);
    assert.deepEqual(await readFile(target), bytes);
  }
  const scanned = await scanRecordSources(root);
  assert.equal(scanned.length, 6);
  const plan = await prepareRecordParsePlan(root, { mode: "parser", selected: new Set() });
  assert.equal(plan.jobs.length, 6, JSON.stringify(scanned.map((s) => [s.path, s.format])));
  const result = await runRecordParseBatch(root, plan.jobs, {
    parserVersion: PARSER_VERSION,
    timestamp,
    units: plan.units,
  });
  for (const r of result.items) assert.equal(r.status, "created", JSON.stringify(r));
  const records = await readRecordCatalog(root);
  assert.equal(records.conversations.length, 6);
  for (const [p] of base)
    assert.equal((await sessions.list(root, p, signal, home)).items[0]!.status, "parsed", p);
  for (const p of ["cline","sillytavern","kimi-code"]) {
    const row = records.conversations.find(c => c.header["platform"] === p)!;
    assert.equal((row.header["source"] as Record<string, unknown>)["locator"], undefined,
      "a hash of a picker path must not become a conversation identity for " + p);
  }
  const c = records.conversations.find((c) => c.header["platform"] === "claude-code")!;
  const data = JSON.parse(await readFile(path.join(root, c.path), "utf8"));
  assert.equal(data.resources[0].kind, "image");
  assert.equal((messageDefinitions(data) as any[])[0].content[1].text, "visible fallback");
  const one = await sessions.list(root, "cline", signal, home);
  await writeFile(path.join(home, base[0][1]), "[]");
  await assert.rejects(sessions.import(root, runtime, one.items[0]!.key, signal), /Session changed/);
  assert.equal((await sessions.list(root, "cline", signal, home)).items[0]!.status, "updated");
});

test("truncated empty steps do not shift diagnostics to the next message, and child names survive", async () => {
  const { extractSession } = await import("../../../src/adapters/parser/agent-session.mts");
  const base = { source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: timestamp };
  const rows = async function* () {
    yield { ...base, step_index: 0, truncated_fields: ["thinking"] };
    yield { ...base, step_index: 1, content: "reply" };
    yield { ...base, step_index: 2, type: "RUN_COMMAND", source: "TOOL", content: "ok" };
  };
  const x = await extractSession(
    "antigravity",
    rows(),
    { file: "transcript_full.jsonl", bytes: 5, sha256: "a".repeat(64) },
    "jsonl",
    {
      sessionId: id,
      child: true,
      selfName: "Reviewer",
      toolSteps: new Map([[2, { result: { id: "call", name: "list" } }]]),
    },
  );
  assert.equal(x.facts?.messages?.[0]?.name, "Reviewer");
  assert.equal(x.facts?.messages?.[1]?.role, "tool");
  assert.equal((x.parsed.draft["limitations"] as { at?: string }[])[0]?.at, undefined);
});

test("Codex separates approval and child runs, preserves independent threads and verifies the live tip exactly once",async t=>{
  await mkdir("tests/private/local-agent-import",{recursive:true});
  const dir=await mkdtemp(path.resolve("tests/private/local-agent-import/verify-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const root=path.join(dir,"store"),home=path.join(dir,"user"),runtime=path.join(dir,"runtime");
  const live=path.join(home,".codex","sessions"),archive=path.join(home,".codex","archived_sessions");
  for(const d of [root,runtime,live,archive])await mkdir(d,{recursive:true});
  await createRecordLibrary(root,{timestamp,anchor:{date:"2026-12-13",offset:"Z"}});
  const sessions=new LocalAgentSessions(),signal=new AbortController().signal;
  const next=(n:number)=>id.slice(0,-1)+n;
  const meta=(i:number,values:object={},ordinal=0)=>JSON.stringify({type:"session_meta",ordinal,payload:{id:next(i),storage_id:next(i),session_id:id,...values}})+"\n";
  const name=(n:number,base=live)=>path.join(base,"rollout-"+next(n)+".jsonl");
  const original=meta(1)+JSON.stringify({ordinal:1,text:"a ✓"})+"\n";
  const tail=meta(2,{history_base:{thread_id:next(1),end_byte_offset:Buffer.byteLength(original),end_ordinal_exclusive:2}},2)+JSON.stringify({ordinal:3,text:"b"})+"\n";
  await writeFile(name(1)+".zst",zstdCompressSync(Buffer.from(original+JSON.stringify({ordinal:2,text:"not inherited"})+"\n")));
  await writeFile(name(2),tail);
  await writeFile(name(3),meta(3,{source:{subagent:{other:"guardian"}},parent_thread_id:id}));
  await writeFile(name(4),meta(4,{thread_source:"subagent",parent_thread_id:id}));
  await writeFile(name(5,archive),meta(5,{session_id:next(5)}));
  await writeFile(name(6),meta(6,{session_id:next(6),thread_source:"agent_forked_thread"}));
  await writeFile(path.join(home,".codex/session_index.jsonl"),JSON.stringify({id,thread_name:"Parent"})+"\n");
  const scan=()=>sessions.list(root,"codex",signal,home);
  const {items}=await scan();
  assert.equal(items.length,5);
  assert.deepEqual(items.map(r=>r.kind??"main").sort(),["archived","main","main","review","subagent"]);
  assert.equal(items.filter(r=>r.title==="Parent").length,1);
  const choice=items.find(r=>r.title==="Parent")!;
  const abort=new AbortController();
  await assert.rejects(sessions.import(root,runtime,choice.key,abort.signal,phase=>{if(phase==="validate")abort.abort()}));
  assert.deepEqual(await scanRecordSources(root),[]);
  const {appendFileSync}=await import("node:fs");
  const {zstdDecompressSync}=await import("node:zlib");
  let added=false;
  const saved=await sessions.import(root,runtime,choice.key,signal,phase=>{
    if(phase==="validate"&&!added){added=true;appendFileSync(name(2),JSON.stringify({ordinal:4,text:"new"})+"\n")}
  });
  assert.equal(saved.snapshot,true);
  assert.equal(zstdDecompressSync(await readFile(path.join(root,"Inbox",saved.filename))).toString(),original+tail);
  assert.equal((await scan()).items.find(r=>r.key===choice.key)?.status,"updated");
  const {writeFileSync}=await import("node:fs");
  let touched=false;
  await assert.rejects(sessions.import(root,runtime,choice.key,signal,phase=>{
    if(phase==="validate"&&!touched){touched=true;writeFileSync(name(2),tail.replace('"b"','"c"')+JSON.stringify({ordinal:4,text:"different and longer"})+"\n")}
  }));
  assert.equal((await scanRecordSources(root)).length,1);
});
