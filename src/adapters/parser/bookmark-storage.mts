import type { FileHandle } from "node:fs/promises";
import type { ArchiveRanges } from "./archive-refs.mts";
import { isJsonObject, type JsonObject, type JsonValue } from "../../core/contracts/types.mts";
import { parseAttributes } from "./reading-evidence.mts";
import type { BookmarkStyles } from "./bookmark-styles.mts";

export const BYTE_SECTION_TYPE = "application/vnd.cloudig.bytes-v1+json";
export type ScriptLocation = { start: number; end: number; packed: boolean; claudePacked?: boolean };
type Owner = Record<string, string>;
type Fragment = { html: string; article?: Owner; canvas?: Owner };
const modes = new Map([
  ["chatgpt-export-data", "html"],
  ["mistral-work-data", "preview_html"],
  ["yuanbao-export-data", "public_reasoning_html"],
]);

// Skip quoted attribute values in a single step, including multi-megabyte data URLs.
function tagEnd(s: string, i: number): number {
  for (; i < s.length; i++) {
    if (s[i] === ">") return i + 1;
    if (s[i] === '"' || s[i] === "'") {
      i = s.indexOf(s[i]!, i + 1);
      if (i < 0) break;
    }
  }
  throw new TypeError("Unclosed archive markup tag");
}

function indexMarkup(source: string) {
  const pool = new Map<string, string>(),
    fragments = new Map<number, Fragment>();
  const articles: Owner[] = [],
    sections: (Owner | undefined)[] = [];
  const comments: { id: number; start: number; end: number }[] = [];
  let opened: { id: number; article?: Owner; canvas?: Owner } | undefined;
  let pieces: string[] = [],
    pieceStart = 0;
  const tag = /<(\/?)([a-z][a-z0-9:-]*)\b/iy;
  for (let at = 0; (at = source.indexOf("<", at)) >= 0; ) {
    if (source.startsWith("<!--", at)) {
      const end = source.indexOf("-->", at + 4);
      if (end < 0) throw new TypeError("Unclosed archive comment");
      const marker = /^(\/?)cloudig-ui-v1:([1-9]\d*)$/.exec(source.slice(at + 4, end));
      if (marker) {
        const id = Number(marker[2]);
        comments.push({ id, start: at, end: end + 3 });
        if (!marker[1]) {
          if (opened || fragments.has(id) || !Number.isSafeInteger(id))
            throw new TypeError("Ambiguous UI reference");
          const article = articles.at(-1),
            canvas = sections.findLast((s) => s !== undefined);
          opened = { id, ...(article && { article }), ...(canvas && { canvas }) };
          pieces = [];
          pieceStart = end + 3;
        } else {
          if (
            opened?.id !== id ||
            opened.article !== articles.at(-1) ||
            opened.canvas !== sections.findLast((s) => s !== undefined)
          )
            throw new TypeError("Broken UI reference boundary");
          pieces.push(source.slice(pieceStart, at));
          fragments.set(id, { ...opened, html: pieces.join("") });
          opened = undefined;
          pieces = [];
        }
      }
      at = end + 3;
      continue;
    }
    tag.lastIndex = at;
    const match = tag.exec(source);
    if (!match) {
      at++;
      continue;
    }
    const name = match[2]!.toLowerCase(),
      end = tagEnd(source, tag.lastIndex);
    if (match[1]) {
      if (name === "article") articles.pop();
      if (name === "section") sections.pop();
    } else {
      const raw = source.slice(at, end);
      if (name === "article" || name === "section" || raw.includes("data-cloudig-b")) {
        const attrs = parseAttributes(raw);
        if (name === "article") articles.push(attrs);
        if (name === "section") sections.push(attrs["data-osis-canvas-id"] ? attrs : undefined);
        for (const [key, field] of Object.entries(attrs)) {
          const identity = /^data-cloudig-b(\d+)$/.exec(key);
          if (!identity) continue;
          const id = identity[1]!,
            value = attrs[field] ?? "",
            comma = value.indexOf(",");
          if (
            !["src", "href"].includes(field) ||
            !value.startsWith("data:") ||
            comma < 0 ||
            !value.slice(0, comma).endsWith(";base64") ||
            pool.has(id)
          )
            throw new TypeError("Invalid archive byte source " + id);
          pool.set(id, value.slice(comma + 1));
          if (opened) {
            const literal = " " + key + '="' + field + '"',
              offset = raw.indexOf(literal);
            if (offset < 0) throw new TypeError("Malformed archive byte attribute");
            pieces.push(source.slice(pieceStart, at + offset));
            pieceStart = at + offset + literal.length;
          }
        }
      }
      if (["script", "style", "textarea", "title"].includes(name)) {
        const close = source.indexOf("</" + name + ">", end);
        if (close < 0) throw new TypeError("Unclosed archive " + name);
        at = close + name.length + 3;
        continue;
      }
    }
    at = end;
  }
  if (opened) throw new TypeError("Unclosed UI fragment");
  return { pool, fragments, comments };
}

