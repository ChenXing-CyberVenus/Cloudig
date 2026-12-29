import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { JSDOM } from "jsdom";

import type { JsonObject } from "../../../src/core/contracts/types.mts";
import {
  createConversationRenderer,
  createOfflineContentRuntime,
  type OfflineContentRuntime,
  type RendererLabels,
  type RendererTheme
} from "../../../src/ui/shared/conversation-renderer/index.mts";

const labels: RendererLabels = {
  reasoning: "思考",
  reasoningContent: "思考内容",
  reasoningSummary: "思考摘要",
  processGroup: "思考与工具",
  toolCall: "工具调用",
  toolResult: "工具结果",
  toolActivity: "工具活动",
  references: "参考",
  search: "搜索",
  diagram: "图表",
  source: "源码",
  loadingResource: "正在读取",
  unavailableResource: "资源不可用",
  failedResource: "读取失败",
  openAttachment: "打开附件",
  externalResource: "打开外部链接",
  systemParty: "系统",
  toolParty: "工具",
  otherParty: "其他"
};

test("Reader keeps source colour evidence without overriding the artboard palette or the selected bubble roles", () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({root,labels,theme:"dawn"});
  const colors = { user: { light:"#FFEEAA",dark:"#203040" }, assistant:{ observed:"#CCCCCC" } };
  const messages = ["assistant","user","user"].map((role,i) => ({
    anchor:"turn"+i, party:{role,name:role},timestamp:"2026-12-17T11:0"+i+":00Z",
    blocks:[{category:"content",value:{type:"text",text:"Hello"}}]
  }));
  const render = (roles:string[]) => renderer.render({header:{platform:"claude",
    style:{message_alignment:"duet",bubble_roles:roles,bubble_colors:colors}}, messages});
  try {
    render(["user","assistant"]);
    const list = root.querySelector<HTMLElement>(".cloudig-duet")!;
    assert.equal(list.querySelectorAll(".cloudig-muse-speech").length,3);
    assert(list.querySelector("#turn2.cloudig-muse-followup .cloudig-muse-speech"));
    assert.equal(list.style.length,0);
    assert(!list.hasAttribute("data-palette"));
    assert.deepEqual(colors.user,{light:"#FFEEAA",dark:"#203040"});
    render(["assistant"]);
    assert.equal(root.querySelectorAll(".cloudig-message-user .cloudig-muse-speech").length,0);
    assert(root.querySelector(".cloudig-message-assistant .cloudig-muse-speech"));
  } finally { renderer.destroy(); dom.window.close(); }
});

test("Box and Window entries share the file policy without duplicating its badge in the transcript",()=>{
  const dom=new JSDOM("<main></main>"),doc=dom.window.document,root=doc.querySelector<HTMLElement>("main")!;
  const dialog=dom.window.HTMLDialogElement.prototype;
  Object.defineProperty(dialog,"showModal",{value(this:HTMLDialogElement){this.open=true;}});
  Object.defineProperty(dialog,"close",{value(this:HTMLDialogElement){this.open=false;}});
  let issued=0;
  const renderer=createConversationRenderer({root,labels,theme:"dawn",workTrust:{
    level:"standard",request:async()=>false,
    badge:()=>{issued++;const b=doc.createElement("button");b.className="work-trust-badge";return b;}
  }});
  const entry={format:"structured",source:"muse.ai_option",data:{options:["A","B"]}};
  try{
    for(const layout of ["timeline","duet"]){
      const before=issued;
      const blocks=[{type:"box"},{type:"window"},{type:"interactive",display:"box"},{type:"interactive",display:"window"}]
        .map(part=>({category:"content",value:{...entry,...part}}));
      renderer.render({header:{platform:"muse",style:{message_alignment:layout,bubble_roles:["assistant","user"]}},
        messages:[{anchor:"turn",party:{role:"assistant",name:"Test"},blocks}]});
      assert.equal(issued,before);
      assert.equal(root.querySelector(".work-trust-badge,.cloudig-trust-caption,.cloudig-trust-card"),null);
      const buttons=root.querySelectorAll<HTMLButtonElement>(".cloudig-window-entry button");
      assert.equal(buttons.length,2);
      for(const launch of buttons){
        launch.click();
        assert.equal(doc.querySelectorAll("dialog[open] > header .work-trust-badge").length,1);
        doc.querySelector<HTMLButtonElement>(".cloudig-interactive-close")!.click();
        assert.equal(doc.querySelector(".work-trust-badge"),null);
      }
    }
  }finally{renderer.destroy();dom.window.close();}
});

test("rich speech and interactive cards use the named roles independently of message alignment", () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({root,labels,theme:"dawn"});
  const blocks = [
    {category:"content",value:{type:"markdown",text:"## Our results\n\n|a|b|\n|---|---|\n|1|2|"}},
    {category:"content",value:{type:"box",format:"structured",source:"muse.ai_option",data:{options:["A","B"]}}},
    {category:"content",value:{type:"text",text:"After"}}
  ];
  try {
    for (const message_alignment of ["timeline","duet"]) for(const withBubble of [true,false]) {
      renderer.render({header:{platform:"chatgpt",style:{message_alignment,bubble_roles:withBubble?["assistant"]:["user"]}},
        messages:[{anchor:"turn",party:{role:"assistant",name:"Reader"},blocks}]});
      assert(root.querySelector("#turn table"));
      assert(root.querySelector("#turn [data-content-display]"));
      assert.equal(!!root.querySelector("#turn .cloudig-muse-speech table"),withBubble);
      assert.equal(!!root.querySelector("#turn .cloudig-muse-speech[data-panel] > [data-content-display]"),withBubble);
      assert.equal(root.querySelectorAll("#turn .cloudig-muse-speech").length,withBubble?3:0);
    }
  } finally {renderer.destroy();dom.window.close();}
});

test("saved camera markers and clickable place names stay paired without painting a second native marker", () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({root,labels,theme:"star-night"});
  const elements=["Alpha","Beta"].map((title,i)=>({title,coordinate:{latitude:40+i,longitude:30+i}}));
  const pins=[{index:1,left:.2,top:.3,native:true},{index:0,left:.4,top:.2},{index:7,left:.7,top:.7}];
  const value={type:"box",source:"muse.ai_local_map",format:"structured",data:{media:["map.png"],typed_data:{elements},camera:{pins,width:800,height:500}}};
  try {
    renderer.render({header:{platform:"muse"},messages:[{anchor:"m1",party:{role:"assistant",name:"M"},blocks:[{category:"content",value}]}]});
    const pin=root.querySelector<HTMLButtonElement>(".cloudig-place-pin[data-native]")!;
    assert.equal(root.querySelectorAll(".cloudig-place-pin").length,2);
    assert.equal(pin.title,"Beta");
    pin.click();
    assert.equal(root.querySelector('[data-selected=true] .cloudig-place-name')?.textContent,"Beta");
    root.querySelector<HTMLButtonElement>(".cloudig-place-name")!.click();
    assert.equal(pin.getAttribute("aria-pressed"),"false");
    assert.equal(root.querySelector('.cloudig-place-pin[aria-pressed=true]')?.getAttribute("title"),"Alpha");
  } finally {renderer.destroy();dom.window.close();}
});

test("Muse speech hugs dialogue, keeps cards independent, and preserves anchors across pages and dates", () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({root,labels,theme:"dawn"});
  const speech = (text:string) => ({category:"content",value:{type:"markdown",text}});
  const option = {category:"content",value:{type:"box",format:"structured",source:"muse.ai_option",data:{options:["A","B"]}}};
  const reply = {category:"content",value:{type:"box",format:"structured",source:"muse.ai_reply",data:{text:"Excerpt",target:"prior"}}};
  const message = (id:number,time:string,role:string,blocks:JsonObject[]) =>
    ({anchor:"m"+id,party:{role,name:role},timestamp:time,blocks});
  const start = message(1,"2026-12-12T23:59:00.000Z","user",[speech("One"),{category:"content",value:{type:"text",text:"✨"}}]);
  const answer = {...message(2,"2026-12-12T23:59:10.000Z","assistant",[reply,speech("Two"),option,speech("Three")]),model:"assistant"};
  try {
    renderer.render({header:{platform:"muse"},messages:[start,answer]});
    assert.equal(root.querySelectorAll("#m1 .cloudig-muse-speech").length,1);
    assert.equal(root.querySelector("#m1 .cloudig-muse-reaction")?.textContent,"✨");
    assert.ok(root.querySelector<HTMLElement>("#m2 .cloudig-model-tag")!.hidden);
    assert.deepEqual([...root.querySelectorAll("#m2 .cloudig-message-content > *")].map(n=>n.getAttribute("data-kind")??n.className),
      ["cloudig-muse-speech","option","cloudig-muse-speech"]);
    assert.equal(root.querySelector("#m2 .cloudig-muse-speech .cloudig-muse-quote")?.textContent,"Excerpt");
    renderer.append({messages:[
      {...message(3,"2026-12-12T23:59:32.000Z","assistant",[speech("Four")]),model:"assistant"},
      message(4,"2026-12-13T00:00:01.000Z","assistant",[speech("Five")]),
      message(5,"2026-12-13T01:00:01.000Z","assistant",[speech("| a | b |\n| --- | --- |\n| 1 | 2 |")])
    ]});
    assert.deepEqual([...root.querySelectorAll("article.cloudig-message")].map(n=>n.id),["m1","m2","m3","m4","m5"]);
    assert.equal(root.querySelectorAll(".cloudig-muse-day").length,2);
    assert.equal(root.querySelector(".cloudig-muse-same-minute")?.id,"m3");
    assert.equal(root.querySelectorAll(".cloudig-muse-followup").length,0);
    assert.equal(root.querySelectorAll(".cloudig-message-time").length,5);
    assert.ok(root.querySelector("#m5 table"));
    assert.equal(root.querySelector(".cloudig-muse-speech table"),null);
    renderer.setTheme("star-night");
    assert.equal(root.querySelectorAll(".cloudig-muse-speech").length,5);
    renderer.render({header:{platform:"chatgpt"},messages:[start,answer]});
    assert.equal(root.querySelector(".cloudig-muse-speech,.cloudig-muse-day,.cloudig-muse-chat"),null);
    assert.equal(root.querySelector<HTMLElement>("#m2 .cloudig-model-tag")!.hidden,false);
  } finally { renderer.destroy(); dom.window.close(); }
});

test("native diagram themes keep exact assets, source tab and zoom through asynchronous switches", async () => {
  const dom=new JSDOM('<main></main>'),root=dom.window.document.querySelector<HTMLElement>('main')!;
  const pending=new Map<string,(v:{url:string})=>void>(),reads:string[]=[];
  const renderer=createConversationRenderer({root,labels,theme:'dawn',resolveResource:async r=>{const id=String(r['id']);reads.push(id);return new Promise(resolve=>pending.set(id,resolve));}});
  try {
    renderer.render({messages:[{party:{role:'assistant'},blocks:[{category:'content',value:{type:'diagram',format:'mermaid',source:'graph LR; A-->B',rendered:'l',rendered_themes:{light:'l',dark:'d'}},resources:['l','d'].map(id=>({id,availability:'embedded'}))}]}]});
    renderer.setTheme('star-night');
    pending.get('d')!({url:'data:image/svg+xml,<svg id="dark"/>'});await new Promise(r=>setTimeout(r,0));
    const display=root.querySelector<HTMLElement>('.cloudig-diagram-display')!, img=display.querySelector('img')!;
    assert.match(img.src,/dark/u);img.style.width='700px';
    root.querySelector<HTMLButtonElement>('[data-diagram-view="source"]')!.click();
    pending.get('l')!({url:'data:image/svg+xml,<svg id="light"/>'});await new Promise(r=>setTimeout(r,0));
    assert.match(display.querySelector<HTMLImageElement>('img')!.src,/dark/u,'stale first request cannot replace dark');
    renderer.setTheme('dawn');await new Promise(r=>setTimeout(r,0));
    assert.equal(display.hidden,true);assert.match(display.querySelector<HTMLImageElement>('img')!.src,/light/u);assert.equal(display.querySelector<HTMLImageElement>('img')!.style.width,'700px');
    renderer.setTheme('star-night');await new Promise(r=>setTimeout(r,0));assert.equal(display.querySelector('img'),img);assert.deepEqual(reads,['l','d']);
  } finally { renderer.destroy();dom.window.close(); }
});

test("source-owned inline icon geometry and missing map photos do not become oversized or broken images", async () => {
  const dom=new JSDOM("<main></main>"),root=dom.window.document.querySelector<HTMLElement>("main")!;let reads=0;
  const renderer=createConversationRenderer({root,labels,theme:"dawn",resolveResource:async()=>{reads++;return{url:"data:image/png;base64,AA=="}}});
  try{
    renderer.render({messages:[{party:{role:"user"},blocks:[{category:"content",value:{type:"html",html:'<p><span class="plugin-node"><img data-cloudig-resource="icon" width="20" height="20" style="display:inline-block;width:20px;height:20px;vertical-align:middle">Plugin</span> question</p>'},resources:[{id:"icon",name:"icon.png",availability:"embedded"}]}]},
      {party:{role:"assistant"},blocks:[{category:"content",value:{type:"box",source:"claude.ai_places_map_display_v0",format:"structured",data:{input:{locations:[{name:"Place",place_id:"place",latitude:1,longitude:2}]},result:[{type:"text",text:JSON.stringify({enriched_places:{place:{photos:[{url:"https://example.test/unavailable.jpg"}]}}})}]}}}]}]});
    await new Promise(r=>setTimeout(r,0));const icon=root.querySelector<HTMLImageElement>(".plugin-node img")!;assert.equal(icon.style.width,"20px");assert.equal(icon.style.height,"20px");assert.equal(icon.style.display,"inline-block");
    assert.equal(root.querySelector(".cloudig-image-fallback a")?.getAttribute("href"),"https://example.test/unavailable.jpg");assert.equal(root.querySelector(".cloudig-image-fallback img"),null);assert.equal(reads,1);
  }finally{renderer.destroy();dom.window.close()}
});

