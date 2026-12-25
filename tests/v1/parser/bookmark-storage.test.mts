import assert from "node:assert/strict";
import { mkdir, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { restoreBookmarkSection } from "../../../src/adapters/parser/bookmark-storage.mts";
import { readBookmarkStyles } from "../../../src/adapters/parser/bookmark-styles.mts";
import { readExporterEnvelope } from "../../../src/adapters/parser/html-envelope.mts";
import { createHash } from "node:crypto";
import { archiveRanges } from "../../../src/adapters/parser/archive-refs.mts";
import { MuseReplyTargets } from "../../../src/core/records/muse-replies.mts";
import { WorkResources } from "../../../src/adapters/parser/work-resources.mts";
import { GeminiAgent, taskAnswerBlocks } from "../../../src/adapters/parser/gemini-agent.mts";
import { pathToFileURL } from "node:url";
import type { JsonObject } from "../../../src/core/contracts/types.mts";

test("refs/1 restores the original markup and JSON before all legacy storage readers", async () => {
  const { shareArchiveBytes } = await import(pathToFileURL(path.resolve("scripts/restore-archive-refs.mjs")).href);
  const data = Buffer.alloc(16000,37).toString("base64"), other = Buffer.alloc(6000,12).toString("base64");
  const script = (id:string, value:unknown)=>'<script id="'+id+'" type="application/json">'+JSON.stringify(value)+'</script>';
  const manifest={schema:"ai-chat-archive/manifest-v1",platform:"deepseek",payload:{element_id:"data"}};
  const original='<head><script>throw 1</script><style id="cloudig-paint-v1">[data-cg-p="0"]{fill:red;}</style></head>'+
    '<body><article data-message-id="x"><a href="data:text/plain;base64,'+data+'">一</a>'+
    '<a href="data:application/octet-stream;base64,'+data+'">二</a><pre>'+other+'</pre></article>'+
    '<script data-cloudig-paint-reader>throw 2</script>'+script("ai-chat-archive-manifest",manifest)+
    script("data",{format:"osis.deepseek.chat-export/light-messages-v2",a:data,b:other,note:"🪶"})+'</body>';
  const packed:string=shareArchiveBytes(original);
  assert(packed.length<original.length);
  const view=archiveRanges(Buffer.from(packed))!;
  assert.equal(Buffer.concat([...view.range()]).toString("utf8"),original);
  assert.deepEqual(Buffer.concat([...view.range(1013,32124)]),Buffer.from(original).subarray(1013,32124));
  assert.throws(()=>archiveRanges(Buffer.from(packed),512),/limit/);
  for (const broken of [packed.replace(data,other),packed.replace(/~cgX[^~]+~/,""),packed.replace("data-cgx-pool","other"),
    packed.replace("data-cgx-step","step"),packed.replace("cloudig.refs+json","cloudig.refs-v9+json")])
    assert.throws(()=>archiveRanges(Buffer.from(broken)),/shared resources/);
  assert.equal(archiveRanges(Buffer.from('<p>data-cgx-note and ~cgX</p><script>"<b data-cgx-pool>"</script>')),undefined);
  const root=await mkdtemp(path.resolve("tests/private/refs-"));
  try {
    const filePath=path.join(root,"test.html");await writeFile(filePath,packed);
    const result=await readExporterEnvelope({filePath,temporaryRoot:root,jsonScriptMemoryThresholdBytes:4});
    assert.equal(result.payload["a"],data);assert.equal(result.payload["b"],other);assert.equal(result.payload["note"],"🪶");
    assert.equal(result.fingerprint.sha256,createHash("sha256").update(packed).digest("hex"));
    assert.equal(result.fingerprint.bytes,Buffer.byteLength(packed));
  } finally {await rm(root,{recursive:true});}
});

test("missing MIME never invents embedded bytes or overrides a real media type",()=>{
  for(const mime of [null,"","   ","audio/ogg"]){
    const items:JsonObject[]=[];
    new WorkResources(items).add({metadata_only:true,mime});
    assert.equal(items[0]!["mime"],mime?.trim()||"application/octet-stream");
    assert.equal(items[0]!["availability"],"metadata_only");
    assert(!Object.hasOwn(items[0]!,"data_base64"));
  }
});

test("Muse reply lookup requires an exact ID or an unambiguous, evidenced alias",()=>{
  const id="15dc3615-d548-4a72-9d20-57ab05cf9465", a="assistant-msg-"+id;
  const refs=new MuseReplyTargets();
  refs.add(a,false);assert.equal(refs.resolve(id),id);
  refs.add(a,true,"view");assert.equal(refs.resolve(id),a);assert.equal(refs.resolve("view"),a);
  refs.add("photo",true,"view","presentation-carrier:img");
  assert.equal(refs.resolve("view"),"view");assert.equal(refs.resolve("presentation-carrier:img"),"photo");
  refs.add(id,false);assert.equal(refs.resolve(id),id);
});

test("Gemini task output is bound to its host, child conversation, native turn and exact slot",()=>{
  const slot="[file-tag: original.pdf]", output={slot:"shown",task_slot:slot,kind:"file",file_key:"file-1",turn_id:"turn",conversation_id:"child"};
  const host={role:"assistant",source_id:"host",turn_id:"main"};
  const agent=new GeminiAgent({messages:[host],timeline:{turns:[{turn_id:"main",related_outputs:[output]}]}},
    {task_children:[{conversation_id:"child",owner_message_id:"host",native_turns:[[[null,"turn"]],[[null,"another"]]]}]});
  const block={type:"attachment",resource:"r1"};
  agent.linkOutputs(host,[{file_key:"file-1",task_origin:{conversation_id:"child",turn_id:"turn"}}],[block],()=>undefined);
  const tasks=agent.tasks[0]!;
  tasks["native_turns"]=["turn","another"].map(id=>[[null,id],null,null,[[[null,[slot]]]]]);
  const ms:JsonObject[]=[];agent.children(ms,{message(){},block(){},current(){},conversationModel(){}});
  assert.deepEqual(ms[0]!["content"],[block]);assert.notDeepEqual(ms[1]!["content"],[block]);
  assert.equal(taskAnswerBlocks("~~~\n"+slot+"\n~~~",[],new Map([[slot,block]]))[0]!["type"],"markdown");
});

test("Gemini block deliveries leave no orphan markers and preserve captions and source examples",()=>{
  const slot="[file-tag: a.pdf]", file={type:"attachment",resource:"r"}, files=new Map([[slot,file]]);
  for(const prefix of ["* ","> - ","1. ","  + ","> "]){
    const answer="Intro\n\n"+prefix+slot+"\n* keep this";
    assert.deepEqual(taskAnswerBlocks(answer,[],files),[{type:"markdown",text:"Intro"},file,{type:"markdown",text:"* keep this"}]);
    assert.equal(taskAnswerBlocks(prefix+slot,[]).length,1);
  }
  assert.equal(taskAnswerBlocks("- Read this "+slot,[],files)[0]!["text"],"- Read this ");
  assert.equal(taskAnswerBlocks("Example "+slot+" and "+slot,[])[0]!["text"],"Example "+slot+" and ");
  const choices='<ElicitationsGroup message="Next?">\n  <Elicitation label="A &amp; B" query="Show both" />\n</ElicitationsGroup>';
  assert.deepEqual(taskAnswerBlocks(choices,[])[0]!["data"],{kind:"suggested_replies",title:"Next?",options:["A & B"],queries:["Show both"]});
  for(const text of ["~~~\n* "+slot+"\n"+choices+"\n~~~",choices.split("\n").slice(0,2).join("\n"),choices.replace("label=","unknown=")]){
    assert.deepEqual(taskAnswerBlocks(text,[],files),[{type:"markdown",text}]);
  }
});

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
        undefined,
        readBookmarkStyles(markup),
      );
    } finally {
      await handle.close();
    }
    return data;
  } finally {
    await rm(root, { recursive: true });
  }
}
test("reading paint survives templates and isolated SVG without touching source or raw file fingerprint",async()=>{
  const base=path.resolve("tests/private");await mkdir(base,{recursive:true});
  const dir=await mkdtemp(path.join(base,"paint-"));
  try {
    const filePath=path.join(dir,"example.html");
    const head='<head><style id="cloudig-paint-v1">[data-cg-p="0"]{fill:red;font-family:"Test";}</style></head>';
    const body='<body><article data-message-id="x"><template><b data-cg-p="0">A</b></template><section class="osis-mermaid-card"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path data-cg-p="0" d="M1 2"/></svg><code>graph TD</code></section></article>';
    const literal='<b data-cg-p="0">source</b>';
    const manifest={schema:"ai-chat-archive/manifest-v1",platform:"deepseek",payload:{element_id:"data"}};
    const json=(id:string,data:unknown)=>'<script type="application/json" id="'+id+'">'+JSON.stringify(data)+'</script>';
    const html=head+body+'<script data-cloudig-paint-reader>throw 1</script>'+json("ai-chat-archive-manifest",manifest)+json("data",{format:"osis.deepseek.chat-export/light-messages-v2",literal});
    await writeFile(filePath,html);
    const e=await readExporterEnvelope({filePath,temporaryRoot:dir,jsonScriptMemoryThresholdBytes:1});
    assert.equal(e.fingerprint.sha256,createHash("sha256").update(html).digest("hex"));
    assert.equal(e.payload["literal"],literal);
    assert.match(e.reading.fragments[0]!.html,/style="fill:red;font-family:&quot;Test&quot;;"/);
    assert.match(decodeURIComponent(e.reading.mermaid[0]!.dataUrl),/fill:red/);
    assert.doesNotMatch(e.reading.fragments[0]!.html,/data-cg-p/);
  } finally { await rm(dir,{recursive:true}); }
});
test("GPT restores shared style before projection on both active and inactive branches",async()=>{
  const head='<style id="cloudig-css-v1">[data-cg-s="0"]{color:red;color:blue;}</style>';
  const article=(owner:string,id:number)=>'<article data-message-id="'+owner+'"><!--cloudig-ui-v1:'+id+'--><section class="osis-intelligent-ui" data-osis-ui-owner="'+owner+'"><span data-cg-s="0"></span></section><!--/cloudig-ui-v1:'+id+'--></article>';
  const item=(id:string,n:number)=>({message_id:id,parts:[{intelligent_ui:{record_id:id},html_ref:n}]});
  const literal='<span data-cg-s="0"></span>';
  const data=await decode(head+article("a",1),"chatgpt-export-data",{cloudig_css_storage:1,cloudig_ui_storage:1,items:[item("a",1)],items_by_node:{b:[item("b",2)]},rendered_nodes:{b:article("b",2)},rendered_turns:{c:literal},literal});
  assert.equal(data["literal"],literal);
  assert.equal(JSON.stringify(data).match(/color:red;color:blue;/g)?.length,4);
  assert(!Object.hasOwn(data,"cloudig_css_storage"));
  const styles=readBookmarkStyles(head)!;
  const inert='<!-- '+literal+' --><b title=\' data-cg-s="0"\'></b><script>'+literal+'</script>';
  assert.equal(styles.expand(inert),inert);
  assert.throws(()=>styles.expand('<i data-cg-s="8">'),/Unresolved/);
  assert.throws(()=>readBookmarkStyles(head+head),/header/);
  assert.throws(()=>readBookmarkStyles(head.replace('s="0"','s="2"')),/dictionary/);
  await assert.rejects(decode("", "chatgpt-export-data",{cloudig_ui_storage:1,cloudig_css_storage:1}),/dictionary/);
  await assert.rejects(decode(head,"chatgpt-export-data",{cloudig_ui_storage:1,cloudig_css_storage:2}),/dictionary/);
});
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

