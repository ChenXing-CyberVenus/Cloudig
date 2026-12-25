import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";
import { MistralWork, mistralSchedule } from "../../../src/adapters/parser/mistral-work.mts";
import { inlineWork } from "../../../src/core/records/content-container.mts";
import { WorkResources } from "../../../src/adapters/parser/work-resources.mts";

test("scheduled tool receipts distinguish a query from a confirmed change and reject mismatched tasks", () => {
  const display={kind:"scheduled_task_action",taskId:"one",taskName:"Morning",operation:"create"};
  const schedule={cron:"30 6 * * *",timezone:"Asia/Tokyo"};
  const chunk={publicMetadata:{display},publicArguments:JSON.stringify({schedule}),publicResult:{success:true}};
  assert.deepEqual(mistralSchedule(chunk)?.["data"],{operation:"create",outcome:"success",id:"one",name:"Morning",schedule});
  assert.deepEqual(mistralSchedule({...chunk,publicMetadata:{display:{...display,operation:"list"}}})?.["data"],
    {operation:"list",outcome:"success"});
  assert.deepEqual(mistralSchedule({...chunk,isInterrupted:true})?.["data"],
    {operation:"create",outcome:"interrupted",id:"one",name:"Morning",schedule});
  assert.equal(mistralSchedule({...chunk,publicResult:{taskId:"two",success:true}}),undefined);
  assert.equal(mistralSchedule({...chunk,publicMetadata:{display:{operation:"create"}}}),undefined);
});

test("saved Work canvases offer inline playback across formats and old Window projections", () => {
  for (const [type, name, source] of [
    ["react","app.tsx","export default function App(){return <p>hello</p>}"],
    ["text/html","app.html","<main>test</main>"],
    ["text/markdown","notes.md","# Title"], ["table","test.md","|a|b|"]
  ] as const) {
    const work = new MistralWork({
      canvases: [{key:"doc",message_id:"m",type,source,resource_ids:["item"]}],
      resources: [{id:"item",name,asset_key:"doc",provenance:"native-canvas-source",status:"embedded",
        data_url:"data:text/plain;base64,"+Buffer.from(source).toString("base64")}]
    }, new WorkResources([]));
    const block=work.project("doc","m::0")![0]!;
    assert.equal(block["type"],"box");
    assert.equal(block["entry"],name);
    assert(inlineWork(block));
    assert(inlineWork({...block,type:"window"}));
    assert(!inlineWork({...block,type:"window",source:"other.example_workspace"}));
  }
  assert(inlineWork({type:"box",format:"react",source:"example.com_canvas"}));
  assert(!inlineWork({type:"box",format:"structured",source:"example.com_data"}));
});
import { museProjects } from "../../../src/adapters/parser/muse-project.mts";
import { SurfaceRecord } from "../../../src/adapters/parser/surface-record.mts";
import { SpaceSnapshots } from "../../../src/adapters/parser/chatgpt-visualize.mts";
import { projectSearchReferences } from "../../../src/adapters/parser/chatgpt-search-references.mts";
import { parseOpenUI, evaluateOpenUI } from "../../../src/ui/shared/conversation-renderer/openui-expression.mts";
import type { JsonObject } from "../../../src/core/contracts/types.mts";
import type { AdapterParseContext } from "../../../src/app/parser/adapter.mts";

test("Only a verified Code session is linear. A fork is not a child agent",()=>{
  const owner={surface:"code",project_id:"p",conversation_id:"s"};
  const payload={code:{session:{id:"s",projectId:"p"},children:["fork","subagent"].map((relation,i)=>({
    session:{id:"c"+i,projectId:"p",lineage:{parentSessionId:"s",rootSessionId:"s",relation}},messages:[{sessionId:"c"+i}]})),
    artifacts:[{sessionId:"s",externalUrl:"https://example.org/pr"},{sessionId:"other"}]},messages:[{sessionId:"s"}]};
  const work=new MistralWork(payload,new WorkResources([]));
  assert.equal(work.isSession({}),false);
  assert.throws(()=>work.isSession({...owner,project_id:"other"}));
  assert.equal(work.isSession(owner),true);
  assert.equal(work.children({childSessionId:"c0"}).length,0);
  assert.equal(work.children({childSessionId:"c1"}).length,1);
  assert.equal(work.children({childSessionId:"c1"}).length,0);
  assert.deepEqual(work.sessionEnd().map(z=>z["source"]),["chat.mistral.ai_artifact"]);
});

test("OpenUI uses local variables and original expressions. Same name in two views cannot leak",()=>{
  const first=parseOpenUI("root = @Max(0, @Round(sub + sub * $rate, 2))\n$rate = -0.125\nsub = 80");
  const second=parseOpenUI("root = $rate > 0.5 ? 1 : 0\n$rate = 0.4");
  const skip=()=>assert.fail("not a component");
  assert.equal(evaluateOpenUI(first,new Map(),skip),70);
  assert.equal(evaluateOpenUI(first,new Map([["$rate",.75]]),skip),140);
  assert.equal(evaluateOpenUI(second,new Map(),skip),0);
  assert.throws(()=>evaluateOpenUI(parseOpenUI("root = loop\nloop = root"),new Map(),skip));
  assert.throws(()=>parseOpenUI("root = window.document"));
  assert.throws(()=>evaluateOpenUI(parseOpenUI("root = @Unknown(1)"),new Map(),skip));
});

