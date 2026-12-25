import type { JsonObject, JsonValue } from "../../core/contracts/types.mts";
import { iso,list,obj,str,type SurfaceRecord } from "./surface-record.mts";
import type { TimedRow } from "./timed-messages.mts";

const INLINE_BYTES=2048;
function payload(out:SurfaceRecord, side:"input"|"output", data:JsonValue, name:string):JsonObject {
  const json=JSON.stringify(data);
  if (Buffer.byteLength(json)<=INLINE_BYTES) return {[side]:data};
  return {[side+"_resource"]:out.file(json,name+".json","application/json")};
}

// Only a delivery receipt is an authorship edge. A reference to an older
// message in search results, tool input, etc. never owns the current action.
function recipients(call:JsonObject,result:JsonObject|undefined):string[]{
  const targets=new Set<string>(),direct=str(call["post_id"]);
  if(direct)targets.add(direct);
  const op=str(call["name"]).split("__").at(-1);
  for(const item of list(result?.["content"])){
    const text=str(item["text"]);
    if(op==="places_map_display"){
      const match=/^Displayed map with \d+ locations? \(message ([\w-]+)\)/u.exec(text);
      if(match?.[1])targets.add(match[1]);
    }
    if(!["post_message","reply","post_widget","report_issue","suggest_connectors"].includes(op??"") || !text.startsWith("{"))continue;
    let data:JsonObject;
    try{data=obj(JSON.parse(text))}catch{continue}
    const first=str(data["message_id"]);
    if(!first||direct&&direct!==first)continue;
    targets.add(first);
    if(Array.isArray(data["message_ids"]))for(const id of data["message_ids"])if(typeof id==="string")targets.add(id);
  }
  return [...targets];
}

export function duetExecution(source:JsonObject, rows:Map<string,JsonObject>, out:SurfaceRecord) {
  const deliveries=new Map<string,JsonObject[]>();
  const timed=new Map<string,TimedRow[]>();
  const scopes=new Map(list(source["tasks"]).map(t=>[str(t["thread_own_session_id"]),str(obj(t["data"])["threadRootId"])]));
  for(const run of list(source["executions"])) {
    const session=str(run["session_id"]);
    const owners=new Set((Array.isArray(run["message_ids"])?run["message_ids"]:[]).map(str).filter(id=>rows.has(id)&&str(rows.get(id)?.["author_session_id"])===session));
    const actors=[...new Set([...owners].map(id=>str(rows.get(id)?.["author_agent_id"])).filter(Boolean))];
    const actor=actors.length===1?actors[0]:undefined;
    const events=list(run["events"]),calls=new Map<string,JsonObject>(),results=new Map<string,JsonObject>();
    for(const e of events) for(const part of list(e["content"])) {
      if(part["type"]==="tool_use"&&part["id"])calls.set(str(part["id"]),part);
      if(part["type"]==="tool_result"&&part["tool_use_id"])results.set(str(part["tool_use_id"]),part);
    }
    const targets=new Map([...calls].map(([id,call])=>[id,recipients(call,results.get(id)).filter(x=>owners.has(x))]));
    const root=scopes.get(session),scope=root&&rows.has(root)?root:"";
    const eventsHere=timed.get(scope)??[];timed.set(scope,eventsHere);
    for (const [index,e] of events.entries()){
      const stamp=iso(e["time"]),sequence=str(e["sequence"])||String(index);
      const local:JsonObject[]=[];
      const input=e["role"]==="user";
      for(const part of list(e["content"])) {
        const type=part["type"],id=str(type==="tool_use"?part["id"]:part["tool_use_id"]);
        const dest=targets.get(id)??[],host=dest[0];
        const group=host?(deliveries.get(host)??[]):local;
        const name=str(calls.get(id)?.["name"])||"Claude";
        const {content:_,...facts}=e;
        const time=stamp?.slice(11,19);
        if (type==="tool_use"||type==="tool_result") {
          const result=type==="tool_result";
          const data={...part,event:facts,session_id:session};
          const label=name.split("__").at(-1)?.replaceAll("_"," ")||name;
          const block:JsonObject={type:"tool",kind:result?"result":"call",name,title:[time,label].filter(Boolean).join(" · "),
            ...(id?{call:id}:{}),...(result&&typeof part["is_error"]==="boolean"?{success:!part["is_error"]}:{}),
            ...payload(out,result?"output":"input",data,"event-"+sequence)};
          group.push(block);
        } else if(type==="text"&&str(part["text"])) {
          group.push({type:input?"status":"reasoning_summary",title:input?"Claude · Session input":time||"Claude",format:"markdown",text:str(part["text"])});
        } else group.push({type:"tool",kind:"activity",name:"Claude",title:str(type)||"Claude",...payload(out,"output",{...part,event:facts},"event-"+sequence)});
        if(host)deliveries.set(host,group);
      }
      if(local.length){
        const sourceId=str(e["id"]||e["uuid"])||sequence;
        const result=local.every(x=>x["kind"]==="result");
        eventsHere.push({id:"execution:"+session+":"+sourceId,at:stamp??"",role:result?"tool":input||!actor?"system":"assistant",content:local,
          ...(result?{name:str(local[0]?.["name"])}:!input&&actor?{actor}:{} )});
      }
    }
  }
  return {deliveries,timed};
}
