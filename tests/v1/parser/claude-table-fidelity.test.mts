import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { bookmarkPayload } from "./bookmark-source-oracle.mts";
import { JSDOM } from "jsdom";
import { extractHtmlRecord } from "../../../src/app/parser/record-source.mts";
import { assembleConversationRecord } from "../../../src/app/parser/conversation-record.mts";
import { PARSER_VERSION } from "../../../src/app/parser/registry.mts";
import type { JsonObject } from "../../../src/core/contracts/types.mts";

function tables(document: Document): unknown[] {
  return [...document.querySelectorAll<HTMLTableElement>("table")].map(table => [...table.rows].map(row => [...row.cells].map(cell => ({
    text: cell.textContent?.replace(/\s+/gu, " ").trim(),
    align: cell.dataset["osisAlign"] ?? cell.style.textAlign,
    colspan: cell.colSpan, rowspan: cell.rowSpan,
    links: [...cell.querySelectorAll("a")].map(a => a.getAttribute("href"))
  }))));
}

const sample = process.env["CLOUDIG_RECORD_SAMPLE"];
test("latest Claude Chat and Cowork tables keep every cell, span, link, alignment and local wrapper", { skip: !sample }, async () => {
  let checked = 0, tableCount = 0, cells = 0;
  const profiles = new Map<string, number>();
  for (const file of await readdir(sample!)) {
    if (!file.endsWith(".html")) continue;
    const filePath = path.join(sample!, file), source = await readFile(filePath, "utf8");
    if (!source.includes('id="claude-export-data"')) continue;
    const original = new JSDOM(source);
    try {
      const extracted = await extractHtmlRecord({ filePath, temporaryRoot: path.resolve("tests/private/schema-rebuild") });
      const record = assembleConversationRecord({ ...extracted, parserVersion: PARSER_VERSION, timestamp: "2026-09-19T00:00:00Z" });
      const blocks = ((record["messages"] as JsonObject)["items"] as JsonObject[]).flatMap(message => message["content"] as JsonObject[]);
      const parsed = new JSDOM(blocks.flatMap(block => block["type"] === "html" ? [String(block["html"])] : block["format"] === "html" ? [String(block["text"])] : []).join(""));
      try {
        // Tables inside native cards are represented by a structured Box.
        // Compare the complete captured input within the owning message.
        const cards=original.window.document.querySelectorAll<HTMLElement>(".native-card[data-tool-use-id]");
        const toolTables=original.window.document.querySelectorAll<HTMLTableElement>("[data-osis-cowork-tool-id] > table");
        const payload=(cards.length||toolTables.length) ? bookmarkPayload(source,"claude-export-data") : undefined;
        for(const card of cards){
          if(!card.querySelector("table"))continue;
          const id=card.closest<HTMLElement>("[data-message-id]")?.dataset["messageId"];
          const msg=(payload?.["messages"] as JsonObject[] | undefined)?.find(m=>m["id"]===id);
          const tool=(msg?.["blocks"] as JsonObject[]|undefined)?.find(t=>t["id"]===card.dataset["toolUseId"]);
          assert(tool?.["input"],"native table needs its own source tool input");
          const message=((record["messages"] as JsonObject)["items"] as JsonObject[]).find(m=>m["id"]===id);
          const candidates=(message?.["content"] as JsonObject[]).filter(b=>b["type"]==="box"&&b["source"]==="claude.ai_"+String(tool["name"]));
          assert(candidates.some(b=>isDeepStrictEqual((b["data"] as JsonObject)?.["input"],tool["input"])),String(tool["name"]));
          card.remove();
        }
        for(const table of toolTables){
          const id=table.parentElement!.dataset["osisCoworkToolId"];
          const source=(payload!["messages"] as JsonObject[]).find(m=>(m["cowork_page_tools"] as JsonObject[]|undefined)?.some(t=>t["id"]===id));
          const tool=(source?.["cowork_page_tools"] as JsonObject[]|undefined)?.find(t=>t["id"]===id);
          assert(tool && source && tool["type"]==="tool_use");
          const message=((record["messages"] as JsonObject)["items"] as JsonObject[]).find(m=>m["id"]===source["id"]);
          assert((message?.["content"] as JsonObject[]).some(b=>b["type"]==="tool" && b["recipient"]==="tool:"+String(tool["name"]) && isDeepStrictEqual(b["input"],tool["input"])),String(id));
          table.remove();
        }
        assert.deepEqual(tables(parsed.window.document), tables(original.window.document), file);
        const found = [...parsed.window.document.querySelectorAll("table")];
        if(!found.length)continue;
        assert(found.every(t => t.parentElement?.classList.contains("table-wrap")), `${file}: new exporter wrapper survives inert extraction`);
        tableCount += found.length;
        cells += found.reduce((sum, t) => sum + [...t.rows].reduce((n, r) => n + r.cells.length, 0), 0);
        const profile = String((record["source"] as JsonObject)["profile"]);
        profiles.set(profile, (profiles.get(profile) ?? 0) + 1); checked++;
      } finally { parsed.window.close(); }
    } finally { original.window.close(); }
  }
  assert(checked >= 5, "three Chat profiles and two Cowork profiles");
  assert.deepEqual([...profiles.keys()].sort(), ["full", "light", "tree"]);
  console.log(JSON.stringify({ claude_files: checked, tables: tableCount, cells, profiles: Object.fromEntries(profiles) }));
});
