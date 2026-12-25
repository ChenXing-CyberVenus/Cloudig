import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
import { visualModuleBytes } from "../../../src/ui/shared/conversation-renderer/visualize-module.mts";
import { installVisualizeHost } from "../../../src/ui/shared/conversation-renderer/visualize-host.mts";
import { prepareInteractiveHtml, unwrapWorkDocument } from "../../../src/ui/shared/conversation-renderer/interactive-document.mts";
import { openInteractiveWindow } from "../../../src/ui/shared/conversation-renderer/interactive-window.mts";
import { loadInteractiveDependencies, MissingWorkComponents } from "../../../src/ui/shared/conversation-renderer/interactive-dependencies.mts";
import { interactiveReactDocument } from "../../../src/ui/shared/conversation-renderer/interactive-react-document.mts";
import { INTERACTIVE_LIMITS, INTERACTIVE_PROTOCOL, readInteractiveState, saveInteractiveState, type InteractivePackage } from "../../../src/ui/shared/conversation-renderer/interactive-protocol.mts";

const bytes = (text: string) => new TextEncoder().encode(text).buffer;
test("a whole-document source fence is unwrapped only for the running HTML copy", async () => {
  const source = "```html\n<!doctype html><html><body>Original</body></html>\n```\n";
  assert.equal(unwrapWorkDocument(source), "<!doctype html><html><body>Original</body></html>");
  for (const value of ["Notes\n" + source, "```html\nJust prose\n```", "````html\n<html></html>\n```", "<p>```html</p>"]) assert.equal(unwrapWorkDocument(value), value);
  const dom = new JSDOM("<!doctype html>");
  const input: InteractivePackage = { protocol: INTERACTIVE_PROTOCOL, token: "wrapped", entry: "source.html", format: "html", theme: "dawn", state: {}, files: [{ path: "source.html", mime: "text/html", bytes: bytes(source) }] };
  const html = await prepareInteractiveHtml(input, dom.window.document, () => "blob:null/test");
  assert(html.includes("Original")); assert(!html.includes("```")); assert.equal(new TextDecoder().decode(input.files[0]!.bytes), source); dom.window.close();
});
test("captured dependency bytes take precedence over bundled aliases", async t => {
  const original = globalThis.fetch; let calls = 0;
  globalThis.fetch = (async () => { calls++; throw new Error("Unexpected dependency download"); }) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const alias = "https://cdnjs.cloudflare.com/ajax/libs/Chart.js/3.9.1/chart.min.js";
  const result = await loadInteractiveDependencies([{ path: "index.html", mime: "text/html", bytes: bytes(`<script src="${alias}"></script>`) },
    { path: "original-library.js", mime: "text/javascript", bytes: bytes("window.original=true"), aliases: [alias] }], new AbortController().signal, "https://cloudig.local/runtime/");
  assert.equal(calls, 0); assert.deepEqual(result.files, []);
});
function dialogDom(): JSDOM {
  const dom = new JSDOM("<!doctype html>", { url: "https://cloudig.local/index.html" });
  // JSDOM has no top-layer dialog implementation. These tests cover lifecycle,
  // not modal hit-testing; the real browser/EXE must prove the latter.
  Object.defineProperty(dom.window.HTMLDialogElement.prototype, "showModal", { value(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(dom.window.HTMLDialogElement.prototype, "close", { value(this: HTMLDialogElement) { this.open = false; } });
  return dom;
}

test("source/work tabs preserve a live work, including loading completion and failure retry", async () => {
  const dom=dialogDom(),abort=new AbortController();let reads=0;
  const work=openInteractiveWindow({document:dom.window.document,title:"Editor",entry:"index.html",stateKey:"source-tabs",theme:"dawn",language:"en",signal:abort.signal,
    readFiles:async()=>{reads++;return[{path:"index.html",mime:"text/html",bytes:bytes("<textarea>original</textarea>")}];}});
  const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
  const click=(name:string)=>[...work.element.querySelectorAll("button")].find(b=>b.textContent===name)!.click();
  try {
    await tick();const frame=work.element.querySelector("iframe")!, token=new URL(frame.src).hash.slice(1);
    const send=(kind:string,detail:unknown=null)=>dom.window.dispatchEvent(new dom.window.MessageEvent("message",{source:frame.contentWindow,origin:new URL(frame.src).origin,data:{protocol:INTERACTIVE_PROTOCOL,token,kind,detail}}));
    send("resize",{height:234,layout:"flow"});const height=work.element.style.getPropertyValue("--cloudig-window-height");
    click("Source");assert.equal(work.element.querySelector("iframe"),frame,"viewing source must not discard the author's JS heap");
    assert.equal(work.element.style.getPropertyValue("--cloudig-window-height"),height,"source view must not resize and reset an authored canvas");
    assert.equal(work.element.dataset["state"],"source");send("loaded");assert.equal(work.element.dataset["state"],"source","late load must not overwrite the selected tab");
    click("Work");await tick();assert.equal(work.element.querySelector("iframe"),frame);assert.equal(work.element.dataset["state"],"ready");
    click("Work");await tick();assert.equal(reads,1,"active Work is not an implicit reset button");assert.equal(work.element.querySelector("iframe"),frame);
    click("Source");send("error","Broken dependency");assert.equal(work.element.dataset["state"],"source");click("Work");await tick();assert.notEqual(work.element.querySelector("iframe"),frame,"failed mounts remain retryable");assert.equal(reads,2);
    work.close();assert.equal(dom.window.document.querySelector("iframe"),null);
  } finally {abort.abort();dom.window.close();}
});

test("work document navigation stays inside declared files and isolates each file's session state",async()=>{
  const dom=dialogDom(),abort=new AbortController(),document=dom.window.document;
  const work=openInteractiveWindow({document,title:"Report",entry:"report.md",format:"document",stateKey:"report-navigation",theme:"dawn",language:"en",signal:abort.signal,
    data:{research:{entry:"report.md",visuals:[{path:"visual.html",title:"Graph"},{path:"https://bad.test",title:"Not a file"}]}},
    readFiles:async()=>[{path:"report.md",mime:"text/markdown",bytes:bytes("Report")},{path:"visual.html",mime:"text/html",bytes:bytes("<p>Graph</p>")}]});
  const tick=()=>new Promise(resolve=>setTimeout(resolve,0));await tick();
  const send=(frame:HTMLIFrameElement,kind:string,detail:unknown)=>dom.window.dispatchEvent(new dom.window.MessageEvent("message",{source:frame.contentWindow,origin:new URL(frame.src).origin,data:{protocol:INTERACTIVE_PROTOCOL,token:new URL(frame.src).hash.slice(1),kind,detail}}));
  const original=document.querySelector("iframe")!;send(original,"state",{report:"kept"});send(original,"document","https://bad.test");assert.equal(document.querySelector("iframe"),original);
  send(original,"document","visual.html");await tick();const child=document.querySelector("iframe")!;assert.notEqual(child,original);assert.equal(document.querySelector("h2")!.textContent,"Graph");
  send(child,"state",{graph:"separate"});assert.equal(readInteractiveState("report-navigation")["report"],"kept");assert.equal(readInteractiveState("report-navigation\u0000visual.html")["graph"],"separate");
  [...document.querySelectorAll("button")].find(button=>button.textContent==="Back to document")!.click();await tick();assert.equal(document.querySelector("h2")!.textContent,"Report");
  assert.equal(document.querySelector("select")!.options.length,2);work.close();assert.equal(document.querySelector("iframe"),null);saveInteractiveState("report-navigation",{});saveInteractiveState("report-navigation\u0000visual.html",{});dom.window.close();
});

test("public website work bootstrap keeps an opaque sandbox and the same scoped channel lifecycle", async () => {
  const dom=dialogDom(),abort=new AbortController();
  const work=openInteractiveWindow({document:dom.window.document,title:'Public example',entry:'index.html',stateKey:'public',theme:'dawn',language:'en',signal:abort.signal,
    readFiles:async()=>[{path:'index.html',mime:'text/html',bytes:bytes('<p>Original</p>')}],frameUrl:'https://cloudig.local/runtime/interactive-frame.html',opaqueOrigin:true});
  await new Promise(resolve=>setTimeout(resolve,0));
  const frame=dom.window.document.querySelector('iframe')!,suppliedToken=new URL(frame.src).hash.slice(1);assert.equal(frame.getAttribute('sandbox'),'allow-scripts allow-downloads');assert(!frame.hasAttribute('srcdoc'));assert(suppliedToken);
  assert.equal(work.element.dataset['state'],'loading');
  dom.window.dispatchEvent(new dom.window.MessageEvent('message',{source:frame.contentWindow,origin:'null',data:{protocol:INTERACTIVE_PROTOCOL,token:suppliedToken,kind:'loaded'}}));
  assert.equal(work.element.dataset['state'],'ready');assert((work.element.querySelector('.cloudig-interactive-status') as HTMLElement).hidden);
  abort.abort();assert.equal(dom.window.document.querySelector('iframe'),null);dom.window.close();
});

test("opening indicator is theme-token driven, scoped to loading, and has reduced-motion fallback",async()=>{
  const css=await readFile('src/ui/shared/conversation-renderer/interactive-window.css','utf8');
  assert.match(css,/\[data-state="loading"\] \.cloudig-interactive-status::before/u);assert.match(css,/border-top-color:var\(--cloudig-accent\)/u);
  assert.match(css,/prefers-reduced-motion:reduce[\s\S]*animation:none/u);
});
test("running copy rewrites only owned resource paths and installs a session-only storage shim", async () => {
  const dom = new JSDOM("<!doctype html>");
  const input: InteractivePackage = { protocol: INTERACTIVE_PROTOCOL, token: "test", entry: "work/index.html", theme: "dawn", state: { draft: "kept <script> literal" }, files: [
    { path: "work/index.html", mime: "text/html", bytes: bytes('<!doctype html><title>Original</title><base href="https://bad.test"><p>Author words</p><img src="../photo.svg"><script src="main.js"></script>') },
    { path: "photo.svg", mime: "image/svg+xml", bytes: bytes("<svg/>") }, { path: "work/main.js", mime: "text/javascript", bytes: bytes("window.value=4") }
  ] };
  const original = new Uint8Array(input.files[0]!.bytes).slice(); let n = 0;
  const html = await prepareInteractiveHtml(input, dom.window.document, () => `blob:null/local-${++n}`);
  assert(html.includes('src="blob:null/local-2"')); assert(html.includes('src="blob:null/local-3"')); assert(!html.includes("<base"));
  assert(html.includes("Author words")); assert(html.includes("localStorage")); assert(html.includes("\\u003cscript>"));
  assert.deepEqual(new Uint8Array(input.files[0]!.bytes), original);
  dom.window.close();
});

test("unknown executable dependencies fail explicitly, never fetch a CDN behind the user's back", async () => {
  const dom = new JSDOM("<!doctype html>");
  const input: InteractivePackage = { protocol: INTERACTIVE_PROTOCOL, token: "test", entry: "index.html", theme: "dawn", state: {}, files: [{ path: "index.html", mime: "text/html", bytes: bytes('<script src="https://unbundled.test/lib.js"></script>') }] };
  await assert.rejects(() => prepareInteractiveHtml(input, dom.window.document, () => "blob:null/test"), /Dependency is not bundled/u); dom.window.close();
});

test("theme-aware work canvases match the host without overriding authored colours",async ()=>{
 const dom=new JSDOM('<!doctype html>');
 try{for(const theme of ['dawn','star-night']as const){const source='<style>body{background:#123456} :root{color-scheme:light dark}</style><p>Work</p>';
 const html=await prepareInteractiveHtml({protocol:INTERACTIVE_PROTOCOL,token:'scheme',entry:'index.html',theme,state:{},files:[{path:'index.html',mime:'text/html',bytes:bytes(source)}]},dom.window.document,()=> 'blob:local');
 assert(html.includes(':root[data-cloudig-theme="star-night"]{color-scheme:dark}'));assert(html.includes('body{background:#123456} :root{color-scheme:light dark}'));
 }}finally{dom.window.close();}
});

test("independent HTML keeps a light canvas for fixed dark ink; theme contracts still follow Cloudig",async ()=>{
 const dom=new JSDOM('<!doctype html>');
 try { for(const source of ['<div style="background:transparent;color:#333">Readable</div>', '<style>.label{color:#555}</style><span class="label">Readable</span>']) {
   const input:InteractivePackage={protocol:INTERACTIVE_PROTOCOL,token:'canvas',entry:'index.html',format:'html',theme:'star-night',state:{},files:[{path:'index.html',mime:'text/html',bytes:bytes(source)}]};
   const html=await prepareInteractiveHtml(input,dom.window.document,()=> 'blob:local');
   assert(html.includes('color-scheme: light;'));
   const parsed=new dom.window.DOMParser().parseFromString(html,'text/html');
   assert.equal(parsed.body.textContent?.trim(),'Readable');
   assert(source.includes('#333')?parsed.body.innerHTML.includes('color:#333'): [...parsed.querySelectorAll('style')].some(s=>s.textContent==='.label{color:#555}'));
   assert((await prepareInteractiveHtml({...input,source:'claude.ai_visualize'},dom.window.document,()=> 'blob:local')).includes(':root[data-cloudig-theme="star-night"]{color-scheme:dark}'));
   assert.equal(new TextDecoder().decode(input.files[0]!.bytes),source);
 }} finally {dom.window.close();}
});

test("session state is isolated, bounded, immutable to callers and not a disk record", () => {
  saveInteractiveState("work-one", { strokes: "one", __proto__: "not a property literal" }); saveInteractiveState("work-two", { strokes: "two" });
  const value = readInteractiveState("work-one") as Record<string,string>; value["strokes"] = "modified";
  assert.equal(readInteractiveState("work-one")["strokes"], "one"); assert.equal(readInteractiveState("work-two")["strokes"], "two");
  assert.throws(() => saveInteractiveState("work-one", { strokes: "x".repeat(INTERACTIVE_LIMITS.statePerWorkBytes) }), /full/u);
  assert.equal(readInteractiveState("work-one")["strokes"], "one"); assert.throws(() => saveInteractiveState("work-one", { strokes: 42 }), /Invalid/u);
  saveInteractiveState("work-one", {}); saveInteractiveState("work-two", {}); assert.deepEqual(readInteractiveState("work-one"), {});
});

test("closing during asynchronous file loading never starts a hidden work", async () => {
  const dom = dialogDom(), controller = new AbortController();
  let release: ((files: []) => void) | undefined, closed = 0;
  const opened = openInteractiveWindow({ document: dom.window.document, title: "Work", entry: "index.html", stateKey: "cancel", theme: "dawn", language: "en", signal: controller.signal,
    readFiles: () => new Promise(resolve => { release = resolve; }), onClose: () => closed++ });
  opened.close(); release?.([]); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(dom.window.document.querySelector("iframe,dialog"), null); assert.equal(closed, 1); opened.close(); assert.equal(closed, 1); dom.window.close();
});

test("the runtime only accepts messages from its own wrapper and destroys it on route cancellation", async () => {
  const dom = dialogDom(), controller = new AbortController();
  const opened = openInteractiveWindow({ document: dom.window.document, title: "Work", entry: "index.html", stateKey: "owned", theme: "star-night", language: "zh", signal: controller.signal,
    readFiles: async () => [{ path: "index.html", mime: "text/html", bytes: bytes("<p>Work</p>") }] });
  await new Promise(resolve => setTimeout(resolve, 0));
  const frame = opened.element.querySelector("iframe")!; assert(frame); assert.equal(frame.getAttribute("sandbox"), "allow-scripts allow-same-origin allow-downloads");
  assert.notEqual(new URL(frame.src).origin, new URL(dom.window.location.href).origin);
  const token = new URL(frame.src).hash.slice(1);
  dom.window.dispatchEvent(new dom.window.MessageEvent("message", { source: dom.window as unknown as Window, data: { protocol: INTERACTIVE_PROTOCOL, token, kind: "state", detail: { stolen: "no" } } }));
  assert.deepEqual(readInteractiveState("owned"), {});
  controller.abort(); assert.equal(dom.window.document.querySelector("iframe,dialog"), null); dom.window.close();
});

test("a work is refused when its frame endpoint would share the application origin", async () => {
  const dom = dialogDom(), controller = new AbortController();
  const opened = openInteractiveWindow({ document: dom.window.document, title: "Unsafe origin", entry: "index.html", stateKey: "same-origin", theme: "dawn", language: "en", signal: controller.signal,
    frameUrl: "https://cloudig.local/runtime/interactive-frame.html", readFiles: async () => [{ path: "index.html", mime: "text/html", bytes: bytes("<p>Work</p>") }] });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(opened.element.querySelector("iframe"), null); assert(opened.element.textContent!.includes("requires a separate origin")); opened.close(); dom.window.close();
});

test("author runtime diagnostics do not poison a loaded work or become reading text; mount errors remain visible", async () => {
 const dom=dialogDom(),abort=new AbortController();const w=openInteractiveWindow({document:dom.window.document,title:"Work",entry:"index.html",stateKey:"diagnostic",theme:"dawn",language:"en",signal:abort.signal,readFiles:async()=>[{path:"index.html",mime:"text/html",bytes:bytes("<p>Work</p>")}]});
 try{await new Promise(r=>setTimeout(r,0));const frame=w.element.querySelector("iframe")!,token=new URL(frame.src).hash.slice(1);
 const send=(kind:string,detail:unknown)=>dom.window.dispatchEvent(new dom.window.MessageEvent("message",{source:frame.contentWindow,origin:new URL(frame.src).origin,data:{protocol:INTERACTIVE_PROTOCOL,token,kind,detail}}));
 send("runtime-diagnostic","Authored exception");send("loaded",null);assert.equal(w.element.dataset["state"],"ready");assert.equal(w.element.dataset["runtimeDiagnostic"],"Authored exception");assert(!w.element.textContent!.includes("Authored exception"));
 send("error","Missing dependency");assert.equal(w.element.dataset["state"],"failed");assert(w.element.textContent!.includes("Missing dependency"));
 }finally{abort.abort();dom.window.close();}
});

test("inline Boxes enlarge and return without recreating their live iframe; collapse releases it", async () => {
  const dom = dialogDom(), controller = new AbortController(), parent = dom.window.document.createElement("section"); dom.window.document.body.append(parent);
  const opened = openInteractiveWindow({ document: dom.window.document, title: "Pulse", entry: "index.html", inlineParent: parent, stateKey: "inline", source: "claude.ai_visualize",
    workTrust: {level:"trusted", request:async()=>false,
      badge:()=>{const node=dom.window.document.createElement("button");node.className="work-trust-badge";return node;}},
    theme: "dawn", language: "en", signal: controller.signal, readFiles: async () => [{ path: "index.html", mime: "text/html", bytes: bytes("<p>0</p>") }] });
  await new Promise(resolve => setTimeout(resolve, 0));
  const frame = opened.element.querySelector("iframe")!, token = new URL(frame.src).hash.slice(1); assert(frame);
  const buttons = () => [...opened.element.querySelectorAll("button")];
  assert.equal(opened.element.parentElement, parent); assert(opened.element.classList.contains("cloudig-interactive-box"));
  const badges=()=>opened.element.querySelectorAll(".cloudig-interactive-header .work-trust-badge").length;
  assert.equal(badges(),0);
  const post = (detail: unknown) => dom.window.dispatchEvent(new dom.window.MessageEvent("message", { source: frame.contentWindow, origin:new URL(frame.src).origin, data: { protocol: INTERACTIVE_PROTOCOL, token, kind: "resize", detail } }));
  post(234); assert.equal(opened.element.style.getPropertyValue("--cloudig-inline-height"), "234px");
  post(10000); assert.equal(opened.element.style.getPropertyValue("--cloudig-inline-height"), "10000px");
  buttons().find(b => b.textContent === "Enlarge")!.click(); assert(!opened.element.classList.contains("cloudig-interactive-box"));
  assert.equal(badges(),1);
  assert.equal(opened.element.querySelector("iframe"), frame); post(400); assert.equal(opened.element.style.getPropertyValue("--cloudig-inline-height"), "10000px");
  buttons().find(b => b.getAttribute("aria-label") === "Back to conversation")!.click();
  assert(opened.element.classList.contains("cloudig-interactive-box")); assert.equal(opened.element.querySelector("iframe"), frame);
  assert.equal(badges(),0);
  buttons().find(b => b.textContent === "Enlarge")!.click();
  assert.equal(badges(),1);
  buttons().find(b => b.getAttribute("aria-label") === "Back to conversation")!.click();
  assert.equal(badges(),0);
  assert.equal(opened.element.querySelector("iframe"), frame);
  buttons().find(b => b.getAttribute("aria-label") === "Collapse work")!.click(); assert.equal(opened.element.querySelector("iframe"), null);
  assert(opened.element.querySelector<HTMLElement>(".cloudig-interactive-body")!.hidden);
  buttons().find(b => b.textContent === "Work")!.click(); await new Promise(resolve => setTimeout(resolve, 0));
  assert(opened.element.querySelector("iframe")); assert(buttons().some(b => b.getAttribute("aria-label") === "Collapse work"));
  controller.abort(); assert.equal(parent.childElementCount, 0); dom.window.close();
});

test("an offscreen light Box does not start and cannot start after route cancellation", async () => {
  const dom = dialogDom(), controller = new AbortController(), parent = dom.window.document.createElement("section");
  let observed = 0, disconnected = 0, reads = 0, notify: IntersectionObserverCallback | undefined;
  Object.defineProperty(dom.window, "IntersectionObserver", { value: class {
    constructor(callback: IntersectionObserverCallback) { notify = callback; }
    observe() { observed++; } disconnect() { disconnected++; }
  } });
  const opened = openInteractiveWindow({ document: dom.window.document, title: "Hidden", entry: "index.html", inlineParent: parent, stateKey: "hidden", theme: "dawn", language: "en", signal: controller.signal,
    readFiles: async () => { reads++; return []; } });
  assert.equal(observed, 1); assert.equal(reads, 0); assert.equal(opened.element.querySelector("iframe"), null);
  controller.abort(); notify?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver); await Promise.resolve();
  assert.equal(reads, 0); assert.equal(disconnected, 1); dom.window.close();
});

test("work-window inline frames use content height while normal inline Boxes retain their limit",async()=>{
 const dom=dialogDom(),abort=new AbortController(),parent=dom.window.document.createElement('div');dom.window.document.body.append(parent);
 const work=openInteractiveWindow({document:dom.window.document,title:'Window work',entry:'index.html',inlineParent:parent,flowHeight:true,stateKey:'flow',theme:'dawn',language:'en',signal:abort.signal,readFiles:async()=>[{path:'index.html',mime:'text/html',bytes:bytes('<canvas width="800" height="390"></canvas>')}]});
 try{await new Promise(resolve=>setTimeout(resolve,0));const frame=work.element.querySelector('iframe')!,token=new URL(frame.src).hash.slice(1);
 for(const height of [720,1300,480]){dom.window.dispatchEvent(new dom.window.MessageEvent('message',{source:frame.contentWindow,origin:new URL(frame.src).origin,data:{protocol:INTERACTIVE_PROTOCOL,token,kind:'resize',detail:height}}));assert.equal(work.element.style.getPropertyValue('--cloudig-inline-height'),`${height}px`);}
 const css=await readFile('src/ui/shared/conversation-renderer/interactive-window.css','utf8');assert.match(css,/height: var\(--cloudig-window-height,calc\(100dvh - 48px\)\)/u);assert.doesNotMatch(css,/height:\s*min\(960px/u);
 const dil=await readFile('src/ui/shared/conversation-renderer/dil-view.css','utf8');assert.match(dil,/\.cloudig-dil-window>\.cloudig-interactive-body/u);assert.doesNotMatch(dil,/\.cloudig-dil-window \.cloudig-interactive-body/u);
 }finally{abort.abort();dom.window.close();}
});

test("Visualize receives its native ramps and saved icon masks without changing authored artifact colors", async () => {
  const dom = new JSDOM("<!doctype html>"), source = '<svg><g class="c-purple"><rect width="40" height="20"/><text class="th">Title</text></g></svg><i class="ti ti-heart"></i>';
  const input: InteractivePackage = { protocol: INTERACTIVE_PROTOCOL, token: "icons", entry: "index.html", source: "claude.ai_visualize", theme: "star-night", state: {}, icons: [{ name: "heart", path: "icons/heart.svg" }], files: [
    { path: "index.html", mime: "text/html", bytes: bytes(source) }, { path: "icons/heart.svg", mime: "image/svg+xml", bytes: bytes("<svg/>") }
  ] };
  let n = 0; const html = await prepareInteractiveHtml(input, dom.window.document, () => `blob:work/icon-${++n}`), parsed = new JSDOM(html);
  assert(parsed.window.document.querySelector("style")!.textContent!.includes("--node-fill:#3C3489"));
  assert.equal(parsed.window.document.querySelector<HTMLElement>(".ti")!.style.maskImage, 'url("blob:work/icon-2")');
  assert.equal(new TextDecoder().decode(input.files[0]!.bytes), source);
  const artifact = await prepareInteractiveHtml({ ...input, source: "claude.ai_artifact" }, dom.window.document, () => "blob:work/plain");
  assert(!artifact.includes("--node-fill")); parsed.window.close(); dom.window.close();
});

test("Visualize dynamic cloud icons keep their saved mask after every slider draw", async () => {
  const host = new JSDOM("<!doctype html>"), source = `<input id="clouds" type="range" min="0" max="12" value="5" oninput="draw(this.value)"><span id="count"></span><div id="sky"></div><script>function draw(v){count.textContent=v;sky.innerHTML=Number(v)?'<i class="ti ti-cloud"></i>'.repeat(Number(v)):'None'}draw(5)</script>`;
  const input: InteractivePackage = { protocol: INTERACTIVE_PROTOCOL, token: "clouds", entry: "index.html", source: "claude.ai_visualize", theme: "dawn", state: {}, icons: [{ name: "cloud", path: "cloud.svg" }], files: [{ path: "index.html", mime: "text/html", bytes: bytes(source) }, { path: "cloud.svg", mime: "image/svg+xml", bytes: bytes("<svg/>") }] };
  let n = 0; const html = await prepareInteractiveHtml(input, host.window.document, () => `blob:work/icon-${++n}`), dom = new JSDOM(html, { runScripts: "dangerously", url: "https://cloudig-work.invalid", beforeParse(window) { Object.assign(window, { fetch: globalThis.fetch }); } });
  const check = (number: number) => { const range = dom.window.document.querySelector<HTMLInputElement>("input")!; range.value = String(number); range.dispatchEvent(new dom.window.Event("input")); assert.equal(dom.window.document.querySelectorAll(".ti-cloud").length, number); for (const icon of dom.window.document.querySelectorAll(".ti-cloud")) assert.equal(dom.window.getComputedStyle(icon).maskImage, 'url("blob:work/icon-2")'); };
  assert(html.includes("--text-accent:#534AB7")); check(5); check(0); check(12); assert.equal(new TextDecoder().decode(input.files[0]!.bytes), source); dom.window.close(); host.window.close();
});

test("all authored works receive a lowest-priority host scroll fallback without deleting author CSS", async () => {
  const host = new JSDOM("<!doctype html>"), original = '<style>@layer author{.custom::-webkit-scrollbar{width:19px}.custom::-webkit-scrollbar-thumb{background:red}}</style><div class="custom">Original</div>';
  const input: InteractivePackage = { protocol: INTERACTIVE_PROTOCOL, token: "scroll", entry: "index.html", theme: "star-night", state: {}, scrollCss: ':root{--cloudig-scroll-idle:#3b383c}[data-scroll-region]::-webkit-scrollbar{width:8px}', files: [{ path: "index.html", mime: "text/html", bytes: bytes(original) }] };
  const html = await prepareInteractiveHtml(input, host.window.document, () => "blob:work/test"), result = new JSDOM(html);
  const styles = [...result.window.document.querySelectorAll("style")]; assert.match(styles[0]!.textContent!, /@layer cloudig-work-scroll-default/u); assert(styles[0]!.textContent!.includes(":where(*)::-webkit-scrollbar")); assert(styles.findIndex(s=>s.textContent?.includes("width:19px"))>0); assert(!styles[0]!.textContent!.includes("!important"));
  assert(html.includes('"scrollRegions":true')); assert.equal(new TextDecoder().decode(input.files[0]!.bytes), original); result.window.close(); host.window.close();
});

test("known UMD libraries load only from the local runtime and retain their exact source aliases", async () => {
  const originalFetch = globalThis.fetch, requests: string[] = [];
  globalThis.fetch = async request => { requests.push(String(request)); return new Response("/* pinned local library */"); };
  try {
    const result = await loadInteractiveDependencies([{ path: "index.html", mime: "text/html", bytes: bytes('<script src="https://cdnjs.cloudflare.com/ajax/libs/react/18.3.1/umd/react.production.min.js"></script><script src="https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.3.1/umd/react-dom.production.min.js"></script>') }], new AbortController().signal, "https://cloudig.local/runtime/dependencies/");
    assert.equal(result.files.length, 2); assert.equal(result.fontCss, "");
    assert(requests.every(url => url.startsWith("https://cloudig.local/runtime/dependencies/libraries/")));
    const dom = new JSDOM("<!doctype html>"); let i = 0;
    const input: InteractivePackage = { protocol: INTERACTIVE_PROTOCOL, token: "umd", entry: "index.html", theme: "dawn", state: {}, files: [
      { path: "index.html", mime: "text/html", bytes: bytes('<script src="https://cdnjs.cloudflare.com/ajax/libs/react/18.3.1/umd/react.production.min.js"></script><script>document.body.dataset.ready="yes"</script>') }, ...result.files] };
    const html = await prepareInteractiveHtml(input, dom.window.document, () => `blob:work/lib-${++i}`);
    assert(html.includes('src="blob:work/lib-2"')); assert(!html.includes('src="https://cdnjs.cloudflare.com')); dom.window.close();
  } finally { globalThis.fetch = originalFetch; }
});

test("unused work dependencies are not loaded and a missing bundled dependency is explicit", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("unexpected request"); };
  try {
    assert.deepEqual(await loadInteractiveDependencies([{ path: "index.html", mime: "text/html", bytes: bytes("<p>Plain</p>") }], new AbortController().signal, "https://cloudig.local/runtime/dependencies/"), { files: [], fontCss: "" });
    globalThis.fetch = async () => new Response("", { status: 404 });
    await assert.rejects(loadInteractiveDependencies([{ path: "index.html", mime: "text/html", bytes: bytes('<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>') }], new AbortController().signal, "https://cloudig.local/runtime/dependencies/"), /three 0.128.0/u);
  } finally { globalThis.fetch = originalFetch; }
});

test("the React running shell keeps JSX as literal source data and requires local compiler/styles", async () => {
  const source = 'export default function Test(){return <p>{"</script><script>oops</script>"}</p>}';
  const dom = new JSDOM(interactiveReactDocument(source, "caiyun.jsx"));
  assert.equal(JSON.parse(dom.window.document.querySelector("#cloudig-react-input")!.textContent!).source, source);
  assert.equal(dom.window.document.querySelectorAll("script").length, 4);
  const input: InteractivePackage = { protocol: INTERACTIVE_PROTOCOL, token: "jsx", entry: "main.jsx", format: "react", theme: "dawn", state: {}, files: [
    { path: "main.jsx", mime: "text/jsx", bytes: bytes(source) },
    { path: "runtime.js", mime: "text/javascript", bytes: bytes("/* runtime */"), aliases: ["cloudig-runtime:react"] },
    { path: "tailwind.js", mime: "text/javascript", bytes: bytes("/* styles */"), aliases: ["cloudig-runtime:tailwind"] }
  ] };
  let n = 0; const html = await prepareInteractiveHtml(input, dom.window.document, () => `blob:work/jsx-${++n}`);
  assert(html.includes('src="blob:work/jsx-2"')); assert(html.includes('src="blob:work/jsx-3"'));
  assert(html.includes("cloudig-react-root")); assert.equal(new TextDecoder().decode(input.files[0]!.bytes), source); dom.window.close();
});

test("only OpenAI visualization fragments get the local host and icon bridge; source bytes stay original",async ()=>{
  const dom=new JSDOM("<!doctype html>");
  const code='<i data-lucide="sun"></i><script>document.title="source"</script>';
  const input:InteractivePackage={protocol:INTERACTIVE_PROTOCOL,token:"test",state:{},entry:"ab.html",theme:"star-night",format:"html",
    data:{widgetState:{title:"</script><script>not executable</script>"}},
    files:[{path:"ab.html",mime:"text/html",bytes:bytes(code)},{path:"icon.js",aliases:["cloudig-runtime:lucide"],mime:"text/javascript",bytes:bytes("/*fixture*/")}]};
  for(const source of ["codex_visualize","chatgpt.com_visualize","claude.ai_visualize","example_html"]){
    const html=await prepareInteractiveHtml({...input,source},dom.window.document,()=>"blob:local-icons");
    const active=source.startsWith("codex")||source.startsWith("chatgpt");
    assert.equal(html.includes("cloudig.openai.widget-state"),active);
    assert.equal(html.includes("cloudig-visualize"),active);
    assert.equal(html.includes('src="blob:local-icons"'),active);
    assert(!html.includes("<script>not executable"));
    assert.equal(new TextDecoder().decode(input.files[0]!.bytes),code);
  }
  dom.window.close();
});

test("visualizations bind local tabs once, sync theme, and retain only local session state",async()=>{
  const markup='<div role="tablist" class="nav nav-pills"><button id="a" role="tab" aria-controls="p">a</button><button id="b" role="tab" aria-controls="q">b</button></div><div id="p"></div><div id="q" hidden></div>';
  const dom=new JSDOM(markup,{url:"https://work.invalid",runScripts:"outside-only"});
  const w=dom.window; w.structuredClone=structuredClone;
  w.eval("("+installVisualizeHost.toString()+")({page:2},'en')");
  await new Promise<void>(done=>w.addEventListener("load",()=>done(),{once:true}));
  const api=w["openai"];
  assert.equal(api.widgetState.page,2);
  api.widgetState.page=3;assert.equal(api.widgetState.page,2);
  assert.equal(w.localStorage.length,0);
  w.document.querySelector("button#b")!.dispatchEvent(new w.MouseEvent("click",{bubbles:true}));
  assert(w.document.querySelector("#p[hidden]"));assert(w.document.querySelector("#q:not([hidden])"));
  let writes=0;w.addEventListener("openai:set_globals",(e:Event)=>{if((e as CustomEvent).detail.globals.widgetState)writes++});
  await api.setWidgetState({page:9});await api.setWidgetState({page:9});assert.equal(writes,1);
  w.document.documentElement.dataset["cloudigTheme"]="star-night";await Promise.resolve();
  assert.equal(api.theme,"dark");assert.equal(w.document.documentElement.dataset["theme"],"dark");
  assert.equal(api.widgetState.page,9);assert.equal(api.sendFollowUpMessage,undefined);
  w.close();
});

test("an imported module can identify its original release directory without touching string literals or unrelated HTML",()=>{
  const src="const note='import.meta.url'; export const url=new URL(import.meta.url);";
  const address="https://cdn.example.org/widgets/3.2.1/clock.js";
  const file={path:"clock.js",mime:"text/javascript",bytes:bytes(src),aliases:[address]};
  assert.equal(visualModuleBytes(file),"const note='import.meta.url'; export const url=new URL("+JSON.stringify(address)+");");
  for(const aliases of [[],[address,address+"?v=2"],["file:///private.js"]])assert.equal(visualModuleBytes({...file,aliases}),file.bytes);
  assert.equal(visualModuleBytes({...file,mime:"text/html"}),file.bytes);
  assert.equal(new TextDecoder().decode(file.bytes),src);
});

test("only a trusted visible Box starts automatically, Standard requires consent and Untrusted stays source-only",async()=>{
  for(const level of ["standard","trusted","untrusted"] as const){
    const dom=dialogDom(),abort=new AbortController(),document=dom.window.document;
    let requested=0,loaded=0,approve=false;
    try{
      const view=openInteractiveWindow({document,inlineParent:document.body,entry:"main.html",stateKey:"consent",theme:"dawn",language:"en",signal:abort.signal,title:"Sample",
        workTrust:{level,badge:()=>document.createElement("button"),request:async()=>{requested++;return approve}},
        readFiles:async()=>[{path:"main.html",mime:"text/html",bytes:bytes("<b>test</b>")}],
        dependencies:async()=>{loaded++;return {files:[]}}});
      const settle=()=>new Promise(resolve=>setTimeout(resolve,8));
      await settle();
      assert.equal(requested,0);
      if (level==="trusted") {
        assert.equal(loaded,1);
        const frame=view.element.querySelector("iframe");
        assert(frame?.hasAttribute("sandbox"));
        assert.equal(view.element.querySelector("[data-work-run]"),null);
        abort.abort();assert.equal(document.querySelector("iframe"),null);
        continue;
      }
      assert.equal(view.element.dataset["state"],"paused");assert.equal(loaded,0);
      if(level==="untrusted"){
        assert.equal(view.element.querySelector("[data-work-run]"),null);
        const why=view.element.querySelector<HTMLButtonElement>("[data-work-restriction]")!;
        const reason=view.element.querySelector<HTMLElement>(".cloudig-restriction-reason")!;
        assert(reason.hidden);why.click();assert(!reason.hidden);
        assert.equal(why.getAttribute("aria-expanded"),"true");
        assert.match(reason.textContent!,/file is untrusted/u);
        why.click();assert(reason.hidden);
        view.element.querySelector<HTMLButtonElement>("[data-work-source]")!.click();
      }else view.element.querySelector<HTMLButtonElement>("[data-work-run]")!.click();
      await settle();
      assert.equal(requested,level==="untrusted"?0:1);assert.equal(loaded,0);
      assert.equal(view.element.querySelector("iframe"),null);
      if(level==="untrusted")assert.equal(view.element.dataset["state"],"source");
      approve=true;view.element.querySelector<HTMLButtonElement>(".cloudig-interactive-toolbar button")!.click();await settle();
      assert.equal(loaded,level==="untrusted"?0:1);
      assert.equal(!!view.element.querySelector("iframe"),level!=="untrusted");
      abort.abort();assert.equal(document.querySelector("iframe"),null);
    }finally{abort.abort();dom.window.close()}
  }
});


test("a trusted work still waits for an explicit choice before fetching missing components",async()=>{
  const dom=dialogDom(),abort=new AbortController(),document=dom.window.document;
  const missing=new MissingWorkComponents([{url:"https://cloudig.local/runtime/optional/demo/widget.js",label:"Widget",bytes:32}]);
  const deliveries:boolean[]=[];
  missing.install=async(_signal,_progress,session=false)=>{deliveries.push(session);};
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  try {
    const view=openInteractiveWindow({document,inlineParent:document.body,entry:"main.html",title:"Autoplay",
      theme:"star-night",language:"en",stateKey:"trusted-missing",signal:abort.signal,
      workTrust:{level:"trusted",badge:()=>document.createElement("button"),request:async()=>assert.fail("unexpected execution prompt")},
      readFiles:async()=>[{path:"main.html",mime:"text/html",bytes:bytes("<b>Trusted</b>")}],
      dependencies:async()=>{if(!deliveries.length)throw missing;return {files:[]};}});
    await settle();
    assert.equal(view.element.dataset["state"],"optional");
    assert.equal(view.element.querySelector("iframe"),null);
    assert.deepEqual(deliveries,[]);
    view.element.querySelector<HTMLButtonElement>("[data-delivery=session]")!.click();
    await settle();
    assert.deepEqual(deliveries,[true]);
    assert(view.element.querySelector("iframe")?.hasAttribute("sandbox"));
  }finally{abort.abort();dom.window.close();}
});

test("an exact personal library is read locally, respects disable and never outranks original work bytes",async()=>{
  const locationDescriptor=Object.getOwnPropertyDescriptor(globalThis,"location");
  const priorFetch=globalThis.fetch;
  const address="https://example.org/charts.js";
  let enabled=true,reads=0;
  const load=(source:string,embedded=false)=>loadInteractiveDependencies([
    {path:"index.html",mime:"text/html",bytes:bytes(source)},
    ...(embedded?[{path:"charts.js",mime:"text/javascript",bytes:bytes("/* original */"),aliases:[address]}]:[])
  ],new AbortController().signal,"https://cloudig.local/runtime/dependencies/");
  try{
    Object.defineProperty(globalThis,"location",{value:{origin:"https://cloudig.local"},configurable:true});
    globalThis.fetch=async request=>{
      if(String(request)==="https://cloudig.local/runtime/optional/catalog")return Response.json({
        disabled:[],libraries:[{id:"personal-7",delivery:"personal",name:"Charts",enabled,files:[{file:"content",mime:"text/javascript",bytes:12,aliases:[address]}]}]
      });
      assert.equal(String(request),"https://cloudig.local/runtime/optional/personal-7/content");
      reads++;return new Response("/* local */");
    };
    const tag='<script src="'+address+'"></script>';
    assert.equal((await load(tag)).files[0]!.aliases?.[0],address);
    enabled=false;
    await assert.rejects(load(tag),/Charts/);
    assert.equal((await load(tag,true)).files.length,0);
    assert.equal((await load("<p>"+address+"</p>")).files.length,0);
    assert.equal((await load(tag.replace("charts.js","charts.js?v=next"))).files.length,0);
    assert.equal(reads,1);
  }finally{
    globalThis.fetch=priorFetch;
    if(locationDescriptor)Object.defineProperty(globalThis,"location",locationDescriptor);
    else Reflect.deleteProperty(globalThis,"location");
  }
});

test("simultaneous desktop works use independent origins and reject messages with the wrong origin",async()=>{
  const dom=dialogDom(),abort=new AbortController();
  try{
    const make=(key:string)=>openInteractiveWindow({document:dom.window.document,entry:"index.html",title:key,theme:"star-night",stateKey:key,language:"en",signal:abort.signal,
      readFiles:async()=>[{path:"index.html",mime:"text/html",bytes:bytes("<p>demo</p>")}]});
    const a=make("one"),b=make("two");
    await new Promise(resolve=>setTimeout(resolve,10));
    const frame=a.element.querySelector("iframe")!,origin=new URL(frame.src);
    const other=new URL(b.element.querySelector("iframe")!.src);
    assert.notEqual(origin.origin,other.origin);
    const send=(from:string)=>dom.window.dispatchEvent(new dom.window.MessageEvent("message",{source:frame.contentWindow,origin:from,data:{protocol:INTERACTIVE_PROTOCOL,kind:"loaded",token:origin.hash.slice(1)}}));
    send(other.origin);assert.equal(a.element.dataset["state"],"loading");
    send(origin.origin);assert.equal(a.element.dataset["state"],"ready");
    assert.equal(b.element.dataset["state"],"loading");
  }finally{abort.abort();dom.window.close()}
});

test("a plain Markdown document has no work runtime, dependency request or script consent; applications still require trust",async()=>{
  const dom=dialogDom(),abort=new AbortController(),document=dom.window.document;
  let requests=0,dependencies=0;
  try{
    for(const level of ["untrusted","standard","trusted"] as const){
      const work=openInteractiveWindow({document,title:"Draft",entry:"draft.md",format:"document",stateKey:"draft",theme:"dawn",language:"en",
        inlineParent:document.body,signal:abort.signal,workTrust:{level,request:async()=>{requests++;return false},badge:()=>document.createElement("button")},
        renderPaper:value=>{const p=document.createElement("p");p.textContent=value;return p},
        dependencies:async()=>{dependencies++;return{files:[]}},
        readFiles:async()=>[{path:"draft.md",mime:"text/plain",bytes:new TextEncoder().encode("# Read me").buffer}]});
      await new Promise(resolve=>setTimeout(resolve,0));
      assert.equal(work.element.dataset["state"],"ready");
      assert.equal(work.element.querySelector(".cloudig-paper-clip")?.textContent,"# Read me");
      assert(!work.element.querySelector("iframe,[data-work-run]"));
      work.close();
    }
    const app=openInteractiveWindow({document,title:"Program",entry:"draft.md",format:"html",stateKey:"program",theme:"dawn",language:"en",
      inlineParent:document.body,signal:abort.signal,workTrust:{level:"untrusted",request:async()=>false,badge:()=>document.createElement("button")},
      renderPaper:()=>document.createElement("section"),readFiles:async()=>[{path:"draft.md",mime:"text/html",bytes:new ArrayBuffer(1)}]});
    await new Promise(resolve=>setTimeout(resolve,0));
    assert.equal(app.element.dataset["state"],"paused");
    assert.equal(app.element.querySelector("iframe,.cloudig-paper-clip"),null);
    assert.equal(requests+dependencies,0);
  }finally{abort.abort();dom.window.close()}
});
