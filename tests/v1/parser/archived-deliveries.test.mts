import { skillProposals } from "../../../src/adapters/parser/claude-skills.mts";
import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import type { JsonObject } from "../../../src/core/contracts/types.mts";
import { restoreClaudeSection } from "../../../src/adapters/parser/claude-storage.mts";
import { chatGlmFullAdapter } from "../../../src/adapters/parser/chatglm.mts";
import { ChatGptWork } from "../../../src/adapters/parser/chatgpt-work.mts";
import { chatGptLightAdapter } from "../../../src/adapters/parser/chatgpt-light.mts";
import { chatGptFullAdapter } from "../../../src/adapters/parser/chatgpt-full.mts";
import { MistralWork } from "../../../src/adapters/parser/mistral-work.mts";
import { WorkResources } from "../../../src/adapters/parser/work-resources.mts";
import { embeddedImageDataUrl } from "../../../src/adapters/parser/embedded-data.mts";
import type { SourceMessageFacts } from "../../../src/app/parser/adapter.mts";
import { parseFragment as parseMediaFragment } from "parse5";
import { cardMedia, mapCamera } from "../../../src/adapters/parser/claude-card-media.mts";
import { assembleConversationRecord } from "../../../src/app/parser/conversation-record.mts";
import { projectRecordForReading } from "../../../src/core/records/presentation.mts";

const source = { file:"synthetic.html", bytes:1, sha256:"0".repeat(64) };
const rows = (v:unknown) => v as JsonObject[];
const data = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const hash = (s:string) => createHash("sha256").update(s).digest("hex");
async function parse(adapter:typeof chatGlmFullAdapter,payload:JsonObject) {
  const messages:SourceMessageFacts[]=[];
  const draft=await adapter.parse({source,manifest:{},payload,record:{
    message(i,f){messages[i]=f},current(){},block(){},conversationModel(){}
  }});
  return assembleConversationRecord({parsed:{draft,adapter:adapter.manifest,sourceFingerprint:source,systemLogErrors:[]},
    facts:{messages},parserVersion:"1.1.83",timestamp:"2026-12-21T12:00:00Z"});
}

test("Claude v2 restores ordered fields, exact wire bytes, BOM, duplicates of pooled strings and rejects corruption",()=>{
  const raw='{"x":  1}\n', html="\uFEFF<a>\u2029", url="data:text/html;base64,"+Buffer.from(html).toString("base64");
  const body={artifacts:[{source:null,file_data_ref:"file"}],http_capture:{raw_body_text:raw,raw_body_base64:null},
    raw_conversation:null,notes:[{cgString:0},{cgString:0}]};
  const original={format:"example",...body,notes:["你好","你好"],resource_data:{file:url},raw_conversation:{x:1},
    http_capture:{raw_body_text:raw,raw_body_base64:Buffer.from(raw).toString("base64")},artifacts:[{source:html,file_data_ref:"file"}]};
  const saved=JSON.stringify(original).replaceAll("<","\\u003c").replaceAll("\u2029","\\u2029");
  const packed=Buffer.from(JSON.stringify([["你好"],body]));
  const z={keys:Object.keys(original),codec:"claude-json-gzip/1",packed:packed.length,bytes:Buffer.byteLength(saved),
    data:gzipSync(packed).toString("base64"),wire:true,src:[0],sha256:hash(saved)};
  const restore=(patch:JsonObject)=>restoreClaudeSection({format:"example",resource_data:{file:url},cloudig_section:{...z,...patch}});
  assert.deepEqual(restore({}),original);
  for(const patch of [{packed:packed.length-1},{bytes:1},{sha256:"a".repeat(64)},{keys:[...z.keys,"format"]},{src:[0,0]},{data:z.data+"!"}]) assert.throws(()=>restore(patch));
});

