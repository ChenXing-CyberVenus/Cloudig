import { parseFragment, type DefaultTreeAdapterTypes as Tree } from "parse5";
import type { JsonObject } from "../../core/contracts/types.mts";
import { list, str, type SurfaceRecord } from "./surface-record.mts";

const attr = (node: Tree.Element, name: string) => node.attrs.find(a => a.name === name)?.value ?? "";
const has = (node: Tree.Element, name: string) => attr(node, "class").split(/\s+/u).includes(name);
const norm = (s: string) => s.replace(/\s+/gu," ").trim();

// Only consume the static card owned by this message. Never run captured markup
// or infer a plugin's metadata from the adjacent conversation or array order.
function elements(root: Tree.ParentNode) {
  const result: Tree.Element[] = [];
  const pending = [...root.childNodes];
  while (pending.length) {
    const node = pending.pop()!;
    if (!("tagName" in node) || node.tagName === "article" || attr(node,"data-message-id")) continue;
    result.push(node);
    pending.push(...node.childNodes);
  }
  return result;
}
function text(node: Tree.Element) {
  const values: string[] = [];
  const pending = [...node.childNodes].reverse();
  while (pending.length) {
    const child = pending.pop()!;
    if ("value" in child) values.push(child.value);
    else if ("tagName" in child && !["article","script","style"].includes(child.tagName) && !attr(child,"data-message-id"))
      pending.push(...[...child.childNodes].reverse());
  }
  return norm(values.join(" "));
}

export function pluginPresentation(html: string, body: JsonObject, vectors: readonly string[], out: SurfaceRecord,
    files: JsonObject[], images: JsonObject[]): JsonObject {
  const cards = elements(parseFragment(html)).filter(e => e.tagName === "section" && has(e,"duet-native"));
  if (cards.length !== 1) return {};
  const card = cards[0]!, nodes = elements(card);
  const plugins = list(body["plugins"]);
  const rows = nodes.filter(e => e.tagName === "li").map(row => elements(row));
  const name = (plugin: JsonObject) => norm(str(plugin["display_name"] || plugin["name"]));
  const extra: JsonObject[] = [];
  for (const plugin of plugins) {
    const title = name(plugin);
    if (!title || plugins.filter(p => name(p) === title).length !== 1) continue;
    const matches = rows.filter(row => row.some(n => n.childNodes.every(c => c.nodeName === "#text") && text(n) === title));
    if (matches.length !== 1) continue;
    const row = matches[0]!;
    const detail: JsonObject = { name:title };
    // The localized quantity is its own label alongside the description.
    // Numbers in prose are not a count.
    const description = norm(str(plugin["description"]));
    const labels = row.filter(n => n.tagName === "span" && n.childNodes.every(c => c.nodeName === "#text")
      && n.parentNode && "tagName" in n.parentNode && description && text(n.parentNode).endsWith(description))
      .map(text).filter(s => s && s !== title && s !== description && /\p{N}/u.test(s));
    if (labels.length === 1) detail["quantity_label"] = labels[0]!;
    const icons = row.filter(n => n.tagName === "img" && has(n,"duet-vector")).map(n => attr(n,"src"));
    // Require byte identity with an SVG saved in this message's machine record.
    if (icons.length === 1 && vectors.some(svg => /^<svg[\s>]/iu.test(svg) &&
        icons[0] === "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64"))) {
      const path = "media/" + images.length;
      files.push({path,resource:out.dataUri(icons[0]!, "image", "plugin.svg")});
      images.push({path,kind:"plugin_icon"});
      detail["icon_path"] = path;
    }
    if (Object.keys(detail).length > 1) extra.push(detail);
  }
  if (!extra.length) return {};
  const footer = nodes.filter(e=>e.tagName === "p" && e.parentNode && "tagName" in e.parentNode && has(e.parentNode,"duet-stack") && e.parentNode.parentNode && "tagName" in e.parentNode.parentNode && e.parentNode.parentNode.parentNode === card);
  return { plugins:extra, ...(footer.length === 1 && text(footer[0]!) ? {footer:text(footer[0]!)} : {}) };
}
