import type { InteractivePackage } from "./interactive-protocol.mts";

type Reply = { status: number; headers: string[][]; bodyB64: string };
function encoded(bytes:Uint8Array) {
  let binary="";
  for (let i=0; i<bytes.length; i+=16384) binary += String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(binary);
}

/** Only values already present in the current Space are addressable. The port
 * stays inside the opaque work frame. No network client or host capability. */
export function recordedSpaceReply(input:InteractivePackage, request:Record<string,unknown>): Reply {
  const reply=(status:number, data:unknown):Reply => ({
    status, headers:[["content-type","application/json"]], bodyB64:encoded(new TextEncoder().encode(JSON.stringify(data)))
  });
  const path=String(request["path"] ?? "").replace(/^\.?\//u,"").split(/[?#]/u)[0];
  if (request["method"]==="GET" && path) {
    const asset=input.files.find(f=>f.path===path);
    if(asset)return {status:200,headers:[["content-type",asset.mime]],bodyB64:encoded(new Uint8Array(asset.bytes))};
  }
  if (path==="actions" && request["method"]==="POST" && typeof request["bodyB64"]==="string") {
    const queries=input.data?.["queries"];
    try {
      const body=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(request["bodyB64"]),s=>s.charCodeAt(0))));
      if(Array.isArray(queries) && typeof body?.action==="string") {
        for(const q of queries) {
          if(q && typeof q==="object" && !Array.isArray(q) && q["action"]===body.action && "result" in q &&
            JSON.stringify(q["args"]??{})===JSON.stringify(body.args??{})) return reply(200,{data:q["result"]});
        }
      }
    } catch { return reply(400,{error:"Invalid saved request"}); }
  }
  return reply(404,{error:input.language==="en"?"Offline preview. This operation requires Muse.":"离线预览，此操作需要在 Muse 中完成。"});
}

export function connectRecordedSpace(input:InteractivePackage):void {
  if(!document.querySelector("script[data-hatch-cvm-bundle]"))return;
  const {port1,port2}=new MessageChannel();
  port1.onmessage=({data})=>{
    if(data?.type!=="http.req")return;
    port1.postMessage({type:"http.res",id:data.id,...recordedSpaceReply(input,data)});
  };
  window.postMessage({type:"bundle:init-port"},"*",[port2]);
  window.addEventListener("pagehide",()=>port1.close(),{once:true});
}
