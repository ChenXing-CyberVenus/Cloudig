import { taskView } from "../../../core/records/chatgpt-task.mts";
import { renderTaskList } from "./task-card.mts";
import { isJsonObject, type JsonObject } from "../../../core/contracts/types.mts";
import { DilSession, DIL_SOURCE_FORMAT, DIL_VIEW_FORMAT, type DilNode } from "../../../core/records/dil-program.mts";
import { parseRecordJson } from "../../../core/records/json.mts";
import { containerDisplay } from "../../../core/records/content-container.mts";
import { paintDil, morphDilChildren, dilColor, bindDilCarousels, type DilAction } from "./dil-controls.mts";
import { boxImages, boxLink, type BoxContext } from "./box-controls.mts";
import { chartBox } from "./data-boxes.mts";
import { savedDilChart } from "./dil-chart-evidence.mts";
import { functionGraph } from "./function-graph.mts";
import { mapBox } from "./map-box.mts";
import { savedMediaBox } from "./media-box.mts";
import { bindDilDatePicker } from "./dil-date-picker.mts";
import { openInteractiveWindow } from "./interactive-window.mts";
import { readInteractiveState, saveInteractiveState, type InteractiveFile, type InteractiveBindings } from "./interactive-protocol.mts";
import { loadInteractiveDependencies } from "./interactive-dependencies.mts";
import { renderSavedDil } from "./chatgpt-dil.mts";
import { bindWorkWindowLayout } from "./work-window-layout.mts";
import { followReaderTheme, readerTheme } from "./reader-theme.mts";

const obj=(v:unknown):JsonObject=>isJsonObject(v)?v:{};
const str=(v:unknown):string=>typeof v==="string"?v:"";
const list=(v:unknown):JsonObject[]=>Array.isArray(v)?v.filter(isJsonObject):[];
// The source's native categorical palette: one bar series distinguishes rows;
// multiple series distinguish series. An explicit source colour always wins.
const DIL_CHART_COLORS=["#0285ff","#924ff7","#fb6a22","#04b84c","#e6aa00"];
type Context={bundle:JsonObject;session:DilSession};
export type DilContexts=Map<string,Promise<Context>>;
export type DilViewOptions=BoxContext&Readonly<{
  theme:"dawn"|"star-night"; stateKey:string;
  themeRoot?:HTMLElement;
  readFile:(path:string,signal:AbortSignal)=>Promise<InteractiveFile|undefined>;
  attachment:(path:string,title?:string)=>HTMLElement;
  text:(value:JsonObject)=>HTMLElement;
  frameUrl?:string;dependenciesUrl?:string;
  inWindow?:boolean;
  formatTimestamp?:((value:string)=>string)|undefined;
}>;
export const isDilView=(block:JsonObject):boolean=>!!containerDisplay(block)&&obj(block["data"])["format"]===DIL_VIEW_FORMAT;
let viewInstance=0;
const findNode=(v:any,key:string):DilNode|undefined=>{if(v?.key===key)return v;for(const c of Array.isArray(v)?v:v?.children??[]){const n=findNode(c,key);if(n)return n;}return;};
function semanticGlyph(document:Document,name:string):SVGElement|undefined{
  // A collapsed native popup may not have captured its glyph. The declared
  // direction still has an exact meaning; use a small neutral fallback, never
  // replace a captured SVG or invent a replacement for an unknown icon name.
  const match=/^(chevron|arrow)-(up|right|down|left)$/u.exec(name);if(!match&&name!=="check-circle")return;
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg"),path=document.createElementNS(svg.namespaceURI,"path");
  svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("width","1em");svg.setAttribute("height","1em");svg.setAttribute("fill","none");svg.setAttribute("stroke","currentColor");svg.setAttribute("stroke-width","2");svg.setAttribute("stroke-linecap","round");svg.setAttribute("stroke-linejoin","round");
  if(!match){const circle=document.createElementNS(svg.namespaceURI,"circle");circle.setAttribute("cx","12");circle.setAttribute("cy","12");circle.setAttribute("r","9");path.setAttribute("d","m8 12 3 3 5-6");svg.append(circle,path);return svg;}
  path.setAttribute("d",match[1]==="chevron"?"m6 9 6 6 6-6":"M12 4v16m-7-7 7 7 7-7");path.setAttribute("transform",`rotate(${({down:0,left:90,up:180,right:270} as Record<string,number>)[match[2]!]} 12 12)`);svg.append(path);return svg;
}

