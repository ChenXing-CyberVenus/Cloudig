import { museActivity, museReceipt, type MuseContext } from "./muse-activity.mts";
import { chatHeading, groupSpeech } from "./muse-chat.mts";
import { renderTaskList } from "./task-card.mts";
import { workSnapshot } from "./work-snapshot.mts";
import { hydrateDocumentCitations } from "./document-citations.mts";
import { bindCapturedDrawing, hydrateCapturedSvg, updateCapturedSvgTheme } from "./captured-svg.mts";
import { containerDisplay, inlineWork } from "../../../core/records/content-container.mts";
import type { JsonObject, JsonValue } from "../../../core/contracts/types.mts";
import { isJsonObject } from "../../../core/contracts/types.mts";
import { inertHtmlFragment } from "../../../adapters/parser/inert-html.mts";
import { HTML_IMAGE_RESOURCE } from "../../../core/records/html-resources.mts";
import { hydrateFigureGroups } from "./box-controls.mts";
import { downloadInventory, sandboxCell } from "../../../core/records/delivery-order.mts";
import { submittedTurns } from "./vibe-box.mts";
import { renderStructuredBox } from "./structured-box.mts";
import { renderSavedDil } from "./chatgpt-dil.mts";
import { isDilView, renderDilView, type DilContexts } from "./dil-view.mts";
import { isSummaryView, sameSummarySpeaker } from "../../../app/reader/summary-sequence.mts";
import { openInteractiveWindow } from "./interactive-window.mts";
import { loadInteractiveDependencies } from "./interactive-dependencies.mts";
import { usesVisualizeHost } from "./visualize-host.mts";
import { readStandardWorkIcon } from "./work-icons.mts";
import { storedMediaBox } from "./media-box.mts";
import { mapInteractiveAssets, readInteractiveAsset } from "./interactive-assets.mts";
import { resourceActionIcon, resourceIcon, resourceKind, resourceSize } from "./resource-card.mts";
import type { InteractiveFile, InteractiveFormat } from "./interactive-protocol.mts";
import { previewKind } from "./file-preview-policy.mts";
import { openSkill, skillProposal } from "./skill-document.mts";
import {
  createOfflineContentRuntime,
  type OfflineContentRuntime,
  type RendererTheme
} from "./content-runtime.mts";

