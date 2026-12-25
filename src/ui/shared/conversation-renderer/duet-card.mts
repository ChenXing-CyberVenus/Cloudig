import type { JsonObject, JsonValue } from "../../../core/contracts/types.mts";
import { boxElement as el, boxList as list, boxObject as obj, boxText as str, boxStrings as strings, boxLabel as tr,
  boxParagraph as p, boxLink as link, boxHeading as heading, boxCopy, boxButton, type BoxContext } from "./box-controls.mts";
import { mapBox } from "./map-box.mts";

function savedPlaces(ctx: BoxContext, input: JsonObject, images: JsonObject[]) {
  const root = el(ctx,"section","cloudig-duet-map");
  const days = list(input["days"]), panel = el(ctx,"div","cloudig-duet-map-pane");
  const tabs = el(ctx,"nav","cloudig-duet-tabs");
  const locations = list(input["locations"]);
  const all = locations.length ? locations : days.flatMap(d => list(d["locations"]));
  const select = (i: number) => {
    const day = days[i], points = day ? list(day["locations"]) : all;
    const map = images.find(a => a["kind"] === "place_map" && Number(a["day"] ?? -1) === i);
    const photos = points.flatMap(location => {
      const place = str(location["place_id"]), details = obj(obj(input["enriched_places"])[place]);
      return list(details["photos"]).flatMap(photo => images.filter(a=>a["id"]==="place-photo:"+str(photo["url"])).map(a=>({
        source_id:place,source_url:str(photo["url"]),path:str(a["path"])
      })));
    });
    const view = mapBox(ctx,{ ...input, title:day?.["title"] || input["title"] || "", locations:points },input,photos,map);
    panel.replaceChildren(view);
    Array.from(tabs.children).forEach((tab,j)=>tab.setAttribute("aria-pressed", String(j===i+1)));
  };
  if (days.length) {
    [tr(ctx,"总览","Overview"),...days.map((d,i)=>str(d["title"]) || String(i+1))].forEach((label,i)=>tabs.append(boxButton(ctx,label,()=>select(i-1))));
    root.append(tabs);
  }
  root.append(panel); select(-1); return root;
}

