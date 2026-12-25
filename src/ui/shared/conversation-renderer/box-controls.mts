import type { JsonObject, JsonValue } from "../../../core/contracts/types.mts";
import { isJsonObject } from "../../../core/contracts/types.mts";

export const boxText = (value: JsonValue | undefined): string => typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
export const boxObject = (value: JsonValue | undefined): JsonObject => isJsonObject(value) ? value : {};
export const boxList = (value: JsonValue | undefined): JsonObject[] => Array.isArray(value) ? value.filter(isJsonObject) : [];
export const boxStrings = (value: JsonValue | undefined): string[] => Array.isArray(value) ? value.flatMap(v => typeof v === "string" ? [v] : []) : [];
export type BoxContext = Readonly<{
  workTrust?:import("./interactive-window.mts").WorkTrust | undefined;
  document: Document;
  language: "zh" | "en";
  signal: AbortSignal;
  image: (path: string, alt: string, tone?: "current" | "drawing" | "site-icon") => HTMLElement;
  file?: (resource: string, name: string) => HTMLElement;
  idleVideo?: (resource: string, name: string) => HTMLElement;
  /** Shared safe Markdown/math renderer; never raw HTML from a card. */
  richText?: (source: string) => HTMLElement;
  /** Optional dedicated-origin harness URL; never read from saved card data. */
  mapFrameUrl?: string;
  /** Only the public site's built-in map UI, never an authored work. */
  mapSameOrigin?: boolean;
  onOpenExternal?: (url: string) => void;
}>;
export const boxLabel = (ctx: BoxContext, zh: string, en: string): string => ctx.language === "en" ? en : zh;

