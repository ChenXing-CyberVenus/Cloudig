import { isJsonObject, type JsonObject, type JsonValue } from "../../core/contracts/types.mts";
import { inertHtmlFragment } from "./inert-html.mts";
import { safeVirtualPath } from "./claude-interactive.mts";
import { WorkResources } from "./work-resources.mts";
import { projectMistralSlides, prepareMistralSlideRenderer } from "./mistral-slides.mts";

const text = (v: JsonValue | undefined): string | undefined => typeof v === "string" && v.length ? v : undefined;
const list = (v: JsonValue | undefined): JsonObject[] => Array.isArray(v) ? v.filter(isJsonObject) : [];
// The provider records both queries and mutations as tool calls. Keep the
// actual operation and outcome, never infer a creation from a task name.
export function mistralSchedule(chunk:JsonObject):JsonObject|undefined {
  const meta=chunk["publicMetadata"], d=isJsonObject(meta)?meta["display"]:undefined;
  if(!isJsonObject(d)||d["kind"]!=="scheduled_task_action"||!text(d["operation"]))return;
  const unpack=(value:JsonValue|undefined):JsonObject=>{
    if(typeof value==="string")try{value=JSON.parse(value);}catch{return {};}
    return isJsonObject(value)?value:{};
  };
  const args=unpack(chunk["publicArguments"]),result=unpack(chunk["publicResult"]);
  const ids=new Set([text(d["taskId"]),text(args["taskId"]),text(result["taskId"])].filter(Boolean));
  if(ids.size>1)return;
  const interrupted=chunk["isInterrupted"]===true;
  const states=[chunk["success"],result["success"]];
  const outcome=interrupted?"interrupted":states.includes(false)?"failed":states.includes(true)?"success":"recorded";
  const operation=d["operation"]!;
  const schedule=d["schedule"]??args["schedule"];
  const name=text(d["taskName"])??text(args["name"]);
  const id=[...ids][0];
  return {type:"box",source:"chat.mistral.ai_schedule",format:"structured",data:{
    operation,outcome,...(operation!=="list"?{...(id?{id}:{}),...(name?{name}:{}),...(isJsonObject(schedule)?{schedule}:{})}:{})
  }};
}