test("groups keep independent participants, authentic portraits and an interruption exactly between two process steps",async()=>{
  const members=["a","b"].map(identity_id=>({identity_id,id:"row-"+identity_id,name:"member-"+identity_id,portrait:data}));
  const user={id:"u",role:"user",content_markdown:"same",insertion:{owner_id:"x",event_index:1,add_id:"input"}};
  const answer={id:"x",role:"assistant",model:"same-model",sender:{id:"a"},activity:{events:[
    {type:"tool_calls",tool:"Read",call_id:"one",arguments:"before"},
    {type:"add_input",user_message_id:"u",raw:{add_input:{add_id:"input",prompt:"same"}}},
    {type:"tool_result",tool:"Read",call_id:"one",call_event:0,result:"after"},
    {type:"text",text:"same"},{type:"widget",widget:{content:"<p>hello</p>"}}
  ]}};
  const second={id:"y",role:"assistant",model:"same-model",sender:{id:"b"},content_markdown:"same"};
  const r=await parse(chatGlmFullAdapter,{room:{members},message_order:["u","x","y"],messages:[user,answer,second]});
  const messages=rows(r["messages"]);
  assert.deepEqual(messages.map(m=>m["speaker"]),["member:a","user:unnamed","member:a","member:b"]);
  assert.equal(rows(messages[0]!["content"])[0]!["input"],"before");
  assert.equal(rows(messages[2]!["content"])[0]!["output"],"after");
  assert.equal(rows(messages[2]!["content"]).at(-1)!["type"],"box");
  const reading=projectRecordForReading(r,{assistantDisplayName:"global",assistantAvatar:"fallback",userAvatar:"user",userName:"user",models:[],assistantName:"AI",platform:"chatglm",conversationName:"group",effectiveEditedAt:"",contentTime:{state:"unavailable"}},{names:{assistant:"single"}});
  const parties=rows(reading["messages"]).map(m=>m["party"] as JsonObject);
  assert.equal(parties[0]!["name"],"member-a");assert.equal(parties[3]!["name"],"member-b");
  assert.ok(parties[0]!["portrait"]);assert.ok(parties[3]!["portrait"]);
});

test("only recognized raster pairs are corrected, never unknown bytes or SVG",()=>{
  const wrong = data.replace("image/png","image/jpeg");
  assert.throws(()=>embeddedImageDataUrl(wrong));
  assert.equal(embeddedImageDataUrl(wrong,true).mime,"image/png");
  assert.throws(()=>embeddedImageDataUrl("data:image/png;base64,SGVsbG8=",true));
  assert.throws(()=>embeddedImageDataUrl(data.replace("png","svg+xml"),true));
});

test("Mistral Light WebP preview has its own identity, while the original must match the delivery digest",()=>{
  const canvas={resources:[{id:"r",asset_key:"m",name:"v.webp",mime:"image/webp",provenance:"inline-image",
    data_url:"data:image/webp;base64,UklGRgAAAABXRUJQ"}],files:[{index:0,key:"m",resource_id:"r",name:"v.webp",mime:"image/webp",delivered_size:99,delivered_sha256:"f".repeat(64)}]};
  const resources:JsonObject[]=[];
  const file=(light:boolean)=>new MistralWork(canvas,new WorkResources(resources),light).step("m",0,{type:"file_reference"});
  assert.equal(file(true)?.[0]?.["type"],"image");assert.equal(resources[0]?.["bytes"],12);
  assert.equal((resources[0]?.["original"] as JsonObject)["bytes"],99);
  assert.throws(()=>file(false),/SHA-256/);
});