export function boxElement<K extends keyof HTMLElementTagNameMap>(ctx: BoxContext, tag: K, className = "", text?: string): HTMLElementTagNameMap[K] {
  const node = ctx.document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
export function boxButton(ctx: BoxContext, label: string, action: () => void, className = "cloudig-box-button"): HTMLButtonElement {
  const button = boxElement(ctx, "button", className, label); button.type = "button";
  // A removed/replaced reader cannot run old actions or start a new timer.
  button.addEventListener("click", () => { if (!ctx.signal.aborted) action(); });
  return button;
}
export function boxParagraph(ctx: BoxContext, text: string, muted = false): HTMLElement {
  return boxElement(ctx, "p", muted ? "cloudig-box-muted" : "cloudig-box-text", text);
}
export function boxHeading(ctx: BoxContext, title: string): HTMLElement { return boxElement(ctx, "h3", "cloudig-box-heading", title); }
export function boxTabs(ctx: BoxContext, labels: readonly string[], current: number, select: (index: number) => void): HTMLElement {
  const tabs = boxElement(ctx, "div", "cloudig-box-tabs"); tabs.setAttribute("role", "group");
  for (const [index, label] of labels.entries()) {
    const tab = boxButton(ctx, label, () => select(index)); tab.setAttribute("aria-pressed", String(index === current)); tabs.append(tab);
  }
  return tabs;
}
export function boxPager(ctx: BoxContext, length: number, current: number, change: (index: number) => void, nextEnabled = true): HTMLElement {
  const footer = boxElement(ctx, "div", "cloudig-box-pager");
  const previous = boxButton(ctx, boxLabel(ctx, "上一项", "Previous"), () => change(current - 1)); previous.disabled = current === 0;
  const next = boxButton(ctx, boxLabel(ctx, "下一项", "Next"), () => change(current + 1)); next.disabled = current >= length - 1 || !nextEnabled;
  const count = boxElement(ctx, "span", "cloudig-box-muted", `${current + 1} / ${length}`); count.setAttribute("aria-live", "polite");
  footer.append(previous, count, next); return footer;
}
export function boxNumberPager(ctx: BoxContext, length: number, current: number, change: (index: number) => void, nextEnabled = true): HTMLElement {
  const footer = boxElement(ctx, "div", "cloudig-box-pager"), numbers = boxElement(ctx, "div", "cloudig-box-page-numbers");
  for (let n = 0; n < length; n++) {
    const page = boxButton(ctx, String(n + 1), () => change(n), "cloudig-box-page-number");
    page.setAttribute("aria-label", `${boxLabel(ctx, "第", "Page ")}${n + 1}${boxLabel(ctx, "项", "")}`);
    page.setAttribute("aria-current", n === current ? "step" : "false"); numbers.append(page);
  }
  const next = boxButton(ctx, boxLabel(ctx, "下一项", "Next"), () => change(current + 1), "cloudig-box-button cloudig-box-primary"); next.disabled = current >= length - 1 || !nextEnabled;
  footer.append(numbers, next); return footer;
}
export function boxLink(ctx: BoxContext, title: string, url: string): HTMLElement {
  if (!/^https?:\/\//iu.test(url)) return boxElement(ctx, "span", "", title);
  const a = boxElement(ctx, "a", "cloudig-source-link", title); a.href = url; a.rel = "noopener noreferrer"; a.dataset["cloudigExternal"] = "true"; return a;
}
export function boxCopy(ctx: BoxContext, value: () => string): HTMLButtonElement {
  const button = boxButton(ctx, boxLabel(ctx, "复制", "Copy"), () => {
    const clipboard = ctx.document.defaultView?.navigator.clipboard;
    if (!clipboard?.writeText) { button.textContent = boxLabel(ctx, "请选中文字复制", "Select text to copy"); return; }
    void clipboard.writeText(value()).then(() => {
      if (!ctx.signal.aborted) button.textContent = boxLabel(ctx, "已复制", "Copied");
    }).catch(() => { if (!ctx.signal.aborted) button.textContent = boxLabel(ctx, "请选中文字复制", "Select text to copy"); });
  });
  return button;
}
export type GalleryImage = {path: string; title: string; url: string; focus?: {x:number;y:number}};

// A saved centre describes a point in the photo. CSS percentages describe
// the excess image outside the crop. The full-size viewer never crops.
function focusPreview(ctx:BoxContext, tile:HTMLElement, focus:NonNullable<GalleryImage["focus"]>) {
  const position=(centre:number,visible:number)=>visible>=1 ? 50
    : Math.max(0,Math.min(100,100*(centre-visible/2)/(1-visible)));
  const update=()=>{
    const img=tile.querySelector("img");
    if(!img?.naturalWidth || !img.naturalHeight)return;
    const {width,height}=tile.getBoundingClientRect();
    if(!width||!height)return;
    const ratio=(width/height)/(img.naturalWidth/img.naturalHeight);
    img.style.objectPosition=position(focus.x,ratio).toFixed(1)+"% "+position(focus.y,1/ratio).toFixed(1)+"%";
  };
  // The host can replace a loading placeholder with an image asynchronously.
  tile.addEventListener("load",update,true);
  const Observer=ctx.document.defaultView?.ResizeObserver;
  if(Observer){
    const observer=new Observer(update);
    observer.observe(tile);
    ctx.signal.addEventListener("abort",()=>observer.disconnect(),{once:true});
  }
}
export function galleryItems(images: readonly JsonObject[]): GalleryImage[] {
  return images.map(i=>({path:boxText(i["path"]), title:boxText(i["title"]), url:boxText(i["page_url"])})).filter(i=>i.path);
}

function galleryBrowser(ctx: BoxContext, gallery: HTMLElement, items: GalleryImage[], title: string) {
  const dialog = boxElement(ctx, "dialog", "cloudig-gallery-browser");
  dialog.setAttribute("aria-label", title || boxLabel(ctx,"浏览图片","Image gallery"));
  const frame = boxElement(ctx,"div","cloudig-gallery-frame");
  const count = boxElement(ctx,"span","cloudig-gallery-count");
  count.setAttribute("aria-live","polite");
  const close = boxButton(ctx,boxLabel(ctx,"关闭","Close"),()=>dialog.close());
  const zoom=boxButton(ctx,"",()=>magnify(!frame.hasAttribute("data-zoom")),"cloudig-gallery-zoom");
  function magnify(on:boolean){
    frame.toggleAttribute("data-zoom",on);
    zoom.textContent=on?boxLabel(ctx,"适应窗口","Fit to window"):boxLabel(ctx,"放大","Zoom in");
    zoom.setAttribute("aria-pressed",String(on));
    frame.scrollTop=frame.scrollLeft=0;
  }
  frame.addEventListener("click",event=>{
    if((event.target as Element).closest("img"))magnify(!frame.hasAttribute("data-zoom"));
  });
  const previous = boxButton(ctx,"‹",()=>move(-1),"cloudig-gallery-arrow");
  const next = boxButton(ctx,"›",()=>move(1),"cloudig-gallery-arrow");
  previous.setAttribute("aria-label",boxLabel(ctx,"上一张","Previous image"));
  next.setAttribute("aria-label",boxLabel(ctx,"下一张","Next image"));
  const caption = boxElement(ctx,"div","cloudig-gallery-caption");
  const header = boxElement(ctx,"div","cloudig-gallery-header");
  const body = boxElement(ctx,"div","cloudig-gallery-body");
  frame.dataset["scrollRegion"] = caption.dataset["scrollRegion"] = "";
  header.append(count,close,zoom); body.append(previous,frame,next);
  dialog.append(header,body,caption);
  const full = new Map<number,HTMLElement>();
  let current = 0;
  function move(delta: number) {
    current = (current+delta+items.length)%items.length;
    const item = items[current]!;
    const label = item.title || title || boxLabel(ctx,"图片","Image");
    let view = full.get(current);
    if (!view) {
      view = item.path ? ctx.image(item.path,label) : boxParagraph(ctx,boxLabel(ctx,"未收录原图","Image not saved"),true);
      full.set(current,view);
    }
    magnify(false); zoom.hidden=!item.path;
    frame.replaceChildren(view);
    count.textContent = `${current+1} / ${items.length}`;
    const link = boxLink(ctx,label,item.url);
    if (link.tagName === "A" && ctx.onOpenExternal) link.addEventListener("click",e=>{
      e.preventDefault(); e.stopPropagation(); ctx.onOpenExternal?.(item.url);
    });
    caption.replaceChildren(link);
  }
  dialog.addEventListener("keydown",event=>{
    event.stopPropagation();
    if (!frame.hasAttribute("data-zoom") && (event.key==="ArrowLeft" || event.key==="ArrowRight")) {
      event.preventDefault(); move(event.key==="ArrowLeft"?-1:1);
    }
  });
  let start: number | undefined;
  frame.addEventListener("touchstart",e=>{ start=e.touches.length===1?e.touches[0]!.clientX:undefined; },{passive:true});
  frame.addEventListener("touchend",e=>{
    const dx = (e.changedTouches[0]?.clientX??0)-(start??0);
    if (!frame.hasAttribute("data-zoom") && start!==undefined && Math.abs(dx)>48) move(dx<0?1:-1);
    start=undefined;
  });
  dialog.addEventListener("click",e=>{ e.stopPropagation(); if (e.target===dialog) dialog.close(); });
  dialog.addEventListener("close",()=>{ dialog.remove(); });
  const dismiss = () => { if (dialog.open) dialog.close(); };
  dialog.addEventListener("close",()=>ctx.signal.removeEventListener("abort",dismiss));
  return (index: number) => {
    if (ctx.signal.aborted || dialog.open) return;
    previous.hidden = next.hidden = items.length === 1;
    gallery.append(dialog);
    current=index; move(0);
    dialog.showModal();
    ctx.signal.addEventListener("abort",dismiss,{once:true});
  };
}

// A strip keeps peers equal. A product has a main photo and details.
// Sheets and sparse imagery must stay uncropped.
export function boxImages(ctx: BoxContext, paths: readonly (string|GalleryImage)[], title: string,
  layout:"strip"|"product"|"sheet"|"natural"|"bento"|"carousel"="natural"): HTMLElement | undefined {
  const entries = paths.filter(path => typeof path!=="string" || path.length > 0);
  const available = layout!=="natural" || entries.some(entry => typeof entry!=="string" && (entry.title || entry.url || !entry.path))
    ? entries.map(entry => typeof entry==="string" ? {path:entry,title,url:""} : entry)
    : entries.map(entry => typeof entry==="string" ? entry : entry.path);
  if (!available.length) return;
  const gallery = boxElement(ctx, "div", "cloudig-box-images"), stage = boxElement(ctx, "div", "cloudig-gallery-stage");
  if(layout!=="natural")gallery.dataset["layout"]=layout;
  gallery.dataset["imageCount"] = String(available.length); gallery.append(stage);
  const open = available.every((entry): entry is GalleryImage=>typeof entry!=="string")
    ? galleryBrowser(ctx,gallery,available,title) : undefined;
  // A native album has one cover. Opening any tile browses the entire
  // ordered collection, even when the same asset appears several times.
  const cover = layout==="bento" || layout==="carousel";
  const pageSize = 3, pages = cover ? 1 : Math.ceil(available.length / pageSize);
  const loaded = new Map<number, HTMLElement>(); let current = 0;
  const counter = boxElement(ctx, "span", "cloudig-gallery-count"); counter.setAttribute("aria-live", "polite");
  const previous = boxButton(ctx, "‹", () => show(current - 1), "cloudig-gallery-arrow"), next = boxButton(ctx, "›", () => show(current + 1), "cloudig-gallery-arrow");
  previous.setAttribute("aria-label", boxLabel(ctx, "上一页图片", "Previous images")); next.setAttribute("aria-label", boxLabel(ctx, "下一页图片", "Next images"));
  function show(page: number): void {
    if (ctx.signal.aborted || page < 0 || page >= pages) return;
    current = page;
    const first = page * pageSize, end = Math.min(first + pageSize, available.length), images: HTMLElement[] = [];
    for (let index = first; index < end; index++) {
      let image = loaded.get(index);
      if (!image) {
        const item = available[index]!;
        if (typeof item === "string") image = ctx.image(item,title);
        else {
          const label = item.title || title || boxLabel(ctx,"图片","Image");
          const tile = boxButton(ctx,"",()=>open?.(index),"cloudig-gallery-tile");
          tile.title = label;
          tile.setAttribute("aria-label",`${index+1} / ${available.length} · ${label}`);
          tile.append(item.path ? ctx.image(item.path,label) : boxParagraph(ctx,boxLabel(ctx,"未收录原图","Image not saved"),true));
          if(cover && item.path && item.focus)focusPreview(ctx,tile,item.focus);
          if(cover && index===pageSize-1 && available.length>pageSize){
            const badge=boxElement(ctx,"span","cloudig-gallery-total",String(available.length));
            badge.setAttribute("aria-hidden","true");
            tile.append(badge);
          }
          if(!cover && item.path && item.url && layout!=="natural"){
            try{
              const host=new URL(item.url);
              if(/^https?:$/u.test(host.protocol))tile.append(boxElement(ctx,"span","cloudig-photo-credit",host.hostname.replace(/^www\./iu,"")));
            }catch{ /* no displayable source domain */ }
          }
          image = tile;
        }
        loaded.set(index, image);
      }
      images.push(image);
    }
    stage.dataset["visibleCount"] = String(images.length);
    stage.replaceChildren(...images); counter.textContent = `${first + 1}${end > first + 1 ? `–${end}` : ""} / ${available.length}`;
    previous.disabled = page === 0; next.disabled = page === pages - 1;
  }
  if (pages > 1) {
    const controls = boxElement(ctx, "div", "cloudig-gallery-controls"); controls.append(previous, counter, next); gallery.append(controls);
    gallery.tabIndex = 0; gallery.setAttribute("aria-label", title || boxLabel(ctx,"图片","Images"));
    gallery.addEventListener("keydown", event => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); show(current + (event.key === "ArrowLeft" ? -1 : 1)); } });
  }
  show(0);
  return gallery;
}