test("message caption keeps the source time beside the avatar, including expanded process records", async () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn", resolveAvatar: async () => ({ url: "data:image/svg+xml,<svg/>" }) });
  try {
    renderer.render({ messages: [
      { party: { role: "assistant", name: "Long-model-name".repeat(30), avatar: "a" }, timestamp: "2026-10-21T01:02:03Z", blocks: [{ category: "content", value: { type: "text", text: "Answer" } }] },
      { party: { role: "tool" }, timestamp: "2026-10-21T01:03:04Z", blocks: [{ category: "tool", value: { type: "tool_result", text: "Result" } }] }
    ] });
    assert.equal(root.querySelector(".cloudig-message-heading time")?.getAttribute("datetime"), "2026-10-21T01:02:03Z");
    assert.equal(root.querySelector(".cloudig-message-heading .cloudig-message-name")?.textContent, "Long-model-name".repeat(30));
    const fold=root.querySelector<HTMLDetailsElement>(".cloudig-tool-message-group")!;
    fold.open=true;fold.dispatchEvent(new dom.window.Event("toggle"));await new Promise(r=>setTimeout(r,0));
    assert.equal(fold.querySelector("time")?.getAttribute("datetime"), "2026-10-21T01:03:04Z");
  } finally { renderer.destroy(); dom.window.close(); }
});

test("saved user uploads expose named save actions, without downloading a thumbnail as its file", () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!, saved: string[] = [];
  const renderer = createConversationRenderer({ root, labels, theme: "star-night", onOpenResource: id => { saved.push(id); } });
  try {
    renderer.render({ messages: [{ party: { role: "user" }, blocks: [
      { category: "content", value: { type: "image", resource: "thumb", alt: "file.pdf", purpose: "attachment-thumbnail" }, resources: [{ id: "thumb", name: "file.pdf", availability: "embedded" }] },
      { category: "content", value: { type: "attachment", resource: "file" }, resources: [{ id: "file", name: "file.pdf", availability: "embedded" }] },
      { category: "content", value: { type: "image", resource: "photo", purpose: "inline" }, resources: [{ id: "photo", name: "photo.png", availability: "embedded" }] },
      { category: "content", value: { type: "attachment", resource: "metadata" }, resources: [{ id: "metadata", name: "not-saved.txt", availability: "metadata_only" }] }
    ] }] });
    const actions = root.querySelectorAll<HTMLButtonElement>(".cloudig-resource-save");
    assert.equal(actions.length, 2);
    for (const button of actions) { assert.equal(button.textContent, labels.openAttachment); assert(!button.disabled); button.click(); }
    assert.deepEqual(saved, ["file", "photo"]);
    assert.equal(root.querySelector(".cloudig-attachment-thumbnail .cloudig-resource-save"), null);
  } finally { renderer.destroy(); dom.window.close(); }
});

test('conversation images are a lazy independent gallery, survive append, and never create an avatar or message', async () => {
  const dom=new JSDOM('<main></main>'),root=dom.window.document.querySelector<HTMLElement>('main')!;let loads=0;
  const renderer=createConversationRenderer({root,labels,theme:'star-night',language:'en',resolveResource:async()=>{loads++;return {url:'data:image/png;base64,AA=='};}});
  renderer.render({messages:[],conversation_images:[{id:'r1',kind:'image',availability:'embedded',name:'Generated.png'}]});
  assert.equal(loads,0); const gallery=root.querySelector<HTMLDetailsElement>('.cloudig-conversation-images')!;
  assert(!gallery.open); assert.match(gallery.textContent!,/Conversation images/);
  gallery.open=true;gallery.dispatchEvent(new dom.window.Event('toggle'));await tick();
  assert.equal(loads,1);assert.equal(root.querySelectorAll('.cloudig-message,.cloudig-avatar').length,0);
  renderer.append({messages:[]});assert.equal(root.querySelectorAll('.cloudig-conversation-images').length,1);
  gallery.open=false;gallery.open=true;gallery.dispatchEvent(new dom.window.Event('toggle'));await tick();assert.equal(loads,1);
  renderer.destroy();assert.equal(root.childElementCount,0);
});

test('assistant continuation omits only the repeated portrait and keeps time, model, body and anchor', async () => {
  const dom = new JSDOM('<main></main>'), root = dom.window.document.querySelector<HTMLElement>('main')!;
  let avatars = 0;
  const renderer = createConversationRenderer({ root, labels, theme: 'dawn', resolveAvatar: async () => { avatars++; return { url: 'avatar.png' }; } });
  const m = (id: string, continuation = false): JsonObject => ({ anchor: id, party: { role: 'assistant', name: 'AI', avatar: 'ai' }, model: 'o1', timestamp: '2026-09-29T00:00:00Z', ...(continuation ? { assistant_continuation: true } : {}), blocks: [{category:'content',value:{type:'text',text:id}}] });
  renderer.render({messages:[m('first')]}); renderer.append({messages:[m('next',true)]}); await tick();
  assert.equal(root.querySelectorAll('.cloudig-message-identity').length,1); assert.equal(root.querySelectorAll('.cloudig-avatar').length,1); assert.equal(avatars,1);
  assert.equal(root.querySelectorAll('time').length,2); assert.equal(root.querySelectorAll('.cloudig-model-tag').length,2); assert(root.querySelector('#next')!.textContent!.includes('next'));
  renderer.render({messages:[m('focused',true)]}); await tick();
  assert.equal(root.querySelectorAll('.cloudig-message-identity').length,1,'An isolated search result still needs its own identity heading');
  renderer.destroy(); dom.window.close();
});

test("standalone tool runs and tools next to source marks have visible terminal avatars", () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({root,labels,theme:"dawn"});
  const tool = (name:string) => ({anchor:name,party:{role:"tool",name},blocks:[{category:"tool",collapsed:true,value:{type:"tool",kind:"activity",title:name}}]});
  renderer.render({messages:[tool("Bash"),tool("MCP"),{...tool("another"),marks:[{kind:"emoji",value:"👍",count:1}]}]});
  assert(root.querySelector(".cloudig-process-group-axis-avatar .cloudig-tool-avatar svg path"));
  assert(root.querySelector("#another .cloudig-avatar.cloudig-tool-avatar svg path"));
  assert(!root.querySelector(".cloudig-tool-message-group .cloudig-message-identity"));
  renderer.destroy();dom.window.close();
});

test("message typography is inert, notes stay local across append, and disclosures keep Markdown and code", () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({root,labels,theme:"dawn"});
  const message = (anchor:string, text:string) => ({anchor,party:{role:"assistant",name:"A"},
    blocks:[{category:"content",value:{type:"markdown",text}}]});
  const prose = "x<sup>3</sup> · H<sub>2</sub>O [^a] [^a]\n\n<details><summary>**Read**</summary>*body*</details>\n\n[^a]: Note";
  renderer.render({messages:[message("a",prose)]});
  renderer.append({messages:[message("b",prose),message("c","<details open>\n<summary>More</summary>\n\n- `<sup>x</sup>`\n- <script>test</script><sub style=\"color:red\">Hi</sub>\n\n</details>\n\n[^orphan]: preserved")]});
  assert.equal(root.querySelector("#a sup")?.textContent,"3");
  assert.equal(root.querySelector("#a sub")?.textContent,"2");
  assert.equal(root.querySelector("#a details summary strong")?.textContent,"Read");
  assert.equal(root.querySelector("#a details p em")?.textContent,"body");
  assert.equal(root.querySelector("#c details[open] li code")?.textContent,"<sup>x</sup>");
  assert(!root.querySelector("#c script,#c sub,#c code sup"));
  assert(root.querySelector("#c")!.textContent!.includes("[^orphan]: preserved"));
  assert.equal(root.querySelectorAll(".footnotes").length,2);
  const links=root.querySelectorAll<HTMLAnchorElement>("#b .footnote-ref a");
  links[1]!.click();
  assert.equal(dom.window.document.activeElement,root.querySelector("#b .footnote-item"));
  root.querySelectorAll<HTMLAnchorElement>("#b a.footnote-backref")[1]!.click();
  assert.equal(dom.window.document.activeElement,links[1]);
  renderer.destroy();dom.window.close();
});

test("a captured quote is folded into its structured link only with matching identity AND excerpt", () => {
  const dom=new JSDOM("<main></main>"), root=dom.window.document.querySelector<HTMLElement>("main")!;
  const followed:string[]=[];
  const renderer=createConversationRenderer({root,labels,theme:"dawn",onFollowMessage:id=>{followed.push(id);}});
  const row=(anchor:string,id:string,words:string)=>({
    anchor,party:{role:"assistant",name:"AI"},refs:[{kind:"reply_to",id:"topic",name:"U",excerpt:"First\nline and second"}],
    blocks:[{category:"content",value:{type:"html",html:`<a href="#cg-${id}" class="cg-quote">${words}</a><p>First line</p>`}}]
  });
  renderer.render({messages:[row("one","topic","First line"),row("two","another","First line"),row("three","topic","Other text")]});
  assert(!root.querySelector("#one a.cg-quote"));
  assert.equal(root.querySelector("#one p")?.textContent,"First line");
  assert.equal(root.querySelectorAll("a.cg-quote").length,2);
  root.querySelector<HTMLButtonElement>("#one [data-relation=reply_to]")!.click();
  assert.deepEqual(followed,["topic"]);
  renderer.destroy();dom.window.close();
});

test("captured HTML notes return to the same message and only an unambiguous missing image uses its original slot", () => {
  const dom=new JSDOM("<main></main>"), root=dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer=createConversationRenderer({root,labels,theme:"star-night"});
  const note='<a href="#local">[1]</a><aside class="bot-notes"><div id="local"><p>Notes</p></div></aside>';
  const row=(anchor:string,name:string)=>({anchor,party:{role:"assistant"},blocks:[
    {category:"content",value:{type:"html",html:note+'<div class="image-fallback">icon.png</div><p>after image</p>'}},
    {category:"content",value:{type:"image",resource:"i"},resources:[{id:"i",availability:"missing",name,kind:"image"}]}
  ]});
  renderer.render({messages:[row("one","icon.png"),row("two","other.png")]});
  assert.equal(root.querySelectorAll("#one .image-fallback").length,0);
  assert.equal(root.querySelector("#one .cloudig-image + p")?.textContent,"after image");
  assert(root.querySelector("#two .image-fallback"));
  const ref=root.querySelector<HTMLAnchorElement>("#two .cloudig-note-ref")!;
  ref.click();
  assert.equal(dom.window.document.activeElement,root.querySelector("#two .footnote-item"));
  root.querySelector<HTMLAnchorElement>("#two .footnote-backref")!.click();
  assert.equal(dom.window.document.activeElement,ref);
  renderer.destroy();dom.window.close();
});

test("a file cover can supply an icon and thumbnail without changing which bytes Save uses", async () => {
  const dom=new JSDOM("<main></main>"),root=dom.window.document.querySelector<HTMLElement>("main")!;
  const saved:string[]=[];
  const renderer=createConversationRenderer({root,labels,theme:"dawn",onOpenResource:id=>{saved.push(id);},
    resolveResource:async r=>({url:"blob:local/"+r["id"]})});
  const cover={category:"content",value:{type:"box",source:"muse.ai_file_cover",format:"structured",data:{name:"paper.pdf"},
    files:[{path:"c1.icon/i",resource:"i"},{path:"c1.preview/p",resource:"p"}]},
    resources:["i","p"].map(id=>({id,kind:"image",availability:"embedded"}))};
  const file={category:"content",value:{type:"attachment",resource:"f",text:"paper.pdf"},
    resources:[{id:"f",kind:"file",availability:"embedded",mime:"application/pdf",name:"paper.pdf"}]};
  renderer.render({header:{platform:"muse"},messages:[{party:{role:"assistant"},blocks:[cover,file]}]});
  await tick();
  assert(root.querySelector(".cloudig-attachment .cloudig-muse-icon img"));
  assert(root.querySelector(".cloudig-attachment .cloudig-muse-cover img"));
  root.querySelector<HTMLButtonElement>(".cloudig-attachment .cloudig-resource-save")!.click();
  assert.deepEqual(saved,["f"]);
  renderer.destroy();dom.window.close();
});