test("GPT only joins exact work steps and sandbox paths, keeping fenced examples and the download",async()=>{
  const action={kind:"tool",message_id:"op",name:"Browser",tool_activity:{group_message_id:"g",group_step_id:"s",status:"failed",browser_screenshots:[{provider:"web",tool_summary:"read example"}]}};
  const items=[{kind:"thinking",message_id:"g",activity_group:{items:[{id:"s",label:"Lookup"}]}},action,
    {kind:"assistant",message_id:"a",parts:[{type:"md",text:"~~~\n![sample](sandbox:/a.png)\n~~~\n![image](sandbox:/a.png)\n[a.png](sandbox:/a.png)\n![other](sandbox:/sub/a.png)"},
      {type:"attachment",message_id:"a",sandbox_path:"/a.png",mime_type:"image/png",src:data,name:"a.png"}]}];
  const r=await parse(chatGptFullAdapter,{items});
  const content=rows(rows(r["messages"])[0]!["content"]), joined=JSON.stringify(content);
  assert.equal(joined.split("read example").length,2);assert.match(joined,/failed/);
  assert.match(joined,/sample/);assert.match(joined,/sub\/a.png/);
  assert.equal(content.filter(b=>b["type"]==="image").length,1);
  assert.equal(content.filter(b=>b["type"]==="attachment").length,1);
  assert(!joined.includes("[a.png](sandbox:"));
  assert.equal(content.find(b=>b["type"]==="image")?.["resource"],content.find(b=>b["type"]==="attachment")?.["resource"]);
  assert.equal(rows(r["resources"]).length,1);
});

test("a browser action never attaches to a different turn or an ambiguous group",()=>{
  const work = new ChatGptWork({});
  const group = {kind:"thinking",message_id:"g",activity_group:{items:[{id:"s",label:"Step"}]}};
  const op = {kind:"tool",tool_activity:{group_message_id:"g",group_step_id:"s",status:"failed"}};
  for(const items of [[group,{kind:"user"},op],[group,structuredClone(group),op]]) {
    work.linkSteps(items);
    assert.equal(work.operations(op).length,1);
    assert.equal(rows(work.publicSteps(group,()=>undefined)?.["content"]).length,1);
  }
});

test("a separate sandbox media position uses the attached bytes, including an encoded path",async()=>{
  const items = [{kind:"assistant",message_id:"a",parts:[
    {type:"md",text:"Before\n![Clip](sandbox:/a%20b.mp4)\nAfter"},
    {type:"attachment",message_id:"a",name:"a b.mp4",sandbox_path:"/a b.mp4",mime_type:"video/mp4",src:"data:video/mp4;base64,YQ=="}
  ]}];
  const r=await parse(chatGptFullAdapter,{items}), content=rows(rows(r["messages"])[0]!["content"]);
  assert.deepEqual(content.map(b=>b["type"]),["markdown","box","markdown","attachment"]);
  assert.equal(rows(content[1]!["files"])[1]!["resource"],content[3]!["resource"]);
});

test("a Light thumbnail stays in place and never pretends to be the downloadable original",async()=>{
  const items = [{kind:"assistant",message_id:"a",parts:[
    {type:"md",text:"![Preview](sandbox:/file.png)\n[file.png](sandbox:/file.png)\n![Film](sandbox:/clip.mp4)"},
    {type:"img",availability:"embedded_thumbnail",sandbox_path:"/file.png",mime_type:"image/png",name:"file.png",src:data},
    {type:"attachment",availability:"metadata_only",sandbox_path:"/clip.mp4",name:"clip.mp4"}
  ]}];
  const r=await parse(chatGptLightAdapter,{items}), blocks=rows(rows(r["messages"])[0]!["content"]);
  assert.deepEqual(blocks.map(b=>b["type"]),["image","attachment","attachment"]);
  assert.deepEqual(rows(r["resources"]).map(b=>b["availability"]),["embedded","metadata_only","metadata_only"]);
});

