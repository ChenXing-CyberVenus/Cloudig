import katex from "katex";
import "katex/contrib/mhchem";
import MarkdownIt from "markdown-it";
import type { MarkdownIt as MarkdownItInstance } from "markdown-it";
import texmath from "markdown-it-texmath";
import footnote from "markdown-it-footnote";
import hljs from "highlight.js";
import { osisInlineDollarRanges, type InlineDollarRange } from "./dollar-boundaries.mjs";

export type RendererTheme = "dawn" | "star-night";

export type OfflineContentRuntime = Readonly<{
  renderMarkdown(source: string, preserveLineBreaks?: boolean, deliveries?: boolean): string;
  highlightCode?(source: string, language?: string): string;
  renderMath(source: string, display: boolean): string;
  renderMermaid(source: string, id: string, theme: RendererTheme): Promise<string>;
  dispose?(): void;
}>;

function externalHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

let noteScope = 0;

// Parse inert typography as tokens. Never enable arbitrary HTML in Markdown:
// code spans/fences, escaped delimiters and literal tags with attributes stay text.
function readingMarkup(md: MarkdownItInstance): void {
  md.inline.ruler.before("html_inline", "cloudig_typography", (state, silent) => {
    if (state.src[state.pos] !== "<") return false;
    const tag = /^<(\/?)(sup|sub|mark|kbd|ins|del|u|s|small)>|^<br\s*\/?>/iu.exec(state.src.slice(state.pos, state.pos + 16));
    if (!tag || state.pos + tag[0].length > state.posMax) return false;
    if (!silent) {
      const token = state.push("html_inline", "", 0);
      token.content = tag[2] ? "<" + tag[1] + tag[2].toLowerCase() + ">" : "<br>";
    }
    state.pos += tag[0].length;
    return true;
  });

  // Delimiters may share one line with the summary and body, or surround
  // ordinary Markdown blocks. Emit ONLY known tags, parse the text as Markdown.
  md.block.ruler.before("html_block", "cloudig_disclosure", (state, start, _end, silent) => {
    if (state.sCount[start]! - state.blkIndent >= 4) return false;
    const pos = state.bMarks[start]! + state.tShift[start]!;
    if (state.src[pos] !== "<") return false;
    const line = state.src.slice(pos, state.eMarks[start]).trim();
    if (!/^<(?:details(?:\s+open)?|summary|\/details)>/iu.test(line)) return false;
    const open = /^<details(\s+open)?>/iu.exec(line);
    let body = line.slice(open?.[0].length ?? 0).trim();
    const close = /<\/details>$/iu.test(body);
    if (close) body = body.slice(0, -10).trim();
    const heading = /^<summary>(.*?)<\/summary>/iu.exec(body);
    if (!open && !heading && body) return false;
    if (silent) return true;
    const inline = (content: string) => {
      const t = state.push("inline", "", 0);
      t.content = content; t.children = []; t.map = [start, start + 1];
    };
    if (open) {
      const token = state.push("details_open", "details", 1);
      if (open[1]) token.attrSet("open","open");
    }
    if (heading) {
      state.push("summary_open", "summary", 1);
      inline(heading[1]!);
      state.push("summary_close", "summary", -1);
      body = body.slice(heading[0].length).trim();
    }
    if (body) {
      state.push("paragraph_open", "p", 1);
      inline(body);
      state.push("paragraph_close", "p", -1);
    }
    if (close) state.push("details_close", "details", -1);
    state.line = start + 1;
    return true;
  }, { alt:["paragraph"] });

  // An article can contain many independent [^1] notes, including on append.
  md.core.ruler.before("block", "cloudig_note_scope", state => {
    if (state.src.includes("[^") || state.src.includes("^[")) state.env['docId'] = "note" + (++noteScope);
  });
  // A standalone note definition can survive a split at a diagram. The
  // plugin normally discards unused definitions. Keep the original lines.
  md.core.ruler.before("footnote_tail", "cloudig_unpaired_notes", state => {
    const refs = (state.env['footnotes'] as {refs?:Record<string,number>} | undefined)?.refs;
    if (!refs) return;
    let unpaired = false;
    state.tokens = state.tokens.filter((t, i) => {
      if (t.type === "footnote_reference_close" && unpaired) {
        unpaired = false;
        return false;
      }
      const key = t.meta?.["label"];
      if (t.type !== "footnote_reference_open" || typeof key !== "string" || refs[":" + key] !== -1) return true;
      unpaired = true;
      const label = new state.Token("text", "", 0);
      label.content = "[^" + key + "]: ";
      const line = state.tokens[i + 2];
      if (state.tokens[i + 1]?.type === "paragraph_open" && line?.type === "inline" && line.children) {
        line.children.unshift(label);
        return false;
      }
      t.type = "text"; t.content = label.content;
      return true;
    });
  });
}

