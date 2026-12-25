import { parseFragment, serialize } from "parse5";
import { groupNativeCitations } from "../../../src/adapters/parser/mistral.mts";
import { inertHtmlEvidence } from "../../../src/adapters/parser/inert-html.mts";
import { hydrateDocumentCitations } from "../../../src/ui/shared/conversation-renderer/document-citations.mts";
import { recordedSpaceReply } from "../../../src/ui/shared/conversation-renderer/muse-space.mts";
import { INTERACTIVE_PROTOCOL, type InteractivePackage } from "../../../src/ui/shared/conversation-renderer/interactive-protocol.mts";
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { JSDOM } from "jsdom";
import { isJsonObject, type JsonObject } from "../../../src/core/contracts/types.mts";
import { chatGptTreeAdapter } from "../../../src/adapters/parser/chatgpt-tree.mts";
import { claudeWorkAdapter } from "../../../src/adapters/parser/claude-surfaces.mts";
import { previewKind } from "../../../src/ui/shared/conversation-renderer/file-preview-policy.mts";
import { resourceKind } from "../../../src/ui/shared/conversation-renderer/resource-card.mts";
import { museActivity, reportLayout, type MuseContext } from "../../../src/ui/shared/conversation-renderer/muse-activity.mts";
import { museAdapter } from "../../../src/adapters/parser/muse.mts";
import { renderStructuredBox } from "../../../src/ui/shared/conversation-renderer/structured-box.mts";

const source={file:"example.html",bytes:10,sha256:"0".repeat(64)};
const rows=(value: unknown):JsonObject[]=>Array.isArray(value)?value.filter(isJsonObject):[];
const item=(id:string,kind:string)=>({message_id:id,kind,parts:[{type:"md",text:id}]});

test("public Tree follows snapshot order, private trees with missing graph remain invalid",async()=>{
  const payload={entry_surface:"public_share",conversation_id:"shared:topic",
    shared_snapshot:{kind:"conversation",id:"topic",rows:[{id:"question"},{id:"answer"}]},
    items:[item("answer","assistant"),item("question","user")]};
  const context={source,manifest:{scope:"shared_snapshot",conversation_id:"shared:topic",source_url:"https://chatgpt.com/share/topic"},payload};
  const result=await chatGptTreeAdapter.parse(context);
  assert.deepEqual(rows(result["messages"]).map(row=>row["role"]),["user","assistant"]);
  assert.equal((result["source"] as JsonObject)["locator"] && ((result["source"] as JsonObject)["locator"] as JsonObject)["value"],"shared:topic");
  await assert.rejects(async()=>chatGptTreeAdapter.parse({...context,manifest:{}}),/turn graph/u);
  await assert.rejects(async()=>chatGptTreeAdapter.parse({...context,payload:{...payload,items:[payload.items[0]!]}}),/shared row/u);
});

test("Muse uses widget identity inside mixed text and keeps matching authored answers", async()=>{
  const payload={messages:[
    {key:"a",event:{message_id:"one",role:"assistant",payload:{content:"first [[hatch_widget:q]] last",
      widgets:[{kind:"option",widget_id:"q",data:{options:["yes","no"]},state:{data:{selectedText:"yes"}}}]}}},
    {key:"b",event:{message_id:"two",role:"user",payload:{content:"yes"}}}
  ],system_events:[{owner:"b",item:{type:"receipt"}}]};
  const result=await museAdapter("light").parse({source,manifest:{},payload});
  const [a,b]=rows(result["messages"]), blocks=rows(a!["content"]);
  assert.deepEqual(blocks.map(t=>t["type"]),["markdown","box","markdown"]);
  assert.equal(rows(b!["content"]).at(-1)?.["text"],"yes");
  const dom=new JSDOM("<main></main>");
  try {
    const root=renderStructuredBox({document:dom.window.document,language:"en",signal:new dom.window.AbortController().signal,
      image:()=>dom.window.document.createElement("div")},blocks[1]!);
    assert.match(root.querySelector('[data-selected="true"]')!.textContent!,/yes/u);
    assert.equal(root.querySelectorAll("button").length,0);
  } finally {dom.window.close();}
});