test("a saved place resolves by call and place link, never by ambiguous names or photo order", () => {
  const card = {kind:"places_map",tool_use_id:"tool",map_width:200,map_pins:[[2,150,25],[1,40,30]]};
  const input = {locations:[{place_id:"a",name:"Park"},{place_id:"b",name:"Park"}]};
  const fragment = parseMediaFragment('<div data-tool-use-id="tool"><div class="native-card-item"><h4><a href="https://example.org/b">Park</a></h4><img data-osis-image-key="p" data-credit="Artist" data-source-url="https://example.org/p.jpg"></div></div>');
  const result = {raw:{structured_content:{enriched_places:{b:{maps_url:"https://example.org/b",rating:4}}}}};
  assert.deepEqual(cardMedia(fragment,card,input).photos,[]);
  assert.deepEqual(cardMedia(fragment,card,input,result).photos,[{key:"p",place:"b",src:"https://example.org/p.jpg",credit:"Artist"}]);
  assert.deepEqual(cardMedia(fragment,{...card,tool_use_id:"other"},input,result).photos,[]);
  const light = cardMedia(fragment,card,{locations:[input.locations[0]!]});
  assert.equal(light.photos[0]?.place,"a");
  const camera={width:200,height:100};
  assert.deepEqual(mapCamera(card,camera,"local",input)["pins"],[{index:1,left:.75,top:.25},{index:0,left:.2,top:.3}]);
  for(const map_pins of [[[1,1,1],[1,2,2]],[[1,0,0],[2,250,0]],[[1,10,9]]]){
    assert.equal(mapCamera({...card,map_pins},camera,"local",input)["pins"],undefined);
  }
});

test("ChatGPT image reference stays in prose and its delivery follows the rest of the answer",async()=>{
  const original={type:"attachment",name:"sky.png",sandbox_path:"/photo/sky.png",mime_type:"image/png",src:data};
  const text="First\n![Old sky](sandbox:/photo/sky.png)\n[sky.png](sandbox:/photo/sky.png)\nLast";
  for(const adapter of [chatGptLightAdapter,chatGptFullAdapter]){
    const asset=adapter===chatGptLightAdapter?{...original,type:"img",availability:"embedded_thumbnail"}:original;
    const record=await parse(adapter,{items:[{kind:"assistant",message_id:"a",parts:[{type:"md",text},asset]}]});
    const blocks=rows(rows(record["messages"])[0]!["content"]);
    assert.deepEqual(blocks.map(b=>b["type"]),["markdown","image","markdown","attachment"]);
    assert.match(String(blocks[2]!["text"]),/Last/);
    assert.equal(blocks[1]!["resource"]===blocks[3]!["resource"],adapter===chatGptFullAdapter);
  }
});

test("only a complete path inventory changes file order, ignoring code, repeats and same names in other directories",async()=>{
  const files=["/src/b.txt","/src/a.txt"].map((path,i)=>({type:"attachment",id:"id"+i,sandbox_path:path,name:path.slice(5),mime_type:"text/plain",availability:"metadata_only"}));
  const list="| File | Details |\n|--|--|\n| [a.txt](sandbox:/src/a.txt) | 1 |\n| [b.txt](sandbox:/src/b.txt) | 2 |";
  for(const [text,ordered] of [[list,true],[list+"\n\n"+list.split("\n").map((row,i,all)=>i>=2?all[5-i]:row).join("\n"),false],["~~~\n"+list+"\n~~~",false],[list.replace("/src/b","/other/b"),false],[list.split("\n").slice(0,3).join("\n"),false],[list.replace("/src/a","/src/b"),false]] as const){
    const record=await parse(chatGptFullAdapter,{items:[{kind:"assistant",message_id:"a",parts:[{type:"md",text},...files]}]});
    const cards=rows(rows(record["messages"])[0]!["content"]).filter(b=>b["type"]==="attachment");
    const names=cards.map(b=>rows(record["resources"]).find(f=>f["id"]===b["resource"])!["name"]);
    assert.deepEqual(names,ordered?["a.txt","b.txt"]:["b.txt","a.txt"]);
  }
});