export function createMarkdownRenderer(options: Readonly<{ localResources?: boolean; deliveries?: boolean }> = {}): MarkdownItInstance {
  const markdown = new MarkdownIt({
    html: false,
    linkify: true,
    breaks: false,
    typographer: false,
    highlight: highlightCode
  });
  const validMarkdownLink = markdown.validateLink;
  markdown.use(footnote);
  if (!options.localResources) readingMarkup(markdown);
  const delivery = (value: string) => options.deliveries && /^sandbox:\/(?!\/)/u.test(value);
  markdown.validateLink = value => !!delivery(value) || externalHttpUrl(value) || options.localResources === true && validMarkdownLink(value) && !/^[a-z][a-z\d+.-]*:/iu.test(value);
  markdown.renderer.rules["softbreak"] = (_tokens, _index, _options, env) => env?.["preserveLineBreaks"] ? "<br>\n" : "\n";
  markdown.use(texmath, {
    engine: katex,
    delimiters: ["dollars", "brackets", "beg_end"],
    katexOptions: {
      displayMode: false,
      output: "htmlAndMathml",
      throwOnError: false,
      strict: "ignore",
      trust: false
    }
  });
  // texmath registers dollars first, then brackets; replace only the first
  // single-dollar rule. Explicit brackets, $$ blocks and environments retain
  // their established renderer. Never rewrite the source into placeholders.
  const dollarRanges = new WeakMap<object, ReadonlyMap<number, InlineDollarRange>>();
  markdown.inline.ruler.at("math_inline", (state, silent) => {
    if (state.src[state.pos] !== "$") return false;
    let ranges = dollarRanges.get(state);
    if (!ranges) { ranges = new Map(osisInlineDollarRanges(state.src).map(range => [range.start, range])); dollarRanges.set(state, ranges); }
    const range = ranges.get(state.pos);
    if (!range || range.end > state.posMax) return false;
    if (!silent) { const token = state.push("math_inline", "math", 0); token.content = range.tex; token.markup = "$"; }
    state.pos = range.end;
    return true;
  });
  const original = markdown.renderer.rules["link_open"];
  markdown.renderer.rules["link_open"] = (tokens, index, options, env, renderer) => {
    const token = tokens[index]!;
    const href = String(token.attrGet("href") ?? "");
    // A source path never becomes a browser URL. The message renderer binds
    // these inert tokens only to an unambiguous attachment in the same reply.
    if (delivery(href)) return '<a data-cloudig-delivery="' + markdown.utils.escapeHtml(href.slice(8)) + '">';
    if (externalHttpUrl(String(token.attrGet("href") ?? ""))) {
      token.attrSet("rel", "noopener noreferrer");
      token.attrSet("data-cloudig-external", "true");
    }
    return original ? original(tokens, index, options, env, renderer) : renderer.renderToken(tokens, index, options);
  };
  // Embedded image bytes use canonical resource blocks. A URL still present in
  // Markdown is only a source reference, not an offline image: keep its exact
  // position, alt and title as a readable link, just like the exported HTML.
  if (!options.localResources) markdown.renderer.rules["image"] = (tokens, index, options, env, renderer) => {
    const token = tokens[index]!;
    const url = String(token.attrGet("src") ?? "");
    const alt = renderer.renderInlineAsText(token.children ?? [], options, env);
    const title = String(token.attrGet("title") ?? "");
    const escape = markdown.utils.escapeHtml;
    if (delivery(url)) return '<span data-cloudig-delivery="' + escape(url.slice(8)) + '">' + escape(alt) + '</span>';
    return `<a class="cloudig-external-resource" href="${escape(url)}" data-cloudig-external="true" rel="noopener noreferrer"${title ? ` title="${escape(title)}"` : ""}>${escape(alt || url)}</a>`;
  };
  // Task markers belong to the first paragraph of a list item, not arbitrary
  // bracket text. Work on parsed tokens so code, escaped markers, links and
  // nested lists keep their own meaning. This displays the archived state;
  // it is not an edit to the source document or a live form submission.
  markdown.core.ruler.after("inline", "cloudig_task_list", state => {
    for (let i = 2; i < state.tokens.length; i++) {
      const inline = state.tokens[i]!, paragraph = state.tokens[i - 1]!, item = state.tokens[i - 2]!;
      if (inline.type !== "inline" || paragraph.type !== "paragraph_open" || item.type !== "list_item_open") continue;
      const marker = /^\[([ xX])\](?:[ \t]+|\n|$)/u.exec(inline.content), first = inline.children?.[0];
      if (!marker || first?.type !== "text" || !first.content.startsWith(marker[0].trimEnd())) continue;
      const checked = marker[1] !== " ";
      first.content = first.content.slice(Math.min(marker[0].length, first.content.length));
      // A newline can be a separate softbreak token; the checkbox already
      // provides the separation before the first line of task content.
      if (!first.content && inline.children?.[1]?.type === "softbreak") inline.children.splice(1, 1);
      item.attrJoin("class", "cloudig-task-item");
      const checkbox = new state.Token("html_inline", "", 0);
      checkbox.content = `<input class="cloudig-task-check" type="checkbox" disabled${checked ? " checked" : ""} aria-label="${markdown.utils.escapeHtml(inline.content.slice(marker[0].length))}">`;
      inline.children!.unshift(checkbox);
    }
  });
  return markdown;
}