test("Muse references preserve occurrence and real bytes, transfer numbers are not blob identities",async()=>{
  const bytes=Buffer.from("hello"),key=createHash("sha256").update(bytes).digest("hex");
  const make=(k:string):JsonObject=>({messages:["a","b"].map(id=>({key:id,event:{role:"assistant",message_id:id,event_name:"delta.presentation",payload:{kind:"file",data:{}}}})),
    resources:["a","b"].map((owner,id)=>({id,owner,slot:"c0",kind:"file",status:"embedded",name:"file.txt",blob_id:k,transfer_id:0})),
    blobs:{[k]:"data:text/plain;base64,"+bytes.toString("base64")}});
  const adapter=museAdapter("full"),draft=await adapter.parse({source,manifest:{},payload:make(key)});
  assert.equal(rows(draft["resources"]).length,1);
  assert.deepEqual(rows(draft["messages"]).map(m=>rows(m["content"])[0]!["resource"]),["r1","r1"]);
  await assert.rejects(async()=>adapter.parse({source,manifest:{},payload:make("1".repeat(64))}),/integrity/u);
});

test("a Duet choice belongs to the recorded action and both task threads stay reachable",async()=>{
  const payload={source:{entry_surface:"duet"},scope:{reading_ids:["parent","next"]},
    messages:[{id:"parent",role:"user",body:"chosen",reading:{choice_label:"chosen",task_ids:["x","y"]}},
      {id:"next",role:"assistant",body:"result"},...["a","b"].map(id=>({id,role:"assistant",body:"same"}))],
    task_threads:["a","b"].map((id,i)=>({task_ids:[i?"y":"x"],root_id:id,message_ids:[id]}))};
  const result=await claudeWorkAdapter.parse({source,manifest:{exporter:{mode:"full"}},payload});
  assert.deepEqual(rows(result["messages"]).map(m=>[m["id"],m["role"]]),[["parent","system"],["a","assistant"],["b","assistant"],["next","assistant"]]);
  assert.equal(rows(rows(result["messages"])[3]!["content"])[0]?.["text"],"result");
});

test("Duet recommendations use the owning message and unique name, not the order or a remote icon",async()=>{
  const vector='<svg xmlns="http://www.w3.org/2000/svg"><circle r="9"/></svg>';
  const url="data:image/svg+xml;base64,"+Buffer.from(vector).toString("base64");
  const plugin=(name:string)=>({display_name:name,description:name+" 2026"});
  const payload={source:{entry_surface:"duet"},scope:{reading_ids:["card","older"]},
    messages:["card","older"].map(id=>({id,role:"notice",reading:{vectors:[vector]},
      body:JSON.stringify({kind:"plugin_suggestion",plugins:[plugin("A"),plugin("B")]})}))};
  const item=(name:string,count:number,src:string)=>`<li><img class="duet-vector" src="${src}"><span><b>${name}</b><span>${count} tools</span><span>${name} 2026</span></span></li>`;
  const html=`<section class="duet-native"><div><div class="duet-stack"><ul>${item("B",7,url)}${item("A",2,"https://example.org/x.svg")}</ul><p>Scope</p></div></div></section>`;
  const reading={mermaid:[],images:[],files:[],fragments:[{messageId:"unrelated",html:html.replace("7 tools","99 tools")},{messageId:"card",html}]};
  const result=await claudeWorkAdapter.parse({source,manifest:{exporter:{mode:"full"}},payload,reading});
  const blocks=rows(result["messages"]).map(m=>rows(m["content"])[0]!);
  assert.equal(rows(blocks[0]!["files"]).length,1);
  const dom=new JSDOM();
  try {
    const ctx={document:dom.window.document,language:"en" as const,signal:new dom.window.AbortController().signal,
      image:()=>dom.window.document.createElement("img")};
    const card=renderStructuredBox(ctx,blocks[0]!);
    assert.deepEqual([...card.querySelectorAll(".cloudig-journal-row")].map(row=>[row.querySelector("strong")?.textContent,
      row.querySelector(".cloudig-plugin-quantity")?.textContent,!!row.querySelector("img")]),[["A","2 tools",false],["B","7 tools",true]]);
    assert.match(card.textContent!,/Scope/u);
    const older=renderStructuredBox(ctx,blocks[1]!);
    assert.equal(older.querySelector("img,.cloudig-plugin-quantity"),null);
    assert.match(older.textContent!,/B 2026/u);
  } finally {dom.window.close();}
});

