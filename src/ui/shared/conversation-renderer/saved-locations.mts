import type { JsonObject } from "../../../core/contracts/types.mts";
import { boxButton, boxElement as el, boxLabel, boxText, boxList, type BoxContext } from "./box-controls.mts";

// A cropped raster uses the exporter's unscaled 256-pixel Mercator grid.
// An absent map gets a distinctly labelled coordinate plot, never guessed roads.
export function projectPlaces(locations:JsonObject[], map?:JsonObject) {
  const zoom=Number(map?.["zoom"]), scale=256*2**zoom;
  const width=Number(map?.["width"]),height=Number(map?.["height"]),left=Number(map?.["left"]),top=Number(map?.["top"]);
  const fixed=Number.isInteger(zoom)&&zoom>=0&&zoom<=30&&width>0&&height>0&&Number.isFinite(width+height+left+top);
  if(map&&!fixed)return [];
  const points=locations.flatMap((loc,index)=>{
    const lon=loc["longitude"],lat=loc["latitude"];
    if(typeof lon!=="number"||typeof lat!=="number"||!(Math.abs(lon)<=180&&Math.abs(lat)<=90))return [];
    const x=(lon+180)/360, y=.5-Math.asinh(Math.tan(Math.max(-85.051129,Math.min(85.051129,lat))*Math.PI/180))/(2*Math.PI);
    return [{x,y,index}];
  });
  if(!points.length)return [];
  const near=(x:number,c:number)=>x+Math.round(c-x);
  const mid=fixed?(left+width/2)/scale:points[0]!.x;
  for(const p of points)p.x=near(p.x,mid);
  let x1=Infinity,y1=Infinity,x2=-Infinity,y2=-Infinity;
  for(const p of points){x1=Math.min(x1,p.x);x2=Math.max(x2,p.x);y1=Math.min(y1,p.y);y2=Math.max(y2,p.y);}
  const span=Math.max(x2-x1,y2-y1,1e-8);
  return points.map(p=>({index:p.index,
    x:fixed?(p.x*scale-left)/width:.5+.8*(p.x-(x1+x2)/2)/span,
    y:fixed?(p.y*scale-top)/height:.5+.8*(p.y-(y1+y2)/2)/span
  })).filter(p=>p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1);
}

export function savedLocationPanel(ctx:BoxContext,view:HTMLElement,locations:JsonObject[],map?:JsonObject) {
  // An exported camera can supply normalized pin positions even when
  // its bearing, zoom or raster crop cannot be reconstructed.
  const pins=Array.isArray(map?.["pins"]) ? boxList(map["pins"]).flatMap(pin=>{
    const index=pin["index"],x=pin["left"],y=pin["top"];
    if (typeof index!=="number" || !Number.isInteger(index) || !locations[index] ||
        typeof x!=="number" || typeof y!=="number" || !(x>=0&&x<=1&&y>=0&&y<=1)) return [];
    return [{index,x,y,native:pin["native"]===true}];
  }) : projectPlaces(locations,map);
  const grid=view.querySelector<HTMLElement>(".cloudig-box-product-grid");
  if(!grid||(!map&&!pins.length))return;
  const host=el(ctx,"div","cloudig-locations"), chart=el(ctx,"div","cloudig-location-plot");
  if(map){
    chart.append(ctx.image(boxText(map["path"]),boxText(map["provider"])));
    if(Number(map["width"])>0&&Number(map["height"])>0)chart.style.aspectRatio=String(Number(map["width"])/Number(map["height"]));
    if(map["provider"])chart.append(el(ctx,"small","cloudig-map-credit",boxText(map["provider"])));
  }else{
    chart.classList.add("cloudig-coordinate-grid");
    chart.append(el(ctx,"small","cloudig-map-credit",boxLabel(ctx,"相对位置 · 北 ↑","Relative position · N ↑")));
  }
  grid.before(host);host.append(chart,grid);
  // In a photographic places list, show a complete location at a time.
  // The map and numbered index share selection, including on a narrow page.
  const indexed=!!map && grid.children.length===locations.length && locations.length>1 &&
    !!grid.querySelector(".cloudig-gallery-tile");
  const tabs=indexed?el(ctx,"div","cloudig-place-tabs"):undefined;
  if(tabs){
    host.classList.add("cloudig-place-atlas");
    host.insertBefore(tabs,grid);
  }else grid.dataset["scrollRegion"]="";
  connectPlaces(ctx,locations,grid,chart,pins,"cloudig-place-pin",undefined,tabs);
  if(map && boxText(map["path"])) {
    const dialog=el(ctx,"dialog","cloudig-local-map");
    const close=boxButton(ctx,boxLabel(ctx,"关闭","Close"),()=>dialog.close());
    const open=boxButton(ctx,boxLabel(ctx,"放大地图","Enlarge map"),()=>{
      if(ctx.signal.aborted || dialog.open)return;
      // Move the saved view, preserving the original raster and pin bindings.
      dialog.append(chart); dialog.showModal();
    },"cloudig-local-map-open");
    dialog.setAttribute("aria-label",boxLabel(ctx,"离线地图","Offline map"));
    if (chart.style.aspectRatio) dialog.style.setProperty("--map-ratio",String(Number(map["width"])/Number(map["height"])));
    dialog.append(close);
    dialog.addEventListener("close",()=>{host.prepend(chart);open.focus({preventScroll:true});});
    dialog.addEventListener("click",event=>{if(event.target===dialog)dialog.close();});
    dialog.addEventListener("keydown",event=>event.stopPropagation());
    const header=view.querySelector(".cloudig-box-toolbar") ?? host;
    header.insertBefore(open,header.querySelector(".cloudig-map-online"));
    host.append(dialog);
  }
}

