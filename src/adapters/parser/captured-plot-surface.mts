import { parseFragment, serializeOuter, type DefaultTreeAdapterTypes as Tree } from "parse5";
import { inertStandaloneSvg } from "./inert-html.mts";

type Element = Tree.Element;
const attr = (node: Element, key: string) => node.attrs.find((a) => a.name === key)?.value;
const children = (node: Element) => node.childNodes.filter((n): n is Element => "tagName" in n);
const style = (node: Element) =>
  Object.fromEntries(
    (attr(node, "style") ?? "").split(";").flatMap((decl) => {
      const at = decl.indexOf(":");
      return at < 0 ? [] : [[decl.slice(0, at).trim().toLowerCase(), decl.slice(at + 1).trim()]];
    }),
  );
const parent = (node: Element) =>
  node.parentNode && "tagName" in node.parentNode ? node.parentNode : undefined;
const pixels = (s: string | undefined) => (s && /^\d+(?:\.\d+)?(?:px)?$/.test(s) ? Number.parseFloat(s) : 0);
const contains = (root: Element, node: Element) => {
  for (let p: Element | undefined = node; p; p = parent(p)) if (p === root) return true;
  return false;
};

function backdrop(surface: Element, slot: Element): string | undefined {
  // Native captures sometimes put the plot's paper on an absolutely positioned
  // sibling underneath it. Its colour belongs to the archived ink in either theme.
  const opaque = (node: Element) => {
    const c = style(node)["background-color"];
    return c && /^(?:rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)|#[a-f\d]{3}|#[a-f\d]{6}|white|black)$/i.test(c)
      ? c
      : undefined;
  };
  let below: Element | undefined;
  for (let p: Element | undefined = surface; p; below = p, p = parent(p)) {
    if (below) {
      const siblings = children(p),
        at = siblings.indexOf(below);
      for (const sibling of siblings.slice(0, at).reverse()) {
        const css = style(sibling);
        if (
          css["position"] === "absolute" &&
          ["top", "left", "right", "bottom"].every(
            (side) => /^-?\d+(?:\.\d+)?px$/.test(css[side] ?? "") && parseFloat(css[side]!) <= 0,
          ) &&
          opaque(sibling)
        )
          return opaque(sibling);
      }
    }
    const color = opaque(p);
    if (color || p === slot) return color;
  }
}

/** Keep the coordinate surface, its overlaid annotations and the captured paint order.
 * Stop before neighbouring legends, settings, a second plot, or another learning card. */
export function capturedPlotSurface(
  slot: Element,
  anchors: Element[],
  imageSource: (id: string) => string | undefined,
): string | undefined {
  const anchor = anchors[0];
  if (!anchor) return;
  let surface: Element | undefined;
  let width = 0,
    height = 0;
  for (let child = anchor, p = parent(child); p && contains(slot, p); child = p, p = parent(p)) {
    const layer = children(p),
      css = style(p);
    if (layer.length === 1) continue;
    const layers = layer.map(style);
    const positioned =
      ["relative", "absolute"].includes(css["position"] ?? "") &&
      layers.some((s) => s["position"] === "absolute") &&
      layers.filter((s) => s["position"] !== "absolute").length <= 1;
    const area = layers[0]?.["grid-area"];
    const stacked =
      ["grid", "inline-grid"].includes(css["display"] ?? "") &&
      !!area &&
      area !== "auto" &&
      !/^(?:auto\s*\/?\s*)+$/.test(area) &&
      layers.every((s) => s["grid-area"] === area);
    const w = pixels(css["width"]),
      h = pixels(css["height"]);
    if (!(positioned || stacked) || !w || !h || (surface && (w !== width || h !== height))) break;
    if (anchors.every((n) => contains(p, n))) {
      surface = p;
      width = w;
      height = h;
    }
  }
  if (!surface) return;
  const clone = parseFragment(serializeOuter(surface)).childNodes[0];
  if (!clone || !("tagName" in clone)) return;
  function embed(node: Element): boolean {
    if (
      node !== clone &&
      (attr(node, "data-osis-learning") !== undefined ||
        ["input", "button", "select", "textarea", "video", "iframe"].includes(node.tagName))
    )
      return false;
    if (node.tagName === "img" && attr(node, "data-osis-ui-resource")) {
      const uri = imageSource(attr(node, "data-osis-ui-resource")!);
      if (!uri?.startsWith("data:image/")) return false;
      node.attrs = node.attrs.filter((a) => a.name !== "src").concat({ name: "src", value: uri });
    }
    return children(node).every(embed);
  }
  if (!embed(clone)) return;
  const originalStyle = attr(clone, "style") ?? "";
  clone.attrs = clone.attrs
    .filter((a) => a.name !== "style")
    .concat({
      name: "style",
      value: originalStyle + ";position:relative;inset:auto;margin:0;box-sizing:border-box;",
    });
  const paper = backdrop(surface, slot);
  const view = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${paper ? `<rect width="100%" height="100%" fill="${paper}"/>` : ""}<foreignObject x="0" y="0" width="${width}" height="${height}">${serializeOuter(clone)}</foreignObject></svg>`;
  return inertStandaloneSvg(view);
}
