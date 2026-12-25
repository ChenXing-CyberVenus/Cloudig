import { inflateRawSync } from "node:zlib";
import type { JsonObject } from "../../core/contracts/types.mts";
import { list, obj, safeVirtualPath, str, SurfaceRecord } from "./surface-record.mts";

const types: Record<string,string> = {
  json:"application/json",html:"text/html",js:"text/javascript",css:"text/css",md:"text/markdown",
  svg:"image/svg+xml",png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",webp:"image/webp",
  mp3:"audio/mpeg",mp4:"video/mp4",wav:"audio/wav",py:"text/x-python",csv:"text/csv",txt:"text/plain"
};

/** Only the named byte spans are read. No extraction to disk or resolution of host paths. */
export function museProjects(payload:JsonObject,out:SurfaceRecord) {
  const blobs=obj(payload["blobs"]), cards=new Map<string,JsonObject>(), ready=new Map<JsonObject,JsonObject[]>();
  for(const project of list(payload["projects"])) {
    const links=project["cards"];
    if(!Array.isArray(links))continue;
    for(const id of links)if(typeof id==="string" || typeof id==="number"){
      const key=String(id);
      if(cards.has(key)&&cards.get(key)!==project)throw new TypeError("Ambiguous Muse project card");
      cards.set(key,project);
    }
  }
  const decode=(key:unknown)=>{
    const uri=str(blobs[str(key)]), comma=uri.indexOf(",");
    if(comma<0 || !/^data:[^,]*;base64$/iu.test(uri.slice(0,comma)))throw new TypeError("Invalid Muse project source");
    return uri.slice(comma+1);
  };
  const archives=new Map<string,Buffer>();
  function read(f:JsonObject):string {
    const name=str(f["name"]), mime=types[name.split(".").at(-1)!.toLowerCase()]??(f["text"]?"text/plain":"application/octet-stream");
    if(f["status"]!=="embedded")return out.unavailable("file",name,mime,str(f["status"]));
    const sha=str(f["sha256"]),size=Number(f["size"]);
    if(!/^[a-f0-9]{64}$/iu.test(sha)||!Number.isSafeInteger(size)||size<0)throw new TypeError("Invalid Muse project file declaration");
    let body:string;
    if(str(f["blob_id"]))body=decode(f["blob_id"]);
    else if(Array.isArray(f["parts"])){
      const parts:string[]=[];
      let length=0;
      for(const part of f["parts"]){
        const s=typeof part==="string"?part:decode(obj(part)["base64"]);
        if((length+=s.length)>size)throw new TypeError("Muse file parts exceed declared size");
        parts.push(s);
      }
      body=Buffer.from(parts.join("")).toString("base64");
    }else{
      const m=obj(f["member"]),key=str(m["archive"]),offset=Number(m["offset"]),length=Number(m["length"]);
      const buf=archives.get(key)??Buffer.from(decode(key),"base64");
      archives.set(key,buf);
      if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||offset<0||length<0||offset+length>buf.length||
          ![0,8].includes(Number(m["method"])))throw new TypeError("Invalid Muse archive member");
      const span=buf.subarray(offset,offset+length);
      body=(Number(m["method"])===0?span:inflateRawSync(span,{maxOutputLength:Math.max(1,size)})).toString("base64");
    }
    return out.dataUri("data:"+mime+";base64,"+body,"file",name,sha.toLowerCase(),size);
  }
  return (card:string):JsonObject[]=>{
    const project=cards.get(card);if(!project)return [];
    let files=ready.get(project);
    if(!files){
      const seen=new Set<string>();
      files=list(project["files"]).map(f=>{
        const path=str(f["name"]);
        if(!safeVirtualPath(path)||seen.has(path))throw new TypeError("Invalid Muse project path");
        seen.add(path);
        return {path,resource:read(f)};
      });
      ready.set(project,files);
    }
    return files.length?[{type:"box",source:"muse.ai_project",format:"structured",
      data:{root:str(project["root"]),scope:str(project["scope"])},files}]:[];
  };
}
