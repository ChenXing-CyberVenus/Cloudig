import { capturedPlotSurface } from "./captured-plot-surface.mts";
import { ownedTaskView } from "../../core/records/chatgpt-task.mts";
import { workContainer } from "./work-container.mts";
import { parseFragment, serializeOuter, type DefaultTreeAdapterTypes as Tree } from "parse5";
import { isJsonObject, type JsonObject, type JsonValue } from "../../core/contracts/types.mts";
import { parseDilProgram, unwrapDil, isDilJsx, walkDil, dilLiteral, dilVisibleText, DIL_VIEW_FORMAT, DIL_SOURCE_FORMAT, type DilAst } from "../../core/records/dil-program.mts";
import { inertStandaloneSvg, inertHtmlEvidence } from "./inert-html.mts";
import { immutableSvg, staticDilEvidence } from "./dil-static-evidence.mts";
import { projectSearchReferences } from "./chatgpt-search-references.mts";
const obj = (v: JsonValue | undefined): JsonObject => isJsonObject(v) ? v : {};
const list = (v: JsonValue | undefined): JsonObject[] => Array.isArray(v) ? v.filter(isJsonObject) : [];
const str = (v: JsonValue | undefined): string => typeof v === "string" ? v : "";
const escape = (s: string): string => s.replace(/[&<>"']/gu, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
type Write = (part: JsonObject) => string | undefined;
const elements = (root: Tree.ParentNode): Tree.Element[] => root.childNodes.flatMap(n => "tagName" in n ? [n, ...elements(n)] : []);
const textContent = (root: Tree.ParentNode): string => root.childNodes.map(n => "value" in n ? n.value : "childNodes" in n ? textContent(n) : "").join("");
const attr = (n: Tree.Element, key: string): string | undefined => n.attrs.find(a => a.name === key)?.value;
const svgUrl = (source: string): string => `data:image/svg+xml;base64,${Buffer.from(source).toString("base64")}`;

/** Pure literal text remains ordinary HTML; expressions and native components
 * are not executed at parse time. They use the captured DIL view contract. */
function literalHtml(node: DilAst, constants: JsonObject): string | undefined {
  node = unwrapDil(node);
  const value = dilLiteral(node, constants);
  if (typeof value === "string" || typeof value === "number") return escape(String(value));
  if (!isDilJsx(node)) return;
  const name = node["arguments"][0]?.value;
  const tags: Record<string, string> = { text: "p", bold: "strong", italic: "em", underline: "u", strikethrough: "s", code: "code", divider: "hr", title: "h2" };
  if (!tags[name]) return;
  const children = (node["arguments"].slice(2) as DilAst[]).map(n => literalHtml(n, constants)); if (children.some(c => c === undefined)) return;
  const props = obj(dilLiteral(node["arguments"][1], constants));
  if (Object.keys(props).some(k => k.startsWith("on"))) return;
  // Plain HTML is only a lossless shortcut. Styled/inline text stays in the
  // source-backed view instead of discarding its typography and hierarchy.
  if (Object.keys(props).some(k => k !== "preserveWhitespace")) return;
  const tag = tags[name], html = children.join("");
  return tag === "hr" ? "<hr>" : `<${tag}${props["preserveWhitespace"] ? ' style="white-space:pre-wrap"' : ""}>${html}</${tag}>`;
}
function rootRefs(root: DilAst, constants: JsonObject, widgets: JsonObject): number[] {
  const found = new Set<number>();
  walkDil(root, n => {
    if (!isDilJsx(n) || n["arguments"][0]?.value !== "__chatgptClientDefinedWidget") return;
    const props = n["arguments"][1]; if (props?.type !== "ObjectExpression") return;
    const invocation = props.properties.find((p: DilAst) => (p["key"]?.name ?? p["key"]?.value) === "invocationId");
    const id = dilLiteral(invocation?.value, constants), index = obj(widgets[String(id)])["refIndex"];
    if (Number.isSafeInteger(index) && Number(index) >= 0) found.add(Number(index));
  }); return [...found];
}
function heavyReference(ref: JsonObject): boolean {
  const data = obj(ref["data"]), category = str(ref["category"]), language = str(data["language"]), source = str(data["content"]);
  if (category === "app_block") return workContainer({role:"component",source}) === "window";
  return category === "code_block" && ["html", "jsx", "tsx", "react"].includes(language) && (data["interactive"] === true || data["model_previewable"] === true);
}

export class ChatGptIntelligentUi {
  #extension: JsonObject; #write: Write; #scheduled: JsonObject; #tasks = new Map<string, Set<string>>(); #cache = new Map<string, JsonObject[]>();
  constructor(extension: JsonObject, write: Write, scheduled: JsonObject = {}) { this.#extension = extension; this.#write = write; this.#scheduled = scheduled; }
  hasTask(message: string, id: string): boolean { return this.#tasks.get(message)?.has(id) === true; }
  project(part: JsonObject, owners: readonly string[], findDiagram?: (source: string) => string | undefined): JsonObject[] | undefined {
    const descriptor = obj(part["intelligent_ui"]), id = str(descriptor["record_id"]);
    if (!id) return;
    const record = obj(obj(this.#extension["records"])[id]);
    // A Dot post carries the original widget under an attachment-specific ID.
    // Require both the explicit outer owner and its compound key, even on cache hits.
    if (!owners.includes(id)) {
      const owner=obj(record["dot_owner"]);
      let key:unknown;
      if(id.startsWith("post-")) try { key=JSON.parse(decodeURIComponent(id.slice(5))); } catch { /* invalid compound ID */ }
      if (!Array.isArray(key) || key.length!==3 || !owners.includes(str(owner["message_id"])) || key[0]!==owner["message_id"] ||
          (owner["attachment_id"] && key[1]!==owner["attachment_id"]) || (owner["source_message_id"] && key[2]!==owner["source_message_id"]))
        throw new TypeError("Intelligent UI belongs to a different source message");
    }
    if (record["message_id"] !== id) throw new TypeError("Missing owned Intelligent UI record");
    if (this.#cache.has(id)) return structuredClone(this.#cache.get(id)!);
    if (descriptor["projection"] === "search_references") return projectSearchReferences(part, record, obj(this.#extension["resources"]), this.#write);
    const raw = obj(record["raw"]), metadata = obj(raw["metadata"]), dil = obj(metadata["model_dil_v2"]), source = str(dil["code"]);
    if (!source) throw new TypeError("Intelligent UI has no saved definition");
    const program = parseDilProgram(source), constants = obj(dil["constants"]), references = list(metadata["content_references"]), widgets = obj(dil["clientDefinedWidgets"]);
    const sourcePool = obj(this.#extension["resources"]), files: JsonObject[] = [], resourcePaths: JsonObject = {};
    const embedded = new Map<string, string>();
    const resolve = (id: string, seen = new Set<string>()): JsonObject => {
      if (seen.has(id)) throw new TypeError("Intelligent UI resource alias cycle"); seen.add(id);
      const r = obj(sourcePool[id]); if (!Object.keys(r).length) throw new TypeError("Missing Intelligent UI resource");
      return r["alias_of"] ? resolve(String(r["alias_of"]), seen) : r;
    };
    const register = (key: string, value: JsonObject, name = key): string | undefined => {
      if (resourcePaths[key]) return String(resourcePaths[key]);
      const src = str(value["src"]), mime = str(value["mime_type"]), canonical = str(value["id"]) || key;
      if (!src.startsWith("data:")) return;
      const existing = embedded.get(canonical); if (existing) { resourcePaths[key] = existing; return existing; }
      const rid = this.#write({ type: mime.startsWith("image/") ? "img" : "attachment", src, name, ...(mime ? { mime_type: mime } : {}) });
      if (!rid) return;
      const filename = `assets/${files.length}-${name.replace(/[^\p{L}\p{N}_.-]/gu, "_")}`;
      files.push({ path: filename, resource: rid }); resourcePaths[key] = filename; embedded.set(canonical, filename); return filename;
    };
    const attachmentNames = new Map(list(record["attachments"]).map(a => [str(a["resource_id"]), str(a["name"])]));
    // Keep each icon within the answer that actually owns its bytes. The
    // order of the downloads is unrelated to the order of the citations.
    const siteIcons = new Map<string,{path:string,size:number}>();
    for (const key of Array.isArray(record["resource_ids"]) ? record["resource_ids"] : []) {
      const id = String(key), image = resolve(id);
      const path = register(id, image, attachmentNames.get(id) || id);
      if (!path || !str(image["src"]).startsWith("data:image/")) continue;
      const address = str(obj(sourcePool[id])["source_url"]) || str(image["source_url"]);
      if (!address) continue;
      try {
        const url = new URL(address);
        if (url.origin !== "https://www.google.com" || url.pathname !== "/s2/favicons" ||
            url.username || url.password || url.hash || url.searchParams.getAll("domain").length !== 1) continue;
        const host = url.searchParams.get("domain")!.replace(/^https?:\/\//iu,"").toLowerCase();
        if (!/^[a-z\d.-]+\.[a-z\d-]+$/u.test(host) || new URL("https://"+host).hostname !== host) continue;
        const size = Number(url.searchParams.get("sz")) || 0;
        if (!siteIcons.has(host) || siteIcons.get(host)!.size < size) siteIcons.set(host,{path,size});
      } catch { /* An invalid source URL cannot identify the icon's site. */ }
    }
    // All image aliases resolve to a single physical file, but every placement
    // retains its own source key/description in the saved UI definition.
    const sourceLinks: JsonObject = {};
    const logos=new Map<string,string>();
    for(const key of Array.isArray(record["resource_ids"])?record["resource_ids"]:[]){
      const asset=resolve(String(key)),url=str(obj(sourcePool[String(key)])["source_url"])||str(asset["source_url"]);
      if(url && resourcePaths[String(key)] && str(asset["src"]).startsWith("data:image/"))logos.set(url,String(resourcePaths[String(key)]));
    }
    const ratingLogos:JsonObject={};
    const collectBrand=(place:JsonObject)=>{
      const source=place["provider_logo_src"];
      for(const candidate of [obj(source)["light"],place["provider_logo_url_short"],place["provider_logo_url"],obj(source)["dark"],source]){
        const url=str(candidate);
        if(!url)continue;
        const resolved=logos.get(url);
        if(resolved)ratingLogos[url]=resolved;
      }
    };
    for(const point of references.flatMap(ref=>list(obj(ref["data"])["points"])))collectBrand(obj(point["entity"]));
    for(const result of Object.values(obj(obj(obj(dil["appData"])["opGenui"])["componentResults"])))collectBrand(obj(obj(result)["state"]));
    const imageKeys = ["content_url", "thumbnail_url", "original_content_url"];
    const imageKey = (image: JsonObject) => JSON.stringify(imageKeys.map(key => str(image[key])));
    const savedImages = new Map<string, string>();
    for (const item of list(record["resolved_images"])) {
      const path = register(str(item["resource_id"]), resolve(str(item["resource_id"])));
      const image = obj(item["source"]);
      if (path && imageKeys.some(key => str(image[key]))) savedImages.set(imageKey(image), path);
      if (path) for (const k of ["url", ...imageKeys]) { const url = str(image[k]); if (url) sourceLinks[url] = path; }
    }
    // Group slots are local to a resolution in this message. The source page,
    // preview and even the underlying bytes can be shared by several slots.
    const imageGroups: JsonObject = Object.create(null);
    for (const [component, result] of Object.entries(obj(obj(obj(dil["appData"])["opGenui"])["componentResults"]))) {
      const images = list(obj(obj(result)["state"])["images"]);
      if (images.length > 1 && images.some(image => savedImages.has(imageKey(image))))
        imageGroups[component] = images.map(image => savedImages.get(imageKey(image)) ?? null);
    }
    for (const attachment of list(record["attachments"])) { const key = str(attachment["resource_id"]), path = register(key, resolve(key), str(attachment["name"]) || key); if (path) sourceLinks[`sandbox:${str(attachment["sandbox_path"])}`] = path; }
    const tree = parseFragment(str(part["html"])), dom = elements(tree), snapshots: JsonObject = {};
    for (const element of dom) {
      const index = attr(element, "data-osis-ui-reference"); if (index === undefined || !/^\d+$/u.test(index)) continue;
      const svg = elements(element).find(n => n.tagName === "svg"), clean = svg && inertStandaloneSvg(serializeOuter(svg));
      if (clean) { const path = register(`chart-${index}`, { src: svgUrl(clean), mime_type: "image/svg+xml" }, `chart-${index}.svg`); if (path) snapshots[index] = path; }
    }
    const staticSvgs: JsonObject = {};
    const drawn = new Map<string,DilAst[]>(), captured = new Map<string,string[]>();
    for (const root of program.roots) walkDil(root, n=>{
      if (!isDilJsx(n) || n["arguments"][0]?.value !== "svg") return;
      const box = str(obj(dilLiteral(n["arguments"][1],constants))["viewBox"]).trim();
      if (box) drawn.set(box,[...(drawn.get(box)??[]),n]);
    });
    if (drawn.size) for(const img of dom){
      if(img.tagName !== "img") continue;
      const id = attr(img,"data-osis-ui-resource");
      if(!id || !resourcePaths[id]) continue;
      const original=str(resolve(id)["src"]);
      const header=/^data:image\/svg\+xml((?:;[^,]*)?),/iu.exec(original);
      if(!header)continue;
      let xml:string;
      try{const data=original.slice(header[0].length);xml=/;base64(?:;|$)/i.test(header[1]!)?Buffer.from(data,"base64").toString("utf8"):decodeURIComponent(data);}
      catch{continue;}
      const box=/<svg\b[^>]*?\bviewBox=["']([^"']+)["']/iu.exec(xml)?.[1]?.trim();
      if(box&&drawn.has(box))captured.set(box,[...(captured.get(box)??[]),str(resourcePaths[id])]);
    }
    for(const [box, nodes] of drawn){
      const paths=captured.get(box);
      if(nodes.length===1 && paths?.length===1 && immutableSvg(nodes[0]!)) staticSvgs[String(nodes[0]!.start)]=paths[0]!;
    }
    const basic = obj(record["basic_interaction"]), icons: JsonObject = {};
    for (const [name, value] of Object.entries(obj(basic["icons"]))) if (typeof value === "string") { const clean = inertStandaloneSvg(value); if (clean) { const path = register(`icon-${name}`, { src: svgUrl(clean), mime_type: "image/svg+xml" }, `${name}.svg`); if (path) icons[name] = path; } }
    // Associate captured glyphs only inside an unambiguous, message-owned
    // semantic container with the same literal label and icon arity. Never
    // pair global SVG ordinal with a program ordinal across hidden branches.
    const norm = (s: string) => s.replace(/\s+/gu, "");
    const domText = new Map(dom.map(e => [e, norm(textContent(e))]));
    const stateKeys = new Map<string, string>();
    for (const statement of program.body) if (statement.type === "VariableDeclaration") for (const declaration of statement["declarations"] as DilAst[]) {
      const initial = declaration["init"], name = declaration["id"]?.elements?.[0]?.name;
      if (name && initial?.callee?.object?.name === "DIL" && initial.callee.property?.name === "useState") stateKeys.set(name, str(obj(dilLiteral(initial.arguments[1], constants))["key"]) || name);
    }
    const observedStates = new Map<string, Set<number>>();
    // Capture advanced sliders from their owned visible component, not the
    // API initializer or a global list of anonymously labelled controls.
    for (const root of program.roots) {
      const unwrapped = unwrapDil(root), tag = isDilJsx(unwrapped) ? unwrapped["arguments"][0]?.value : undefined;
      if (!["box", "card"].includes(tag)) continue;
      const hints = dilVisibleText(root, constants).split("\n").map(norm).filter(s => s.length >= 3).slice(0, 2);
      if (!hints.length) continue;
      const candidates = dom.filter(e => attr(e, "data-osis-native-component") === tag && hints.every(h => domText.get(e)!.includes(h))).sort((a,b) => elements(a).length-elements(b).length);
      const parent = candidates[0]; if (!parent || candidates[1] && elements(candidates[1]).length === elements(parent).length) continue;
      const sliders: DilAst[] = []; walkDil(root, n => { if (isDilJsx(n) && n["arguments"][0]?.value === "slider") sliders.push(n); }); sliders.sort((a,b) => a.start-b.start);
      const saved = elements(parent).filter(e => attr(e, "data-osis-native-component") === "slider"); if (sliders.length !== saved.length) continue;
      for (const [index, node] of sliders.entries()) {
        const props = node["arguments"][1]; if (props?.type !== "ObjectExpression") continue;
        const property = (key: string): DilAst | undefined => props.properties.find((p: DilAst) => (p["key"]?.name ?? p["key"]?.value) === key)?.value;
        const value = property("value"), key = value?.type === "Identifier" ? stateKeys.get(value["name"]) : undefined;
        const min = dilLiteral(property("min"),constants), max = dilLiteral(property("max"),constants);
        const shown = /^\s*(-?\d+(?:\.\d+)?)\s*\(\s*(-?\d+(?:\.\d+)?)\s*[–-]\s*(-?\d+(?:\.\d+)?)\s*\)\s*$/u.exec(textContent(saved[index]!));
        if (!key || !shown || typeof min !== "number" || typeof max !== "number" || Number(shown[2]) !== min || Number(shown[3]) !== max) continue;
        const number = Number(shown[1]); if (!Number.isFinite(number) || number < min || number > max) continue;
        const values = observedStates.get(key) ?? new Set<number>(); values.add(number); observedStates.set(key,values);
      }
    }
    const capturedState = { ...obj(basic["state"]) };
    for (const [key,values] of observedStates) if (values.size === 1 && !Object.hasOwn(capturedState,key)) capturedState[key] = [...values][0]!;
    const iconName = (n: DilAst): string => isDilJsx(n) && n["arguments"][0]?.value === "icon" ? str(obj(dilLiteral(n["arguments"][1], constants))["name"]) : "";
    const savedIcons = (owner: Tree.Element): Tree.Element[] => elements(owner).filter(e => {
      if (e.tagName !== "svg" || attr(e, "data-d-component") !== "icon") return false;
      // The exported attachment link adds its own download glyph; it is not
      // an icon declared by this DIL program and cannot shift source ordinals.
      for (let parent = e.parentNode; parent && parent !== owner; parent = "parentNode" in parent ? parent.parentNode : null)
        if ("tagName" in parent && attr(parent, "data-osis-ui-file-resource") !== undefined) return false;
      return true;
    });
    const visit = (n: DilAst, ancestors: DilAst[]): void => {
      if (!n || typeof n !== "object") return;
      const name = iconName(n);
      if (name && !icons[name]) for (const ancestor of [...ancestors].reverse()) {
        const tag = ancestor["arguments"][0]?.value;
        if (typeof tag !== "string" || tag === "icon") continue;
        const hints = dilVisibleText(ancestor, constants).split("\n").map(norm).filter(s => s.length >= 2).slice(0, 2);
        if (!hints.length) continue;
        const sourceIcons: DilAst[] = []; walkDil(ancestor, a => { if (iconName(a)) sourceIcons.push(a); }); sourceIcons.sort((a,b) => a.start-b.start);
        const candidates = dom.filter(e => attr(e, "data-osis-native-component") === tag && hints.every(h => domText.get(e)!.includes(h)) && savedIcons(e).length === sourceIcons.length)
          .sort((a, b) => elements(a).length - elements(b).length);
        const parent = candidates[0]; if (!parent || candidates[1] && elements(candidates[1]).length === elements(parent).length) continue;
        const at = sourceIcons.indexOf(n), saved = at >= 0 ? savedIcons(parent)[at] : undefined, clean = saved && inertStandaloneSvg(serializeOuter(saved));
        if (clean) { const path = register(`icon-${name}`, { src: svgUrl(clean), mime_type: "image/svg+xml" }, `${name}.svg`); if (path) icons[name] = path; break; }
      }
      const next = isDilJsx(n) ? [...ancestors, n] : ancestors;
      for (const [key, value] of Object.entries(n)) if (!["start", "end", "loc"].includes(key)) {
        if (Array.isArray(value)) { for (const child of value) if (child && typeof child === "object") visit(child, next); }
        else if (value && typeof value === "object") visit(value as DilAst, next);
      }
    };
    for (const root of program.roots) visit(staticDilEvidence(root, constants), []);
    const graphs: JsonObject = {}, mapViews: JsonObject = {};
    for (const placement of list(record["placements"])) {
      const index = placement["reference_index"];
      if (typeof index !== "number" || !Number.isSafeInteger(index) || !references[index]) continue;
      const asset = resourcePaths[str(placement["resource_id"])];
      if (placement["method"] === "owner_scoped_map" && asset) {
        snapshots[String(index)] = asset;
        const route=obj(placement["route_view"]), base=resourcePaths[str(route["base_id"])];
        mapViews[String(index)] = {pins:placement["pins"] ?? [], ...(base ? {base, width:route["width"]!,height:route["height"]!,paths:route["paths"]!,selected:route["selected"]??-1}: {})};
      }
      if (placement["method"] === "native_function_graph" && references[index]["category"] === "learning_block") {
        graphs[String(index)] = { ...obj(graphs[String(index)]), rows: list(placement["rows"]), parameters: list(placement["parameters"]) };
        if (asset) snapshots[String(index)] = asset;
      }
      if (placement["method"] === "learning_state" && references[index]["category"] === "learning_block") {
        const siblings=list(record["placements"]).filter(p=>p["method"]==="learning_state"&&p["reference_index"]===index);
        if(siblings.length!==1)continue;
        graphs[String(index)]={...obj(graphs[String(index)]),state:placement};
      }
    }
    // Match evidence within the original learning slot, independently of the
    // presence or order of captured-state records. An overlaid label may belong
    // to the plot even though it is a sibling of the SVG or canvas image.
    for (const [index, ref] of references.entries()) {
      if (ref["category"] !== "learning_block") continue;
      const slots = dom.filter(n => attr(n, "data-osis-learning") === String(index));
      if (slots.length !== 1) continue;
      const slot = slots[0]!;
      const owned = (node: Tree.Element): boolean => {
        for (let p=node.parentNode; p && "tagName" in p; p=p.parentNode) {
          if(p===slot)return true;
          if(attr(p,"data-osis-learning")!==undefined)return false;
        }
        return false;
      };
      const children=elements(slot).filter(owned);
      const plots=children.filter(n => n.tagName==="svg" && ["img","group"].includes(attr(n,"role")??"") && attr(n,"aria-label"));
      const pictures=children.filter(n => n.tagName==="img" && attr(n,"data-osis-ui-resource"));
      const surface=capturedPlotSurface(slot,plots.length?plots:pictures,key=>resourcePaths[key]?str(resolve(key)["src"]):undefined);
      if (!surface && snapshots[String(index)]) continue;
      const svg=surface ?? (plots.length===1 ? inertStandaloneSvg(serializeOuter(plots[0]!)) : undefined);
      if (svg) {
        const path=register("learning-"+index,{src:svgUrl(svg),mime_type:"image/svg+xml"},"graph.svg");
        if(path)snapshots[String(index)]=path;
      } else if (!plots.length && pictures.length===1) {
        const path=resourcePaths[attr(pictures[0]!,"data-osis-ui-resource")!];
        if(path)snapshots[String(index)]=path;
      }
    }
    // Preserve existing source-owned Mermaid pictures rather than repaint them.
    const mermaids = dom.filter(n => (attr(n, "class") || "").split(/\s/u).some(c => c === "osis-mermaid-card" || c === "osis-ui-mermaid"));
    const diagram = (ref: JsonObject): JsonObject => {
      const data = obj(ref["data"]), body = str(data["content"]);
      const card = mermaids.find(c => elements(c).some(n => n.tagName === "code" && textContent(n).trim() === body.trim()));
      const svg = card && elements(card).find(n => n.tagName === "svg"), clean = svg && inertStandaloneSvg(serializeOuter(svg));
      let rendered: string | undefined = findDiagram?.(body);
      if (!rendered && clean) rendered = this.#write({ type: "img", src: svgUrl(clean), mime_type: "image/svg+xml", name: "diagram.svg" });
      return { type: "diagram", format: "mermaid", source: body, ...(rendered ? { rendered } : {}) };
    };
    const taskSnapshots: JsonObject = {}, taskIds = new Set<string>();
    for (const root of program.roots) walkDil(root, node => {
      if (!isDilJsx(node)) return;
      const component = node["arguments"][0];
      if ((component?.name ?? component?.value) !== "DisplayAutomation") return;
      const props = obj(dilLiteral(node["arguments"][1], constants)), taskId = str(props["automation_id"]);
      const rows = list(this.#scheduled["lists"]).filter(row => row["message_id"] === id && row["inline"] === true).flatMap(row => list(row["tasks"]));
      const row = rows.find(row => row["id"] === taskId);
      if (!taskId || !row) return;
      taskSnapshots[taskId] = ownedTaskView(this.#scheduled, taskId, row); taskIds.add(taskId);
    });
    const bundle: JsonObject = { format: DIL_SOURCE_FORMAT, source_message: id, code: source, constants, app_data: obj(dil["appData"]), widgets, references,
      ...(Object.keys(imageGroups).length ? { image_groups: imageGroups } : {}),
      ...(siteIcons.size ? {site_icons:Object.fromEntries([...siteIcons].map(([host,icon])=>[host,icon.path]))} : {}),
      ...(taskIds.size ? { task_snapshots: taskSnapshots } : {}), captured_state: capturedState, resource_paths: resourcePaths, source_links: sourceLinks, snapshots, icons,
      ...(Object.keys(staticSvgs).length ? { static_svgs: staticSvgs } : {}),
      ...(Object.keys(mapViews).length ? { map_views: mapViews } : {}),
      ...(Object.keys(graphs).length ? { function_graphs: graphs } : {}),
      ...(Object.keys(ratingLogos).length?{rating_logos:ratingLogos}:{}),
      ...(isJsonObject(record["pronunciations"])?{pronunciations:record["pronunciations"]}:{}),
      styles: obj(basic["styles"]), colors: obj(basic["colors"]), media: list(record["media"]),
      original: raw["content"] ?? {}, captured: obj(record["capture"]) };
    const output: JsonObject[] = [];
    // A shared post owns its presentation excerpt and its inner document.
    // Keep the common session and resource table, even when the body has many roots.
    const first = program.roots.length ? unwrapDil(program.roots[0]!) : undefined;
    const excerpt = record["dot_owner"] && first && isDilJsx(first) && first["arguments"][0]?.value === "excerpt" && program.roots.length > 1;
    if (record["dot_owner"]) bundle["post"] = record["dot_owner"];
    for (const [index, root] of program.roots.entries()) {
      const plain = literalHtml(root, constants);
      if (plain !== undefined) { const html = inertHtmlEvidence(plain).html; if (html) output.push({ type: "html", html }); continue; }
      const refs = rootRefs(root, constants, widgets), unwrapped = unwrapDil(root);
      const simple = refs.length === 1 && (unwrapped.type === "ConditionalExpression" || isDilJsx(unwrapped) && unwrapped["arguments"][0]?.value === "__chatgptClientDefinedWidget");
      const ref = references[refs[0]!], data = obj(ref?.["data"]);
      if (simple && ref?.["category"] === "code_block" && data["language"] === "mermaid") { output.push(diagram(ref)); continue; }
      if (simple && ref?.["category"] === "code_block" && !heavyReference(ref)) { output.push({ type: "code", language: str(data["language"]) || "text", code: str(data["content"]) }); continue; }
      const type = refs.some(i => references[i] && heavyReference(references[i]!)) ? "window" : "box";
      const assets = new Map<string, JsonObject>();
      const addAsset = (path: string, alt: string, kind: string) => { if (files.some(f => f["path"] === path)) assets.set(path, { path, alt, kind }); };
      const collect = (value: JsonValue | undefined): void => {
        if (typeof value === "string" && typeof sourceLinks[value] === "string") {
          const attachment = list(record["attachments"]).find(a => `sandbox:${str(a["sandbox_path"])}` === value);
          addAsset(String(sourceLinks[value]), attachment ? str(attachment["name"]) : "", attachment ? "attachment" : "image");
        } else if (Array.isArray(value)) value.forEach(collect);
        else if (isJsonObject(value)) Object.values(value).forEach(collect);
      };
      const assetNodes: DilAst[] = []; walkDil(root, node => { if (isDilJsx(node)) assetNodes.push(node); });
      for (const node of assetNodes.sort((a,b) => a.start-b.start)) {
        const props = obj(dilLiteral(node["arguments"][1], constants));
        const originalSvg = staticSvgs[String(node.start)];
        if(typeof originalSvg==="string")addAsset(originalSvg,str(props["ariaLabel"]),"image");
        const resolution = str(props["__resolutionId"]);
        if (resolution) collect(obj(obj(obj(dil["appData"])["opGenui"])["componentResults"])[resolution]);
        if (props["url"]) collect(props["url"]);
      }
      for (const i of refs) if (typeof snapshots[String(i)] === "string") addAsset(String(snapshots[String(i)]), str(obj(references[i]?.["data"])["title"]), "image");
      const rootTaskIds: string[] = []; walkDil(root, n => { if (isDilJsx(n) && (n["arguments"][0]?.name ?? n["arguments"][0]?.value) === "DisplayAutomation") { const id = str(obj(dilLiteral(n["arguments"][1], constants))["automation_id"]); if (taskSnapshots[id]) rootTaskIds.push(id); } });
      const text = [dilVisibleText(root, constants), ...rootTaskIds.flatMap(id => { const t = obj(taskSnapshots[id]); return [str(t["title"]), str(t["schedule"])]; }), ...refs.map(i => {
        const r = references[i], d = obj(r?.["data"]);
        return r?.["category"] === "writing_block" ? str(d["content"]) : str(r?.["alt"]) || str(d["title"]);
      })].filter(Boolean).join("\n"), title = text.split("\n")[0]?.trim() || str(data["title"]) || (type === "window" ? `${str(data["language"]).toUpperCase()} 预览 / Preview`.trim() : "");
      output.push({ type, source: "chatgpt.com_dil", format: "structured", ...(title ? { title } : {}), data: { format: DIL_VIEW_FORMAT, root: index, text, ...(assets.size ? { assets: [...assets.values()] } : {}) }, files, entry: "ui.json" });
    }
    if (excerpt && output.length && output[0]?.["source"] === "chatgpt.com_dil") {
      const cover=output[0], meta=obj(cover["data"]);
      const inline=obj(dilLiteral(first!["arguments"][1],constants))["variant"]==="inline";
      const allText=output.map(b=>str(obj(b["data"])["text"])||str(b["text"])||str(b["html"])||str(b["code"])).filter(Boolean).join("\n");
      const title = str(meta["text"]).split("\n").find(Boolean)?.slice(0,160);
      output.splice(0,output.length,{ ...cover, type:"window", ...(title?{title}:{}),
        data:{ ...meta, post_preview:inline?"inline":"cover",text:allText,
          assets:output.flatMap(b=>list(obj(b["data"])["assets"])) } });
    }
    if (output.some(block => block["type"] === "box" || block["type"] === "window")) {
      const bundleId = this.#write({ type: "attachment", name: "ui.json", mime_type: "application/json", src: `data:application/json;base64,${Buffer.from(JSON.stringify(bundle)).toString("base64")}` });
      if (!bundleId) throw new TypeError("Could not preserve the UI definition");
      files.unshift({ path: "ui.json", resource: bundleId });
    }
    this.#tasks.set(id, taskIds); this.#cache.set(id, output); return structuredClone(output);
  }
}