test("Duet grouped rules keep their own words, state and message identity without live actions",async()=>{
  const ids=["r1","r2"], messages=ids.map((id,i)=>({id,role:"notice",reading:i?{group_id:"g"}:{group_id:"g",member_ids:ids},
    body:JSON.stringify({kind:"standing_rule",words:"condition "+i,text:"generic help",state:i?"active":"pending"})}));
  const result=await claudeWorkAdapter.parse({source,manifest:{exporter:{mode:"light"}},payload:{
    source:{entry_surface:"duet"},scope:{reading_ids:["r1"]},messages}});
  const dom=new JSDOM();
  try {
    const saved=rows(result["messages"]);
    assert.deepEqual(saved.map(m=>[m["id"],m["role"]]),ids.map(id=>[id,"system"]));
    for (const [i,m] of saved.entries()){
      const card=renderStructuredBox({document:dom.window.document,language:"en",signal:new dom.window.AbortController().signal,
        image:()=>dom.window.document.createElement("img")},rows(m["content"])[0]!);
      assert.ok(card.textContent?.includes("condition "+i));
      assert.ok(card.textContent?.includes(i?"Active":"Pending"));
      assert.equal(card.querySelector("button"),null);
    }
  } finally {dom.window.close();}
});

test("Mistral native note opens on the correct inline occurrence and preserves its closing punctuation",()=>{
  const fragment=parseFragment('<p>A (<span class="osis-native-ref"><button class="osis-cite" aria-controls="x">Press</button></span>)<span class="osis-cite-detail" hidden id="x"><strong>Source</strong><small>Date</small><span>Extract</span></span> B</p>');
  groupNativeCitations(fragment);
  const dom=new JSDOM(inertHtmlEvidence(serialize(fragment)).html);
  try {
    const root=dom.window.document.body;
    hydrateDocumentCitations(root,new dom.window.AbortController().signal);
    const note=root.querySelector<HTMLElement>(".cloudig-document-sources")!;
    assert(note.hidden);assert.equal(note.parentNode!.nextSibling!.textContent,") B");
    root.querySelector("button")!.click();assert(!note.hidden);assert.equal(note.textContent,"SourceDateExtract");
    assert.equal(root.querySelectorAll("strong").length,1);
  } finally {dom.window.close();}
});
test("Muse Space replays only the recorded query and its own file, never a live action",()=>{
  const input:InteractivePackage={protocol:INTERACTIVE_PROTOCOL,entry:"index.html",token:"a",theme:"dawn",state:{},
    files:[{path:"assets/a",bytes:new Uint8Array([1,2,3]).buffer,mime:"application/octet-stream"}],
    data:{queries:[{action:"readNotes",args:{p:1},result:{text:"你好"}}]}};
  const query=(action:string,p:number)=>recordedSpaceReply(input,{path:"actions",method:"POST",bodyB64:Buffer.from(JSON.stringify({action,args:{p}})).toString("base64")});
  assert.deepEqual(JSON.parse(Buffer.from(query("readNotes",1).bodyB64,"base64").toString()),{data:{text:"你好"}});
  assert.equal(query("writeNotes",1).status,404);assert.equal(query("readNotes",2).status,404);
  assert.equal(recordedSpaceReply(input,{path:"assets/a",method:"GET"}).bodyB64,"AQID");
  assert.equal(recordedSpaceReply(input,{path:"../assets/a",method:"GET"}).status,404);
});

