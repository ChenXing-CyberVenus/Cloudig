import type { AdapterManifest, AdapterParseContext, SourceAdapter } from "../../app/parser/adapter.mts";
import { canonicalizeJcs } from "../../core/contracts/deterministic-json.mts";
import type { JsonObject, JsonValue } from "../../core/contracts/types.mts";
import { isJsonObject } from "../../core/contracts/types.mts";
import { embeddedBase64DataUrl, embeddedImageDataUrl } from "./embedded-data.mts";
import { skillProposals } from "./claude-skills.mts";
import { inertHtmlFragment, inertStandaloneSvg, preserveNestedImage } from "./inert-html.mts";
import { projectMarkdownWithDiagrams } from "./markdown-diagrams.mts";
import { claudeSchedules, isScheduleCall } from "./claude-schedule.mts";
import { mermaidCardSource, mermaidCardVisual } from "./diagram-card.mts";
import { ClaudeResourceData } from "./claude-resource-data.mts";
import { claudeInteractive, interactiveFileMime, safeVirtualPath } from "./claude-interactive.mts";
import { cardMedia, mapCamera } from "./claude-card-media.mts";
import { claudeDeliveries } from "./claude-deliveries.mts";
import { claudePlatformFlag } from "./claude-platform-flag.mts";
import { defaultTreeAdapter, parseFragment, serialize, serializeOuter, type DefaultTreeAdapterTypes } from "parse5";

type Profile = "light" | "full" | "tree";
type ReadingImage = Readonly<{
  messageId: string;
  resourceKey?: string;
  dataUrl: string;
  alt?: string;
  width?: number;
  height?: number;
}>;
type ReadingFile = Readonly<{
  messageId: string;
  resourceKey?: string;
  dataUrl: string;
  name?: string;
}>;

import { CLAUDE_ROOT as NIL_PARENT } from "./claude-parent.mts";

function object(value: JsonValue | undefined): JsonObject | undefined {
  return isJsonObject(value) ? value : undefined;
}

function values(value: JsonValue | undefined): JsonValue[] {
  return Array.isArray(value) ? value : [];
}

function text(value: JsonValue | undefined): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function sourceMessageModel(message: JsonObject): string | undefined {
  // Claude's selector/conversation.model describes the current choice, not
  // historical authorship. Only a source witness for this message may name it.
  const provenance = text(message["model_provenance"]);
  return message["role"] === "assistant" && message["model_scope"] === "message" && provenance?.startsWith("conversation_api.message.")
    ? text(message["model"])
    : undefined;
}

function integer(value: JsonValue | undefined): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function positive(value: JsonValue | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function timestamp(value: JsonValue | undefined): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const numeric = typeof value === "number" ? value : Number.NaN;
  const date = new Date(typeof value === "number" && numeric > 0 && numeric < 10_000_000_000 ? numeric * 1000 : value);
  return Number.isFinite(date.valueOf()) ? date.toISOString() : undefined;
}

function httpUrl(value: JsonValue | undefined): string | undefined {
  const candidate = text(value);
  if (!candidate) return undefined;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? candidate : undefined;
  } catch {
    return undefined;
  }
}


function stableDuration(value: JsonObject): number | undefined {
  const declared = positive(value["seconds"]);
  if (declared !== undefined) return declared;
  const start = timestamp(value["start_timestamp"]);
  const stop = timestamp(value["stop_timestamp"]);
  if (!start || !stop) return undefined;
  const seconds = (Date.parse(stop) - Date.parse(start)) / 1000;
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

function deduplicate<T>(input: readonly T[]): T[] {
  return [...new Set(input)];
}

class ClaudeSourcePool {
  readonly values: JsonObject[] = [];
  readonly #byKey = new Map<string, string>();

  #add(kind: "web" | "past_chat" | "file" | "other", value: JsonObject): string | undefined {
    const url = httpUrl(value["url"] ?? value["page_url"]);
    const title = text(value["title"] ?? value["name"]);
    const body = text(value["text"] ?? value["snippet"]);
    if (kind === "web" && !url) return undefined;
    if (!url && !title && !body) return undefined;
    const key = canonicalizeJcs({ kind, url: url ?? "", title: title ?? "", body: body ?? "" });
    const existing = this.#byKey.get(key);
    if (existing) return existing;
    const id = `s${this.values.length + 1}`;
    this.values.push({
      id,
      kind,
      ...(title ? { title } : {}),
      ...(url ? { url } : {}),
      ...(body ? (kind === "past_chat" ? { text: body } : { snippet: body }) : {})
    });
    this.#byKey.set(key, id);
    return id;
  }

  addWeb(value: JsonObject): string | undefined {
    if (value["is_missing"] === true) return undefined;
    return this.#add("web", value);
  }

  addCitationList(value: JsonValue | undefined): string[] {
    return deduplicate(values(value).flatMap((raw) => {
      const source = object(raw);
      const id = source ? this.addWeb(source) : undefined;
      return id ? [id] : [];
    }));
  }

  addToolContent(value: JsonValue | undefined): string[] {
    const result: string[] = [];
    for (const raw of values(value)) {
      const item = object(raw);
      if (!item) continue;
      const type = text(item["type"]);
      if (type === "knowledge") {
        const id = this.addWeb(item);
        if (id) result.push(id);
      } else if (type === "text") {
        const id = this.#add("past_chat", { text: item["text"] ?? "" });
        if (id) result.push(id);
      } else if (type === "image_gallery") {
        for (const imageRaw of values(item["images"])) {
          const image = object(imageRaw);
          const id = image ? this.#add("web", image) : undefined;
          if (id) result.push(id);
        }
      }
    }
    return deduplicate(result);
  }
}

class ClaudeToolPool {
  readonly #byVendor = new Map<string, string>();
  readonly #calls = new Map<string, JsonObject>();

  id(value: JsonValue | undefined): string | undefined {
    const vendor = text(value);
    if (!vendor) return undefined;
    const existing = this.#byVendor.get(vendor);
    if (existing) return existing;
    const id = `x${this.#byVendor.size + 1}`;
    this.#byVendor.set(vendor, id);
    return id;
  }

  remember(vendor: JsonValue | undefined, block: JsonObject): void {
    const key = text(vendor);
    if (key) this.#calls.set(key, block);
  }

  queryFor(vendor: JsonValue | undefined): string | undefined {
    const call = this.#calls.get(text(vendor) ?? "");
    const input = object(call?.["input"]);
    return text(input?.["query"] ?? input?.["search_query"]);
  }
}

class ClaudeResourcePool {
  readonly values: JsonObject[] = [];
  readonly interactive: boolean;
  readonly #data: ClaudeResourceData;
  readonly #metadata = new Map<string, JsonObject>();
  readonly #metadataByJob = new Map<string, JsonObject[]>();
  readonly #readingImages = new Map<string, ReadingImage>();
  readonly #readingFiles: Array<{ value: ReadingFile; used: boolean }> = [];
  readonly #allocated = new Map<string, string>();
  readonly #diagramGroups = new Map<string, JsonObject[]>();