// Use the original ordinal when a route filters out intermediate places.
// All panels share the same keyboard, marker and list selection behaviour.
export function connectPlaces(ctx:BoxContext,locations:JsonObject[],grid:HTMLElement,chart:HTMLElement,
  pins:readonly {x:number;y:number;index:number;native?:boolean}[],className:string,order=locations.map((_,i)=>i),tabs?:HTMLElement) {
  const rows=Array.from(grid.children) as HTMLElement[];
  const buttons=new Map<number,HTMLButtonElement>();
  const select=(index:number,reveal:boolean)=>{
    buttons.forEach((pin,i)=>pin.setAttribute("aria-pressed",String(index===i)));
    rows.forEach((row,i)=>{
      row.dataset["selected"]=String(index===i);
      if(tabs){row.hidden=index!==i;tabs.children[i]?.setAttribute("aria-pressed",String(i===index))}
    });
    const row=rows[index];
    if(reveal&&row){
      const r=row.getBoundingClientRect(),v=grid.getBoundingClientRect();
      if(r.top<v.top||r.bottom>v.bottom)grid.scrollTop+=r.top-v.top;
    }
  };
  if(tabs)locations.forEach((place,index)=>{
    const label=boxText(place["name"])||boxLabel(ctx,"地点","Place");
    const button=boxButton(ctx,label,()=>select(index,false),"cloudig-place-tab");
    button.dataset["ordinal"]=String(index+1);
    tabs.append(button);
  });
  for(const {x,y,index,native} of pins){
    const row=rows[index],place=locations[index];
    if(!row||!place)continue;
    const ordinal=String((order[index]??index)+1);
    const pin=boxButton(ctx,ordinal,()=>select(index,true),className);
    if(native)pin.dataset["native"]="true";
    pin.title=boxText(place["name"]);pin.setAttribute("aria-label",ordinal+" · "+pin.title);
    pin.style.left=(Math.max(.045,Math.min(.955,x))*100)+"%";pin.style.top=(Math.max(.05,Math.min(.95,y))*100)+"%";
    buttons.set(index,pin);chart.append(pin);
    const jump=boxButton(ctx,pin.title,()=>select(index,false),"cloudig-place-name");
    jump.dataset["ordinal"]=ordinal;
    const heading=row.querySelector(".cloudig-box-heading");
    if(heading)heading.replaceChildren(jump);else row.prepend(jump);
    const at=boxText(place["arrival_time"]);if(at)row.append(el(ctx,"small","cloudig-box-muted",at));
  }
  const selected=locations.findIndex(l=>l["selected"]===true);
  select(selected<0&&tabs?0:selected,false);
}