const KIMI_CONTEXT_TITLES: Readonly<Record<string, string>> = {
  "Kimi Code skill activation": "Kimi Code 技能说明",
  "Kimi Code background task": "Kimi Code 后台任务",
  "Kimi Code context": "Kimi Code 上下文"
};
const CLAUDE_CONTEXT_TITLES: Readonly<Record<string, string>> = {
  "Claude memory snapshot": "Claude 平台上下文 · 记忆快照",
  "Claude memory update": "Claude 平台上下文 · 记忆更新",
  "Claude date context": "Claude 平台上下文 · 日期提示",
  "Claude platform context": "Claude 平台上下文",
  "Claude platform flag": "Claude 平台标记",
  "Claude token budget": "Claude 上下文额度",
  "Claude Code context": "Claude Code 上下文",
  "Claude Code local command": "Claude Code 本地命令",
  "Claude Code interruption": "Claude Code 执行中断",
  "Claude Code compaction": "Claude Code 上下文压缩",
  "Claude Code compaction summary": "Claude Code 压缩摘要",
  "Claude Code synthetic event": "Claude Code 系统事件",
  "Claude Code API error": "Claude Code 接口错误"
};
function hasReasoningBody(value: JsonObject, nested: JsonObject[]): boolean {
  const raw = text(value["text"]);
  return nested.length > 0 || Boolean(raw && (value["format"] !== "html"
    ? raw.replace(/[\s\u200b\ufeff]/gu, "")
    : raw.replace(/<[^>]*>|&(?:nbsp|#160|#xa0);|[\s\u200b\ufeff]/giu, "") || /<(?:img|svg|math)\b/iu.test(raw)));
}
function loneReasoningLabel(message: JsonObject): boolean {
  if (!isJsonObject(message["party"]) || message["party"]["role"] !== "assistant") return false;
  const blocks = message["blocks"];
  if (!Array.isArray(blocks) || blocks.length !== 1 || !isJsonObject(blocks[0])) return false;
  const block = blocks[0], v = block["value"];
  return block["category"] === "reasoning" && isJsonObject(v) && v["type"] === "reasoning" &&
    !hasReasoningBody(v, Array.isArray(block["blocks"]) ? block["blocks"].filter(isJsonObject) : []);
}

function isClaudeContext(value: JsonObject): boolean {
  const title = typeof value["title"] === "string" ? value["title"] : "";
  return value["type"] === "status" && (Object.hasOwn(CLAUDE_CONTEXT_TITLES, title) || title.startsWith("Claude platform context · "));
}

export type RendererLabels = Readonly<{
  reasoning: string;
  reasoningContent?: string;
  reasoningSummary?: string;
  processGroup?: string;
  toolCall: string;
  toolResult: string;
  toolActivity: string;
  references: string;
  search: string;
  diagram: string;
  source: string;
  loadingResource: string;
  unavailableResource: string;
  failedResource: string;
  openAttachment: string;
  externalResource: string;
  systemParty: string;
  toolParty: string;
  otherParty: string;
  schedule?: Readonly<{ enabled: string; disabled: string; timezone: string; lastRun: string; nextRun: string; settings: string; allTasks: string; conversation: string; prompt?: string; notifications?: string; on?: string; off?: string }>;
}>;

export type ResolvedResourceUrl = Readonly<{
  url: string;
  release?: () => void;
}>;

export type ConversationRendererOptions = Readonly<{
  root: HTMLElement;
  labels: RendererLabels;
  theme: RendererTheme;
  language?: "zh" | "en";
  runtime?: OfflineContentRuntime;
  resolveResource?: (
    resource: JsonObject,
    purpose: "image" | "diagram" | "interactive",
    signal: AbortSignal
  ) => Promise<ResolvedResourceUrl>;
  resolveAvatar?: (reference: string, signal: AbortSignal) => Promise<ResolvedResourceUrl>;
  workTrust?: import("./interactive-window.mts").WorkTrust | undefined;
  workRuntime?: Readonly<{ frameUrl: string; dependencies: string }>;
  onOpenExternal?: (url: string) => void;
  onOpenResource?: (resource: string) => void;
  onFollowMessage?: (id: string) => void;
  onEditIdentity?: (role: string) => void;
  formatDuration?: (seconds: number) => string;
  formatTimestamp?: (timestamp: string) => string;
}>;

function text(value: JsonValue | undefined): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function number(value: JsonValue | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function element<K extends keyof HTMLElementTagNameMap>(
  document: Document,
  tag: K,
  className?: string,
  value?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (className && /(?:^|\s)cloudig-(?:code|tool-data|diagram-source|diagram-fallback|math)(?:\s|$)/u.test(className)) {
    node.dataset["scrollRegion"] = "";
  }
  if (value !== undefined) node.textContent = value;
  return node;
}

function jsonText(value: JsonValue | undefined): string | undefined {
  return value === undefined ? undefined : typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

function toolData(document: Document, value: string): HTMLElement {
  const node = element(document, "pre", "cloudig-tool-data");
  let cursor = 0;
  for (const match of value.matchAll(/https?:\/\/[^\s<>"'`\\]+/gu)) {
    const url = match[0].replace(/[.,;:)\]}]+$/u, "");
    node.append(document.createTextNode(value.slice(cursor, match.index)));
    const link = element(document, "a", "cloudig-source-link", url);
    link.href = url; link.dataset["cloudigExternal"] = "true"; link.rel = "noopener noreferrer";
    node.append(link); cursor = match.index + url.length;
  }
  node.append(document.createTextNode(value.slice(cursor)));
  return node;
}

// A series of one-cell blank Markdown headers separated by prose is a common
// paste artifact. Work only on the reading DOM; source and Markdown export
// must retain meaningful whitespace and literal entity examples.
function omitProseSpacerTables(root: HTMLElement): void {
  const parents=new Set<Element>();
  const spacers=new Set<Element>();
  for(const table of root.querySelectorAll<HTMLTableElement>("table")){
    const cell=table.tHead?.rows[0]?.cells[0];
    if(!cell||cell.tagName!=="TH"||table.rows.length!==1||table.rows[0]!.cells.length!==1||
      cell.colSpan!==1||cell.rowSpan!==1||cell.childElementCount||
      table.closest("pre,code,svg,math,td,th")||table.matches("[id],[title],[aria-label],[aria-labelledby]")||
      table.querySelector("caption,colgroup,tfoot,[id],[title],[aria-label],[aria-labelledby]")||
      !/^(?:[\t\r\n \u00a0]|&#(?:x0*20|0*32|x0*a0|0*160);|&nbsp;)*$/iu.test(cell.textContent??""))continue;
    const wrapper=table.parentElement;
    const sole=wrapper?.tagName==="DIV"&&wrapper!==root&&wrapper.childElementCount===1&&
      !wrapper.matches("[id],[title],[aria-label],[aria-labelledby]")&&Array.from(wrapper.childNodes).every(n=>n===table||!n.textContent?.trim());
    const candidate=sole?wrapper:table;
    if(candidate.parentElement){parents.add(candidate.parentElement);spacers.add(candidate);}
  }
  for(const parent of parents){
    let previous:Element|undefined,hasProse=false;
    for(const child of Array.from(parent.childNodes)){
      if(child.nodeType===3&&!child.textContent?.trim())continue;
      const el=child.nodeType===1?child as Element:undefined;
      if(el&&spacers.has(el)){
        if(previous&&hasProse){previous.remove();el.remove();}
        previous=el;hasProse=false;
      }else if(el?.tagName==="P"&&el.textContent?.trim()){hasProse=true;}
      else {previous=undefined;hasProse=false;}
    }
  }
}

function rich(document: Document, html: string, className = "cloudig-rich", generated = false, preserveUserLines = false, theme?: RendererTheme): HTMLElement {
  const node = element(document, "div", className);
  // Bundled KaTeX computes layout values, not a pre-enumerable static stylesheet.
  // Apply only renderer-generated declarations through CSSOM; untrusted inert
  // archive HTML never gets this capability and the shell CSP remains unchanged.
  node.innerHTML = generated ? html.replace(/\sstyle="([^"]*)"/gu, ' data-cloudig-layout="$1"')
    : inertHtmlFragment(html, { preserveEmbeddedImages: true, preserveUserLines }) ?? "";
  if (!generated) hydrateCapturedSvg(node, theme);
  if (generated) for (const styled of node.querySelectorAll<HTMLElement>("[data-cloudig-layout]")) {
    styled.style.cssText = styled.getAttribute("data-cloudig-layout") ?? "";
    styled.removeAttribute("data-cloudig-layout");
  }
  if (!generated) for (const styled of node.querySelectorAll<HTMLElement>("[style]")) {
    // Captured MathML and SVG are part of the original rendered formula/chart,
    // not page chrome.  Their inline color, fill, spacing and font declarations
    // must survive the inert replay just like ordinary XHTML cards.  The old
    // XHTML-only gate silently dropped GLM's colored MathML and made the
    // formula appear as a flat/garbled fallback in the Reader.
    if (!["http://www.w3.org/1999/xhtml", "http://www.w3.org/1998/Math/MathML", "http://www.w3.org/2000/svg"].includes(styled.namespaceURI ?? "")) continue;
    // Captured cards/table cells carry meaningful static paint and spacing.
    // The shell CSP rejects inline attributes, so apply these through CSSOM;
    // page positioning and resource-loading declarations are not replayed.
    const declarations = document.createElement("span").style;
    declarations.cssText = styled.getAttribute("style") ?? "";
    styled.removeAttribute("style");
    const capturedMath = Boolean(styled.closest(".katex, .osis-katex-shell"));
    const capturedImage = styled.localName === "img";
    const capturedTemmlFrame = Boolean(styled.closest(".osis-temml-frame"));
    const tableHeaderShell = styled.classList.contains("table-header") && !!styled.querySelector("table th") && !styled.querySelector("td");
    for (const property of Array.from(declarations)) {
      // A platform's split-table header wrapper is UI chrome, not a user's
      // highlighted cell. Inner th/td formatting remains intact.
      if (tableHeaderShell && /^(?:background|color)/u.test(property)) continue;
      // Legacy KaTeX captures put the fraction/matrix layout in inline
      // geometry (height/top/width), while ordinary captured HTML must not
      // regain page-positioning power. Keep the extra properties scoped to
      // the static KaTeX subtree and accept only numeric geometry plus the
      // two harmless positioning modes used by KaTeX itself.
      const safeMathGeometry = /^(?:height|width|min-height|min-width|max-height|max-width|top|right|bottom|left|position)$/u.test(property);
      const safeTemmlFrameVariable = /^(?:--osis-frame-(?:color|border|padding))$/u.test(property);
      if (!/^(?:color|background(?:-(?:color|image|repeat|position(?:-x|-y)?|size|origin|clip|attachment))?|(?:padding|margin)(?:-(?:top|right|bottom|left))?|border(?:-(?:color|style|width|radius|collapse|spacing|(?:top|right|bottom|left)(?:-(?:color|style|width))?|(?:top|bottom)-(?:left|right)-radius))?|text-align|vertical-align|font(?:-size|-weight|-style|-family)?|line-height|white-space)$/u.test(property)
        && !(capturedMath && safeMathGeometry)
        && !(capturedImage && /^(?:display|width|height|max-width|max-height|object-fit)$/u.test(property))
        && !(capturedTemmlFrame && safeTemmlFrameVariable)) continue;
      const value = declarations.getPropertyValue(property);
      if (/(?:url\s*\(|expression\s*\(|@import|javascript:)/iu.test(value)) continue;
      if (capturedMath && safeMathGeometry && property === "position" && !/^(?:static|relative)$/iu.test(value.trim())) continue;
      if (capturedMath && safeMathGeometry && property !== "position" && !/^(?:auto|none|-?(?:\d+(?:\.\d+)?|\.\d+)(?:px|em|rem|ex|ch|%|pt|pc|cm|mm|in|vh|vw|vmin|vmax)?)$/iu.test(value.trim())) continue;
      if (capturedTemmlFrame && safeTemmlFrameVariable && !/^[#(),.%\w\s+\-]+$/u.test(value.trim())) continue;
      const target = styled as unknown as { style?: CSSStyleDeclaration };
      if (target.style) target.style.setProperty(property, value);
      else styled.setAttribute("style", `${property}: ${value};`);
    }
  }
  if(node.classList.contains("cloudig-rich"))omitProseSpacerTables(node);
  // Keep the table formatting context intact: the wrapper owns overflow, not
  // a display:block table. Reuse captured table-only wrappers, including old
  // archives whose exporter stripped the wrapper's original class name.
  for (const table of node.querySelectorAll<HTMLTableElement>("table")) {
    if (table.namespaceURI !== "http://www.w3.org/1999/xhtml" || table.closest("svg")) continue;
    let wrapper = table.parentElement!;
    const tableOnly = wrapper !== node && wrapper.localName === "div"
      && Array.from(wrapper.childNodes).every(child => child === table || (child.nodeType === 3 && !child.textContent?.trim()));
    if (!tableOnly) {
      wrapper = element(document, "div", "cloudig-table-scroll");
      table.before(wrapper);
      wrapper.append(table);
    }
    wrapper.classList.add("cloudig-table-scroll");
    wrapper.dataset["scrollRegion"] = "";
    table.removeAttribute("data-scroll-region");
  }
  for (const pre of node.querySelectorAll<HTMLElement>("pre")) pre.dataset["scrollRegion"] = "";
  for (const pre of node.querySelectorAll("pre")) {
    pre.classList.add("cloudig-code");
    const code = pre.querySelector("code");
    const language = pre.dataset["language"] ?? code?.getAttribute("data-language") ?? /(?:^|\s)language-([^\s]+)/u.exec(code?.className ?? "")?.[1];
    if (language) pre.dataset["language"] = language;
  }
  // Exporters keep this explicit language caption beside (sometimes above a
  // wrapper around) the pre. Reader already paints that same language in its
  // own code header. Remove only the proven duplicate, not adjacent prose.
  for (const caption of node.querySelectorAll<HTMLElement>(".osis-code-language")) {
    if (caption.childElementCount) continue;
    const next = caption.nextElementSibling;
    const codes = next?.matches("pre") ? [next as HTMLElement] : Array.from(next?.querySelectorAll<HTMLElement>("pre") ?? []);
    if (codes.length !== 1) continue;
    const language = codes[0]!.dataset["language"];
    if (language && caption.textContent?.trim().toLowerCase() === language.trim().toLowerCase()) caption.remove();
  }
  return node;
}

function sourceList(document: Document, sources: readonly JsonObject[]): HTMLElement {
  const list = element(document, "ol", "cloudig-source-list");
  for (const source of sources) {
    const item = element(document, "li", "cloudig-source-item");
    const title = text(source["title"] ?? source["name"]) ?? text(source["url"]) ?? text(source["text"]) ?? String(source["kind"]);
    const url = text(source["url"]);
    if (url) {
      const link = element(document, "a", "cloudig-source-link", title);
      link.href = url;
      link.dataset["cloudigExternal"] = "true";
      link.rel = "noopener noreferrer";
      item.append(link);
    } else item.append(element(document, "span", "cloudig-source-title", title));
    const brand = text(source["name"]) ?? (source["kind"]==="file" ? (document.documentElement.lang.startsWith("en")?"File library":"文件库") : undefined);
    let domain = "";
    try { if (url) domain = new URL(url).hostname.replace(/^www\./iu, ""); } catch { /* source text is still readable */ }
    const equivalent = (a: string, b: string) => a.replace(/^www\./iu, "").toLocaleLowerCase("en-US") === b.toLocaleLowerCase("en-US");
    const meta = [brand && brand !== title ? brand : "", domain && (!brand || !equivalent(brand, domain)) ? domain : ""].filter(Boolean).join(" · ");
    if (meta) item.append(element(document, "small", "cloudig-source-brand", meta));
    const snippet = text(source["snippet"] ?? source["text"]);
    if (snippet) item.append(element(document, "p", "cloudig-source-snippet", snippet));
    list.append(item);
  }
  return list;
}

function details(
  document: Document,
  className: string,
  label: string,
  collapsed: boolean
): Readonly<{ root: HTMLDetailsElement; body: HTMLElement }> {
  const root = element(document, "details", className);
  root.open = !collapsed;
  const summary = element(document, "summary", "cloudig-fold-title");
  summary.append(element(document, "span", "cloudig-fold-label", label));
  root.append(summary);
  const body = element(document, "div", "cloudig-fold-body");
  root.append(body);
  return { root, body };
}

function resourceMap(block: JsonObject): Map<string, JsonObject> {
  const result = new Map<string, JsonObject>();
  for (const raw of Array.isArray(block["resources"]) ? block["resources"] : []) {
    if (isJsonObject(raw) && typeof raw["id"] === "string") result.set(raw["id"], raw);
  }
  return result;
}

function sourceViews(block: JsonObject): JsonObject[] {
  return Array.isArray(block["sources"])
    ? block["sources"].filter((value): value is JsonObject => isJsonObject(value))
    : [];
}

export class ConversationRenderer {
  readonly #root: HTMLElement;
  readonly #labels: RendererLabels;
  readonly #runtime: OfflineContentRuntime;
  readonly #options: ConversationRendererOptions;
  #theme: RendererTheme;
  #generation = 0;
  #abort = new AbortController();
  #releases: Array<() => void> = [];
  #dilContexts: DilContexts = new Map();
  #avatars = new Map<string, Promise<ResolvedResourceUrl>>();
  #view: JsonObject | undefined;
  #deferred = new Set<() => void>();
  #themeUpdates = new Set<() => void>();
  #summaryTail: { key: string; group: ReturnType<typeof details>; count: number } | undefined;

  constructor(options: ConversationRendererOptions) {
    this.#root = options.root;
    this.#labels = options.labels;
    this.#theme = options.theme;
    this.#runtime = options.runtime ?? createOfflineContentRuntime();
    this.#options = options;
    this.#root.addEventListener("click", this.#handleClick);
  }

  #handleClick = (event: Event): void => {
    const view = this.#root.ownerDocument.defaultView;
    const target = view && event.target instanceof view.Element ? event.target : undefined;
    const note = target?.closest<HTMLAnchorElement>(".cloudig-rich a[href^='#']");
    if (note) {
      event.preventDefault();
      const article = note.closest(".cloudig-rich");
      const destination = article && Array.from(article.querySelectorAll<HTMLElement>("[id]")).find(n=>n.id===note.hash.slice(1));
      if (destination && article) {
        for (const fold of article.querySelectorAll<HTMLDetailsElement>("details:not([open])")) {
          if (fold.contains(destination)) fold.open = true;
        }
        if (destination.tabIndex < 0) destination.tabIndex = -1;
        destination.focus({preventScroll:true});
        destination.scrollIntoView?.({block:"center"});
      }
      return;
    }
    // Imported HTML can wrap a thumbnail in a plain anchor. Bind that click
    // to this Reader view too, without reissuing a card's own handled action.
    const link = target?.closest<HTMLAnchorElement>("a[href]");
    if (!link || event.defaultPrevented) return;
    const href = link.getAttribute("href")!.trim();
    if (link.dataset["cloudigExternal"] !== "true" && (!this.#options.onOpenExternal || !/^https?:\/\//iu.test(href))) return;
    event.preventDefault();
    try {
      const parsed = new URL(href);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") this.#options.onOpenExternal?.(parsed.href);
    } catch {
      // Invalid links never leave the renderer.
    }
  };

  #release(): void {
    this.#summaryTail = undefined;
    this.#deferred.clear();
    this.#themeUpdates.clear();
    this.#abort.abort();
    this.#dilContexts.clear();
    this.#abort = new AbortController();
    this.#avatars.clear();
    for (const release of this.#releases.splice(0)) release();
  }

  #resolveAvatar(reference: string): Promise<ResolvedResourceUrl> {
    const existing = this.#avatars.get(reference);
    if (existing) return existing;
    const generation = this.#generation, signal = this.#abort.signal;
    const task = this.#options.resolveAvatar!(reference, signal).then((resolved) => {
      if (generation !== this.#generation || signal.aborted) {
        resolved.release?.();
        throw new DOMException("Avatar view was replaced", "AbortError");
      }
      if (resolved.release) this.#releases.push(resolved.release);
      return resolved;
    }).catch((error: unknown) => {
      if (this.#avatars.get(reference) === task) this.#avatars.delete(reference);
      throw error;
    });
    this.#avatars.set(reference, task);
    return task;
  }

  #appendAvatar(parent: HTMLElement, party: JsonObject, generation: number, compact: boolean): void {
    const doc = parent.ownerDocument;
    const host = element(doc,"span",compact ? "cloudig-process-group-avatar" : "cloudig-avatar");
    const reference = text(party["avatar"]);
    const fallback = () => {
      if (generation !== this.#generation || this.#abort.signal.aborted) return;
      if (party["role"] === "tool") {
        host.classList.add("cloudig-tool-avatar");
        const svg = doc.createElementNS("http://www.w3.org/2000/svg","svg");
        svg.setAttribute("viewBox","0 0 24 24"); svg.setAttribute("aria-hidden","true");
        const glyph = doc.createElementNS(svg.namespaceURI,"path");
        glyph.setAttribute("d","m5 6 6 6-6 6m8-1h6");
        glyph.setAttribute("fill","none"); glyph.setAttribute("stroke","currentColor");
        glyph.setAttribute("stroke-width","2.3"); glyph.setAttribute("stroke-linecap","round");
        glyph.setAttribute("stroke-linejoin","round");
        svg.append(glyph); host.replaceChildren(svg);
      } else if (party["role"] === "system") {
        host.classList.add("cloudig-system-avatar");
        const image = element(doc, "img"); image.alt = ""; image.src = "/assets/identity/System-Avatar.svg";
        host.replaceChildren(image);
      } else {
        host.textContent = Array.from(text(party["name"]) ?? "•")[0]!;
      }
    };
    if (party["avatar_variant"] === "agent-instance") host.classList.add("cloudig-agent-avatar");
    parent.append(host);
    const portrait = party["portrait"];
    if (isJsonObject(portrait) && portrait["availability"] === "embedded" && this.#options.resolveResource) {
      void this.#resolvedImage(host, portrait, "image", "", generation, async () => fallback());
      return;
    }
    if (!reference || !this.#options.resolveAvatar) { fallback(); return; }
    void this.#resolveAvatar(reference).then(resolved => {
      if (generation !== this.#generation || this.#abort.signal.aborted) return;
      const image = element(doc,"img"); image.alt = "";
      image.addEventListener("error",fallback,{once:true});
      image.src = resolved.url; host.replaceChildren(image);
    }).catch(fallback);
  }

  #appendProcessIdentity(group: HTMLDetailsElement, messages: JsonObject[], generation: number, axisHost: HTMLElement): void {
    const summary = group.querySelector<HTMLElement>(":scope > summary");
    if (!summary) return;
    const allParties = messages.map(message => isJsonObject(message["party"]) ? message["party"] : {});
    const parties = allParties.filter(party => text(party["role"]) !== "tool");
    const party = parties.find(value => value["role"] === "assistant") ?? parties[0] ?? allParties[0];
    if (!party) return;
    const axisIdentity = element(this.#root.ownerDocument, "span", "cloudig-process-group-axis-avatar");
    axisHost.prepend(axisIdentity);
    const identity = element(this.#root.ownerDocument, "span", "cloudig-process-group-identity");
    identity.dataset["role"] = text(party["role"]) ?? "process";
    this.#appendAvatar(axisIdentity, party, generation, true);
    const name = text(party["name"]) ?? (party["role"] === "system" ? this.#labels.systemParty : party["role"] === "assistant" ? this.#labels.otherParty : this.#labels.toolParty);
    const caption = element(this.#root.ownerDocument, "span", "cloudig-process-group-name", name);
    caption.title = name;
    identity.append(caption);
    summary.prepend(identity);
    const agentOutput = messages.flatMap(message => Array.isArray(message["blocks"]) ? message["blocks"].filter(isJsonObject) : [])
      .map(block => isJsonObject(block["value"]) ? block["value"] : {})
      .find(value => ["Agent delegation", "Agent question"].includes(String(value["title"] ?? "")));
    const rawPreview = text(agentOutput?.["output"]);
    if (rawPreview) {
      const tagged = /<input>([\s\S]*?)<\/input>/u.exec(rawPreview)?.[1] ?? rawPreview;
      const preview = tagged.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
      if (preview) summary.append(element(this.#root.ownerDocument, "span", "cloudig-process-group-preview", preview.length > 112 ? `${preview.slice(0, 111)}…` : preview));
    }
  }

  setTheme(theme: RendererTheme): void {
    if (theme === this.#theme) return;
    this.#theme = theme;
    this.#root.dataset["theme"] = theme;
    updateCapturedSvgTheme(this.#root, theme);
    // Retain message DOM, disclosure state, playing media and work frames.
    // Only generated graphics need repainting; CSS and work theme relays do
    // not destroy the content underneath the reading anchor.
    for (const update of this.#themeUpdates) update();
  }

  async #resolvedImage(
    host: HTMLElement,
    resource: JsonObject,
    purpose: "image" | "diagram",
    alt: string,
    generation: number,
    fallback?: () => Promise<void>,
    attributes?: Readonly<Record<string, string>>
  ): Promise<void> {
    const missing = (failed = false): void => {
      if (purpose !== "image") { this.#resourceMetadata(host, alt || text(resource["name"]) || "", failed); return; }
      const original = isJsonObject(resource["original"]) ? resource["original"] : {};
      const url = text(resource["url"] ?? original["url"] ?? resource["original_url"]);
      const label = alt || text(resource["name"]) || "";
      this.#resourceMetadata(host, label, failed);
      host.classList.add("cloudig-image-fallback");
      if (label || url) {
        host.hidden = false;
        const icon = host.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
        icon.setAttribute("viewBox", "0 0 24 24"); icon.setAttribute("aria-hidden", "true");
        const path = host.ownerDocument.createElementNS(icon.namespaceURI, "path");
        path.setAttribute("d", "M4 3h16v18H4z M4 17l5-6 4 4 3-3 4 5 M15 7h.01");
        path.setAttribute("fill", "none"); path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", "1.5"); icon.append(path); host.prepend(icon);
        if (url && /^https?:\/\//iu.test(url)) {
          const link = element(host.ownerDocument, "a", "cloudig-source-link", this.#options.language === "en" ? "Original image" : "查看原图");
          link.href = url; link.dataset["cloudigExternal"] = "true"; link.rel = "noopener noreferrer"; host.append(link);
        }
      }
    };
    if (resource["availability"] === "external") {
      missing();
      return;
    }
    if (resource["availability"] !== "embedded" || !this.#options.resolveResource) {
      if (fallback) await fallback();
      else {
        missing();
      }
      return;
    }
    host.replaceChildren(element(host.ownerDocument, "span", "cloudig-resource-state", this.#labels.loadingResource));
    try {
      const resolved = await this.#options.resolveResource(resource, purpose, this.#abort.signal);
      if (generation !== this.#generation || this.#abort.signal.aborted) {
        resolved.release?.();
        return;
      }
      if (resolved.release) this.#releases.push(resolved.release);
      const image = element(host.ownerDocument, "img", "cloudig-resource-image");
      image.alt = alt;
      for (const key of ["title", "width", "height"]) if (attributes?.[key] !== undefined) image.setAttribute(key, attributes[key]!);
      if (attributes?.["style"]) image.style.cssText = attributes["style"];
      image.addEventListener("error", () => {
        if (generation !== this.#generation || this.#abort.signal.aborted) return;
        if (fallback) void fallback();
        else missing(true);
      }, { once: true });
      image.src = resolved.url;
      image.loading = "lazy";
      host.replaceChildren(image);
    } catch {
      if (generation !== this.#generation || this.#abort.signal.aborted) return;
      if (fallback) await fallback();
      else missing(true);
    }
  }

  #resourceMetadata(host: HTMLElement, description: string, failed = false): void {
    host.replaceChildren(element(host.ownerDocument, "span", "cloudig-resource-metadata", description));
    host.hidden = !description;
    // Retain a non-reading diagnostic marker so audits still detect genuine
    // runtime failures; never turn an application error into conversation text.
    if (failed) host.dataset["cloudigResourceError"] = "true";
  }

  #renderText(value: JsonObject, preserveLineBreaks = false, resources: ReadonlyMap<string, JsonObject> = new Map()): HTMLElement {
    const document = this.#root.ownerDocument;
    const type = text(value["type"]);
    if (type === "markdown") return rich(document, this.#runtime.renderMarkdown(text(value["text"]) ?? "", preserveLineBreaks), "cloudig-rich", true);
    if (type === "text") return element(document, "p", "cloudig-text", text(value["text"]) ?? "");
    if (type === "code") {
      const pre = element(document, "pre", "cloudig-code");
      const code = element(document, "code", text(value["language"]) ? `language-${text(value["language"])}` : undefined, text(value["code"]) ?? "");
      if (this.#runtime.highlightCode) code.innerHTML = this.#runtime.highlightCode(text(value["code"]) ?? "", text(value["language"]));
      if (text(value["filename"])) pre.dataset["filename"] = text(value["filename"])!;
      if (text(value["language"])) pre.dataset["language"] = text(value["language"])!;
      pre.append(code);
      return pre;
    }
    if (type === "math") {
      const tex = text(value["tex"]);
      return tex
        ? rich(document, this.#runtime.renderMath(tex, value["display"] === true), "cloudig-math", true)
        : rich(document, text(value["mathml"]) ?? "", "cloudig-math cloudig-inert-html");
    }
    if (type === "html") {
      const node = rich(document, text(value["html"]) ?? "", "cloudig-rich cloudig-inert-html", false, preserveLineBreaks, this.#theme);
      if (preserveLineBreaks) for (const mention of node.querySelectorAll<HTMLElement>("span.cg-skill[data-skill-id]")) {
        if (!mention.dataset["skillId"] || mention.closest("pre,code")) continue;
        mention.removeAttribute("style");
        mention.classList.add("cloudig-skill-mention");
        mention.title=this.#options.language==="en"?"Skill mentioned":"提及的技能";
      }
      hydrateDocumentCitations(node, this.#abort.signal);
      if(node.querySelector("figure + figure")){
        const generation = this.#generation;
        hydrateFigureGroups(node, {
          document, language:this.#options.language ?? "zh", signal:this.#abort.signal,
          onOpenExternal:url=>this.#options.onOpenExternal?.(url),
          image:(id,alt)=>{
            const host=element(document,"div","cloudig-box-image"), resource=resources.get(id);
            if(resource)void this.#resolvedImage(host,resource,"image",alt,generation);
            else this.#resourceMetadata(host,alt);
            return host;
          }
        },HTML_IMAGE_RESOURCE);
      }
      // Captured HTML may already contain a numbered note section. Retain
      // its label and give every citation an in-fragment return path.
      for (const part of node.querySelectorAll<HTMLElement>(":is(aside.bot-notes,.footnotes,[role=doc-endnotes]) [id]")) {
        const links = Array.from(node.querySelectorAll<HTMLAnchorElement>("a[href^='#']")).filter(a=>a.hash==="#" + part.id);
        if (!links.length) continue;
        part.classList.add("footnote-item");
        for (const [i, link] of links.entries()) {
          if (!link.id) link.id = "cloudig-note-" + part.id + "-" + (i+1);
          if (!link.closest("sup")) link.classList.add("cloudig-note-ref");
          if (Array.from(part.querySelectorAll<HTMLAnchorElement>("a")).some(a=>a.hash==="#"+link.id)) continue;
          const back = element(document,"a","footnote-backref","↩︎");
          back.setAttribute("href","#"+link.id);
          back.setAttribute("aria-label",this.#options.language==="en"?"Return to reference":"返回引用");
          part.append(back);
        }
      }
      for (const slot of node.querySelectorAll<HTMLImageElement>(`img[${HTML_IMAGE_RESOURCE}]`)) {
        const resource = resources.get(slot.getAttribute(HTML_IMAGE_RESOURCE) ?? "");
        const host = element(document, "span", "cloudig-inline-resource");
        const alt = slot.getAttribute("alt") ?? text(resource?.["name"]) ?? "";
        const attributes = Object.fromEntries(["title", "width", "height"].flatMap(key => slot.hasAttribute(key) ? [[key, slot.getAttribute(key)!]] : []));
        // Preserve the saved inline image's layout, not just its bytes. Copy
        // only geometry from the already sanitized slot; never URLs or effects.
        const layout = document.createElement("span");
        for (const key of ["display", "width", "height", "max-width", "max-height", "margin", "vertical-align", "object-fit", "border-radius"]) {
          const value = slot.style.getPropertyValue(key);
          if (value) layout.style.setProperty(key, value);
        }
        if (layout.style.cssText) attributes["style"] = layout.style.cssText;
        if (slot.style.display.startsWith("inline")) { host.style.display = "inline"; host.style.verticalAlign = slot.style.verticalAlign; }
        slot.replaceWith(host);
        if (resource) void this.#resolvedImage(host, resource, resource["kind"] === "diagram" ? "diagram" : "image", alt, this.#generation, undefined, attributes);
        else this.#resourceMetadata(host, alt);
      }
      // Exported KaTeX already carries its TeX in MathML. Re-render that semantic
      // input with the bundled runtime, rather than granting raw HTML inline CSS.
      for (const math of node.querySelectorAll(".katex")) {
        const annotation = math.querySelector('annotation[encoding="application/x-tex"]');
        if (!annotation?.textContent || !node.contains(math)) continue;
        const display = math.closest(".katex-display");
        const target = display && node.contains(display) ? display : math;
        const rendered = rich(document, this.#runtime.renderMath(annotation.textContent, target === display), "cloudig-math", true);
        if (target.id && rendered.firstElementChild) rendered.firstElementChild.id = target.id;
        target.replaceWith(...rendered.childNodes);
      }
      for (const slot of node.querySelectorAll("[data-cloudig-math]")) {
        const rendered = rich(document, this.#runtime.renderMath(slot.textContent ?? "", slot.getAttribute("data-cloudig-math") === "display"), "cloudig-math", true);
        slot.replaceWith(...rendered.childNodes);
      }
      if (this.#runtime.highlightCode) for (const code of node.querySelectorAll("pre > code")) {
        const language = code.parentElement?.getAttribute("data-language") ?? code.getAttribute("data-language") ?? /(?:^|\s)language-([^\s]+)/u.exec(code.className)?.[1];
        if (language) code.innerHTML = this.#runtime.highlightCode(code.textContent ?? "", language);
      }
      return node;
    }
    return element(document, "p", "cloudig-text", text(value["text"]) ?? "");
  }

  #defer(folded: Readonly<{ root: HTMLDetailsElement; body: HTMLElement }>, build: () => void): void {
    const generation = this.#generation;
    let filled = false;
    const fill = () => {
      if (filled) return;
      if (generation !== this.#generation) { this.#deferred.delete(fill); return; }
      filled = true; this.#deferred.delete(fill); build();
    };
    this.#deferred.add(fill);
    folded.root.addEventListener("toggle", () => { if (folded.root.open) fill(); });
    if (folded.root.open) fill();
  }

  /** Explicit search needs the complete text, but opening an article does not. */
  materializeDeferred(): void { while (this.#deferred.size) for (const fill of [...this.#deferred]) fill(); }

  #summaryEntry(block: JsonObject, owner: ReturnType<typeof details>): HTMLElement {
    const document = this.#root.ownerDocument, value = isJsonObject(block["value"]) ? block["value"] : {};
    const entry = element(document, "section", "cloudig-summary-entry");
    this.#defer(owner, () => {
      const rendered = this.#renderProcess({ ...block, collapsed: false }, value);
      const body = rendered.querySelector<HTMLElement>(":scope > .cloudig-fold-body");
      if (!body) { entry.append(...rendered.childNodes); return; }
      if (text(value["title"]) || number(value["duration"]) !== undefined) {
        entry.append(element(document, "div", "cloudig-process-label", rendered.querySelector(":scope > summary")?.textContent ?? ""));
      }
      entry.append(body);
    });
    return entry;
  }

  #summarySequence(blocks: JsonObject[]): HTMLElement {
    const group = details(this.#root.ownerDocument, "cloudig-process cloudig-reasoning cloudig-summary-sequence",
      `${this.#labels.reasoningSummary ?? this.#labels.reasoning} · ${blocks.length}`, blocks.every(block => block["collapsed"] === true));
    group.root.dataset["summaryCount"] = String(blocks.length);
    for (const [index, block] of blocks.entries()) {
      const entry = this.#summaryEntry(block, group);
      // The first source anchor is assigned to the disclosure itself by the
      // caller; subsequent anchors still target their own exact summary.
      if (index && text(block["anchor"])) entry.id = String(block["anchor"]);
      entry.dataset["category"] = "reasoning"; group.body.append(entry);
    }
    return group.root;
  }

  #renderProcess(block: JsonObject, value: JsonObject): HTMLElement {
    const document = this.#root.ownerDocument;
    const category = text(block["category"]);
    const muse=this.#museChat;
    const context=():MuseContext=>({
      doc:document, en:this.#options.language==="en",
      stamp:at=>this.#options.formatTimestamp?.(at)??at,
      markdown:source=>rich(document,this.#runtime.renderMarkdown(source,true),"cloudig-rich",true),
      fold:(label,closed)=>details(document,"cloudig-nested-process",label,closed),
      defer:(fold,build)=>this.#defer(fold,build)
    });
    if (muse && category==="tool") {
      const receipt=museReceipt(context(),value,block["collapsed"]===true);
      if(receipt)return receipt;
    }
    if (category === "reasoning") {
      const raw = text(value["text"]), format = text(value["format"]);
      const children = Array.isArray(block["blocks"]) ? block["blocks"].filter(isJsonObject) : [];
      const icon = children.find(child => isJsonObject(child["value"]) && child["value"]["purpose"] === "agent_icon");
      const nestedBlocks = icon ? children.filter(child => child !== icon) : children;
      const addIcon = (heading: HTMLElement): void => {
        if (!icon || !isJsonObject(icon["value"])) return;
        const asset = resourceMap(icon).get(String(icon["value"]["resource"]));
        if (!asset) return;
        const host = element(document,"span","cloudig-agent-icon"); host.setAttribute("aria-hidden","true");
        heading.prepend(host);
        void this.#resolvedImage(host,asset,"image","",this.#generation);
      };
      const hasBody = hasReasoningBody(value, nestedBlocks);
      const summary = value["type"] === "reasoning_summary";
      const sourceTitle = text(value["title"]);
      const subagent = value["type"] === "status" && sourceTitle?.match(/^Subagent · ([^·]+?)(?: · (.+))?$/u);
      const translatedTitle = this.#options.language === "en" || !sourceTitle ? undefined
        : value["type"] === "status" ? CLAUDE_CONTEXT_TITLES[sourceTitle] ?? KIMI_CONTEXT_TITLES[sourceTitle]
        : value["type"] === "reasoning" && !hasBody && sourceTitle === "Reasoning content unavailable" ? "思考内容未提供" : undefined;
      const taskTitles: Record<string, string> = { "Gemini task plan": "任务计划", "Gemini task snapshots": "任务快照", "Gemini subtask at capture": "子任务内容（保存时）", "Gemini subtask source": "子任务原始记录", "Gemini task source": "任务原始记录", "Gemini task process": "任务过程" };
      const taskTitle = this.#options.language !== "en" && sourceTitle ? taskTitles[sourceTitle] : undefined;
      let title = translatedTitle ?? taskTitle ?? sourceTitle ?? (isJsonObject(value["party"]) && value["party"]["role"] === "system" ? this.#labels.systemParty : undefined)
        ?? (summary ? this.#labels.reasoningSummary : hasBody ? this.#labels.reasoningContent : undefined) ?? this.#labels.reasoning;
      if (subagent) {
        const zh = this.#options.language !== "en";
        const actions: Record<string, string> = { started: "开始工作", completed: "已完成", interacted: "继续工作", wait: "等待", interrupted: "已中断", failed: "失败", activity: "活动" };
        const action = subagent[1]!;
        title = [subagent[2] || (zh ? "子代理" : "Subagent"), zh ? actions[action] ?? action : action].join(" · ");
      }
      if (value["type"] === "status" && sourceTitle === "Claude platform flag" && raw) {
        // Display-only: old records retain their stable context title and body.
        try {
          const notice: unknown = JSON.parse(raw);
          if (isJsonObject(notice) && text(notice["flag"])?.trim()) title += ` · ${text(notice["flag"])!.trim()}`;
        } catch { /* Older or incomplete notices still show their original text. */ }
      }
      const duration = number(value["duration"]);
      const titleHasDuration = /^(?:thought|thinking|reasoned)\s+(?:for\s+)?(?:\d+(?:\.\d+)?\s*(?:ms|s|sec(?:onds)?|m|min(?:utes)?|h|hours?)\s*)+$/iu.test(title)
        || /^(?:思考(?:了|用时)?|共用时)\s*(?:\d+(?:\.\d+)?\s*(?:毫秒|秒|分(?:钟)?|小时)\s*)+$/u.test(title);
      const label = duration === undefined || !this.#options.formatDuration || titleHasDuration
        ? title
        : `${title} · ${this.#options.formatDuration(duration)}`;
      if (!hasBody) {
        const status = element(document, "div", "cloudig-process cloudig-reasoning cloudig-process-static");
        status.append(element(document, "span", "cloudig-process-label", label));
        addIcon(status.querySelector("span")!);
        return status;
      }
      const folded = details(document, `cloudig-process cloudig-reasoning${summary ? " cloudig-reasoning-summary" : ""}`, label, block["collapsed"] === true);
      addIcon(folded.root.querySelector<HTMLElement>(".cloudig-fold-label")!);
      const platformContext = isClaudeContext(value);
      if (platformContext) folded.root.classList.add("cloudig-platform-context");
      this.#defer(folded, () => {
        // Trim transport-padding blank lines only in presentation. Stored text
        // and internal line breaks are unchanged.
        const plain = platformContext ? raw?.replace(/^(?:[ \t]*\r?\n)+|(?:\r?\n[ \t]*)+$/gu, "") : raw;
        const body = !raw ? element(document, "div", "cloudig-rich") : format === "markdown"
          ? rich(document, this.#runtime.renderMarkdown(raw!, true), "cloudig-rich", true)
          : format === "html" ? this.#renderText({ type: "html", html: raw! }, false, resourceMap(block)) : element(document, "p", "cloudig-text", plain!);
        // Captured public processes may contain several native disclosure levels.
        // Keep their tree and rich labels, but use the same themed controls as
        // the outer process. Nested groups are not new message-axis markers.
        for (const nested of body.querySelectorAll("details")) {
          const heading = nested.querySelector(":scope > summary");
          if (!heading) continue;
          nested.classList.add("cloudig-nested-process");
          heading.classList.add("cloudig-fold-title");
          const label = element(document, "span", "cloudig-fold-label");
          label.append(...heading.childNodes);
          heading.replaceChildren(label);
          if (block["collapsed"] === false) nested.open = true;
        }
        if(muse && value["type"]==="status" && nestedBlocks.length) {
          const activity=museActivity(context(),nestedBlocks,block["collapsed"]===false);
          if(activity) {
            if(raw)folded.body.append(body);
            folded.body.append(activity);
            return;
          }
        }
        for (let index = 0; index < nestedBlocks.length; index++) {
          const nested = nestedBlocks[index]!;
          let end = index + 1;
          if (isSummaryView(nested)) while (end < nestedBlocks.length && isSummaryView(nestedBlocks[end]!) && sameSummarySpeaker(nested["value"] as JsonObject, nestedBlocks[end]!["value"] as JsonObject)) end++;
          const child = end > index + 1 ? this.#summarySequence(nestedBlocks.slice(index, end).map(b => ({ ...b, collapsed: false }))) : this.#renderBlock(nested, this.#generation, index + 1);
          index = end - 1;
          if (child.classList.contains("cloudig-process")) {
            child.classList.remove("cloudig-process");
            child.classList.add("cloudig-nested-process");
          }
          body.append(child);
        }
        folded.body.append(body);
      });
      return folded.root;
    }
    const kind = text(value["kind"]);
    const fallback = kind === "call" ? this.#labels.toolCall : kind === "result" ? this.#labels.toolResult : this.#labels.toolActivity;
    const outputId=text(value["output_resource"]);
    const outputFile=outputId ? resourceMap(block).get(outputId) : undefined;
    const hasImage=outputFile?.["kind"]==="image" && outputFile["availability"]==="embedded";
    const label = text(value["title"] ?? value["name"] ?? value["status"]) ?? fallback;
    if (value["name"] === "schedule" && isJsonObject(value["input"])) {
      const card = element(document, "section", "cloudig-schedule");
      const heading = element(document, "header", "cloudig-schedule-header");
      heading.append(element(document, "span", "cloudig-schedule-icon", "◷"), element(document, "h2", undefined, label));
      card.append(heading);
      if (this.#renderSchedule(card, value["input"])) return card;
    }
    const generation=this.#generation;
    const folded = details(document, `cloudig-process cloudig-tool cloudig-tool-${kind ?? "activity"}`, hasImage && text(outputFile?.["name"]) ? label + " · " + String(outputFile?.["name"]) : label, block["collapsed"] === true);
    if(hasImage)folded.root.classList.add("cloudig-tool-image");
    this.#defer(folded, () => {
      const input = jsonText(value["input"]);
      if (input) folded.body.append(kind === "call" && /^python(?:\.|$)/u.test(text(value["name"]) ?? "") && typeof value["input"] === "string"
        ? this.#renderText({ type: "code", language: "python", code: input }) : toolData(document, input));
      // A captured result may contain several text/resource/reference parts.
      // Keep their sequence, but do not turn real newlines into JSON escapes.
      const output = value["output"];
      const sources = sourceViews(block);
      const onlySourceIds = isJsonObject(output) && Object.keys(output).length === 1 && Array.isArray(output["sources"]) && output["sources"].every(id => sources.some(source => source["id"] === id));
      const parts = onlySourceIds ? [] : Array.isArray(output) && output.length ? output : [output];
      for (const part of parts) { const rendered = jsonText(part); if (rendered) folded.body.append(toolData(document, rendered)); }
      if (sources.length) folded.body.append(sourceList(document, sources));
      for (const key of ["input_resource", "output_resource"]) {
        const id=text(value[key]); if(!id)continue;
        const resource=resourceMap(block).get(id);
        if(resource?.["kind"]==="image" && resource["availability"]==="embedded"){
          folded.body.append(this.#renderImage(block,{resource:id},generation));
        } else folded.body.append(this.#renderAttachment(block,{resource:id}));
      }
    });
    return folded.root;
  }

  #renderSchedule(host: HTMLElement, input: JsonObject): boolean {
    return renderTaskList(host, input, {
      language: this.#options.language ?? "zh", formatTimestamp: this.#options.formatTimestamp,
      richText: source => rich(host.ownerDocument, this.#runtime.renderMarkdown(source, true), "cloudig-rich cloudig-schedule-prompt", true),
      defer: (fold, build) => this.#defer(fold, build)
    });
  }

  #renderReferences(block: JsonObject, value: JsonObject): HTMLElement {
    const document = this.#root.ownerDocument;
    const type = text(value["type"]);
    const label = text(value["label"])
      ?? (type === "search" ? text(value["query"] ?? value["status"]) ?? this.#labels.search : this.#labels.references);
    const folded = details(document, "cloudig-references", label, block["collapsed"] === true);
    this.#defer(folded, () => { const sources = sourceViews(block); if (sources.length > 0) folded.body.append(sourceList(document, sources)); });
    return folded.root;
  }

  #renderImage(block: JsonObject, value: JsonObject, generation: number, userUpload = false): HTMLElement {
    const document = this.#root.ownerDocument;
    const host = element(document, "figure", "cloudig-media cloudig-image");
    if (value["purpose"] === "attachment-thumbnail") host.classList.add("cloudig-attachment-thumbnail");
    const viewport = element(document, "div", "cloudig-media-viewport");
    host.append(viewport);
    const id = text(value["resource"]);
    const resource = id ? resourceMap(block).get(id) : undefined;
    const alt = text(value["alt"] ?? value["caption"] ?? resource?.["name"]) ?? "";
    if (resource) void this.#resolvedImage(viewport, resource, "image", alt, generation);
    else this.#resourceMetadata(viewport, alt);
    const original = isJsonObject(resource?.["original"]) ? resource["original"] : {};
    const sourceUrl = value["purpose"] === "search-result" ? text(original["url"] ?? resource?.["original_url"]) : undefined;
    if (sourceUrl && /^https?:\/\//iu.test(sourceUrl)) {
      const caption = element(document, "figcaption"), link = element(document, "a", "cloudig-source-link", text(value["caption"]) ?? alt ?? sourceUrl);
      link.href = sourceUrl; link.dataset["cloudigExternal"] = "true"; link.rel = "noopener noreferrer"; caption.append(link); host.append(caption);
    } else if (text(value["caption"])) host.append(element(document, "figcaption", undefined, text(value["caption"])!));
    // A user-uploaded image is a saved file too. Keep the preview and the
    // canonical resource save path; a PDF thumbnail must never masquerade as
    // the downloadable PDF, nor should it get a duplicate action in its card.
    if (userUpload && value["purpose"] !== "attachment-thumbnail" && id && resource?.["availability"] === "embedded") {
      const actions = element(document, "div", "cloudig-media-actions");
      actions.append(this.#resourceSaveButton(id, text(resource["name"]) ?? alt)); host.append(actions);
    }
    return host;
  }

  #resourceSaveButton(id: string, name: string): HTMLButtonElement {
    const document = this.#root.ownerDocument;
    const button = element(document, "button", "cloudig-attachment-open cloudig-resource-save");
    button.type = "button"; button.title = this.#labels.openAttachment;
    button.setAttribute("aria-label", `${this.#labels.openAttachment} · ${name}`);
    button.append(resourceActionIcon(document, "save"), element(document, "span", "", this.#labels.openAttachment));
    button.disabled = !this.#options.onOpenResource;
    button.addEventListener("click", () => this.#options.onOpenResource?.(id));
    return button;
  }

  #renderAttachment(block: JsonObject, value: JsonObject): HTMLElement {
    const document = this.#root.ownerDocument;
    const id = text(value["resource"]);
    const resource = id ? resourceMap(block).get(id) : undefined;
    const card = element(document, "div", "cloudig-attachment");
    const name = text(resource?.["name"]) ?? text(value["name"]) ?? "", kind = resourceKind(name, text(resource?.["mime"]) ?? "");
    const info = element(document, "div", "cloudig-file-info"), label = element(document, "span", "cloudig-attachment-name", name);
    label.title = name; info.append(label, element(document, "span", "cloudig-file-meta", [kind, resourceSize(resource?.["bytes"])].filter(Boolean).join(" · ")));
    card.append(resourceIcon(document, kind), info);
    if (id && resource?.["availability"] === "embedded") {
      const actions=element(document,"div","cloudig-file-actions");
      if(previewKind(name,text(resource["mime"]))&&this.#options.resolveResource){
        const english=this.#options.language==="en",media=["audio","video"].includes(previewKind(name,text(resource["mime"]))??""),action=media?(english?"Play":"播放"):(english?"View":"查看"),open=element(document,"button","cloudig-attachment-open cloudig-resource-preview",action);open.type="button";open.setAttribute("aria-label",`${action} · ${name}`);
        open.addEventListener("click",()=>this.#openFilePreview(resource,id,name));actions.append(open);
      }
      // Read-only example hosts deliberately supply no save capability.
      actions.append(this.#resourceSaveButton(id, name));card.append(actions);
    } else {
      const english = this.#options.language === "en";
      const url = text(resource?.["url"]);
      const link = url && URL.canParse(url) ? new URL(url) : undefined;
      if (link && ["http:", "https:"].includes(link.protocol) && !link.username && !link.password && this.#options.onOpenExternal) {
        const action = english ? "Open original link" : "打开原链接";
        const actions = element(document, "div", "cloudig-file-actions");
        const button = element(document, "button", "cloudig-attachment-open", action);
        button.type = "button";
        button.setAttribute("aria-label", `${action} · ${name}`);
        button.addEventListener("click", () => this.#options.onOpenExternal?.(link.href));
        actions.append(button); card.append(actions);
        return card;
      }
      const header = this.#view?.["header"];
      const profile = isJsonObject(header) ? header["bookmark_profile"] : undefined;
      let hint = english ? "The export lists this file but contains no copy to open." : "这份档案只记录了文件信息，没有可打开的文件。";
      if (profile === "light" && isJsonObject(header)) {
        const modes = header["has_tree_bookmark"] ? (english ? "Full or Tree" : "全量或整树") : (english ? "Full" : "全量");
        hint = english ? `The Light bookmark saved the file information. To include the file, save the conversation again with the ${modes} bookmark.`
          : `轻装书签只保存了文件信息。如需文件，请用${modes}书签重新保存对话。`;
      } else if (resource?.["availability"] === "missing") {
        hint = english ? "The file was unavailable when this conversation was saved. Try opening the original conversation to retrieve it." : "保存对话时未取得这个文件，可以回原对话查看。";
      }
      const disclosure = element(document, "details", "cloudig-file-details");
      const summary = element(document, "summary", "cloudig-attachment");
      const badge = element(document, "span", "cloudig-file-info-badge");
      const icon = element(document, "span", "", "ⓘ");
      icon.setAttribute("aria-hidden", "true");
      badge.append(icon, english ? "File info only" : "仅有文件信息");
      summary.append(...Array.from(card.childNodes), badge);
      disclosure.append(summary, element(document, "p", "cloudig-file-explanation", hint));
      return disclosure;
    }
    return card;
  }

  #skillContext(resource:JsonObject) {
    const opts=this.#options;
    return {
      document:this.#root.ownerDocument, owner:this.#root, signal:this.#abort.signal, language:opts.language??"zh" as const,
      image:(_path:string,alt:string)=>element(this.#root.ownerDocument,"span","",alt),
      richText:(s:string)=>rich(this.#root.ownerDocument,this.#runtime.renderMarkdown(s),"cloudig-rich",true),
      ...(opts.onOpenResource?{save:()=>opts.onOpenResource!(String(resource["id"]))}:{}),
      ...(opts.onOpenExternal && opts.workTrust?.level!=="untrusted" ? {onOpenExternal:opts.onOpenExternal}:{}),
      read:async(signal:AbortSignal)=>{
        if(!opts.resolveResource || resource["availability"]!=="embedded")throw Error("No local document");
        const resolved=await opts.resolveResource(resource,"interactive",signal);
        try {
          const response=await fetch(resolved.url,{signal});
          if(!response.ok)throw Error("Unavailable document");
          return new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await response.arrayBuffer());
        } finally {resolved.release?.();}
      }
    };
  }

  #openFilePreview(resource:JsonObject,id:string,name:string):void {
    if (/^SKILL\.md$/iu.test(name)) { openSkill(this.#skillContext(resource),name); return; }
    const document=this.#root.ownerDocument,entry=name.replace(/[\\/]/gu,"_")||"file",english=this.#options.language==="en";
    const instance=openInteractiveWindow({workTrust:this.#options.workTrust,document,title:name,entry,format:"document",preview:true,theme:this.#theme,themeRoot:this.#root,language:english?"en":"zh",signal:this.#abort.signal,
      ...(this.#options.workRuntime?{frameUrl:this.#options.workRuntime.frameUrl,opaqueOrigin:true}:{}),stateKey:`preview:${String(resource["sha256"]??id)}`,
      readFiles:async signal=>{const resolved=await this.#options.resolveResource!(resource,"interactive",signal);
        try{const response=await fetch(resolved.url,{signal});if(!response.ok)throw new Error("Saved file could not be read");return[{path:entry,mime:text(resource["mime"])??"application/octet-stream",bytes:await response.arrayBuffer()}];}finally{resolved.release?.();}},
      dependencies:(files,signal,format)=>loadInteractiveDependencies(files,signal,this.#options.workRuntime?.dependencies??new URL("/runtime/dependencies/",document.baseURI).href,format)});
    this.#releases.push(instance.close);
  }

  #renderDiagram(block: JsonObject, value: JsonObject, generation: number, ordinal: number): HTMLElement {
    const document = this.#root.ownerDocument;
    const card = element(document, "section", "cloudig-diagram");
    const display = element(document, "div", "cloudig-diagram-display");
    const source = text(value["source"]);
    const format = text(value["format"]) ?? "diagram";
    const writing = format === "writing-block";
    if (writing) card.classList.add("cloudig-writing");
    card.dataset["diagramFormat"] = format;
    display.dataset["scrollRegion"] = "";
    const renderedId = text(value["rendered"]);
    const rendered = renderedId ? resourceMap(block).get(renderedId) : undefined;
    const sourcePanel = source ? element(document, "pre", "cloudig-diagram-source") : undefined;
    if (sourcePanel) {
      sourcePanel.hidden = true;
      sourcePanel.append(element(document, "code", `language-${format}`, source));
    }
    let paint = 0;
    const renderSource = async (): Promise<void> => {
      const revision = ++paint;
      const html = text(value["html"]);
      if (html) {
        display.replaceChildren(this.#renderText({ type: "html", html }, false, resourceMap(block)));
        return;
      }
      if (!source) {
        this.#resourceMetadata(display, "");
        return;
      }
      if (writing) {
        display.replaceChildren(rich(document, this.#runtime.renderMarkdown(source), "cloudig-rich", true));
      } else if (format === "mermaid") {
        try {
          const svg = await this.#runtime.renderMermaid(source, `cloudig-mermaid-${generation}-${ordinal}`, this.#theme);
          if (generation === this.#generation && revision === paint) {
            display.dataset["renderer"] = "local";
            // Mermaid's generated <style> is part of the graphic. Inserting it
            // as page HTML under style-src 'self' silently painted black nodes
            // and filled paths. An SVG image retains its own static stylesheet
            // without granting captured content page-CSS or script authority.
            const image = element(document, "img", "cloudig-resource-image cloudig-mermaid-image");
            image.alt = this.#labels.diagram;
            const xml = new document.defaultView!.DOMParser().parseFromString(svg, "image/svg+xml");
            const graphic = xml.documentElement;
            const viewBox = graphic.getAttribute("viewBox")?.trim().split(/[\s,]+/u).map(Number);
            if (viewBox?.length === 4 && viewBox.every(Number.isFinite) && viewBox[2]! > 0 && viewBox[3]! > 0) {
              // Percentage-only SVGs otherwise acquire a 300px replaced-image
              // default and unreadably shrink long charts. Fit width via CSS,
              // keep the native aspect ratio and let the viewport scroll.
              graphic.setAttribute("width", String(viewBox[2]));
              graphic.setAttribute("height", String(viewBox[3]));
            }
            const standalone = new document.defaultView!.XMLSerializer().serializeToString(xml);
            image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(standalone)}`;
            display.replaceChildren(image);
          }
        } catch {
          if (generation === this.#generation && revision === paint) display.replaceChildren(element(document, "pre", "cloudig-diagram-fallback", source));
        }
      } else display.replaceChildren(element(document, "pre", "cloudig-diagram-fallback", source));
    };
    // A captured HTML/SVG rendering is authoritative.  If materialization
    // fails, keep the source/diagnostic state instead of silently replacing the
    // platform's picture with a newly generated Mermaid chart.  Local Mermaid
    // is only a fallback when the source had no captured rendering at all.
    if (rendered && isJsonObject(value["rendered_themes"])) {
      const themes = value["rendered_themes"], resources = resourceMap(block);
      const native = new Map<string, Promise<Node[]>>();
      const paintNative = async (): Promise<void> => {
        const revision = ++paint, theme = this.#theme === "star-night" ? "dark" : "light";
        const selected = resources.get(String(themes[theme])) ?? rendered;
        const selectedTheme = resources.has(String(themes[theme])) ? theme
          : Object.entries(themes).find(([, id]) => id === renderedId)?.[0] ?? "default";
        const key = String(selected["id"]);
        let pending = native.get(key);
        if (!pending) {
          pending = (async () => {
            const staging = element(document, "div");
            await this.#resolvedImage(staging, selected, "diagram", this.#labels.diagram, generation);
            const img = staging.querySelector("img");
            if (img) {
              img.loading = "eager";
              if (isJsonObject(selected["dimensions"])) for (const field of ["width", "height"] as const)
                if (typeof selected["dimensions"][field] === "number") img.setAttribute(field, String(selected["dimensions"][field]));
              if (img.decode) await img.decode().catch(() => undefined);
            }
            return [...staging.childNodes];
          })();
          native.set(key, pending);
        }
        const nodes = await pending;
        if (generation !== this.#generation || revision !== paint || this.#abort.signal.aborted) return;
        // Retain source-tab state, zoom and the last visible image while a new
        // theme resolves. A slower previous request must not repaint over it.
        const previous = display.querySelector<HTMLElement>("img");
        const image = nodes.find(n => n.nodeName === "IMG") as HTMLElement | undefined;
        if (previous && image && previous !== image) image.style.cssText = previous.style.cssText;
        display.replaceChildren(...nodes);
        display.dataset["nativeTheme"] = selectedTheme;
        display.dataset["nativeResource"] = key;
      };
      void paintNative();
      this.#themeUpdates.add(() => { void paintNative(); });
    }
    else if (rendered) void this.#resolvedImage(display, rendered, "diagram", this.#labels.diagram, generation);
    else void renderSource();
    if (!rendered && !text(value["html"]) && format === "mermaid") this.#themeUpdates.add(() => { void renderSource(); });
    if (sourcePanel) {
      const tabs = element(document, "div", "cloudig-diagram-tabs");
      const imageButton = element(document, "button", "cloudig-diagram-tab is-active", writing ? (/^(?:Diagram|Chart)$/u.test(this.#labels.diagram) ? "Document" : "成品文本") : this.#labels.diagram);
      const sourceButton = element(document, "button", "cloudig-diagram-tab", this.#labels.source);
      imageButton.type = sourceButton.type = "button";
      imageButton.dataset["diagramView"] = "diagram";
      sourceButton.dataset["diagramView"] = "source";
      imageButton.setAttribute("aria-pressed", "true");
      sourceButton.setAttribute("aria-pressed", "false");
      imageButton.addEventListener("click", () => {
        display.hidden = false;
        sourcePanel.hidden = true;
        imageButton.classList.add("is-active");
        sourceButton.classList.remove("is-active");
        imageButton.setAttribute("aria-pressed", "true");
        sourceButton.setAttribute("aria-pressed", "false");
      });
      sourceButton.addEventListener("click", () => {
        display.hidden = true;
        sourcePanel.hidden = false;
        sourceButton.classList.add("is-active");
        imageButton.classList.remove("is-active");
        imageButton.setAttribute("aria-pressed", "false");
        sourceButton.setAttribute("aria-pressed", "true");
      });
      tabs.append(imageButton, sourceButton);
      card.append(tabs);
    }
    const controls = card.querySelector(".cloudig-diagram-tabs") ?? element(document, "div", "cloudig-diagram-tabs");
    if (!controls.parentNode) card.append(controls);
    let zoom = 1;
    let initialWidth = 0;
    if (!writing) for (const [symbol, factor] of [["−", 1 / 1.5], ["＋", 1.5]] as const) {
      const button = element(document, "button", "cloudig-diagram-tab cloudig-diagram-zoom", symbol);
      button.type = "button";
      const english = this.#labels.diagram === "Diagram" || this.#labels.diagram === "Chart";
      button.title = factor > 1 ? (english ? "Zoom in" : "放大图表") : (english ? "Zoom out" : "缩小图表");
      button.setAttribute("aria-label", button.title);
      button.addEventListener("click", () => {
        if (display.hidden) return;
        const graphic = display.querySelector<HTMLElement>("img, svg");
        if (!graphic) return;
        if (zoom === 1) initialWidth = graphic.getBoundingClientRect().width;
        zoom = Math.max(1, Math.min(20, zoom * factor));
        graphic.style.width = zoom === 1 ? "" : `${initialWidth * zoom}px`;
        graphic.style.maxWidth = zoom === 1 ? "" : "none";
        graphic.style.maxHeight = zoom === 1 ? "" : "none";
        graphic.style.flexShrink = "0";
      });
      controls.append(button);
    }
    if (!controls.childNodes.length) controls.remove();
    card.append(display);
    if (sourcePanel) card.append(sourcePanel);
    return card;
  }

  #renderBlock(block: JsonObject, generation: number, ordinal: number, preserveLineBreaks = false): HTMLElement {
    const value = isJsonObject(block["value"]) ? block["value"] : {};
    const type = text(value["type"]);
    const category = text(block["category"]);
    const savedCard = renderSavedDil(this.#root.ownerDocument, value, this.#options.language ?? (this.#root.ownerDocument.documentElement.lang.startsWith("en") ? "en" : "zh"));
    if (savedCard) return savedCard;
    if (!containerDisplay(value) && (category === "reasoning" || category === "tool")) return this.#renderProcess(block, value);
    if (category === "references") return this.#renderReferences(block, value);
    if (["markdown", "text", "code", "math", "html"].includes(type ?? "")) return this.#renderText(value, preserveLineBreaks, resourceMap(block));
    if (type === "image") return this.#renderImage(block, value, generation, preserveLineBreaks);
    if (type === "attachment") return this.#renderAttachment(block, value);
    if (type === "diagram") return this.#renderDiagram(block, value, generation, ordinal);
    if (isDilView(value)) {
      const resources = resourceMap(block), files = Array.isArray(value["files"]) ? value["files"].filter(isJsonObject) : [];
      const document = this.#root.ownerDocument, language = this.#options.language ?? (document.documentElement.lang.startsWith("en") ? "en" : "zh");
      const lookup = (path: string) => resources.get(String(files.find(f => f["path"] === path)?.["resource"]));
      const source = lookup("ui.json"), stateKey = JSON.stringify([this.#view?.["conversation_id"] ?? this.#view?.["archive"], source?.["sha256"] ?? source?.["id"], "dil"]);
      return renderDilView({ workTrust:this.#options.workTrust, document, language, formatTimestamp: this.#options.formatTimestamp, theme: this.#theme, themeRoot:this.#root, signal: this.#abort.signal, stateKey,
        ...(this.#options.workRuntime ? { frameUrl: this.#options.workRuntime.frameUrl, dependenciesUrl: this.#options.workRuntime.dependencies, mapFrameUrl: new URL("map-frame.html", this.#options.workRuntime.frameUrl).href, mapSameOrigin: true } : {}),
        readFile: async (path, signal) => {
          const resource = lookup(path); if (!resource || resource["availability"] !== "embedded" || !this.#options.resolveResource) return;
          const read = async () => { const resolved = await this.#options.resolveResource!(resource, "interactive", signal); try { const response = await fetch(resolved.url, { signal }); if (!response.ok) throw new Error("Saved UI resource could not be read"); return await response.arrayBuffer(); } finally { resolved.release?.(); } };
          const hash = text(resource["sha256"]), bytes = hash ? await readInteractiveAsset(`resource:${hash.toLowerCase()}`, signal, read) : await read();
          return { path, mime: text(resource["mime"]) ?? "application/octet-stream", bytes };
        }, image: (path, alt, tone) => {
          const resource = lookup(path);
          if (tone === "site-icon") {
            const icon = element(document, "span", "cloudig-dil-site-icon");
            if (resource && resource["availability"] === "embedded" && text(resource["mime"])?.startsWith("image/")) {
              void this.#resolvedImage(icon, resource, "image", "", generation, async () => { icon.hidden = true; });
            } else icon.hidden = true;
            return icon;
          }
          const host = element(document, "div", "cloudig-box-image");
          if (resource) void this.#resolvedImage(host, resource, "image", alt, generation).then(async () => {
              if(generation!==this.#generation)return;
              if(tone==="drawing" && resource["mime"]==="image/svg+xml" && resource["availability"]==="embedded"){
                const img=host.querySelector("img");
                if(img)try{const response=await fetch(img.src,{signal:this.#abort.signal});if(response.ok){const xml=await response.text();if(generation===this.#generation)bindCapturedDrawing(img,xml,this.#theme);}}catch{ /* The archived image remains visible. */ }
                return;
              }
              if (tone !== "current") return; const img = host.querySelector("img"); if (!img) return; host.style.maskImage = `url(${JSON.stringify(img.src)})`; host.style.maskSize = "contain"; host.style.maskRepeat = "no-repeat"; host.style.maskPosition = "center"; host.style.backgroundColor = "currentColor"; img.remove(); });
          else void this.#resolvedImage(host, { availability:"metadata_only", ...(/^https?:\/\//iu.test(path) ? {url:path} : {}) }, "image", alt, generation);
          return host;
        }, attachment: (path, title) => this.#renderAttachment(block, { resource: lookup(path)?.["id"] ?? "", ...(title ? { name: title } : {}) }),
        text: value => this.#renderText(value, true, resources), onOpenExternal: url => this.#options.onOpenExternal?.(url)
      }, value, this.#dilContexts);
    }
    if (value["source"]==="chatgpt.com_space_page" && value["format"]==="structured" && isJsonObject(value["data"])) {
      const document=this.#root.ownerDocument,en=this.#options.language==="en";
      const panel=element(document,"details","cloudig-box cloudig-space-page");
      const sections=value["data"]["sections"], files=Array.isArray(value["files"])?value["files"].filter(isJsonObject):[];
      panel.append(element(document,"summary","",en?"Space · Saved page":"Space · 保存时的文稿"));
      let mounted=false;
      panel.addEventListener("toggle",()=>{
        if(!panel.open||mounted||!Array.isArray(sections)||generation!==this.#generation)return;
        mounted=true;
        for(const [index,row] of sections.filter(isJsonObject).entries()){
          if(text(row["markdown"]))panel.append(this.#renderText({type:"markdown",text:row["markdown"]!},true,resourceMap(block)));
          else if(text(row["prefix"])){
            const prefix=String(row["prefix"]);
            const parts=files.filter(f=>String(f["path"]).startsWith(prefix)).map(f=>({...f,path:String(f["path"]).slice(prefix.length)}));
            panel.append(this.#renderBlock({...block,anchor:String(block["anchor"])+"/page/"+index,
              value:{source:"chatgpt.com_visualize",format:"html",type:"box",title:row["title"]??"",data:row["data"]??{},entry:"index.html",files:parts}},generation,index));
          }else if(row["unavailable"])panel.append(element(document,"p","cloudig-box-muted",String(row["unavailable"])+(en?" · Not saved":" · 未保存作品原件")));
        }
      },{signal:this.#abort.signal});
      return panel;
    }
    if (containerDisplay(value) && value["format"] === "structured") {
      const files = Array.isArray(value["files"]) ? value["files"].filter(isJsonObject) : [];
      const resources = resourceMap(block);
      if (value["source"]==="claude.ai_skill_proposal" && isJsonObject(value["data"])) {
        const source=resources.get(String(files.find(file=>file["path"]==="SKILL.md")?.["resource"]));
        if (source) return skillProposal(this.#skillContext(source),value["data"]);
      }
      return renderStructuredBox({ workTrust:this.#options.workTrust, document: this.#root.ownerDocument, language: this.#options.language ?? (this.#root.ownerDocument.documentElement.lang.startsWith("en") ? "en" : "zh"), signal: this.#abort.signal,
        richText: source => rich(this.#root.ownerDocument, this.#runtime.renderMarkdown(source), "cloudig-rich", true),
        ...(this.#options.workRuntime ? { mapFrameUrl: new URL('map-frame.html', this.#options.workRuntime.frameUrl).href, mapSameOrigin: true } : {}),
        image: (path, alt, tone) => {
          const host = element(this.#root.ownerDocument, "div", "cloudig-box-image");
          const file = files.find(f => f["path"] === path), resource = resources.get(String(file?.["resource"]));
          if (resource) void this.#resolvedImage(host, resource, "image", alt, generation).then(() => {
            if (tone !== "current" || generation !== this.#generation) return;
            const image = host.querySelector("img"); if (!image) return;
            host.style.maskImage = `url(${JSON.stringify(image.src)})`;
            host.style.maskSize = "contain"; host.style.maskRepeat = "no-repeat"; host.style.maskPosition = "center";
            host.style.backgroundColor = "currentColor"; image.remove();
          });
          else void this.#resolvedImage(host, { availability:"metadata_only", ...(/^https?:\/\//iu.test(path) ? {url:path} : {}) }, "image", alt, generation);
          return host;
        }, idleVideo: (resource, name) => {
          const asset = resources.get(resource), signal = this.#abort.signal;
          const fallback = () => this.#renderAttachment(block, { resource, name });
          if (!asset || asset["availability"] !== "embedded" || !String(asset["mime"]).startsWith("video/") || !this.#options.resolveResource) return fallback();
          const host = element(this.#root.ownerDocument,"div","cloudig-idle-video");
          const video = host.ownerDocument.createElement("video");
          video.playsInline = true; video.muted = true; video.loop = true; video.autoplay = true;
          video.setAttribute("aria-label",name); host.append(video);
          const failed = () => { if (!signal.aborted && this.#generation === generation) host.replaceChildren(fallback()); };
          video.addEventListener("error", failed, { once:true, signal });
          signal.addEventListener("abort", () => { video.pause(); video.removeAttribute("src"); video.load(); }, { once:true });
          void this.#options.resolveResource(asset,"interactive",signal).then(resolved => {
            if (signal.aborted || generation !== this.#generation) { resolved.release?.(); return; }
            if (resolved.release) this.#releases.push(resolved.release);
            video.src = resolved.url;
          }, failed);
          return host;
        }, file: (resource, name) => this.#renderAttachment(block, { resource, name }), onOpenExternal: url => this.#options.onOpenExternal?.(url)
      }, value);
    }
    if (type === "unknown") {
      const node = element(this.#root.ownerDocument, "div", "cloudig-unknown");
      if (value["kind"] === "muse-widget") {
        node.classList.add("cloudig-widget-absent");
        node.textContent = this.#options.language === "en" ? "The export contains only a widget reference." : "导出包只保留了组件编号，无法还原内容。";
        node.title = text(value["text"]) ?? "";
        return node;
      }
      if (text(value["resource"])) node.append(this.#renderAttachment(block, value));
      if (text(value["text"])) node.append(element(this.#root.ownerDocument, "p", "cloudig-text", text(value["text"])!));
      if (text(value["html"])) node.append(this.#renderText({ type: "html", html: value["html"]! }, false, resourceMap(block)));
      return node;
    }
    if (containerDisplay(value)) {
      const document = this.#root.ownerDocument, entry = text(value["entry"]);
      const host = element(document, "section", "cloudig-box cloudig-window-entry");
      const files = Array.isArray(value["files"]) ? value["files"].filter(isJsonObject) : [], resources = resourceMap(block);
      const language = this.#options.language ?? (document.documentElement.lang.startsWith("en") ? "en" : "zh");
      const visual = usesVisualizeHost(value["source"]) && value["format"] === "html";
      const title = text(value["title"]) ?? (visual ? (language==="en" ? "Visualization" : "可视化") : value["source"]==="muse.ai_html" ? (language==="en" ? "Muse widget" : "Muse 小组件") : entry) ?? String(value["source"]);
      const workFormat = String(value["format"]) as InteractiveFormat;
      const savedView = isJsonObject(value["data"]) ? value["data"] : {};
      const snapshot = value["source"] === "www.doubao.com_renderer" ? text(savedView["snapshot"]) : undefined;
      const workFiles = snapshot ? files.filter(f => f["path"] !== snapshot) : files;
      const inline = inlineWork(value) && !(snapshot && savedView["display_mode"] === "source");
      if (inline && String(value["source"]).startsWith("chat.mistral.ai_")) host.dataset["workFormat"] = workFormat;
      if (visual && inline) host.dataset["visualize"] = savedView["mode"] === "wide" ? "wide" : "inline";
      const readFile = async (path: string, signal: AbortSignal): Promise<InteractiveFile | undefined> => {
        const file = files.find(f => f["path"] === path), resource = resources.get(String(file?.["resource"]));
        if (!resource || resource["availability"] !== "embedded" || !this.#options.resolveResource) {
          if (path === entry) throw new Error(language === "en" ? "This saved file does not contain the work's entry." : "这份档案未包含作品入口文件。");
          if (resource?.["availability"] === "external") return readStandardWorkIcon(resource["url"], path, this.#options.workRuntime?.dependencies ?? new URL("/runtime/dependencies/", document.baseURI).href, signal);
          return;
        }
        const read = async () => {
          const resolved = await this.#options.resolveResource!(resource, "interactive", signal);
          try { const response = await fetch(resolved.url, { signal }); if (!response.ok) throw new Error(language === "en" ? "Could not read the saved work file." : "无法读取已保存的作品文件。"); return await response.arrayBuffer(); }
          finally { resolved.release?.(); }
        };
        const hash = text(resource["sha256"]), bytes = hash && /^[a-f0-9]{64}$/iu.test(hash) ? await readInteractiveAsset(`resource:${hash.toLowerCase()}`, signal, read) : await read();
        const original = isJsonObject(resource["original"]) ? resource["original"] : {}, url = text(original["url"] ?? resource["original_url"]);
        return { path, mime: text(resource["mime"]) ?? "application/octet-stream", bytes, ...(url ? { aliases: [url] } : {}) };
      };
      if (entry && workFormat === "html" && ["chatgpt.com_media", "gemini.google.com_media", "www.doubao.com_media", "kimi.com_media", "grok.com_bot_voice"].includes(String(value["source"]))) {
        const voice=value["source"]==="grok.com_bot_voice";
        const label=voice&&savedView["synthesized"]?(language==="en"?"Synthesized voice memo":"原站合成语音"):voice?(language==="en"?"Voice memo":"语音备忘"):title;
        const player=storedMediaBox({ offlineOnly:this.#options.workTrust?.level==="untrusted", document, language, signal: this.#abort.signal, entry, title: label, readFile,
          openPreview:path=>{const file=files.find(f=>f["path"]===path),id=String(file?.["resource"]),resource=resources.get(id);if(resource&&this.#options.resolveResource)this.#openFilePreview(resource,id,text(resource["name"])??title);},
          resolve: path => files.some(f => f["path"] === path) ? path : undefined, openExternal: url => this.#options.onOpenExternal?.(url) });
        if(voice||value["source"]==="gemini.google.com_media")for(const f of files){
          const id=String(f["resource"]),asset=resources.get(id);
          if(asset&&/^(?:audio|video)\//u.test(String(asset["mime"]))&&asset["availability"]==="embedded"&&this.#options.onOpenResource){
            const actions=element(document,"div","cloudig-media-actions");
            actions.append(this.#resourceSaveButton(id,text(asset["name"])??label));player.append(actions);
          }
        }
        return player;
      }
      const data = isJsonObject(value["data"]) ? value["data"] : {};
      const icons = Array.isArray(data["icons"]) ? data["icons"].filter(isJsonObject).flatMap(icon => typeof icon["name"] === "string" && typeof icon["path"] === "string" ? [{ name: icon["name"], path: icon["path"] }] : []) : [];
      if (!inline) {
        const summary = element(document, "div", "cloudig-work-summary"), info = element(document, "div", "cloudig-file-info");
        // The runnable/read-view entry is an implementation detail, not the
        // name/type of a user's exported workbook or presentation.
        const expected = /_(?:slides|presentation)$/u.test(String(value["source"])) ? /\.pptx$/iu : /_spreadsheet$/u.test(String(value["source"])) ? /\.xlsx$/iu : undefined;
        const originals = expected ? files.filter(f => expected.test(String(f["path"]))) : [];
        const primary = originals.length === 1 ? originals[0] : files.find(f => f["path"] === entry);
        const primaryPath = text(primary?.["path"]), originalType = primaryPath?.split(".").at(-1)?.toUpperCase();
        info.append(element(document, "h3", "cloudig-box-heading cloudig-work-title", title));
        if (primaryPath && primaryPath !== title && !primaryPath.startsWith("__cloudig_")) info.append(element(document, "p", "cloudig-work-description", primaryPath));
        info.append(element(document, "span", "cloudig-file-meta", [originals.length === 1 ? originalType : workFormat.toUpperCase(), workFiles.length > 1 ? `${workFiles.length} ${language === "en" ? "files" : "个文件"}` : ""].filter(Boolean).join(" · ")));
        if (value["source"]==="muse.ai_space_build_completed" && savedView["server_backed"])
          info.append(element(document, "p", "cloudig-work-description", language==="en" ? "Saved view. Live changes require Muse." : "显示保存时的内容，在线修改请前往 Muse。"));
        summary.append(resourceIcon(document, resourceKind(primaryPath ?? "", "")), info); host.append(summary);
      }
      if (entry && ["html", "react", "svg", "document", "slides", "design", "design-system"].includes(workFormat)) {
        const launch = () => {
          if (generation !== this.#generation || this.#abort.signal.aborted) return;
          let release: (() => void) | undefined;
          const instance = openInteractiveWindow({workTrust:this.#options.workTrust, document, title, entry, format: workFormat, theme: this.#theme, themeRoot:this.#root, language, signal: this.#abort.signal,
            ...(this.#options.workRuntime ? { frameUrl: this.#options.workRuntime.frameUrl, opaqueOrigin: true } : {}),
            source: String(value["source"]), data, icons, ...(inline ? { inlineParent: host } : {}),
            ...(workFormat==="document"&&workFiles.length===1&&/\.(?:md|markdown)$/iu.test(entry)
              ? {renderPaper:(source:string)=>rich(document,this.#runtime.renderMarkdown(source),"cloudig-rich cloudig-paper",true)} : {}),
            onClose: () => { if (release) { const at = this.#releases.indexOf(release); if (at >= 0) this.#releases.splice(at, 1); } },
            stateKey: JSON.stringify([this.#view?.["conversation_id"] ?? this.#view?.["archive"], block["anchor"], value["source"], files.map(f => [f["path"], resources.get(String(f["resource"]))?.["sha256"] ?? f["resource"]])]),
            readFiles: async signal => {
              const output = await mapInteractiveAssets(workFiles, signal, file => readFile(String(file["path"]), signal));
              return output.filter((file): file is InteractiveFile => file !== undefined);
            },
            dependencies: (files, signal, format) => loadInteractiveDependencies(files, signal, this.#options.workRuntime?.dependencies ?? new URL("/runtime/dependencies/", document.baseURI).href, format, String(value["source"]))
          }); release = instance.close; this.#releases.push(release);
        };
        if (inline) launch();
        else {
          const open = element(document, "button", "cloudig-box-button cloudig-box-primary cloudig-work-open", language === "en" ? "Open" : "打开"); open.type = "button";
          open.addEventListener("click", launch); host.append(open);
          const preview = resources.get(String(value["preview"]));
          if (snapshot) {
            const button = element(document, "button", "cloudig-work-preview"); button.type = "button";
            button.setAttribute("aria-label", open.textContent + " · " + title); button.addEventListener("click", launch);
            host.insertBefore(button, open);
            const signal = this.#abort.signal;
            void readFile(snapshot, signal).then(file => {
              if (!file || signal.aborted || generation !== this.#generation) { button.remove(); return; }
              button.append(workSnapshot(document, file.bytes, title, savedView["height"]));
            }).catch(() => button.remove());
          } else if (preview) {
            const previewButton = element(document, "button", "cloudig-work-preview"); previewButton.type = "button"; previewButton.title = title;
            previewButton.setAttribute("aria-label", `${language === "en" ? "Preview" : "预览"}：${title}`); previewButton.addEventListener("click", launch);
            host.insertBefore(previewButton, open);
            void this.#resolvedImage(previewButton, preview, "image", title, generation).then(() => {
              const image = previewButton.querySelector("img"); if (!image || generation !== this.#generation) return;
              const fit = () => { if (image.naturalWidth) image.style.maxWidth = `min(100%, ${image.naturalWidth}px)`; };
              if (image.complete) fit(); else image.addEventListener("load", fit, { once: true });
            });
          }
        }
      }
      // Inline glyph/source files are implementation inputs, not extra cards.
      // They remain available without filling the conversation with icon rows.
      const attachments = element(document, "details", "cloudig-box-files");
      attachments.append(element(document, "summary", "", `${language === "en" ? "Files" : "文件"} (${workFiles.length})`));
      for (const file of workFiles) attachments.append(this.#renderAttachment(block, { resource: file["resource"]!, name: file["path"]! }));
      if (workFiles.length) host.append(attachments);
      return host;
    }
    return element(this.#root.ownerDocument, "div", "cloudig-unknown");
  }

  #appendMarks(target: HTMLElement, raw: JsonObject[string] | undefined): void {
    if (!Array.isArray(raw) || !raw.length) return;
    const doc=target.ownerDocument, en=this.#options.language==="en";
    const strip=element(doc,"div","cloudig-source-marks");
    for (const mark of raw.filter(isJsonObject)) {
      const symbol=text(mark["value"]) ?? (mark["kind"]==="like" ? "👍" : "👎");
      const authors=Array.isArray(mark["authors"])?mark["authors"].filter(isJsonObject):[];
      const lines=authors.map(a=>{
        const role=a["role"]==="assistant" ? (en?"Assistant":"智能") : a["role"]==="user" ? (en?"User":"用户") : text(a["role"]);
        const when=text(a["created_at"]);
        return [text(a["name"])??role,when&&(this.#options.formatTimestamp?.(when)??when)].filter(Boolean).join(" · ");
      }).filter(Boolean);
      const count=Number(mark["count"]??authors.length);
      const pill=element(doc,"span","cloudig-source-mark",symbol+" "+count);
      if (lines.length<count) lines.push(en?"Not all authors are recorded":"原记录未列出全部标记者");
      if (lines.length) { pill.title=lines.join("\n"); pill.setAttribute("aria-label",pill.textContent+" · "+lines.join(", ")); pill.tabIndex=0; }
      strip.append(pill);
    }
    target.append(strip);
  }

  #appendLinks(body: HTMLElement, message: JsonObject, tail = false): void {
    const en = this.#options.language === "en";
    const follow = (key: string | undefined, label: string, excerpt?: string, relation?: string) => {
      const item = element(body.ownerDocument,"button","cloudig-message-link",label);
      item.type = "button";
      if (relation) item.dataset["relation"] = relation;
      if (excerpt?.trim()) {
        const words = element(body.ownerDocument,"span","cloudig-message-excerpt",key ? excerpt.replace(/\s+/gu," ").trim() : excerpt);
        item.append(words);
        if (!key) item.classList.add("cloudig-saved-quote");
      }
      if (key && this.#options.onFollowMessage) item.addEventListener("click",()=>this.#options.onFollowMessage!(key));
      else item.disabled = true;
      if (tail) item.classList.add("cloudig-child-count");
      body.append(item);
    };
    if (tail) {
      const count = Number(message["discussion_count"]);
      if (message["first_child"] && count) follow(text(message["first_child"]),
        en ? "↳ " + count + (count === 1 ? " related message" : " related messages") : "↳ " + count + " 条关联消息");
      return;
    }
    const inside = text(message["inside"]), original = text(message["included_id"]);
    const refs = Array.isArray(message["refs"]) ? message["refs"].filter(isJsonObject) : [];
    if (inside && message["discussion_start"] && !refs.some(r => r["id"] === inside)) {
      const parent = isJsonObject(message["parent_preview"]) ? message["parent_preview"] : {};
      follow(parent["missing"] ? undefined : inside, "↳ " + (text(parent["name"]) ?? (en ? "Parent message" : "上文")), text(parent["excerpt"]));
    }
    if (original) {
      const source = isJsonObject(message["original_preview"]) ? message["original_preview"] : {};
      follow(original, en ? "↗ Original message" : "↗ 原消息", text(source["excerpt"]));
    }
    for (const ref of refs) {
      // A transport ID without a local target or captured quote offers no
      // readable context and no possible navigation. Keep it in the record.
      if (ref["missing"] && !text(ref["excerpt"])) continue;
      const who = text(ref["name"]) ?? (en ? "original message" : "原消息");
      follow(ref["missing"] ? undefined : text(ref["id"]), (en ? "↩ Reply to " : "↩ 回复 ") + who, text(ref["excerpt"]), text(ref["kind"]));
    }
  }

  #renderMessage(message: JsonObject, generation: number, summaryOwner?: ReturnType<typeof details>): HTMLElement {
    const document = this.#root.ownerDocument;
    const party = isJsonObject(message["party"]) ? message["party"] : {};
    const role = text(party["role"]) ?? "other";
    const original = Array.isArray(message["blocks"]) ? message["blocks"].filter(isJsonObject) : [];
    const blocks = role==="assistant" && original.some(b=>b["respondent"]) ? original.flatMap(submittedTurns) : original;
    const blockParty = (block: JsonObject): JsonObject | undefined => {
      const value = isJsonObject(block["value"]) ? block["value"] : {};
      const author = value["party"];
      return isJsonObject(author) && (author["role"] === "system" || author["role"] === "user") && author["role"] !== role ? author : undefined;
    };
    if (role !== "system" && blocks.some(blockParty)) {
      // One canonical message/branch anchor, several independent visual nodes.
      // Never wrap a platform message in the user's speech bubble or change
      // stored message IDs to achieve a reading layout.
      const envelope = element(document, "section", "cloudig-message-envelope");
      const anchor = text(message["anchor"]) ?? `message-${String(message["source_index"])}`;
      envelope.id = anchor;
      envelope.dataset["role"] = role;
      let run: JsonObject[] = [], runParty = party, part = 0;
      const flush = () => {
        if (!run.length) return;
        const segment: JsonObject = { ...message, anchor: `${anchor}-part-${++part}`, party: runParty, blocks: run };
        if (part>1) for(const k of ["marks","refs","inside","included_id","first_child","discussion_count"])delete segment[k];
        if (runParty !== party || part > 1) {
          for (const k of ["model","timestamp","request_mode","branch_controls","assistant_continuation","process_continuation"]) delete segment[k];
        }
        envelope.append(this.#renderMessage(segment, generation)); run = [];
      };
      for (const [index, block] of blocks.entries()) {
        const nextParty = blockParty(block) ?? party;
        if (nextParty["role"] !== runParty["role"] || nextParty["name"] !== runParty["name"]) flush();
        runParty = nextParty;
        run.push({ ...block, anchor: text(block["anchor"]) ?? `${anchor}-process-${index + 1}` });
      }
      flush(); return envelope;
    }
    const article = element(document, "article", `cloudig-message cloudig-message-${role}`);
    const continuation = role === 'assistant' && message['assistant_continuation'] === true;
    const processContinuation = message['process_continuation'] === true;
    if (continuation) article.dataset['assistantContinuation'] = 'true';
    if (processContinuation) article.dataset['processContinuation'] = 'true';
    article.id = text(message["anchor"]) ?? `message-${String(message["source_index"])}`;
    article.dataset["role"] = role;
    const header = element(document, "header", "cloudig-message-header");
    const identity = element(document, "button", "cloudig-message-identity");
    identity.type = "button";
    if (role === "system" || role === "tool") {
      identity.disabled = true;
      identity.title = text(party["name"]) ?? (role === "system" ? this.#labels.systemParty : this.#labels.toolParty);
    } else identity.addEventListener("click", () => this.#options.onEditIdentity?.(role));
    if (!continuation && !processContinuation && (party["avatar"] || role === "tool" || role === "system")) {
      this.#appendAvatar(identity, party, generation, false);
    }
    const fallbackName = role === "system"
      ? this.#labels.systemParty
      : role === "tool"
        ? this.#labels.toolParty
        : this.#labels.otherParty;
    const heading = element(document, "span", "cloudig-message-heading");
    heading.append(element(document, "span", "cloudig-message-name", role === "system" ? fallbackName : text(party["name"]) ?? fallbackName));
    identity.append(heading);
    if (!continuation && !processContinuation) header.append(identity);
    const meta = element(document, "div", "cloudig-message-meta");
    if (text(message["timestamp"])) {
      const rawTimestamp = text(message["timestamp"])!;
      const timestamp = element(
        document,
        "time",
        "cloudig-message-time",
        this.#options.formatTimestamp?.(rawTimestamp) ?? rawTimestamp
      );
      timestamp.dateTime = rawTimestamp;
      meta.append(timestamp);
    }
    if (text(message["model"])) meta.append(element(document, "span", "cloudig-model-tag", text(message["model"])!));
    if (role === "assistant" && text(message["request_mode"])) meta.append(element(document, "span", "cloudig-message-time cloudig-request-mode",
      (this.#options.language === "en" ? "Mode · " : "模式 · ") + String(message["request_mode"])));
    if (meta.childElementCount > 0) {
      // The name and source time are one caption beside the avatar. A second
      // article grid row placed the time below the entire avatar and inflated
      // the heading; long names must instead grow this caption naturally.
      if (!continuation && !processContinuation && !summaryOwner) heading.append(meta);
      else header.append(meta);
    }
    if (header.childElementCount > 0) article.append(header);
    const body = element(document, "div", "cloudig-message-content");
    this.#appendLinks(body,message);
    if (message["inside"]) {
      article.classList.add("cloudig-child-message");
      article.style.setProperty("--discussion-level",String(Math.min(3,Number(message["level"])||1)));
    }
    // Derived navigation over canonical calls in this message only. No stored
    // presentation protocol, platform-name switch, copied code or execution.
    const analysisCalls = new Set(blocks.flatMap(block => {
      const v = isJsonObject(block["value"]) ? block["value"] : {};
      return v["type"] === "tool" && v["kind"] === "call" && text(v["call"]) && /^python(?:\.|$)/u.test(text(v["name"]) ?? "") ? [String(v["call"])] : [];
    }));
    const deliveries:{name:string;node:HTMLElement}[]=[];
    const paths = new Map<string, { name:string; node:HTMLElement } | null>();
    const localPath = (file: JsonObject | undefined) => {
      const url = isJsonObject(file?.["original"]) ? text(file["original"]["url"]) : undefined;
      return url?.startsWith("sandbox:/") ? url.slice(8) : undefined;
    };
    const hasPaths = role === "assistant" && blocks.some(b => isJsonObject(b["value"]) && b["value"]["type"] === "attachment" &&
      localPath(resourceMap(b).get(String(b["value"]["resource"]))));
    const analysisNodes = new Map<string, HTMLElement[]>();
    let processRun: Array<{ node: HTMLElement; block: JsonObject }> = [];
    const flushProcess = () => {
      if (!processRun.length) return;
      if (processRun.length > 1 && processRun.some(item => item.node.tagName === "DETAILS")) {
        const contextOnly = processRun.every(item => isJsonObject(item.block["value"]) && isClaudeContext(item.block["value"]));
        const timedStatus = processRun.find(item => { const v=isJsonObject(item.block["value"])?item.block["value"]:{};return v["type"]==="status"&&typeof v["duration"]==="number"&&typeof v["title"]==="string"&&!v["text"]&&!(Array.isArray(v["content"])&&v["content"].length); });
        const groupTitle = timedStatus ? timedStatus.node.textContent ?? String((timedStatus.block["value"] as JsonObject)["title"]) : contextOnly ? (this.#options.language === "en" ? "Claude platform context" : "Claude 平台上下文") : this.#labels.processGroup ?? this.#labels.toolActivity;
        const count = processRun.reduce((total, item) => total + Number(item.node.dataset["summaryCount"] ?? 1), 0);
        const group = details(document, `cloudig-process-group${contextOnly ? " cloudig-platform-context-group" : ""}`, `${groupTitle} · ${count}`, processRun.every(item => item.block["collapsed"] === true));
        group.body.append(...processRun.map(item => item.node)); body.append(group.root);
        this.#defer(group, () => { for (const sequence of group.body.querySelectorAll<HTMLDetailsElement>(".cloudig-summary-sequence,.cloudig-tool-image")) sequence.open = true; });
      } else body.append(...processRun.map(item => item.node));
      processRun = [];
    };
    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index]!;
      const value = isJsonObject(block["value"]) ? block["value"] : {};
      const prev=blocks[index-1]?.["value"];
      // Legacy Work archives emitted a second, display-only receipt for a list
      // already preserved as a tool call. Keep standalone or richer evidence.
      if(value["source"]==="chat.mistral.ai_schedule"&&isJsonObject(value["data"])&&value["data"]["operation"]==="list"&&
         Object.keys(value["data"]).every(k=>k==="operation"||k==="outcome")&&isJsonObject(prev)&&prev["type"]==="tool"&&
         (prev["name"]==="scheduled_tasks_list"||prev["recipient"]==="scheduled_tasks_list"||prev["recipient"]==="tool:scheduled_tasks_list"||prev["title"]==="scheduled_tasks_list"))continue;
      if(value["type"]==="attachment" && isJsonObject(prev) && prev["source"]==="gemini.google.com_media" &&
          Array.isArray(prev["files"]) && prev["files"].some(f=>isJsonObject(f)&&f["resource"]===value["resource"]&&String(f["path"]).startsWith("media/")) &&
          resourceMap(block).get(String(value["resource"]))?.["availability"]==="embedded")continue;
      if (summaryOwner && isSummaryView(block)) {
        const entry = this.#summaryEntry(block, summaryOwner); entry.id = text(block["anchor"]) ?? `${article.id}-process-${index + 1}`;
        entry.dataset["category"] = "reasoning"; body.append(entry); continue;
      }
      if (isSummaryView(block)) {
        let end = index + 1;
        while (end < blocks.length && isSummaryView(blocks[end]!) && sameSummarySpeaker(value, blocks[end]!["value"] as JsonObject)) end++;
        if (end > index + 1) {
          const sequence = this.#summarySequence(blocks.slice(index, end));
          sequence.id = text(block["anchor"]) ?? `${article.id}-process-${index + 1}`; sequence.dataset["category"] = "reasoning";
          processRun.push({ node: sequence, block }); index = end - 1; continue;
        }
      }
      const next = blocks[index + 1];
      const nextValue = next && isJsonObject(next["value"]) ? next["value"] : undefined;
      const imageName = text(value["alt"]) ?? resourceMap(block).get(String(value["resource"]))?.["name"];
      const attachmentName = next && nextValue ? resourceMap(next).get(String(nextValue["resource"]))?.["name"] : undefined;
      // A cover describes the immediately following attachment. Its glyph and
      // previews are presentation only. Keep all actions on the original file.
      if (value["source"] === "muse.ai_file_cover" && isJsonObject(value["data"])
        && next && nextValue?.["type"] === "attachment" && text(value["data"]["name"])
        && [nextValue["text"],attachmentName].includes(value["data"]["name"])) {
        const card = this.#renderAttachment(next,nextValue);
        const cover = this.#renderBlock(block,generation,index+1,false);
        const icon = cover.querySelector(".cloudig-muse-icon");
        const file = card.querySelector(".cloudig-file-icon");
        if (icon && file) file.replaceWith(icon);
        if (cover.childElementCount) {
          const face = card.matches(".cloudig-attachment") ? card : card.querySelector(".cloudig-attachment");
          (face ?? card).append(cover);
        }
        flushProcess();
        card.dataset["category"]="content";
        body.append(card);
        index++;
        continue;
      }
      if (value["type"] === "image" && value["purpose"] === "attachment-thumbnail"
        && nextValue?.["type"] === "attachment" && imageName && imageName === attachmentName) {
        const card = this.#renderAttachment(next!, nextValue);
        flushProcess();
        card.querySelector(".cloudig-file-icon")?.replaceWith(this.#renderImage(block, value, generation));
        card.dataset["category"] = "content";
        body.append(card);
        index += 1;
        continue;
      }
      const rendered = hasPaths && value["type"]==="markdown" && text(value["text"])?.includes("sandbox:")
        ? rich(document,this.#runtime.renderMarkdown(String(value["text"]),false,true),"cloudig-rich",true)
        : this.#renderBlock(block, generation, index + 1, role === "user");
      if(value["type"]==="attachment"){
        const file=resourceMap(block).get(String(value["resource"]));
        if(file){
          const item = {name:text(file["name"])??"",node:rendered};
          deliveries.push(item);
          const key=localPath(file);
          if(key)paths.set(key,paths.has(key)?null:item);
        }
      }
      // The source can include a missing-image slot in the prose and the
      // corresponding resource immediately after it. Keep its original position.
      if (value["type"] === "html" && next && nextValue?.["type"] === "image") {
        const file = resourceMap(next).get(String(nextValue["resource"]));
        if (file?.["availability"] === "missing" && text(file["name"])) {
          const slots = [...rendered.querySelectorAll(".image-fallback")].filter(n =>
            !n.childElementCount && n.textContent?.trim() === file["name"]);
          if (slots.length === 1) {
            slots[0]!.replaceWith(this.#renderImage(next, nextValue, generation, role === "user"));
            index++;
          }
        }
      }
      // Some HTML exports carry the same quote twice: a leading local link
      // and a structured reply. Only remove a proven copy of that exact link.
      if (value["type"] === "html" && Array.isArray(message["refs"])) {
        const link = rendered.firstElementChild;
        if (link?.matches("a.cg-quote[href^='#cg-']")) {
          const id = link.getAttribute("href")!.slice("#cg-".length);
          const snippet = link.textContent?.replace(/\s+/gu," ").trim();
          if (snippet && message["refs"].filter(isJsonObject).some(ref=>ref["id"]===id &&
              text(ref["excerpt"])?.replace(/\s+/gu," ").trim().startsWith(snippet))) {
            link.remove();
            if (!rendered.childElementCount && !rendered.textContent?.trim()) continue;
          }
        }
      }
      const category = text(block["category"]) ?? "content";
      rendered.dataset["category"] = category;
      const display = containerDisplay(value);
      if (display) rendered.dataset["contentDisplay"] = display;
      if (category !== "content") rendered.id = text(block["anchor"]) ?? `${article.id}-process-${index + 1}`;
      const call = text(value["call"]);
      if (value["type"] === "tool" && call && analysisCalls.has(call)) analysisNodes.set(call, [...analysisNodes.get(call) ?? [], rendered]);
      if (!containerDisplay(value) && ["reasoning", "tool", "references"].includes(category) && !rendered.classList.contains("cloudig-schedule")) processRun.push({ node: rendered, block });
      else { flushProcess(); body.append(rendered); }
    }
    flushProcess();
    if (role === "assistant" && blocks.some(b => b["category"] === "content") && analysisNodes.size) {
      const actions = element(document, "nav", "cloudig-analysis-actions");
      actions.setAttribute("aria-label", this.#options.language === "en" ? "Analysis" : "分析");
      for (const [index, nodes] of [...analysisNodes.values()].entries()) {
        const button = element(document, "button", "cloudig-analysis-open", `${this.#options.language === "en" ? "View analysis" : "查看分析"}${analysisNodes.size > 1 ? ` ${index + 1}` : ""} · Python`);
        button.type = "button"; button.setAttribute("aria-controls", nodes.map(node => node.id).join(" "));
        button.addEventListener("click", () => {
          for (const node of nodes) {
            const parents: HTMLElement[] = [];
            for (let parent: HTMLElement | null = node; parent && parent !== article; parent = parent.parentElement) parents.unshift(parent);
            for (const parent of parents) if (parent.tagName === "DETAILS") {
              (parent as HTMLDetailsElement).open = true;
              parent.dispatchEvent(new document.defaultView!.Event("toggle"));
            }
          }
          const target = nodes[0]!; target.tabIndex = -1; target.focus({ preventScroll: true });
          target.scrollIntoView?.({ block: "center", behavior: "auto" });
        });
        actions.append(button);
      }
      body.append(actions);
    }
    if (message["inside"] || message["has_children"] || message["included_id"]) article.dataset["discussionBreak"]="true";
    const style=this.#chatStyle;
    if (style && !processContinuation && !summaryOwner && (role === "user" || role === "assistant")) {
      const roles=style["bubble_roles"];
      const bubble=Array.isArray(roles) && roles.includes(role);
      if (!bubble) article.classList.add("cloudig-unboxed");
      else {
        const header=this.#view?.["header"];
        const declared=isJsonObject(header) && isJsonObject(header["style"]);
        // Timeline users already have a full-width shell. Legacy Muse
        // records retain their independent cards until a style is declared.
        if (style["message_alignment"]==="duet" || role==="assistant" || (!declared && this.#museChat))
          groupSpeech(body, this.#museChat, declared);
      }
    }
    // A local path in Markdown is never a navigation target. A complete
    // manifest within this reply can point to the corresponding saved card.
    if(hasPaths)for(const part of body.querySelectorAll<HTMLElement>(".cloudig-rich [data-cloudig-delivery]")){
      let file;
      try { file = paths.get(decodeURIComponent(part.dataset["cloudigDelivery"]!)); } catch { /* malformed path */ }
      if (!file || part.closest("pre,code,button,a[href]")) { part.replaceWith(...Array.from(part.childNodes)); continue; }
      const jump=element(document,"button","cloudig-delivery-jump");
      jump.type="button";
      if(part.textContent?.trim())jump.append(...Array.from(part.childNodes));else jump.textContent=file.name;
      const target=file.node;
      const action=target.querySelector<HTMLButtonElement>(".cloudig-resource-preview:not(:disabled),.cloudig-resource-save:not(:disabled)");
      jump.title=action?.getAttribute("aria-label") ?? (this.#options.language==="en"?"Go to file":"定位到文件");
      jump.addEventListener("click",()=>{
        if(action){action.click();return;}
        if(target.tagName==="DETAILS")(target as HTMLDetailsElement).open=true;
        target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView?.({block:"center"});
      });
      part.replaceWith(jump);
    }
    if(!hasPaths && deliveries.length>1)for(const table of body.querySelectorAll(".cloudig-rich table")){
      const cells=Array.from(table.querySelectorAll("td")).filter(td=>td.childElementCount===0 && sandboxCell(td.textContent??""));
      const files=downloadInventory(cells.map(td=>td.textContent??""),deliveries,f=>f.name);
      if(!files)continue;
      cells.forEach((td,index)=>{
        const file=files[index]!;
        const jump=element(document,"button","cloudig-delivery-jump",file.name);
        jump.type="button";
        jump.title=this.#options.language==="en"?"Go to file":"定位到文件";
        jump.addEventListener("click",()=>{
          file.node.tabIndex=-1;
          file.node.focus({preventScroll:true});
          file.node.scrollIntoView({block:"center"});
        });
        td.replaceChildren(jump);
      });
    }
    if (message["first_child"]) this.#appendLinks(body,message,true);
    article.append(body);
    this.#appendMarks(article,message["marks"]);
    return article;
  }

  get #chatStyle(): JsonObject | undefined {
    const header=this.#view?.["header"];
    if (!isJsonObject(header)) return;
    if (isJsonObject(header["style"])) return header["style"];
    return this.#museChat ? {message_alignment:"timeline",bubble_roles:["user","assistant"]} : undefined;
  }

  get #museChat(): boolean {
    const header = this.#view?.["header"];
    return isJsonObject(header) && header["platform"] === "muse";
  }

  #appendMessages(list: Element, messages: JsonObject[], generation: number): void {
    const processCategories = new Set(["reasoning", "reasoning_summary", "tool", "references", "status", "search", "citations"]);
    const processOnly = (message: JsonObject): boolean => {
      if (message["marks"] || message["refs"] || message["discussion_start"] || message["included_id"] || message["has_children"]) return false;
      if (Array.isArray(message["branch_controls"]) && message["branch_controls"].length) return false;
      const party = isJsonObject(message["party"]) ? message["party"] : {};
      const role = text(party["role"]);
      const blocks = Array.isArray(message["blocks"]) ? message["blocks"].filter(isJsonObject) : [];
      if (!blocks.length) return false;
      // System and tool records are transport/process material by definition;
      // even a lone record must be folded so it cannot become a full-height
      // article between two authored turns.
      if (role === "system" || role === "tool") return !blocks.some(b=>isJsonObject(b["value"])&&b["value"]["type"]==="box");
      if (role !== "assistant" || text(message["summary_sequence"])) return false;
      const categories = blocks.map(block => {
        const value = isJsonObject(block["value"]) ? block["value"] : {};
        return text(block["category"]) ?? text(value["type"]);
      });
      return categories.length > 0
        && categories.some(category => processCategories.has(String(category)))
        && categories.every(category => processCategories.has(String(category)));
    };
    for (let index = 0; index < messages.length; index += 1) {
      const sourceMessage = messages[index]!;
      if (processOnly(sourceMessage)) {
        let end = index + 1;
        while (end < messages.length && messages[end]!["inside"]===sourceMessage["inside"] && processOnly(messages[end]!)) end += 1;
        if (end > index + 1 || !loneReasoningLabel(sourceMessage)) {
          this.#summaryTail = undefined;
          const processMessages = messages.slice(index, end);
          const expanded = processMessages.some(source => (Array.isArray(source["blocks"]) ? source["blocks"].filter(isJsonObject) : []).some(block => block["collapsed"] === false));
          const group = details(this.#root.ownerDocument, "cloudig-process cloudig-process-group cloudig-tool-message-group", `${this.#labels.processGroup ?? this.#labels.toolActivity} · ${end - index}`, !expanded);
          if (this.#museChat && processMessages.length === 1 && isJsonObject(sourceMessage["party"]) && sourceMessage["party"]["role"] === "system") {
            const blocks = sourceMessage["blocks"];
            const status = Array.isArray(blocks) && blocks.length === 1 && isJsonObject(blocks[0]) ? blocks[0]["value"] : undefined;
            if (isJsonObject(status) && status["type"] === "status" && text(status["title"])) {
              group.root.querySelector(".cloudig-fold-label")!.textContent = String(status["title"]);
            }
          }
          const axisRow = element(this.#root.ownerDocument, "section", "cloudig-process-axis-row");
          if(sourceMessage["inside"])axisRow.classList.add("cloudig-child-message");
          this.#appendProcessIdentity(group.root, processMessages, generation, axisRow);
          for (let offset = index; offset < end; offset += 1) {
            const source = messages[offset]!;
            // The group heading is the only visible identity for process
            // material. Do not repeat an avatar/header for the first item
            // either; that was the reason Codex tool runs still filled the
            // screen after the old multi-item-only fold.
            const message = { ...source, assistant_continuation: false, process_continuation: true };
            group.body.append(this.#renderMessage(message, generation));
          }
          axisRow.append(group.root);
          list.append(axisRow);
          index = end - 1;
          continue;
        }
      }
      // Search previews and offset opens may start in the middle of a run.
      // Keep a heading when its preceding process is outside this rendered list.
      const message = sourceMessage['assistant_continuation'] === true && !list.childElementCount
        ? { ...sourceMessage, assistant_continuation: false } : sourceMessage;
      const key = text(message["summary_sequence"]), blocks = Array.isArray(message["blocks"]) ? message["blocks"].filter(isJsonObject) : [];
      if (!key || !blocks.length || !blocks.every(isSummaryView) || Array.isArray(message["branch_controls"])) {
        this.#summaryTail = undefined;
        const article = this.#renderMessage(message, generation);
        if (this.#museChat || this.#chatStyle?.["message_alignment"] === "duet") chatHeading(list,article,this.#options.language === "en");
        list.append(article);
        continue;
      }
      if (this.#summaryTail?.key !== key) {
        const wrapper = element(this.#root.ownerDocument, "section", "cloudig-summary-messages");
        const group = details(this.#root.ownerDocument, "cloudig-process cloudig-reasoning cloudig-summary-sequence cloudig-summary-message-fold", "", blocks.every(b => b["collapsed"] === true));
        const article = this.#renderMessage(message, generation, group); article.classList.add("cloudig-summary-message");
        const header = article.querySelector(":scope > .cloudig-message-header"); if (header) wrapper.append(header);
        group.body.append(article); wrapper.append(group.root); list.append(wrapper);
        this.#summaryTail = { key, group, count: blocks.length };
      } else {
        const article = this.#renderMessage(message, generation, this.#summaryTail.group); article.classList.add("cloudig-summary-message");
        this.#summaryTail.group.body.append(article); this.#summaryTail.count += blocks.length;
      }
      this.#summaryTail.group.root.querySelector(":scope > summary > .cloudig-fold-label")!.textContent = `${this.#labels.reasoningSummary ?? this.#labels.reasoning} · ${this.#summaryTail.count}`;
    }
  }

  #workspace(files: JsonObject[]): HTMLElement {
    const doc = this.#root.ownerDocument, en = this.#options.language === "en";
    const section = element(doc, "section", "cloudig-workspace");
    section.append(element(doc, "p", "cloudig-workspace-note", en
      ? "Muse combines main and side chats in this export. Messages appear in export order."
      : "Muse 官方导出将主聊与旁聊合在一起。以下按原导出顺序显示。"));
    if (!files.length) return section;
    const root = details(doc, "cloudig-workspace-root", (en ? "Workspace files" : "工作区文件") + " · " + files.length, true);
    this.#defer(root, () => {
      const folders = new Map<string, HTMLElement>();
      for (const file of files) {
        const original = file["original"];
        if (!isJsonObject(original) || typeof original["name"] !== "string") continue;
        const parts = original["name"].split("/").slice(1,-1);
        let parent = root.body, path = "";
        for (const part of parts) {
          path += "/" + part;
          let folder = folders.get(path);
          if (!folder) {
            const group = details(doc,"cloudig-workspace-folder",part,true);
            folder = group.body;
            folders.set(path,folder);
            parent.append(group.root);
          }
          parent = folder;
        }
        const card = this.#renderAttachment({resources:[file]}, {resource:file["id"]!});
        card.title = original["name"];
        parent.append(card);
      }
    });
    section.append(root.root);
    return section;
  }

  render(view: JsonObject): void {
    this.#release();
    this.#generation += 1;
    const generation = this.#generation;
    this.#root.classList.add("cloudig-conversation-renderer");
    this.#root.dataset["theme"] = this.#theme;
    this.#view = view;
    const list = element(this.#root.ownerDocument, "div", "cloudig-message-list");
    const style=this.#chatStyle;
    if (style?.["message_alignment"] === "duet") {
      list.classList.add("cloudig-muse-chat","cloudig-duet");
      // The source palette stays in the archive. Reader uses the same
      // platform and theme as a regular conversation, including on theme changes.
    } else if (!isJsonObject(isJsonObject(view["header"]) ? view["header"]["style"] : undefined) && this.#museChat) {
      list.classList.add("cloudig-muse-chat");
    } else if (Array.isArray(style?.["bubble_roles"]) && style["bubble_roles"].includes("assistant")) {
      list.classList.add("cloudig-timeline-speech");
    }
    const messages = Array.isArray(view["messages"]) ? view["messages"].filter((entry): entry is JsonObject => isJsonObject(entry)) : [];
    if(isJsonObject(view["header"]))this.#appendMarks(list,view["header"]["marks"]);
    this.#appendMessages(list, messages, generation);
    this.#root.replaceChildren(list);
    if (Array.isArray(view["workspace_files"])) this.#root.prepend(this.#workspace(view["workspace_files"].filter(isJsonObject)));
    if (Array.isArray(view["conversation_art"])) {
      const doc = this.#root.ownerDocument, en = this.#options.language === "en";
      const strip = element(doc, "div", "cloudig-conversation-art");
      for (const asset of view["conversation_art"].filter(isJsonObject)) {
        const label = text(asset["caption"]) || (en ? "Channel" : "频道");
        const frames = asset["frames"];
        if (!isJsonObject(frames)) {
          strip.append(this.#renderImage({ resources: [asset] }, { resource: asset["id"]!, alt: label }, generation),
            element(doc, "span", "", label));
          continue;
        }
        const title = en ? "Animation frames" : "动作图集";
        const album = details(doc, "cloudig-portrait-album", title, true);
        const thumbnail = element(doc, "span", "cloudig-portrait-thumb");
        void this.#resolvedImage(thumbnail, asset, "image", label, generation);
        album.root.querySelector("summary")!.prepend(thumbnail, element(doc, "span", "cloudig-portrait-title", label));
        this.#defer(album, () => album.body.append(
          this.#renderImage({ resources: [frames] }, { resource: frames["id"]!, alt: title }, generation, true)
        ));
        strip.append(album.root);
      }
      this.#root.prepend(strip);
    }
    const images = Array.isArray(view['conversation_images']) ? view['conversation_images'].filter(isJsonObject) : [];
    if (images.length) {
      const en = this.#options.language === 'en';
      const gallery = details(this.#root.ownerDocument, 'cloudig-conversation-images', `${en ? 'Conversation images' : '对话附图'} · ${images.length}`, true);
      this.#defer(gallery, () => {
        gallery.body.append(element(this.#root.ownerDocument, 'p', 'cloudig-conversation-images-note', en
          ? 'Images saved with this conversation without an available message location.' : '随本篇保存、但无法定位到原消息的图片。'));
        const grid = element(this.#root.ownerDocument, 'div', 'cloudig-conversation-images-grid');
        for (const resource of images) grid.append(this.#renderImage({ resources: [resource] }, { resource: resource['id']!, ...(text(resource['name']) ? { caption: resource['name']! } : {}) }, generation));
        gallery.body.append(grid);
      });
      this.#root.prepend(gallery.root);
    }
  }

  append(view: JsonObject): void {
    if (!this.#view) { this.render(view); return; }
    const messages = Array.isArray(view["messages"]) ? view["messages"].filter((entry): entry is JsonObject => isJsonObject(entry)) : [];
    const list = this.#root.querySelector(".cloudig-message-list")!;
    this.#appendMessages(list, messages, this.#generation);
    this.#view = { ...this.#view, messages: [...this.#view["messages"] as JsonValue[], ...messages] };
  }

  destroy(): void {
    this.#generation += 1;
    this.#release();
    if (!this.#options.runtime) this.#runtime.dispose?.();
    this.#root.removeEventListener("click", this.#handleClick);
    this.#view = undefined;
    this.#root.replaceChildren();
  }
}

export function createConversationRenderer(options: ConversationRendererOptions): ConversationRenderer {
  return new ConversationRenderer(options);
}