  #diagramGroup(meta: JsonObject): string | undefined {
    const diagram = object(meta["mermaid"]), owner = text(meta["message_id"]);
    const group = text(diagram?.["group_key"]), source = text(diagram?.["source"]);
    return owner && group && source && diagram?.["provenance"] === "native-page-render"
      && ["light", "dark"].includes(String(diagram["theme"])) ? JSON.stringify([owner, group, source]) : undefined;
  }

  constructor(context: AdapterParseContext, profile: Profile) {
    this.interactive = !!context.record;
    this.#data = new ClaudeResourceData(context.payload, profile !== "light");
    for (const raw of values(context.payload["resources"])) {
      const original = object(raw);
      const resource = original ? this.#data.restore(original, { data_url: "data_ref" }) : undefined;
      const key = text(resource?.["key"]);
      if (!resource || !key || this.#metadata.has(key)) throw new TypeError("Claude resource registry is malformed");
      this.#metadata.set(key, resource);
      const diagramGroup = this.#diagramGroup(resource);
      if (diagramGroup) this.#diagramGroups.set(diagramGroup, [...(this.#diagramGroups.get(diagramGroup) ?? []), resource]);
      const job = text(resource["job_key"]);
      if (job) this.#metadataByJob.set(job, [...(this.#metadataByJob.get(job) ?? []), resource]);
    }
    // Mermaid cards are a separate reading channel. Their explicit resource key
    // still identifies the exact captured image; do not lose it in Light mode.
    for (const image of [...(context.reading?.images ?? []), ...(context.reading?.mermaid ?? [])]) {
      if (image.resourceKey && !this.#readingImages.has(image.resourceKey)) this.#readingImages.set(image.resourceKey, image);
    }
    this.#readingFiles.push(...(context.reading?.files ?? []).map((value) => ({ value, used: false })));
  }

  restoreReading(fragment: DefaultTreeAdapterTypes.ParentNode): void {
    this.#data.restoreReading(fragment);
  }

  /** Theme alternatives belong to the same native occurrence, not another
   * body image. Keep each original byte stream in resources exactly once. */
  attachDiagramThemes(messages: readonly JsonObject[]): void {
    if (!this.interactive) return; // The retained pre-record draft contract is frozen.
    const byId = new Map([...this.#allocated].map(([key, id]) => [id, this.#metadata.get(key)]));
    const pending = messages.flatMap(m => values(m["content"]).filter(isJsonObject));
    while (pending.length) {
      const block = pending.pop()!; pending.push(...values(block["content"]).filter(isJsonObject));
      if (block["type"] !== "diagram") continue;
      const meta = byId.get(String(block["rendered"])), group = meta && this.#diagramGroup(meta);
      if (!group) continue;
      const themes: JsonObject = {};
      for (const candidate of this.#diagramGroups.get(group) ?? []) {
        const data = text(candidate["data_url"]) ?? this.#imageEvidence(candidate)?.dataUrl;
        if (!data) continue;
        const theme = String(object(candidate["mermaid"])!["theme"]);
        const id = this.#resource(candidate, "diagram", data);
        if (themes[theme] && themes[theme] !== id) throw new TypeError("Claude diagram occurrence has conflicting native theme images");
        themes[theme] = id;
      }
      if (Object.keys(themes).length) block["rendered_themes"] = themes;
    }
  }

  #meta(media: JsonObject): JsonObject | undefined {
    const key = text(media["resource_key"]);
    if (key && this.#metadata.has(key)) return this.#metadata.get(key);
    const job = text(media["job_key"]);
    const matches = job ? this.#metadataByJob.get(job) ?? [] : [];
    if (matches.length === 1) return matches[0];
    if (matches.length > 1 && key) {
      return matches.find((candidate) => text(candidate["key"]) === key)
        ?? matches.find((candidate) => text(candidate["key"])?.startsWith(`${job}-variant-`));
    }
    return undefined;
  }

  #imageEvidence(meta: JsonObject): ReadingImage | undefined {
    const key = text(meta["dom_resource_key"] ?? meta["key"]);
    const image = key ? this.#readingImages.get(key) : undefined;
    return image && (!text(meta["message_id"]) || meta["message_id"] === image.messageId) ? image : undefined;
  }

  #allocate(key: string, body: Omit<JsonObject, "id">): string {
    const existing = this.#allocated.get(key);
    if (existing) return existing;
    const id = `r${this.values.length + 1}`;
    this.values.push({ id, ...body });
    this.#allocated.set(key, id);
    return id;
  }

  #resource(meta: JsonObject, kind: "image" | "diagram" | "file", dataUrl?: string): string {
    const key = text(meta["key"] ?? meta["id"]) ?? canonicalizeJcs(meta);
    const existing = this.#allocated.get(key);
    if (existing) return existing;
    const name = text(meta["name"]);
    const declaredMime = text(meta["mime_type"])?.toLowerCase();
    const sourceUrl = httpUrl(meta["source_url"]);
    const width = integer(meta["width"]);
    const height = integer(meta["height"]);
    if (dataUrl) {
      const embedded = kind === "file" ? embeddedBase64DataUrl(dataUrl) : embeddedImageDataUrl(dataUrl);
      if (declaredMime && declaredMime.split(";", 1)[0] !== embedded.mime) {
        throw new TypeError(`Claude resource MIME metadata ${declaredMime} disagrees with embedded ${embedded.mime} bytes`);
      }
      const sourceBytes = integer(meta["source_bytes"] ?? meta["size_bytes"]);
      return this.#allocate(key, {
        kind,
        availability: "embedded",
        ...(name ? { name } : {}),
        mime: declaredMime ?? embedded.mime,
        bytes: embedded.byteLength,
        sha256: embedded.sha256,
        ...(embedded.byteLength > 0 ? { data_base64: embedded.dataBase64 } : {}),
        ...(width && height ? { dimensions: { width, height } } : {}),
        ...(sourceUrl ? { original_url: sourceUrl } : {}),
        ...(sourceBytes !== undefined && sourceBytes !== embedded.byteLength ? { original_bytes: sourceBytes } : {})
      });
    }
    if (sourceUrl) return this.#allocate(key, {
      kind,
      availability: "external",
      ...(name ? { name } : {}),
      ...(declaredMime ? { mime: declaredMime } : {}),
      url: sourceUrl,
      ...(width && height ? { dimensions: { width, height } } : {})
    });
    const bytes = integer(meta["source_bytes"] ?? meta["size_bytes"]);
    if (name || declaredMime || bytes !== undefined) return this.#allocate(key, {
      kind,
      availability: "metadata_only",
      ...(name ? { name } : {}),
      ...(declaredMime ? { mime: declaredMime } : {}),
      ...(bytes !== undefined ? { bytes } : {})
    });
    return this.#allocate(key, { kind, availability: "missing" });
  }

  mediaBlock(media: JsonObject): JsonObject | undefined {
    const mediaKind = text(media["kind"]);
    if (!mediaKind || mediaKind === "source-icon") return undefined;
    const meta = this.#meta(media);
    if (!meta) throw new TypeError("Claude visible media has no matching resource metadata");
    if (meta["display_eligible"] === false) return undefined;
    const evidence = this.#imageEvidence(meta);
    const dataUrl = text(meta["data_url"]) ?? evidence?.dataUrl;
    const kind = mediaKind === "diagram-svg" ? "diagram" : "image";
    const id = this.#resource(meta, kind, dataUrl);
    if (kind === "diagram") return { type: "diagram", format: "svg", rendered: id };
    return {
      type: "image",
      resource: id,
      ...(text(media["name"] ?? meta["name"]) ? { alt: text(media["name"] ?? meta["name"])! } : {}),
      purpose: mediaKind === "image-search" ? "search-result" : "inline"
    };
  }

  sameDeliveryImage(media:JsonObject,artifact:JsonObject):boolean{
    const meta=this.#meta(media);
    if(!meta||meta["message_id"]!==artifact["message_id"])return false;
    const data=text(meta["data_url"])??this.#imageEvidence(meta)?.dataUrl;
    return !!data && embeddedImageDataUrl(data).sha256===object(artifact["delivery"])?.["sha256"];
  }

  toolImage(entry: JsonObject, owner: string): string | undefined {
    const meta=this.#meta(entry);
    if (!meta || meta["kind"]!=="tool-image" || meta["message_id"]!==owner || meta["display_eligible"]===false) return;
    const data=text(meta["data_url"]) ?? this.#imageEvidence(meta)?.dataUrl;
    return data ? this.#resource(meta,"image",data) : undefined;
  }

  diagramResource(media: JsonObject): string | undefined {
    const block = this.mediaBlock(media);
    return block?.["type"] === "diagram" ? text(block["rendered"]) : undefined;
  }

  inlineImage(src: string, key: string | undefined, alt: string | undefined, media: readonly JsonObject[], kind: "image" | "diagram" = "image"): Readonly<{ block: JsonObject; media?: JsonObject }> {
    const matched = media.find(entry => {
      const meta = this.#meta(entry);
      return key ? entry["resource_key"] === key : meta?.["data_url"] === src || meta?.["source_url"] === src || (meta && this.#imageEvidence(meta)?.dataUrl === src);
    });
    const block = matched ? this.mediaBlock(matched) : undefined;
    if (block && (kind !== "diagram" || block["type"] === "diagram")) return { block, media: matched! };
    const id = this.#resource({ id: `inline-${this.values.length + 1}`, ...(alt ? { name: alt } : {}), ...(httpUrl(src) ? { source_url: src } : {}) }, kind, src.startsWith("data:image/") ? src : undefined);
    return { block: kind === "diagram" ? { type: "diagram", format: "svg", rendered: id } : { type: "image", resource: id, ...(alt ? { alt } : {}) }, ...(matched ? { media: matched } : {}) };
  }

  attachmentBlocks(attachment: JsonObject, owner: string): JsonObject[] {
    if (text(attachment["kind"]) === "image") return []; // Existing media owns image placement.
    const name = text(attachment["name"] ?? attachment["file_name"]);
    if (!name) return [];
    const blocks: JsonObject[] = [];
    const seen = new Set<string>();
    let fileIncluded = false;
    for (const raw of values(attachment["embedded_resources"])) {
      const entry = object(raw);
      const meta = entry && this.#metadata.get(text(entry["key"]) ?? "");
      if (!meta || text(meta["message_id"]) !== owner) continue;
      const dataUrl = text(meta["data_url"]);
      if (!dataUrl || seen.has(dataUrl)) continue;
      seen.add(dataUrl);
      const thumbnail = dataUrl.startsWith("data:image/");
      const resource = this.#resource({ ...meta, name }, thumbnail ? "image" : "file", dataUrl);
      if (thumbnail) blocks.push({ type: "image", resource, alt: name, purpose: "attachment-thumbnail" });
      else { blocks.push({ type: "attachment", resource, text: name }); fileIncluded = true; }
    }
    if (!fileIncluded) {
      const mime = text(attachment["mime_type"]);
      const bytes = integer(attachment["size"] ?? attachment["size_bytes"]);
      const resource = this.#resource({ id: `${owner}:attachment:${text(attachment["id"]) ?? name}`, name, ...(mime && !mime.includes("*") ? { mime_type: mime } : {}), ...(bytes !== undefined ? { size_bytes: bytes } : {}) }, "file");
      blocks.push({ type: "attachment", resource, text: name });
    }
    return blocks;
  }

  sourceFile(name: string, source: string, mime: string, owner: string, capturedData?: string): string {
    const dataUrl = capturedData ?? `data:${mime};base64,${Buffer.from(source, "utf8").toString("base64")}`;
    const embedded = embeddedBase64DataUrl(dataUrl);
    return this.#resource({ id: canonicalizeJcs({ owner, name, sha256: embedded.sha256 }), name, mime_type: embedded.mime }, "file", dataUrl);
  }

  artifactMatchesFile(artifact: JsonObject, file: JsonObject): boolean {
    const name = text(file["name"]);
    if (!name || !(file["path"] && file["path"] === artifact["path"] || name === artifact["name"] || String(artifact["path"] ?? "").endsWith(`/${name}`))) return false;
    if (typeof file["source"] === "string" && file["source"] === artifact["source"]) return true;
    const restored = this.#data.restore(artifact, { file_data_url: "file_data_ref" });
    const data = text(restored["file_data_url"]) ?? (typeof artifact["source"] === "string" ? `data:text/plain;base64,${Buffer.from(artifact["source"]).toString("base64")}` : undefined);
    return !!data && typeof file["data_url"] === "string" && embeddedBase64DataUrl(data).sha256 === embeddedBase64DataUrl(file["data_url"]).sha256;
  }

  nativeAssets(card: JsonObject, view: JsonObject, media: readonly JsonObject[], used: Set<JsonObject>, result?: JsonObject): void {
    const files = values(view["files"]).flatMap(v => object(v) ? [object(v)!] : []), images: JsonObject[] = [], seen = new Map<string, string>();
    const owned = media.filter(m => m["tool_use_id"] === card["tool_use_id"] && !!card["tool_use_id"]);
    const add = (id: string): string => {
      const known = seen.get(id); if (known) return known;
      const resource = this.values.find(r => r["id"] === id), mime = text(resource?.["mime"]) ?? "";
      const extension = ({ "image/svg+xml": "svg", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" } as Record<string, string>)[mime] ?? "image";
      const path = `assets/image-${seen.size + 1}.${extension}`;
      seen.set(id, path); files.push({ path, resource: id }); return path;
    };
    const fragment = parseFragment(text(card["html"]) ?? ""); this.restoreReading(fragment);
    const data = object(view["data"]) ?? {}, input = object(data["input"]) ?? {};
    const native = cardMedia(fragment,card,input,result);
    const byKey = (key: string | undefined) => {
      if (!key) return;
      const found = owned.filter(m => m["job_key"] === key || m["resource_key"] === key);
      return found.length === 1 ? found[0] : undefined;
    };
    const pending: DefaultTreeAdapterTypes.ChildNode[] = [...fragment.childNodes];
    while (pending.length) {
      const node = pending.shift()!; if (!("tagName" in node) || ["pre", "code", "script", "iframe"].includes(node.tagName)) continue;
      if (node.tagName === "img") {
        const attr = (name: string) => node.attrs.find(a => a.name === name)?.value;
        const src = attr("src"), key = attr("data-resource-key");
        if (src && (src.startsWith("data:image/") || httpUrl(src))) {
          const image = this.inlineImage(src, key, attr("alt"), media);
          if (image.media) used.add(image.media);
          if (typeof image.block["resource"] === "string") images.push({ path: add(image.block["resource"]) });
        }
      } else pending.push(...node.childNodes);
    }
    // Native galleries live in the paired result, not necessarily in the
    // exporter's simplified card HTML. Preserve each source item ID so product
    // and place images stay with their owner; never guess groups by position.
    for (const raw of values(result?.["content"])) {
      const gallery = object(raw); if (gallery?.["type"] !== "image_gallery") continue;
      for (const item of values(gallery["images"])) {
        const info = object(item), url = httpUrl(info?.["thumbnail_url"]) ?? httpUrl(info?.["url"]); if (!info || !url) continue;
        const urls = new Set([url, httpUrl(info["url"])]);
        const jobKeys = new Set([...urls].flatMap(u => u ? [...native.byUrl.get(u) ?? []] : []));
        const fromCard = jobKeys.size === 1 ? byKey([...jobKeys][0]) : undefined;
        const captured = fromCard ?? owned.find(m => urls.has(text(object(this.#meta(m)?.["candidate"])?.["url"]) ?? ""));
        const pageMatches = owned.filter(m => !!info["page_url"] && this.#meta(m)?.["source_url"] === info["page_url"]);
        const key = text((captured ?? (pageMatches.length === 1 ? pageMatches[0] : undefined))?.["resource_key"]);
        const image = this.inlineImage(url, key, text(info["title"]), owned);
        if (image.media) used.add(image.media);
        if (typeof image.block["resource"] !== "string") continue;
        const path = add(image.block["resource"]), id = text(info["id"]);
        const previous = images.find(entry => entry["path"] === path && (!entry["source_id"] || entry["source_id"] === id));
        const attrs = { ...(id ? { source_id: id } : {}), ...(httpUrl(info["page_url"]) ? { page_url: info["page_url"]! } : {}),
          ...(text(info["title"]) ? { title: info["title"]! } : {}) };
        if (previous) Object.assign(previous, attrs);
        else images.push({ path, ...attrs });
      }
    }
    // Map photos are not image_gallery entries. The paired result stores place
    // IDs and photo URLs; only exact, same-call captured media can supply bytes.
    // Unfetched photos remain in the source result, not invented file bindings.
    if (card["kind"] === "places_map") {
      const {places,photos} = native;
      if(Object.keys(places).length) data["enriched_places"]=places;
      const map = byKey(text(card["map_key"]));
      if (map && map["kind"] === "place_map") {
        const meta = this.#meta(map), id = text(this.mediaBlock(map)?.["resource"]);
        if (meta && id && this.values.find(r=>r["id"]===id)?.["availability"]==="embedded") {
          data["map"]=mapCamera(card,meta,add(id),input);
          used.add(map);
        }
      }
      for (const [placeId, place] of Object.entries(places)) {
        const bind = (captured: JsonObject, photoUrl?: string, credit?: string) => {
          if(captured["kind"]!=="image-search" || used.has(captured))return;
          const image = this.mediaBlock(captured), id = text(image?.["resource"]); if (!id) return;
          used.add(captured); const path = add(id);
          const previous = images.find(item => item["path"] === path && (!item["source_id"] || item["source_id"] === placeId));
          const attrs = { path, source_id:placeId, ...(photoUrl?{source_url:photoUrl}:{}), ...(credit?{credit}:{}),
            ...(httpUrl(object(place)?.["maps_url"])?{page_url:object(place)!["maps_url"]!}:{}) };
          if (previous) Object.assign(previous,attrs);
          else images.push(attrs);
        };
        for (const photo of photos) {
          if (photo.place!==placeId) continue;
          const captured=byKey(photo.key);
          if(captured) bind(captured,photo.src,photo.credit);
        }
        for (const rawPhoto of values(object(place)?.["photos"])) {
          const photo = object(rawPhoto), url = httpUrl(photo?.["url"]); if (!url) continue;
          const candidates = owned.filter(m => {
            const meta = this.#meta(m); if (!meta || meta["display_eligible"] === false) return false;
            return object(meta["candidate"])?.["url"] === url || meta["source_url"] === url;
          });
          if (candidates.length === 1) bind(candidates[0]!, url);
        }
        // Light keeps WebP bytes in the reading image and only the place page
        // URL in metadata. A unique exact page URL proves the PLACE, not which
        // photo from the API list it was; do not fabricate a photo URL/author.
        const mapsUrl = httpUrl(object(place)?.["maps_url"]);
        if (mapsUrl && Object.values(places).filter(place => object(place)?.["maps_url"] === mapsUrl).length === 1) {
          for (const captured of owned) {
            const meta = this.#meta(captured);
            if (meta?.["display_eligible"] !== false && meta?.["source_url"] === mapsUrl) bind(captured);
          }
        }
      }
    }
    const icons: JsonObject[] = [];
    for (const raw of values(card["widget_icons"])) {
      const icon = object(raw), name = text(icon?.["name"]); if (!icon || !name) continue;
      const meta = this.#meta(icon) ?? this.#data.restore(icon, { data_url: "data_ref" });
      const data = text(meta["data_url"]), url = httpUrl(meta["source_url"]);
      if (!data && !url) continue;
      const id = this.#resource({ ...meta, id: text(meta["key"]) ?? `${view["source"]}:${name}`, ...(name ? { name } : {}) }, "image", data);
      icons.push({ name, path: add(id) });
    }
    if (files.length) view["files"] = files;
    if (images.length || icons.length || data["map"] || data["enriched_places"]) view["data"] = { ...data, ...(images.length ? { images } : {}), ...(icons.length ? { icons } : {}) };
  }

  artifactBlocks(artifact: JsonObject, owner: string): JsonObject[] {
    artifact = this.#data.restore(artifact, { file_data_url: "file_data_ref", svg_data_url: "svg_data_ref" });
    const name = text(artifact["name"]);
    const extension = text(artifact["extension"])?.toLowerCase();
    const language = text(artifact["language"]) ?? extension;
    const source = text(artifact["source"]);
    let dataUrl = text(artifact["file_data_url"]);
    const delivery = object(artifact["delivery"]);
    const digest = text(delivery?.["sha256"]);
    if (!dataUrl) {
      const reading = this.#readingFiles.find((entry) => !entry.used
        && entry.value.messageId === owner
        && (!name || entry.value.name === name)
        && (!digest || embeddedBase64DataUrl(entry.value.dataUrl).sha256 === digest));
      if (reading) {
        reading.used = true;
        dataUrl = reading.value.dataUrl;
      }
    }
    if (delivery?.["status"] === "embedded") {
      const saved = dataUrl && embeddedBase64DataUrl(dataUrl);
      if (!saved || !digest || saved.sha256 !== digest || saved.byteLength !== integer(artifact["size_bytes"])) {
        throw new TypeError("Claude delivery byte size or SHA-256 mismatch");
      }
    }
    const runnable = this.interactive && !!source && ["html", "htm", "jsx", "tsx"].includes(extension ?? "");
    if (runnable && !dataUrl) dataUrl = `data:${text(artifact["mime_type"]) ?? interactiveFileMime(name ?? `index.${extension}`)};base64,${Buffer.from(source!, "utf8").toString("base64")}`;
    const kind = extension === "svg" ? "diagram" : "file";
    const meta: JsonObject = {
      // A later message may capture a revised file under the same Artifact ID.
      // Its bytes belong to that occurrence, not the first global allocation.
      id: canonicalizeJcs({ message: owner, artifact: text(artifact["id"]) ?? name ?? "artifact" }),
      ...(name ? { name } : {}),
      ...(text(artifact["mime_type"]) ? { mime_type: text(artifact["mime_type"])! } : {}),
      ...(integer(artifact["size_bytes"]) !== undefined ? { size_bytes: integer(artifact["size_bytes"])! } : {})
    };
    const resource = this.#resource(meta, kind, dataUrl);
    const result: JsonObject[] = [];
    if (runnable) {
      const filename = name?.split(/[\\/]/u).at(-1) || `index.${extension}`;
      return [{ type: "interactive", display: "window", source: "claude.ai_artifact",
        format: extension === "jsx" || extension === "tsx" ? "react" : "html", title: text(artifact["description"]) ?? filename,
        files: [{ path: filename, resource }], entry: filename }];
    }
    if (extension === "svg" && source) result.push({ type: "diagram", format: "svg", source, rendered: resource });
    else if (source && !delivery) result.push({ type: "code", code: source, ...(language ? { language } : {}), ...(name ? { filename: name } : {}) });
    result.push({ type: "attachment", resource });
    return result;
  }

}

function orderedMessages(payload: JsonObject, profile: Profile): JsonObject[] {
  const messages = values(payload["messages"]).map((raw) => {
    const message = object(raw);
    if (!message) throw new TypeError("Claude message sequence contains a non-object entry");
    return message;
  });
  const byId = new Map<string, JsonObject>();
  for (const message of messages) {
    const id = text(message["id"]);
    if (!id || byId.has(id)) throw new TypeError("Claude message identity is missing or duplicated");
    byId.set(id, message);
  }
  const topology = object(payload["tree_topology"]);
  const declared = profile === "tree" ? values(topology?.["message_order"]) : values(payload["active_message_ids"]);
  const order = declared.flatMap((value) => text(value) ? [text(value)!] : []);
  if (order.length > 0) {
    if (new Set(order).size !== order.length) throw new TypeError("Claude message order contains duplicate identities");
    const selected = order.map((id) => byId.get(id));
    if (selected.some((message) => !message)) throw new TypeError("Claude message order references a missing identity");
    if (profile === "tree" && selected.length !== messages.length) throw new TypeError("Claude Tree order does not cover the complete tree");
    return selected as JsonObject[];
  }
  return [...messages].sort((left, right) => (integer(left["index"]) ?? 0) - (integer(right["index"]) ?? 0));
}

function publicThinking(block: JsonObject, limitations: JsonObject[], at: string): JsonObject | undefined {
  const visibility = text(block["visibility"]);
  if (visibility && !visibility.startsWith("public")) return undefined;
  const body = visibility === "public_body" ? text(block["body"]) : undefined;
  const summaries = values(block["summaries"]).flatMap((value) => text(value) ? [text(value)!] : []);
  const value = body ?? (summaries.length > 0 ? summaries.join("\n\n") : undefined);
  if (!value) return undefined;
  if (block["truncated"] === true || block["cut_off"] === true) {
    limitations.push({ code: "claude-public-thinking-truncated", at, detail: "Claude marked this public thinking block as truncated" });
  }
  return {
    type: body ? "reasoning" : "reasoning_summary",
    text: value,
    format: "markdown",
    ...(body && summaries.length > 0 ? { title: summaries.join("\n") } : {}),
    ...(stableDuration(block) !== undefined ? { duration: stableDuration(block)! } : {})
  };
}

function visibleToolOutput(block: JsonObject): JsonValue | undefined {
  const parts: JsonValue[] = [];
  const message = text(block["message"]);
  if (message) parts.push(message);
  for (const raw of values(block["content"])) {
    if (typeof raw === "string") {
      if (raw.length > 0) parts.push(raw);
      continue;
    }
    const item = object(raw);
    if (!item) continue;
    if (item["type"] === "text") {
      const value = text(item["text"]);
      if (value) parts.push(value);
    } else if (item["type"] !== "knowledge" && item["type"] !== "image_gallery") {
      // Source cards are projected through the source pool. Other captured tool
      // records (e.g. tool_reference) are visible results, not disposable metadata.
      parts.push(item);
    }
  }
  const unique = [...new Map(parts.map(value => [canonicalizeJcs(value), value])).values()];
  return unique.length === 0 ? undefined : unique.length === 1 ? unique[0] : unique;
}

function mediaRecords(message: JsonObject): JsonObject[] {
  return values(message["media"]).flatMap((raw) => {
    const media = object(raw);
    return media && text(media["kind"]) !== "source-icon" ? [media] : [];
  });
}

function projectMessageContent(input: Readonly<{
  message: JsonObject;
  messageIndex: number;
  resources: ClaudeResourcePool;
  sources: ClaudeSourcePool;
  tools: ClaudeToolPool;
  artifacts: readonly JsonObject[];
  limitations: JsonObject[];
  readingHtml?: string;
  mountedHtml?: string;
  cowork?: boolean;
  onSystemContent?: (block: JsonObject) => void;
}>): JsonObject[] {
  const { message, messageIndex, resources, sources, tools, limitations } = input;
  // Tool reads are occurrences, not independent gallery or attachment items.
  const allMedia = mediaRecords(message);
  const media = allMedia.filter(m=>m["kind"]!=="tool-image");
  const reads = allMedia.filter(m=>m["kind"]==="tool-image" && m["message_id"]===message["id"]);
  const usedMedia = new Set<JsonObject>();
  const diagrams = media.filter((entry) => text(entry["kind"]) === "diagram-svg" && integer(entry["before_text_index"]) === undefined);
  const beforeText = new Map<number, JsonObject[]>();
  for (const entry of media) {
    const before = integer(entry["before_text_index"]);
    if (before === undefined) continue;
    beforeText.set(before, [...(beforeText.get(before) ?? []), entry]);
  }
  const artifactsById = new Map<string, JsonObject>();
  for (const artifact of input.artifacts) {
    const id = text(artifact["id"]);
    if (id) artifactsById.set(id, artifact);
  }
  const usedArtifacts = new Set<JsonObject>();
  const elements = (node: DefaultTreeAdapterTypes.ParentNode): DefaultTreeAdapterTypes.Element[] => node.childNodes.flatMap(child => "tagName" in child ? [child, ...elements(child)] : []);
  const plain = (node: DefaultTreeAdapterTypes.ParentNode): string => node.childNodes.map(child => "value" in child ? child.value : "childNodes" in child ? plain(child) : "").join("");
  const attr = (node: DefaultTreeAdapterTypes.Element, name: string) => node.attrs.find(a => a.name === name)?.value;
  const blocks = [...values(message["blocks"])];
  const hasClass = (node: DefaultTreeAdapterTypes.ChildNode, name: string): boolean =>
    "tagName" in node && (attr(node, "class") ?? "").split(/\s+/u).includes(name);
  const nativeViews = new Map<string, JsonObject[]>(), nativeKinds = new Map<string, string[]>(), nativePlaced = new Set<string>(), nativeUsed = new Set<string>();
  const deliveryEvidence = resources.interactive ? claudeDeliveries(message, input.readingHtml, tree => resources.restoreReading(tree)) : undefined;
  const deliveries = deliveryEvidence?.cards ?? new Map<string, JsonObject>();
  const allTools = [...blocks, ...values(message["cowork_page_tools"])].flatMap(raw => object(raw) ? [object(raw)!] : []);
  const scheduleCards = resources.interactive ? claudeSchedules(allTools,input.readingHtml) : undefined;
  const skills = new Map<JsonObject, JsonObject[]>();
  if (resources.interactive) for (const tool of allTools) {
    if (tool["type"] !== "tool_use" || tool["name"] !== "propose_skills" || !text(tool["id"])) continue;
    const results = allTools.filter(b => b["type"] === "tool_result" && b["tool_use_id"] === tool["id"]);
    const cards = skillProposals(tool, results.some(b => b["is_error"] === true), (source, index) =>
      resources.sourceFile("SKILL.md", source, "text/markdown", `${message["id"]}:${tool["id"]}:${index}`));
    // Group a directly adjacent call and result in the same process fold.
    const following = allTools[allTools.indexOf(tool)+1];
    skills.set(following && results.includes(following) ? following : tool, cards);
  }
  const deliveryAliases = new Map<string, string>();
  for (const tool of allTools) {
    const original = values(object(tool["native_card"])?.["files"]).flatMap(f => object(f) ? [object(f)!] : []);
    if (!original.length || typeof tool["id"] !== "string" || deliveries.has(tool["id"])) continue;
    const matches = [...deliveries].filter(([, card]) => {
      const files = values(card["files"]).flatMap(f => object(f) ? [object(f)!] : []);
      return files.length === original.length && files.every(file => original.filter(f => resources.artifactMatchesFile(f, file)).length === 1);
    });
    if (matches.length === 1) deliveryAliases.set(tool["id"], matches[0]![0]);
  }
  const deliveryTools = [...deliveries].map(([id, card]) => ({ type: "tool_use", id, native_card: card } as JsonObject));
  const deliveryUrls = new Map<string, Set<string>>();
  if (resources.interactive) for (const raw of [...deliveryTools, ...allTools]) {
    const id = text(raw["id"]), card = object(raw["native_card"]), kind = text(card?.["kind"]);
    if (id && deliveryAliases.has(id)) continue;
    if (raw["type"] !== "tool_use" || !id || !card || !kind || nativeViews.has(id)) continue;
    const result = allTools.find(entry => entry["type"] === "tool_result" && entry["tool_use_id"] === id);
    const write = (name: string, source: string, mime: string, data?: string) => resources.sourceFile(name, source, mime, `${message["id"]}:${id}`, data);
    const view = claudeInteractive(raw, result, write);
    const files = values(card["files"]).flatMap(f => object(f) ? [object(f)!] : []);
    const fallback = !view && deliveries.has(id) && files.every(f => typeof f["name"] === "string" && safeVirtualPath(f["name"]) && typeof f["data_url"] === "string")
      ? files.map(f => ({ type: "attachment", resource: write(String(f["name"]), "", interactiveFileMime(String(f["name"])), String(f["data_url"])) } as JsonObject)) : [];
    if (!view && !fallback.length) continue;
    if (view) resources.nativeAssets(card, view, media, usedMedia, result);
    nativeViews.set(id, view ? [view] : fallback); nativeKinds.set(kind, [...nativeKinds.get(kind) ?? [], id]);
    for (const url of [card["source_url"], ...values(card["source_aliases"])]) {
      if (typeof url !== "string" || !/^https?:\/\//iu.test(url)) continue;
      const owners = deliveryUrls.get(url) ?? new Set<string>(); owners.add(id); deliveryUrls.set(url, owners);
    }
    // The group already owns these exact same-message source bytes. Keep the
    // original creating/publishing tools, but not a second standalone preview.
    for (const file of values(card["files"]).flatMap(f => object(f) ? [object(f)!] : [])) for (const artifact of input.artifacts) {
      if (resources.artifactMatchesFile(artifact, file)) usedArtifacts.add(artifact);
    }
  }
  const nativeId = (node: DefaultTreeAdapterTypes.Element): string | undefined => {
    const marker = attr(node, "data-osis-native-card-id");
    if (marker && nativeViews.has(marker)) return marker;
    if (node.tagName === "a") {
      const owners = deliveryUrls.get(attr(node, "href") ?? "");
      if (owners?.size === 1) return [...owners][0];
    }
    const kind = attr(node, "data-osis-native-card"); if (!kind) return;
    const id = attr(node, "data-tool-use-id"), matches = nativeKinds.get(kind);
    return id && nativeViews.has(id) ? id : matches?.length === 1 ? matches[0] : undefined;
  };
  const takeNative = (id: string): JsonObject[] => {
    id = deliveryAliases.get(id) ?? id;
    const view = nativeViews.get(id); if (!view || nativeUsed.has(id)) return [];
    nativeUsed.add(id); return view;
  };
  // Pair visible panels only within their exact source message. Cowork's saved
  // reading surface resolves its order placeholders into ID-owned activities;
  // raw rich_html alone does not contain those resolved groups. Sibling process
  // panels belong after the preceding prose, not before the entire answer.
  const capturedReading = deliveryEvidence?.readingHtml ?? input.readingHtml;
  const capturedText: string[] = [];
  const capturedByBlock = new Map<JsonValue,string|null>();
  let processPrefix = "";
  for (const node of capturedReading ? parseFragment(capturedReading).childNodes : []) {
    if (!("tagName" in node)) continue;
    if (hasClass(node, "markdown")) {
      const html=processPrefix + serialize(node);
      const slot=attr(node,"data-osis-block");
      if (!input.cowork && slot && /^\d+$/u.test(slot)) {
        const owner=blocks[Number(slot)];
        if(owner && object(owner)?.["type"]==="text") capturedByBlock.set(owner,capturedByBlock.has(owner)?null:html);
      }
      capturedText.push(html); processPrefix="";
    }
    else if (message["role"] === "user" && hasClass(node, "user-bubble")) {
      capturedText.push(...node.childNodes.filter(child => hasClass(child, "markdown")).map(child => serialize(child as DefaultTreeAdapterTypes.Element)));
    } else if (input.cowork && "tagName" in node && (hasClass(node, "activity") || attr(node, "data-osis-cowork-activity-label") !== undefined)) {
      if (capturedText.length) capturedText[capturedText.length - 1] += serializeOuter(node);
      else processPrefix += serializeOuter(node);
    }
  }
  const visibleText = blocks.filter(raw => object(raw)?.["type"] === "text" && object(raw)?.["reading_surface_visible"] !== false);
  const useCapturedText = capturedText.length > 0 && capturedText.length === visibleText.length;
  const capturedActivities = input.cowork === true && useCapturedText && capturedText.some(panel => /data-osis-cowork-tool-id|data-osis-cowork-activity-label|class="thinking activity"/u.test(panel));
  // Some native tools have no rendered disclosure. If the immediately surrounding
  // recorded calls belong to the same activity, that activity owns the gap too.
  const activityAnchor = new Map<string,string>();
  if (capturedActivities) {
    const panels = new Map<string,number>();
    let ordinal = 0;
    for (const html of capturedText) for (const node of elements(parseFragment(html))) {
      if (node.tagName !== "details" || !hasClass(node,"activity")) continue;
      ordinal++;
      for (const child of elements(node)) {
        const id = attr(child,"data-osis-cowork-tool-id");
        if (id) panels.set(id,ordinal);
      }
    }
    const calls = values(message["cowork_page_tools"]).flatMap(raw => {
      const b=object(raw); return b?.["type"]==="tool_use" && typeof b["id"]==="string" ? [b["id"]] : [];
    });
    let previous: string | undefined;
    let gap: string[] = [];
    for (const id of calls) {
      if (!panels.has(id)) { gap.push(id); continue; }
      if (previous && panels.get(previous)===panels.get(id)) for (const missing of gap) activityAnchor.set(missing,id);
      previous=id;gap=[];
    }
  }
  const capturedStepLabels = new Set(capturedActivities ? capturedText.flatMap(panel => elements(parseFragment(panel))
    .filter(n => hasClass(n, "activity") && elements(n).some(c => hasClass(c, "thinking-step")))
    .map(n => n.childNodes.find(c => "tagName" in c && c.tagName === "summary"))
    .flatMap(n => n && "childNodes" in n ? [plain(n).trim()] : [])) : []);
  const inlineKeys = new Set<string>(), inlineArtifacts = new Set<string>();
  for (const raw of blocks) {
    const block = object(raw), rich = block?.["type"] === "text" ? text(block["rich_html"]) : undefined;
    if (!rich || block?.["reading_surface_visible"] === false) continue;
    for (const node of elements(parseFragment(rich))) {
      const native = nativeId(node); if (native) nativePlaced.add(native);
      const key = attr(node, "data-osis-cowork-activity-key"), artifact = attr(node, "data-osis-artifact-id");
      if (key) inlineKeys.add(key);
      if (artifact) inlineArtifacts.add(artifact);
    }
  }
  const disclosureKey = (block: JsonObject) => text(block["cowork_disclosure_key"] ?? object(block["raw"])?.["_osis_cowork_disclosure_key"]);
  const inlineThinking = new Map(blocks.flatMap(raw => {
    const block = object(raw), key = block ? disclosureKey(block) : undefined;
    return block?.["type"] === "thinking" && key && inlineKeys.has(key) ? [[key, block] as const] : [];
  }));
  const consumedThinking = new Set<JsonObject>(), consumedTools = new Set<string>(), activityLabels = new Set<string>();
  const placedArtifacts = input.artifacts.flatMap(artifact => {
    const placement = object(artifact["dom_placement"]), before = integer(placement?.["before_text_index"]);
    return before === undefined || inlineArtifacts.has(String(artifact["id"])) ? []
      : [{ artifact, before, order: integer(placement?.["dom_order"]) ?? 0 }];
  }).sort((a, b) => a.order - b.order);
  const content: JsonObject[] = [];
  for (const raw of values(message["attachments"])) {
    const attachment = object(raw);
    const linked = artifactsById.get(text(attachment?.["delivery_artifact_id"]) ?? "");
    if (linked && linked["file_uuid"] && linked["file_uuid"] === attachment?.["id"] && object(linked["delivery"])?.["status"]==="embedded") {
      // A file sent by the tool can also appear in the ordinary attachment
      // list. Only suppress its byte-identical non-inline copy, never a read.
      for(const m of media)if(m["kind"]==="attachment-image" && m["attachment_id"]===linked["file_uuid"] &&
          !m["inline"] && resources.sameDeliveryImage(m,linked))usedMedia.add(m);
      continue;
    }
    if (attachment) content.push(...resources.attachmentBlocks(attachment, text(message["id"])!));
  }
  let textIndex = 0;
  let languageWitnesses: Map<string, Set<string>> | undefined;
  const recoverCodeLanguages = (fragment: DefaultTreeAdapterTypes.ParentNode): void => {
    const key = (node: DefaultTreeAdapterTypes.ParentNode) => plain(node).replace(/\r\n/gu, "\n").trim();
    const unlabeled = elements(fragment).filter(node => node.tagName === "pre" && !attr(node, "data-language")
      && !elements(node).some(code => /(?:^|\s)language-\S+/u.test(attr(code, "class") ?? "")));
    if (!unlabeled.length || !input.mountedHtml) return;
    if (!languageWitnesses) {
      languageWitnesses = new Map();
      for (const code of elements(parseFragment(input.mountedHtml))) {
        if (code.tagName !== "code") continue;
        const language = /(?:^|\s)language-([a-z0-9_+#.-]+)/iu.exec(attr(code, "class") ?? "")?.[1];
        if (!language || !key(code)) continue;
        const values = languageWitnesses.get(key(code)) ?? new Set<string>();
        values.add(language); languageWitnesses.set(key(code), values);
      }
    }
    for (const pre of unlabeled) {
      const found = languageWitnesses.get(key(pre));
      if (found?.size === 1) pre.attrs.push({ name: "data-language", value: [...found][0]! });
    }
  };

  // Group only explicit same-call search galleries at the same insertion point.
  const appendMedia = (entry: JsonObject): void => {
    if (usedMedia.has(entry)) return;
    if (resources.interactive && entry["kind"]==="image-search" && text(entry["gallery_key"])) {
      const group=media.filter(m=>!usedMedia.has(m) && m["kind"]===entry["kind"] && m["tool_use_id"]===entry["tool_use_id"]
        && m["gallery_key"]===entry["gallery_key"] && m["before_text_index"]===entry["before_text_index"]);
      const files:JsonObject[]=[],images:JsonObject[]=[];
      for (const m of group) {
        const ref=resources.mediaBlock(m)?.["resource"]; if (!ref) continue;
        const path="assets/search-"+(files.length+1);
        files.push({path,resource:ref});
        images.push({path,title:text(m["name"])??"",page_url:httpUrl(m["source_url"])??""});
      }
      if(files.length>1){
        group.forEach(m=>usedMedia.add(m));
        content.push({type:"interactive",source:"claude.ai_image_gallery_display_v0",format:"structured",display:"box",files,data:{images}});
        return;
      }
    }
    const block = resources.mediaBlock(entry);
    usedMedia.add(entry);
    if (block) content.push(block);
  };
  const takeArtifact = (artifact: JsonObject): JsonObject[] => {
    if (usedArtifacts.has(artifact)) return [];
    usedArtifacts.add(artifact);
    return resources.artifactBlocks(artifact, text(message["id"])!);
  };
  const appendArtifacts = (vendorCall: JsonValue | undefined): void => {
    const artifact = artifactsById.get(text(vendorCall) ?? "");
    if (!artifact || inlineArtifacts.has(String(artifact["id"])) || placedArtifacts.some(p => p.artifact === artifact)) return;
    content.push(...takeArtifact(artifact));
  };
  const appendPlacedArtifacts = (index: number): void => {
    for (const placement of placedArtifacts) if (placement.before === index) content.push(...takeArtifact(placement.artifact));
  };
  // A tool output can interleave text with several images. Keep one ordered
  // run per output_resource under the original call, even for repeated bytes.
  const projectResult = (block: JsonObject, base: JsonObject):JsonObject[] => {
    const items=values(block["content"]), images=new Map<number,string>();
    for(const raw of values(block["tool_images"])){
      const info=object(raw), index=integer(info?.["content_index"]);
      if(!info || index===undefined || !text(info["resource_key"]) || !text(block["tool_use_id"]))continue;
      const item=object(items[index]);
      if(item?.["type"]!=="image" || (item["file_uuid"] && item["file_uuid"]!==info["file_uuid"]))continue;
      const matches=reads.filter(m=>m["tool_use_id"]===block["tool_use_id"] &&
        m["resource_key"]===info["resource_key"] && (!info["job_key"]||m["job_key"]===info["job_key"]));
      if(matches.length!==1)continue;
      const id=resources.toolImage(matches[0]!,String(message["id"]));
      if(id)images.set(index,id);
    }
    if(!images.size){
      const output=visibleToolOutput(block);
      return [{...base,...(output!==undefined?{output}:{})}];
    }
    const result:JsonObject[]=[];
    let pending:JsonValue[]=[];
    const emit=(id?:string)=>{
      const output=visibleToolOutput({content:pending});
      if(id||output!==undefined)result.push({...base,...(output!==undefined?{output}:{}),...(id?{output_resource:id}:{})});
      pending=[];
    };
    for(const [index,item] of items.entries()){
      const id=images.get(index);
      if(id)emit(id);else pending.push(item);
    }
    emit();
    return result;
  };
  const projectTool = (block: JsonObject): JsonObject[] => {
    if (capturedActivities) {
      const id = text(block["id"] ?? block["tool_use_id"]), key = `${block["type"]}:${id}`;
      if (id && consumedTools.has(key)) return [];
      if (id) consumedTools.add(key);
    }
    const type = block["type"], call = tools.id(type === "tool_use" ? block["id"] : block["tool_use_id"]);
    if (type === "tool_use") tools.remember(block["id"], block);
    const base: JsonObject = { type: "tool", kind: type === "tool_use" ? "call" : "result",
      ...(call ? { call } : {}), ...(text(block["name"]) ? { name: text(block["name"])! } : {}),
      ...(text(block["message"]) ? { title: text(block["message"])! } : {}),
      ...(type === "tool_use" && block["input"] !== undefined && block["input"] !== null ? { input: block["input"]! } : {}),
      ...(type === "tool_result" && typeof block["is_error"] === "boolean" ? { success: !block["is_error"] } : {}),
      ...(stableDuration(block) !== undefined ? { duration: stableDuration(block)! } : {}) };
    const result = type==="tool_result" ? projectResult(block,base) : [base];
    if (type === "tool_result") {
      const sourceIds = deduplicate([...sources.addCitationList(block["sources"]),
        ...(block["_osis_cowork_page_state_tool"] === true ? [] : sources.addToolContent(block["content"]))]);
      const query = tools.queryFor(block["tool_use_id"]);
      if (query || sourceIds.length) result.push({ type: "search", ...(query ? { query } : {}), ...(sourceIds.length ? { sources: sourceIds } : {}) });
    }
    const proposals = skills.get(block);
    if (proposals) { result.push(...proposals); skills.delete(block); }
    const viewId = deliveryAliases.get(String(block["id"])) ?? String(block["id"]);
    if (type === "tool_use" && !nativePlaced.has(viewId)) result.push(...takeNative(viewId));
    if (type === "tool_use" && scheduleCards) {
      const id = String(block["id"]);
      result.push(...scheduleCards.get(id) ?? []);
      scheduleCards.delete(id);
    }
    return result;
  };

  const emittedInline = new Set<string>();
  let pageToolsEmitted = false;
  const appendRich = (html: string): void => {
    let marker = "CLOUDIG_CLAUDE_MEDIA_";
    while (html.includes(marker)) marker += "_";
    const projected: JsonObject[][] = [];
    const fragment = parseFragment(html);
    resources.restoreReading(fragment);
    recoverCodeLanguages(fragment);
    const activityBlocks = (node: DefaultTreeAdapterTypes.Element): JsonObject[] | undefined => {
      if (!capturedActivities) return;
      if (attr(node, "data-osis-cowork-activity-label") !== undefined) {
        const label = plain(node).trim(); if (!label) return [];
        activityLabels.add(label);
        return [{ type: "tool", kind: "activity", title: label }];
      }
      if (node.tagName !== "details" || !hasClass(node, "thinking") || !hasClass(node, "activity")) return;
      const heading = node.childNodes.find(n => "tagName" in n && n.tagName === "summary");
      const label = heading && "childNodes" in heading ? plain(heading).trim() : "";
      if (label) activityLabels.add(label);
      const ids = new Set(elements(node).flatMap(n => attr(n, "data-osis-cowork-tool-id") ? [attr(n, "data-osis-cowork-tool-id")!] : []));
      const matchingTools = allTools.filter(b => {
        const id = String(b["id"] ?? b["tool_use_id"]);
        return ids.has(activityAnchor.get(id) ?? id) && ["tool_use", "tool_result"].includes(String(b["type"]));
      });
      // If an ID has no structured witness, keep the captured process content.
      // Never discard an unfamiliar tool merely because its vendor name is new.
      const knownIds = new Set(matchingTools.map(b => String(b["id"] ?? b["tool_use_id"])));
      const residue = parseFragment(serialize(node));
      const strip = (parent: DefaultTreeAdapterTypes.ParentNode): void => {
        parent.childNodes = parent.childNodes.filter(n => {
          if (!("tagName" in n)) return true;
          if (parent === residue && n.tagName === "summary") return false;
          if (hasClass(n, "activity-done")) return false;
          if (knownIds.has(attr(n, "data-osis-cowork-tool-id") ?? "")) return false;
          strip(n);
          if (hasClass(n, "cowork-tools") && !elements(n).some(c => attr(c, "data-osis-cowork-tool-id"))) return false;
          return true;
        });
      };
      strip(residue);
      const body = inertHtmlFragment(serialize(residue)), hasBody = plain(residue).trim().length > 0;
      const thinking = blocks.flatMap(raw => object(raw) ? [object(raw)!] : []).find(b => b["type"] === "thinking" && !consumedThinking.has(b)
        && values(b["summaries"]).some(s => s === label));
      const result: JsonObject[] = [];
      if (hasBody && body) {
        if (thinking) consumedThinking.add(thinking);
        result.push({ type: "reasoning", format: "html", text: body, ...(label ? { title: label } : {}),
          ...(thinking && stableDuration(thinking) !== undefined ? { duration: stableDuration(thinking)! } : {}) });
      } else if (thinking && !capturedStepLabels.has(label)) {
        consumedThinking.add(thinking);
        const value = publicThinking(thinking, limitations, `/messages/${messageIndex}/content/${content.length}`);
        if (value) result.push(value);
      }
      const toolBlocks = matchingTools.flatMap(block => projectTool(block));
      const firstTool = elements(node).findIndex(n => knownIds.has(attr(n, "data-osis-cowork-tool-id") ?? ""));
      const firstStep = elements(node).findIndex(n => hasClass(n, "thinking-step"));
      if (firstTool >= 0 && firstStep >= 0 && firstTool < firstStep) result.unshift(...toolBlocks);
      else result.push(...toolBlocks);
      if (label && result.length && !result[0]!["title"]) result[0]!["title"] = label;
      if (!result.length && label && !matchingTools.length) result.push({ type: "tool", kind: "activity", title: label });
      return result;
    };
    const rewrite = (parent: DefaultTreeAdapterTypes.ParentNode): void => {
      parent.childNodes = parent.childNodes.map(child => {
        if (!("tagName" in child)) return child;
        const native = nativeId(child);
        if (native) {
          projected.push(takeNative(native));
          const replacement = defaultTreeAdapter.createTextNode(`\uE000${marker}${projected.length - 1}\uE001`);
          replacement.parentNode = parent; return replacement;
        }
        const activity = activityBlocks(child);
        if (activity) {
          projected.push(activity);
          const replacement = defaultTreeAdapter.createTextNode(`\uE000${marker}${projected.length - 1}\uE001`);
          replacement.parentNode = parent; return replacement;
        }
        // Exporters open their process panels to capture them. That capture
        // state is not a request to expand them in Reader; authored <details>
        // without the exporter-specific thinking class retain their own state.
        if (child.tagName === "details" && (attr(child, "class") ?? "").split(/\s+/u).includes("thinking")) {
          child.attrs = child.attrs.filter(attribute => attribute.name !== "open");
        }
        const artifactId = attr(child, "data-osis-artifact-id"), activityKey = attr(child, "data-osis-cowork-activity-key");
        const artifact = artifactId ? artifactsById.get(artifactId) : undefined;
        const thinking = activityKey ? inlineThinking.get(activityKey) : undefined;
        if (artifact || thinking) {
          const replacementBlocks: JsonObject[] = artifact ? takeArtifact(artifact) : [];
          if (thinking && activityKey && !emittedInline.has(activityKey)) {
            emittedInline.add(activityKey);
            const value = publicThinking(thinking, limitations, `/messages/${messageIndex}/content/${content.length}`);
            if (value) replacementBlocks.push(value);
            if (!pageToolsEmitted) {
              pageToolsEmitted = true;
              for (const raw of pageTools) replacementBlocks.push(...projectTool(object(raw)!));
            }
          }
          projected.push(replacementBlocks);
          const replacement = defaultTreeAdapter.createTextNode(`\uE000${marker}${projected.length - 1}\uE001`);
          replacement.parentNode = parent;
          return replacement;
        }
        if (child.attrs.some(attr => attr.name === "class" && attr.value.split(/\s+/u).includes("osis-mermaid-card"))) {
          const source = mermaidCardSource(child);
          const imageNode = mermaidCardVisual(child);
          if (source) {
            let rendered: JsonValue | undefined;
            if (imageNode) {
              const attr = (name: string) => imageNode.attrs.find(entry => entry.name === name)?.value;
              const svg = imageNode.tagName === "svg" ? inertStandaloneSvg(serializeOuter(imageNode)) : undefined;
              const image = resources.inlineImage(svg ? `data:image/svg+xml;utf8,${encodeURIComponent(svg)}` : attr("src") ?? "", attr("data-resource-key"), attr("alt"), media, "diagram");
              if (image.media) usedMedia.add(image.media);
              rendered = image.block["rendered"];
            }
            projected.push([{ type: "diagram", format: "mermaid", source, ...(rendered ? { rendered } : {}) }]);
            const replacement = defaultTreeAdapter.createTextNode(`\uE000${marker}${projected.length - 1}\uE001`);
            replacement.parentNode = parent;
            return replacement;
          }
        }
        if (child.tagName === "img") {
          const attr = (name: string) => child.attrs.find(entry => entry.name === name)?.value;
          const image = resources.inlineImage(attr("src") ?? "", attr("data-resource-key"), attr("alt"), media);
          if (image.media) usedMedia.add(image.media);
          const nested = preserveNestedImage(parent, child, image.block);
          if (nested) { nested.parentNode = parent; return nested; }
          projected.push([image.block]);
          const replacement = defaultTreeAdapter.createTextNode(`\uE000${marker}${projected.length - 1}\uE001`);
          replacement.parentNode = parent;
          return replacement;
        }
        rewrite(child); return child;
      });
    };
    rewrite(fragment);
    const serialized = serialize(fragment);
    for (const piece of serialized.split(new RegExp(`(\\uE000${marker}[0-9]+\\uE001)`, "u"))) {
      const match = new RegExp(`^\\uE000${marker}([0-9]+)\\uE001$`, "u").exec(piece);
      if (match) content.push(...projected[Number(match[1])]!);
      else {
        const inert = inertHtmlFragment(piece);
        if (!inert) continue;
        const node = parseFragment(inert);
        // Splitting captured inline placeholders can leave empty ancestor
        // shells. They are not content and must not become a blank excerpt.
        if (plain(node).trim() || elements(node).some(n => ["hr", "br", "svg", "math", "table", "img"].includes(n.tagName))) content.push({ type: "html", html: inert });
      }
    }
  };

  // Light keeps a lossy DOM text projection in `markdown`; its saved reading
  // surface has the actual headings, formulas and code. Pair only exact owner
  // and one-for-one visible text panels, never guess across messages/branches.
  if (useCapturedText) for (const panel of capturedText) for (const node of elements(parseFragment(panel))) {
    const id = nativeId(node); if (id) nativePlaced.add(id);
  }
  let visibleTextIndex = 0;
  const toolKey = (raw: JsonValue) => { const block = object(raw); return block ? `${block["type"]}:${block["id"] ?? block["tool_use_id"] ?? ""}` : ""; };
  const existingTools = new Set(blocks.filter(raw => ["tool_use", "tool_result"].includes(String(object(raw)?.["type"]))).map(toolKey));
  const pageTools = values(message["cowork_page_tools"]).filter(raw => {
    const block = object(raw);
    if (!block || !["tool_use", "tool_result"].includes(String(block["type"]))) return false;
    const key = toolKey(raw); if (existingTools.has(key)) return false;
    existingTools.add(key); return true;
  });
  const firstAnswer = blocks.findIndex(raw => object(raw)?.["type"] === "text" && object(raw)?.["reading_surface_visible"] !== false);
  if (!capturedActivities && inlineThinking.size === 0) blocks.splice(firstAnswer < 0 ? blocks.length : firstAnswer, 0, ...pageTools);
  for (const raw of blocks) {
    const block = object(raw);
    if (!block) throw new TypeError("Claude content block is not an object");
    const type = text(block["type"]);
    if (type === "text") {
      appendPlacedArtifacts(textIndex);
      for (const entry of beforeText.get(textIndex) ?? []) appendMedia(entry);
      if (block["reading_surface_visible"] === false) { textIndex += 1; continue; }
      const markdown = text(block["markdown"]);
      const rich = capturedActivities ? capturedText[visibleTextIndex] : text(block["rich_html"]) ?? (capturedByBlock.size ? capturedByBlock.get(raw) : useCapturedText ? capturedText[visibleTextIndex] : undefined);
      visibleTextIndex += 1;
      if (rich) {
        appendRich(rich);
      } else if (markdown) {
        content.push(...projectMarkdownWithDiagrams(markdown, () => {
          const entry = diagrams.find((candidate) => !usedMedia.has(candidate));
          if (!entry) return undefined;
          usedMedia.add(entry);
          return resources.diagramResource(entry);
        }));
      }
      const citationIds = sources.addCitationList(block["citations"]);
      if (citationIds.length > 0) content.push({ type: "citations", sources: citationIds });
      textIndex += 1;
    } else if (type === "thinking") {
      if (capturedActivities) continue;
      if (inlineThinking.has(disclosureKey(block) ?? "")) continue;
      const thinking = publicThinking(block, limitations, `/messages/${messageIndex}/content/${content.length}`);
      if (thinking) content.push(thinking);
    } else if (type === "tool_use" || type === "tool_result") {
      if (capturedActivities) continue;
      content.push(...projectTool(block));
      if (type === "tool_result") {
        appendArtifacts(block["tool_use_id"]);
        const raw = object(block["raw"]) ?? block;
        for (const file of values(raw["file_deliveries"])) {
          const uuid = text(object(file)?.["file_uuid"]);
          if (!uuid) continue;
          const matches = input.artifacts.filter(a=>a["file_uuid"]===uuid &&
            values(object(a["delivery"])?.["tool_use_ids"]).includes(block["tool_use_id"] ?? raw["tool_use_id"] ?? null));
          if (matches.length===1) content.push(...takeArtifact(matches[0]!));
        }
      }
    } else if (type === "flag") {
      const notice = claudePlatformFlag(object(block["raw"]) ?? block);
      content.push(notice); input.onSystemContent?.(notice);
    } else if (type === "error" || type === "api_error") {
      content.push({ type: "unknown", kind: type, text: text(block["text"] ?? block["message"]) ?? canonicalizeJcs(block) });
    } else {
      const markdown = text(block["markdown"] ?? block["text"] ?? block["message"]);
      const html = !markdown ? inertHtmlFragment(text(block["rich_html"]) ?? "") : undefined;
      if (markdown) content.push({ type: "unknown", kind: "claude-visible-block", text: markdown });
      else if (html) content.push({ type: "html", html, label: type ?? "Claude" });
    }
  }

  appendPlacedArtifacts(textIndex);
  if (capturedActivities) {
    for (const raw of blocks) {
      const block = object(raw);
      if (block?.["type"] !== "thinking" || consumedThinking.has(block)) continue;
      const value = publicThinking(block, limitations, `/messages/${messageIndex}/content/${content.length}`);
      if (value) content.push(value);
    }
    for (const block of allTools) if (["tool_use", "tool_result"].includes(String(block["type"]))) content.push(...projectTool(block));
  } else if (inlineThinking.size > 0 && !pageToolsEmitted) for (const raw of pageTools) content.push(...projectTool(object(raw)!));
  for (const entries of [...beforeText.entries()].sort((left, right) => left[0] - right[0])) {
    if (entries[0] >= textIndex) for (const entry of entries[1]) appendMedia(entry);
  }
  for (const entry of media) appendMedia(entry);
  for (const id of nativeViews.keys()) content.push(...takeNative(id));
  for (const artifact of input.artifacts) {
    if (usedArtifacts.has(artifact)) continue;
    const projected = takeArtifact(artifact);
    // New Cowork placeholders distinguish published cards from Write/Read
    // working records. Preserve unplaced bytes inside a process fold, not as
    // another published document at the end of the answer.
    if (inlineKeys.size > 0 || (artifact["delivery"] && !values(object(artifact["delivery"])?.["tool_use_ids"]).length)) {
      const resource = projected.find(block => block["type"] === "attachment")?.["resource"];
      content.push({ type: "tool", kind: "activity", title: text(artifact["path"] ?? artifact["name"]) ?? "File",
        ...(!artifact["delivery"] && text(artifact["source"]) ? { output: artifact["source"]! } : {}),
        ...(resource ? { output_resource: resource } : {}) });
    }
    else content.push(...projected);
  }

  const activity = text(message["public_activity_summary"]);
  if (activity && !activityLabels.has(activity) && !content.some((entry) => [entry["text"], entry["title"]].some((value) => value === activity))) {
    const thinking = content.filter((entry) => entry["type"] === "reasoning" || entry["type"] === "reasoning_summary");
    // A pure thinking panel's public heading belongs to that same fold. It is
    // not an additional empty tool event. Keep real/mixed tool activity separate.
    if (thinking.length === 1 && !thinking[0]!["title"] && !content.some((entry) => entry["type"] === "tool")) {
      thinking[0]!["title"] = activity;
    } else content.unshift({ type: "tool", kind: "activity", title: activity });
  }
  const status = object(message["page_status"]), statusLabel = text(status?.["label"]);
  if (status?.["type"] === "compaction" && statusLabel && !content.some(b => b["title"] === statusLabel)) {
    content.push({ type: "tool", kind: "activity", title: statusLabel,
      ...(text(status["state"]) ? { status: status["state"]! } : {}) });
  }
  return content;
}

async function parseClaudeWeb(context: AdapterParseContext, profile: Profile, payloadName: string): Promise<JsonObject> {
  const limitations: JsonObject[] = [];
  const sources = new ClaudeSourcePool();
  const tools = new ClaudeToolPool();
  const resources = new ClaudeResourcePool(context, profile);
  const reading = new Map((context.reading?.fragments ?? []).map(fragment => [fragment.messageId, fragment.html]));
  const ordered = orderedMessages(context.payload, profile);
  const cowork = object(context.payload["conversation"])?.["entry_surface"] === "cowork";
  const mounted = cowork ? values(context.payload["mounted_dom_articles"]).flatMap(value => object(value) ? [object(value)!] : []) : [];
  const local = new Map<string, string>();
  for (const [index, message] of ordered.entries()) local.set(text(message["id"])!, `m${index + 1}`);
  const allArtifacts = values(context.payload["artifacts"]).flatMap((raw) => {
    const artifact = object(raw);
    return artifact ? [artifact] : [];
  });
  const artifactsByMessage = new Map<string, JsonObject[]>();
  for (const artifact of allArtifacts) {
    const owner = text(artifact["message_id"]);
    if (owner) artifactsByMessage.set(owner, [...(artifactsByMessage.get(owner) ?? []), artifact]);
  }

  const messages: JsonObject[] = [];
  const modelValues: string[] = [];
  let missingParents = 0;
  for (const [index, source] of ordered.entries()) {
    const sourceId = text(source["id"])!;
    const parentId = text(source["parent_id"]);
    const parent = profile === "tree" && parentId && parentId !== NIL_PARENT ? local.get(parentId) : undefined;
    if (profile === "tree" && parentId && parentId !== NIL_PARENT && !parent) missingParents += 1;
    const roleValue = text(source["role"]);
    const role = roleValue === "user" || roleValue === "assistant" || roleValue === "system" || roleValue === "tool"
      ? roleValue
      : "other";
    const messageModel = sourceMessageModel(source);
    const recordParent = profile === "tree" ? parentId && parentId !== NIL_PARENT ? parentId : undefined : index > 0 ? text(ordered[index - 1]!["id"]) : undefined;
    context.record?.message(index, { id: sourceId, ...(recordParent ? { parent: recordParent } : {}), role,
      ...(messageModel ? { model: messageModel } : {}) });
    // This is only a language witness, never a replacement body. Require the
    // source-declared Cowork ordinal, role and timestamp, then exact code text.
    const witness = mounted.filter(article => article["aria_posinset"] === Number(source["index"]) + 1
      && article["role"] === source["role"] && article["created_at"] === source["created_at"]);
    if (messageModel) modelValues.push(messageModel);
    messages.push({
      ...(profile === "tree" ? { id: local.get(sourceId)!, ...(parent ? { parent } : {}) } : {}),
      role,
      ...(role === "other" ? { name: roleValue ?? "Claude" } : {}),
      ...(messageModel ? { model: messageModel } : {}),
      ...(timestamp(source["created_at"]) ? { timestamp: timestamp(source["created_at"])! } : {}),
      content: projectMessageContent({
        message: source,
        messageIndex: index,
        cowork,
        resources,
        sources,
        tools,
        artifacts: artifactsByMessage.get(sourceId) ?? [],
        limitations,
        ...(context.record ? { onSystemContent: (block: JsonObject) => context.record!.block(block, { role: "system", name: "Claude platform context" }) } : {}),
        ...(witness.length === 1 && text(witness[0]!["outer_html"]) ? { mountedHtml: text(witness[0]!["outer_html"])! } : {}),
        ...(reading.has(sourceId) ? { readingHtml: reading.get(sourceId)! } : {})
      })
    });
    await context.onProgress?.(index + 1, ordered.length);
  }
  if (missingParents > 0) limitations.push({
    code: "claude-source-parent-omitted",
    detail: `${missingParents} Claude parent references are absent; their children remain branch roots`
  });

  const conversation = object(context.payload["conversation"]);
  const manifestSource = object(context.manifest["source"]);
  const exporter = object(context.manifest["exporter"]);
  const capturedAt = timestamp(context.manifest["exported_at"] ?? context.payload["exported_at"])
    ?? context.source.fileSystemCapturedAt;
  const messageTimes = messages.flatMap((message) => text(message["timestamp"]) ? [text(message["timestamp"])!] : []);
  const orderedMessageTimes = deduplicate(messageTimes).sort();
  const firstMessageAt = messageTimes[0];
  const currentSourceId = text(context.payload["current_leaf_message_id"]);
  const current = currentSourceId ? local.get(currentSourceId) : undefined;
  // The current selection remains in the source HTML. Do not promote it to
  // models/Front or the generic whole-conversation model fallback.
  if (currentSourceId && local.has(currentSourceId)) context.record?.current(currentSourceId);
  const models = deduplicate(modelValues);
  const sourceUrl = httpUrl(manifestSource?.["url"] ?? context.payload["source_url"]);
  const title = text(conversation?.["title"] ?? manifestSource?.["title"]);
  const locator = text(manifestSource?.["conversation_id"] ?? conversation?.["id"]);
  const exporterVersion = text(exporter?.["version"] ?? context.manifest["exporter_version"]);
  const conversationCreatedAt = timestamp(conversation?.["created_at"]);
  const conversationUpdatedAt = timestamp(conversation?.["updated_at"]);
  const uniqueLimitations = [...new Set(limitations.map((entry) => canonicalizeJcs(entry)))].map((entry) => JSON.parse(entry) as JsonObject);
  resources.attachDiagramThemes(messages);
  return {
    source: {
      file: context.source.file,
      sha256: context.source.sha256,
      bytes: context.source.bytes,
      format: "exporter-html",
      payload: payloadName.replaceAll("/", "."),
      profile,
      ...(exporterVersion ? { exporter: { id: "claude-bookmarklet", version: exporterVersion } } : {}),
      ...(sourceUrl ? { url: sourceUrl } : {}),
      ...(locator ? { locator: { kind: "exporter_conversation_key", value: locator } } : {}),
      ...(capturedAt ? { captured_at: { value: capturedAt, basis: context.source.fileSystemCapturedAt === capturedAt ? "file_system_earliest" : "manifest" } } : {}),
      ...(conversationCreatedAt ? { conversation_created_at: conversationCreatedAt } : {}),
      ...(conversationUpdatedAt ? { conversation_updated_at: conversationUpdatedAt } : {})
    },
    content_time: { basis: "unavailable" },
    provider: "anthropic",
    platform: "claude",
    ...(title ? { title } : {}),
    ...(models.length > 0 ? { models } : {}),
    ...(orderedMessageTimes.length > 0 ? {
      message_time: {
        start: orderedMessageTimes[0]!,
        ...(orderedMessageTimes.length > 1 ? { end: orderedMessageTimes.at(-1)! } : {})
      }
    } : {}),
    ...(profile === "tree" && current ? { current_message: current } : {}),
    messages,
    ...(resources.values.length > 0 ? { resources: resources.values } : {}),
    ...(sources.values.length > 0 ? { sources: sources.values } : {}),
    ...(uniqueLimitations.length > 0 ? { limitations: uniqueLimitations } : {})
  };
}

export const CLAUDE_LIGHT_MANIFEST: AdapterManifest = {
  id: "claude-light-dom-v1",
  version: "3.0.21",
  family: "claude",
  routes: [{ format: "exporter-html", platform: "claude", payload: "osis.claude.chat-export/light-dom-v1", profile: "light" }],
  target: "cloudig/conversation/1.0.3",
  update_from: ["2.0.0", "2.0.1", "2.0.2", "2.0.3", "2.0.4", "2.0.5", "3.0.0", "3.0.1", "3.0.2", "3.0.3", "3.0.4", "3.0.5", "3.0.6", "3.0.7", "3.0.8", "3.0.9", "3.0.10", "3.0.11", "3.0.12", "3.0.13", "3.0.14", "3.0.15", "3.0.16", "3.0.17", "3.0.18", "3.0.19", "3.0.20"].map(version => ({ adapter: "claude-light-dom-v1", version, action: "reparse_source" as const }))
};

export const CLAUDE_FULL_MANIFEST: AdapterManifest = {
  id: "claude-full-capture-v1",
  version: "3.0.21",
  family: "claude",
  routes: [{ format: "exporter-html", platform: "claude", payload: "osis.claude.chat-export/full-capture-v1", profile: "full" }],
  target: "cloudig/conversation/1.0.3",
  update_from: ["2.0.0", "2.0.1", "2.0.2", "2.0.3", "2.0.4", "2.0.5", "2.0.6", "3.0.0", "3.0.1", "3.0.2", "3.0.3", "3.0.4", "3.0.5", "3.0.6", "3.0.7", "3.0.8", "3.0.9", "3.0.10", "3.0.11", "3.0.12", "3.0.13", "3.0.14", "3.0.15", "3.0.16", "3.0.17", "3.0.18", "3.0.19", "3.0.20"].map(version => ({ adapter: "claude-full-capture-v1", version, action: "reparse_source" as const }))
};

export const CLAUDE_TREE_MANIFEST: AdapterManifest = {
  id: "claude-all-branches-v1",
  version: "3.0.21",
  family: "claude",
  routes: [{ format: "exporter-html", platform: "claude", payload: "osis.claude.chat-export/all-branches-v1", profile: "tree" }],
  target: "cloudig/conversation/1.0.3",
  update_from: ["2.0.0", "2.0.1", "2.0.2", "2.0.3", "2.0.4", "2.0.5", "2.0.6", "3.0.0", "3.0.1", "3.0.2", "3.0.3", "3.0.4", "3.0.5", "3.0.6", "3.0.7", "3.0.8", "3.0.9", "3.0.10", "3.0.11", "3.0.12", "3.0.13", "3.0.14", "3.0.15", "3.0.16", "3.0.17", "3.0.18", "3.0.19", "3.0.20"].map(version => ({ adapter: "claude-all-branches-v1", version, action: "reparse_source" as const }))
};

export const claudeLightAdapter: SourceAdapter = Object.freeze({
  manifest: CLAUDE_LIGHT_MANIFEST,
  parse: (context) => parseClaudeWeb(context, "light", "osis.claude.chat-export/light-dom-v1")
});

export const claudeFullAdapter: SourceAdapter = Object.freeze({
  manifest: CLAUDE_FULL_MANIFEST,
  readingEvidence: claudeNeedsDeliveryEvidence,
  parse: (context) => parseClaudeWeb(context, "full", "osis.claude.chat-export/full-capture-v1")
});

export const claudeTreeAdapter: SourceAdapter = Object.freeze({
  manifest: CLAUDE_TREE_MANIFEST,
  readingEvidence: claudeNeedsDeliveryEvidence,
  parse: (context) => parseClaudeWeb(context, "tree", "osis.claude.chat-export/all-branches-v1")
});

// Old Full/Tree captures remain payload-only. New DOM delivery summaries omit
// files, so those inputs additionally need their exact saved reading surface.
function claudeNeedsDeliveryEvidence(payload: JsonObject): boolean {
  if (values(payload["messages"]).some(raw => values(object(raw)?.["blocks"]).some(value => isScheduleCall(object(value))))) return true;
  if (object(payload["conversation"])?.["entry_surface"] === "cowork" && values(payload["messages"]).some(raw => {
    const message = object(raw);
    return values(message?.["cowork_page_tools"]).length > 0 || values(message?.["blocks"]).some(raw => {
      const block = object(raw); return typeof block?.["rich_html"] === "string" && /data-osis-cowork-(?:activity|order)/u.test(block["rich_html"]);
    });
  })) return true;
  return values(payload["messages"]).some(raw => {
    const message = object(raw);
    return values(message?.["dom_native_cards"]).length > 0 || values(message?.["blocks"]).some(raw => {
      const block = object(raw); return typeof block?.["rich_html"] === "string" && block["rich_html"].includes("data-osis-native-card-id");
    });
  });
}