test("Claude web Code keeps synthetic notifications outside authored answers and model labels",async()=>{
  const payload={source:{entry_surface:"code"},messages:[{id:"notice",role:"assistant",model:"<synthetic>",content:[{type:"text",text:"New setting"}]}]};
  const result=await claudeWorkAdapter.parse({source,manifest:{exporter:{mode:"light"}},payload});
  assert.equal(rows(result["messages"])[0]?.["role"],"system");
  assert(!JSON.stringify(result).includes("<synthetic>"));assert(JSON.stringify(result).includes("New setting"));
});

test("Muse groups by native actor, even if tools arrive after the report; user task receipts follow the prompt",async()=>{
  const md="# Example\n\n| key | value |\n| --- | --- |\n| a | 2 |";
  const digest=createHash("sha256").update(md).digest("hex");
  const report="Saved [file](sandbox://workspace/x.md) "+md.replace(/\s+/gu," ");
  const actions=[
    {action_index:1,agent_id:"main",kind:"tool_call",agent_depth:0,created_at:"2026-12-01T09:00:01Z"},
    {action_index:3,agent_id:"A",kind:"subagent_started",title:"Same",agent_depth:1},
    {action_index:5,agent_id:"B",kind:"subagent_started",title:"Same",agent_depth:1},
    {action_index:6,subject_id:"A",kind:"subagent_finished",report},
    {action_index:9,agent_id:"B",kind:"tool_call"},
    {action_index:11,agent_id:"A",kind:"tool_call"},
    {action_index:13,agent_id:"C",kind:"tool_call",agent_depth:2},
  ];
  const payload={messages:[{key:"a",event:{message_id:"q",occurred_at_ms:Date.parse("2026-12-01T09:00:00Z"),role:"user",payload:{content:"start"}}},
    {key:"b",event:{message_id:"answer",occurred_at_ms:Date.parse("2026-12-01T09:00:05Z"),role:"assistant",payload:{content:"done"}}}],
    system_events:[{owner:"a",item:{type:"task_running",details:{tasks:[{agent_id:"A",response_preview:"preview only"}]}}}],
    resources:[{id:0,kind:"file",owner:"b",slot:"resource",name:"file.md",path:"workspace/x.md",status:"embedded",blob_id:digest}],
    blobs:{[digest]:"data:text/markdown;base64,"+Buffer.from(md).toString("base64")},
    activities:[{timestamp:"2026-12-01T09:00:12Z",message_id:"goal",details:{activity_thread_agent_id:"main",goal_actions:actions}}]};
  const owners=new Map<JsonObject,string>();
  const result=await museAdapter("light").parse({source,manifest:{},payload,record:{
    message(){},current(){},conversationModel(){},block:(block,facts)=>{if(facts.sourceId)owners.set(block,facts.sourceId);}
  }});
  const messages=rows(result["messages"]);
  assert.deepEqual(messages.map(m=>m["id"]),["q","activity:goal","answer"]);
  assert.deepEqual(rows(messages[0]!["content"]).map(b=>b["type"]),["markdown","tool"]);
  const steps=rows(rows(messages[1]!["content"])[0]!["content"]);
  assert.equal(steps.length,7);assert.equal(owners.get(steps[3]!),"agent-thread:A");
  assert.equal(owners.get(steps[5]!),"agent-thread:A");assert.equal(owners.get(steps[4]!),"agent-thread:B");
  const restored=String((steps[3]!["output"] as JsonObject)["report"]);
  assert(restored.endsWith(md));assert.equal(restored.replace(/\s+/gu," "),report);
  assert.equal(actions[3]!.report,report);
  const dom=new JSDOM("<main></main>"),doc=dom.window.document;
  try {
    const ctx:MuseContext={doc,en:true,stamp:s=>s,markdown:s=>{const p=doc.createElement("p");p.textContent=s;return p;},
      fold:(label,closed)=>{const root=doc.createElement("details"),title=doc.createElement("summary"),body=doc.createElement("div");title.textContent=label;root.append(title,body);root.open=!closed;return{root,body};},
      defer:(_fold,build)=>build()};
    const el=museActivity(ctx,steps.map(value=>({value})),false)!;
    assert.equal(el.querySelectorAll("[data-agent]").length,3);
    assert.equal(el.querySelectorAll("[data-agent] [data-agent]").length,0,"same depth is not parent evidence");
    const a=el.querySelector("[data-agent='1']")!;
    assert.deepEqual([...a.querySelectorAll(".cloudig-muse-step-index")].map(n=>n.textContent),["3","6","11"]);
    const task=a.querySelector<HTMLDetailsElement>("[data-step='3']")!;task.open=true;
    const toggle=el.querySelector("button")!;toggle.click();
    assert.deepEqual([...el.querySelectorAll(".cloudig-muse-step-index")].map(n=>n.textContent),["1","3","5","6","9","11","13"]);
    toggle.click();assert.equal(el.querySelector("[data-step='3']"),task);assert(task.open);
  } finally {dom.window.close();}
  payload.resources[0]!.path="workspace/different/x.md";
  const other=await museAdapter("full").parse({source,manifest:{},payload});
  const updated=rows(rows(rows(other["messages"])[1]!["content"])[0]!["content"]);
  assert.equal((updated[3]!["output"] as JsonObject)["report"],report);
});