test('system, reasoning-only and tool messages share one collapsed process fold without repeated identities', () => {
  const dom = new JSDOM('<main></main>'), root = dom.window.document.querySelector<HTMLElement>('main')!;
  const renderer = createConversationRenderer({ root, labels, theme: 'dawn' });
  const tool = (anchor: string, title: string): JsonObject => ({ anchor, party: { role: 'tool', name: title }, blocks: [{ category: 'tool', collapsed: true, value: { type: 'tool', kind: 'activity', title } }] });
  renderer.render({ messages: [
    { anchor: 'system-1', party: { role: 'system', name: 'System' }, blocks: [{ category: 'content', value: { type: 'status', title: 'system event', text: 'internal event' } }] },
    { anchor: 'reasoning-1', party: { role: 'assistant', name: 'AI' }, blocks: [{ category: 'reasoning', collapsed: true, value: { type: 'reasoning', title: 'Codex encrypted reasoning', text: 'encrypted' } }] },
    tool('tool-1', 'exec'), tool('tool-2', 'read_file'),
    { anchor: 'answer', party: { role: 'assistant', name: 'AI' }, blocks: [{ category: 'content', value: { type: 'text', text: 'done' } }] }
  ] });
  const group = root.querySelector<HTMLDetailsElement>('.cloudig-tool-message-group');
  assert(group); assert.equal(group.open, false); assert.equal(root.querySelectorAll('.cloudig-tool-message-group').length, 1);
  assert.equal(group.querySelectorAll('.cloudig-message').length, 4);
  assert.equal(group.querySelectorAll('.cloudig-message-identity').length, 0);
  assert.equal(group.querySelectorAll('.cloudig-process-group-identity').length, 1);
  assert.equal(root.querySelectorAll('.cloudig-process-axis-row > .cloudig-process-group-axis-avatar').length, 1, 'the first process avatar must remain outside the fold details');
  const css = readFileSync(new URL('../../../src/ui/shared/conversation-renderer/renderer.css', import.meta.url), 'utf8');
  assert.match(css, /\.cloudig-process-axis-row > \.cloudig-process::before,[\s\S]*?\{ display: none; \}/u, 'the outer fold must not add an offset duplicate dot beside its identity avatar');
  assert(root.textContent!.includes('exec')); assert(root.textContent!.includes('read_file')); assert(root.textContent!.includes('done'));
  renderer.destroy(); dom.window.close();
});

test('Agent-to-Agent delegation messages stay discoverable as independent assistant articles', () => {
  const dom = new JSDOM('<main></main>'), root = dom.window.document.querySelector<HTMLElement>('main')!;
  const renderer = createConversationRenderer({ root, labels, theme: 'dawn' });
  renderer.render({ messages: [{ anchor: 'delegation', party: { role: 'assistant', name: 'Codex Agent', avatar: 'codex' }, blocks: [{ category: 'content', value: { type: 'markdown', text: '老婆决定建立新的文档奥思' } }] }] });
  assert.equal(root.querySelectorAll('.cloudig-process-group').length, 0);
  assert.equal(root.querySelectorAll('.cloudig-message').length, 1);
  assert.match(root.textContent ?? '', /老婆决定建立新的文档奥思/u);
  renderer.destroy(); dom.window.close();
});
test('desktop pagination counts canonical envelopes, not the system and author visual segments within them', () => {
  const dom = new JSDOM('<main></main>'), root = dom.window.document.querySelector<HTMLElement>('main')!;
  const renderer = createConversationRenderer({root,labels,theme:'dawn'});
  renderer.render({messages:[{anchor:'one',party:{role:'user',name:'User'},blocks:[
    {category:'content',value:{type:'text',text:'Before'}},
    {category:'content',value:{type:'status',title:'Platform flag',text:'Saved flag',party:{role:'system',name:'System'}}},
    {category:'content',value:{type:'text',text:'After'}}
  ]},{anchor:'two',party:{role:'assistant',name:'AI'},blocks:[{category:'content',value:{type:'text',text:'Answer'}}]}]});
  const native=readFileSync(new URL('../../../src/desktop/Cloudig.Desktop/MainWindow.xaml.cs',import.meta.url),'utf8');
  const selector=/CanonicalAuditMessageSelector = "([^"]+)"/u.exec(native)![1]!;
  assert.equal(root.querySelectorAll('.cloudig-message').length,4);assert.deepEqual([...root.querySelectorAll(selector)].map(n=>n.id),['one','two']);
  renderer.destroy();dom.window.close();
});

test('external Agent messages stay as independent assistant articles outside the process fold', () => {
  const dom = new JSDOM('<main></main>'), root = dom.window.document.querySelector<HTMLElement>('main')!;
  const renderer = createConversationRenderer({ root, labels, theme: 'dawn' });
  renderer.render({ messages: [{ anchor: 'external-agent', party: { role: 'assistant', name: 'Codex Agent', avatar: 'codex' }, blocks: [{ category: 'content', value: { type: 'markdown', text: '来自另一位奥思的独立来信' } }] }] });
  assert.equal(root.querySelectorAll('.cloudig-process-group').length, 0, 'an external Agent message is not a process/tool group');
  assert.equal(root.querySelectorAll('.cloudig-message').length, 1);
  assert.equal(root.querySelector('.cloudig-message-content')?.textContent?.trim(), '来自另一位奥思的独立来信');
  assert.equal(root.querySelectorAll('.cloudig-message-identity').length, 1, 'the external Agent keeps its own identity heading');
  renderer.destroy(); dom.window.close();
});

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test('saved ChatGPT DIL has a static UI in new and already-parsed records, never a runtime or action', () => {
  const styles = readFileSync(new URL('../../../src/ui/shared/conversation-renderer/structured-box.css', import.meta.url), 'utf8');
  assert.match(styles, /\.cloudig-dil-automation\s*\{[^}]*container-type:\s*normal;[^}]*width:\s*fit-content/u, 'intrinsic-width suggestions must not inherit inline-size containment');
  for (const theme of ['dawn', 'star-night'] as const) for (const language of ['zh', 'en'] as const) {
    const dom = new JSDOM('<main></main>'), root = dom.window.document.querySelector<HTMLElement>('main')!;
    const ref = { type: 'dil', name: 'suggest_automation', dil_url: 'https://example.test/never-fetch', dil: { $onVisibleAction: 'throw Error()', initialState: { label: '<img onerror=alert(1)> Keep the original name', submitted: false }, children: [{ type: 'Button', $onClickAction: 'issue_new_turn' }] } };
    const clock = { type: 'dil', name: 'clock_widget', dil: { initialState: { time_label: '15:14', location: 'Beijing, China (CST)', tz_offset_minutes: 480, hour_angle: 97, minute_angle: 89.9, second_angle: 354 }, children: [{ type: 'RunInterval' }] } };
    const before = JSON.stringify([ref, clock]); let external = 0;
    const renderer = createConversationRenderer({ root, labels, theme, language, onOpenExternal: () => { external++; } });
    renderer.render({ messages: [{ party: { role: 'assistant' }, blocks: [
      { category: 'content', value: { type: 'interactive', display: 'box', source: 'chatgpt.com_dil', format: 'structured', data: ref } },
      { category: 'content', value: { type: 'unknown', kind: 'chatgpt-dil', text: JSON.stringify(ref) } },
      { category: 'content', value: { type: 'unknown', kind: 'chatgpt-dil', text: JSON.stringify(clock) } }
    ] }] });
    assert.equal(root.querySelectorAll('.cloudig-dil-suggestion').length, 2);
    assert.equal(root.querySelector('.cloudig-dil-time')!.textContent, '15:14');
    assert(root.textContent!.includes('UTC+08:00')); assert(root.textContent!.includes('Beijing, China (CST)'));
    const button = root.querySelector<HTMLButtonElement>('.cloudig-dil-suggestion')!; button.click();
    assert.equal(button.getAttribute('aria-disabled'), 'true'); assert.equal(external, 0);
    assert.equal(root.querySelector('iframe,script,img,a,pre'), null);
    assert(!root.textContent!.includes('issue_new_turn')); assert(!root.textContent!.includes('throw Error'));
    assert.equal(JSON.stringify([ref, clock]), before); renderer.destroy(); dom.window.close();
  }
});

test("Reader dispatches structured Boxes with local images, explicit UI language and resource release", async () => {
  const dom = new JSDOM('<html lang="zh"><main></main></html>'), root = dom.window.document.querySelector<HTMLElement>("main")!;
  let requested = 0, released = 0;
  const renderer = createConversationRenderer({ root, labels, theme: "star-night", language: "en", resolveResource: async () => {
    requested++; return { url: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E", release: () => released++ };
  } });
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [{ category: "content", value: {
    type: "interactive", source: "claude.ai_recipe_display_v0", display: "box", format: "structured",
    data: { input: { title: "Recipe", base_servings: 1, ingredients: [{ amount: 1, name: "Water" }], steps: [{ title: "Mix", content: "First\nSecond" }] }, images: [{ path: "image.svg" }] },
    files: [{ path: "image.svg", resource: "r1" }]
  }, resources: [{ id: "r1", kind: "image", availability: "embedded" }] }] }] });
  await tick(); assert.equal(requested, 1); assert.equal(root.querySelector(".cloudig-box-image img")?.getAttribute("alt"), "Recipe");
  assert(root.textContent!.includes("Start cooking")); assert(root.textContent!.includes("First\nSecond"));
  const card = root.querySelector(".cloudig-box");
  assert(card, "the recipe is rendered as a card");
  assert.equal(card.closest("details"), null, "cards are content, not folded tool output; an internal units menu may fold");
  renderer.destroy(); assert.equal(released, 1); dom.window.close();
});

test("raw record HTML is inert at the Reader boundary without erasing text, tables or embedded images", () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z9ZkAAAAASUVORK5CYII=";
  const html = `<button data-action="toggle-theme">Visible label</button><iframe src="https://example.org/frame" title="Frame description"></iframe><script>untrusted()</script><table><tr><td>Cell</td></tr></table><a href="https://example.org/reference" onclick="untrusted()">Reference</a><img src="${png}" alt="Embedded"><img src="https://example.org/external.png" alt="Remote description">`;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn" });
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [{ category: "content", value: { type: "html", html } }] }] });
  assert.equal(root.querySelector("button[data-action], iframe, script, [onclick]"), null);
  assert(root.textContent!.includes("Visible label")); assert(root.textContent!.includes("Frame description"));
  assert.equal(root.querySelector("td")!.textContent, "Cell");
  assert.equal(root.querySelector<HTMLImageElement>('img[alt="Embedded"]')!.src, png);
  assert.equal(root.querySelector('img[src^="https:"]'), null);
  assert(root.textContent!.includes("Remote description"));
  assert.equal(root.querySelector<HTMLAnchorElement>('a')!.href, "https://example.org/reference");
  renderer.destroy(); dom.window.close();
});

test("captured static KaTeX keeps inline geometry needed by legacy fractions and matrices", () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const html = '<span class="osis-katex-shell"><span class="katex"><span class="katex-html"><span class="base"><span class="strut" style="height:0.6833em; vertical-align:-0.1em"></span><span class="mord"><span class="vlist-t"><span class="vlist-r"><span class="vlist" style="height:1.2em"><span style="top:-2.7em; margin-right:0.05em"><span class="pstrut" style="height:2.7em"></span><span class="sizing" style="width:0.8em">x</span></span></span></span></span></span></span></span></span></span><span class="ordinary" style="position:fixed;top:1px;width:100vw">ordinary</span>';
  const renderer = createConversationRenderer({ root, labels, theme: "dawn" });
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [{ category: "content", value: { type: "html", html } }] }] });
  const strut = root.querySelector<HTMLElement>(".katex .strut")!, positioned = root.querySelector<HTMLElement>(".katex .vlist > span")!, pstrut = root.querySelector<HTMLElement>(".katex .pstrut")!;
  assert.equal(strut.style.height, "0.6833em");
  assert.equal(strut.style.verticalAlign, "-0.1em");
  assert.equal(positioned.style.top, "-2.7em");
  assert.equal(positioned.style.marginRight, "0.05em");
  assert.equal(pstrut.style.height, "2.7em");
  const ordinary = root.querySelector<HTMLElement>(".ordinary")!;
  assert.equal(ordinary.style.position, "");
  assert.equal(ordinary.style.top, "");
  assert.equal(ordinary.style.width, "");
  renderer.destroy(); dom.window.close();
});

test("captured Temml frames keep safe bbox paint and display math alignment", () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const html = '<div class="osis-math osis-temml osis-temml-display" data-math-display="block"><span class="osis-temml-frame osis-temml-frame-color" data-frame-kind="bbox" style="--osis-frame-color:#e8f0fe;--osis-frame-border:1px solid #1967d2;--osis-frame-padding:.18em .34em"><math><mrow><mi>x</mi></mrow></math></span></div><span class="ordinary" style="--osis-frame-color:expression(alert(1));position:fixed">ordinary</span>';
  const renderer = createConversationRenderer({ root, labels, theme: "dawn" });
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [{ category: "content", value: { type: "html", html } }] }] });
  const frame = root.querySelector<HTMLElement>(".osis-temml-frame")!;
  assert.equal(frame.style.getPropertyValue("--osis-frame-color"), "#e8f0fe");
  assert.equal(frame.style.getPropertyValue("--osis-frame-border"), "1px solid #1967d2");
  assert.equal(frame.style.getPropertyValue("--osis-frame-padding"), ".18em .34em");
  assert.equal(root.querySelector<HTMLElement>(".ordinary")!.style.position, "");
  assert.equal(root.querySelector<HTMLElement>(".ordinary")!.style.getPropertyValue("--osis-frame-color"), "");
  renderer.destroy(); dom.window.close();
});