function highlightCode(source: string, language = ""): string {
  // No language guessing over large archives. Unsupported/very large blocks
  // keep every character, without paying an unbounded highlighting cost.
  if (language && source.length <= 250_000 && hljs.getLanguage(language)) {
    try { return hljs.highlight(source, { language, ignoreIllegals: true }).value; } catch { /* Literal code remains readable. */ }
  }
  return source.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function createOfflineContentRuntime(): OfflineContentRuntime {
  const markdown = createMarkdownRenderer();
  let withFiles: MarkdownItInstance | undefined;
  let mermaidQueue: Promise<unknown> = Promise.resolve();
  let disposed = false;
  let frame: HTMLIFrameElement | undefined;
  let frameReady: Promise<HTMLIFrameElement> | undefined;
  let rejectFrame: ((reason: Error) => void) | undefined;
  let frameTimer: ReturnType<typeof setTimeout> | undefined;
  const layoutFrame = (): Promise<HTMLIFrameElement> => frameReady ??= new Promise((resolve, reject) => {
    rejectFrame = reject;
    frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true"); frame.tabIndex = -1;
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    frame.style.cssText = "position:fixed;left:-20000px;top:0;width:1200px;height:1000px;opacity:0;pointer-events:none;border:0";
    frameTimer = setTimeout(() => reject(new Error("Offline diagram layout did not load")), 15000);
    frame.addEventListener("load", () => { clearTimeout(frameTimer); resolve(frame!); }, { once: true });
    frame.addEventListener("error", () => { clearTimeout(frameTimer); reject(new Error("Offline diagram layout failed")); }, { once: true });
    frame.src = new URL("/runtime/mermaid-frame.html", document.baseURI).href;
    document.body.append(frame);
  });
  return {
    renderMarkdown: (source, preserveLineBreaks = false, deliveries = false) =>
      (deliveries && source.includes("sandbox:") ? withFiles ??= createMarkdownRenderer({deliveries:true}) : markdown).render(source, { preserveLineBreaks }),
    highlightCode,
    renderMath: (source, display) => katex.renderToString(source, {
      displayMode: display,
      output: "htmlAndMathml",
      throwOnError: false,
      strict: "ignore",
      trust: false
    }),
    renderMermaid: (source, id, theme) => {
      const task = mermaidQueue.then(async () => {
        if (disposed) throw new Error("Diagram layout disposed");
        const owner = await layoutFrame();
        const runtime = owner.contentWindow as (Window & { cloudigRenderMermaid?: (source: string, id: string, theme: RendererTheme) => Promise<string> }) | null;
        if (!runtime?.cloudigRenderMermaid) throw new Error("Offline diagram layout is unavailable");
        return runtime.cloudigRenderMermaid(source, id, theme);
      });
      mermaidQueue = task.catch(() => undefined);
      return task;
    },
    dispose: () => { disposed = true; clearTimeout(frameTimer); rejectFrame?.(new Error("Diagram layout disposed")); frame?.remove(); frame = undefined; frameReady = undefined; }
  };
}
