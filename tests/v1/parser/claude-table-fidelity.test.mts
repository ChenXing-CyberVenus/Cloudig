import { messageDefinitions } from "../../../src/core/records/sequence.mts";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { readFile } from "node:fs/promises";
import { resolveCurrentV1Samples } from "../../../scripts/resolve-v1-samples.mjs";
import path from "node:path";
import test from "node:test";
import { bookmarkPayload } from "./bookmark-source-oracle.mts";
import { JSDOM } from "jsdom";
import { extractHtmlRecord } from "../../../src/app/parser/record-source.mts";
import { assembleConversationRecord } from "../../../src/app/parser/conversation-record.mts";
import { PARSER_VERSION } from "../../../src/app/parser/registry.mts";
import { createOfflineContentRuntime } from "../../../src/ui/shared/conversation-renderer/content-runtime.mts";
import { duetCard } from "../../../src/ui/shared/conversation-renderer/duet-card.mts";
import type { JsonObject } from "../../../src/core/contracts/types.mts";

function cellsOf(table: HTMLTableElement, markdown = false) {
  return [...table.rows].map(row => [...row.cells].map(cell => ({
    text: cell.textContent?.replace(/\s+/gu, " ").trim(),
    align: (cell.dataset["osisAlign"] ?? cell.style.textAlign) || (markdown ? "left" : ""),
    colspan: cell.colSpan, rowspan: cell.rowSpan,
    links: [...cell.querySelectorAll("a")].map(a => a.getAttribute("href"))
  })));
}
const tables = (document: Document) => [...document.querySelectorAll("table")].map(t=>cellsOf(t));

const sample = process.env["CLOUDIG_RECORD_SAMPLE"];
test("latest Claude Chat and Cowork tables keep every cell, span, link, alignment and local wrapper", { skip: !sample }, async () => {
  let checked = 0, tableCount = 0, cells = 0, workTables = 0;
  const runtime = createOfflineContentRuntime();
  const profiles = new Map<string, number>();
  for (const {file:filePath, name:file, platform} of await resolveCurrentV1Samples(sample!)) {
    if (platform !== "claude") continue;
    const source = await readFile(filePath, "utf8");
    if (!source.includes('id="claude-export-data"')) continue;
    const original = new JSDOM(source);
    try {
      const extracted = await extractHtmlRecord({ filePath, temporaryRoot: path.resolve("tests/private/schema-rebuild") });
      const record = assembleConversationRecord({ ...extracted, parserVersion: PARSER_VERSION, timestamp: "2026-09-19T00:00:00Z" });
      const blocks = (messageDefinitions(record)).flatMap(message => message["content"] as JsonObject[]);
      if (extracted.parsed.adapter.id === "claude-work-surfaces-v1") {
        // Code and Duet present Markdown, structured cards and previews of
        // Markdown attachments. Check each table against its own message.
        const doc = original.window.document;
        for (const table of doc.querySelectorAll("table")) {
          const owner = table.closest<HTMLElement>("[data-message-id]")?.dataset["messageId"];
          const message = (messageDefinitions(record)).find(m=>m["id"]===owner);
          assert(owner && message);
          const view = doc.createElement("div");
          for (const b of message["content"] as JsonObject[]) {
            if (b["type"]==="markdown") view.insertAdjacentHTML("beforeend",runtime.renderMarkdown(String(b["text"])));
            if (String(b["source"]).startsWith("claude.ai_duet_")) view.append(duetCard({
              document:doc,language:"zh",signal:new AbortController().signal,image:()=>doc.createElement("span")
            },b));
            if (b["type"]==="attachment") {
              const resource = (record["resources"] as JsonObject[]).find(r=>r["id"]===b["resource"]);
              if (resource?.["mime"]!=="text/markdown" || !resource["data_base64"]) continue;
              const bytes=resource["data_base64"];
              view.insertAdjacentHTML("beforeend",runtime.renderMarkdown(Buffer.from(Array.isArray(bytes)?bytes.join(""):String(bytes),"base64").toString("utf8")));
            }
          }
          assert([...view.querySelectorAll("table")].some(t=>isDeepStrictEqual(cellsOf(t,true),cellsOf(table,true))),"missing or changed Code/Duet table");
          workTables++;
        }
        continue;
      }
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
          const message=(messageDefinitions(record)).find(m=>m["id"]===id);
          const candidates=(message?.["content"] as JsonObject[]).filter(b=>b["type"]==="box"&&b["source"]==="claude.ai_"+String(tool["name"]));
          assert(candidates.some(b=>isDeepStrictEqual((b["data"] as JsonObject)?.["input"],tool["input"])),String(tool["name"]));
          card.remove();
        }
        for(const table of toolTables){
          const id=table.parentElement!.dataset["osisCoworkToolId"];
          const source=(payload!["messages"] as JsonObject[]).find(m=>(m["cowork_page_tools"] as JsonObject[]|undefined)?.some(t=>t["id"]===id));
          const tool=(source?.["cowork_page_tools"] as JsonObject[]|undefined)?.find(t=>t["id"]===id);
          assert(tool && source && tool["type"]==="tool_use");
          const message=(messageDefinitions(record)).find(m=>m["id"]===source["id"]);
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
  console.log(JSON.stringify({ claude_files: checked, tables: tableCount, cells, workTables, profiles: Object.fromEntries(profiles) }));
});
