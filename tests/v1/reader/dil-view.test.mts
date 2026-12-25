import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { renderDilView, type DilContexts, type DilViewOptions } from "../../../src/ui/shared/conversation-renderer/dil-view.mts";
import { DIL_SOURCE_FORMAT, DIL_VIEW_FORMAT } from "../../../src/core/records/dil-program.mts";
import type { JsonObject } from "../../../src/core/contracts/types.mts";

const code=`DIL.render(__dil.jsx(()=>{const [score,setScore]=DIL.useState(62,{key:"score"});const [open,setOpen]=DIL.useState(false,{key:"open"});return __dil.jsx(__dil.Fragment,null,
 __dil.jsx("box",null,__dil.jsx("text",null,score),__dil.jsx("slider",{value:score,min:0,max:100,onChange:setScore})),
 __dil.jsx("box",null,__dil.jsx("text",null,score*score),__dil.jsx("input",{value:String(score),onChange:s=>setScore(Number(s))})),
 __dil.jsx("box",null,__dil.jsx("popover",{open},__dil.jsx("popover-trigger",{onClick:()=>setOpen(!open)},"Details"),__dil.jsx("popover-content",null,"Hidden content")))
 );}));`;
const pause=()=>new Promise<void>(resolve=>setImmediate(resolve));
test("DIL citations and standalone favicons use saved icons without changing labels or borrowing sibling hosts",async()=>{
 const program='DIL.render(__dil.jsx("box",null,__dil.jsx(Cite,{__resolutionId:"c"}),__dil.jsx("favicon",{url:"https://news.example.org/more"})));';
 for(const legacy of [true,false]){
  const s=setup(program,{...(!legacy?{site_icons:{"news.example.org":"assets/saved","example.org":"assets/inactive","bad.example.org":"https://bad.example.org"}}:{}),
   app_data:{opGenui:{componentResults:{c:{state:{active_index:1,items:[{url:"https://example.org/",title:"Home"},{url:"https://news.example.org/article?q=1",source_label:"News"},{url:"https://bad.example.org",source_label:"Other"}]}}}}}});
  try{
   const image=s.options.image;
   Object.assign(s.options,{image:(path:string,alt:string)=>{
     const holder=s.document.createElement("span");
     queueMicrotask(()=>holder.append(image(path,alt)));
     return holder;
   }});
   const root=s.mount(0);await pause();
   assert.deepEqual([...root.querySelectorAll("a")].map(a=>a.textContent),["Home","News","Other"]);
   assert.equal(root.querySelector<HTMLAnchorElement>("a:nth-child(2)")?.href,"https://news.example.org/article?q=1");
   assert.deepEqual([...root.querySelectorAll("img")].map(i=>i.dataset["path"]),legacy?[]:["assets/saved","assets/saved"]);
   assert.equal(root.querySelectorAll("a:nth-child(2) img").length,legacy?0:1);
  }finally{s.close();}
 }
});
test("native image ratios belong to the gallery viewport, not a second outer card",async()=>{
 const s=setup('DIL.render(__dil.jsx("AsyncImageGroup",{aspectRatio:"5:4"}));');
 try{const root=s.mount(0);await pause();const gallery=root.querySelector<HTMLElement>('.cloudig-dil-gallery')!;assert(gallery);assert.equal(gallery.style.aspectRatio,'');assert.equal(gallery.style.getPropertyValue('--cloudig-image-ratio'),'5 / 4');assert.equal(gallery.dataset['imageRatio'],'true');}finally{s.close();}
});
test("group slots retain their own source and title even when two share a preview or page", async()=>{
 const items=[{title:"First",url:"https://example.org/a",content_url:"photo"},{title:"Second",url:"https://example.org/a",content_url:"other"},{title:"Third",url:"https://example.org/b",content_url:"photo"},{title:"Fourth",url:"https://example.org/c",content_url:"last"}];
 for(const legacy of [false,true]){
  const s=setup('DIL.render(__dil.jsx("AsyncImageGroup",{__resolutionId:"component"}));',{
   app_data:{opGenui:{componentResults:{component:{state:{images:items}}}}},
   source_links:{photo:"a",other:"b",last:"c","https://example.org/a":"bad"},
   ...(!legacy?{image_groups:{component:["a","b","a","c"]}}:{})
  });
  try{
   const root=s.mount(0);await pause();
   const tiles=[...root.querySelectorAll<HTMLButtonElement>(".cloudig-gallery-tile")];
   assert.equal(root.querySelector(".cloudig-box-images")?.getAttribute("data-image-count"),"4");
   assert.deepEqual(tiles.map(b=>b.querySelector("img")?.dataset["path"]),["a","b","a"]);
   tiles[2]!.click();
   const modal=root.querySelector<HTMLDialogElement>("dialog")!;
   assert.ok(modal.open);
   assert.equal(modal.querySelector("a")?.textContent,"Third");
   assert.equal(modal.querySelector("a")?.href,"https://example.org/b");
   modal.dispatchEvent(new s.dom.window.KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true}));
   assert.equal(modal.querySelector("img")?.dataset["path"],"c");
   modal.querySelector<HTMLButtonElement>('[aria-label="Next image"]')!.click();
   assert.equal(modal.querySelector("img")?.alt,"First");
   s.controller.abort();assert.equal(modal.open,false);
  }finally{s.close();}
 }
});
function setup(program=code,extra:JsonObject={}){
  const dom=new JSDOM("<!doctype html>",{url:"https://cloudig.test/"}),document=dom.window.document,controller=new AbortController(),cache:DilContexts=new Map();let reads=0;
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;};
  const source=new TextEncoder().encode(JSON.stringify({format:DIL_SOURCE_FORMAT,source_message:"one",code:program,constants:{},captured_state:{score:62},...extra}));
  const options:DilViewOptions={document,language:"en",theme:"dawn",signal:controller.signal,stateKey:crypto.randomUUID(),
    readFile:async()=>{reads++;return{path:"ui.json",mime:"application/json",bytes:source.buffer as ArrayBuffer};},
    attachment:()=>document.createElement("button"),image:(path,alt)=>{const img=document.createElement("img");img.alt=alt;img.dataset["path"]=path;return img;},text:v=>{const n=document.createElement("div");n.textContent=String(v["tex"]??v["text"]??"");return n;}};
  const mount=(root:number,type="box")=>{const block:JsonObject={type,source:"chatgpt.com_dil",format:"structured",title:"Example",data:{format:DIL_VIEW_FORMAT,root,text:"Saved"}};const el=renderDilView(options,block,cache);document.body.append(el);return el;};
  return{dom,document,controller,cache,options,mount,reads:()=>reads,close(){controller.abort();dom.window.close();}};
}
test("native layout dimensions, padding objects and grid contracts survive without repainting semantic surfaces as text",async()=>{
 const s=setup('DIL.render(__dil.jsx("box",{direction:"row",padding:{x:3,y:2},rowGap:2,columnGap:4,size:280,minSize:80,maxSize:600,background:"primary",border:2,radius:0,aspectRatio:"4:3",scrollable:true},__dil.jsx("grid",{columns:"lg",rows:[1,2]},__dil.jsx("grid-item",{span:2,rowSpan:3},__dil.jsx("text",{minLines:2,maxLines:3,strong:true,italic:true},"Text")))));');
 try{const root=s.mount(0);await pause();const box=root.querySelector<HTMLElement>('[data-dil-tag=box]')!,grid=root.querySelector<HTMLElement>('[data-dil-tag=grid]')!,item=root.querySelector<HTMLElement>('[data-dil-tag=grid-item]')!;
 assert.equal(box.style.flexDirection,'row');assert.equal(box.style.paddingInline,'12px');assert.equal(box.style.paddingBlock,'8px');assert.equal(box.style.rowGap,'8px');assert.equal(box.style.columnGap,'16px');
 assert.equal(box.style.width,'280px');assert.equal(box.style.height,'280px');assert.equal(box.style.minWidth,'80px');assert.equal(box.style.maxHeight,'600px');assert.equal(box.style.backgroundColor,'var(--cloudig-dil-canvas)');assert.equal(box.style.border,'2px solid var(--cloudig-border)');assert.equal(box.style.borderRadius,'0px');assert.equal(box.style.aspectRatio,'4 / 3');assert.equal(box.style.overflow,'auto');assert(box.hasAttribute('data-scroll-region'));
 assert.equal(grid.dataset['dilGridSize'],'lg');assert.match(grid.style.gridTemplateColumns,/--cloudig-grid-lg/u);assert.equal(grid.style.gridTemplateRows,'1fr 2fr');assert.equal(item.style.gridRow,'span 3');
 const txt=root.querySelector<HTMLElement>('[data-dil-tag=text]')!;assert.equal(txt.style.webkitLineClamp,'3');assert.equal(txt.style.fontStyle,'italic');
 const css=readFileSync(new URL('../../../src/ui/shared/conversation-renderer/dil-view.css',import.meta.url),'utf8');assert.match(css,/@container \(min-width:768px\)/u);assert.doesNotMatch(css,/grid-template-columns:minmax\(0,1fr\)!important/u);
 }finally{s.close();}
});
test("uncaptured directional glyphs have semantic fallbacks without guessing unknown icon names",async()=>{
 const s=setup('DIL.render(__dil.jsx("row",null,__dil.jsx("icon",{name:"chevron-down"}),__dil.jsx("icon",{name:"arrow-left"}),__dil.jsx("icon",{name:"invented-unknown-icon"})));');
 try{const root=s.mount(0);await pause();const icons=root.querySelectorAll('.cloudig-dil-icon');assert.equal(icons[0]!.querySelector('svg path')!.getAttribute('d'),'m6 9 6 6 6-6');assert.equal(icons[1]!.querySelector('path')!.getAttribute('transform'),'rotate(90 12 12)');assert.equal(icons[2]!.textContent,'◇');}finally{s.close();}
});
test("declarative pickers keep native values, disabled options and shared scroll regions",async()=>{
 const css=readFileSync(new URL('../../../src/ui/shared/conversation-renderer/dil-view.css',import.meta.url),'utf8');
 assert.match(css,/\.cloudig-themed-select::picker\(select\)\s*\{position-area:block-end span-inline-end;position-try-order:normal;position-try-fallbacks:/u,"pick below first, not whichever side happens to be taller");
 const shell=readFileSync(new URL('../../../src/ui/shell/shell.css',import.meta.url),'utf8');
 assert.match(shell,/\[data-scroll-region\]:is\(:hover, :focus, :focus-within\)\s*\{\s*--cloudig-scroll-thumb: var\(--cloudig-scroll-idle\)/u);
 assert.match(shell,/\[data-scroll-region\]::-webkit-scrollbar-thumb\s*\{\s*background: var\(--cloudig-scroll-thumb\)/u);
 const s=setup(`DIL.render(__dil.jsx(()=>{const [v,setV]=DIL.useState("b");return __dil.jsx("box",null,__dil.jsx("select",{value:v,onChange:setV,options:[{value:"a",label:"Alpha",disabled:true},{value:"b",label:"Beta"},{value:"c",label:"Gamma"}]}),__dil.jsx("text",null,v),__dil.jsx("textarea",{value:"Many lines"}),__dil.jsx("input",{background:"#123456",value:"Authored colour"}));}));`);
 try{const box=s.mount(0);await pause();const select=box.querySelector('select')!;assert.ok(select.hasAttribute('data-scroll-picker'));assert.equal(select.options[0]!.disabled,true);assert.equal(select.value,'b');
 select.value='c';select.dispatchEvent(new s.dom.window.Event('change',{bubbles:true}));assert.equal(box.querySelector('select'),select);assert.equal(box.querySelector('[data-dil-tag=text]')!.textContent,'c');
 assert.ok(box.querySelector('textarea')!.hasAttribute('data-scroll-region'));assert.equal(box.querySelector('input')!.style.backgroundColor,'rgb(18, 52, 86)');
 }finally{s.close();}
});

test("themed date calendar preserves leap days, min/max/step and shared state",async()=>{
 const s=setup(`DIL.render(__dil.jsx(()=>{const [v,setV]=DIL.useState("2024-02-29");return __dil.jsx(__dil.Fragment,null,__dil.jsx("box",null,__dil.jsx("date-picker",{value:v,onChange:setV,min:"2024-02-27",max:"2024-03-02",step:2})),__dil.jsx("box",null,__dil.jsx("text",null,v)));}));`);
 try{const a=s.mount(0),b=s.mount(1);await pause();const input=a.querySelector('input')!;const open=()=>a.querySelector<HTMLButtonElement>('[data-dil-date-open]')!.click();open();
 let popup=s.document.querySelector('.cloudig-date-picker')!;assert.equal(popup.querySelector('[data-date-value="2024-02-29"]')!.getAttribute('aria-pressed'),'true');assert.equal(popup.querySelector<HTMLButtonElement>('[data-date-value="2024-02-28"]')!.disabled,true);
 popup.querySelector<HTMLButtonElement>('[data-date-value="2024-02-27"]')!.click();assert.equal(input.value,'2024-02-27');assert.equal(b.textContent,'2024-02-27');assert.equal(s.document.querySelector('.cloudig-date-picker'),null);assert.equal(a.querySelector('input'),input);
 open();popup=s.document.querySelector('.cloudig-date-picker')!;popup.querySelector<HTMLButtonElement>('[aria-label="Next month"]')!.click();assert.equal(popup.querySelector<HTMLButtonElement>('[data-date-value="2024-03-02"]')!.disabled,false);assert.equal(popup.querySelector<HTMLButtonElement>('[data-date-value="2024-03-03"]')!.disabled,true);popup.querySelector<HTMLButtonElement>('[data-date-value="2024-03-02"]')!.click();assert.equal(b.textContent,'2024-03-02');
 open();s.document.querySelector<HTMLButtonElement>('[aria-label="Clear date"]')!.click();assert.equal(input.value,'');assert.equal(b.textContent,'');
 }finally{s.close();}
});

test("calendar keyboard navigation, cancellation and removal do not lose state or leave a popup",async()=>{
 const s=setup(`DIL.render(__dil.jsx(()=>{const [v,setV]=DIL.useState("2023-02-28"),[visible,setVisible]=DIL.useState(true);return __dil.jsx("box",null,__dil.jsx("button",{onClick:()=>setVisible(false)},"Hide"),visible?__dil.jsx("date-picker",{value:v,onChange:setV}):null,__dil.jsx("date-picker",{value:v,disabled:true}));}));`);
 try{const box=s.mount(0);await pause();const input=box.querySelector<HTMLInputElement>('input')!;input.dispatchEvent(new s.dom.window.KeyboardEvent('keydown',{bubbles:true,key:'ArrowDown',altKey:true}));
 const day=s.document.querySelector<HTMLButtonElement>('[data-date-value="2023-02-28"]')!;day.dispatchEvent(new s.dom.window.KeyboardEvent('keydown',{bubbles:true,key:'ArrowRight'}));assert.equal((s.document.activeElement as HTMLElement).dataset['dateValue'],'2023-03-01');
 s.document.activeElement!.dispatchEvent(new s.dom.window.KeyboardEvent('keydown',{bubbles:true,key:'Escape'}));assert.equal(s.document.querySelector('.cloudig-date-picker'),null);assert.equal(input.value,'2023-02-28');
 box.querySelector<HTMLButtonElement>('[data-dil-date-open]')!.click();box.querySelector<HTMLButtonElement>('[data-dil-tag=button]')!.click();await pause();assert.equal(s.document.querySelector('.cloudig-date-picker'),null);assert.equal(box.querySelector<HTMLButtonElement>('[data-dil-date-open]')!.disabled,true);
 }finally{s.close();}
 const second=setup('DIL.render(__dil.jsx("box",null,__dil.jsx("date-picker",{value:"2024-01-01"})));');
 try{const box=second.mount(0);await pause();box.querySelector<HTMLButtonElement>('[data-dil-date-open]')!.click();second.controller.abort();assert.equal(second.document.querySelector('.cloudig-date-picker'),null);}finally{second.close();}
});

test("actual Box inputs update sibling cards through one loaded source context",async()=>{
  const s=setup();try{const a=s.mount(0),b=s.mount(1);await pause();assert.equal(s.reads(),1);
    const slider=a.querySelector<HTMLInputElement>('input[type="range"]')!,input=b.querySelector<HTMLInputElement>('input[type="text"]')!;
    input.focus();input.value="63";input.dispatchEvent(new s.dom.window.Event("input",{bubbles:true}));
    assert.equal(a.querySelector<HTMLInputElement>('input[type="range"]'),slider);assert.equal(slider.value,"63");assert.match(b.textContent!,/3969/u);assert.equal(s.document.activeElement,input);
    slider.value="64";slider.dispatchEvent(new s.dom.window.Event("input",{bubbles:true}));assert.equal(input.value,"64");
    s.controller.abort();slider.value="65";slider.dispatchEvent(new s.dom.window.Event("input",{bubbles:true}));assert.equal(input.value,"64");
  }finally{s.close();}
});

test("live declarative styles use CSSOM under the shell CSP, including progress and clearing properties",async()=>{
  const s=setup(`DIL.render(__dil.jsx(()=>{const [selected,setSelected]=DIL.useState([]);return __dil.jsx(__dil.Fragment,null,
    __dil.jsx("box",null,["a","b","c"].map(id=>__dil.jsx("checkbox",{key:id,checked:selected.includes(id),onChange:v=>setSelected(prev=>v?[...prev,id]:prev.filter(x=>x!==id))},id)),__dil.jsx("button",{onClick:()=>setSelected([])},"Reset")),
    __dil.jsx("box",null,__dil.jsx("text",null,selected.length),__dil.jsx("box",{width:(selected.length/3*100)+"%",height:6,background:selected.length?"#00aa00":"#555555",color:selected.length?"#ffffff":undefined}))
  );}));`);
  try{
    const controls=s.mount(0),output=s.mount(1);await pause();
    // JSDOM does not enforce CSP. Guard the exact forbidden transport here;
    // the fixed-EXE audit also measures actual pixels under the real policy.
    const setAttribute=s.dom.window.Element.prototype.setAttribute;
    s.dom.window.Element.prototype.setAttribute=function(name,value){assert.notEqual(name.toLowerCase(),'style','do not patch renderer styles through CSP-blocked inline attributes');return setAttribute.call(this,name,value);};
    const bar=output.querySelector<HTMLElement>('[style*="height: 6px"]')!;
    const check=(count:number)=>{assert.equal(output.querySelector('[data-dil-tag=text]')!.textContent,String(count));assert.equal(parseFloat(bar.style.width),count/3*100);assert.equal(bar.style.backgroundColor,count?'rgb(0, 170, 0)':'rgb(85, 85, 85)');assert.equal(bar.style.color,count?'rgb(255, 255, 255)':'');};
    check(0);
    const inputs=[...controls.querySelectorAll<HTMLInputElement>('input')];
    for(let i=0;i<inputs.length;i++){inputs[i]!.click();check(i+1);assert.equal(controls.querySelectorAll('input')[i],inputs[i]);}
    inputs[0]!.click();check(2);controls.querySelector<HTMLButtonElement>('button')!.click();check(0);
  }finally{s.close();}
});

test("range bounds precede value assignment through repaint, including negative and fractional domains",async()=>{
  for(const [min,max,step,start,values] of [[0,360,1,270,[180,359,360,0]],[-500,-100,1,-220,[-499,-100,-400]],[1000,2000,.25,1750.25,[1000,1999.75,2000]]] as const){
    const s=setup(`DIL.render(__dil.jsx(()=>{const [v,setV]=DIL.useState(${start},{key:"v"});return __dil.jsx("box",null,__dil.jsx("text",null,v),__dil.jsx("slider",{min:${min},max:${max},step:${step},value:v,onChange:setV}));}));`);
    try{const box=s.mount(0);await pause();const slider=box.querySelector<HTMLInputElement>('input[type=range]')!;assert.equal(Number(slider.value),start);
      for(const value of values){slider.value=String(value);slider.dispatchEvent(new s.dom.window.Event("input",{bubbles:true}));assert.equal(box.querySelector('input'),slider);assert.equal(Number(slider.value),value);assert.equal(box.querySelector('[data-dil-tag=text]')!.textContent,String(value));}
    }finally{s.close();}
  }
});

test("UI mounts and plain forms are unpainted; explicit content backgrounds remain source-owned",async()=>{
  const css=readFileSync(new URL('../../../src/ui/shared/conversation-renderer/dil-view.css',import.meta.url),'utf8');
  const mountRule=css.match(/\.cloudig-dil-view\s*\{([^}]+)\}/u)![1]!;
  assert.doesNotMatch(mountRule,/(?:^|;)\s*background(?:-color)?\s*:/u);
  assert.match(css,/\.cloudig-dil-view \.cloudig-dil-icon\s*\{[^}]*color:inherit;/u);
  const s=setup('DIL.render(__dil.jsx("box",null,__dil.jsx("form",{gap:2},__dil.jsx("input",{value:"name"})),__dil.jsx("box",{background:"surface-secondary"},"Preview"),__dil.jsx("box",{background:"#0B1530"},"Drawing"),__dil.jsx("form",{background:"#123456"},"Explicit source style")));');
  try{const root=s.mount(0);await pause();assert.equal(root.style.backgroundColor,'');
    const forms=root.querySelectorAll<HTMLElement>('[data-dil-tag=form]');assert.equal(forms[0]!.style.backgroundColor,'');assert.equal(forms[1]!.style.backgroundColor,'rgb(18, 52, 86)');
    const boxes=root.querySelectorAll<HTMLElement>('[data-dil-tag=box]');assert.equal(boxes[0]!.style.backgroundColor,'');assert.equal(boxes[1]!.style.backgroundColor,'var(--cloudig-dil-surface)');assert.equal(boxes[2]!.style.backgroundColor,'rgb(11, 21, 48)');
  }finally{s.close();}
});

test("native categorical charts distinguish points while explicit and multi-series colours remain authoritative",async()=>{
  for(const [series,data,expected]of [
    [[{type:"bar",dataKey:"a"}],[{label:"one",a:10},{label:"two",a:20},{label:"three",a:30}],["#0285ff","#924ff7","#fb6a22"]],
    [[{type:"bar",dataKey:"a",color:"#123456"}],[{label:"one",a:10},{label:"two",a:20,color:"#654321"}],["#123456","#654321"]],
    [[{type:"bar",dataKey:"a",color:"purple"},{type:"bar",dataKey:"b",color:"blue"}],[{label:"one",a:10,b:12},{label:"two",a:20,b:22}],["#924ff7","#924ff7","#0285ff","#0285ff"]]
  ]as const){
    const s=setup(`DIL.render(__dil.jsx("box",null,__dil.jsx("chart",{series:${JSON.stringify(series)},data:${JSON.stringify(data)},xAxis:"label",height:280})));`);
    try{const box=s.mount(0);await pause();assert.deepEqual([...box.querySelectorAll('.cloudig-box-chart-svg rect')].map(n=>n.getAttribute('fill')),expected);
      const wrapper=box.querySelector<HTMLElement>('.cloudig-dil-widget')!;assert.equal(wrapper.style.height,'');assert.equal(wrapper.style.minHeight,'280px');
    }finally{s.close();}
  }
});

test("source composition frames survive headings, layouts and nested surfaces",async()=>{
 const s=setup('DIL.render(__dil.jsx("grid",{columns:2},__dil.jsx("box",{border:true,radius:"xl",padding:3},__dil.jsx("text",null,__dil.jsx("bold",null,"Heading")),__dil.jsx("box",{background:"#123456",border:true,padding:3},"Content")),__dil.jsx("box",{border:true},"Bare callout")));');
 try{const root=s.mount(0);await pause();const section=root.querySelector<HTMLElement>('[data-dil-border]')!;assert.ok(section.style.border);assert.equal(section.style.borderRadius,'12px');assert.equal(section.style.backgroundColor,'');assert.equal(section.style.padding,'12px');
   const nested=section.querySelector<HTMLElement>('[data-dil-surface]')!;assert.equal(nested.style.backgroundColor,'rgb(18, 52, 86)');assert.ok(nested.style.border);assert.equal(root.querySelectorAll('[data-dil-section]').length,0);assert.ok([...root.querySelectorAll<HTMLElement>('[data-dil-border]')].find(n=>n.textContent==='Bare callout')!.style.border);
 }finally{s.close();}
});

test("neutral UI surfaces reuse the schedule panel, not opaque file backgrounds",()=>{
 const css=readFileSync(new URL('../../../src/ui/shared/conversation-renderer/dil-view.css',import.meta.url),'utf8');
 assert.match(css,/--cloudig-dil-canvas:transparent;/u);
 assert.match(css,/--cloudig-dil-surface:var\(--cloudig-panel\);/u);
 assert.match(css,/--cloudig-box-surface:var\(--cloudig-panel\);/u);
 assert.doesNotMatch(css,/--cloudig-file-surface/u);
 const boxes=readFileSync(new URL('../../../src/ui/shared/conversation-renderer/structured-box.css',import.meta.url),'utf8');
 assert.match(boxes,/background: var\(--cloudig-box-surface, var\(--cloudig-diagram-local-canvas\)\)/u);
 assert.match(boxes,/background: var\(--cloudig-box-surface, var\(--cloudig-file-surface,#ead8c0\)\)/u);
 assert.match(css,/data-dil-tag="card"\]\s*\{[^}]*border:1px solid var\(--cloudig-border\);[^}]*background:var\(--cloudig-panel\);/u);
});

test("native button variants have theme roles while literal artwork colours stay explicit",async()=>{
 const s=setup('DIL.render(__dil.jsx("box",null,__dil.jsx("button",null,"Primary"),__dil.jsx("button",{color:"secondary"},"Secondary"),__dil.jsx("button",{variant:"outline"},"Outline"),__dil.jsx("button",{background:"#123456",color:"#ffffff"},"Artwork")));');
 try{const root=s.mount(0);await pause();const buttons=[...root.querySelectorAll<HTMLElement>('button')];assert.deepEqual(buttons.map(n=>n.dataset['dilVariant']),['solid','outline','outline','solid']);assert.equal(buttons[0]!.dataset['dilDefaultColor'],'true');assert.equal(buttons[1]!.style.color,'');assert.equal(buttons[3]!.style.backgroundColor,'rgb(18, 52, 86)');assert.equal(buttons[3]!.style.color,'rgb(255, 255, 255)');assert.equal(buttons[3]!.dataset['dilDefaultColor'],undefined);
 }finally{s.close();}
});
test("hidden local content is not a separate Window and opens without losing state",async()=>{
  const s=setup();try{const a=s.mount(2);await pause();assert.doesNotMatch(a.textContent!,/Hidden content/u);
    a.querySelector<HTMLButtonElement>("button")!.click();assert.match(a.textContent!,/Hidden content/u);assert.equal(s.document.querySelectorAll("dialog").length,0);
    a.querySelector<HTMLButtonElement>("button")!.click();assert.doesNotMatch(a.textContent!,/Hidden content/u);
  }finally{s.close();}
});
test("Window delays source loading until open, shares its source with Box and closes on cancellation",async()=>{
  const s=setup();try{const work=s.mount(1,"window");await pause();assert.equal(s.reads(),0);
    work.querySelector<HTMLButtonElement>("button")!.click();await pause();assert.equal(s.document.querySelectorAll("dialog[open]").length,1);assert.equal(s.reads(),1);
    const box=s.mount(0);await pause();const slider=box.querySelector<HTMLInputElement>('input[type="range"]')!;slider.value="7";slider.dispatchEvent(new s.dom.window.Event("input",{bubbles:true}));
    assert.match(s.document.querySelector("dialog")!.textContent!,/49/u);assert.equal(s.reads(),1);
    s.controller.abort();assert.equal(s.document.querySelectorAll("dialog").length,0);
  }finally{s.close();}
});


test("a declared check-circle uses a semantic vector when no glyph bytes were captured",async()=>{
 const s=setup('DIL.render(__dil.jsx("text",null,__dil.jsx("icon",{name:"check-circle",inline:true,color:"success"}),"Ready"));');
 try{const root=s.mount(0);await pause();assert.equal(root.querySelectorAll('.cloudig-dil-icon svg circle').length,1);assert.doesNotMatch(root.textContent??"",/◇/);assert.match(root.textContent??"",/Ready/);}finally{s.close();}
});

test("album previews follow saved layout and focus, independent of message, image count and names",async()=>{
 const images=Array.from({length:7},(_,i)=>({title:"Frame "+i,url:"https://example.org/"+i,content_url:"asset"+i,thumbnail_crop_info:{center_x_percent:0.25,center_y_percent:0.5}}));
 for(const [prop,resolved,count,expected] of [["bento",undefined,3,"bento"],["carousel","bento",7,"bento"],[undefined,"carousel",7,"carousel"],["carousel",undefined,2,"carousel"],["future",undefined,7,undefined]] as const){
  const state={images:images.slice(0,count),aspect_ratio:"4:3",...(resolved?{layout:resolved}:{})};
  const s=setup('DIL.render(__dil.jsx("AsyncImageGroup",'+JSON.stringify({__resolutionId:"set",layout:prop})+'));',{
   app_data:{opGenui:{componentResults:{set:{state}}}},source_links:Object.fromEntries(images.map((_,i)=>["asset"+i,"frame"+i]))});
  try{
   const root=s.mount(0);await pause();
   const group=root.querySelector<HTMLElement>(".cloudig-box-images")!;
   assert.equal(group.dataset["layout"],expected);
   const tiles=group.querySelectorAll<HTMLButtonElement>(".cloudig-gallery-tile");
   assert.equal(tiles.length,Math.min(count,3));
   assert.equal(!!group.querySelector(".cloudig-gallery-controls"),!expected&&count>3);
   assert.equal(group.querySelector(".cloudig-gallery-total")?.textContent,count>3&&expected?String(count):undefined);
   if(expected==="carousel")assert.equal(group.style.getPropertyValue("--cloudig-image-ratio"),"4 / 3");
   if(expected){
    const tile=tiles[0]!,img=tile.querySelector("img")!;
    Object.defineProperties(img,{naturalWidth:{value:200},naturalHeight:{value:100}});
    tile.getBoundingClientRect=()=>new s.dom.window['DOMRect'](0,0,100,100);
    img.dispatchEvent(new s.dom.window.Event("load"));
    assert.match(img.style.objectPosition,/^0(?:\.0)?% 50(?:\.0)?%$/u);
    tiles[1]!.click();
    const modal=group.querySelector("dialog")!;
    assert.equal(modal.querySelector("img")?.alt,"Frame 1");
    assert.equal(modal.querySelector("img")?.style.objectPosition,"");
    for(let i=2;i<count;i++)modal.querySelector<HTMLButtonElement>('[aria-label="Next image"]')!.click();
    assert.equal(modal.querySelector("img")?.alt,"Frame "+(count-1));
   }
  }finally{s.close();}
 }
});
test("album never moves a missing slot, including repeated originals",async()=>{
 const s=setup('DIL.render(__dil.jsx("AsyncImageGroup",{__resolutionId:"group",layout:"bento"}));',{
  app_data:{opGenui:{componentResults:{group:{state:{images:[{title:"a"},{title:"b"},{title:"c"},{title:"d"}]}}}}},
  image_groups:{group:["same",null,"same","tail"]}
 });
 try{
  const root=s.mount(0);await pause();
  const tiles=root.querySelectorAll<HTMLButtonElement>(".cloudig-gallery-tile");
  assert.deepEqual([...tiles].map(t=>t.querySelector("img")?.alt),["a",undefined,"c"]);
  tiles[2]!.click();
  assert.equal(root.querySelector<HTMLImageElement>("dialog img")?.alt,"c");
  root.querySelector<HTMLButtonElement>('dialog [aria-label="Next image"]')!.click();
  assert.equal(root.querySelector<HTMLImageElement>("dialog img")?.alt,"d");
 }finally{s.close();}
});

test("explicit grouped search metadata and native DIL use one album without reclassifying plain search or news",async()=>{
 const {searchReferenceBox}=await import("../../../src/ui/shared/conversation-renderer/archive-cards.mts");
 const s=setup();
 try{
  const items=Array.from({length:5},(_,i)=>({title:"Title "+i,image:"file"+i}));
  for(const [type,layout,album] of [["image_group","bento",true],["image_v2","carousel",true],["image_v2","",false],["nav_list","bento",false]] as const){
   const host=searchReferenceBox(s.options,{reference:{type,layout},items});
   assert.equal(host.querySelector(".cloudig-box-images")?.getAttribute("data-layout"),album?layout:undefined);
   assert.equal(host.querySelectorAll(".cloudig-search-reference-card").length,album?0:items.length);
  }
 }finally{s.close();}
});

test("rating providers resolve on mounted nodes even when their icon arrives after the inline label",async()=>{
 const state={provider_label:"Station",provider_logo_src:{light:"missing",dark:"saved"},rating_label:"4.6",provider_url:"https://example.org/"};
 const s=setup('DIL.render(__dil.jsx("PlacesMetadataBar",{__resolutionId:"rating"}));',{
   app_data:{opGenui:{componentResults:{rating:{state}}}},rating_logos:{saved:"assets/provider"}
 });
 try {
   const original=s.options.image;
   Object.assign(s.options,{image:(path:string,alt:string)=>{
     const el=s.document.createElement("span");el.textContent="Loading";
     queueMicrotask(()=>el.replaceChildren(original(path,alt)));
     return el;
   }});
   const root=s.mount(0);await pause();
   assert.equal(root.querySelector<HTMLImageElement>(".cloudig-rating img")?.dataset["path"],"assets/provider");
   assert.ok(root.textContent?.includes("4.6"));
   assert.ok(!root.textContent?.includes("Loading"));
 }finally{s.close();}
});