test("OpenUI belongs to its message version and UTF-16 position even with a shared image",()=>{
  const src="🌱\n~~~openui-lang\nroot = Markdown(\"x\")\n~~~";
  const owner="m::2";
  const work=new MistralWork({interfaces:[{key:owner,index:3,offset:3,values:[["$a",1]],images:[["gen-image://a","#anchor"]],links:[["gen-image://a",4]]}]},new WorkResources([]));
  assert.equal(work.interfaces(owner,3,src,new Map([[4,"r4"]]))[0]?.slot,0);
  assert.equal(work.interfaces("m::3",3,src,new Map([[4,"r4"]]))[0]?.slot,-1);
  assert.equal(work.interfaces(owner,3,src,new Map([[4,"r4"]]))[0]?.block["files"] instanceof Array,true);
});

test("Visualize repeats keep distinct state, prose order, and literal examples",()=>{
  const token="visualize{}", html="<main>Hello</main>";
  const ref={category:"app_block",name:"visualize",matched_text:token,data:{language:"html",content:html}};
  const record={message_id:"m",raw:{metadata:{content_references:[ref,ref],view_state:{widgets:{"m:0":{widgetState:{x:1}},"m:1":{widgetState:{x:2}}}}}}};
  const result=projectSearchReferences({markdown:"begin\n"+token+"\n\u0060"+token+"\u0060\n"+token+"\nend"},record,{},()=>"r");
  assert.deepEqual(result.map(z=>z["type"]),["markdown","box","markdown","box","markdown"]);
  assert.deepEqual(result.filter(z=>z["type"]==="box").map(b=>(b["data"] as JsonObject)["widgetState"]),[{x:1},{x:2}]);
  assert.match(String(result[2]?.["text"]),/visualize/u);
});

test("A saved page binds state only if owner, page, block and file agree",()=>{
  const ui={space_works:{"p:b":{owners:["m"],page_id:"p",block_id:"b",file_id:"f",raw:{metadata:{
    content_references:[{category:"app_block",name:"visualize",data:{language:"html",content:"<p>page</p>"}}]}}}}};
  const pages=new SpaceSnapshots({messages:[{message_id:"m",page_id:"p"}],pages:[{page_id:"p",snapshot:{content:{blocks:[
    {id:"b",markdown:"A ![clip](visualize:f) B",metadata:{visualization_state:{file_id:"other",state:{x:1}}}}]}}}]},ui);
  assert.equal(pages.forReply("other",()=>"r").length,0);
  const page=pages.forReply("m",()=>"r")[0]!;
  const sections=(page["data"] as JsonObject)["sections"] as JsonObject[];
  assert.deepEqual(sections.map(s=>s["markdown"]??"widget"),["A ","widget"," B"]);
  assert.equal((sections[1]!["data"] as JsonObject)["widgetState"],null);
});

test("Muse project cards retain closed member bytes and independent filenames",()=>{
  const bytes=Buffer.from("α\r\n"),data=deflateRawSync(bytes);
  const f={status:"embedded",size:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")};
  const payload={projects:[{cards:[8,9],files:[
    {...f,name:"a.txt",parts:["α","\r\n"]},
    {...f,name:"b.txt",member:{archive:"a",method:8,offset:0,length:data.length}},
    {status:"metadata_only",name:"c.txt"}]}],blobs:{a:"data:application/zip;base64,"+data.toString("base64")}};
  const pool=new SurfaceRecord({} as AdapterParseContext);
  const lookup=museProjects(payload,pool);
  assert.deepEqual(lookup("7"),[]);
  assert.deepEqual(lookup("8"),lookup("9"));
  assert.equal(pool.resources.length,2);
  assert.deepEqual((lookup("8")[0]!["files"] as JsonObject[]).map(f=>f["path"]),["a.txt","b.txt","c.txt"]);
  payload.projects[0]!.files[0]!.name="../bad";
  assert.throws(()=>museProjects(payload,pool)("8"));
});

import {attachAgentProfiles} from "../../../src/adapters/parser/agent-profile.mts";

test("a profile belongs to one observed speaker, not the first bot, matching text, or the thread",()=>{
  const messages=Array.from({length:4},()=>({content:[{type:"text",text:"Hello"}] as JsonObject[]}));
  const facts=["other","id","id","id"].map((sourceId,i)=>({sourceId,role:i===1?"user":"assistant"}));
  const metadata={agentId:"id",name:"Ada",instructions:"Read it",avatar:{glyph:"blob"}};
  const apply=(agent_id:string)=>attachAgentProfiles("grok",{bot:{agent_id,metadata}},{messages},facts);
  apply("other");
  assert.deepEqual(messages.map(m=>m.content.length),[1,1,1,1]);
  apply("id");
  assert.deepEqual(messages.map(m=>m.content.length),[1,1,2,1]);
  assert.deepEqual(messages[2]!.content[0],{type:"box",source:"cloudig.agent_profile",format:"structured",data:{actor:"id",name:"Ada",profile:metadata}});
  const dot={messages:[{content:[] as JsonObject[]}],portrait_owner:"id",portrait_resource:"r0",portrait_frames:"r1"};
  attachAgentProfiles("chatgpt",{dots_timeline:{room:{aeon_id:"a",members:[{aeon_id:"a",account_user_id:"id"}]},
    profile:{id:"a",display_name:"Dot",portrait:"original",avatar_manifest:{pet_id:"cat"}},pet:{id:"cat",spritesheet:"sheet"}}},dot,[facts[2]!]);
  const profile=dot.messages[0]!.content[0]!;
  assert.deepEqual(profile["files"],[{path:"portrait",resource:"r0"},{path:"avatar-frames.png",resource:"r1"}]);
  assert.doesNotMatch(JSON.stringify(profile["data"]),/original|sheet/);
});