const plain = (v: JsonValue | undefined): string => {
  if (Array.isArray(v)) return v.map(plain).filter(Boolean).join(" · ");
  const o=obj(v);
  return str(v) || str(o["text"] || o["label"] || o["value"] || o["title"] || o["place"] || o["at"]);
};
export function duetCard(ctx:BoxContext, block:JsonObject):HTMLElement {
  const data=obj(block["data"]), input=obj(data["input"]), images=list(data["images"]), kind=str(block["source"]).slice("claude.ai_duet_".length);
  if (kind==="places_map_display_v0") return savedPlaces(ctx,input,images);
  const root=el(ctx,"section","cloudig-duet-card");
  const rich=(text:string)=>ctx.richText?.(text) ?? p(ctx,text);
  if (kind==="choice" || kind==="thread") {
    root.classList.add("cloudig-duet-context");
    root.append(el(ctx,"span","cloudig-box-muted",kind==="choice"?tr(ctx,"已选择","Selected"):tr(ctx,"↳ 任务线程","↳ Task thread")));
    if (data["choice"] || data["title"]) root.append(el(ctx,"strong","",str(data["choice"]||data["title"])));
    return root;
  }
  root.classList.add("cloudig-box");
  // The adapter already places presentation.intro before the card as prose.
  if (input["header_title"] || input["title"]) root.append(heading(ctx,plain(input["header_title"]||input["title"])));
  if (str(input["standfirst"])) root.append(rich(str(input["standfirst"])));
  for (const section of strings(input["sections"])) root.append(rich(section));
  for (const variant of list(input["variants"])) {
    const card=el(ctx,"article","cloudig-duet-draft");
    const subject=str(variant["subject"]||variant["title"]),body=str(variant["body"]);
    const header=el(ctx,"header","cloudig-box-toolbar");
    header.append(heading(ctx,subject||tr(ctx,"草稿","Draft")),boxCopy(ctx,()=>body));
    card.append(header);
    for(const [label,k] of [["To","to"],["Cc","cc"],["Bcc","bcc"]] as const) if (plain(variant[k])) card.append(p(ctx,label+" · "+plain(variant[k]),true));
    card.append(rich(body));root.append(card);
  }
  const connectors=list(obj(data["presentation"])["connectors"]);
  const linked=new Set<JsonObject>(), icons=new Set<string>();
  const connectorRow=(entry:JsonObject)=>{
    const row=el(ctx,"article","cloudig-journal-row cloudig-duet-suggestion"),info=el(ctx,"div");
    const icon=entry["icon_resource"] && images.find(im=>im["id"]===entry["icon_resource"]);
    const title=plain(entry["display_name"]||entry["name"]||entry["title"]||entry["label"]);
    if(icon){icons.add(str(icon["path"]));row.append(ctx.image(str(icon["path"]),title));}
    else row.append(el(ctx,"span","cloudig-journal-initial",Array.from(title)[0]||"+"));
    info.append(el(ctx,"strong","",title));
    if(str(entry["one_liner"]))info.append(p(ctx,str(entry["one_liner"]),true));
    if(str(entry["description"])){
      const details=el(ctx,"details");details.append(el(ctx,"summary","",tr(ctx,"说明","Details")),rich(str(entry["description"])));
      info.append(details);
    }
    row.append(info);return row;
  };
  for (const item of list(input["items"])) {
    const label = str(item["label"] || item["title"]), prompt = str(item["prompt"] || item["description"] || item["use_case"]);
    if (!label && !prompt) continue;
    const card=el(ctx,"article","cloudig-duet-suggestion");
    if(label) card.append(el(ctx,"strong","",label));
    if(prompt && prompt!==label) card.append(rich(prompt));
    // Match each example to its own connector IDs, never by row order.
    for(const id of new Set(strings(item["directory_uuids"]))){
      const matches=connectors.filter(c=>c["id"]===id);
      if(matches.length!==1)continue;
      const connector=matches[0]!;
      linked.add(connector);card.classList.add("cloudig-duet-example");
      card.append(connectorRow(connector));
    }
    root.append(card);
  }
  for (const part of list(input["blocks"])) {
    const type=str(part["type"]), text=plain(part["text"]), caption=plain(part["label"] || part["title"]);
    if(type==="divider"){root.append(el(ctx,"hr"));continue;}
    if(type==="header"){root.append(heading(ctx,text||caption));continue;}
    const partEl=el(ctx,"div","cloudig-duet-part");
    if(caption) partEl.append(el(ctx,"strong","",caption));
    if(text) partEl.append(rich(text));
    if(type==="fields" || type==="columns") {
      const grid=el(ctx,"div","cloudig-duet-columns");
      for(const field of list(part[type])) {
        const item=el(ctx,"div"); item.append(p(ctx,plain(field["label"]),true),el(ctx,"strong","",plain(field["value"])));grid.append(item);
      }
      partEl.append(grid);
    } else if(type==="progress" && Number(part["max"])>0){
      const bar=el(ctx,"progress"); bar.max=Number(part["max"]);bar.value=Number(part["value"])||0;partEl.append(bar);
    } else if(type==="table"){
      const table=el(ctx,"table"),scroll=el(ctx,"div","cloudig-duet-table"); scroll.dataset["scrollRegion"]="";
      const add=(v:JsonValue|undefined,h=false)=>{
        if(!Array.isArray(v))return;
        const row=el(ctx,"tr");for(const cell of v)row.append(el(ctx,h?"th":"td","",plain(cell)));table.append(row);
      };
      add(part["headers"],true);if(Array.isArray(part["rows"])) for(const row of part["rows"])add(row);
      scroll.append(table);partEl.append(scroll);
    } else if(type==="route") {
      for(const leg of list(part["legs"])) {
        const place=(v:JsonValue|undefined)=>[...new Set([plain(v),str(obj(v)["at"])].filter(Boolean))].join(" · ");
        partEl.append(p(ctx,[place(leg["from"]),place(leg["to"])].filter(Boolean).join(" → ")));
        if(typeof leg["minutes"]==="number")partEl.append(p(ctx,leg["minutes"]+tr(ctx," 分钟"," min"),true));
      }
      if(part["price"] || part["note"]) partEl.append(p(ctx,[plain(part["price"]),plain(part["note"])].filter(Boolean).join(" · ")));
    }
    for(const entry of list(part["elements"])){
      const label=plain(entry["label"] || entry["text"] || entry["title"]);
      if (label) partEl.append(entry["url"] ? link(ctx,label,str(entry["url"])) : el(ctx,"span","cloudig-duet-option",label));
    }
    if (partEl.childElementCount) root.append(partEl);
  }
  for(const entry of connectors)if(!linked.has(entry))root.append(connectorRow(entry));
  const photos = images.filter(f=>f["kind"]==="native_card_image"&&!icons.has(str(f["path"])));
  if(photos.length) {
    const gallery=el(ctx,"div","cloudig-duet-columns");
    for(const image of photos) gallery.append(ctx.image(str(image["path"]),str(input["title"])));
    root.append(gallery);
  }
  if(!root.childElementCount) {
    const readable = Object.values(input).map(plain).filter(Boolean).join("\n\n");
    root.append(rich(readable || tr(ctx,"已保存卡片内容","Saved card content")));
  }
  return root;
}
