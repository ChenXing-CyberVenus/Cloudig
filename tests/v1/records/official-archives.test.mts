import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises";
import { officialFile, withOfficialZip, assertOfficialGraph } from "../official-sources.mts";
import { createRecordLibrary } from "../../../src/adapters/library-data/record-library.mts";
import { indexRecordOfficialContainer } from "../../../src/adapters/parser/record-official-index.mts";
import { splitZipRecordSelector } from "../../../src/adapters/parser/official-zip.mts";
import { runRecordParseBatch } from "../../../src/app/parser/record-batch.mts";
import { PARSER_VERSION } from "../../../src/app/parser/registry.mts";
import { fingerprintFile } from "../../../src/adapters/storage/stream.mts";
import { projectMarkdownWithDiagrams } from "../../../src/adapters/parser/markdown-diagrams.mts";
import { isDeepStrictEqual } from "node:util";
import type { JsonObject } from "../../../src/core/contracts/types.mts";

const base=path.resolve("tests/private/schema-rebuild"),timestamp="2026-12-18T08:00:00Z";
for (const kind of ["deepseek","gemini","claudeCode","muse","chatgpt"] as const) {
  test("whole official archive through worker batch: "+kind, async()=>{
    const archive=await officialFile(kind),original=await fingerprintFile(archive);
    const sourcePath="Inbox/official.zip";
    await mkdir(base,{recursive:true});
    const root=await mkdtemp(path.join(base,"official-batch-"));
    try {
      await createRecordLibrary(root,{timestamp,anchor:{date:"2026-12-18",offset:"Z"}});
      const file=path.join(root,sourcePath);
      await copyFile(archive,file);
      const {index}=await indexRecordOfficialContainer(root,sourcePath);
      assert(index.schema==="cloudig/official-zip-index/1.0.0");
      assert.equal(index.platform,kind==="claudeCode"?"claude":kind);
      assert(index.records.length>0);
      assert.equal(index.source.sha256,original.sha256);
      const jobs=index.records.map(row=>({sourcePath,official:{...index,records:[row]}}));
      const result=await runRecordParseBatch(root,jobs,{parserVersion:PARSER_VERSION,timestamp});
      const failures=result.items.filter(i=>i.status!=="created");
      assert.deepEqual(failures,[]);
      assert.equal(result.items.length,jobs.length);
      assert.equal(result.state,"completed");
      assert.deepEqual(result.maintenanceWarnings,[]);
      assert.equal((await readdir(path.join(root,"Conversations"))).length,jobs.length);
      if(kind==="deepseek")await withOfficialZip(kind,async(zip,entries)=>{
        assert.equal(entries.length,result.items.length);
        for(const item of result.items){
          assert(item.status==="created");
          const {entry}=splitZipRecordSelector(String(index.records[item.index]!["selector"]));
          const source=JSON.parse((await zip.bytes(entry)).toString("utf8"));
          const saved=JSON.parse(await readFile(path.join(root,item.path),"utf8"));
          const edges=new Map<string,string|undefined>(source.messages.map((m:any)=>[String(m.id),m.parent_id==null?undefined:String(m.parent_id)]));
          assert.equal(edges.size,source.messages.length);
          const rows=assertOfficialGraph(saved,edges,source.current_message_id==null?undefined:String(source.current_message_id));
          const messages=new Map(rows.map(m=>[m["id"],m["content"] as JsonObject[]]));
          for(const m of source.messages){
            const blocks=messages.get(String(m.id))!;
            let cursor=0;
            for(const f of m.fragments){
              if(!["REQUEST","RESPONSE","TEMPLATE_RESPONSE","THINK"].includes(f.type)||typeof f.content!=="string")continue;
              const wanted=f.type==="THINK"?[{type:"reasoning",text:f.content,format:"markdown",...(typeof f.elapsed_secs==="number"&&f.elapsed_secs>=0?{duration:f.elapsed_secs}:{})}]:projectMarkdownWithDiagrams(f.content);
              for(const block of wanted){
                const pos=blocks.findIndex((v,j)=>j>=cursor&&isDeepStrictEqual(v,block));
                assert(pos>=0,"Missing or reordered DeepSeek source fragment");cursor=pos+1;
              }
            }
          }
        }
      });
      assert.deepEqual(await fingerprintFile(archive),original);
      assert.deepEqual(await fingerprintFile(file),original);
      console.log(JSON.stringify({official:kind,records:jobs.length,entries:Object.keys(index.entries).length}));
    } finally {
      assert.equal(path.dirname(await realpath(root)),await realpath(base));
      assert(!(await lstat(root)).isSymbolicLink());
      await rm(root,{recursive:true});
    }
  });
}
