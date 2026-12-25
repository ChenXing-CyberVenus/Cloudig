import path from "node:path";
import { createHash } from "node:crypto";
import type { AdapterManifest, SourceMessageFacts } from "../../app/parser/adapter.mts";
import type { JsonObject, JsonValue } from "../../core/contracts/types.mts";
import { parseRecordJson } from "../../core/records/json.mts";
import { finishOfficial, metadataResource, nativeTime, officialSelector, type OfficialRecordInput } from "./official-record.mts";
import { list, obj, str } from "./surface-record.mts";
import { emojiGroups } from "./source-marks.mts";
import { base64Chunks } from "./embedded-data.mts";
import { workContainer } from "./work-container.mts";
import { projectMarkdownWithDiagrams } from "./markdown-diagrams.mts";

function officialArchive(platform:string):AdapterManifest {
  const id=platform+"-official-zip";
  const claude=platform==="claude";
  return {id,family:platform,version:claude?"1.0.1":"1.0.0",target:"cloudig/conversation/1.0.4",
    update_from:claude?[{adapter:id,version:"1.0.0",action:"reparse_source"}]:[],
    routes:[{format:"zip-container",platform,payload:id,profile:"container"}]};
}
export const CLAUDE_ZIP=officialArchive("claude"), GEMINI_ZIP=officialArchive("gemini");
export type GroupKind="activity"|"channels"|"sessions";
export function groupedKind(platform:string,entry:string):GroupKind|undefined{
  if(platform==="gemini")return "activity";
  if(platform!=="claude")return;
  if(entry.endsWith("/channels/messages.json"))return "channels";
  if(entry.endsWith("/channel_session_transcripts.json"))return "sessions";
}
export type NativeGroup={id:string; kind:GroupKind; title:string; items:JsonObject[]; selector:string};
function prompt(item:JsonObject){return str(item["title"]).replace(/^(?:Prompted |提示了|提问了|提示：)\s*/u,"");}
function conversationUrl(item:JsonObject):string|undefined {
  if(!/^(?:Prompted |提示了|提问了|提示：)/u.test(str(item["title"])))return;
  for(const detail of list(item["details"])){
    try{
      const url=new URL(str(detail["url"]||detail["name"]));
      if(url.origin==="https://gemini.google.com" && /^\/app\/[\w-]+\/?$/u.test(url.pathname))return url.href;
    }catch{/* Not a conversation link. */}
  }
}
function parseContent(raw:JsonValue|undefined):JsonValue|undefined {
  if(typeof raw!=="string")return raw;
  try{return parseRecordJson(raw);}catch{return raw;}
}

export function groupOfficial(kind:GroupKind,raw:JsonValue,channels:JsonObject[]=[]):NativeGroup[] {
  const records=list(kind==="activity"?raw:obj(raw)["claude_code_cloud"]);
  const groups=new Map<string,JsonObject[]>();
  for(const r of records){
    const id=kind==="activity"?conversationUrl(r):str(r[kind==="sessions"?"session_id":"channel_id"]);
    if(!id){if(kind==="activity")continue;throw new TypeError("Missing official group ID");}
    const a=groups.get(id)??[];a.push(r);groups.set(id,a);
  }
  const results:NativeGroup[]=[];
  for(const [id,items] of groups){
    const time=(r:JsonObject)=>Date.parse(str(r["time"]??r["created_at"]));
    items.sort((a,b)=>time(a)-time(b));
    const channel=channels.find(c=>c["channel_id"]===id);
    const title=kind==="activity"?[...prompt(items[0]!).trim()].slice(0,100).join("")||"Gemini":
      kind==="channels"?"Claude Duet · "+(str(obj(channel?.["content"])["name"])||String(results.length+1)):
        "Claude Code · "+str(items[0]!["created_at"]).slice(0,10)+" · "+String(results.length+1);
    const selector=officialSelector(kind==="activity"?"gemini":"claude",id);
    results.push({kind,id,title,items,selector});
  }
  return results;
}

export function summarizeGroup(g:NativeGroup,ordinal:number,bytes:number,hash:string):JsonObject {
  const at=(m:JsonObject)=>nativeTime(m["created_at"]??m["time"]);
  const created=at(g.items[0]!),updated=at(g.items.at(-1)!);
  const messages=g.kind==="activity"?g.items.reduce((n,m)=>n+1+Number(list(m["safeHtmlItem"]).some(x=>!!x["html"])),0):g.items.length;
  return {schema:"cloudig/container-record/1.0.0",selector:g.selector,ordinal,offset:0,length:bytes,item_sha256:hash,
    title:g.title,messages,empty_messages:0,...(created?{created_at:created}:{}),...(updated?{updated_at:updated}:{})};
}

export function savedWidget(code:string,title:string,resources:JsonObject[]):JsonObject {
  const bytes=Buffer.from(code), id="r"+(resources.length+1);
  resources.push({id,kind:"file",availability:"embedded",name:"index.html",mime:"text/html",bytes:bytes.length,
    sha256:createHash("sha256").update(bytes).digest("hex"),data_base64:base64Chunks(bytes)});
  return {type:workContainer({role:"component",source:code}),source:"claude.ai_visualize",format:"html",
    ...(title?{title}:{}),files:[{path:"index.html",resource:id}],entry:"index.html"};
}

