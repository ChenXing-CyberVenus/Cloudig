import { isJsonObject, type JsonObject, type JsonValue } from "../../core/contracts/types.mts";
import type { DefaultTreeAdapterTypes as Tree } from "parse5";

const object = (value: JsonValue | undefined): JsonObject => isJsonObject(value) ? value : {};
const rows = (value: JsonValue | undefined) => Array.isArray(value) ? value.filter(isJsonObject) : [];
const attr = (node: Tree.Element, key: string) => node.attrs.find(a => a.name === key)?.value;
const children = (node: Tree.ParentNode): Tree.Element[] => node.childNodes.flatMap(child =>
  "tagName" in child && !["script","style","iframe","code","pre"].includes(child.tagName) ? [child, ...children(child)] : []);
const plain = (node: Tree.ParentNode): string => node.childNodes.map(child =>
  "value" in child ? child.value : "childNodes" in child ? plain(child) : "").join("").trim();
function url(value: unknown) {
  if (typeof value !== "string") return;
  try { const u = new URL(value); if (/^https?:$/u.test(u.protocol)) return value; } catch { /* no usable URL */ }
}

// Light can keep a card's job keys and captions without the raw tool result.
// A key is scoped to the current call. Neither DOM order nor the page URL
// alone distinguishes multiple photos of one place.
export function cardMedia(fragment: Tree.DocumentFragment, card: JsonObject, input: JsonObject, result?: JsonObject) {
  const map = card["kind"] === "places_map";
  const places: JsonObject = Object.create(null);
  if (map) {
    for (const row of rows(result?.["content"])) {
      if (row["type"] !== "text" || typeof row["text"] !== "string") continue;
      try { Object.assign(places, object(object(JSON.parse(row["text"]))["enriched_places"])); } catch { /* display receipt */ }
    }
    for (const raw of [result,object(result?.["raw"])]) {
      const found = object(object(raw?.["structured_content"])["enriched_places"]);
      for (const [id, place] of Object.entries(found)) places[id] = {...object(places[id]), ...object(place)};
    }
  }
  const byUrl = new Map<string, Set<string>>();
  const photos: {key:string; place:string; src:string|undefined; credit:string|undefined}[] = [];
  const locations = rows(input["locations"]);
  for (const node of children(fragment)) {
    const owner = attr(node,"data-tool-use-id");
    if (owner && owner !== card["tool_use_id"]) return {byUrl:new Map<string,Set<string>>(),places,photos:[]};
    const key = attr(node,"data-osis-image-key"), src = url(attr(node,"data-source-url"));
    if (key && src) {
      const keys = byUrl.get(src) ?? new Set<string>();
      keys.add(key); byUrl.set(src,keys);
    }
    if (!map || !attr(node,"class")?.split(/\s+/u).includes("native-card-item")) continue;
    const items = children(node), heading = items.find(n=>n.tagName==="h4");
    if (!heading) continue;
    const name = plain(heading), anchor = children(heading).find(n=>n.tagName==="a");
    const maps = anchor && url(attr(anchor,"href"));
    const linked = locations.filter(l=>maps && object(places[String(l["place_id"])])["maps_url"]===maps);
    const matches = linked.length ? linked : locations.filter(l=>name && l["name"]===name);
    const id = matches.length===1 && matches[0]?.["place_id"];
    if (typeof id!=="string" || !id) continue;
    const extra = object(places[id]);
    if (maps && extra["maps_url"] && extra["maps_url"]!==maps) continue;
    const website = items.find(n=>n.tagName==="a" && n!==anchor && url(attr(n,"href")));
    const rating = items.filter(n=>n.tagName==="p").map(n=>/^(\d+(?:\.\d+)?)\s*★(?:\s*·\s*(\d+))?$/u.exec(plain(n))).find(Boolean);
    places[id]={...(maps?{maps_url:maps}:{}), ...(website?{website:attr(website,"href")!}:{}),
      ...(rating?{rating:Number(rating[1]),...(rating[2]?{rating_count:Number(rating[2])}:{})}:{}), ...extra};
    for(const item of items){
      const key=attr(item,"data-osis-image-key");
      if(key)photos.push({key,place:id,src:url(attr(item,"data-source-url")),credit:attr(item,"data-credit")});
    }
  }
  return {byUrl,places,photos};
}

export function mapCamera(card:JsonObject, meta:JsonObject, path:string, input:JsonObject): JsonObject {
  const {width,height,left,top,zoom,provider}=meta;
  const camera:JsonObject={path};
  for(const [k,v]of Object.entries({width,height,left,top,zoom,provider}))if(v!=null)camera[k]=v;
  const locations=rows(input["locations"]),pins:JsonObject[]=[];
  if(Array.isArray(card["map_pins"]) && card["map_width"]===width &&
      typeof width==="number" && width>0 && typeof height==="number" && height>0){
    for(const pin of card["map_pins"]){
      if(!Array.isArray(pin))continue;
      const [n,x,y]=pin;
      if(typeof n==="number"&&Number.isInteger(n)&&n>=1&&n<=locations.length&&typeof x==="number"&&x>=0&&x<=width&&typeof y==="number"&&y>=0&&y<=height)
        pins.push({index:n-1,left:x/width,top:y/height});
    }
  }
  if(pins.length===locations.length&&pins.length&&new Set(pins.map(p=>p["index"])).size===pins.length)camera["pins"]=pins;
  return camera;
}
