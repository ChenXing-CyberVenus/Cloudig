import { parseFragment, type DefaultTreeAdapterTypes as Tree } from "parse5";
import type { JsonObject,JsonValue } from "../../core/contracts/types.mts";
import type { RecordExtractionObserver } from "../../app/parser/adapter.mts";
import { iso,list,obj,str } from "./surface-record.mts";

type Element = Tree.Element;
const text=(n:Tree.Node):string=>"value" in n?n.value:"childNodes" in n?n.childNodes.map(text).join(""):"";
function descendants(n:Element):Element[]{
  return n.childNodes.flatMap(c=>"tagName" in c?[c,...descendants(c)]:[]);
}
const classes=(n:Element)=>n.attrs.find(a=>a.name==="class")?.value.split(/\s+/u)??[];
const at=(v:JsonValue|undefined,...keys:number[])=>keys.reduce<JsonValue|undefined>((r,k)=>Array.isArray(r)?r[k]:undefined,v);
const ids=(c:JsonObject)=>Array.isArray(c["native_turns"])?c["native_turns"].map(t=>str(at(t,0,1))).filter(Boolean):[];

// A line consisting only of a list or quote marker and a block attachment
// has no separate Markdown text. Keep captions and surrounding prose intact.
function slotPrefix(prefix:string):string{
  return /^(?:[ \t]{0,3}>[ \t]?)*[ \t]{0,3}(?:(?:[*+-]|\d{1,9}[.)])[ \t]+)?$/u.test(prefix)?"":prefix;
}

// Gemini stores some follow-up choices as literal tags in native task answers.
// Only consume a complete, understood group. Keep unknown markup as written.
function taskChoices(lines:string[],start:number){
  if(!/^ {0,3}<ElicitationsGroup\s/u.test(lines[start]!))return;
  function attrs(line:string,name:string){
    const node=parseFragment(line.trim()).childNodes;
    if(node.length!==1||!("tagName" in node[0]!)||node[0].tagName!==name||node[0].childNodes.length)return;
    return Object.fromEntries(node[0].attrs.map(a=>[a.name,a.value]));
  }
  const group=attrs(lines[start]!,"elicitationsgroup");
  if(!group?.["message"]||Object.keys(group).length!==1)return;
  const options:string[]=[],queries:string[]=[];
  for(let j=start+1;j<lines.length;j++){
    const row=lines[j]!.trim();
    if(!row)continue;
    if(row==="</ElicitationsGroup>"&&options.length)
      return {end:j,data:{kind:"suggested_replies",title:group["message"],options,queries}};
    if(!row.startsWith("<Elicitation ")||!row.endsWith("/>"))return;
    const item=attrs(row,"elicitation");
    if(!item?.["label"]||!item["query"]||Object.keys(item).length!==2)return;
    options.push(item["label"]);queries.push(item["query"]);
  }
}
// A task's own structured answer may contain cards at exact standalone
// placeholders. Keep unrelated URLs (including examples in code) untouched.
export function taskAnswerBlocks(answer:string,turn:JsonValue,deliveries?:ReadonlyMap<string,JsonObject>):JsonObject[]{
  const raw=at(turn,3,0,0,12,34), cards=new Map<string,JsonObject>();
  for(const row of Array.isArray(raw)?raw:[]){
    const key=str(at(row,0,0)),data=obj(at(row,1));
    const mail=at(data["133"],2),event=at(data["103"],1,0);
    if(!key)continue;
    if(Array.isArray(mail)){
      cards.set(key,{kind:"mail",fields:{subject:str(mail[1]),body:str(mail[2]),to:mail[3]??[],cc:mail[4]??[],bcc:mail[5]??[]}});
    }else if(Array.isArray(event)){
      cards.set(key,{kind:"calendar",title:str(event[2]),body:str(event[3]),when:str(event[4]),url:str(event[1])});
    }
  }
  const blocks:JsonObject[]=[],buffer:string[]=[];
  function flush(){
    const body=buffer.join("\n").replace(/^\n+|\n+$/gu,"");buffer.length=0;
    if(body.trim())blocks.push({type:"markdown",text:body});
  }
  let fence="";
  const lines=answer.split(/\r?\n/u);
  for(let i=0;i<lines.length;i++){
    const line=lines[i]!;
    const marker=/^ {0,3}(\x60{3,}|~{3,})/u.exec(line)?.[1];
    if(marker){
      if(!fence)fence=marker;
      else if(marker.startsWith(fence)&&line.trim()===marker)fence="";
      buffer.push(line);continue;
    }
    if(fence){buffer.push(line);continue;}
    const choices=taskChoices(lines,i);
    if(choices){
      flush();blocks.push({type:"box",format:"structured",source:"gemini.google.com_agent_card",data:choices.data});
      i=choices.end;continue;
    }
    const fileSlot=/\[file-tag: ([^\]\n]+)\]\s*$/u.exec(line);
    const delivery=deliveries?.get(fileSlot ? fileSlot[0].trim() : line.trim());
    if(delivery){
      if(fileSlot?.index)buffer.push(slotPrefix(line.slice(0,fileSlot.index)));
      flush();blocks.push(structuredClone(delivery));continue;
    }
    const card=cards.get(line.trim());
    const tag=fileSlot&&(!fileSlot.index||/\s/u.test(line.charAt(fileSlot.index-1)))?fileSlot:null;
    const ref=/^https?:\/\/googleusercontent\.com\/(generated_video_content|immersive_entry_chip)\/[\w-]+$/u.exec(line);
    if(card || tag || ref){
      if(tag?.index)buffer.push(slotPrefix(line.slice(0,tag.index)));
      flush();
      const data=card??{kind:"delivery",file:tag?.[1]??"",media:ref?.[1]??"",source:tag?tag[0].trim():line};
      blocks.push({type:"box",format:"structured",source:"gemini.google.com_agent_card",data});
    }else buffer.push(line);
  }
  flush();return blocks;
}