test("Markdown MIME restores a named report without a file extension, without overriding explicit text",()=>{
  assert.equal(previewKind("Field report","text/markdown; charset=utf-8"),"md");
  assert.equal(resourceKind("Field report","text/markdown"),"MD");
  assert.equal(previewKind("report.txt","text/markdown"),"txt");
});

test("An undated Muse activity cannot delay a later timed activity or pull a linked one away from its owner",async()=>{
  const payload={messages:[{key:"a",event:{seq:7,message_id:"q",role:"user",occurred_at_ms:Date.parse("2026-12-01T10:00:00Z"),payload:{content:"Question"}}},
    {key:"b",event:{seq:8,message_id:"r",role:"assistant",occurred_at_ms:Date.parse("2026-12-01T10:00:05Z"),payload:{content:"Answer"}}}],
    activities:[{message_id:"undated",title:"No time"},{message_id:"timed",timestamp:"2026-12-01T10:00:01Z",title:"Timed"},
      {linked_seq:8,timestamp:"2026-12-01T08:00:00Z",title:"Linked"}]};
  const result=await museAdapter("light").parse({source,manifest:{},payload});
  const messages=rows(result["messages"]);
  assert.deepEqual(messages.map(m=>m["id"]),["q","activity:timed","r","activity:undated"]);
  assert.equal(rows(messages[2]!["content"]).at(-1)?.["title"],"Linked");
});

test("Only matching Muse task previews can restore line breaks, never replace the rest of a report",async()=>{
  const payload={messages:[],system_events:[{item:{details:{tasks:[{agent_id:"one",response_preview:"Title\n\nIntro…"}]}}}],
    activities:[{message_id:"goal",details:{goal_actions:["one","two"].map(agent_id=>({agent_id,kind:"subagent_finished",report:"Title Intro unchanged ending"}))}}]};
  const result=await museAdapter("full").parse({source,manifest:{},payload});
  const steps=rows(rows(rows(result["messages"])[0]!["content"])[0]!["content"]);
  assert.deepEqual(steps.map(b=>(b["output"] as JsonObject)["report"]),["Title\n\nIntro unchanged ending","Title Intro unchanged ending"]);
});

test("Muse restores a flattened outline only in presentation and leaves code and normal headings intact",()=>{
  assert.equal(reportLayout("## Review\n\nFirst - **a** - **b** ### 2) Link ### 3) End"),"## Review\n\nFirst\n- **a**\n- **b**\n\n2) Link\n\n3) End");
  for(const sample of ["A literal ### 2) and ### 3)", "## Notes\n\n\x60### 2) code ### 3) example\x60", "## Title\n\n### 2) One\n\n### 3) Two"])
    assert.equal(reportLayout(sample),sample);
});