test("Reader routes a light HTML Box inline, but never prestarts a heavy Window", async () => {
  const dom = new JSDOM('<html lang="zh"><main></main></html>', { url: "https://cloudig.local/index.html" }), root = dom.window.document.querySelector<HTMLElement>("main")!;
  Object.defineProperty(dom.window.HTMLDialogElement.prototype, "close", { value(this: HTMLDialogElement) { this.open = false; } });
  Object.defineProperty(dom.window, "IntersectionObserver", { value: class { observe() {} disconnect() {} } });
  let requested = 0;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn", resolveResource: async () => { requested++; return { url: "data:text/html,Plain" }; } });
  const value = { type: "interactive", source: "claude.ai_visualize", format: "html", title: "Pulse", entry: "index.html", files: [{ path: "index.html", resource: "r1" }] };
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [
    { category: "content", value: { ...value, display: "box" }, resources: [{ id: "r1", availability: "embedded" }] },
    { category: "content", value: { ...value, display: "window", title: "Heavy" }, resources: [{ id: "r1", availability: "embedded" }] }
  ] }] });
  await tick(); assert.equal(requested, 0); assert.equal(root.querySelectorAll("dialog.cloudig-interactive-box").length, 1);
  assert.equal(root.querySelectorAll(".cloudig-work-open").length, 1);
  assert.equal(root.querySelectorAll(".cloudig-window-entry > .cloudig-attachment").length, 0, "work files are available inside their closed file list, not repeated below the entry");
  assert.equal(root.querySelectorAll("iframe").length, 0); renderer.destroy(); assert.equal(dom.window.document.querySelector("dialog"), null); dom.window.close();
});

test("consecutive reasoning and tools form one closed group and lazy bodies preserve order and line breaks", async () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn", formatDuration: value => `${value}秒` });
  const values = [
    { type: "reasoning", format: "markdown", duration: 3.448, text: "First thought.\nSecond thought.\n\nNext paragraph." },
    { type: "reasoning_summary", format: "text", text: "English summary." },
    { type: "reasoning_summary", format: "text", text: "中文摘要。" },
    { type: "tool", kind: "call", name: "python", input: "print('value')" }
  ];
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [
    ...values.map(value => ({ category: value.type === "tool" ? "tool" : "reasoning", collapsed: true, value })),
    { category: "content", value: { type: "text", text: "Answer remains directly visible." } }
  ] }] });
  const group = root.querySelector<HTMLDetailsElement>(".cloudig-process-group")!;
  assert.equal(group.open, false); assert.match(group.querySelector("summary")!.textContent!, /思考与工具 · 4/u);
  assert.equal(root.querySelector(".cloudig-message-content")!.lastElementChild!.textContent, "Answer remains directly visible.");
  const thoughts = [...group.querySelectorAll<HTMLDetailsElement>("details.cloudig-reasoning")];
  assert.deepEqual(thoughts.map(n => n.querySelector("summary")!.textContent), ["思考内容 · 3.448秒", "思考摘要 · 2"]);
  assert.equal(group.querySelector(".cloudig-rich"), null);
  group.open = true; thoughts[0]!.open = true; await tick(); await tick();
  assert.equal(thoughts[0]!.querySelectorAll("p").length, 2);
  assert.equal(thoughts[0]!.querySelectorAll("br").length, 1);
  assert.equal(thoughts[1]!.open, true, 'opening the process group exposes adjacent summaries together');
  assert.deepEqual([...thoughts[1]!.querySelectorAll('.cloudig-summary-entry')].map(n => n.textContent), ['English summary.', '中文摘要。']);
  assert.equal(thoughts[1]!.querySelectorAll('details').length, 0);
  const stale = thoughts[0]!; renderer.render({ messages: [] }); stale.open = false; stale.open = true; await tick();
  assert.equal(root.querySelector(".cloudig-message"), null, "late toggle cannot rebuild an old page");
  renderer.destroy(); dom.window.close();
});

test("Claude Code signature-only reasoning stays readable without an empty toggle in either language", () => {
  for (const language of ["zh","en"] as const) {
    const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
    const renderer = createConversationRenderer({ root, labels, language, theme: language === "en" ? "star-night" : "dawn" });
    renderer.render({ messages: [{ party: {role:"assistant"}, blocks: [
      { category:"reasoning", value:{ type:"reasoning", title:"Reasoning content unavailable" } }
    ] }] });
    assert.equal(root.querySelector(".cloudig-process-static")?.textContent,language === "en" ? "Reasoning content unavailable" : "思考内容未提供");
    assert.equal(root.querySelector("details"),null);
    dom.window.close();
  }
});

test("duration-only and visibly empty reasoning is a non-interactive status, not an empty disclosure", () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn", formatDuration: seconds => `${seconds}秒` });
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [
    { category: "reasoning", collapsed: true, value: { type: "status", title: "思考", duration: 2 } },
    { category: "reasoning", collapsed: true, value: { type: "reasoning", text: " \n\t" } },
    { category: "reasoning", collapsed: true, value: { type: "reasoning", format: "html", text: "<p><br></p>" } },
    { category: "reasoning", collapsed: true, value: { type: "reasoning", title: "有内容", text: "Complete reasoning" } }
  ] }] });
  assert.equal(root.querySelectorAll(".cloudig-process-static").length, 3);
  assert.equal(root.querySelectorAll("details.cloudig-reasoning").length, 1);
  assert.equal(root.querySelector(".cloudig-process-static")!.textContent, "思考 · 2秒");
  assert.equal(root.querySelector(".cloudig-process-static button, .cloudig-process-static summary, .cloudig-process-static [tabindex]"), null);
  assert.equal(root.querySelector("details.cloudig-reasoning .cloudig-fold-body")!.textContent, "");
  renderer.materializeDeferred();
  assert.equal(root.querySelector("details.cloudig-reasoning .cloudig-fold-body")!.textContent, "Complete reasoning");
  renderer.destroy(); dom.window.close();
});

test('summary sequences reveal every entry in one action, retain anchors and stop at tools or body', async () => {
  for (const theme of ['dawn', 'star-night'] as const) {
    const dom = new JSDOM('<main></main>'), root = dom.window.document.querySelector<HTMLElement>('main')!;
    const renderer = createConversationRenderer({ root, labels, theme });
    const summary = (n: number, value: JsonObject) => ({ anchor: `s${n}`, category: 'reasoning', collapsed: true, value: { type: 'reasoning_summary', ...value } });
    const blocks = [summary(1, { title: 'Only a title' }), summary(2, { title: 'Second heading', text: '**Second body**\nLine two', format: 'markdown' }), summary(3, { text: '<p>Third body</p>', format: 'html' }),
      { category: 'tool', collapsed: true, value: { type: 'tool', kind: 'call', input: 'Call' } }, summary(4, { text: 'Separate summary' }), { category: 'content', value: { type: 'text', text: 'Answer' } }];
    const before = JSON.stringify(blocks); renderer.render({ messages: [{ anchor: 'm1', party: { role: 'assistant' }, blocks }] });
    const seq = root.querySelector<HTMLDetailsElement>('.cloudig-summary-sequence')!;
    assert.equal(seq.open, false); assert.equal(root.querySelectorAll('.cloudig-summary-sequence').length, 1);
    assert(root.querySelector('#s1')); assert(root.querySelector('#s2')); assert(root.querySelector('#s3')); assert.equal(seq.querySelector('.cloudig-summary-entry')!.textContent, '');
    const outer = seq.closest<HTMLDetailsElement>('.cloudig-process-group')!; outer.open = true; await tick(); await tick();
    assert(seq.open); assert.equal(seq.querySelectorAll('details').length, 0); assert(seq.textContent!.includes('Only a title')); assert(seq.textContent!.includes('Third body'));
    assert.equal(seq.querySelectorAll('strong').length, 1); assert.equal(seq.querySelectorAll('br').length, 1);
    assert.equal(root.querySelector<HTMLDetailsElement>('#s4')!.open, false, 'a tool interrupts adjacency');
    assert.equal(JSON.stringify(blocks), before); renderer.destroy(); dom.window.close();
  }
});

test('message-spanning summaries append to the same disclosure without losing message IDs, times or lazy content', async () => {
  const dom = new JSDOM('<main></main>'), root = dom.window.document.querySelector<HTMLElement>('main')!;
  const renderer = createConversationRenderer({ root, labels, theme: 'dawn' });
  const message = (n: number): JsonObject => ({ id: `m${n}`, anchor: `message-${n}`, summary_sequence: 'message-1', party: { role: 'assistant', name: 'AI' }, timestamp: `2026-09-28T12:0${n}:00Z`,
    blocks: [{ anchor: `message-${n}-process-1`, category: 'reasoning', collapsed: true, value: { type: 'reasoning_summary', text: `Summary ${n}` } }] });
  renderer.render({ messages: [message(1)] }); renderer.append({ messages: [message(2)] });
  const seq = root.querySelector<HTMLDetailsElement>('.cloudig-summary-message-fold')!;
  assert.equal(root.querySelectorAll('.cloudig-summary-messages').length, 1); assert.equal(seq.querySelector('summary')!.textContent, '思考摘要 · 2');
  assert.equal(seq.querySelectorAll('article').length, 2); assert(root.querySelector('#message-2-process-1')); assert.equal(seq.querySelector('.cloudig-summary-entry')!.textContent, '');
  seq.open = true; await tick(); renderer.append({ messages: [message(3)] });
  assert.equal(root.querySelector('.cloudig-summary-message-fold'), seq); assert(seq.open);
  assert.equal(root.querySelector('#message-3-process-1')!.textContent, 'Summary 3');
  assert.deepEqual([...root.querySelectorAll('article')].map(n => n.id), ['message-1', 'message-2', 'message-3']);
  assert.equal(root.querySelectorAll('time').length, 3); assert.equal(seq.querySelectorAll('details').length, 0);
  renderer.append({ messages: [{ anchor: 'answer', party: { role: 'assistant' }, blocks: [{ category: 'content', value: { type: 'text', text: 'Final answer' } }] }] });
  assert(!seq.contains(root.querySelector('#answer'))); assert.equal(root.querySelector('.cloudig-message-list')!.children.length, 2);
  const old = seq; renderer.render({ messages: [] }); old.open = false; old.open = true; await tick(); assert.equal(root.querySelector('article'), null);
  renderer.destroy(); dom.window.close();
});

test("nested captured process groups use themed folds without flattening their tree or adding message-axis dots", async () => {
  for (const theme of ["dawn", "star-night"] as const) {
    const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
    const renderer = createConversationRenderer({ root, labels, theme });
    const html = '<details><summary>已思考<strong>2</strong>次</summary><div><p>First paragraph.</p><details><summary>已完成思考</summary><div><p>Second paragraph.</p><a href="https://example.com/source">Source</a></div></details></div></details>';
    const render = (collapsed: boolean) => renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [
      { category: "reasoning", collapsed, value: { type: "reasoning", title: "已处理", format: "html", text: html } },
      { category: "content", value: { type: "text", text: "Final answer." } }
    ] }] });
    render(true);
    const outer = root.querySelector<HTMLDetailsElement>(".cloudig-reasoning")!;
    assert.equal(outer.open, false); assert.equal(outer.querySelector("details"), null, "body stays lazy");
    outer.open = true; await tick();
    const nested = [...outer.querySelectorAll<HTMLDetailsElement>("details.cloudig-nested-process")];
    assert.equal(nested.length, 2); assert(nested.every(n => !n.open));
    assert(nested[0]!.contains(nested[1]!));
    assert.deepEqual(nested.map(n => n.querySelector(":scope > summary.cloudig-fold-title > .cloudig-fold-label")!.textContent), ["已思考2次", "已完成思考"]);
    assert.equal(nested[0]!.querySelector("summary strong")!.textContent, "2");
    assert.equal(root.querySelectorAll(".cloudig-process").length, 1, "one source process, one axis marker");
    assert.equal(root.querySelectorAll('a[href="https://example.com/source"]').length, 1);
    assert.equal(root.querySelectorAll(".cloudig-message-content > .cloudig-text").length, 1);
    nested[0]!.open = true; assert.equal(nested[1]!.open, false, "levels remain independent");
    render(false); assert([...root.querySelectorAll<HTMLDetailsElement>("details")].every(n => n.open), "explicit expand-all opens the inner levels too");
    render(true); renderer.materializeDeferred(); assert([...root.querySelectorAll<HTMLDetailsElement>("details")].every(n => !n.open), "collapse-all restores closed groups");
    renderer.destroy(); dom.window.close();
  }
});

test("long tool headings have a compact label slot without deleting any captured summary", async () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "star-night" });
  const title = "First line\n" + "Full captured explanation. ".repeat(40);
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [{ category: "tool", collapsed: true,
    value: { type: "tool", kind: "activity", title, output: "Original result" } }] }] });
  const fold = root.querySelector<HTMLDetailsElement>("details.cloudig-tool")!;
  assert.equal(fold.open, false);
  assert.equal(fold.querySelector("summary > .cloudig-fold-label")?.textContent, title);
  assert.equal(fold.querySelector(".cloudig-tool-data"), null);
  fold.open = true;
  await tick();
  assert.equal(fold.querySelector(".cloudig-tool-data")?.textContent, "Original result");
  assert.equal(fold.querySelector("summary")?.textContent, title);
  renderer.destroy(); dom.window.close();
});

