import test from "node:test";
import assert from "node:assert/strict";
import { ChatGptWork } from "../../../src/adapters/parser/chatgpt-work.mts";
import type { JsonObject } from "../../../src/core/contracts/types.mts";
import type { SourceMessageFacts } from "../../../src/app/parser/adapter.mts";

test("Space versions require an attachment in the linked message, deduplicate by file ID, and only replace an original with an explicit mapping", () => {
  const name = "report.txt", part = {type:"attachment",name,id:"exact"};
  const space = {messages:[{message_id:"first",page_id:"page"}, {message_id:"last",page_id:"page",originals:{f:"exact"}}],
    pages:[{page_id:"page",files:[{file_id:"f",name,resource_id:"bytes"}, {file_id:"f",name,resource_id:"bytes"}, {file_id:"absent",name,error:"missing"}]}]};
  const work = new ChatGptWork({items:[{parts:[{type:"attachment",id:"bytes",src:"data:text/plain;base64,QQ=="}]}]}, undefined, undefined, space);
  const embedded = (p:JsonObject) => p["src"] ? "stored" : undefined;
  assert.deepEqual(work.fileBlock("last",part,"missing",embedded), {type:"attachment",resource:"stored"});
  assert.equal(work.fileBlock("unrelated",part,"missing",embedded), undefined);
  assert.equal(work.fileBlock("last",{...part,id:"different"},"missing",embedded), undefined);
  const earlier = work.fileBlock("first",part,"missing",embedded)!;
  assert.equal(earlier["type"], "box");
  assert.deepEqual((earlier["files"] as JsonObject[]).map(r=>r["resource"]), ["missing","stored"]);
  assert.equal(work.fileBlock("first",part,"missing",()=>undefined), undefined);
});

test("Work activity associates each reply with its child turn and leaves parent waits unassigned", () => {
  const speakers = new Map<JsonObject,SourceMessageFacts>();
  const turn = (id:string) => ({id,items:[{type:"agentMessage",phase:"final_answer",text:id}]});
  const project = new ChatGptWork({subagent_cards:[{thread_id:"child",displayName:"Editor",turns:[turn("two"),turn("one")]}]},undefined,
    {block(value,facts){speakers.set(value,facts);},current(){},conversationModel(){},message(){}});
  for(const id of ["one","two","absent"]){
    const block=project.activity({subagent_event:{thread:"child",action:"completed",raw:{id:"subagent-completed-"+id}}});
    assert.equal(speakers.get(block)?.sourceId,"agent-thread:child");
    assert.deepEqual(block["content"],id==="absent"?undefined:[{type:"markdown",text:id}]);
  }
  const waiting=project.activity({subagent_event:{action:"wait",raw:{}}});
  assert(!speakers.has(waiting));assert(!waiting["content"]);
});

test("only the owning message receives a Site, with a Window only for an actual saved document", () => {
  const project={project_id:"p",url:"https://example.org",preview:"data:image/png;base64,example",version_at_capture:4};
  const messages=[{message_id:"m",project_id:"p"}];
  for(const embedded of [false,true]){
    const work=new ChatGptWork({}, {messages,projects:[{...project,...(embedded?{document:"data:text/html;base64,PGgxPkE8L2gxPg==",document_bytes:10}:{})}]});
    const write=(part:JsonObject)=>part["type"]==="img"?"preview-id":"document-id";
    assert.deepEqual(work.siteBlocks({message_id:"other"},write),[]);
    const blocks=work.siteBlocks({message_id:"m"},write);
    assert.deepEqual(blocks.map(b=>b["type"]),embedded?["box","window"]:["box"]);
    assert.deepEqual(blocks[0]!["files"],[{path:"preview",resource:"preview-id"}]);
    if(embedded)assert.deepEqual(blocks[1]!["files"],[{path:"index.html",resource:"document-id"}]);
  }
});
