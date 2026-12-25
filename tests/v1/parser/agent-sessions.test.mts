import { messageDefinitions } from "../../../src/core/records/sequence.mts";
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { zstdCompressSync } from "node:zlib";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { streamAgentJsonl } from "../../../src/adapters/parser/agent-jsonl-stream.mts";
import { extractSession } from "../../../src/adapters/parser/agent-session.mts";
import { assembleConversationRecord } from "../../../src/app/parser/conversation-record.mts";
import {
  antigravitySessions,
  importAntigravitySession,
} from "../../../src/adapters/library-data/antigravity-import.mts";
import { OfficialZip } from "../../../src/adapters/parser/official-zip.mts";
import { createRecordLibrary } from "../../../src/adapters/library-data/record-library.mts";
import type { JsonObject } from "../../../src/core/contracts/types.mts";
const at = "2026-12-07T10:00:00.000Z",
  uuid = "7ad01234-7437-4000-bd06-3481ea229874";
async function* records(rows: JsonObject[]) {
  yield* rows;
}
const source = { file: "transcript_full.jsonl", sha256: "a".repeat(64), bytes: 10 };
const makeRecord = async (platform: "dsh" | "antigravity", rows: JsonObject[]) =>
  assembleConversationRecord({
    ...(await extractSession(platform, records(rows), source, "jsonl")),
    timestamp: at,
    parserVersion: "1.1.66",
  });

test("concatenated zstd frames can split UTF-8 and physical JSON lines; damaged tails fail", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cloudig-frame-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "session.v4.jsonl.zstd"),
    data = Buffer.from('{"a":"你好"}\n{"b":2}\n');
  const compressed = Buffer.concat(
    [data.subarray(0, 7), data.subarray(7, 13), data.subarray(13)].map((b) => zstdCompressSync(b)),
  );
  const read = async () => {
    const lines = [];
    for await (const line of streamAgentJsonl(file)) lines.push(line);
    return lines;
  };
  await writeFile(file, compressed);
  const full = await read();
  assert.deepEqual(
    full.map((r) => r.value),
    [{ a: "你好" }, { b: 2 }],
  );
  assert.equal(full.at(-1)?.end, data.length);
  await writeFile(file, compressed.subarray(0, -1));
  await assert.rejects(read);
});

test("DSH reconciles tool mirrors by call identity and keeps repeated human turns", async () => {
  const header = { type: "session", version: 4, id: "root", createdAt: Date.parse(at), delegationDepth: 0 };
  const human = (seq: number) => ({
    seq,
    type: "user/message",
    data: { source: { kind: "user" }, content: [{ type: "text", text: "again" }] },
  });
  const rec = await makeRecord("dsh", [
    header,
    human(1),
    { seq: 2, type: "tool/call", data: { name: "read", callId: "a", arguments: {} } },
    {
      seq: 3,
      type: "assistant/message",
      data: {
        message: {
          source: { model: "native-model" },
          content: [
            { type: "reasoning", text: "consider" },
            { type: "tool-call", id: "a", name: "read", arguments: {} },
          ],
        },
      },
    },
    {
      seq: 4,
      type: "tool/result",
      data: { message: { toolCallId: "a", content: [{ type: "text", text: "returned" }] } },
    },
    human(5),
  ]);
  const items = messageDefinitions(rec);
  assert.equal(items.length, 4);
  assert.deepEqual(rec["models"], ["native-model"]);
  assert.equal(rec["schema"], "cloudig/conversation/1.0.5");
  assert.deepEqual(rec["style"], {message_alignment:"timeline",bubble_roles:["user"]});
  const calls = items.flatMap((m) => m["content"] as JsonObject[]).filter((b) => b["call"] === "a");
  assert.deepEqual(
    calls.map((b) => b["kind"]),
    ["call", "result"],
  );
  assert.equal(items[2]!["id"], "event-4");
  assert.deepEqual(rec["messages"],items);
});

test("Antigravity compact transcripts keep request, system context and truncation separate; tool identity requires evidence", async () => {
  const base = { created_at: at, status: "DONE" };
  const rec = await makeRecord("antigravity", [
    {
      ...base,
      step_index: 0,
      source: "USER_EXPLICIT",
      type: "USER_INPUT",
      content:
        "<USER_REQUEST>\nMy question\n</USER_REQUEST>\n<ADDITIONAL_METADATA>workspace</ADDITIONAL_METADATA>",
    },
    {
      ...base,
      step_index: 1,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      thinking: "think",
      tool_calls: [{ name: "read", args: { path: "one" } }],
    },
    {
      ...base,
      step_index: 2,
      source: "MODEL",
      type: "GENERIC",
      content: "short excerpt",
      truncated_fields: ["content"],
    },
  ]);
  assert.deepEqual(rec["title"], { original: "My question" });
  const items = messageDefinitions(rec);
  assert.equal(items.length, 4);
  assert.notEqual(items[0]!["speaker"], items[1]!["speaker"]);
  const tool = (items.at(-1)!["content"] as JsonObject[])[0]!;
  assert.equal(tool["kind"], "activity");
  assert.equal(tool["call"], undefined);
  assert.equal((rec["limitations"] as JsonObject[])[0]!["at"], "/messages/3");
});

test("local capture keeps committed WAL pages, selects the full transcript and excludes unrelated files", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cloudig-ag-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const home = path.join(dir, "home"),
    lib = path.join(dir, "library"),
    runtime = path.join(dir, "cache"),
    provider = path.join(home, ".gemini/antigravity");
  const logs = path.join(provider, "brain", uuid, ".system_generated/logs");
  await mkdir(logs, { recursive: true });
  await mkdir(path.join(provider, "conversations"), { recursive: true });
  await mkdir(runtime);
  await mkdir(lib);
  await createRecordLibrary(lib, { timestamp: at, anchor: { date: at.slice(0, 10), offset: "Z" } });
  await writeFile(path.join(logs, "transcript_full.jsonl"), '{"full":true}\n');
  await writeFile(path.join(logs, "transcript.jsonl"), '{"short":true}\n');
  await writeFile(path.join(logs, "unrelated.txt"), "private");
  const db = new DatabaseSync(path.join(provider, "conversations", uuid + ".db"));
  t.after(() => {
    try {
      db.close();
    } catch {}
  });
  db.exec(
    "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE evidence(v); INSERT INTO evidence VALUES(17);",
  );
  assert.equal((await antigravitySessions(home))[0]?.complete, true);
  const result = await importAntigravitySession(lib, runtime, "antigravity/" + uuid, undefined, home);
  const zip = await OfficialZip.open(path.join(lib, result.path));
  try {
    assert.equal(zip.layout().platform, "antigravity");
    assert.equal(zip.layout().jsonEntries.length, 1);
    assert(![...zip.entries.keys()].some((n) => n.includes("unrelated") || n.endsWith("/transcript.jsonl")));
    const f = await zip.stage("conversations/" + uuid + ".db", runtime);
    const snapshot = new DatabaseSync(f.file, { readOnly: true });
    try {
      assert.equal(snapshot.prepare("SELECT v FROM evidence").get()?.["v"], 17);
    } finally {
      snapshot.close();
    }
  } finally {
    await zip.close();
    db.close();
  }
  await assert.rejects(importAntigravitySession(lib, runtime, "antigravity/../escape", undefined, home));
});