test("multi-part tool results keep text newlines and separately readable typed payloads", () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "star-night" });
  const reference = { type: "tool_reference", tool_name: "WebSearch" };
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [{ category: "tool", collapsed: false, value: {
    type: "tool", kind: "result", output: ["First line\nSecond line", reference, "Final text"]
  } }] }] });
  const parts = [...root.querySelectorAll(".cloudig-tool-data")].map(n => n.textContent);
  assert.equal(parts[0], "First line\nSecond line"); assert.deepEqual(JSON.parse(parts[1]!), reference); assert.equal(parts[2], "Final text");
  renderer.destroy(); dom.window.close();
});

test("tool result reference IDs and search image attribution display their actual linked sources", () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn" });
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [
    { category: "tool", collapsed: false, value: { type: "tool", kind: "activity", output: { sources: ["s1"] } }, sources: [{ id: "s1", url: "https://example.com/ref", title: "Named reference", snippet: "Excerpt" }] },
    { category: "content", value: { type: "image", resource: "r1", purpose: "search-result", caption: "Image caption" }, resources: [{ id: "r1", name: "image", availability: "embedded", original: { url: "https://example.com/image" } }] }
  ] }] });
  assert.equal(root.querySelector(".cloudig-tool-data"), null);
  assert.equal(root.querySelector<HTMLAnchorElement>(".cloudig-source-list a")!.href, "https://example.com/ref");
  assert.equal(root.querySelector<HTMLAnchorElement>("figcaption a")!.href, "https://example.com/image");
  renderer.destroy(); dom.window.close();
});

test("captured scheduled tasks read as folded cards without executing or rewriting their original settings", async () => {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  const opened: string[] = [];
  const renderer = createConversationRenderer({ root, labels, theme: "dawn", onOpenExternal: url => opened.push(url) });
  const sourceTask: JsonObject = { id: "job", title: "Daily check", prompt: "Keep $10 / $20 and <script> literal.\nSecond line", schedule: "BEGIN:VEVENT", is_enabled: true, untouched: [1, 2] };
  const input: JsonObject = { kind: "task-list", tasks: [{ title: "Daily check", schedule: "Every day", enabled: true, timezone: "Europe/London", prompt: sourceTask["prompt"]!, source_task: sourceTask }], all_tasks_url: "https://example.com/tasks" };
  const before = JSON.stringify(input);
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [{ category: "tool", collapsed: false, value: { type: "tool", kind: "activity", name: "schedule", title: "已安排", input } }] }] });
  const task = root.querySelector<HTMLDetailsElement>(".cloudig-schedule-task")!;
  assert.ok(task, "a task list must not fall back to a single raw JSON block");
  assert.equal(task.open, false);
  assert.match(task.querySelector("summary")!.textContent!, /Daily check.*Every day/u);
  assert.equal(task.querySelector(".cloudig-schedule-prompt"), null);
  task.open = true; await tick();
  assert.equal(root.querySelector("details.cloudig-schedule"), null, "the task-list heading itself is not another disclosure");
  assert.equal(task.querySelector(".cloudig-schedule-prompt")!.textContent!.trim(), sourceTask["prompt"]);
  assert.equal(root.querySelector("script"), null);
  assert.equal(task.querySelector(".cloudig-tool-data"), null);
  renderer.materializeDeferred();
  assert.deepEqual(JSON.parse(task.querySelector(".cloudig-tool-data")!.textContent!), sourceTask);
  root.querySelector<HTMLAnchorElement>(".cloudig-schedule-all")!.click();
  assert.deepEqual(opened, ["https://example.com/tasks"]);
  renderer.setTheme("star-night");
  assert.equal(root.querySelectorAll(".cloudig-schedule-task").length, 1);
  assert.equal(JSON.stringify(input), before);
  renderer.destroy(); dom.window.close();
});

test("search quotations stay literal and captured emoji keeps the complete Unicode grapheme", () => {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "star-night" });
  const snippet = "Price $0.435/$0.87; `echo $HOME`; <b>not markup</b>";
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [
    { category: "tool", value: { type: "tool", kind: "result", name: "web.run", output: snippet } },
    { category: "references", value: { type: "search" }, sources: [{ kind: "web", title: "Quoted text", url: "https://example.com/price", snippet }] },
    { category: "content", value: { type: "html", html: '<p>Price $0.435/$0.87 <span class="osis-emoji">👩🏽‍💻🇨🇳✨</span></p>' } }
  ] }] });
  assert.equal(root.querySelector(".cloudig-tool-data")!.textContent, snippet);
  assert.equal(root.querySelector(".cloudig-source-snippet")!.textContent, snippet);
  assert.equal(root.querySelector(".osis-emoji")!.textContent, "👩🏽‍💻🇨🇳✨");
  assert.equal(root.querySelectorAll("math, .katex, .cloudig-source-snippet b").length, 0);
  renderer.destroy(); dom.window.close();
});

test("an attachment thumbnail stays inside its matching file card, not as a full-size white page", async () => {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "star-night", resolveResource: async resource => ({ url: `https://cloudig.local/${resource["id"]}.webp` }) });
  renderer.render({ messages: [{ party: { role: "user" }, blocks: [
    { category: "content", value: { type: "image", resource: "r1", alt: "sample.pdf", purpose: "attachment-thumbnail" }, resources: [{ id: "r1", name: "sample.pdf", availability: "embedded" }] },
    { category: "content", value: { type: "attachment", resource: "r2" }, resources: [{ id: "r2", name: "sample.pdf", availability: "embedded" }] },
    { category: "content", value: { type: "image", resource: "r3", alt: "photo.png", purpose: "inline" }, resources: [{ id: "r3", name: "photo.png", availability: "embedded" }] }
  ] }] });
  await tick();
  assert.equal(root.querySelectorAll(".cloudig-attachment .cloudig-attachment-thumbnail img").length, 1);
  assert.equal(root.querySelectorAll(".cloudig-message-content > .cloudig-image").length, 1);
  assert.equal(root.querySelectorAll("img").length, 2);
  assert.equal(root.querySelectorAll(".cloudig-attachment .cloudig-resource-save").length, 1);
  assert.equal(root.querySelectorAll(".cloudig-attachment .cloudig-resource-preview").length, 1);
  assert.equal(root.querySelectorAll(".cloudig-image:not(.cloudig-attachment-thumbnail) .cloudig-resource-save").length, 1);
  renderer.destroy(); dom.window.close();
});

test("captured rich cards and table alignment replay static styles without page positioning", () => {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn" });
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [{ category: "content", value: {
    type: "html", html: '<div style="background:#1a1a2e;color:#eee;padding:16px;border-radius:12px;position:fixed"><h3>Authored card</h3></div><div class="expanded-style" style="border-top-left-radius:12px;border-left-color:#123456;border-left-style:solid;border-left-width:2px;background-color:#1a1a2e;padding-bottom:16px">Expanded declarations</div><table><tr><td style="text-align:center">Cell</td></tr></table><math style="color:red"><mi>x</mi></math>'
  } }] }] });
  const card = root.querySelector<HTMLElement>(".cloudig-rich > div")!;
  assert.equal(card.style.background, "rgb(26, 26, 46)");
  assert.equal(card.style.color, "rgb(238, 238, 238)");
  assert.equal(card.style.padding, "16px");
  assert.equal(card.style.borderRadius, "12px");
  assert.equal(card.style.position, "");
  const expanded = root.querySelector<HTMLElement>(".expanded-style")!;
  assert.equal(expanded.style.borderTopLeftRadius, "12px");
  assert.equal(expanded.style.borderLeftColor, "rgb(18, 52, 86)");
  assert.equal(expanded.style.borderLeftWidth, "2px");
  assert.equal(expanded.style.paddingBottom, "16px");
  assert.equal(root.querySelector<HTMLElement>("td")!.style.textAlign, "center");
  assert.equal(root.querySelector("math")?.getAttribute("style"), "color: red;");
  renderer.destroy(); dom.window.close();
});

test("legacy split Kimi tables share one grid and scroller in both themes without modifying the saved JSON", () => {
  for (const theme of ["dawn", "star-night"] as const) {
    const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
    const renderer = createConversationRenderer({ root, labels, theme });
    const html = '<div class="markdown-table"><div class="table-header" style="background:white"><table class="header-table"><thead><tr><th>L</th><th data-osis-align="right">R<div class="table-buttons"><button>Copy</button></div></th></tr></thead></table></div><div class="table-container"><table class="body-table"><tbody><tr><td>Longer text</td><td data-osis-align="right">2</td></tr></tbody></table></div></div>';
    const input = { messages: [{ party: { role: "assistant" as const }, blocks: [{ category: "content" as const, value: { type: "html", html } }] }] };
    const before = JSON.stringify(input);
    renderer.render(input);
    assert.equal(root.querySelectorAll("table").length, 1);
    assert.equal(root.querySelectorAll(".cloudig-table-scroll").length, 1);
    assert.equal(root.querySelectorAll(".table-header, .table-buttons").length, 0);
    assert.equal(root.querySelector("th[data-osis-align]")!.getAttribute("data-osis-align"), "right");
    assert.equal(JSON.stringify(input), before);
    renderer.destroy(); dom.window.close();
  }
});

test("rich tables own one local scroll container without swallowing nearby content or changing cells", () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn" });
  const table = '<table><caption>Caption</caption><tr><th colspan="2">Heading</th></tr><tr><td data-osis-align="right">Text</td><td><pre><code>one\ntwo</code></pre></td></tr></table>';
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [{ category: "content", value: { type: "html", html:
    `<div class="table-wrap" dir="ltr">${table}</div><div class="old-table"> ${table} </div><section><p>Before</p>${table}<p>After</p></section><div class="table-wrap"><p>Not a table-only wrapper</p>${table}</div>`
  } }] }] });
  const tables = [...root.querySelectorAll("table")];
  assert.equal(tables.length, 4);
  for (const t of tables) {
    const wrapper = t.parentElement!;
    assert(wrapper.classList.contains("cloudig-table-scroll"));
    assert(wrapper.hasAttribute("data-scroll-region"));
    assert.equal(wrapper.children.length, 1);
    assert(!t.hasAttribute("data-scroll-region"));
    assert.equal(t.querySelector("caption")!.textContent, "Caption");
    assert.equal(t.querySelector("th")!.colSpan, 2);
    assert.equal(t.querySelector("td")!.dataset["osisAlign"], "right");
    assert.equal(t.querySelector("code")!.textContent, "one\ntwo");
    assert(t.querySelector("pre")!.hasAttribute("data-scroll-region"));
  }
  assert.equal(root.querySelectorAll(".cloudig-table-scroll").length, 4);
  assert.equal(tables[0]!.parentElement!.getAttribute("dir"), "ltr");
  assert(tables[1]!.parentElement!.classList.contains("old-table"));
  assert.equal(root.querySelector("section")!.children[0]!.textContent, "Before");
  assert.equal(root.querySelector("section")!.children[2]!.textContent, "After");
  assert.equal(tables[3]!.parentElement!.previousElementSibling!.textContent, "Not a table-only wrapper");
  renderer.destroy(); dom.window.close();
});

test("generated Markdown tables use the same local scrolling and retain column alignment", () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "star-night" });
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [{ category: "content", value: { type: "markdown",
    text: "Before\n\n| Left | Right |\n| :--- | ---: |\n| Value | Other |\n\nAfter" } }] }] });
  const t = root.querySelector("table")!;
  assert(t.parentElement!.classList.contains("cloudig-table-scroll"));
  assert.equal(t.rows.length, 2);
  assert.deepEqual([...t.rows[1]!.cells].map(c => c.style.textAlign), ["left", "right"]);
  assert.equal(t.parentElement!.previousElementSibling!.textContent, "Before");
  assert.equal(t.parentElement!.nextElementSibling!.textContent, "After");
  renderer.destroy(); dom.window.close();
});

test("attachment disclosure uses export provenance only after checking saved content and original web links", () => {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  let opened = "";
  const renderer = createConversationRenderer({root, labels, theme: "star-night", language: "en", onOpenExternal: url => {opened=url;}});
  const show = (header:JsonObject, resource:JsonObject) => renderer.render({header, messages:[{party:{role:"user"},blocks:[
    {category:"content",value:{type:"attachment",resource:"f"},resources:[{id:"f",kind:"file",name:"notes.pdf",...resource}]}
  ]}]});
  show({bookmark_profile:"light",has_tree_bookmark:false},{availability:"metadata_only"});
  assert.match(root.querySelector(".cloudig-file-explanation")!.textContent,/Full bookmark/);
  assert.equal(root.querySelector("details")?.open,false);
  root.querySelector("summary")!.click();
  assert.equal(root.querySelector("details")?.open,true);
  show({}, {availability:"metadata_only",url:"https://example.org/file"});
  root.querySelector<HTMLButtonElement>(".cloudig-attachment-open")!.click();
  assert.equal(opened,"https://example.org/file");
  show({}, {availability:"metadata_only",url:"javascript:void(0)"});
  assert.equal(root.querySelector(".cloudig-attachment-open"),null);
  assert.doesNotMatch(root.querySelector(".cloudig-file-explanation")!.textContent,/bookmark/i);
  show({bookmark_profile:"light"},{availability:"embedded"});
  assert.ok(root.querySelector(".cloudig-resource-save"));
  assert.equal(root.querySelector(".cloudig-file-explanation"),null);
  renderer.destroy();
});

