import type { JsonObject } from "../../core/contracts/types.mts";
import { list, obj, str } from "./surface-record.mts";

/** Collapse only evidence for the same mark on the same target. No guessing
 * from the sender, list of participants, tool calls or quote snapshots. */
export function emojiGroups(events: {symbol:string; author?:JsonObject; count?:number}[]): JsonObject[] {
  const groups=new Map<string,{authors:JsonObject[]; known:Set<string>; seen:number; total?:number}>();
  for(const {symbol,author,count} of events){
    if(!symbol)continue;
    let g=groups.get(symbol);
    if(!g){g={authors:[],known:new Set(),seen:0};groups.set(symbol,g);}
    if(count!==undefined && Number.isSafeInteger(count)&&count>=0)g.total=Math.max(g.total??0,count);
    if(typeof author?.["identity"]==="string"){
      if(g.known.has(author["identity"]))continue;
      g.known.add(author["identity"]);
    }
    if(author)g.authors.push(author);
    g.seen++;
  }
  return [...groups].map(([value,g])=>({kind:"emoji",value,
    ...(g.total!==undefined?{count:g.total}:g.authors.length<g.seen?{count:g.seen}:{}),
    ...(g.authors.length?{authors:g.authors}:{})}));
}

export function duetMarks(m:JsonObject,channel:JsonObject):JsonObject[] {
  const marks:JsonObject[]=[];
  for(const r of list(m["reactions"])){
    const value=str(r["glyph"])||str(r["emoji"]); if(!value)continue;
    const ids=new Set((Array.isArray(r["reactor_account_ids"])?r["reactor_account_ids"]:[]).map(str).filter(Boolean));
    const viewer=str(channel["viewer_account_id"]),agent=str(channel["agent_id"]);
    const authors:JsonObject[]=[];
    if(r["viewer_reacted"]===true){
      if(viewer)ids.add(viewer);
      else if(!ids.size)authors.push({role:"user"});
    }
    for(const id of ids)authors.push({identity:id,role:"user"});
    if(r["agent_reacted"]===true)authors.push(agent?{identity:agent,role:"assistant"}:{role:"assistant"});
    const count=Number(str(r["count"])||NaN);
    if(authors.length||Number.isSafeInteger(count)&&count>=0)marks.push({kind:"emoji",value,...(Number.isSafeInteger(count)&&count>=0?{count}:{}),...(authors.length?{authors}:{})});
  }
  return marks;
}

export function dotEvents(timeline:JsonObject) {
  const profile=obj(timeline["profile"]), room=obj(timeline["room"]),owner=str(profile["owner_account_user_id"]);
  const members=new Map(list(room["members"]).map(m=>[str(m["account_user_id"]),m]));
  const actor = (id:string) => {
    const m=members.get(id),agent=str(m?.["aeon_id"]);
    return id && agent && agent===profile["id"] && agent===room["aeon_id"]?"assistant":id&&id===owner?"user":m&&!agent?"user":undefined;
  };
  const byId=new Map(list(timeline["events"]).map(m=>[str(m["id"]),m]));
  return (id:string):{sourceId?:string;role?:string|undefined;name?:string;marks?:JsonObject[];refs?:JsonObject[]} => {
    const event=byId.get(id);
    if(!event)return {};
    const sourceId=str(event["account_user_id"]),role=actor(sourceId);
    const marks=emojiGroups(Object.entries(obj(event["reactions"])).map(([key,e])=>{
      const who=actor(key);
      return {symbol:str(e),...(key&&who?{author:{identity:key,role:who}}:{})};
    }));
    const snap=obj(event["reply_snapshot"]), target=str(event["reply_to"]??snap["message_id"]), excerpt=str(event["excerpt"]);
    // A room's assistant_name is the platform default. Only attach the
    // persona to an author whose membership matches the room and profile.
    const name=role==="assistant" ? str(profile["display_name"]).trim() || str(members.get(sourceId)?.["name"]).trim() : "";
    return {sourceId,role,...(name?{name}:{}),marks,refs:target&&target!==id?[{kind:"reply_to",id:target,...(excerpt?{excerpt}:{})}]:[]};
  };
}
