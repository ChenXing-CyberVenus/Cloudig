import type { JsonObject, JsonValue } from "../contracts/types.mts";
import { messageId, rows, visitSequence } from "./sequence.mts";

/** Internal occurrences only. A definition and its inclusions have separate page anchors.
 * An inclusion never follows the source's next sibling. Its original is addressable for
 * opening nested discussions without recursively copying a shared graph into IPC. */
export function readingOccurrences(sequence: JsonObject[]): JsonObject[] {
  const defs=new Map<string,JsonObject>(), result:JsonObject[]=[];
  visitSequence(sequence,{message(m) { defs.set(String(m["id"]),m); }});
  const occupied = new Set(defs.keys()), occurrences=new Map<string,number>();
  const unique=(stem:string) => {
    let key=stem;
    while(occupied.has(key)) key="@"+key;
    occupied.add(key);
    return key;
  };
  function place(seq:JsonObject[], owner:string|undefined, depth:number, previous?:string, selected?:JsonValue) {
    for (const item of seq) {
      if (item["branches"]) {
        for (const route of item["branches"] as JsonObject[][]) place(route,owner,depth,previous,item["selected"]);
        return;
      }
      const original=messageId(item), def=defs.get(original)!;
      const {messages, ...body}=def;
      let id=original;
      if (!item["id"]) {
        const n=(occurrences.get(original)??0)+1;
        occurrences.set(original,n);
        id=unique("@include/"+n+"/"+original);
      }
      result.push({...body,id,...(id!==original?{included_id:original}:{}),
        ...(previous?{parent:previous}:{}), ...(owner?{inside:owner,level:depth}:{}),
        ...(selected===original?{chosen:true}:{}),
        ...(rows(messages).length?{has_children:true}:{})});
      if (id===original && messages) place(rows(messages),id,depth+1);
      previous=id;
      selected=undefined;
    }
  }
  place(sequence,undefined,0);
  return result;
}

/** Parent edges in this short-lived view mean only "previous on this route".
 * Independent child lists may coexist with the continuation of their host. */
export function selectedSequence(messages:JsonObject[], selectedLeaf?:string, choices:Readonly<Record<string,string>>={}) {
  const index=new Map<string,number>(), next=new Map<string,string[]>(), inside=new Map<string,string[]>();
  const controls=new Map<number,JsonObject>();
  for (const [i,m] of messages.entries()) {
    const id=String(m["id"]); index.set(id,i);
    const map=m["parent"]?next:inside, key=String(m["parent"]??m["inside"]??"");
    const ids=map.get(key)??[]; ids.push(id); map.set(key,ids);
  }
  const get=(id:string)=>messages[index.get(id)!]!;
  const preferred=new Set<string>();
  let cursor=selectedLeaf;
  while (cursor && index.has(cursor) && !preferred.has(cursor)) {
    preferred.add(cursor);
    const m=get(cursor);
    cursor=(m["parent"]??m["inside"]) as string|undefined;
  }
  const leaves=[...index.keys()].filter(id=>!next.has(id)), path:number[]=[];
  const rootKey=(owner:string)=>{
    let k="@sequence/"+owner;
    while(index.has(k))k="@"+k;
    return k;
  };
  let current:string|undefined, known=true;
  for(let siblings=inside.get("");siblings?.length;){
    const id:string|undefined=siblings.length===1?siblings[0]:siblings.find(v=>get(v)["chosen"]);
    if(!id){known=false; break;}
    current=id;siblings=next.get(id);
  }
  function follow(owner:string):string|undefined {
    let prev:string|undefined;
    for(let siblings=inside.get(owner);siblings?.length;){
      let id:string=siblings[0]!;
      if(siblings.length>1) {
        const key=prev??rootKey(owner);
        const chosen=Object.hasOwn(choices,key)?choices[key]:undefined;
        id=chosen&&siblings.includes(chosen)?chosen:siblings.find(x=>preferred.has(x))
          ??siblings.find(x=>get(x)["chosen"])??id;
        const at=siblings.indexOf(id);
        controls.set(index.get(id)!,{parent:key,selected:id,index:at,total:siblings.length,
          ...(at?{previous:siblings[at-1]!}:{}),...(at+1<siblings.length?{next:siblings[at+1]!}:{})});
      }
      path.push(index.get(id)!);
      if(inside.has(id)) follow(id);
      prev=id;siblings=next.get(id);
    }
    return prev;
  }
  const end=follow("");
  const selected=selectedLeaf&&leaves.includes(selectedLeaf)&&path.includes(index.get(selectedLeaf)!)?selectedLeaf:end;
  return {tree:true,path,leaves,controls,...(known&&current?{current}:{}),...(selected?{selected}:{})};
}
