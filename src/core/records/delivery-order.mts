import type { JsonObject } from "../contracts/types.mts";

export function sandboxCell(cell:string) {
  const m=/^\s*\[([^\]\r\n]+)\]\(sandbox:(\/[^()\s]+)\)\s*$/u.exec(cell);
  if(!m)return;
  try { return {label:m[1]!, path:decodeURIComponent(m[2]!)}; } catch {return;}
}

// Only an unambiguous, complete inventory can reorder an entire delivery.
// New sources supply exact paths. Older JSON has lost them, so additionally
// require a one-to-one match of ALL labels, path leaves and card names.
export function downloadInventory<T>(cells:readonly string[], files:readonly T[],
  name:(f:T)=>string|undefined, path?:(f:T)=>string|undefined):T[]|undefined {
  if(files.length<2 || cells.length!==files.length)return;
  const byKey=new Map(files.map(f=>[path?path(f):name(f),f]));
  if(byKey.size!==files.length||byKey.has(undefined))return;
  const ordered:T[]=[];
  for(const raw of cells){
    const cell=sandboxCell(raw);
    if(!cell)return;
    const leaf=cell.path.split("/").at(-1);
    if(!path && leaf!==cell.label)return;
    const key=path?cell.path:leaf, file=byKey.get(key);
    if(!file)return;
    byKey.delete(key);
    ordered.push(file);
  }
  return ordered;
}

// Recover placement without mutating a saved record. Only in an assistant's
// own reply, before trailing references, never across messages or branches.
export function deliveryOrder(content:JsonObject[],resources:ReadonlyMap<string,JsonObject>,paths?:ReadonlyMap<JsonObject,string>, inline?:ReadonlySet<JsonObject>):JsonObject[] {
  const cards=content.filter(b=>b["type"]==="attachment");
  if(!cards.length)return content;
  const meta=(b:JsonObject)=>resources.get(String(b["resource"]));
  const name=(b:JsonObject)=>meta(b)?.["name"] as string|undefined;
  const relocate=new Set<JsonObject>();
  const files=cards.filter(b=>!!paths?.has(b)||(!paths && (!b["text"]||meta(b)?.["availability"]==="metadata_only")));
  let order:JsonObject[]|undefined, conflict=false;
  for(let i=0;i<content.length;i++){
    const b=content[i]!, prev=content[i-1];
    if(prev?.["type"]==="image" && b["type"]==="attachment" && prev["purpose"]!=="attachment-thumbnail" &&
        (paths ? inline?.has(b) :
          (prev["resource"]===b["resource"] && !!b["text"]) ||
          (!!name(b) && name(prev)===name(b) && meta(b)?.["availability"]==="metadata_only" &&
            meta(prev)?.["kind"]==="image" && cards.filter(c=>name(c)===name(b)).length===1))) {
      relocate.add(b);
    }
    if(files.length<2||b["type"]!=="markdown"||typeof b["text"]!=="string"||!b["text"].includes("](sandbox:"))continue;
    let fence="", table=false;
    let cells:string[]=[];
    const finish=()=>{
      const found=downloadInventory(cells,files,name,paths?b=>paths.get(b):undefined);
      cells=[];
      if(found){
        if(order && order.some((entry,i)=>entry!==found[i]))conflict=true;
        else order=found;
      }
    };
    for(const line of b["text"].split(/\r?\n/u)){
      if(fence){if(line.trim().startsWith(fence)&&!line.trim().split(fence[0]!).join(""))fence="";continue;}
      const marker=/^ {0,3}(`{3,}|~{3,})/u.exec(line);
      if(marker){finish();fence=marker[1]!;continue;}
      if(!/^ {0,3}\|/u.test(line)){finish();table=false;continue;}
      if(/^\s*\|\s*:?-+:?\s*\|/u.test(line)){finish();table=true;continue;}
      if(!table)continue;
      for(const cell of line.split("|"))if(sandboxCell(cell))cells.push(cell);
    }
    finish();
  }
  if(conflict)order=undefined;
  if(!order&&!relocate.size)return content;
  const tail=order ? [...[...relocate].filter(b=>!order!.includes(b)), ...order] : [...relocate];
  const moved=new Set(tail);
  const remaining=content.filter(b=>!moved.has(b));
  let end=remaining.length;
  while(end && ["citations","references"].includes(String(remaining[end-1]!["type"])))end--;
  remaining.splice(end,0,...tail);
  return remaining;
}
