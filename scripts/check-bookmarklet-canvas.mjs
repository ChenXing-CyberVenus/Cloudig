// Run with the same Playwright runtime as check-bookmarklet-preview.mjs.
// No real account, source URL, authentication material or third-party files.
import fs from "node:fs";
import {createRequire} from "node:module";
import assert from "node:assert/strict";
const require=createRequire(process.env.PLAYWRIGHT_ENTRY||import.meta.url);
const {chromium}=require("playwright");
const browser=await chromium.launch({channel:"chrome",headless:true});
const vendor=name=>fs.readFileSync(new URL("../bookmarklets/vendor/osis-"+name+".js",import.meta.url),"utf8");
const cut=(s,start,end)=>s.slice(s.indexOf(start),s.indexOf(end,s.indexOf(start)));
const kimi=vendor("kimi-rich-content"),glm=vendor("chatglm-activity"),ms=vendor("mistral-vibe");
const sample='<div>before</div><canvas id="c" width="200" height="80">WRONG_BROWSER</canvas><canvas id="d" width="60" height="40">WRONG_BROWSER</canvas><p>after</p><script>document.getElementById("c").getContext("2d").fillRect(8,6,24,6)</script>';
const errs=[],attempts=[];
try{
  const p=await browser.newPage({offline:true});
  p.on("pageerror",e=>errs.push(e.message));
  await p.route("**/*",route=>{
    if(route.request().url()==="https://fixture.invalid/")return route.fulfill({body:"<!doctype html><body><main></main>",contentType:"text/html"});
    attempts.push(route.request().url());return route.abort();
  });
  await p.goto("https://fixture.invalid/");
  const summary=await p.evaluate(async({source,reader,preview,glCode,msCode})=>{
    const escapeHtml=s=>s.replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;").replaceAll(">","&gt;");
    const paint=Function(preview+";return firstPaint")();
    const frames=await paint({source},{});
    const remote=await paint({source:source+"<script>fetch('/unused')</script>"},{});
    const works=[{key:"a",source,display_mode:"interactive",canvas_preview:{frames}},{key:"b",source,display_mode:"interactive"}];
    const data=document.createElement("script");
    data.id="kimi-rich-content";data.type="application/json";data.textContent=JSON.stringify({works});
    document.body.append(data);
    const gl=Function("escapeHtml","glmCode",glCode+";return [glmPreview,glmFrameActions]")(escapeHtml,()=>"");
    const staticPreview=Function("esc",msCode+";return staticPreview")(escapeHtml);
    const host=document.querySelector("main");
    host.innerHTML=works.map(w=>'<section class="osis-kimi-work"><iframe sandbox data-kimi-widget-static="'+w.key+'"></iframe><button data-kimi-widget-run="'+w.key+'">Run</button></section>').join("")+
      gl[0]("test",source)+staticPreview(source,"test");
    gl[1]();Function(reader+";offlineRuntime()")();
    return [frames.map(x=>[x.id,x.width,x.height]),remote.length,document.querySelectorAll("iframe").length];
  },{source:sample,preview:cut(kimi,"function canvasPixels(","function observeWidget("),
    reader:cut(kimi,"function offlineRuntime(","function finish(built, data)"),
    glCode:cut(glm,"function glmPreview(","function glmFrameActions(")+cut(glm,"function glmFrameActions(","\n}\n")+"\n}",
    msCode:cut(ms,"function staticPreview(","function codeSummary(")});
  assert.deepEqual(summary,[[["c",200,80]],0,4]);
  const frame=async sel=>(await p.locator(sel).elementHandle()).contentFrame();
  const body=async sel=>(await frame(sel)).locator("body").innerText();
  const first='[data-kimi-widget-static="a"]', second='[data-kimi-widget-static="b"]';
  const image=(await frame(first)).locator("img[data-osis-canvas=snapshot]");
  await image.waitFor({state:"visible"});
  assert.equal(await image.evaluate(n=>n.naturalWidth),200);
  assert.equal(await (await frame(first)).locator("[data-osis-canvas=run]").count(),1);
  assert.equal(await (await frame(second)).locator("[data-osis-canvas=run]").count(),2);
  for(const sel of [first,second,".glm-preview iframe",".osis-work-static-preview"]){
    const text=await body(sel);
    assert.match(text,/before[\s\S]*画布[\s\S]*after/);
    assert.doesNotMatch(text,/WRONG_BROWSER/);
  }
  for(const [button,sel] of [['[data-kimi-widget-run="a"]',".osis-kimi-work:first-child iframe"],["[data-glm-play]",".glm-preview iframe"]]){
    await p.locator(button).click();
    const f=await frame(sel);
    await f.locator("#c").waitFor({state:"attached"});
    assert.equal(await f.locator("#c").evaluate(n=>n.getContext("2d").getImageData(10,9,1,1).data[3]),255);
    assert.equal(await p.locator(sel).getAttribute("sandbox"),"allow-scripts");
  }
  assert.deepEqual(attempts,[]);assert.deepEqual(errs,[]);
  console.log("OK: mixed canvas, isolated render, actionable fallback, passive files, offline interaction.");
}finally{await browser.close()}