// Accept an explicit collection of figures, never a run of prose images.
// A linked thumbnail keeps its destination (e.g. a video), while photos use
// the common gallery viewer. Existing sanitized captions remain in the DOM.
export function hydrateFigureGroups(root:HTMLElement, ctx:BoxContext, resourceAttribute:string):void {
  for(const group of root.querySelectorAll<HTMLElement>("section,div")){
    const figures=Array.from(group.children);
    if(figures.length<2 || !figures.every(f=>f.tagName==="FIGURE") ||
      Array.from(group.childNodes).some(n=>n.nodeType===3 && n.textContent?.trim()))continue;
    const entries=figures.map(f=>{
      const img=f.querySelector<HTMLImageElement>("img");
      const caption=f.querySelector("figcaption");
      const path=img?.getAttribute(resourceAttribute);
      if(!img || !path || f.querySelectorAll("img").length!==1 || !caption)return;
      const link=img.closest("a[href]");
      if(link && (!f.contains(link) || link.querySelector("button")))return;
      if(!link && (img.parentElement!==f || f.children.length!==2 ||
        Array.from(f.childNodes).some(n=>n.nodeType===3 && n.textContent?.trim()) ||
        caption.querySelectorAll("a").length>1 || caption.querySelector("button,details,code,math")))return;
      const title=caption.textContent?.trim() || img.alt;
      const url=caption.querySelector("a")?.getAttribute("href")??"";
      return {img,path,title,url,link};
    });
    const items=entries.filter((e):e is NonNullable<typeof e>=>!!e);
    if(items.length!==figures.length || items.some(e=>!!e.link!==!!items[0]!.link))continue;
    const video=!!items[0]!.link;
    const rail=boxElement(ctx,"div","cloudig-figure-rail");
    const track=boxElement(ctx,"div","cloudig-figure-track");
    rail.dataset["kind"]=video?"linked":"photos";
    const viewer=boxElement(ctx,"div","cloudig-figure-viewer cloudig-box");
    const open=video?undefined:galleryBrowser(ctx,viewer,items,"");
    items.forEach((item,i)=>{
      const f=figures[i]!;
      if(open){
        const button=boxButton(ctx,"",()=>open(i),"cloudig-figure-open");
        button.setAttribute("aria-label",item.title || boxLabel(ctx,"查看图片","View image"));
        button.title=item.title;
        item.img.replaceWith(button);
        button.append(item.img);
      }
      track.append(f);
    });
    const shift=(by:number)=>{
      const pad=track.getBoundingClientRect().left;
      const positions=figures.map(f=>f.getBoundingClientRect().left-pad);
      const offset=by>0?positions.find(x=>x>3):positions.reverse().find(x=>x< -3);
      track.scrollBy({left:offset??by*track.clientWidth,behavior:"instant"});
    };
    const back=boxButton(ctx,"‹",()=>shift(-1),"cloudig-rail-back");
    const next=boxButton(ctx,"›",()=>shift(1),"cloudig-rail-next");
    back.setAttribute("aria-label",boxLabel(ctx,"向前翻","Previous items"));
    next.setAttribute("aria-label",boxLabel(ctx,"向后翻","Next items"));
    const update=()=>{
      back.hidden=track.scrollLeft<2;
      next.hidden=track.scrollLeft+track.clientWidth>=track.scrollWidth-2;
      rail.toggleAttribute("data-back",!back.hidden);
      rail.toggleAttribute("data-next",!next.hidden);
    };
    const resize=ctx.document.defaultView?.ResizeObserver;
    if(resize){
      const observer=new resize(update);
      observer.observe(track);
      for(const f of figures)observer.observe(f);
      ctx.signal.addEventListener("abort",()=>observer.disconnect(),{once:true});
    }
    track.addEventListener("scroll",update,{passive:true});
    track.addEventListener("load",update,true);
    rail.append(track,back,next,viewer);
    group.append(rail);
    update();
  }
}