test("Gemini delayed work: require an exact unique native revision, not a matching task slot or filename",()=>{
  const slot="http://googleusercontent.com/immersive_entry_chip/0";
  const native=["art",null,"Test",1], block={type:"window",format:"html",title:"Test"};
  const host={role:"assistant",source_id:"host",turn_id:"origin"};
  const later={role:"assistant",source_id:"later",turn_id:"main"};
  for(const mode of ["exact","revision","ambiguous"]){
    const artifact={message_id:"later",key:"key",native_record:native};
    const row=Array(31).fill(null);row[1]=[slot];row[30]=[mode==="revision"?["art",null,"Test",2]:native];
    const agent=new GeminiAgent({messages:[host,later]},{artifacts:mode==="ambiguous"?[artifact,artifact]:[artifact],task_children:[
      {conversation_id:"child",owner_message_id:"host",native_turns:[[[null,"turn"],null,null,[[row]]]]}
    ]});
    agent.linkOutputs(later,[],[],(field,key)=>field==="artifact_key"&&key==="key"?block:undefined);
    const ms:JsonObject[]=[];agent.children(ms,{message(){},block(){},current(){},conversationModel(){}});
    if(mode==="exact")assert.deepEqual(ms[0]!["content"],[block]);
    else assert.equal(((ms[0]!["content"] as JsonObject[])[0]!["data"] as JsonObject)["kind"],"delivery");
  }
});
