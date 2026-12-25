import type { JsonObject } from "../../core/contracts/types.mts";
import type { RecordExtractionObserver } from "../../app/parser/adapter.mts";
import { codexExternalAgentEnvelope } from "./agent-json.mts";
import { dotEvents } from "./source-marks.mts";
import { list, obj, str, iso } from "./surface-record.mts";
import { mergeTimed, type TimedRow } from "./timed-messages.mts";

type AddPart=(part:JsonObject)=>string|undefined;
const md=(text:string):JsonObject=>({type:"markdown",text});
function taskContent(item:JsonObject,add:AddPart):{role:string;actor?:string|undefined;content:JsonObject[]}{
  const type=item["type"];
  if(type==="userMessage"){
    const text=list(item["content"]).map(v=>str(v["text"])).filter(Boolean).join("\n");
    const envelope=codexExternalAgentEnvelope(text);
    return {role:envelope?.kind==="delegation"?"assistant":"user",actor:envelope?.sourceThreadId,content:[md(envelope?.text||text)]};
  }
  if(type==="agentMessage")return {role:"assistant",content:[md(str(item["text"]))]};
  if(type==="reasoning"){
    const words=[item["summary"],item["content"]].flatMap(v=>Array.isArray(v)?v:[v]).map(v=>str(v)||str(obj(v)["text"])).filter(Boolean);
    return {role:"assistant",content:words.length?[{type:"reasoning_summary",format:"markdown",text:words.join("\n")}]:[]};
  }
  if(type==="commandExecution"){
    const raw=str(item["aggregatedOutput"]),command=str(item["command"]);
    const output=raw.length>4096?add({type:"attachment",name:"output.txt",mime_type:"text/plain",src:"data:text/plain;base64,"+Buffer.from(raw).toString("base64")}):undefined;
    return {role:"assistant",content:[{type:"tool",kind:"activity",name:"command",title:"Terminal",call:str(item["id"]),input:command,
      ...(output?{output_resource:output}:{output:raw}),...(typeof item["exitCode"]==="number"?{success:item["exitCode"]===0}:{}),
      ...(typeof item["durationMs"]==="number"?{duration:item["durationMs"]/1000}:{})}]};
  }
  return {role:"system",content:[{type:"tool",kind:"activity",title:str(type)||"Dot",output:item}]};
}

/** A room event, a task topic, and the chat inside a linked task have different IDs. */
export function dotTimeline(payload:JsonObject, messages:JsonObject[], owners:string[], observer:RecordExtractionObserver,add:AddPart){
  const d=obj(payload["dots_timeline"]),room=obj(d["room"]), profile=obj(d["profile"]),events=list(d["events"]);
  const actor=list(room["members"]).find(m=>m["aeon_id"]&&m["aeon_id"]===profile["id"]&&room["aeon_id"]===m["aeon_id"]);
  const dotId=str(actor?.["account_user_id"]), source=dotEvents(d);
  const name=str(profile["display_name"]).trim()||str(actor?.["name"]).trim();
  const byId=new Map(owners.map((id,i)=>[id,messages[i]!]));
  const groups:{host:string;members:string[]}[]=[], timed:TimedRow[]=[];
  const append=(row:TimedRow)=>{
    if(byId.has(row.id))throw new TypeError("Duplicate Dot source event");
    observer.message(messages.length,{id:row.id,role:row.role,...(row.actor?{sourceId:row.actor}:{}),...(name && dotId && row.actor===dotId && row.role==="assistant"?{name}:{})});
    const message:JsonObject={role:row.role,...(row.at?{timestamp:row.at}:{}),content:row.content};
    byId.set(row.id,message);messages.push(message);
  };
  for (const a of list(d["activities"])){
    const id=str(a["id"]),at=iso(a["created_at"]);if(!id||byId.has(id)||!at)continue;
    const role=dotId?"assistant":"system";
    timed.push({id,role,actor:dotId,at,content:[{type:"box",source:"chatgpt.com_dot_activity",format:"structured",
      data:{...a}}]});
  }
  for(const event of events){
    const id=str(event["id"]),at=iso(event["created_at"]);
    if(!id||byId.has(id)||!event["deleted_at"]||!at)continue;
    const party=source(id);
    timed.push({id,role:party.role??"system",actor:party.sourceId??"",at,content:[{type:"box",source:"chatgpt.com_dot_deleted",format:"structured",data:{deleted_at:event["deleted_at"]}}]});
  }
  for(const row of timed)append(row);
  const tasks=new Map(list(d["tasks"]).map(t=>[str(t["thread_id"]),t]));
  const linked=new Map<string,string[]>();
  for(const f of list(payload["dots_files"])){
    const host=str(f["message_id"]),attachment=obj(f["attachment"]),thread=str(attachment["thread_id"]),task=tasks.get(thread);
    const parent=byId.get(host);
    if(!parent||!task||!thread||attachment["type"]!=="thread")continue;
    const members=linked.get(thread)??[];
    if(!linked.has(thread)){
      for(const turn of list(task["turns"]))for(const item of list(turn["items"])){
        if(!str(item["id"]))continue;
        const id=thread+":"+str(item["id"]);
        if(members.includes(id))continue;
        const {role,actor:author,content}=taskContent(item,add);
        if(!content.length)continue;
        append({id,role,content,actor:author?"agent-thread:"+author:role==="assistant"?"agent-thread:"+thread:str(profile["owner_account_user_id"]),at:iso(item["startedAtMs"])??""});
        members.push(id);
      }
      linked.set(thread,members);
    }
    if(!members.length)continue;
    groups.push({host,members});
    const card:JsonObject={type:"box",format:"structured",source:"chatgpt.com_dot_thread",data:{title:task["title"]??"",thread_id:thread}};
    const blocks=list(parent["content"]),index=blocks.findIndex(b=>str(b["html"]).includes('data-dots-thread="'+thread+'"'));
    if(index<0)blocks.push(card);else blocks.splice(index,1,card);
    parent["content"]=blocks;
  }
  const pet=obj(d["pet"]),sheet=str(pet["spritesheet"]),manifest=obj(profile["avatar_manifest"]);
  const frames=dotId && pet["id"] && pet["id"]===manifest["pet_id"] && sheet.startsWith("data:image/png;base64,")
    ? add({type:"img",name:"avatar-frames.png",src:sheet}) : undefined;
  const still=str(profile["portrait"]);
  const portrait=dotId&&still.startsWith("data:image/")?add({type:"img",name:"portrait.png",src:still}):frames;
  const main=mergeTimed(owners,id=>Date.parse(str(byId.get(id)?.["timestamp"])),timed);
  return {placements:{main,groups},...(frames&&frames!==portrait?{portrait_frames:frames}:{}),...(portrait?{portrait_owner:dotId,portrait_resource:portrait}:{})};
}