export interface AgentSurface {
  fileKeys:string[];
  metadata:JsonObject;
  project(node:Element,take:(key:string)=>JsonObject|undefined):JsonObject[]|undefined;
}

/** Timeline ownership comes from native IDs. The archived DOM supplies positions. */
export class GeminiAgent {
  readonly main:string[];
  readonly tasks:JsonObject[];
  readonly cards=new Map<string,JsonObject[]>();
  readonly #outputs=new Map<string,JsonObject[]>();
  readonly #deliveries=new Map<string,Map<string,JsonObject>>();
  // A delayed result can be delivered by a different main turn. Resolve only
  // exact, unique native records. Slot numbers, titles and filenames are local.
  readonly #artifacts=new Map<string,{owner:string;key:string;native:JsonValue}|null>();
  readonly #published=new Map<string,JsonObject>();
  constructor(payload:JsonObject,rich:JsonObject) {
    for(const a of list(rich["artifacts"])){
      const native=a["native_record"], id=str(at(native,0)), owner=str(a["message_id"]),key=str(a["key"]);
      if(id && native && owner && key)this.#artifacts.set(id,this.#artifacts.has(id)?null:{owner,key,native});
    }
    this.main=list(payload["messages"]).map(m=>str(m["source_id"]));
    this.tasks=list(rich["task_children"]).filter(c=>this.main.includes(str(c["owner_message_id"])));
    for(const turn of list(obj(payload["timeline"])["turns"])){
      this.cards.set(str(turn["turn_id"]),list(turn["cards"]));
      this.#outputs.set(str(turn["turn_id"]),list(turn["related_outputs"]));
    }
  }
  // The host presents these outputs too. Reuse its resource IDs, never infer a
  // child from the file name, global slot number or relative position.
  linkOutputs(m:JsonObject,attachments:JsonValue[],blocks:JsonObject[],
    byKey:(field:string,key:string)=>JsonObject|undefined):void {
    if(m["role"]!=="assistant")return;
    for(const value of this.#artifacts.values()){
      if(!value || value.owner!==m["source_id"])continue;
      const block=byKey("artifact_key",value.key);
      if(block)this.#published.set(JSON.stringify([value.owner,value.key]),block);
    }
    const rows=this.#outputs.get(str(m["turn_id"]))??[];
    for(const row of rows){
      const conversation=str(row["conversation_id"]),turn=str(row["turn_id"]),slot=str(row["task_slot"]);
      if(!conversation||!turn||!slot||!m["source_id"])continue;
      const tasks=this.tasks.filter(c=>c["owner_message_id"]===m["source_id"]&&c["conversation_id"]===conversation&&ids(c).includes(turn));
      if(tasks.length!==1||rows.filter(x=>x["conversation_id"]===conversation&&x["turn_id"]===turn&&x["task_slot"]===slot).length!==1)continue;
      let block:JsonObject|undefined;
      if(row["kind"]==="file"){
        const matches=attachments.flatMap((a,i)=>{
          const file=obj(a),source=obj(file["task_origin"]);
          if(source["conversation_id"]!==conversation||source["turn_id"]!==turn)return [];
          const same=row["file_key"] ? file["file_key"]===row["file_key"] :
            !file["file_key"] && !!file["name"] && file["name"]===row["name"] && slot==="[file-tag: "+file["name"]+"]";
          return same&&blocks[i]?[blocks[i]!]:[];
        });
        if(matches.length===1)block=matches[0];
      }else{
        const fields=["artifact_key","document_id","image_key"].filter(k=>str(row[k]));
        if(fields.length===1)block=byKey(fields[0]!,str(row[fields[0]!]));
      }
      if(!block)continue;
      const key=JSON.stringify([conversation,turn]);
      const mapped=this.#deliveries.get(key)??new Map<string,JsonObject>();
      mapped.set(slot,block);this.#deliveries.set(key,mapped);
    }
  }
  surface(m:JsonObject,attachments:JsonValue[]):AgentSurface {
    const marks=list(m["reactions"]).flatMap(r=>{
      const emoji=str(r["emoji"]),actor=str(r["actor"]),created=iso(Number(r["timestamp_micros"])/1000);
      if(!emoji||r["target"]&&r["target"]!==m["source_id"])return [];
      const author={...(["assistant","user"].includes(actor)?{role:actor}:{}),...(created?{created_at:created}:{})};
      return [{kind:"emoji",value:emoji,count:1,...(Object.keys(author).length?{authors:[author]}:{})}];
    });
    const refs=list(m["quotes"]).flatMap(q=>{
      const task=this.tasks.find(t=>t["conversation_id"]===q["task_id"]);
      const target=task?ids(task)[0]:str(q["target"]);
      return target&&(task||this.main.includes(target))?[{kind:"reply_to",id:target,...(str(q["text"])?{excerpt:str(q["text"])}:{})}]:[];
    });
    const cards=m["role"]==="assistant"?this.cards.get(str(m["turn_id"]))??[]:[];
    let quote=0,card=0;
    return {
      metadata:{...(marks.length?{marks}:{}),...(refs.length?{refs}:{})},
      fileKeys:attachments.map(a=>str(obj(a)["file_key"])||(!obj(a)["file_key"]&&obj(a)["kind"]==="file"&&str(obj(a)["name"])?"name:"+str(obj(a)["name"]):"")),
      project(n,take){
        const cls=classes(n);
        if(cls.includes("gemini-message-time")||cls.includes("gemini-response-model"))return [];
        if(cls.includes("ga-reaction")&&marks.some(r=>r.value===text(n).trim()))return [];
        if(cls.includes("ga-quote")&&refs.length===list(m["quotes"]).length&&quote++<refs.length)return [];
        if(cls.includes("ga-card")){
          const d=cards[card++]; if(!d)return;
          const elems=descendants(n), title=elems.find(c=>c.tagName==="strong"),body=elems.find(c=>classes(c).includes("plain-text"));
          const options=elems.filter(c=>c.tagName==="li").map(c=>text(c).trim());
          return [{type:"box",format:"structured",source:"gemini.google.com_agent_card",data:{...d,
            ...(title?{title:text(title).trim()}:{}),...(body?{body:text(body)}:{}),...(options.length?{options}:{}),text:text(n)}}];
        }
        if(cls.includes("ga-file")){
          const file=descendants(n).find(c=>c.tagName==="osis-file");
          const label=descendants(n).find(c=>c.tagName==="b");
          const block=take(file?.attrs.find(a=>a.name==="data-key")?.value??(label?"name:"+text(label).trim():""));
          if(block)return [block];
        }
        return;
      }
    };
  }
  children(messages:JsonObject[],record:RecordExtractionObserver){
    const groups:JsonObject[]=[];
    for(const task of this.tasks){
      const turns=task["native_turns"]; if(!Array.isArray(turns))continue;
      const members:string[]=[];
      for(const turn of turns){
        const id=str(at(turn,0,1)); if(!id)continue;
        const question=str(at(turn,2,0,0)),answer=str(at(turn,3,0,0,1,0));
        const events=at(turn,3,4), steps:JsonObject[]=[];
        for(const e of Array.isArray(events)?events:[]){
          const summary=str(at(e,12,3));
          if(summary && steps.at(-1)?.["text"]!==summary)steps.push({type:"reasoning_summary",text:summary,format:"markdown"});
          const calls=at(e,12,0);
          for(const c of Array.isArray(calls)?calls:[])if(str(at(c,0)))steps.push({type:"tool",kind:"activity",title:str(at(c,0)),name:str(at(c,4))||str(at(c,0)),input:c});
        }
        const content:JsonObject[]=[];
        if(question)content.push({type:"status",title:str(task["title"])||"Gemini",text:question,format:"markdown"});
        if(steps.length)content.push({type:"reasoning",title:str(task["title"])||"Gemini",content:steps});
        if(answer){
          const deliveries=new Map(this.#deliveries.get(JSON.stringify([task["conversation_id"],id])));
          const native=at(turn,3,0,0,30);
          if(Array.isArray(native))for(const [index,item] of native.entries()){
            const record=this.#artifacts.get(str(at(item,0)));
            if(!record || JSON.stringify(record.native)!==JSON.stringify(item))continue;
            const block=this.#published.get(JSON.stringify([record.owner,record.key]));
            const slot="http://googleusercontent.com/immersive_entry_chip/"+index;
            if(block)for(const url of [slot,slot.replace("http:","https:")]){
              if(!deliveries.has(url))deliveries.set(url,block);
            }
          }
          content.push(...taskAnswerBlocks(answer,turn,deliveries));
        }
        if(!content.length)content.push({type:"status",title:str(task["status"])||"Gemini"});
        record.message(messages.length,{id,role:"assistant",sourceId:"agent-thread:gemini:"+str(task["conversation_id"]),name:str(task["title"])||"Gemini"});
        messages.push({role:"assistant",content});members.push(id);
      }
      if(members.length)groups.push({host:str(task["owner_message_id"]),members});
    }
    return groups.length?{main:this.main,groups}:undefined;
  }
}