test("Claude skill receipt is scoped to its proposal index. No approval from names, versions, duplicates or a failed call", () => {
  const md = "---\nname: local\n---\n  Exact body\r\n";
  const proposals = [{name:"same",kind:"new",skillMd:md},{name:"same",kind:"improvement",skillMd:md+"v2",target:"same",edits:[{old_string:"x",new_string:"y"}]}];
  const call = { type:"tool_use", name:"propose_skills",id:"call",input:{proposals},skill_proposals:[
    {index:1,state:"pending",target_current:{id:"t",name:"same",version:"0001"},receipt:{state:"saved",skill_id:"t"}},
    {index:0,state:"saved",state_source:"native-receipt",receipt:{state:"saved",updated:false,skill_id:"t"},library:{id:"other",version:"0003"}}
  ]};
  const texts:string[]=[];
  const cards=skillProposals(call,false,(s,i)=>{texts.push(s);return "r"+i});
  assert.deepEqual(texts,[md,md+"v2"]);
  const data=cards.map(c=>c["data"] as JsonObject);
  assert.equal(data[0]!["state"],"saved");
  assert.equal((data[0]!["receipt"] as JsonObject)["updated"],false);
  assert.equal(data[0]!["library"],undefined);
  assert.equal(data[1]!["receipt"],undefined);
  assert.equal((data[1]!["target_current"] as JsonObject)["version"],"0001");
  assert.equal((data[1]!["proposal"] as JsonObject)["kind"],"improvement");
  assert.deepEqual(skillProposals(call,true,()=>"x").map(c=>(c["data"] as JsonObject)["state"]),["error","error"]);
  const old=skillProposals({...call,skill_proposals:[]},false,()=>"x");
  assert(old.every(c=>(c["data"] as JsonObject)["state"]==="unknown"));
  const duplicate=skillProposals({...call,skill_proposals:[...call.skill_proposals,...call.skill_proposals]},false,()=>"x");
  assert(duplicate.every(c=>(c["data"] as JsonObject)["state"]==="unknown"));
});

test("ChatGPT keeps light skill text, full saved bytes, unique paths and explicit mention offsets",async()=>{
  const mention={symbol:"skillMention",id:"native",startIndex:3,endIndex:9}, question="🌙 @notes write";
  const md="---\r\nname: notes\r\n---\r\n<demo>\r\n";
  for (const adapter of [chatGptLightAdapter,chatGptFullAdapter]){
    const parts=["a","b"].map((folder,i)=>({type:"attachment",name:"SKILL.md",sandbox_path:"/"+folder+"/SKILL.md",message_id:"r",skill_source:md+i,
      ...(adapter===chatGptFullAdapter?{src:"data:text/plain;base64,"+Buffer.from("source"+i).toString("base64"),mime_type:"text/plain"}:{availability:"metadata_only"})}));
    const record=await parse(adapter,{items:[{kind:"user",message_id:"u",parts:[{type:"md",text:question}],skill_mentions:[mention],selected_hazelnuts:["native"]},
      {kind:"assistant",message_id:"r",parts:[{type:"md",text:"[A](sandbox:/a/SKILL.md) [B](sandbox:/b/SKILL.md)"},...parts]},
      {kind:"user",message_id:"n",parts:[{type:"md",text:question}]}]});
    const ms=rows(record["messages"]), first=rows(ms[0]!["content"])[0]!;
    assert.match(String(first["html"]),/data-skill-id="native".*data-skill-selected="true"/u);
    assert(!JSON.stringify(ms[2]).includes("cg-skill"));
    const resources=rows(record["resources"]);
    assert.equal(resources.length,2);
    resources.forEach((file,i)=>{
      const body=Buffer.from((file["data_base64"] as string[]).join(""),"base64").toString("utf8");
      assert.equal(body,adapter===chatGptFullAdapter?"source"+i:md+i);
      assert.equal((file["original"] as JsonObject)["url"],"sandbox:"+parts[i]!.sandbox_path);
    });
  }
});