export function extractGroup(g:NativeGroup,input:OfficialRecordInput,assets:Map<JsonObject,string>,channel?:JsonObject) {
  const messages:JsonObject[]=[],facts:SourceMessageFacts[]=[], resources:JsonObject[]=[],limitations:JsonObject[]=[];
  const main:string[]=[], inside=new Map<string,string[]>(), seen=new Map<string,number>();
  const add=(id:string,role:string,content:JsonObject[],timestamp?:string,sourceId?:string)=>{
    const last=messages.at(-1)?.["id"];
    const m:JsonObject={id,role,content,...(timestamp?{timestamp}:{})};
    messages.push(m);
    facts.push({id,role,...(last?{parent:String(last)}:{}),...(sourceId?{sourceId}:{})});
    return m;
  };
  for(const [index,r] of g.items.entries()){
    const time=nativeTime(r["time"]??r["created_at"]);
    if(g.kind==="activity"){
      const base=time??"row", n=(seen.get(base)??0)+1;seen.set(base,n);
      const id=base+"-"+n, blocks:JsonObject[]=[], body=prompt(r);
      if(body)blocks.push({type:"text",text:body});
      const names=new Set([...(Array.isArray(r["attachedFiles"])?r["attachedFiles"].map(str):[]),str(r["imageFile"])]);
      for(const name of names){
        if(!name||path.posix.basename(name)!==name||/[\\:\u0000]/u.test(name)||name===".."||name===".")continue;
        const resource=metadataResource(resources,{kind:"file",name});
        assets.set(resources.at(-1)!,name);
        blocks.push({type:"attachment",resource});
      }
      add(id+"-q","user",blocks,time);
      const answer=list(r["safeHtmlItem"]).flatMap(x=>str(x["html"])?[{type:"html",html:str(x["html"])}]:[]);
      if(answer.length)add(id+"-a","assistant",answer);
      continue;
    }
    if(g.kind==="sessions"){
      const blocks:JsonObject[]=[];
      for(const b of list(parseContent(r["content"]))){
        const type=str(b["type"]),call=str(b["tool_use_id"]),input=obj(parseContent(b["input"]));
        if(type==="tool_use"){
          const parameters=obj(input["input"]),code=str(parameters["widget_code"]);
          if(b["name"]==="post_widget"&&code)blocks.push(savedWidget(code,str(parameters["title"]),resources));
          blocks.push({type:"tool",kind:"call",...(call?{call}:{}),title:str(b["name"])||"Claude Code",input:parseContent(b["input"])??null});
        }else if(type==="tool_result")blocks.push({type:"tool",kind:"result",...(call?{call}:{}),output:b["content"]??b["text"]??null,
          ...(typeof b["is_error"]==="boolean"?{success:!b["is_error"]}:{})});
        else if(b["text"])blocks.push({type:r["role"]==="assistant"?"markdown":"status",text:b["text"]});
        else blocks.push({type:"unknown",kind:type||"session_event",text:JSON.stringify(b)});
      }
      if(!blocks.length && r["content"])blocks.push({type:"unknown",kind:"session_event",text:str(r["content"])||JSON.stringify(r["content"])});
      const role=r["role"]==="assistant"?"assistant":blocks.length&&blocks.every(b=>b["kind"]==="result")?"tool":"system";
      add("event-"+(index+1),role,blocks,time);
      continue;
    }
    const id=str(r["message_id"]),root=str(r["thread_root_message_id"]),notice=obj(r["notice"]);
    const human=str(r["author_account_uuid"]),agent=str(r["author_agent_id"]),body=str(r["text"]);
    const blocks=body?projectMarkdownWithDiagrams(body):[];
    if(notice["text"])blocks.push({type:"status",text:str(notice["text"])});
    if(Array.isArray(notice["answers"]))for(const answer of notice["answers"])blocks.push({type:"status",text:str(answer)||JSON.stringify(answer)});
    const {text:_,answers:__,...meta}=notice;
    if(Object.keys(meta).length)blocks.push({type:"tool",kind:"activity",title:"Claude Duet",output:meta});
    for(const a of list(r["attachments"])){
      const resource=metadataResource(resources,{kind:"file",...(str(a["name"])?{name:str(a["name"])}:{}),
        ...(str(a["mime_type"])?{mime:str(a["mime_type"])}:{}),...(typeof a["size_bytes"]==="number"?{bytes:a["size_bytes"]}:{})});
      blocks.push({type:"attachment",resource,...(str(a["extracted_content"])?{text:str(a["extracted_content"])}:{})});
    }
    if(!id)throw new TypeError("Duet record missing message ID");
    const marks=emojiGroups(list(r["reactions"]).map(e=>{
      const user=str(e["reactor_account_uuid"]), assistant=e["reactor_kind"]==="assistant", at=nativeTime(e["created_at"]);
      // The channel's default agent is not evidence of an individual reactor.
      const who=assistant?str(e["reactor_agent_id"]):user;
      const author:JsonObject={...(who?{identity:who}:{}),...(assistant?{role:"assistant"}:user||e["reactor_kind"]==="human"?{role:"user"}:{}),...(at?{created_at:at}:{})};
      return {symbol:str(e["emoji"]),...(Object.keys(author).length?{author}:{})};
    }));
    const role=human?"user":agent?"assistant":"system";
    const m=add(id,role,blocks,time,human||agent);
    if(marks.length)m["marks"]=marks;
    if(r["in_reply_to_message_id"])m["refs"]=[{kind:"reply_to",id:r["in_reply_to_message_id"]}];
    if(r["in_timeline"])main.push(id);
    if(root&&root!==id){const children=inside.get(root)??[];children.push(id);inside.set(root,children);}
  }
  const result=finishOfficial(input,g.kind==="activity"?GEMINI_ZIP:CLAUDE_ZIP,g.id,{title:g.title,messages,facts,resources,limitations});
  if(g.kind==="activity")obj(result.parsed.draft["source"])["url"]=g.id;
  if(g.kind==="channels"){
    const ids=new Set(messages.map(m=>m["id"]));
    result.parsed.draft["placements"]={main,groups:[...inside].filter(([host])=>ids.has(host)).map(([host,members])=>({host,members}))};
  }
  return result;
}