test("Light metadata-only attachments and images show their known names, not a missing-resource warning", async () => {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  let resolved = 0;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn", resolveResource: async () => { resolved++; return { url: "https://cloudig.local/image.png" }; } });
  renderer.render({ messages: [{ party: { role: "user" }, blocks: [
    { category: "content", value: { type: "attachment", resource: "r1" }, resources: [{ id: "r1", kind: "file", name: "notes.pdf", availability: "metadata_only" }] },
    { category: "content", value: { type: "image", resource: "r2", alt: "Photo description" }, resources: [{ id: "r2", kind: "image", availability: "metadata_only", name: "photo.png" }] }
  ] }] });
  await tick();
  assert.match(root.textContent!, /notes\.pdf/u);
  assert.doesNotMatch(root.textContent!, /资源不可用|读取失败/u);
  assert.equal(resolved, 0);
  assert.equal(root.querySelector(".cloudig-attachment-open"), null);
  renderer.destroy(); dom.window.close();
});

test("resource failures keep source descriptions but not application errors in the conversation", async () => {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn", resolveResource: async () => { throw new Error("runtime materialization failed"); } });
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [
    { category: "content", value: { type: "text", text: "平台原本显示的错误：工具调用失败" } },
    { category: "content", value: { type: "image", resource: "r1", alt: "保留的图片描述" }, resources: [{ id: "r1", availability: "embedded", name: "image.png" }] },
    { category: "content", value: { type: "image", resource: "r2", alt: "未取得的图片描述" } }
  ] }] });
  await tick();
  assert.match(root.textContent!, /平台原本显示的错误：工具调用失败/u);
  assert.match(root.textContent!, /保留的图片描述/u);
  assert.match(root.textContent!, /未取得的图片描述/u);
  assert.doesNotMatch(root.textContent!, /资源不可用|读取失败|runtime materialization/u);
  assert.equal(root.querySelectorAll("[data-cloudig-resource-error=true]").length, 1, "audits must still detect the actual failed materialization");
  renderer.destroy(); dom.window.close();
});

test("writing documents render rich content and diagram HTML snapshots are not replaced by an unavailable label", async () => {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn" });
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [
    { category: "content", value: { type: "diagram", format: "writing-block", source: "# 文稿标题\n\n> 引用\n\n1. 第一条\n2. 第二条\n\n$e^{i\\pi}+1=0$" } },
    { category: "content", value: { type: "diagram", format: "svg", html: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" /></svg>' } }
  ] }] });
  await tick();
  assert.equal(root.querySelector(".cloudig-writing h1")?.textContent, "文稿标题");
  assert.ok(root.querySelector(".cloudig-writing blockquote"));
  assert.equal(root.querySelectorAll(".cloudig-writing li").length, 2);
  assert.ok(root.querySelector(".cloudig-writing .katex"));
  assert.equal(root.querySelector(".cloudig-writing .cloudig-diagram-zoom"), null);
  const captured = root.querySelector<HTMLImageElement>(".cloudig-diagram-display img.cloudig-captured-svg");
  assert.ok(captured); assert.match(decodeURIComponent(captured.src.split(",")[1]!), /<rect width="10" height="10"/u);
  assert.doesNotMatch(root.textContent!, /资源不可用/u);
  renderer.destroy(); dom.window.close();
});

test("inert TeX slots render inline without breaking the source paragraph, list or table", () => {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn" });
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [{ category: "content", value: { type: "html", html: '<p>Before <span data-cloudig-math="inline">x^2</span> after</p><ol start="5"><li>List <span data-cloudig-math="inline">y^2</span> end</li></ol><table><tr><td>Cell <span data-cloudig-math="inline">z^2</span> end</td></tr></table>' } }] }] });
  for (const selector of ["p", "li", "td"]) { assert.equal(root.querySelectorAll(selector).length, 1); assert.ok(root.querySelector(`${selector} .katex`)); }
  assert.equal(root.querySelector("ol")?.getAttribute("start"), "5");
  assert.equal(root.querySelectorAll("[data-cloudig-math]").length, 0);
  renderer.destroy(); dom.window.close();
});

test("hundreds of messages and appended pages share one avatar request per identity and release it once", async () => {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  let requested = 0, released = 0;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn", resolveAvatar: async reference => {
    requested++; await tick(); return { url: `https://cloudig.local/${reference}.svg`, release: () => { released++; } };
  } });
  const messages = Array.from({ length: 200 }, (_, index) => ({ anchor: `m${index}`, party: { role: index % 2 ? "assistant" : "user", avatar: index % 2 ? "ai" : "user" }, blocks: [] }));
  renderer.render({ messages }); await tick(); await tick();
  assert.equal(requested, 2); assert.equal(root.querySelectorAll(".cloudig-avatar img").length, 200);
  renderer.append({ messages }); await tick();
  assert.equal(requested, 2); assert.equal(root.querySelectorAll(".cloudig-avatar img").length, 400);
  renderer.setTheme("star-night"); await tick(); await tick();
  assert.equal(requested, 2); assert.equal(released, 0);
  renderer.destroy(); assert.equal(released, 2); dom.window.close();
});

test("offline content runtime renders Markdown and full KaTeX locally without enabling raw HTML", () => {
  const runtime = createOfflineContentRuntime();
  const html = runtime.renderMarkdown([
    "<script>globalThis.__must_not_run = true</script>",
    "",
    "[Open](https://example.com/path)",
    "",
    "Inline chemistry: $\\ce{H2O}$"
  ].join("\n"));

  assert.doesNotMatch(html, /<script>/u);
  assert.match(html, /&lt;script&gt;/u);
  assert.match(html, /data-cloudig-external="true"/u);
  assert.match(html, /class="katex"/u);
  assert.match(html, /<math/u);
  const code = runtime.renderMarkdown("```javascript\nconst value = '<tag>';\n```");
  assert.match(code, /hljs-keyword/u);
  assert.match(code, /hljs-string/u);
  assert.doesNotMatch(code, /<tag>/u);
  for (const formula of [String.raw`\begin{gather}a+b=c\\d+e=f\end{gather}`, String.raw`f(x)=ax^2+bx+c\tag{1.1}`]) {
    const rendered = runtime.renderMath(formula, true);
    assert.doesNotMatch(rendered, /katex-error/u);
    assert.match(rendered, /katex-display/u);
  }
});

test("user newlines survive while assistant Markdown keeps semantic soft breaks and code gets a scroll owner", () => {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn" });
  const markdown = "First line\nSecond line\n\n```js\nconst value = 1;\nconsole.log(value);\n```";
  renderer.render({ messages: ["user", "assistant"].map(role => ({ party: { role }, blocks: [
    { category: "content", value: { type: "markdown", text: markdown } },
    { category: "content", value: { type: "text", text: "One\nTwo" } }
  ] })) });
  assert.equal(root.querySelectorAll(".cloudig-message-user .cloudig-rich p br").length, 1);
  assert.equal(root.querySelectorAll(".cloudig-message-assistant .cloudig-rich p br").length, 0);
  assert.equal(root.querySelectorAll("pre.cloudig-code[data-scroll-region]").length, 2);
  assert.equal(root.querySelector(".cloudig-text")?.textContent, "One\nTwo");
  renderer.destroy(); dom.window.close();
});

test("captured code captions become one Reader header without removing prose or code", () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn" });
  const html = '<p>python</p><div class="osis-code-block"><div class="osis-code-language">python</div><pre><code data-language="python">print(1)</code></pre></div><section><div class="osis-code-language">plaintext</div><div><div><pre><code class="language-plaintext">keep this text</code></pre></div></div></section><div><div class="osis-code-language">An authored explanation</div><pre data-language="js"><code>const x = 1;</code></pre></div>';
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [{ category: "content", value: { type: "html", html } }] }] });
  assert.deepEqual([...root.querySelectorAll(".osis-code-language")].map(node => node.textContent), ["An authored explanation"]);
  assert.deepEqual([...root.querySelectorAll<HTMLElement>("pre")].map(node => node.dataset["language"]), ["python", "plaintext", "js"]);
  assert.deepEqual([...root.querySelectorAll("pre code")].map(node => node.textContent), ["print(1)", "keep this text", "const x = 1;"]);
  assert.equal(root.querySelector(".cloudig-rich > p")!.textContent, "python");
  renderer.destroy(); dom.window.close();
});

test("HTML data-language and fenced language labels survive with exact code and local highlighting", () => {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn" });
  const source = "const value = 1;\nconsole.log(value);";
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [
    { category: "content", value: { type: "html", html: `<pre data-language="javascript"><code>${source}</code></pre>` } },
    { category: "content", value: { type: "markdown", text: "```python\nprint(1)\n```" } },
    { category: "content", value: { type: "code", language: "bash", code: "echo hello" } }
  ] }] });
  const code = root.querySelector("pre code")!;
  assert.equal(code.textContent, source);
  assert.ok(code.querySelector(".hljs-keyword"));
  assert.deepEqual([...root.querySelectorAll<HTMLElement>("pre")].map(node => node.dataset["language"]), ["javascript", "python", "bash"]);
  renderer.destroy(); dom.window.close();
});

test("Cowork user paragraphs use the same explicit line breaks as other user HTML, without platform CSS", () => {
  const dom = new JSDOM("<main></main>");
  const style = dom.window.document.createElement("style");
  // JSDOM does not apply @layer. Test the selector's scope here; the fixed-EXE
  // audit checks the real layered stylesheet and paragraph geometry.
  style.textContent = readFileSync(new URL("../../../src/ui/shared/conversation-renderer/renderer.css", import.meta.url), "utf8")
    .replace(/^@layer components\s*\{/u, "").replace(/\}\s*$/u, "");
  dom.window.document.head.append(style);
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn" });
  renderer.render({ messages: [{ party: { role: "user" }, blocks: [
    { category: "content", value: { type: "html", html: '<section class="cowork-timeline"><p>First line\nSecond <code>inline</code> line</p></section>' } },
    { category: "content", value: { type: "markdown", text: "First line\nSecond line" } }
  ] }] });
  const paragraphs = [...root.querySelectorAll("p")];
  assert.equal(paragraphs[0]!.textContent, "First lineSecond inline line");
  assert.equal(paragraphs[0]!.querySelectorAll("br").length, 1);
  assert.notEqual(dom.window.getComputedStyle(paragraphs[0]!).whiteSpace, "pre-wrap");
  assert.notEqual(dom.window.getComputedStyle(paragraphs[1]!).whiteSpace, "pre-wrap");
  assert.equal(paragraphs[1]!.querySelectorAll("br").length, 1);
  renderer.destroy(); dom.window.close();
});

test("non-embedded Markdown images keep their position, alt, title and URL without a broken network image", () => {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  const opened: string[] = [];
  const renderer = createConversationRenderer({ root, labels, theme: "dawn", onOpenExternal: url => opened.push(url) });
  renderer.render({ messages: [{ party: { role: "assistant", name: "AI" }, blocks: [{
    category: "content", value: { type: "markdown", text: 'Before ![A & B](https://example.com/image_(1).png?x=1&y=2 "Original title") after.' }
  }] }] });
  const link = root.querySelector<HTMLAnchorElement>(".cloudig-external-resource")!;
  assert.equal(root.querySelector("img"), null);
  assert.equal(root.querySelector(".cloudig-rich")?.textContent, "Before A & B after.\n");
  assert.equal(link.title, "Original title");
  assert.equal(link.href, "https://example.com/image_(1).png?x=1&y=2");
  link.click();
  assert.deepEqual(opened, ["https://example.com/image_(1).png?x=1&y=2"]);
  renderer.destroy(); dom.window.close();
});

test("diagram zoom changes only the local view and is inert while the source tab is shown", async () => {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "star-night", resolveResource: async () => ({url:"https://cloudig-runtime.local/diagram.svg"}) });
  renderer.render({ messages: [{party:{role:"assistant"},blocks:[{category:"content",value:{type:"diagram",format:"markmap",source:"# A",rendered:"r1"},resources:[{id:"r1",availability:"embedded"}]}]}] });
  await tick();
  const graphic = root.querySelector<HTMLImageElement>(".cloudig-resource-image")!;
  graphic.getBoundingClientRect = () => ({ width: 300 } as DOMRect);
  const zoom = root.querySelectorAll<HTMLButtonElement>(".cloudig-diagram-zoom");
  zoom[1]!.click(); assert.equal(graphic.style.width, "450px");
  root.querySelectorAll<HTMLButtonElement>(".cloudig-diagram-tab")[1]!.click();
  assert.equal(root.querySelector<HTMLButtonElement>('[data-diagram-view="source"]')!.getAttribute("aria-pressed"), "true");
  assert.equal(root.querySelector<HTMLElement>(".cloudig-diagram-display")!.hidden, true);
  assert.equal(root.querySelector<HTMLElement>(".cloudig-diagram-source")!.hidden, false);
  assert.equal(root.querySelector(".cloudig-diagram-source")!.textContent, "# A");
  zoom[1]!.click(); assert.equal(graphic.style.width, "450px");
  root.querySelectorAll<HTMLButtonElement>(".cloudig-diagram-tab")[0]!.click();
  assert.equal(root.querySelector<HTMLButtonElement>('[data-diagram-view="diagram"]')!.getAttribute("aria-pressed"), "true");
  assert.equal(root.querySelector<HTMLElement>(".cloudig-diagram-display")!.hidden, false);
  assert.equal(root.querySelector<HTMLElement>(".cloudig-diagram-source")!.hidden, true);
  zoom[0]!.click(); assert.equal(graphic.style.width, "");
  renderer.destroy(); dom.window.close();
});