export class MistralWork {
  readonly #canvases = new Map<string, JsonObject>();
  readonly #resources = new Map<string, JsonObject>();
  readonly #used = new Set<string>();
  readonly pool: WorkResources;
  readonly #chunks=new Map<string,JsonValue[]>();
  chunks(owner:string){return this.#chunks.get(owner);}
  hasCanvasSource(owner:string,source:string){
    return [...this.#canvases.values()].some(raw=>String(raw["message_id"])+"::"+String(raw["message_version"]??0)===owner &&
      text(raw["source"])?.trim()===source.trim());
  }
  readonly #payload: JsonObject;
  readonly #code: JsonObject;
  isSession(source?:JsonObject):boolean {
    const session=this.#code["session"];
    if (!isJsonObject(session) || source?.["surface"]!=="code") return false;
    if(!text(session["id"]) || session["id"]!==source["conversation_id"] ||
       !text(session["projectId"]) || session["projectId"]!==source["project_id"] ||
       list(this.#payload["messages"]).some(row=>row["sessionId"]!==session["id"]))
      throw new TypeError("Mistral Code session ownership mismatch");
    const lineage=session["lineage"];
    const root=isJsonObject(lineage)&&lineage["rootSessionId"]||session["id"];
    const candidates=list(this.#code["children"]);
    const seen=new Map<string,JsonObject>();
    const collect=(parent:JsonObject,target:Map<string,JsonObject>)=>{
      for(const item of candidates){
        const sub=item["session"];if(!isJsonObject(sub))continue;
        const link=sub["lineage"],id=text(sub["id"]);
        if(!id || id===session["id"] || !isJsonObject(link)||link["relation"]!=="subagent"||
          sub["projectId"]!==session["projectId"]||link["parentSessionId"]!==parent["id"]||link["rootSessionId"]!==root)continue;
        if(seen.has(id)||list(item["messages"]).some(m=>m["sessionId"]!==id))throw new TypeError("Invalid Mistral subagent history");
        const child={...item};seen.set(id,child);target.set(id,child);
        const nested=new Map<string,JsonObject>();collect(sub,nested);
        if(nested.size)child["children"]=[...nested.values()];
      }
    };
    collect(session,this.#pendingChildren);
    return true;
  }
  #file(owner:string,meta:JsonObject):JsonObject {
    const id=text(meta["resource_id"]);
    const r=id && this.#resources.get(id);
    if(id && (!r || r["asset_key"]!==owner)) throw new TypeError("Mistral file outside message");
    // Light may replace the delivered image (even a WebP) with a smaller WebP.
    // Its own metadata and signature remain authoritative for the preview.
    const size=meta["delivered_size"]??meta["size"];
    const digest = text(meta["delivered_sha256"]) ?? text(meta["sha256"]);
    if (r && this.#light && r["provenance"] === "inline-image" && r["mime"] === "image/webp") {
      const preview = this.pool.add(r);
      const saved = this.pool.values.find(v=>v["id"]===preview)!;
      if (saved["mime"] !== r["mime"]) throw new TypeError("Mistral preview MIME mismatch");
      if ((digest && saved["sha256"] !== digest) || saved["mime"] !== meta["mime"] || (typeof size === "number" && saved["bytes"] !== size)) {
        saved["original"] = {name:meta["name"]??"File", ...(meta["mime"] ? {mime:meta["mime"]}:{}),
          ...(typeof size === "number" ? {bytes:size}:{}), ...(digest ? {sha256:digest}:{})};
        saved["name"] = (text(meta["name"]) ?? "image").replace(/\.[^./]+$/u,"") + ".preview.webp";
        return {type:"image", resource:preview, ...(meta["name"] ? {alt:meta["name"]}:{})};
      }
      return {type:"attachment",resource:preview};
    }
    const resource = this.pool.add(r ? {...r,...(typeof size==="number"?{size}:{}),...(digest?{sha256:digest}:{})} :
      {name:meta["name"]??"File",mime:meta["mime"]??"application/octet-stream",metadata_only:true,identity:[owner,meta["index"]!]});
    return {type:"attachment",resource};
  }
  reads(owner:string,index:number,chunk:JsonObject):JsonObject[]{
    const session=this.#code["session"];
    if(!isJsonObject(session))return [];
    return list(this.#code["reads"]).filter(r=>r["key"]===owner && r["session_id"]===session["id"] &&
      String(r["message_id"])+"::0"===owner && r["index"]===index && r["tool_id"]===chunk["id"] &&
      r["complete"]===true && r["resource_id"]).map(r=>this.#file(owner,r));
  }
  readonly #pendingChildren=new Map<string,JsonObject>();
  children(chunk:JsonObject):JsonObject[]{
    if(!this.#pendingChildren.size)return [];
    const parse=(v:JsonValue|undefined):JsonObject=>{
      if(isJsonObject(v))return v;
      if(typeof v==="string"&&v.startsWith("{"))try{const j=JSON.parse(v);if(isJsonObject(j))return j;}catch{/* text result */}
      return {};
    };
    const args=parse(chunk["publicArguments"]),ui=parse(args["toolUIState"]);
    const refs=[chunk,args,ui,parse(ui["result"]),parse(chunk["publicResult"])].flatMap(x=>[text(x["childSessionId"]),text(x["subagentId"])]).filter(Boolean);
    if(!refs.length||/\.list$/u.test(String(chunk["name"])))return [];
    const matches=[...this.#pendingChildren].filter(([id,child])=>{
      const sub=child["session"];
      return isJsonObject(sub)&&refs.every(k=>k===id||k===sub["externalSessionId"]);
    });
    if(matches.length!==1)return [];
    const [id,child]=matches[0]!;
    this.#pendingChildren.delete(id);
    return [{type:"box",source:"chat.mistral.ai_subagent",format:"structured",data:child}];
  }
  sessionEnd():JsonObject[]{
    const session=this.#code["session"];
    if(!isJsonObject(session))return [];
    const result:JsonObject[]=[];
    for(const child of this.#pendingChildren.values())result.push({type:"box",source:"chat.mistral.ai_subagent",format:"structured",data:child});
    for(const a of list(this.#code["artifacts"]))if(a["sessionId"]===session["id"])
      result.push({type:"box",source:"chat.mistral.ai_artifact",format:"structured",data:a});
    return result;
  }
  step(owner:string,index:number,chunk:JsonObject): JsonObject[]|undefined {
    switch(chunk["type"]){
      case "file_reference":{
        const file=list(this.#payload["files"]).find(f=>f["key"]===owner && f["index"]===index);
        if(file) return [this.#file(owner,file)];
        const name=text(chunk["fileAlt"]);
        return name?[this.#file(owner,{name,index})]:undefined;
      }
      case "task_callback":return [{type:"box",source:"chat.mistral.ai_callback",format:"structured",
        data:{name:chunk["callbackName"]??"",input:chunk["input"]??null,result:chunk["result"]??null}}];
      case "compaction":return [{type:"tool",kind:"activity",name:"compaction",status:text(chunk["status"])??"recorded",output:chunk}];
      case "subagent_task":case "subagent_spawn_activity":case "subagent_operation":
        return [{type:"tool",kind:"activity",name:chunk["type"],output:chunk},...this.children(chunk)];
      default:return;
    }
  }
  interfaces(owner:string,index:number,body:string,images:Map<number,string>){
    const slots=list(this.#payload["interfaces"]);
    const out:{block:JsonObject;start:number;end:number;slot:number}[]=[];
    const fence=/^ {0,3}(\x60{3,}|~{3,})openui-lang[ \t]*\r?\n([\s\S]*?)^ {0,3}\1[ \t]*\r?$/gimu;
    for(const match of body.matchAll(fence)){
      const start=match.index, source=match[2]!.trim();
      const slot=slots.findIndex(x=>x["key"]===owner&&x["index"]===index&&x["offset"]===start);
      const spec=slots[slot], aliases:JsonObject[]=[], files:JsonObject[]=[];
      for(const pair of Array.isArray(spec?.["images"])?spec["images"]:[]){
        if(!Array.isArray(pair)||typeof pair[0]!=="string"||typeof pair[1]!=="string")continue;
        const row=this.#resources.get(pair[1]);
        const link=Array.isArray(spec?.["links"])?spec["links"].find(item=>Array.isArray(item)&&item[0]===pair[0]):undefined;
        const resource=row && row["asset_key"]===owner ? this.pool.add(row) : Array.isArray(link)&&typeof link[1]==="number"?images.get(link[1]):undefined;
        if(resource){
          const path="image-"+files.length;
          aliases.push({url:pair[0],path});files.push({path,resource});
        }
      }
      out.push({slot,start,end:start+match[0].length,block:{type:"box",source:"chat.mistral.ai_openui",format:"structured",
        data:{source,values:spec?.["values"]??[],images:aliases},...(files.length?{files}:{})}});
    }
    return out;
  }
  readonly #light: boolean;
  constructor(payload: JsonObject, pool: WorkResources, light = false) {
    this.#light = light;
    this.pool = pool;
    this.#payload = payload;
    for (const m of list(payload["messages"])) if (text(m["id"]) && Array.isArray(m["contentChunks"]))
      this.#chunks.set(String(m["id"])+"::"+String(m["version"]??0), m["contentChunks"]);
    this.#code = isJsonObject(payload["code"]) ? payload["code"] : {};
    for (const [field, target, id] of [["canvases", this.#canvases, "key"], ["resources", this.#resources, "id"]] as const) for (const raw of list(payload[field])) {
      const key = text(raw[id]); if (!key || target.has(key)) throw new TypeError(`Mistral Work ${field} has ambiguous identity`);
      target.set(key, raw);
    }
  }
  project(key: string, owner: string): JsonObject[] | undefined {
    const raw = this.#canvases.get(key); if (!raw) return;
    if (`${raw["message_id"]}::${raw["message_version"] ?? 0}` !== owner) throw new TypeError("Mistral Canvas belongs to a different message/version");
    if (this.#used.has(key)) return [];
    const files: JsonObject[] = [], seen = new Set<string>();
    for (const id of Array.isArray(raw["resource_ids"]) ? raw["resource_ids"] : []) {
      if (typeof id !== "string") continue;
      const resource = this.#resources.get(id);
      if (!resource || resource["asset_key"] !== key) throw new TypeError("Mistral Canvas file belongs to a different artifact/version");
      const name = text(resource["name"]);
      if (!name || !safeVirtualPath(name) || seen.has(name)) throw new TypeError("Mistral Canvas has ambiguous file paths");
      if (resource["status"] === "embedded" && !text(resource["data_url"])) throw new TypeError("Mistral embedded Canvas file has no bytes");
      const resourceId = this.pool.add(resource);
      if (resource["provenance"] === "native-canvas-source" && typeof raw["source"] === "string") {
        const saved = this.pool.values.find(r => r["id"] === resourceId)!;
        const bytes = Buffer.from((saved["data_base64"] as string[] ?? []).join(""), "base64");
        if (!bytes.equals(Buffer.from(raw["source"], "utf8"))) throw new TypeError("Mistral Canvas source and download bytes disagree");
      }
      files.push({ path: name, resource: resourceId }); seen.add(name);
    }
    const kind = text(raw["type"]), formats: Record<string, string> = { "text/html": "html", react: "react", table: "document", "text/markdown": "document", slides: "document" };
    let format = kind ? formats[kind] : undefined;
    const extension = format === "html" ? /\.html?$/iu : format === "react" ? /\.[jt]sx$/iu : /\.md$/iu;
    let entry = files.find(f => extension.test(String(f["path"])))?.["path"];
    const presentation = kind === "slides" ? projectMistralSlides(raw,this.#resources,this.pool) : undefined;
    if (presentation) {
      this.#used.add(key);
      if(typeof entry!=="string"){entry="__presentation__/source.md";files.unshift({path:entry,resource:this.pool.text(entry,String(raw["source"]??""),"text/markdown")});}
      return [{type:"box",source:"chat.mistral.ai_slides",format:"slides",...(text(raw["title"])?{title:raw["title"]!}:{}),
        files:[...files,...presentation.files],entry,data:{...presentation.data,rendered_file:presentation.entry}}];
    }
    if (kind === "spreadsheet" || kind === "slides" || kind === "presentation") {
      const preview = inertHtmlFragment(text(raw["preview_html"]) ?? "");
      if (preview) { format = "document"; entry = "__cloudig_read_view__.html"; files.unshift({ path: entry, resource: this.pool.text(String(entry), preview, "text/html") }); }
    }
    this.#used.add(key);
    if((kind==="mermaid" || kind==="image/svg+xml") && text(raw["source"])){
      const src=String(raw["source"]);
      const image=text(raw["preview_html"])?.match(/<img\b[^>]*?\bsrc=["'](data:image\/[^"']+)["']/iu)?.[1];
      return [{type:"diagram",format:kind==="mermaid"?"mermaid":"svg",source:src,...(image?{rendered:this.pool.add({data_url:image})}:{})}];
    }
    if(kind==="code" && text(raw["source"]))return [{type:"code",code:raw["source"]!,...(isJsonObject(raw["native"])&&text(raw["native"]["language"])?{language:raw["native"]["language"]!}:{})},...files.map(f=>({type:"attachment",resource:f["resource"]!}))];
    // Work canvases are embedded previews with an expand action. Project files
    // and Code artifacts follow their own routes, regardless of file suffix.
    if (format && typeof entry === "string") return [{ type: "box", source: `chat.mistral.ai_${kind === "text/html" ? "html" : kind === "text/markdown" ? "document" : kind}`, format,
      ...(text(raw["title"]) ? { title: raw["title"]! } : {}), files, entry }];
    return files.map(file => ({ type: "attachment", resource: file["resource"]! }));
  }
  async prepare(): Promise<void> {
    if([...this.#canvases.values()].some(c=>isJsonObject(c["presentation"])&&c["presentation"]["status"]==="recipe-ready"))await prepareMistralSlideRenderer();
  }
  remaining(owner: string): JsonObject[] {
    return [...this.#canvases].flatMap(([key, value]) => `${value["message_id"]}::${value["message_version"] ?? 0}` === owner && !this.#used.has(key) ? this.project(key, owner) ?? [] : []);
  }
}
