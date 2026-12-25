import { parseFragment, serializeOuter, type DefaultTreeAdapterTypes as Tree } from "parse5";
import type { JsonObject, JsonValue } from "../../core/contracts/types.mts";
import { list, obj, str } from "./surface-record.mts";
import { capturedTextPanel } from "./inert-html.mts";
import { WorkResources } from "./work-resources.mts";

type El=Tree.Element;
const children=(n:Tree.ParentNode)=>n.childNodes.filter((v):v is El=>"tagName" in v);
const attr=(n:El,k:string)=>n.attrs.find(a=>a.name===k)?.value;
const cls=(n:El,k:string)=>attr(n,"class")?.split(/\s+/u).includes(k);
const text=(n:Tree.Node):string=>"value" in n?n.value:"childNodes" in n?n.childNodes.map(text).join(""):"";
function all(n:Tree.ParentNode):El[]{ return children(n).flatMap(c=>[c,...all(c)]); }

// The bookmark projects literal Page components. Keep the authored module as
// an original file, never evaluate it to recover text, coordinates or controls.
function pageParts(n:El):JsonObject[] {
  return children(n).flatMap<JsonObject>(v=>{
    const tag=v.tagName;
    if(tag==="button")return [];
    if(cls(v,"bot-places")){
      const rows=children(v).filter(b=>attr(b,"data-bot-place")!==undefined);
      const details=children(v).find(x=>x.tagName==="details");
      const coords=details?children(details).filter(x=>x.tagName==="div").map(text):[];
      const locations=rows.map((r,i)=>{
        const parts=all(r),name=text(parts.find(x=>x.tagName==="strong")??r);
        const notes=parts.find(x=>x.tagName==="small");
        const coord=/^(.*) · (-?[\d.]+),\s*(-?[\d.]+)$/u.exec(coords[i]??"");
        return {name,notes:notes?text(notes):"",selected:attr(r,"aria-pressed")==="true",
          ...(coord&&coord[1]===name&&Number.isFinite(Number(coord[2]))&&Number.isFinite(Number(coord[3]))?{latitude:Number(coord[2]),longitude:Number(coord[3])}:{})};
      });
      return [{tag:"map",locations}];
    }
    if(tag==="div"||tag==="table"){
      const rows=all(v).filter(x=>x.tagName==="tr").map(r=>children(r).map(text));
      if(rows.length)return [{tag:"table",rows}];
    }
    const meter=children(v).find(x=>x.tagName==="meter");
    return [{tag,text:text(v),...(meter?{value:attr(meter,"value")??"",max:attr(meter,"max")??""}:{})}];
  });
}

export function grokPages(html:string,pages:JsonObject[],pool:WorkResources,excluded:string[]):JsonObject[]|undefined{
  if(!pages.length)return;
  const parts:JsonObject[]=[],used=new Set<JsonObject>();
  for(const node of children(parseFragment(html))){
    if(cls(node,"cg-body")){
      const value=capturedTextPanel(serializeOuter(node),"cg-body",undefined,excluded);
      if(!value&&text(node).trim())return;
      if(value)parts.push({type:"html",html:value});
    }else if(cls(node,"bot-surface")){
      const page=all(node).find(x=>cls(x,"bot-page"));
      if(!page)continue;
      const key=all(page).map(x=>attr(x,"data-bot-page")).find(x=>x!==undefined);
      const original=pages.find(p=>p["index"]===Number(key))??(pages.length===1?pages[0]:undefined);
      if(!original||used.has(original))continue;
      used.add(original);
      parts.push({type:"box",source:"grok.com_bot_page",format:"structured",title:str(original["title"])||"Page",
        data:{parts:pageParts(page)},files:pageFiles(original,pool)});
    }
  }
  return used.size===pages.length?parts:undefined;
}
export function pageFiles(page:JsonObject,pool:WorkResources):JsonObject[]{
  return ["bundleJsonText","dataJsonText"].flatMap(key=>{
    const data=str(page[key]),path=key==="bundleJsonText"?"bundle.json":"data.json";
    return data?[{path,resource:pool.text(path,data,"application/json")}]:[];
  });
}
export function voiceBlocks(memos:JsonObject[],pool:WorkResources):JsonObject[]{
  return memos.flatMap(memo=>list(memo["segments"]).flatMap((s,i)=>{
    const data=str(s["src"]);
    if(!/^data:audio\/[-+.\w]+;base64,/iu.test(data))return [];
    const mime=data.slice(5,data.indexOf(";")),ext=mime==="audio/mpeg"?"mp3":mime.split("/")[1]!;
    const path="voice-"+(i+1)+"."+ext;
    const id=pool.add({name:path,data_url:data,...(typeof s["embedded_size"]==="number"?{size:s["embedded_size"]}:{})});
    const entry="index.html",player=pool.text(entry,'<audio controls src="'+path+'"></audio>',"text/html");
    return [{type:"box",format:"html",source:"grok.com_bot_voice",entry,files:[{path:entry,resource:player},{path,resource:id}],
      data:{synthesized:s["availability"]==="synthesized_audio",truncated:memo["isTruncated"]===true}}];
  }));
}

export function grokCardData(raw:JsonObject):JsonObject[]{
  const message=obj(raw["message"]), form=obj(message["formRequest"]);
  if(message["type"]==="user-form")return [{kind:"form",title:str(form["title"]),reason:str(form["reason"]),instruction:str(form["instruction"]),
    fields:list(form["fields"]).map(f=>({label:str(f["label"]),type:str(f["type"]),secret:f["secret"]===true,required:f["required"]===true}))}];
  const cards=list(obj(message["cards"])["items"]).map(i=>obj(i["card"]));
  const fallback=list(obj(message["cardCopy"])["cards"]);
  return (cards.length?cards:fallback).flatMap<JsonObject>(c=>{
    const kind=str(c["kind"]);
    switch(kind){
      case "x": return [{kind,text:str(obj(obj(c["x"])["draft"])["text"]),state:str(obj(c["x"])["state"])}];
      case "weather":return [{kind,weather:obj(c["weather"])}];
      case "shopping":case "hotels":case "flights":case "car_rental_rates":return [c];
      default:return [];
    }
  });
}
export function grokSnapshot(cards:JsonObject[],items:{id:string;url:string;alt:string}[]):JsonObject{
  const files:JsonObject[]=[],images:JsonValue[]=[];
  for(const {id,url,alt} of items){
    const path="assets/"+id;
    if(!files.some(f=>f["path"]===path))files.push({path,resource:id});
    images.push({path,url,alt});
  }
  return {type:"box",format:"structured",source:"grok.com_bot_cards",data:{cards,images},...(files.length?{files}:{})};
}
