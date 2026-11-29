import createDOMPurify from "dompurify";

/** Paint the whole captured document as an image. Its controls and styles stay
 * inside the image. The separate Open action runs the original work. */
export function workSnapshot(document: Document, bytes: ArrayBuffer, title: string, height: unknown): HTMLImageElement {
  const view = document.defaultView!;
  const body = createDOMPurify(view).sanitize(new TextDecoder().decode(bytes), {
    RETURN_DOM_FRAGMENT: true, FORCE_BODY: true,
    FORBID_TAGS: ["script","iframe","frame","object","embed","base","meta","link","foreignObject","animate","set"],
    FORBID_ATTR: ["srcdoc","srcset","autofocus","action","formaction","target"]
  });
  const container = document.createElement("div");
  container.append(body);
  const markup = new view.XMLSerializer().serializeToString(container);
  const h = typeof height === "number" && Number.isFinite(height) && height > 0 ? Math.ceil(height) : 280;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="768" height="${h}" viewBox="0 0 768 ${h}"><foreignObject width="768" height="${h}"><div xmlns="http://www.w3.org/1999/xhtml" style="font:14px system-ui,sans-serif;color:#222;background:white;min-height:100%">${markup}</div></foreignObject></svg>`;
  const image = document.createElement("img");
  image.className = "cloudig-work-snapshot";
  image.alt = title;
  image.width = 768;
  image.height = h;
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  return image;
}
