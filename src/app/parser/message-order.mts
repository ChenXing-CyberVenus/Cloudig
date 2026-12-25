import type { JsonObject, JsonValue } from "../../core/contracts/types.mts";
import { isJsonObject } from "../../core/contracts/types.mts";
import { messageId, rows, visitSequence } from "../../core/records/sequence.mts";

type Order = { main: string[]; groups: {host:string; members:string[]}[] };

/** Materialize a known list of placements, defining each source ID once in document order. */
function placeDiscussions(byId: Map<string,JsonObject>, order: Order, limits: JsonObject[]): JsonObject[] {
  const inside = new Map<string,string[]>(), seen = new Set<string>(), active = new Set<string>();
  for (const {host,members} of order.groups) {
    if (!byId.has(host)) throw new TypeError("Missing host for child messages");
    inside.set(host,[...new Set([...(inside.get(host)??[]),...members])]);
  }
  const place = (id:string):JsonObject => {
    const source=byId.get(id);
    if (!source || active.has(id)) throw new TypeError("Broken or recursive discussion placement");
    if (seen.has(id)) return {ref:{kind:"include",id}};
    seen.add(id);active.add(id);
    const {parent,...item}=source, children=inside.get(id);
    if(children?.length) item["messages"]=children.map(place);
    active.delete(id);
    return item;
  };
  const main=order.main.map(place);
  const members=new Set([...inside.values()].flat());
  for(const id of byId.keys()) if(!seen.has(id) && !members.has(id)) {
    limits.push({code:"message_order_unknown",at:"/messages/"+main.length});
    main.push(place(id));
  }
  if(seen.size!==byId.size) throw new TypeError("Unreachable discussion members");
  return main;
}

/** Parents are extraction evidence. Only the resulting ordered sequences reach disk. */
export function orderMessages(items: JsonObject[], current: string|undefined, placement:JsonValue|undefined, limits:JsonObject[], parentGraph = false):JsonObject[] {
  const byId=new Map(items.map(m=>[String(m["id"]),m]));
  if(byId.size!==items.length) throw new TypeError("Duplicate source message id");
  let result:JsonObject[];
  const unanchored = new Set<string>();
  if(isJsonObject(placement)) result=placeDiscussions(byId,placement as Order,limits);
  else {
    const children=new Map<string,string[]>(), roots:string[]=[], selected=new Set<string>(), referenced=new Set<string>();
    for(const [id,item] of byId){
      const parent=item["parent"];
      if(typeof parent==="string" && byId.has(parent)){
        const a=children.get(parent)??[];a.push(id);children.set(parent,a);
      } else roots.push(id);
      for(const r of rows(item["refs"])) referenced.add(String(r["id"]));
    }
    for(let id=current;id&&byId.has(id);){
      if(selected.has(id)) throw new TypeError("Cycle in selected route");
      selected.add(id);id=byId.get(id)!["parent"] as string|undefined;
    }
    let visited=0;
    // A forest is a choice at the beginning of the conversation. No synthetic
    // speaker, message or predecessor is needed. Use the same operation inside
    // each route, preserving the original order even when current is elsewhere.
    function alternatives(ids: string[], atStart=false): JsonObject[] {
      const branches:JsonObject[][]=[];
      let choice:string|undefined;
      for(const child of ids){
        const path=route(child);
        if(!path.length)continue;
        const head=path[0]!;
        // A missing predecessor can never be inferred from the adjacent route.
        const loose=atStart && byId.get(child)!["parent"]!==undefined;
        if (head["branches"]) {
          // Empty structural roots collapse into the surrounding fork.
          for(const branch of head["branches"] as JsonObject[][]){
            branches.push(branch);
            if(loose)unanchored.add(messageId(branch[0]!));
          }
          if(selected.has(child))choice=head["selected"] as string|undefined;
        } else {
          if(loose)unanchored.add(messageId(head));
          if(selected.has(child))choice=messageId(head);
          branches.push(path);
        }
      }
      if(branches.length<2)return branches[0]??[];
      return [{branches,...(choice?{selected:choice}:{})}];
    }
    function route(start:string):JsonObject[] {
      const list:JsonObject[]=[];
      let id:string|undefined=start;
      while(id) {
        const {parent,...m}=byId.get(id)!;
        visited++;
        const siblings:string[]=children.get(id)??[];
        const shell=!rows(m["content"]).length && !m["speaker"] && !m["timestamp"] && !rows(m["marks"]).length && !rows(m["refs"]).length && !referenced.has(id);
        if(!shell)list.push(m);
        if(siblings.length<2){id=siblings[0];continue;}
        for (const step of alternatives(siblings)) list.push(step);
        break;
      }
      return list;
    }
    // A chronology with no relationship field (e.g. a version log) is
    // already ordered. IDs alone are not evidence for parallel routes.
    const tree=parentGraph || items.some(m=>typeof m["parent"]==="string");
    result=tree ? alternatives(roots,true) : roots.flatMap(route);
    if(visited!==byId.size) throw new TypeError("Cycle in source message graph");
  }
  const paths=new Map<string,string>();
  visitSequence(result,{message(m,path){paths.set(String(m["id"]),path);}});
  for(const id of unanchored) limits.push({code:"message_order_unknown",at:paths.get(id)!});
  for(const l of limits) if(typeof l["at"]==="string") {
    const match=/^\/messages\/(?:items\/)?(\d+)(\/.*)?$/u.exec(l["at"]);
    if(!match || l["code"]==="message_order_unknown")continue;
    const path=paths.get(String(items[Number(match[1])]?.["id"]));
    if(path)l["at"]=path+(match[2]??"");else delete l["at"];
  }
  return result;
}