function expandBytes(root: JsonObject, external: Map<string, string>): void {
  const declarations = new Map<string, string>();
  // Read definitions throughout this one JSON section before resolving aliases.
  // Outside it only preceding HTML byte sources are visible.
  function visit(node: JsonValue, expand: boolean): void {
    if (node === null || typeof node !== "object") return;
    const replace = (s: string): string => {
      if (!s.includes("~cgB")) return s;
      if (!expand) {
        for (const m of s.matchAll(/~cgB(\d+)=~([A-Za-z0-9+/]+={0,2})/g)) {
          if (declarations.has(m[1]!) || external.has(m[1]!))
            throw new TypeError("Duplicate archive byte source " + m[1]);
          declarations.set(m[1]!, m[2]!);
        }
        return s;
      }
      return s.replace(/~cgB(\d+)(=?)~/g, (_all, id: string, defined: string) => {
        const bytes = declarations.get(id) ?? external.get(id);
        if (bytes === undefined) throw new TypeError("Unresolved archive byte reference " + id);
        return defined ? "" : bytes;
      });
    };
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const v = node[i]!;
        if (typeof v === "string") node[i] = replace(v);
        else visit(v, expand);
      }
    } else {
      for (const k of Object.keys(node)) {
        const v = node[k]!,
          name = replace(k),
          value = typeof v === "string" ? replace(v) : v;
        if (typeof v !== "string") visit(v, expand);
        if (name !== k) {
          if (Object.hasOwn(node, name)) throw new TypeError("Duplicate restored JSON property");
          delete node[k];
          Object.defineProperty(node, name, { value, enumerable: true, writable: true, configurable: true });
        } else if (value !== v) node[k] = value;
      }
    }
  }
  visit(root, false);
  visit(root, true);
}

