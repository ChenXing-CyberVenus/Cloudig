import {isJsonObject,type JsonObject,type JsonValue} from "../../core/contracts/types.mts";
import type {SourceMessageFacts} from "../../app/parser/adapter.mts";

const obj=(v:JsonValue|undefined):JsonObject=>isJsonObject(v)?v:{};
const rows=(v:JsonValue|undefined):JsonObject[]=>Array.isArray(v)?v.filter(isJsonObject):[];
const str=(v:JsonValue|undefined)=>typeof v==="string"?v:"";

// The card belongs to the first contribution by this exact source actor.
// No title matching, invented message, extra turn or library-wide identity.
export function attachAgentProfiles(platform:unknown,p:JsonObject,draft:JsonObject,facts:readonly SourceMessageFacts[]){
  const messages=rows(draft["messages"]);
  const attached=new Set<string>();
  function attach(id:string,profile:JsonObject,extra:JsonObject={},picture?:JsonValue){
    if(!id||attached.has(id))return;
    const i=facts.findIndex(f=>f?.role==="assistant"&&f.sourceId===id);
    const message=messages[i];
    if(!message||!Array.isArray(message["content"]))return;
    const {portrait:_,...fields}=profile;
    const name=str(profile["display_name"])||str(profile["name"])||facts[i]?.name;
    if(!name)return;
    const resource=picture??obj(draft["portraits"])[id];
    const card:JsonObject={type:"box",source:"cloudig.agent_profile",format:"structured",
      data:{actor:id,name,profile:fields,...extra}};
    const files:JsonObject[]=[];
    if(typeof resource==="string"&&resource)files.push({path:"portrait",resource});
    const frames=draft["portrait_frames"];
    if(platform==="chatgpt"&&draft["portrait_owner"]===id&&typeof frames==="string"&&frames!==resource)
      files.push({path:"avatar-frames.png",resource:frames});
    if(files.length)card["files"]=files;
    message["content"].unshift(card);attached.add(id);
  }
  if(platform==="chatglm"){
    const partner=obj(p["partner"]),room=obj(p["room"]);
    if(str(partner["id"]))attach("partner:"+str(partner["id"]),partner);
    for(const member of rows(room["members"]))if(str(member["identity_id"]))attach("member:"+str(member["identity_id"]),member);
  }else if(platform==="muse"){
    const agent=obj(p["agent_profile"]),id=str(agent["agent_id"]);
    if(id&&id===p["agent_id"])attach(id,agent);
  }else if(platform==="grok"){
    const bot=obj(p["bot"]),meta=obj(bot["metadata"]);
    if(meta["agentId"]===bot["agent_id"])attach(str(meta["agentId"]),meta);
  }else if(platform==="chatgpt"){
    const dot=obj(p["dots_timeline"]),profile=obj(dot["profile"]),room=obj(dot["room"]),pet=obj(dot["pet"]);
    const actor=rows(room["members"]).find(m=>m["aeon_id"]&&m["aeon_id"]===profile["id"]&&room["aeon_id"]===m["aeon_id"]);
    const id=str(actor?.["account_user_id"]);
    const {spritesheet:_,...appearance}=pet;
    const extra:JsonObject={};
    if(pet["id"]&&pet["id"]===obj(profile["avatar_manifest"])["pet_id"])extra["pet"]=appearance;
    for(const k of ["assistant_name","assistant_personality","assistant_heartbeat_task_list"])if(room[k])extra[k]=room[k]!;
    attach(id,profile,extra,draft["portrait_owner"]===id?draft["portrait_resource"]:undefined);
  }else if(platform==="claude"){
    const channel=obj(p["channel"]);
    if(channel["agent_id"])attach(str(channel["agent_id"]),channel,{},draft["channel_icon"]);
  }
}
