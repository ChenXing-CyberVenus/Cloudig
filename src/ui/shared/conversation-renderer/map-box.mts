import type { JsonObject } from "../../../core/contracts/types.mts";
import { boxText as str, boxObject as obj, boxList as list, boxStrings as strings, boxElement as el, boxLabel as tr,
  boxButton as button, boxParagraph as p, boxHeading as heading, boxLink as link, boxImages, type BoxContext } from "./box-controls.mts";
import { validMapPoint, type SavedMapPoint } from "./map-protocol.mts";
import { savedLocationPanel } from "./saved-locations.mts";
import { openSavedMap } from "./map-window.mts";

export function placeCollection(ctx: BoxContext, input: JsonObject, result: JsonObject, images: readonly JsonObject[]) {
  const grid = el(ctx, "div", "cloudig-box-product-grid");
  const enriched = obj(result["enriched_places"]), title = str(input["title"]) || tr(ctx, "地点地图", "Places map");
  const points: SavedMapPoint[] = [];
  for (const location of list(input["locations"])) {
    const id = str(location["place_id"]), extra = obj(enriched[id]), name = str(location["name"]), notes = str(location["notes"]);
    const candidate = { name, notes, latitude: location["latitude"], longitude: location["longitude"] };
    if (validMapPoint(candidate)) points.push(candidate);
    const card = el(ctx, "section", "cloudig-box-product"), ownedImages = id ? images.filter(i => str(i["source_id"]) === id) : [];
    const authors = (item: JsonObject) => list(list(extra["photos"]).find(photo => photo["url"] === item["source_url"])?.["attributions"]);
    const gallery = boxImages(ctx, ownedImages.map(item=>{
      const credit=str(item["credit"])||authors(item).map(a=>str(a["display_name"])).filter(Boolean).join(", ");
      return {path:str(item["path"]),title:[name,credit].filter(Boolean).join(" · "),url:str(item["page_url"]??extra["maps_url"])};
    }), name, "strip");
    if (gallery) card.append(gallery);
    else {
      // Older records can carry a source link without an offline photo.
      const original = list(extra["photos"]).map(photo => str(photo["url"])).find(url => /^https?:\/\//iu.test(url));
      if (original) card.append(ctx.image(original, name));
    }
    card.append(heading(ctx, name)); if (notes) card.append(p(ctx, notes));
    if (typeof extra["rating"] === "number") {
      const provider=str(extra["provider"]),url=str(extra["maps_url"]);
      const caption=["★ "+extra["rating"],typeof extra["rating_count"]==="number"?"("+extra["rating_count"]+")":"",provider].filter(Boolean).join(" ");
      const badge=provider&&url?link(ctx,caption,url):p(ctx,caption,true);
      badge.classList.add("cloudig-rating");
      if(str(extra["logo"]))badge.prepend(ctx.image(str(extra["logo"]),provider,"site-icon"));
      card.append(badge);
    }
    if (str(location["address"])) card.append(p(ctx, str(location["address"])));
    if (str(extra["phone_number"])) card.append(p(ctx, str(extra["phone_number"])));
    if (str(extra["website"])) card.append(link(ctx, tr(ctx, "网站", "Website"), str(extra["website"])));
    if (str(extra["maps_url"])) card.append(link(ctx, tr(ctx, "在浏览器查看地点", "View place in browser"), str(extra["maps_url"])));
    const hours = strings(extra["weekday_hours"]); if (hours.length) { const details = el(ctx, "details"); details.append(el(ctx, "summary", "", tr(ctx, "来源营业时间", "Saved opening hours")), p(ctx, hours.join("\n"))); card.append(details); }
    const owners = list(extra["photos"]).filter(photo => ownedImages.some(image => image["source_url"] === photo["url"])).flatMap(photo => list(photo["attributions"]));
    if (!owners.length) {
      const names=[...new Set(ownedImages.map(item=>str(item["credit"])).filter(Boolean))];
      if(names.length)card.append(p(ctx,tr(ctx,"照片：","Photos: ")+names.join(" · "),true));
    }
    if (owners.length) { const credits = el(ctx, "div", "cloudig-box-muted"); credits.append(ctx.document.createTextNode(tr(ctx, "照片：", "Photo: ")));
      for (const [n, owner] of owners.entries()) { if (n) credits.append(ctx.document.createTextNode(" · ")); credits.append(link(ctx, str(owner["display_name"]), str(owner["uri"]))); } card.append(credits); }
    if(validMapPoint(candidate)){
      const pair=p(ctx,[candidate.latitude,candidate.longitude].map(v=>String(Number(v.toFixed(6)))).join(", "),true);
      const position=el(ctx,"details","cloudig-place-coordinates");
      position.append(el(ctx,"summary","",tr(ctx,"坐标","Coordinates")),pair);card.append(position);
    }
    grid.append(card);
  }
  const load=button(ctx,tr(ctx,"在线地图","Load map · Online"),()=>openSavedMap(ctx,title,points,load,ctx.mapFrameUrl),"cloudig-map-online");
  const blocked=ctx.workTrust?.level==="untrusted";
  load.disabled=blocked||!points.length;
  load.hidden=!points.length;
  if(blocked)load.title=tr(ctx,"不信任的文件禁止联网。","Untrusted files cannot go online.");
  return {grid,title,load,hasPoints:points.length>0};
}

export function mapBox(ctx:BoxContext,input:JsonObject,result:JsonObject,images:readonly JsonObject[],map?:JsonObject):HTMLElement {
  const root=el(ctx,"section","cloudig-box cloudig-box-map");
  const {title,grid,load,hasPoints}=placeCollection(ctx,input,result,images);
  const header=el(ctx,"header","cloudig-box-toolbar");
  header.append(heading(ctx,title),load);
  root.append(header,grid);
  if (map || hasPoints) savedLocationPanel(ctx,root,list(input["locations"]),map);
  else root.append(p(ctx,tr(ctx,"来源没有可用坐标。","No usable coordinates in the saved source."),true));
  return root;
}