import { mergeTimed } from "../../../src/adapters/parser/timed-messages.mts";
import { routeMembers } from "../../../src/ui/shared/conversation-renderer/saved-route-map.mts";
import { projectPlaces } from "../../../src/ui/shared/conversation-renderer/saved-locations.mts";
import { grokCardData,grokPages } from "../../../src/adapters/parser/grok-bot.mts";
import { WorkResources } from "../../../src/adapters/parser/work-resources.mts";

test("clocked standalone events keep the witnessed mainline and ties in source order",()=>{
  const time=(n:number)=>new Date(1000*n).toISOString();
  const insert=[4,2,2].map((n,i)=>({id:"e"+i,role:"assistant",at:time(n),content:[]}));
  assert.deepEqual(mergeTimed(["a","b","c","d"],id=>1000*({a:1,b:2,c:5,d:3}[id]??0),insert),["a","b","e1","e2","e0","c","d"]);
});
test("routes keep source point numbers for reversed, partially shared and disjoint stops",()=>{
  const data={points:["a","b","c","d"].map(id=>({id})),groups:[["b","a"],["c","b"],["d","absent"]].map(ids=>({locations:ids.map(point_id=>({point_id}))}))};
  assert.deepEqual(routeMembers(data,-1),[0,1,2,3]);
  assert.deepEqual(routeMembers({...data,groups:[{route:{}}]},0),[0,1,2,3]);
  assert.deepEqual(routeMembers(data,0),[1,0]);assert.deepEqual(routeMembers(data,1),[2,1]);assert.deepEqual(routeMembers(data,2),[3]);
});
test("an archived map uses its crop, can cross the date line and never fabricates a pin",()=>{
  const places=[{latitude:0,longitude:-180},{latitude:0,longitude:0},{latitude:89,longitude:3}];
  assert.deepEqual(projectPlaces(places,{zoom:1,width:120,height:80,left:452,top:216}),[{index:0,x:.5,y:.5}]);
  assert.deepEqual(projectPlaces(places,{width:120}),[]);
  assert.deepEqual(projectPlaces([{latitude:0,longitude:0}]),[{index:0,x:.5,y:.5}]);
});
test("a BOT Page stays between its paragraphs, without evaluating a bundle or writing private form values",()=>{
  const pool=new WorkResources([]);
  const preview=grokPages('<div class="cg-body">before</div><div class="bot-surface"><section class="bot-page"><strong>Card</strong><button data-bot-page="1"></button></section></div><div class="cg-body">after</div>',
    [{index:1,title:"Card",bundleJsonText:'{"userModule":"throw Error()"}'}],pool,[]);
  assert.deepEqual(preview?.map(b=>b["html"]??b["source"]),["before","grok.com_bot_page","after"]);
  assert.equal(pool.values.length,1);
  const form=grokCardData({message:{type:"user-form",formRequest:{fields:[{label:"password",secret:true,defaultValue:"never-project"}]}}});
  assert.doesNotMatch(JSON.stringify(form),/never-project/u);
});

import { taskAnswerBlocks } from "../../../src/adapters/parser/gemini-agent.mts";

test("a child task projects only the exact native card at its own placeholder, never code examples",()=>{
  const url="http://googleusercontent.com/action_card_content/id";
  const table=Array(35).fill(null),response=Array(13).fill(null);
  table[34]=[[[url],{"133":[null,null,[null,"Test subject","Test body",["user@example.org"]]]}]];
  response[12]=table;
  const turn=[null,null,null,[[response]]];
  const blocks=taskAnswerBlocks(["before",url,"~~~",url,"~~~","after"].join("\n"),turn);
  assert.deepEqual(blocks.map(b=>b["type"]),["markdown","box","markdown"]);
  assert.equal((blocks[1]!["data"] as JsonObject)["kind"],"mail");
  assert.ok(String(blocks[2]!["text"]).includes(url));
  assert.equal(taskAnswerBlocks(url,[])[0]!["text"],url);
});