test("exported KaTeX is rebuilt through trusted layout and tool output links preserve their text", () => {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  const content = createOfflineContentRuntime();
  let reRendered = 0;
  const opened: string[] = [];
  const output = 'Links: [{"title":"Page","url":"https://example.com/page"}]';
  const renderer = createConversationRenderer({ root, labels, theme: "dawn", runtime: { ...content, renderMath(source, display) { reRendered++; return content.renderMath(source, display); } }, onOpenExternal: url => opened.push(url) });
  renderer.render({ messages: [{ anchor: "test", party: { role: "assistant", name: "AI" }, blocks: [
    { category: "content", value: { type: "html", html: content.renderMath("\\sqrt{\\frac{x}{y}}", true) } },
    { category: "tool", collapsed: true, value: { type: "tool", kind: "result", output } }
  ] }] });
  assert.equal(reRendered, 1);
  assert.ok(root.querySelector<HTMLElement>(".katex .katex-strut")!.style.height);
  assert.equal(root.querySelector("[data-cloudig-layout]"), null);
  renderer.materializeDeferred();
  assert.equal(root.querySelector(".cloudig-tool-data")!.textContent, output);
  root.querySelector<HTMLAnchorElement>(".cloudig-tool-data a")!.click();
  assert.deepEqual(opened, ["https://example.com/page"]);
  renderer.destroy(); dom.window.close();
});

test("captured legacy KaTeX 0.16 static DOM keeps its layout instead of becoming formula noise", () => {
  const dom = new JSDOM("<main></main>");
  const style = dom.window.document.createElement("style");
  style.textContent = readFileSync(new URL("../../../src/ui/shared/conversation-renderer/katex-legacy-static.css", import.meta.url), "utf8");
  dom.window.document.head.append(style);
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn" });
  // Yuanbao and Kimi can capture this older KaTeX DOM without an annotation;
  // it must be displayed as captured, not treated as plain text or re-parsed.
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [{ category: "content", value: {
    type: "html",
    html: '<div class="osis-math osis-katex-shell osis-math-display" data-math-display="block"><span class="katex osis-katex"><span class="katex-html"><span class="base"><span class="strut" style="height:1.2em"></span><span class="mord mathnormal">x</span><span class="mrel">=</span><span class="mord"><span class="mord mathnormal">y</span><span class="msupsub"><span class="vlist-t"><span class="vlist-r"><span class="vlist"><span style="top:-2.4em"><span class="pstrut" style="height:2.7em"></span><span class="sizing reset-size6 size3 mtight"><span class="mord mtight">2</span></span></span></span></span></span></span></span></span></span></span></span></div>'
  } }] }] });
  const base = root.querySelector<HTMLElement>(".katex .base")!;
  const strut = root.querySelector<HTMLElement>(".katex .strut")!;
  assert.ok(base, "legacy KaTeX base was discarded");
  assert.equal(dom.window.getComputedStyle(base).display, "inline-block");
  assert.equal(dom.window.getComputedStyle(base).whiteSpace, "nowrap");
  assert.equal(dom.window.getComputedStyle(strut).display, "inline-block");
  assert.equal(root.querySelectorAll(".katex-error").length, 0);
  renderer.destroy(); dom.window.close();
});

test("a source thinking heading that already includes elapsed time does not gain a second duration label", () => {
  const dom = new JSDOM("<main></main>");
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn", formatDuration: value => `${value} seconds` });
  for (const title of ["Thought for 4s", "思考了4秒", "思考用时 2 秒", "思考用时 1 分钟 3 秒"]) {
    renderer.render({ messages: [{ party: { role: "assistant", name: "AI" }, blocks: [{
      category: "reasoning", collapsed: true, value: { type: "reasoning_summary", title, text: "Summary", duration: 4.3 }
    }] }] });
    assert.match(root.querySelector<HTMLDetailsElement>(".cloudig-process-group > summary")?.textContent ?? "", /思考与工具 · 1/u);
    assert.equal(root.querySelector<HTMLDetailsElement>(".cloudig-process-group .cloudig-reasoning > summary")?.textContent, title);
    assert.equal(root.querySelectorAll("details").length, 2);
    renderer.materializeDeferred();
    assert.equal(root.querySelector<HTMLDetailsElement>(".cloudig-process-group .cloudig-reasoning > .cloudig-fold-body")?.textContent, "Summary");
  }
  renderer.destroy(); dom.window.close();
});

test("original Mermaid snapshots retain their bytes in both themes and source toggling never recolors them", async () => {
  const url = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect fill="#CC785C"/></svg>').toString('base64');
  for (const theme of ['dawn', 'star-night'] as const) {
    const dom = new JSDOM('<main></main>'), root = dom.window.document.querySelector<HTMLElement>('main')!;
    let localCalls = 0;
    const renderer = createConversationRenderer({ root, labels, theme,
      runtime: { renderMarkdown: text => text, renderMath: text => text, renderMermaid: async () => { localCalls++; return '<svg/>'; } },
      resolveResource: async () => ({ url }) });
    renderer.render({ messages: [{ party: { role: 'assistant' }, blocks: [{ category: 'content', value: { type: 'diagram', format: 'mermaid', rendered: 'r1', source: 'graph TD; A-->B' },
      resources: [{ id: 'r1', availability: 'embedded', kind: 'diagram', mime: 'image/svg+xml', name: 'Original chart' }] }] }] });
    await tick();
    assert.equal(root.querySelector<HTMLImageElement>('.cloudig-diagram-display img')!.src, url);
    root.querySelector<HTMLButtonElement>('[data-diagram-view=source]')!.click();
    assert.equal(root.querySelector<HTMLElement>('.cloudig-diagram-source')!.hidden, false);
    assert.equal(root.querySelector('.cloudig-diagram-source')!.textContent, 'graph TD; A-->B');
    root.querySelector<HTMLButtonElement>('[data-diagram-view=diagram]')!.click();
    assert.equal(root.querySelector<HTMLImageElement>('.cloudig-diagram-display img')!.src, url);
    assert.equal(localCalls, 0);
    renderer.destroy(); dom.window.close();
  }
});

test("a captured Mermaid rendering never falls back to a locally redrawn chart when its resource fails", async () => {
  const dom = new JSDOM("<main></main>"), root = dom.window.document.querySelector<HTMLElement>("main")!;
  let localCalls = 0;
  const renderer = createConversationRenderer({ root, labels, theme: "dawn",
    runtime: { renderMarkdown: text => text, renderMath: text => text, renderMermaid: async () => { localCalls++; return "<svg/>"; } },
    resolveResource: async () => { throw new Error("captured resource unavailable"); }
  });
  renderer.render({ messages: [{ party: { role: "assistant" }, blocks: [{ category: "content", value: { type: "diagram", format: "mermaid", rendered: "r1", source: "graph TD; A-->B" }, resources: [{ id: "r1", availability: "embedded", kind: "diagram", mime: "image/svg+xml", name: "Original chart" }] }] }] });
  await tick();
  assert.equal(localCalls, 0);
  assert.equal(root.querySelector(".cloudig-mermaid-image"), null);
  renderer.destroy(); dom.window.close();
});

test("shared renderer keeps roles, process folds, sources, resources and diagram states in one bounded DOM", async () => {
  const dom = new JSDOM("<!doctype html><main id='reader'></main>", { url: "https://cloudig.local/reader" });
  const root = dom.window.document.querySelector<HTMLElement>("#reader")!;
  const openedExternal: string[] = [];
  const openedResources: string[] = [];
  const editedRoles: string[] = [];
  const resolvedResources: string[] = [];
  const released: string[] = [];
  const diagrams: Array<{ source: string; theme: RendererTheme }> = [];
  const runtime: OfflineContentRuntime = {
    renderMarkdown: (source) => `<p data-markdown="true">${source}</p>`,
    renderMath: (source) => `<span data-math="true">${source}</span>`,
    renderMermaid: async (source, _id, theme) => {
      diagrams.push({ source, theme });
      return `<svg data-theme="${theme}"><title>${source}</title></svg>`;
    }
  };
  const embedded = (id: string, name: string): JsonObject => ({
    id,
    availability: "embedded",
    name,
    mime: "image/png",
    bytes: 3,
    sha256: "0".repeat(64)
  });
  const view: JsonObject = {
    messages: [
      {
        anchor: "message-1",
        source_index: 0,
        party: { role: "user", name: "晨星", avatar: "user-avatar" },
        blocks: [{ category: "content", value: { type: "markdown", text: "用户正文" } }]
      },
      {
        anchor: "message-2",
        source_index: 1,
        party: { role: "assistant", name: "ChatGPT", avatar: "chatgpt-avatar" },
        model: "GPT-5.6-Sol",
        timestamp: "2026-08-31T19:01:00.000Z",
        blocks: [
          { category: "reasoning", collapsed: true, value: { type: "reasoning", title: "思考", text: "过程" } },
          { category: "tool", collapsed: true, value: { type: "tool", kind: "call", name: "bio", input: { value: 1 } } },
          {
            category: "references",
            collapsed: true,
            value: { type: "citations", label: "参考" },
            sources: [{ id: "s1", kind: "web", title: "来源", url: "https://example.com/source", snippet: "摘要" }]
          },
          { category: "content", value: { type: "image", resource: "r1", caption: "缩略图" }, resources: [embedded("r1", "image.png")] },
          { category: "content", value: { type: "attachment", resource: "r2" }, resources: [embedded("r2", "notes.pdf")] },
          { category: "content", value: { type: "diagram", format: "mermaid", source: "graph TD; A-->B" } },
          {
            category: "content",
            value: { type: "image", resource: "r3", alt: "remote" },
            resources: [{ id: "r3", availability: "external", name: "remote.png", mime: "image/png", url: "https://example.com/remote.png" }]
          }
        ]
      }
    ]
  };

  const renderer = createConversationRenderer({
    root,
    labels,
    theme: "dawn",
    runtime,
    resolveResource: async (resource) => {
      const id = String(resource["id"]);
      resolvedResources.push(id);
      return { url: `data:image/png;base64,${id}`, release: () => released.push(id) };
    },
    resolveAvatar: async (reference) => ({
      url: `data:image/png;base64,${reference}`,
      release: () => released.push(reference)
    }),
    onOpenExternal: (url) => openedExternal.push(url),
    onOpenResource: (id) => openedResources.push(id),
    onEditIdentity: (role) => editedRoles.push(role)
  });

  renderer.render(view);
  await tick();

  assert.equal(root.dataset["theme"], "dawn");
  assert.equal(root.querySelectorAll(".cloudig-message").length, 2);
  assert.ok(root.querySelector(".cloudig-message-user .cloudig-message-content"));
  assert.ok(root.querySelector(".cloudig-message-assistant .cloudig-message-content"));
  assert.equal(root.querySelector(".cloudig-model-tag")?.textContent, "GPT-5.6-Sol");
  assert.equal(root.querySelector(".cloudig-message-time")?.textContent, "2026-08-31T19:01:00.000Z");
  assert.equal(root.querySelector("#message-2-process-1")?.getAttribute("data-category"), "reasoning");
  assert.equal(root.querySelector("#message-2-process-2")?.getAttribute("data-category"), "tool");
  assert.equal(root.querySelectorAll("details:not([open])").length, 4);
  assert.equal(root.querySelectorAll("details.cloudig-process-group:not([open])").length, 1);
  assert.deepEqual(resolvedResources, ["r1"]);
  assert.match(root.querySelector<HTMLImageElement>(".cloudig-image img")?.src ?? "", /^data:image\/png;base64,r1$/u);
  assert.equal(root.querySelector(".cloudig-image figcaption")?.textContent, "缩略图");
  assert.equal(root.querySelector(".cloudig-attachment-name")?.textContent, "notes.pdf");
  assert.equal(diagrams.at(-1)?.theme, "dawn");
  assert.match(decodeURIComponent(root.querySelector<HTMLImageElement>(".cloudig-mermaid-image")!.src.split(",").slice(1).join(",")), /data-theme="dawn"/u);
  assert.equal(resolvedResources.includes("r3"), false);
  assert.equal(root.querySelector(".cloudig-image-fallback .cloudig-resource-metadata")?.textContent, "remote");

  root.querySelector<HTMLButtonElement>(".cloudig-attachment .cloudig-resource-save")!.click();
  root.querySelector<HTMLButtonElement>(".cloudig-message-identity")!.click();
  renderer.materializeDeferred();
  root.querySelector<HTMLAnchorElement>(".cloudig-source-list .cloudig-source-link")!.click();
  root.querySelector<HTMLAnchorElement>(".cloudig-image-fallback a")!.click();
  assert.deepEqual(openedResources, ["r2"]);
  assert.deepEqual(editedRoles, ["user"]);
  assert.deepEqual(openedExternal, ["https://example.com/source", "https://example.com/remote.png"]);

  renderer.setTheme("star-night");
  await tick();
  assert.equal(root.dataset["theme"], "star-night");
  assert.equal(diagrams.at(-1)?.theme, "star-night");
  assert.match(decodeURIComponent(root.querySelector<HTMLImageElement>(".cloudig-mermaid-image")!.src.split(",").slice(1).join(",")), /data-theme="star-night"/u);
  assert.equal(released.includes("r1"),false);
  assert.equal(released.includes("user-avatar"),false);

  renderer.destroy();
  assert.ok(released.includes("r1"));
  assert.ok(released.includes("user-avatar"));
  assert.equal(root.childElementCount, 0);
  dom.window.close();
});


