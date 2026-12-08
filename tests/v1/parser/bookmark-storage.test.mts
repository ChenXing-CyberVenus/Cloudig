import assert from "node:assert/strict";
import { mkdir, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { restoreBookmarkSection } from "../../../src/adapters/parser/bookmark-storage.mts";
import type { JsonObject } from "../../../src/core/contracts/types.mts";

async function decode(markup: string, id: string, data: JsonObject, packed = false) {
  const base = path.resolve("tests/private");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(path.join(base, "bookmark-storage-"));
  try {
    const file = path.join(root, "in.html"),
      tag = '<script id="' + id + '">',
      body = JSON.stringify(data);
    await writeFile(
      file,
      markup + tag + body + "</script>" + (packed ? "<script data-cloudig-bytes-reader></script>" : ""),
    );
    const handle = await open(file, "r");
    try {
      await restoreBookmarkSection(
        handle,
        new Map([
          [id, { start: Buffer.byteLength(markup), end: Buffer.byteLength(markup + tag + body), packed }],
        ]),
        id,
        data,
      );
    } finally {
      await handle.close();
    }
    return data;
  } finally {
    await rm(root, { recursive: true });
  }
}
test("archive bytes resolve local forward references and preceding attributes without merging file records", async () => {
  const files = [
    { name: "one", url: "data:test;base64,~cgB2~" },
    { name: "two", url: "data:test;base64,~cgB2=~eA==" },
    { name: "three", url: "data:test;base64,~cgB3~" },
  ];
  await decode(
    '<a href="data:text/plain;base64,eQ==" data-cloudig-b3="href">x</a>',
    "vendor",
    { files },
    true,
  );
  assert.deepEqual(
    files.map((x) => x.url),
    ["data:test;base64,eA==", "data:test;base64,eA==", "data:test;base64,eQ=="],
  );
  await assert.rejects(decode("", "vendor", { url: "~cgB3~" }, true), /Unresolved/);
});
test("projected public reasoning requires the original owner and exact raw markup", async () => {
  const body =
    '<article data-message-id="s1" data-message-index="2"><!--cloudig-ui-v1:1--><b title="x &amp; y">思考</b><!--/cloudig-ui-v1:1--></article>';
  const row = { id: "s1", index: 2, public_reasoning_html_ref: 1 };
  const restored = await decode(body, "yuanbao-export-data", { cloudig_ui_storage: 1, messages: [row] });
  assert.deepEqual(restored, {
    messages: [{ id: "s1", index: 2, public_reasoning_html: '<b title="x &amp; y">思考</b>' }],
  });
  await assert.rejects(
    decode(body, "yuanbao-export-data", {
      cloudig_ui_storage: 1,
      messages: [{ id: "s2", index: 2, public_reasoning_html_ref: 1 }],
    }),
    /foreign/i,
  );
});
test("an inactive branch cannot borrow the current page's Intelligent UI", async () => {
  const body =
    '<article data-message-id="m"><!--cloudig-ui-v1:1--><section class="osis-intelligent-ui" data-osis-ui-owner="m">图</section><!--/cloudig-ui-v1:1--></article>';
  const item = { message_id: "m", parts: [{ intelligent_ui: { record_id: "m" }, html_ref: 1 }] };
  await assert.rejects(
    decode(body, "chatgpt-export-data", {
      cloudig_ui_storage: 1,
      items_by_node: { inactive: [structuredClone(item)] },
    }),
    /foreign/i,
  );
  const data = await decode("", "chatgpt-export-data", {
    cloudig_ui_storage: 1,
    items_by_node: { inactive: [structuredClone(item)] },
    rendered_nodes: { inactive: body },
  });
  assert(!JSON.stringify(data).includes("cloudig-ui-v1:"));
  assert(JSON.stringify(data).includes("图"));
});
