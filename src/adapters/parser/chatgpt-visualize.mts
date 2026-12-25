import { isJsonObject, type JsonObject, type JsonValue } from "../../core/contracts/types.mts";

const obj=(v:unknown):JsonObject=>isJsonObject(v)?v:{};
const list=(v:unknown):JsonObject[]=>Array.isArray(v)?v.filter(isJsonObject):[];
const str=(v:unknown):string=>typeof v==="string"?v:"";
type Save=(part:JsonObject)=>string|undefined;
function textFile(write:Save,name:string,text:string,mime:string,alias?:string){
  return write({type:"attachment",name,mime_type:mime,src:"data:"+mime+";base64,"+Buffer.from(text).toString("base64"),...(alias?{source_url:alias}:{})});
}

/** A native widget occupies one reference. Never share an instance by title,
 * path or content hash. Only bytes may be pooled by the Conversation. */
export function nativeWidget(record:JsonObject,pool:JsonObject,index:number,write:Save,key:string,state?:JsonValue):JsonObject|undefined {
  const meta=obj(obj(record["raw"])["metadata"]),refs=meta["content_references"];
  if(!Array.isArray(refs))return;
  const ref=obj(refs[index]),data=obj(ref["data"]),spec=obj(obj(record["visualize"])[index]);
  const assetKeys=obj(record["reference_assets"])[index];
  if(data["widget_type"]==="charts_widget_v2" && isJsonObject(data["content"])){
    const chart=data["content"], title=str(obj(chart["meta"])["title"]);
    const asset=Array.isArray(assetKeys)?obj(pool[str(assetKeys[0])]):{};
    const rid=str(asset["src"]).startsWith("data:image/")?write({type:"img",src:asset["src"]!}):undefined;
    return {type:"box",format:"structured",source:"chatgpt.com_charts_widget_v2",data:chart,...(title?{title}:{}),
      ...(rid?{files:[{path:"chart.svg",resource:rid}]}:{})};
  }
  if(ref["category"]!=="app_block"||ref["name"]!=="visualize"||data["language"]!=="html")return;
  const html=str(data["content"]);if(!html)return;
  const title=str(data["title"]),entry="index.html",resource=textFile(write,entry,html,"text/html");
  if(!resource)return;
  const files:JsonObject[]=[{path:entry,resource}];
  const modules=new Set<string>();
  for(const id of Array.isArray(record["resource_ids"])?record["resource_ids"]:[]){
    const r=obj(pool[str(id)]),url=str(r["source_url"]),code=str(r["code"]);
    if(!code||!url||!html.includes(url)||modules.has(url)||!/^https:\/\//i.test(url))continue;
    const path="modules/"+files.length+".js";
    const module=textFile(write,path,code,"text/javascript",url);
    if(module){files.push({path,resource:module});modules.add(url);}
  }
  const widget=obj(obj(obj(meta["view_state"])["widgets"])[key+":"+index]);
  const captured=state===undefined?widget["widgetState"]:state;
  return {type:"box",format:"html",source:"chatgpt.com_visualize",entry,files,...(title?{title}:{}),
    data:{mode:spec["wide"]===true?"wide":"inline",reference_index:index,
      ...(str(data["path"])?{path:data["path"]!}:{}),...(Array.isArray(spec["dependencies"])?{dependencies:spec["dependencies"]}:{}),
      ...(captured!==undefined?{widgetState:captured}:{})}};
}

export class SpaceSnapshots {
  readonly #pages=new Map<string,JsonObject>();
  readonly #owners=new Map<string,Set<string>>();
  readonly #ui:JsonObject;
  readonly #shown=new Set<string>();
  constructor(space:JsonObject|undefined,ui:JsonObject|undefined){
    this.#ui=ui??{};
    for(const page of list(space?.["pages"]))this.#pages.set(str(page["page_id"]),obj(page["snapshot"]));
    for(const link of list(space?.["messages"])){
      const id=str(link["message_id"]),pages=this.#owners.get(id)??new Set<string>();
      pages.add(str(link["page_id"]));this.#owners.set(id,pages);
    }
  }
  forReply(id:string,write:Save){
    const result:JsonObject[]=[];
    for(const page of this.#owners.get(id)??[]){
      const key=id+":"+page, snapshot=this.#pages.get(page);
      if(!snapshot||!page||!id||this.#shown.has(key))continue;
      const sections:JsonObject[]=[],files:JsonObject[]=[];
      let found=false;
      for(const block of list(obj(snapshot["content"])["blocks"])){
        const markdown=str(block["markdown"]),blockId=str(block["id"]);
        const ref=blockId?page+":"+blockId:"",record=obj(obj(this.#ui["space_works"])[ref]);
        const match=/!\[([^\]]*)\]\(visualize:([^\s)]+)\)/u.exec(markdown);
        const prose=(text:string)=>{if(text.trim())sections.push({markdown:text});};
        if(!match){prose(markdown);continue;}
        found=true;prose(markdown.slice(0,match.index));
        const file=match[2]!, state=obj(obj(block["metadata"])["visualization_state"]);
        const owned=record["page_id"]===page&&record["block_id"]===blockId&&record["file_id"]===file&&
          Array.isArray(record["owners"])&&record["owners"].includes(id);
        const work=owned?nativeWidget(record,obj(this.#ui["resources"]),0,write,ref,state["file_id"]===file?state["state"]??null:null):undefined;
        if(work?.["source"]==="chatgpt.com_visualize"){
          const prefix="w"+sections.length+"/";
          for(const f of list(work["files"]))files.push({path:prefix+str(f["path"]),resource:f["resource"]!});
          sections.push({prefix,title:work["title"]??match[1]!,data:work["data"]!});
        }else sections.push({unavailable:match[1]||file,file_id:file});
        prose(markdown.slice(match.index+match[0].length));
      }
      if(found){
        this.#shown.add(key);
        result.push({type:"box",format:"structured",source:"chatgpt.com_space_page",
          data:{page_id:page,sections},...(files.length?{files}:{})});
      }
    }
    return result;
  }
}
