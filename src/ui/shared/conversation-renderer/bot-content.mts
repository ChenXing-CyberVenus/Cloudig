import type { JsonObject,JsonValue } from "../../../core/contracts/types.mts";
import { boxElement as el,boxText as str,boxObject as obj,boxList as list,boxStrings as strings,boxHeading as heading,
  boxParagraph as p,boxLabel as tr,boxImages,boxPager,boxLink as link,type BoxContext } from "./box-controls.mts";
import { mapBox } from "./map-box.mts";

const join=(...items:(string|undefined)[])=>items.filter(Boolean).join(" · ");
function money(value:JsonValue|undefined){
  const {currency,minor,amount}=obj(value);
  if(typeof currency==="string"&&/^[A-Z]{3}$/u.test(currency)){
    const format=new Intl.NumberFormat("en",{style:"currency",currency});
    if(typeof minor==="number")return format.format(minor/10**(format.resolvedOptions().maximumFractionDigits??2));
    if(typeof amount==="number")return format.format(amount);
  }
  return join(str(amount),str(currency));
}

export function botPage(ctx:BoxContext,block:JsonObject){
  const root=el(ctx,"section","cloudig-box cloudig-bot-page");
  for(const part of list(obj(block["data"])["parts"])){
    const tag=part["tag"],value=str(part["text"]);
    if(tag==="map"){
      const locations=list(part["locations"]),view=mapBox(ctx,{locations},{},[]);
      root.append(view);
    }else if(tag==="table"){
      const host=el(ctx,"div","cloudig-duet-table"),table=el(ctx,"table");
      host.dataset["scrollRegion"]="";
      if(Array.isArray(part["rows"]))for(const [i,row] of part["rows"].entries()){
        const tr=el(ctx,"tr");
        for(const s of strings(row))tr.append(el(ctx,i?"td":"th","",s));
        table.append(tr);
      }
      host.append(table);root.append(host);
    }else if(tag==="pre"||tag==="blockquote")root.append(el(ctx,tag,"",value));
    else if(tag==="strong"||tag==="h4")root.append(heading(ctx,value));
    else if(value){
      const row=p(ctx,value);
      if(Number(part["max"])>0&&Number.isFinite(Number(part["value"]))){
        const meter=el(ctx,"progress");meter.max=Number(part["max"]);meter.value=Number(part["value"]);row.append(meter);
      }
      root.append(row);
    }
  }
  const files=list(block["files"]);
  if(files.length&&ctx.file){
    const shelf=el(ctx,"details");shelf.append(el(ctx,"summary","",tr(ctx,"作品原件","Page files")));
    for(const f of files)shelf.append(ctx.file(str(f["resource"]),str(f["path"])));
    root.append(shelf);
  }
  return root;
}

/** Archived offers, drafts and forms have no account or checkout actions. */
export function botCards(ctx:BoxContext,data:JsonObject){
  const root=el(ctx,"section","cloudig-box cloudig-offers");
  const images=list(data["images"]);
  for(const card of list(data["cards"])){
    const kind=card["kind"];
    if(kind==="form"){
      root.append(heading(ctx,str(card["title"])));
      if(card["instruction"])root.append(p(ctx,str(card["instruction"])));
      for(const field of list(card["fields"]))root.append(p(ctx,join(str(field["label"]),field["secret"]?tr(ctx,"保密输入","Private"):str(field["type"]),field["required"]?tr(ctx,"必填","Required"):"")));
      continue;
    }
    if(kind==="x"){root.append(heading(ctx,join("X",str(card["state"]))),p(ctx,str(card["text"])));continue;}
    if(kind==="weather"){
      const w=obj(card["weather"]),now=obj(w["current"]),temperature=(t:JsonValue|undefined)=>typeof t==="number"?t+"°C":"";
      root.append(heading(ctx,join(str(w["locationLabel"]),temperature(now["temperatureC"]),str(now["conditionCode"]))));
      const track=el(ctx,"div","cloudig-weather-days");track.dataset["scrollRegion"]="";
      for(const day of list(w["days"])){
        const cell=el(ctx,"div"),date=new Date(Number(day["startMs"]));
        let label="";
        if(Number.isFinite(date.valueOf()))try{label=date.toLocaleDateString(ctx.language,{timeZone:str(w["timeZone"])||"UTC",month:"short",day:"numeric"});}catch{label=date.toISOString().slice(0,10);}
        cell.append(el(ctx,"strong","",label),p(ctx,str(day["conditionCode"]),true),p(ctx,[temperature(day["minC"]),temperature(day["maxC"])].join(" – ")));
        track.append(cell);
      }
      root.append(track);continue;
    }
    const offers=list(card["products"]??card["hotels"]??card["offers"]??card["rentals"]);
    const summary=str(obj(card["compare"])["verdict"]);
    if(summary)root.append(p(ctx,summary));
    const host=el(ctx,"div","cloudig-offer-rows");root.append(host);
    const batch=kind==="hotels"?2:3, count=Math.ceil(offers.length/batch);
    function show(index:number){
      host.replaceChildren();
      for(const offer of offers.slice(index*batch,(index+1)*batch)){
        const row=el(ctx,"article","cloudig-muse-row"),info=el(ctx,"div","cloudig-muse-info");
        const vehicle=obj(offer["vehicle"]),seller=obj(list(list(offer["variants"])[0]?.["offers"])[0]);
        const journeys=list(offer["journeys"]);
        const route=journeys.map(j=>[str(obj(j["origin"])["iata"]),str(obj(j["destination"])["iata"])].join(" → ")).join("  /  ");
        const label=str(offer["name"]??offer["title"]??vehicle["model"])||route;
        const urls=strings(offer["photos"]??offer["images"]);
        const paths=images.filter(im=>urls.includes(str(im["url"]))||(!im["url"]&&label&&im["alt"]===label)).map(im=>str(im["path"]));
        const gallery=boxImages(ctx,paths,label);
        if(gallery)row.append(gallery);
        info.append(seller["url"]?link(ctx,label,str(seller["url"])):el(ctx,"strong","",label));
        const rating=str(offer["reviewScore"]??obj(offer["rating"])["value"]);
        const meta=join(str(seller["seller"]??obj(offer["company"])["name"]),str(obj(offer["address"])["lineOne"]),str(vehicle["transmission"]),str(offer["badge"]),rating?"★ "+rating:"");
        if(meta)info.append(p(ctx,meta,true));
        for(const j of journeys)info.append(p(ctx,[str(j["departLocal"]),str(j["arriveLocal"])].map(s=>s.replace("T"," ").slice(0,16)).join(" → "),true));
        const price=obj(offer["price"]??offer["cheapest"]),total=money(seller["price"]??price["total"]);
        const unit=price["perNight"]?money(price["perNight"])+tr(ctx," / 晚"," / night"):price["perDay"]?money(price["perDay"])+tr(ctx," / 天"," / day"):"";
        if(total)info.append(el(ctx,"strong","cloudig-offer-price",join(total,unit)));
        if(offer["note"])info.append(p(ctx,str(offer["note"])));
        const features=list(offer["reasons"]??offer["amenities"]).map(f=>join(str(f["title"]??f["label"]),str(f["detail"])));
        if(features.length){
          const details=el(ctx,"details");details.append(el(ctx,"summary","",tr(ctx,"详情","Details")));
          for(const s of features)details.append(p(ctx,s,true));
          info.append(details);
        }
        row.append(info);host.append(row);
      }
      if(count>1)host.append(boxPager(ctx,count,index,show));
    }
    show(0);
  }
  return root;
}