function context(options:DilViewOptions,cache:DilContexts):Promise<Context>{
  const existing=cache.get(options.stateKey);if(existing)return existing;
  const load=(async()=>{
    const file=await options.readFile("ui.json",options.signal);if(!file)throw new Error("Missing UI definition");
    const bundle=obj(parseRecordJson(new TextDecoder("utf-8",{fatal:true}).decode(file.bytes)));
    if(bundle["format"]!==DIL_SOURCE_FORMAT||!str(bundle["code"]))throw new Error("Unsupported saved UI definition");
    const saved=readInteractiveState(options.stateKey)["dil"];
    const state=saved?obj(parseRecordJson(saved)):obj(bundle["captured_state"]);
    const session=new DilSession(str(bundle["code"]),obj(bundle["constants"]),obj(bundle["app_data"]),state);
    const unsubscribe=session.subscribe(()=>saveInteractiveState(options.stateKey,{dil:JSON.stringify(session.state)}));
    options.signal.addEventListener("abort",unsubscribe,{once:true});
    return {bundle,session};
  })();cache.set(options.stateKey,load);return load;
}
function resolvedPaths(state:unknown,bundle:JsonObject):string[]{
  const urls=obj(bundle["source_links"]),paths:string[]=[],pending=[state];
  while(pending.length){const v=pending.pop();if(typeof v==="string"&&typeof urls[v]==="string")paths.push(String(urls[v]));else if(Array.isArray(v))pending.push(...[...v].reverse());else if(isJsonObject(v))pending.push(...Object.values(v).reverse());}
  return [...new Set(paths)];
}
function chart(ctx:DilViewOptions,v:DilNode):HTMLElement{
  const p=v.props,data=Array.isArray(p["data"])?p["data"]:[],series=Array.isArray(p["series"])?p["series"]:[],x=typeof p["xAxis"]==="string"?p["xAxis"]:p["xAxis"]?.dataKey??"name";
  if(v.tag==="pie-chart"){
    const root=ctx.document.createElement("div"),svg=ctx.document.createElementNS("http://www.w3.org/2000/svg","svg");svg.setAttribute("viewBox","0 0 600 300");svg.setAttribute("class","cloudig-dil-svg");
    const total=data.reduce((n:number,row:any)=>n+Math.max(0,Number(row[series[0]?.dataKey??"value"])||0),0);let angle=-Math.PI/2;
    data.forEach((row:any,i:number)=>{const value=Math.max(0,Number(row[series[0]?.dataKey??"value"])||0),next=angle+(total?value/total*Math.PI*2:0),path=ctx.document.createElementNS(svg.namespaceURI,"path");
      path.setAttribute("d",`M160,150 L${160+110*Math.cos(angle)},${150+110*Math.sin(angle)} A110,110 0 ${next-angle>Math.PI?1:0},1 ${160+110*Math.cos(next)},${150+110*Math.sin(next)} Z`);path.setAttribute("fill",dilColor(row.color??row.fill)||dilColor(series[0]?.color)||DIL_CHART_COLORS[i%DIL_CHART_COLORS.length]!);svg.append(path);angle=next;
      const label=ctx.document.createElementNS(svg.namespaceURI,"text");label.setAttribute("x","310");label.setAttribute("y",String(60+i*30));label.setAttribute("fill","currentColor");label.textContent=`${String(row[x]??"")}: ${value}`;svg.append(label);
    });root.append(svg);return root;
  }
  const type=series[0]?.type??"bar";
  const input:JsonObject={style:type,title:"",x_axis:{data:data.map((r:any)=>String(r[x]??""))},series:series.map((s:any,i:number)=>({name:String(s.label??s.dataKey??""),values:data.map((r:any)=>typeof r[s.dataKey]==="number"?r[s.dataKey]:null),color:dilColor(s.color)||DIL_CHART_COLORS[i%DIL_CHART_COLORS.length]!,...(type==="bar"?{point_colors:data.map((r:any,j:number)=>dilColor(r.color??r.fill)||dilColor(s.color)||DIL_CHART_COLORS[(series.length===1?j:i)%DIL_CHART_COLORS.length]!)}:{}),...(type==="scatter"?{points:data.map((r:any)=>({x:r[x],y:r[s.dataKey]}))}:{})}))};
  return chartBox(ctx,input);
}

