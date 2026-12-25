import type { JsonObject } from "../../../core/contracts/types.mts";
import { boxButton as button, boxElement as el, boxLabel as tr, boxObject as obj, boxList as list, boxText as str, type BoxContext } from "./box-controls.mts";
import { mapBox,placeCollection } from "./map-box.mts";
import { connectPlaces } from "./saved-locations.mts";

const swatches=["#245da1","#ab432b","#6e37aa","#05705f","#9c5c0b"];
const pair = (p:unknown):p is [number,number] => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

/** Membership follows point identity, never the row number in a filtered list. */
export function routeMembers(data: JsonObject, selected:number):number[] {
  const points=list(data["points"]), group=list(data["groups"])[selected];
  if (!group) return points.map((_,i)=>i);
  // A path without a membership list must not hide the only list of places.
  if (!list(group["locations"]).length) return points.map((_,i)=>i);
  const ids=new Map(points.map((p,i)=>[str(p["id"]),i]));
  return list(group["locations"]).flatMap(l=>{
    const id=str(l["point_id"]),i=id ? ids.get(id) : undefined;
    return i===undefined ? [] : [i];
  });
}

export function savedRouteMap(ctx: BoxContext, data:JsonObject, view:JsonObject, snapshot:string, locations:JsonObject[], enriched:JsonObject, images:JsonObject[]) {
  const doc=ctx.document, groups=list(data["groups"]), paths=list(view["paths"]),pins=view["pins"];
  const w=Number(view["width"]),h=Number(view["height"]),base=str(view["base"]),title=str(data["title"])||tr(ctx,"地图","Map");
  const layers=base && w>0 && h>0 && Number.isFinite(w+h) && paths.length===groups.length && paths.every(p=>Array.isArray(p["points"]) && p["points"].length>1 && p["points"].every(pair));
  if(!layers&&!snapshot&&!groups.length)return mapBox(ctx,{title,locations},{enriched_places:enriched},images);
  const root=el(ctx,"section","cloudig-route"), controls=el(ctx,"nav","cloudig-route-tabs"),canvas=el(ctx,"div","cloudig-route-art");
  const details=el(ctx,"div","cloudig-route-details"),summary=el(ctx,"div","cloudig-route-summary");
  const place=el(ctx,"div","cloudig-route-holder"); place.append(root);
  const lines:SVGElement[]=[];
  const labels:Record<string,string>={walking:"步行",cycling:"骑行",driving:"驾车",transit:"公共交通",bicycling:"骑行",walking_transit:"步行与公交"};
  const name=(g:JsonObject,i:number)=>{
    const raw=str(g["title"])||str(obj(g["route"])["route_mode"])||String(i+1);
    return ctx.language==="en" || !Object.hasOwn(labels,raw.toLowerCase()) ? raw : labels[raw.toLowerCase()]!;
  };
  if(layers || snapshot) {
    const image=ctx.image(layers?base:snapshot,title);
    image.classList.add("cloudig-route-underlay");
    canvas.append(image);
    if(layers) {
      canvas.style.aspectRatio=w+" / "+h;
      const ns="http://www.w3.org/2000/svg",svg=doc.createElementNS(ns,"svg");
      svg.setAttribute("viewBox","0 0 "+w+" "+h);svg.setAttribute("aria-hidden","true");
      paths.forEach((p,i)=>{
        const line=doc.createElementNS(ns,"polyline");
        line.setAttribute("points",(p["points"] as number[][]).map(a=>a.join(",")).join(" "));
        line.setAttribute("stroke",swatches[i%swatches.length]!);line.setAttribute("vector-effect","non-scaling-stroke");
        if(p["dotted"])line.setAttribute("stroke-dasharray","1 6");
        svg.append(line);lines.push(line);
      });
      canvas.append(svg);
    }
  }
  let current=-2;
  function select(index:number) {
    if(index===current)return;
    current=index;
    const visible=routeMembers(data,index).filter(i=>!!locations[i]);
    Array.from(controls.children).forEach((n,j)=>n.setAttribute("aria-pressed",String(index===j-1)));
    lines.forEach((n,j)=>n.style.display=index<0||index===j?"":"none");
    const picked=visible.map(i=>locations[i]!);
    const {grid,load}=placeCollection(ctx,{title,locations:picked},{enriched_places:enriched},images);
    grid.dataset["scrollRegion"]="";
    canvas.querySelectorAll(".cloudig-route-pin").forEach(n=>n.remove());
    if(Array.isArray(pins)&&canvas.querySelector(".cloudig-route-underlay")){
      const projected=visible.flatMap((id,i)=>{
        const pin=pins[id];return pair(pin)?[{index:i,x:pin[0]/100,y:pin[1]/100}]:[];
      });
      connectPlaces(ctx,picked,grid,canvas,projected,"cloudig-route-pin cloudig-place-pin",visible);
    }
    if(!canvas.childElementCount) {
      details.replaceChildren(mapBox(ctx,{title,locations:picked},{enriched_places:enriched},images));
    } else {
      const head=el(ctx,"header","cloudig-route-heading");
      head.append(el(ctx,"strong","",str(data["title"])||tr(ctx,"地点","Places")),load);
      details.replaceChildren(head,grid);
    }
  }
  if(groups.length>1){
    const all=button(ctx,tr(ctx,"全部","All"),()=>select(-1),"cloudig-route-tab");
    controls.append(all);root.append(controls);
  }
  groups.forEach((g,i)=>{
    const route=obj(g["route"]),distance=route["distance_meters"],time=route["duration_seconds"];
    const info=[typeof distance==="number"?(distance>=1000?Number((distance/1000).toFixed(2))+" km":Math.round(distance)+" m"):"",
      typeof time==="number"?Math.round(time/60)+tr(ctx," 分钟"," min"):""].filter(Boolean);
    const row=groups.length>1?button(ctx,name(g,i),()=>select(i),"cloudig-route-tab"):el(ctx,"div","cloudig-route-leg",name(g,i));
    row.style.setProperty("--line",swatches[i%swatches.length]!);
    if(info.length)row.append(el(ctx,"small","",info.join(" · ")));
    (groups.length>1?controls:summary).append(row);
  });
  if (summary.childElementCount)root.append(summary);
  if(canvas.childElementCount) {
    const expand=button(ctx,tr(ctx,"放大","Expand"),()=>{
      const dialog=el(ctx,"dialog","cloudig-conversation-renderer cloudig-map-detail");
      dialog.dataset["theme"]=root.closest<HTMLElement>(".cloudig-conversation-renderer")?.dataset["theme"]??"dawn";
      dialog.setAttribute("aria-label",title);dialog.dataset["scrollRegion"]="";
      const close=button(ctx,tr(ctx,"关闭","Close"),()=>dialog.close());
      root.dataset["enlarged"]="true";
      const dismiss=()=>dialog.close();
      dialog.addEventListener("close",()=>{ctx.signal.removeEventListener("abort",dismiss);delete root.dataset["enlarged"];place.append(root);dialog.remove();expand.hidden=false;if(!ctx.signal.aborted)expand.focus()},{once:true});
      ctx.signal.addEventListener("abort",dismiss,{once:true});
      expand.hidden=true;dialog.append(close,root);doc.body.append(dialog);dialog.showModal();
    },"cloudig-route-expand");
    canvas.append(expand);root.append(canvas);
  }
  root.classList.toggle("cloudig-route-list-only",!canvas.childElementCount);
  root.append(details);
  const initial=Number(view["selected"]);
  select(Number.isInteger(initial)&&initial>=0&&initial<groups.length?initial:-1);
  return place;
}