test("theme updates retain the exact message, process, media and work DOM",async()=>{
 const dom=new JSDOM('<main></main>',{url:'https://cloudig.local/index.html'}),root=dom.window.document.querySelector<HTMLElement>('main')!;
 let reads=0;const renderer=createConversationRenderer({root,labels,theme:'dawn',resolveResource:async()=>{reads++;return{url:'data:text/html,<p>Work</p>'}}});
 try{
 renderer.render({messages:[{id:'a',anchor:'a',party:{role:'assistant',name:'AI'},blocks:[{category:'reasoning',value:{type:'reasoning',text:'Process'}},{category:'content',value:{type:'box',source:'example.test_widget',format:'html',entry:'index.html',files:[{path:'index.html',resource:'r'}]},resources:[{id:'r',mime:'text/html',availability:'embedded'}]}]}]});
 await new Promise(r=>setTimeout(r,30));const message=root.querySelector('article'),box=root.querySelector('.cloudig-interactive-box'),frame=root.querySelector('iframe'),fold=root.querySelector('details')!;fold.open=true;
 assert.ok(frame,"the running work must actually mount"); renderer.setTheme('star-night');await new Promise(r=>setTimeout(r,0));
 assert.equal(root.querySelector('article'),message);assert.equal(root.querySelector('.cloudig-interactive-box'),box);assert.equal(root.querySelector('iframe'),frame);assert.equal(fold.open,true);assert.equal(box?.getAttribute('data-theme'),'star-night');assert.equal(reads,1);
 renderer.setTheme('dawn');await new Promise(r=>setTimeout(r,0));assert.equal(root.querySelector('iframe'),frame);assert.equal(box?.getAttribute('data-theme'),'dawn');
 }finally{renderer.destroy();dom.window.close()}
});

test("reader suppresses alternating single blank headers only within the same prose section",()=>{
  const dom=new JSDOM("<main></main>"),root=dom.window.document.querySelector("main")!;
  const table=(cell:string,body="")=>"<table><thead><tr><th>"+cell+"</th></tr></thead>"+body+"</table>";
  const renderer=createConversationRenderer({root,labels,theme:"dawn"});
  const html=table("&amp;#x20;")+"<p>First</p>"+table("&nbsp;")+"<h2>Second</h2>"+table(" ")+"<p>Second</p>"+table("value","<tbody><tr><td></td></tr></tbody>")+table("<code>&amp;#x20;</code>");
  try{renderer.render({messages:[{party:{role:"user"},blocks:[{category:"content",value:{type:"html",html}}]}]});
    assert.equal(root.querySelectorAll("table").length,3);
    assert.equal(root.querySelectorAll("td").length,1);
    assert.equal(root.querySelector("th code")?.textContent,"&#x20;");
    assert.deepEqual([...root.querySelectorAll(".cloudig-rich p")].map(p=>p.textContent),["First","Second"]);
  }finally{renderer.destroy();dom.window.close();}
});

import {previewKind,previewImageMime} from "../../../src/ui/shared/conversation-renderer/file-preview-policy.mts";

test("agent cards stay readable as inert data; only a matching read tool replaces a legacy list receipt",()=>{
  for(const ext of ["avif","bmp"]){
    assert.equal(previewKind("untitled","image/"+ext),ext);
    assert.equal(previewImageMime({path:"A."+ext.toUpperCase(),mime:"image/"+ext} as Parameters<typeof previewImageMime>[0]),"image/"+ext);
  }
  const dom=new JSDOM("<main></main>"),root=dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer=createConversationRenderer({root,labels,theme:"dawn"});
  const card={type:"box",source:"cloudig.agent_profile",format:"structured",data:{name:"A",profile:{instructions:"<button>Literal</button>",avatar:{glyph:"blob"}}}};
  const list={type:"box",format:"structured",source:"chat.mistral.ai_schedule",data:{operation:"list",outcome:"success"}};
  const render=(recipient:string)=>renderer.render({header:{platform:"mistral"},messages:[{anchor:"t",party:{role:"assistant"},blocks:[
    {category:"content",value:card},
    {category:"tool",value:{type:"tool",kind:"call",recipient}},
    {category:"content",value:list}
  ]}]});
  try{
    render("tool:scheduled_tasks_list");
    const detail=root.querySelector(".agent-sheet-body")!;
    assert(detail.textContent?.includes("<button>Literal</button>"));
    assert(!detail.querySelector("button"));
    assert(!root.querySelector(".vibe-schedule"));
    render("tool:another_read");
    assert(root.querySelector(".vibe-schedule"));
  }finally{renderer.destroy();dom.window.close()}
});

test("a complete group of figures keeps credits, destinations and source order without swallowing prose",()=>{
  const dom=new JSDOM("<main></main>"),root=dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer=createConversationRenderer({root,labels,theme:"dawn"});
  const picture=(id:number,link=false)=>`<figure>${link?'<a href="https://example.org/movie">':''}<img data-cloudig-resource="r${id}" alt="Photo ${id}"><figcaption>View ${id}${link?"":' · <a href="https://example.org/source">Credit</a>'}</figcaption>${link?"</a>":""}</figure>`;
  const value={type:"html",html:`<section>${picture(1)}${picture(2)}</section><div>${picture(3,true)}${picture(4,true)}</div><div>${picture(5)}<p>Keep this</p>${picture(6)}</div>`};
  try{
    renderer.render({header:{platform:"gemini"},messages:[{anchor:"m",party:{role:"assistant",name:"A"},blocks:[{category:"content",value}]}]});
    assert.equal(root.querySelectorAll(".cloudig-figure-rail").length,2);
    assert.equal(root.querySelectorAll(".cloudig-figure-open").length,2);
    assert.equal(root.querySelectorAll(".cloudig-figure-rail figure > figcaption a").length,2);
    assert.match(root.querySelector(".cloudig-figure-open")!.getAttribute("title")!,/View 1 · Credit/);
    assert.equal(root.querySelectorAll(".cloudig-figure-track figure > a[href]").length,2);
    assert.equal(root.querySelector("p")?.textContent,"Keep this");
    assert.equal(root.querySelectorAll("figure").length,6);
  }finally{renderer.destroy();dom.window.close()}
});

test("submitted questions take the regular speaker path once, not the host's timestamp, model or private reply panel",()=>{
  const dom=new JSDOM("<main></main>"),root=dom.window.document.querySelector<HTMLElement>("main")!;
  const renderer=createConversationRenderer({root,labels,theme:"star-night"});
  const user={role:"user",name:"A reader"};
  const callback=(status:string)=>({category:"content",respondent:user,value:{type:"box",source:"chat.mistral.ai_callback",format:"structured",data:{
    input:{questions:[{question:"Q1",options:[{value:3,label:"Three"}]},{question:"Q2",options:["A","B"]}]},
    result:{status,value:[3,["A","B"]]}}}});
  const messages=[{anchor:"m",party:{role:"assistant",name:"Assistant"},model:"Example",timestamp:"2026-01-01T00:00:00Z",
    blocks:[callback("submitted"),callback("cancelled"),{category:"content",value:{type:"text",text:"After"}}]}];
  const source=JSON.stringify(messages);
  try{
    renderer.render({header:{platform:"mistral"},messages});
    const replies=Array.from(root.querySelectorAll(".cloudig-message-user"));
    assert.deepEqual(replies.map(a=>a.querySelector(".cloudig-message-content")!.textContent),["Three","A · B"]);
    assert(replies.every(a=>a.querySelector(".cloudig-message-name")?.textContent===user.name && !a.querySelector("time,.cloudig-model-tag")));
    assert.equal(root.querySelectorAll("time").length,1);
    assert.equal(root.querySelectorAll(".cloudig-model-tag").length,1);
    assert.equal(root.querySelectorAll(".vibe-reply,.vibe-response").length,0);
    assert.equal(root.querySelectorAll(".cloudig-message-envelope").length,1);
    assert.equal(JSON.stringify(messages),source);
  }finally{renderer.destroy();dom.window.close()}
});

test("plain external thumbnails enter the Reader link boundary once and local anchors stay local", () => {
  const dom = new JSDOM("<main></main>", { url: "https://cloudig.local/index.html" });
  const root = dom.window.document.querySelector<HTMLElement>("main")!;
  const opened: string[] = [];
  const renderer = createConversationRenderer({ root, labels, theme: "dawn", onOpenExternal: url => opened.push(url) });
  root.innerHTML = '<div class="cloudig-rich"><a href="https://example.org/video?q=1#start"><img></a><a href="#fn">note</a><div id="fn">text</div></div>';
  const click = (selector: string) => root.querySelector(selector)!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true }));
  assert.equal(click("img"), false);
  assert.equal(click("a[href^='#']"), false);
  assert.equal(dom.window.document.activeElement?.id, "fn");
  root.querySelector("img")!.addEventListener("click", event => event.preventDefault());
  assert.equal(click("img"), false);
  assert.deepEqual(opened, ["https://example.org/video?q=1#start"]);
  renderer.destroy(); dom.window.close();
});

test("local delivery links stay in the owning reply, including table cells, escapes and same-name versions",()=>{
  const dom=new JSDOM("<main></main>"),root=dom.window.document.querySelector<HTMLElement>("main")!;
  const saves:string[]=[];
  const renderer=createConversationRenderer({root,labels,theme:"dawn",onOpenResource:id=>saves.push(id)});
  const file=(id:string,path:string)=>({category:"content",value:{type:"attachment",resource:id},
    resources:[{kind:"file",id,name:"same.zip",availability:"embedded",original:{url:"sandbox:"+path}}]});
  const line=(text:string)=>({category:"content",value:{type:"markdown",text}});
  const md="| Label | File |\n| --- | --- |\n| 2 | [new](sandbox:/b%20v2/same.zip) |\n\n[old](sandbox:/a/same.zip) • [new again](sandbox:/b%20v2/same.zip)"+
    "\n\n`[example](sandbox:/a/same.zip)`\n\n~~~\n[also code](sandbox:/a/same.zip)\n~~~\n\n[other](sandbox:/c/same.zip) [web](https://example.org)";
  try{
    renderer.render({messages:[
      {party:{role:"assistant"},anchor:"a",blocks:[line(md),file("r1","/a/same.zip"),file("r2","/b v2/same.zip")]},
      {party:{role:"assistant"},anchor:"b",blocks:[line("[two](sandbox:/c/same.zip)"),file("r3","/c/same.zip"),file("r4","/c/same.zip")]}
    ]});
    const refs=[...root.querySelectorAll<HTMLButtonElement>(".cloudig-delivery-jump")];
    assert.deepEqual(refs.map(n=>n.textContent),["new","old","new again"]);
    assert(refs[0]!.closest("td"));
    refs.forEach(n=>n.click());assert.deepEqual(saves,["r2","r1","r2"]);
    assert.equal(root.querySelectorAll('a[href^="sandbox:"]').length,0);
    assert(root.querySelector('a[href^="https://example.org"]'));
    assert(root.querySelector("code")!.textContent!.includes("sandbox:/a/same.zip"));
  }finally{renderer.destroy();dom.window.close()}
});

test("skill card reads the saved document inertly, displays exact changes and keeps its source on theme changes",async()=>{
  const dom=new JSDOM("<main></main>"),root=dom.window.document.querySelector<HTMLElement>("main")!;
  const source="---\r\nname: cloud\r\ndescription: \"Extra note\"\r\n---\r\n# A\n\n<script>window.x=1</script>\n\n[docs](https://example.org)\n";
  const renderer=createConversationRenderer({root,labels,theme:"dawn",
    resolveResource:async()=>({url:"data:text/markdown;base64,"+Buffer.from(source).toString("base64")})});
  try{
    renderer.render({messages:[{party:{role:"assistant"},anchor:"m",blocks:[{category:"content",
      value:{type:"box",source:"claude.ai_skill_proposal",format:"structured",data:{state:"pending",proposal:{name:"cloud",kind:"improvement",edits:[{old_string:"prior",new_string:"approved?"}]}},
        files:[{path:"SKILL.md",resource:"r1"}]}, resources:[{kind:"file",id:"r1",name:"SKILL.md",availability:"embedded"}]}]}]});
    const card=root.querySelector<HTMLDetailsElement>(".cloudig-skill")!;
    assert(card.textContent!.includes("修改待审"));assert(!card.open);
    card.open=true;card.dispatchEvent(new dom.window.Event("toggle"));
    for(let n=0;n<25&&!card.querySelector(".cloudig-skill-reading");n++)await new Promise(done=>setTimeout(done,10));
    assert.equal(card.querySelector(".cloudig-skill-name")?.textContent,"/cloud");
    assert.deepEqual([...card.querySelectorAll("dd")].map(n=>n.textContent),["Extra note"]);
    assert.equal(card.querySelector("h1")?.textContent,"A");assert(!card.querySelector("script,iframe"));
    const tabs=card.querySelectorAll<HTMLButtonElement>(".cloudig-skill-tab");
    tabs[1]!.click();assert.deepEqual([...card.querySelectorAll("pre")].map(el=>el.textContent),["prior","approved?"]);
    tabs[2]!.click();renderer.setTheme("star-night");
    assert.equal(card.querySelector("code")!.textContent,source);
  }finally{renderer.destroy();dom.window.close()}
});