function project(data: JsonObject, field: string, main: ReturnType<typeof indexMarkup>): void {
  if (data["cloudig_ui_storage"] !== 1) throw new TypeError("Unsupported archive projection version");
  const seen = new Set<number>();
  function apply(items: JsonValue | undefined, markup: ReturnType<typeof indexMarkup>): void {
    if (!Array.isArray(items)) return;
    for (const item of items.filter(isJsonObject)) {
      const parts = field === "html" ? item["parts"] : [item];
      if (!Array.isArray(parts)) continue;
      for (const part of parts.filter(isJsonObject)) {
        const key = field + "_ref";
        if (!Object.hasOwn(part, key)) continue;
        const id = part[key],
          f = typeof id === "number" ? markup.fragments.get(id) : undefined;
        const owner = field === "public_reasoning_html" ? item["id"] : item["message_id"];
        if (
          typeof id !== "number" ||
          seen.has(id) ||
          Object.hasOwn(part, field) ||
          !f?.html ||
          !f.article ||
          typeof owner !== "string" ||
          f.article["data-message-id"] !== owner
        )
          throw new TypeError("Missing or foreign " + field + " reference");
        if (
          field === "html" &&
          (!isJsonObject(part["intelligent_ui"]) ||
            part["intelligent_ui"]["record_id"] !== owner ||
            !f.html.startsWith('<section class="osis-intelligent-ui" data-osis-ui-owner="' + owner + '">'))
        )
          throw new TypeError("Foreign GPT UI");
        if (field === "public_reasoning_html" && f.article["data-message-index"] !== String(item["index"]))
          throw new TypeError("Foreign public reasoning");
        if (
          field === "preview_html" &&
          (f.article["data-message-version"] !== String(item["message_version"]) ||
            !f.canvas ||
            !isJsonObject(item["native"]) ||
            f.canvas["data-osis-canvas-id"] !== item["native"]["id"] ||
            f.canvas["data-osis-canvas-version"] !== String(item["version"]))
        )
          throw new TypeError("Foreign canvas preview");
        seen.add(id);
        part[field] = f.html;
        delete part[key];
      }
    }
  }
  apply(data[field === "html" ? "items" : field === "preview_html" ? "canvases" : "messages"], main);
  const branches = data["items_by_node"],
    rendered = data["rendered_nodes"];
  if (isJsonObject(branches))
    for (const [node, items] of Object.entries(branches)) {
      const html = isJsonObject(rendered) ? rendered[node] : undefined;
      const markup = indexMarkup(typeof html === "string" ? html : "");
      apply(items, markup);
      if (typeof html === "string" && isJsonObject(rendered) && markup.comments.length) {
        const pieces: string[] = [];
        let last = 0;
        for (const c of markup.comments)
          if (seen.has(c.id)) {
            pieces.push(html.slice(last, c.start));
            last = c.end;
          }
        rendered[node] = pieces.join("") + html.slice(last);
      }
    }
  delete data["cloudig_ui_storage"];
}

export async function restoreBookmarkSection(
  handle: FileHandle | ArchiveRanges,
  locations: ReadonlyMap<string, ScriptLocation>,
  id: string,
  data: JsonObject,
  signal?: AbortSignal,
  styles?: BookmarkStyles,
): Promise<void> {
  const location = locations.get(id);
  const projected = Object.hasOwn(data, "cloudig_ui_storage");
  const css = Object.hasOwn(data, "cloudig_css_storage");
  if (css && (id !== "chatgpt-export-data" || !projected || data["cloudig_css_storage"] !== 1 || styles?.attribute !== "data-cg-s"))
    throw new TypeError("Missing or unsupported GPT style dictionary");
  if (!css && id === "chatgpt-export-data" && styles?.attribute === "data-cg-s")
    throw new TypeError("Missing GPT style storage declaration");
  if (!location || (!location.packed && !projected)) return;
  // Read the visible source between machine sections. In particular, never expand
  // the whole 193 MiB tree to a second HTML string just to recover one fragment.
  const parts: string[] = [];
  async function read(start: number, end: number): Promise<void> {
    if (end <= start) return;
    let text = "";
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for await (const b of handle.createReadStream({ start, end: end - 1, autoClose: false })) {
      signal?.throwIfAborted();
      text += decoder.decode(b, { stream: true });
    }
    parts.push(text + decoder.decode());
  }
  let start = 0;
  for (const previous of locations.values()) {
    if (previous.start >= location.start) break;
    await read(start, previous.start);
    start = previous.end;
  }
  await read(start, location.start);
  const markup = indexMarkup(parts.join(""));
  if (location.packed) {
    const tail = Buffer.alloc(256),
      { bytesRead } = await handle.read(tail, 0, tail.length, location.end);
    if (
      !/^<\/script>\s*<script\s+data-cloudig-bytes-reader(?:[=\s>])/.test(
        tail.toString("ascii", 0, bytesRead),
      )
    )
      throw new TypeError("Missing archive byte bootstrap");
    expandBytes(data, markup.pool);
  }
  if (projected) {
    const field = modes.get(id);
    if (!field) throw new TypeError("Unknown archive projection section " + id);
    if (styles && (css || styles.attribute === "data-cg-p")) {
      for (const fragment of markup.fragments.values()) fragment.html = styles.expand(fragment.html);
      if (css) {
        styles.expandTree(data);
        delete data["cloudig_css_storage"];
      }
    }
    project(data, field, markup);
  }
}