function mountView(options:DilViewOptions,ctx:Context,index:number,parent:HTMLElement):void{
  const {document,signal}=options,{bundle,session}=ctx;
  // Preserve source semantic emphasis, not the source site's light surfaces.
  const palette=obj(obj(bundle["captured"])["palette"]);
  for(const key of ["danger","success","warning","info"]){const color=str(palette[key]);if(/^(?:#[a-f\d]{3,8}|(?:rgb|hsl)a?\([\d\s.,%/+-]+\))$/iu.test(color))parent.style.setProperty(`--cloudig-dil-${key}`,color);}
  const idPrefix=`cloudig-dil-${++viewInstance}`;
  const views=new Map<string,()=>void>(),updates=new Map<string,()=>void>();let actions=new Map<string,DilAction>();
  const mounts=new Map<string,(node:HTMLElement)=>void>();
  const localSignal=(abort:AbortController)=>{if(signal.aborted)abort.abort();else signal.addEventListener("abort",()=>abort.abort(),{once:true});};
  const action=(fn:unknown,args:unknown[]=[])=>{
    if(signal.aborted)return;
    const result=session.dispatch(fn,args) as {action?:string;value?:string}|undefined;
    if(result?.action==="copy"&&typeof result.value==="string")void document.defaultView?.navigator.clipboard?.writeText(result.value);
    if(result?.action==="openUrl"&&/^https?:\/\//u.test(result.value??""))options.onOpenExternal?.(result!.value!);
  };
  const placeholder=(v:DilNode,key:string,build:(host:HTMLElement)=>void):HTMLElement=>{
    const node=document.createElement("div");node.className="cloudig-dil-widget";node.dataset["dilKey"]=key;node.dataset["dilPreserve"]=key;
    mounts.set(key,build);return node;
  };
  const work=(v:DilNode,key:string,ref:JsonObject,referenceIndex:number):HTMLElement=>placeholder(v,key,host=>{
    host.classList.add("cloudig-dil-work");const data=obj(ref["data"]),source=str(data["content"]),title=str(data["title"])||str(data["language"])||"Work";
    const mediaOnly=ref["category"]==="app_block"&&!/<script\b|<canvas\b/iu.test(source)&&/<(?:video|audio)\b/iu.test(source);
    if(mediaOnly){
      const mediaController=new AbortController();localSignal(mediaController);views.set(key,()=>mediaController.abort());
      const saved=list(bundle["media"]).filter(m=>m["reference_index"]===referenceIndex);
      host.append(savedMediaBox({document,source,language:options.language,signal:mediaController.signal,readFile:options.readFile,
        resolve:url=>{const item=saved.find(m=>m["source_url"]===url);const path=obj(bundle["source_links"])[url]??obj(bundle["resource_paths"])[str(item?.["resource_id"])];return typeof path==="string"?path:undefined;},
        ...(options.onOpenExternal?{openExternal:options.onOpenExternal}:{})}));return;
    }
    const editorKey=`${options.stateKey}:editor:${referenceIndex}`;
    let currentSource=readInteractiveState(editorKey)["source"]??source,closeRun:(()=>void)|undefined;const controller=new AbortController();localSignal(controller);
    const liveNode=()=>findNode(session.render(index),v.key)??v;
    const bindings={snapshot:():InteractiveBindings=>{const binds=liveNode().props["bind"]??{},values:Record<string,any>={},callbacks:string[]=[];for(const [name,raw]of Object.entries(binds)as [string,any][]){if(raw?.__appBlockBindEntry==="callback")callbacks.push(name);else if(raw?.__appBlockBindEntry==="value"){try{values[name]=JSON.parse(raw.value);}catch{}}}return {values,callbacks};},subscribe:(update:()=>void)=>session.subscribe(update),invoke:(name:string,args:unknown[])=>{const bind=liveNode().props["bind"]?.[name];if(bind?.__appBlockBindEntry==="callback")action(bind.value,args);}};
    const run=()=>{
      closeRun?.();
      const entry="work.html";
      const instance=openInteractiveWindow({document,title,entry,format:"html",source:"chatgpt.com_app_block",inlineParent:host,flowHeight:options.inWindow===true,stateKey:`${options.stateKey}:${referenceIndex}`,theme:readerTheme(options.themeRoot,options.theme),...(options.themeRoot?{themeRoot:options.themeRoot}:{}),language:options.language,signal:controller.signal,
        ...(options.frameUrl?{frameUrl:options.frameUrl,opaqueOrigin:true}:{}),bindings,
        readFiles:async readSignal=>{
          const files:InteractiveFile[]=[{path:entry,mime:"text/html",bytes:new TextEncoder().encode(currentSource).buffer as ArrayBuffer}];
          for(const [url,path]of Object.entries(obj(bundle["source_links"])))if(typeof path==="string"&&currentSource.includes(url)){const file=await options.readFile(path,readSignal);if(file)files.push({...file,aliases:[...file.aliases??[],url]});}
          return files;
        },dependencies:(files,s)=>loadInteractiveDependencies(files,s,options.dependenciesUrl??new URL("/runtime/dependencies/",document.baseURI).href,"html")});closeRun=instance.close;
    };
    if(ref["category"]==="code_block"&&data["editable"]===true){const details=document.createElement("details"),label=document.createElement("summary"),editor=document.createElement("textarea"),apply=document.createElement("button");label.textContent=options.language==="en"?"Edit source":"编辑源码";editor.className="cloudig-dil-editor";editor.value=currentSource;apply.type="button";apply.className="cloudig-box-button";apply.textContent=options.language==="en"?"Preview":"预览";apply.addEventListener("click",()=>{if(controller.signal.aborted)return;currentSource=editor.value;saveInteractiveState(editorKey,{source:currentSource});run();});details.append(label,editor,apply);host.append(details);}
    run();views.set(key,()=>{controller.abort();closeRun?.();});
  });
  const widget=(v:DilNode,key:string):HTMLElement|undefined=>{
    const p=v.props;
    if(v.tag==="svg"){
      const asset=obj(bundle["static_svgs"])[v.key.split(":")[0]!];
      if(typeof asset==="string")return placeholder(v,key,h=>{h.classList.add("cloudig-dil-original-svg");h.append(options.image(asset,str(p["ariaLabel"]),p["color"]||p["style"]?undefined:"drawing"));});
    }
    if(v.tag==="icon"){
      const n=placeholder(v,key,h=>{const name=String(p["name"]),path=obj(bundle["icons"])[name];if(typeof path==="string")h.append(options.image(path,name,"current"));else {const glyph=semanticGlyph(document,name);if(glyph)h.append(glyph);else h.textContent="◇";}});n.className="cloudig-dil-icon";n.setAttribute("aria-hidden","true");
      return n;
    }
    if(v.tag==="chart"||v.tag==="pie-chart")return placeholder(v,key,h=>{const update=()=>{const current=findNode(session.render(index),v.key)??v;h.replaceChildren(chart(options,current));};update();updates.set(key,update);});
    if(v.tag==="DisplayAutomation")return placeholder(v,key,h=>{
      const state=obj(obj(obj(obj(bundle["app_data"])["opGenui"])["componentResults"])[String(p["__resolutionId"])])["state"];
      const id=String(p["automation_id"]??""), saved=obj(obj(bundle["task_snapshots"])[id]);
      const row=obj(state), task=saved["id"]===id?saved:taskView(row["id"]===id?row:{id});
      renderTaskList(h,{kind:"task-list",tasks:[task]},{language:options.language,formatTimestamp:options.formatTimestamp,richText:s=>options.text({type:"markdown",text:s})});
    });
    if(["AsyncImage","AsyncImageGroup","Cite","MemoryCite","SuggestAutomation","Link","Entity"].includes(v.tag)){
      const result=obj(obj(obj(bundle["app_data"])["opGenui"])["componentResults"]),state=obj(obj(result[String(p["__resolutionId"])])["state"]);
      if(v.tag==="SuggestAutomation")return renderSavedDil(document,{type:"box",source:"chatgpt.com_dil",data:{name:"suggest_automation",dil:{initialState:{label:str(state["label"])||String(p["label"]??""),submitted:state["submitted"]===true}}}},options.language)??document.createElement("span");
      if(v.tag==="MemoryCite"){
        const n=document.createElement("span");n.className="cloudig-dil-memory-cite";
        for(const item of list(state["items"])){
          const label=str(item["title"])||str(item["source_label"])||str(item["text"]),url=str(item["url"]);
          if(url)n.append(boxLink(options,label||url,url));else if(label){const text=document.createElement("span");text.textContent=label;n.append(text);}
        }
        // Empty resolved state means no supplied public detail, not an error
        // or permission to invent a link to a different memory/message.
        return n;
      }
      if(v.tag.startsWith("AsyncImage"))return placeholder(v,key,host=>{host.classList.add("cloudig-box","cloudig-dil-gallery");const gallery=boxImages(options,resolvedPaths(state,bundle),String(p["alt"]??p["query"]??""));if(gallery)host.append(gallery);});
      if(v.tag==="Entity"){const n=document.createElement("span");n.className="cloudig-source-link";n.textContent=str(state["value"])||String(p["value"]??"");return n;}
      if(v.tag==="Cite"){const n=document.createElement("span");n.className="cloudig-dil-citations";for(const item of list(state["items"])){
        const url=str(item["url"]);let label=str(item["source_label"])||str(item["title"]);
        if(!label||/^source$/iu.test(label)){try{label=new URL(url).hostname.replace(/^www\./u,"");}catch{label=str(item["title"])||url;}}
        const link=boxLink(options,label,url);if(str(item["title"]))link.title=str(item["title"]);n.append(link);
      }return n;}
      const url=str(state["url"])||String(p["url"]??""),title=str(state["title"])||String(p["title"]??url),path=obj(bundle["source_links"])[url];
      return typeof path==="string"?placeholder(v,key,h=>h.append(options.attachment(path,title))):boxLink(options,title,url);
    }
    if(v.tag==="favicon"){const n=document.createElement("span");n.textContent="↗";n.setAttribute("aria-hidden","true");return n;}
    if(v.tag!=="__chatgptClientDefinedWidget")return;
    const refIndex=Number(obj(obj(bundle["widgets"])[String(p["invocationId"])])["refIndex"]),ref=list(bundle["references"])[refIndex];if(!ref)return document.createElement("span");
    const data=obj(ref["data"]),snapshot=obj(bundle["snapshots"])[String(refIndex)];
    if(ref["category"]==="learning_block")return placeholder(v,key,host=>{
      const graphs=obj(bundle["function_graphs"]);
      host.append(functionGraph(options,data,obj(graphs[String(refIndex)]),typeof snapshot==="string"?snapshot:undefined,options.stateKey+":graph:"+index+":"+refIndex));
    });
    if(ref["category"]==="visualization")return placeholder(v,key,host=>{
      if(typeof snapshot==="string")host.append(savedDilChart(options,snapshot,data));
      else {const spec=obj(data["content"]),series=list(spec["series"]).map(s=>({...s,type:spec["chartType"]}));host.append(chart(options,{tag:spec["chartType"]==="pie"?"pie-chart":"chart",key:v.key,children:[],props:{data:spec["data"],series,xAxis:spec["xKey"]??spec["nameKey"]}}));}
    });
    if(ref["category"]==="map")return placeholder(v,key,host=>{
      if(typeof snapshot==="string")host.append(options.image(snapshot,str(data["title"])));
      const locations=list(data["points"]).map(p=>({place_id:str(p["id"]),name:str(p["name"]),latitude:p["latitude"]!,longitude:p["longitude"]!,address:str(p["address"]),notes:str(p["description"])}));
      const enriched:JsonObject={},images:JsonObject[]=[];
      for(const point of list(data["points"])){
        const id=str(point["id"]),e=obj(point["entity"]);
        enriched[id]={...(typeof e["rating"]==="number"?{rating:e["rating"]}:{}),...(typeof e["review_count"]==="number"?{rating_count:e["review_count"]}:{}),website:str(e["website_url"]),maps_url:str(e["provider_url"]),phone_number:str(e["phone"])};
        for(const path of resolvedPaths(e,bundle))images.push({source_id:id,path});
      }
      if(str(data["narrative"]))host.append(options.text({type:"markdown",text:data["narrative"]!}));
      for(const group of list(data["groups"])){
        const section=document.createElement("section"),heading=document.createElement("h4"),ordered=document.createElement("ol");heading.textContent=str(group["title"]);
        for(const place of list(group["locations"])){const item=document.createElement("li");item.textContent=str(place["name"]);ordered.append(item);}
        section.append(heading,ordered);
        const route=obj(group["route"]),facts=document.createElement("p");
        facts.textContent=[str(route["route_mode"]),typeof route["distance_meters"]==="number"?`${(route["distance_meters"]/1000).toFixed(2)} km`:"",typeof route["duration_seconds"]==="number"?`${Math.round(route["duration_seconds"]/60)} min`:""].filter(Boolean).join(" · ");
        if(facts.textContent)section.append(facts);host.append(section);
      }
      host.append(mapBox(options,{title:data["title"]??"Map",locations},{enriched_places:enriched},images));
    });
    if(ref["category"]==="writing_block")return placeholder(v,key,h=>h.append(options.text({type:"markdown",text:str(data["content"])})));
    if(ref["category"]==="app_block"||ref["category"]==="code_block"&&data["language"]==="html")return work(v,key,ref,refIndex);
    if(ref["category"]==="code_block")return options.text({type:"code",language:str(data["language"]),code:str(data["content"])});
    const fallback=document.createElement("div");fallback.textContent=str(ref["alt"]);return fallback;
  };
  const refreshCarousels=bindDilCarousels(parent,signal);
  const paint=()=>{
    if(signal.aborted)return;const nextActions=new Map<string,DilAction>(),fresh=document.createElement("div");mounts.clear();
    fresh.append(paintDil({document,session,actions:nextActions,special:widget,language:options.language,idPrefix,math:(tex,display)=>options.text({type:"math",tex,display})},session.render(index)));
    morphDilChildren(parent,fresh);actions=nextActions;
    const live=new Set<string>();
    for(const node of parent.querySelectorAll<HTMLElement>("[data-dil-preserve]")){const key=node.dataset["dilPreserve"]!;live.add(key);if(node.dataset["dilMounted"])continue;node.dataset["dilMounted"]="true";mounts.get(key)?.(node);}
    for(const [key,close]of views)if(!live.has(key)){close();views.delete(key);}
    for(const [key,update]of updates){if(live.has(key))update();else updates.delete(key);}
    refreshCarousels();
  };
  for(const event of ["click","input","change","submit"]){const handle=(e:Event)=>{
    const target=e.target instanceof document.defaultView!.Element?e.target.closest<HTMLElement>("[data-dil-action]"):null;
    const a=target?actions.get(target.dataset["dilAction"]!):undefined;
    if(event==="submit")e.preventDefault();if(!a||a.event!==event||signal.aborted)return;
    const input=target as HTMLInputElement;
    action(a.fn,Object.hasOwn(a,"value")?[a.value]:a.boolean?[input.checked]:a.number?[Number(input.value)]:event==="click"||event==="submit"?[]:[input.value]);
  };parent.addEventListener(event,handle);signal.addEventListener("abort",()=>parent.removeEventListener(event,handle),{once:true});}
  paint();bindDilDatePicker(parent,options.language,signal);const stop=session.subscribe(paint);signal.addEventListener("abort",()=>{stop();for(const close of views.values())close();views.clear();},{once:true});
}

export function renderDilView(options:DilViewOptions,block:JsonObject,cache:DilContexts):HTMLElement{
  const {document,signal}=options,index=Number(obj(block["data"])["root"]),host=document.createElement("section"),title=str(block["title"])||(options.language==="en"?"Work":"作品");
  host.className="cloudig-dil-view";host.dataset["dilView"]=String(index);
  const mount=async(parent:HTMLElement,viewOptions:DilViewOptions)=>{
    const loading=document.createElement("div");loading.className="cloudig-dil-loading";loading.textContent=options.language==="en"?"Opening…":"正在打开…";parent.append(loading);
    try{const ctx=await context(options,cache);if(viewOptions.signal.aborted)return;loading.remove();mountView(viewOptions,ctx,index,parent);}
    catch(error){if(viewOptions.signal.aborted)return;loading.remove();parent.textContent=str(obj(block["data"])["text"]);console.warn("Saved UI could not mount",error);}
  };
  if(containerDisplay(block)==="window"){
    host.classList.add("cloudig-box","cloudig-window-entry");const h=document.createElement("h3"),open=document.createElement("button");h.className="cloudig-work-title";h.textContent=title;open.type="button";open.className="cloudig-box-button cloudig-work-open";open.textContent=options.language==="en"?"Open":"打开";
    let close:(()=>void)|undefined;
    open.addEventListener("click",()=>{
      if(signal.aborted||close)return;const abort=new AbortController(),dialog=document.createElement("dialog"),header=document.createElement("header"),caption=document.createElement("h2"),done=document.createElement("button"),body=document.createElement("div"),view=document.createElement("div");
      dialog.className="cloudig-conversation-renderer cloudig-interactive-window cloudig-dil-window";dialog.dataset["theme"]=options.theme;header.className="cloudig-interactive-header";caption.textContent=title;done.type="button";done.className="cloudig-interactive-close";done.textContent="×";done.setAttribute("aria-label",options.language==="en"?"Close":"关闭");body.className="cloudig-interactive-body";body.dataset["scrollRegion"]="";view.className="cloudig-dil-view";
      const sizing=bindWorkWindowLayout(dialog,header,body,view);
      const untheme=followReaderTheme(options.themeRoot,options.theme,theme=>{dialog.dataset["theme"]=theme;});
      close=()=>{if(!close)return;close=undefined;untheme();sizing.close();abort.abort();dialog.close();dialog.remove();signal.removeEventListener("abort",dismiss);if(!signal.aborted)open.focus();};const dismiss=()=>close?.();
      done.addEventListener("click",dismiss);dialog.addEventListener("cancel",e=>{e.preventDefault();dismiss();});signal.addEventListener("abort",dismiss,{once:true});header.append(caption,done);body.append(view);dialog.append(header,body);document.body.append(dialog);dialog.showModal();sizing.refresh();void mount(view,{...options,signal:abort.signal,inWindow:true}).then(sizing.refresh);
    });host.append(h,open);
  }else void mount(host,options);
  return host;
}
