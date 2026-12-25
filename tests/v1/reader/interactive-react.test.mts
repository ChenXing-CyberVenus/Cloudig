import assert from "node:assert/strict";
import test from "node:test";
import manifest from "../../../src/ui/runtime-dependencies/manifest.json" with { type:"json" };
import { clearInteractiveAssets } from "../../../src/ui/shared/conversation-renderer/interactive-assets.mts";
import { loadInteractiveDependencies } from "../../../src/ui/shared/conversation-renderer/interactive-dependencies.mts";
import { JSDOM, VirtualConsole } from "jsdom";
// @ts-expect-error build tooling is JavaScript, not the product type surface.
import { analyzeReactWorkBundle } from "../../../scripts/build-v1-work-dependencies.mjs";

test("isolated JSX compiler renders React state and actual Lucide exports without changing the source", async () => {
  const built = await analyzeReactWorkBundle(process.cwd());
  const code = built.outputFiles.find((file: {path:string}) => file.path.endsWith("react-work.js"))!.text;
  const errors: unknown[] = [], console = new VirtualConsole(); console.on("jsdomError", error => errors.push(error));
  const dom = new JSDOM('<!doctype html><div id="cloudig-react-root"></div>', { url: "https://cloudig-work.invalid/runtime/interactive-frame.html", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: console });
  const source = `import {useState} from "react";
    import {Cloud} from "lucide-react";
    import {motion} from "framer-motion";
    import {Canvas,useFrame} from "@react-three/fiber";
    import {OrbitControls} from "@react-three/drei";
    import {Vector3} from "three";
    export default function Counter(){
      const [n,set]=useState(0);
      if (!Canvas || !OrbitControls || !useFrame || !motion.div) throw Error("incomplete runtime");
      return <button onClick={()=>set(n+new Vector3(0,1,0).length())}><Cloud/><span>{n}</span></button>
    }`;
  try {
    const library = dom.window.document.createElement("script"); library.textContent = code; dom.window.document.body.append(library);
    const catalog=manifest.bundles.find(b=>b.file==="react-work.js")!;
    const moduleNames=(dom.window as unknown as {CloudigReactWork:{availableModules:string[]}}).CloudigReactWork.availableModules;
    assert.deepEqual([...moduleNames].sort(),catalog.modules.map(entry=>entry.name).sort());
    (dom.window as unknown as { CloudigReactWork: { mount: (source: string, filename: string) => void } }).CloudigReactWork.mount(source, "counter.jsx");
    for (let n = 0; n < 20 && !dom.window.document.querySelector("button"); n++) await new Promise(resolve => setTimeout(resolve, 10));
    const button = dom.window.document.querySelector("button")!; assert(button); assert(button.querySelector("svg")); assert.equal(button.textContent, "0");
    button.click(); await new Promise(resolve => setTimeout(resolve, 10)); assert.equal(button.textContent, "1");
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

test("saved React projects resolve local modules, strip type-only imports and keep routing inside the work", async () => {
  const built=await analyzeReactWorkBundle(process.cwd()), code=built.outputFiles.find((f:{path:string})=>f.path.endsWith("react-work.js"))!.text;
  const errors:unknown[]=[], log=new VirtualConsole();log.on("jsdomError",e=>errors.push(e));
  const dom=new JSDOM('<div id="root"></div>',{url:"https://cloudig-work.invalid/frame",runScripts:"dangerously",pretendToBeVisual:true,virtualConsole:log});
  try{
    Object.assign(dom.window,{TextEncoder,TextDecoder});
    const script=dom.window.document.createElement("script");script.textContent=code;dom.window.document.body.append(script);
    const files=[{path:"src/main.tsx",source:'import React from "react";import{createRoot}from"react-dom/client";import{BrowserRouter,Link,Routes,Route}from"react-router";import App from"@/App";createRoot(document.getElementById("root")!).render(<BrowserRouter><Link to="/second">Next</Link><Routes><Route path="/" element={<App/>}/><Route path="/second" element={<p>Second</p>}/></Routes></BrowserRouter>);'},
      {path:"src/App.tsx",source:'import type {Server} from "../missing-server";export default function App(){return <p>{import.meta.env.MODE}</p>}'}].map(f=>({...f,url:"blob:"+f.path}));
    (dom.window as any).CloudigReactWork.mountProject(files,"src/main.tsx");
    for(let n=0;n<30&&!dom.window.document.querySelector("a");n++)await new Promise(r=>setTimeout(r,10));
    assert.match(dom.window.document.body.textContent!,/production/);
    dom.window.document.querySelector<HTMLAnchorElement>("a")!.click();await new Promise(r=>setTimeout(r,30));assert.match(dom.window.document.body.textContent!,/Second/);assert.equal(dom.window.location.pathname,"/frame");assert.deepEqual(errors,[]);
  }finally{dom.window.close()}
});

test("library catalog resolves both HTML and JSX from local bytes and preserves captured aliases",async()=>{
  const previous=globalThis.fetch,signal=new AbortController().signal,base="https://cloudig.local/runtime/dependencies/";
  const requests:string[]=[];
  clearInteractiveAssets();
  globalThis.fetch=async input=>{requests.push(String(input));return new Response("local")};
  const file=(source:string)=>({path:"index.html",mime:"text/html",bytes:new TextEncoder().encode(source).buffer});
  try{
    const pinned=manifest.libraries.filter(lib=>lib.react_global);
    assert.equal(pinned.length,7);
    const aliases=pinned.map(l=>l.aliases[0]!);
    const html=aliases.map(alias=>'<script src="'+alias+'"></script>').join("");
    const resolved=await loadInteractiveDependencies([file(html)],signal,base);
    for(const alias of aliases)assert(resolved.files.some(f=>f.aliases?.includes(alias)),alias);
    const saved={path:"original.js",mime:"text/javascript",aliases:[aliases[0]!],bytes:new ArrayBuffer(5)};
    const withOriginal=await loadInteractiveDependencies([file(html),saved],signal,base);
    assert(!withOriginal.files.some(f=>f.aliases?.includes(aliases[0]!)));
    const react=await loadInteractiveDependencies([file(pinned.map(lib=>'import x from "'+lib.package+'"').join("\n"))],signal,base,"react");
    for(const lib of pinned)assert(react.files.some(f=>f.aliases?.includes("cloudig-runtime:module/"+lib.package+"/"+lib.react_global)));
    const unrelated="https://cdn.jsdelivr.net/npm/gsap@0.0.1/dist/gsap.min.js";
    const unknown=await loadInteractiveDependencies([file('<script src="'+unrelated+'"></script>')],signal,base);
    assert(!unknown.files.some(f=>f.aliases?.includes(unrelated)));
    assert(requests.every(url=>url.startsWith(base)));
  }finally{globalThis.fetch=previous;clearInteractiveAssets()}
});
