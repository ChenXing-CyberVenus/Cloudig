import { DisabledLibrary } from "./interactive-dependencies.mts";
import { INTERACTIVE_LIMITS, INTERACTIVE_PROTOCOL, readInteractiveState, saveInteractiveState, type InteractiveFile, type InteractivePackage, type InteractiveFormat, type InteractiveBindings } from "./interactive-protocol.mts";
import { interactiveScrollCss, interactiveScrollFallback } from "./interactive-scroll.mts";
import { bindWorkWindowLayout, readWorkSize, type WorkSize } from "./work-window-layout.mts";
import type { JsonObject } from "../../../core/contracts/types.mts";
import { workDocuments } from "./work-documents.mts";
import { previewKind } from "./file-preview-policy.mts";
import { followReaderTheme } from "./reader-theme.mts";
import { MissingWorkComponents } from "./interactive-dependencies.mts";

export type WorkTrust = Readonly<{
  level:"trusted"|"standard"|"untrusted";
  isolated?:boolean;
  badge:()=>HTMLElement;
  manage?:(missing?:string,id?:string)=>Promise<boolean>;
  request:(title:string,signal:AbortSignal)=>Promise<boolean>;
}>;
export type InteractiveWindowOptions = Readonly<{
  workTrust?: WorkTrust | undefined;
  document: Document;
  title: string;
  entry: string;
  format?: InteractiveFormat;
  source?: string;
  preview?: boolean;
  /** Reader's inert Markdown renderer. Never hands the document to the work runtime. */
  renderPaper?: (source:string)=>HTMLElement;
  data?: JsonObject;
  icons?: readonly Readonly<{ name: string; path: string }>[];
  inlineParent?: HTMLElement;
  /** Inside a scrolling work window the host owns overflow, not a second 640px viewport. */
  flowHeight?: boolean;
  stateKey: string;
  theme: "dawn" | "star-night";
  themeRoot?: HTMLElement;
  language: "zh" | "en";
  signal: AbortSignal;
  readFiles: (signal: AbortSignal) => Promise<readonly InteractiveFile[]>;
  dependencies?: (files: readonly InteractiveFile[], signal: AbortSignal, format:InteractiveFormat) => Promise<{ files: readonly InteractiveFile[]; fontCss?: string; temporary?:MissingWorkComponents }>;
  frameUrl?: string;
  /** Website runtime: sandbox the static wrapper into an opaque origin. */
  opaqueOrigin?: boolean;
  onClose?: () => void;
  bindings?: Readonly<{ snapshot: () => InteractiveBindings; subscribe: (update: () => void) => () => void; invoke: (name: string, args: unknown[]) => void }>;
}>;

/** One work, one disposable sandbox. Windows start on demand; light Boxes
 * start when visible. Enlargement retains the same iframe and live state. */
export function openInteractiveWindow(options: InteractiveWindowOptions): { close: () => void; element: HTMLDialogElement } {
  const { document } = options, host = document.defaultView!;
  const say = (zh: string, en: string) => options.language === "en" ? en : zh;
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text?: string) => {
    const n = document.createElement(tag); n.className = cls; if (text !== undefined) n.textContent = text; return n;
  };
  const dialog = node("dialog", "cloudig-conversation-renderer cloudig-interactive-window"); dialog.dataset["theme"] = options.theme;
  let frameOrigin="*";
  let expanded = !options.inlineParent, collapsed = false, observer: IntersectionObserver | undefined;
  const observeVisibility=!!options.inlineParent&&!options.bindings&&!options.preview;
  let first=true,visible=true,resting=false,requestId=0;
  let releaseTimer:ReturnType<typeof setTimeout>|undefined;
  if (options.inlineParent) dialog.classList.add("cloudig-interactive-box");
  const title = node("h2", "", options.title), header = node("header", "cloudig-interactive-header"), toolbar = node("div", "cloudig-interactive-toolbar"); title.title=options.title;
  const closeButton = node("button", "cloudig-interactive-close", "×"); closeButton.type = "button"; closeButton.title = say("关闭作品", "Close work"); closeButton.setAttribute("aria-label", closeButton.title);
  const body = node("div", "cloudig-interactive-body"), status = node("p", "cloudig-interactive-status", say("正在打开作品…", "Opening work…")); status.setAttribute("role", "status");
  // The conversation already owns the file badge. An enlarged inline work
  // keeps its frame and gains a separate header control only while modal.
  let modalBadge: HTMLElement | undefined;
  const showModal = () => {
    if (options.workTrust) header.prepend(modalBadge ??= options.workTrust.badge());
    dialog.showModal();
  };
  header.append(title, toolbar, closeButton); body.append(status); dialog.append(header, body);
  const sizing=bindWorkWindowLayout(dialog,header,body);
  let closed = false, frame: HTMLIFrameElement | undefined, token = "", timeout: ReturnType<typeof setTimeout> | undefined;
  let showingSource = false, runtimeState: "loading" | "ready" | "failed" = "loading";
  let sourceView: HTMLPreElement | undefined, workSize: WorkSize | undefined;
  let currentTheme = options.theme;
  const untheme = followReaderTheme(options.themeRoot ?? options.inlineParent, options.theme, theme => {
    currentTheme = theme; dialog.dataset["theme"] = theme;
    frame?.contentWindow?.postMessage({ protocol: INTERACTIVE_PROTOCOL, token, kind: "theme", theme, scrollCss:interactiveScrollFallback(interactiveScrollCss(document)) }, frameOrigin);
  });
  let runAbort = new AbortController(), packageFiles: readonly InteractiveFile[] = [], fontCss: string | undefined;
  let started = 0;
  let activeEntry=options.entry, activeFormat=options.format??"html", documents:ReturnType<typeof workDocuments>=[];
  const stateKey=()=>activeEntry===options.entry?options.stateKey:`${options.stateKey}\u0000${activeEntry}`;
  const button = (label: string, action: () => void) => { const b = node("button", "cloudig-interactive-button", label); b.type = "button"; b.addEventListener("click", action); toolbar.append(b); return b; };
  const problem = (message: string) => { runtimeState = "failed"; status.hidden = showingSource; status.textContent = message; if (!showingSource) dialog.dataset["state"] = "failed"; clearTimeout(timeout); };
  const manage=(missing?:string,id?:string)=>{
    const open=options.workTrust?.manage;
    if(!open||options.workTrust?.level==="untrusted")return;
    const link=node("button","cloudig-interactive-button cloudig-library-link",missing?.startsWith("https://")?say("添加此依赖","Add this library"):say("管理作品依赖","Manage libraries"));
    link.type="button";status.append(link);
    link.addEventListener("click",async()=>{
      if(await open(missing,id)&&!closed&&!runAbort.signal.aborted)await start(true);
    });
  };
  function cancelReclaim(){
    clearTimeout(releaseTimer);releaseTimer=undefined;requestId++;
  }
  function offscreen(){
    return observeVisibility && !expanded && !visible && !showingSource && !closed && !collapsed;
  }
  function syncVisibility(){
    cancelReclaim();
    if(!observeVisibility||!frame||runtimeState!=="ready")return;
    frame.contentWindow?.postMessage({protocol:INTERACTIVE_PROTOCOL,token,kind:"visibility",detail:!offscreen()&&!showingSource},frameOrigin);
    if(!offscreen())return;
    const current=requestId;
    releaseTimer=setTimeout(()=>{
      if(current!==requestId||!offscreen()||document.activeElement===frame)return;
      frame?.contentWindow?.postMessage({protocol:INTERACTIVE_PROTOCOL,token,kind:"reclaim",detail:current},frameOrigin);
    },INTERACTIVE_LIMITS.offscreenGraceMs);
  }
  const relay = (event: MessageEvent) => {
    if (closed || !frame || event.source !== frame.contentWindow || event.origin !== (frameOrigin==="*"?"null":frameOrigin) || event.data?.protocol !== INTERACTIVE_PROTOCOL || event.data?.token !== token) return;
    const { kind, detail } = event.data;
    if (kind === "ready") {
      const payload: InteractivePackage = { protocol: INTERACTIVE_PROTOCOL, token, entry: activeEntry, format: activeFormat, files: packageFiles, state: readInteractiveState(stateKey()), theme: currentTheme, language: options.language, scrollCss: interactiveScrollCss(document),
        ...(observeVisibility?{observeVisibility:true}:{}), ...(options.preview ? { preview: true } : {}), ...(options.data?{data:options.data}:{}), ...(documents.length?{documents:documents.map(item=>item.path)}:{}),
        ...(options.source ? { source: options.source } : {}), ...(options.icons ? { icons: options.icons } : {}), ...(fontCss ? { fontCss } : {}), ...(options.bindings ? { bindings: options.bindings.snapshot() } : {}) };
      frame.contentWindow!.postMessage({ protocol: INTERACTIVE_PROTOCOL, token, kind: "mount", detail: payload }, frameOrigin);
    } else if(kind==="reclaimable" && detail===requestId && offscreen() && frame!==document.activeElement && runtimeState==="ready") {
      stop();resting=true;dialog.dataset["state"]="resting";
    } else if (kind === "loaded") { clearTimeout(timeout); if (runtimeState !== "failed") { runtimeState = "ready"; status.hidden = true;
      // The iframe owns its running copy. Only the source tab still needs the entry.
      packageFiles=packageFiles.filter(item=>item.path===activeEntry);fontCss=undefined;
      syncVisibility(); if (!showingSource) dialog.dataset["state"] = "ready"; dialog.dataset["loadMs"] = String(Math.round(host.performance.now() - started)); } }
    else if (kind === "resize") {
      const measured=readWorkSize(detail);if(!measured)return;
      if (showingSource) return;
      workSize = measured;
      sizing.update(measured);
      if(options.inlineParent&&!expanded&&!options.flowHeight){
        // Let ordinary inline works follow their measured content. Keep fixed
        // viewport programs and very long documents independently scrollable.
        if(measured.layout==="flow"&&measured.height<=Math.max(900,host.innerHeight*1.6))
          dialog.dataset["flowHeight"]="true";
        else delete dialog.dataset["flowHeight"];
      }
      if(options.inlineParent&&!expanded&&measured.layout==="flow"){
        dialog.style.setProperty("--cloudig-inline-height", `${Math.max(INTERACTIVE_LIMITS.inlineMinimumHeight, measured.height)}px`);
      }
    } else if (kind === "state") {
      try { saveInteractiveState(stateKey(), detail); }
      catch { problem(say("本次运行的作品进度空间已满；原对话未改动。", "Session progress storage is full; the original conversation is unchanged.")); }
    } else if(kind==="document"&&typeof detail==="string"){
      const selected=documents.find(item=>item.path===detail);if(!selected)return;
      chooseDocument(selected.path);
    } else if (kind === "binding" && options.bindings && detail && typeof detail === "object" && typeof detail.name === "string" && Array.isArray(detail.args)) {
      if (options.bindings.snapshot().callbacks.includes(detail.name)) options.bindings.invoke(detail.name, detail.args);
    } else if (kind === "state-full") problem(say("这份作品的临时进度已达上限。", "This work has reached the session progress limit."));
    else if (kind === "runtime-diagnostic") {
      // A saved author's exception is console evidence, not Cloudig UI prose
      // and not a failed mount. Keep interacting with the loaded work.
      dialog.dataset["runtimeDiagnostic"] = typeof detail === "string" ? detail.slice(0, INTERACTIVE_LIMITS.errorMessageCharacters) : "Saved work error";
    }
    else if (kind === "error") {
      const message = typeof detail === "string" ? detail.slice(0, INTERACTIVE_LIMITS.errorMessageCharacters) : say("运行失败", "Could not run");
      const missing = /(?:React work dependency|Dependency) is not bundled: (.+)/iu.exec(message)?.[1];
      if (missing) {
        problem(say("作品缺少一项依赖","This work needs a library"));
        const address=node("code","cloudig-library-reference",missing);
        address.title=missing;status.append(address);
        manage(missing);
      }
      else problem(`${say("无法打开作品", "Could not open work")}: ${message}`);
    }
  };
  host.addEventListener("message", relay);
  const unbind = options.bindings?.subscribe(() => { if (!closed && frame) frame.contentWindow?.postMessage({ protocol: INTERACTIVE_PROTOCOL, token, kind: "bindings", detail: options.bindings!.snapshot() }, frameOrigin); });
  let paperSize:ResizeObserver|undefined;
  const stop = (keepSource=false) => {
    paperSize?.disconnect();paperSize=undefined;
    cancelReclaim();clearTimeout(timeout);runAbort.abort();frame?.remove();frame=undefined;
    packageFiles=keepSource?packageFiles.filter(item=>item.path===activeEntry):[];fontCss=undefined;
  };
  const close = () => {
    if (closed) return; closed = true; observer?.disconnect(); sizing.close(); stop(); host.removeEventListener("message", relay); options.signal.removeEventListener("abort", close);
    unbind?.(); untheme(); packageFiles = []; dialog.close?.(); dialog.remove(); options.onClose?.();
  };
  let save: HTMLButtonElement|undefined;
  const showRestriction = (isolated: boolean) => {
    const controls = node("span", "cloudig-restriction-actions");
    const why = node("button", "cloudig-interactive-button", say("已限制运行", "Run blocked"));
    why.type = "button";
    why.dataset["workRestriction"] = "";
    why.setAttribute("aria-expanded", "false");
    why.title = say("查看限制原因", "Why is this blocked?");
    const reason = node("span", "cloudig-restriction-reason", isolated
      ? say("当前目录已隔离。作品不能运行代码或联网。", "This folder is isolated. Code and network access are blocked.")
      : say("此文件已设为“不信任”。作品不能运行代码或联网。", "This file is untrusted. Code and network access are blocked."));
    reason.hidden = true;
    why.addEventListener("click", () => {
      reason.hidden = !reason.hidden;
      why.setAttribute("aria-expanded", String(!reason.hidden));
      why.title = reason.hidden ? say("查看限制原因", "Why is this blocked?") : say("收起原因", "Hide reason");
      sizing.refresh();
    });
    const source = node("button", "cloudig-interactive-button", say("查看源码", "View source"));
    source.type = "button";
    source.dataset["workSource"] = "";
    source.addEventListener("click", () => sourceButton.click());
    controls.append(why, source);
    status.replaceChildren(controls, reason);
    sizing.refresh();
  };
  let permitted=false;
  const start = async (manual=false) => {
    first=false;resting=false;collapsed=false;body.hidden=false;
    if (options.inlineParent && !expanded) { closeButton.title = say("收起作品", "Collapse work"); closeButton.setAttribute("aria-label", closeButton.title); }
    stop(); runAbort = new AbortController(); const signal = runAbort.signal;
    showingSource = false; runtimeState = "loading"; sourceView = undefined; workSize = undefined;
    delete dialog.dataset["runtimeDiagnostic"]; save?.remove(); save=undefined;
    started = host.performance.now();
    status.hidden = false; status.textContent = say("正在打开作品…", "Opening work…"); body.replaceChildren(status); dialog.dataset["state"] = "loading";
    sizing.refresh();
    try {
      const originals = await options.readFiles(signal); if (closed || signal.aborted) return;
      const preview=options.preview?originals.find(f=>f.path===options.entry):undefined;
      sourceButton.hidden=!!preview&&["pptx","xlsx","docx","pdf","png","jpg","jpeg","webp","avif","bmp","gif","audio","video","glb"].includes(previewKind(preview.path,preview.mime)??"");
      documents=workDocuments(options.data,originals.map(file=>file.path),options.language==="en");
      documentSelect.replaceChildren(); documentSelect.hidden=documents.length===0;
      for(const choice of [{path:options.entry,title:say("本次保存", "Saved work")},...documents]){const option=document.createElement("option");option.value=choice.path;option.textContent=choice.title;documentSelect.append(option);}documentSelect.value=activeEntry;
      dialog.dataset["readMs"] = String(Math.round(host.performance.now() - started));
      packageFiles = originals;
      if(options.renderPaper&&activeFormat==="document"&&originals.length===1&&originals[0]?.path===activeEntry&&
          /\.(?:md|markdown)$/iu.test(activeEntry)&&!options.bindings&&!documents.length){
        // A standalone draft is text. Do not start scripts, an iframe, or component resolution,
        // including for a trusted file. Attachments and multi-file applications keep their own paths.
        const paper=options.renderPaper(new TextDecoder().decode(originals[0].bytes));
        const clip=node("div","cloudig-paper-clip");
        clip.dataset["scrollRegion"]="";
        clip.append(paper);
        const toggle=node("button","cloudig-paper-toggle");
        toggle.type="button";
        const expand=(full:boolean)=>{
          clip.classList.toggle("is-full",full);
          toggle.setAttribute("aria-expanded",String(full));
          toggle.textContent=full?say("收起正文","Show less"):say("展开全文","Read full text");
        };
        expand(false);
        toggle.addEventListener("click",()=>{
          const wasFull=clip.classList.contains("is-full");
          expand(!wasFull);
          if(wasFull&&header.getBoundingClientRect().top<0)header.scrollIntoView({block:"center"});
        });
        body.replaceChildren(clip,toggle);
        runtimeState="ready"; dialog.dataset["state"]="ready";
        const measure=()=>{
          const height=paper.offsetHeight;
          toggle.hidden=height<=400;
          clip.classList.toggle("is-long",!toggle.hidden);
          workSize={layout:"flow",height};
          sizing.update(workSize);
        };
        measure();
        if(host.ResizeObserver){paperSize=new host.ResizeObserver(measure);paperSize.observe(paper)}
        return;
      }
      const policy=options.workTrust;
      // Use only the effective level supplied by the host. A folder's
      // isolation takes priority over an underlying file grant.
      if (policy && !options.preview && policy.level !== "trusted" && !permitted) {
        packageFiles=originals.filter(item=>item.path===activeEntry);
        dialog.dataset["state"]="paused";
        if (policy.level === "untrusted") { showRestriction(!!policy.isolated); return; }
        status.textContent=say("这件作品需要运行代码。确认来源可靠后再运行。","This work runs code from the file. Start it only if you trust the source.");
        const run=node("button","cloudig-interactive-button",say("运行作品","Run work"));
        run.type="button";run.dataset["workRun"]="";
        run.addEventListener("click",()=>void start(true));
        status.append(run);sizing.refresh();
        if(!manual)return;
        run.disabled=true;
        permitted=await policy.request(title.textContent??options.title,signal);
        run.disabled=false;
        if(!permitted||closed||signal.aborted)return;
        dialog.dataset["state"]="loading";status.textContent=say("正在打开作品…","Opening work…");started=host.performance.now();
      }
      const deps = await options.dependencies?.(originals, signal, activeFormat); if (closed || signal.aborted) return;
      if (deps?.temporary && policy?.level!=="untrusted") {
        const parts=deps.temporary;
        const persist=button(say("保存组件","Save components"),async()=>{
          persist.disabled=true;
          try{await parts.install(signal);persist.textContent=say("已保存","Saved")}
          catch(e){persist.textContent=say("重试保存","Retry saving");persist.title=String(e);persist.disabled=false;}
        });
        persist.dataset["saveComponents"]=""; persist.title=parts.labels.join(" · "); save=persist;
      }
      dialog.dataset["prepareMs"] = String(Math.round(host.performance.now() - started));
      packageFiles = [...originals, ...deps?.files ?? []]; fontCss = deps?.fontCss;
      token = host.crypto.randomUUID(); frame = node("iframe", "cloudig-interactive-frame"); frame.title = options.title;
      // This URL MUST be a different origin from the application. The work's
      // own stable origin does not grant same-origin access to Cloudig's UI.
      const frameUrl = options.frameUrl ?? `https://${host.crypto.randomUUID().replaceAll("-","")}.cloudig-work.invalid/runtime/interactive-frame.html`;
      frameOrigin=options.opaqueOrigin?"*":new URL(frameUrl, document.baseURI).origin;
      if (!options.opaqueOrigin && new URL(frameUrl, document.baseURI).origin === new URL(document.baseURI).origin) throw new Error("Interactive work requires a separate origin");
      frame.setAttribute("sandbox", options.opaqueOrigin ? "allow-scripts allow-downloads" : "allow-scripts allow-same-origin allow-downloads"); frame.src = `${frameUrl}#${token}`;
      frame.setAttribute("allow", "autoplay *; camera 'none'; microphone 'none'; geolocation 'none'"); frame.referrerPolicy = "no-referrer";
      timeout = setTimeout(() => { if (!closed && !signal.aborted) problem(say("作品未能完成加载；可以查看源码或重新运行。", "The work did not finish loading; view its source or try running again.")); }, INTERACTIVE_LIMITS.loadTimeoutMs);
      body.append(frame);
    } catch (error) {
      if (closed || signal.aborted) return;
      if(error instanceof DisabledLibrary){problem(say("依赖已停用 · ","Library disabled · ")+error.message);manage(undefined,error.id);return;}
      if (error instanceof MissingWorkComponents && options.workTrust?.level!=="untrusted") {
        const names = error.labels.join(" · ");
        const size = error.bytes < 1048576 ? Math.ceil(error.bytes/1024)+" KiB" : (error.bytes/1048576).toFixed(1)+" MiB";
        const prompt = (reason?: string) => {
          problem(reason ?? say("此作品需要可选组件", "This work needs optional components"));
          dialog.dataset["state"] = "optional";
          status.append(node("span","cloudig-component-name",names+" · "+size),node("small","",say("组件来自第三方。联网查看仅本次使用，下载后可离线复用。","Third-party code. Preview for this session or save for offline use.")));
          const actions=node("span","cloudig-install-actions");status.append(actions);manage(undefined,error.component);
          for(const session of [true,false]){
          const install = node("button","cloudig-interactive-button",session?say("联网查看","Preview online"):say("下载供离线使用","Save for offline use"));
          install.type = "button";install.dataset["delivery"]=session?"session":"installed";actions.append(install);
          install.addEventListener("click",async () => {
            install.disabled = true;
            try {
              await error.install(signal,(done,total) => {
                status.textContent = say("正在下载并校验组件","Downloading and verifying components")+` · ${done+1}/${total}`;
              },session);
              if (!closed && !signal.aborted) await start();
            } catch (failure) {
              if (closed || signal.aborted) return;
              const detail = failure instanceof Error ? failure.message : "";
              const reason = detail.endsWith("422") ? say("组件校验失败","Component verification failed")
                : detail.endsWith("403") ? say("无法写入组件目录","Cannot write to the component folder")
                : say("组件下载失败，请检查网络和目录写入权限","Download failed. Check the network and folder permissions.");
              prompt(reason+" · "+detail);
            }
          },{once:true});
          }
        };
        prompt();
      } else problem(`${say("无法打开作品", "Could not open work")}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  button(options.renderPaper?say("正文","Document"):say("作品", "Work"), () => {
    if (closed) return;
    if (!frame || runtimeState === "failed") { void start(true); return; }
    // A view switch is not a rerun: retain the author's heap, canvas and input.
    showingSource = false; sourceView?.remove(); sourceView = undefined;
    frame.removeAttribute("inert"); frame.removeAttribute("aria-hidden");syncVisibility();
    dialog.dataset["state"] = runtimeState; status.hidden = runtimeState === "ready";
    sizing.update(workSize ?? { height: 0, layout: "viewport" });
  });
  function chooseDocument(path:string):void{
    const selected=documents.find(item=>item.path===path);if(path!==options.entry&&!selected)return;
    activeEntry=path;activeFormat=selected?.format??options.format??"html";title.textContent=selected?.title??options.title;title.title=title.textContent;back.hidden=path===options.entry;void start();
  }
  const back=button(say("返回正文", "Back to document"),()=>chooseDocument(options.entry));back.hidden=true;
  const documentSelect=node("select","cloudig-work-documents");documentSelect.hidden=true;documentSelect.setAttribute("aria-label",say("作品与保存记录","Work and saved revisions"));documentSelect.addEventListener("change",()=>chooseDocument(documentSelect.value));toolbar.append(documentSelect);
  const sourceButton=button(say("源码", "Source"), () => {
    if (closed) return; const entry = packageFiles.find(file => file.path === activeEntry); if (!entry) return;
    showingSource = true; collapsed = false; body.hidden = false; status.hidden = true;
    frame?.setAttribute("inert", ""); frame?.setAttribute("aria-hidden", "true");syncVisibility();
    if (options.inlineParent && !expanded) { closeButton.title = say("收起作品", "Collapse work"); closeButton.setAttribute("aria-label", closeButton.title); }
    sourceView?.remove(); sourceView = node("pre", "cloudig-interactive-source", new TextDecoder().decode(entry.bytes)); sourceView.dataset["scrollRegion"] = ""; body.append(sourceView); dialog.dataset["state"] = "source";
  });
  const returnInline = () => { dialog.close(); modalBadge?.remove(); expanded = false; dialog.classList.add("cloudig-interactive-box"); dialog.open = true; sizing.refresh(); syncVisibility(); closeButton.title = say("收起作品", "Collapse work"); closeButton.setAttribute("aria-label", closeButton.title); };
  const dismiss = () => {
    if (!options.inlineParent) { close(); return; }
    if (expanded) { returnInline(); return; }
    if (collapsed) { void start(); closeButton.title = say("收起作品", "Collapse work"); }
    else { stop(true); resting=false;collapsed = true; body.hidden = true; closeButton.title = say("展开作品", "Expand work"); }
    closeButton.setAttribute("aria-label", closeButton.title);
  };
  if (options.inlineParent) {
    if (options.flowHeight) dialog.dataset["flowHeight"] = "true";
    closeButton.title = say("收起作品", "Collapse work"); closeButton.setAttribute("aria-label", closeButton.title);
    const enlarge=button(say("放大", "Enlarge"), () => {
      if (closed || expanded) return; dialog.close(); expanded = true; dialog.classList.remove("cloudig-interactive-box"); showModal();sizing.refresh();syncVisibility();
      closeButton.title = say("返回对话", "Back to conversation"); closeButton.setAttribute("aria-label", closeButton.title);
      if (collapsed||resting) void start();
    });
    enlarge.classList.add("cloudig-interactive-enlarge");
  }
  closeButton.addEventListener("click", dismiss); dialog.addEventListener("cancel", event => { event.preventDefault(); dismiss(); });
  options.signal.addEventListener("abort", close, { once: true });
  if (!options.signal.aborted) {
    (options.inlineParent ?? document.body).append(dialog);
    sizing.refresh();
    if (!options.inlineParent) { showModal(); void start(true); }
    else {
      dialog.open = true;
      if (typeof host.IntersectionObserver === "function") {
        observer=new host.IntersectionObserver(entries=>{
          const entry=entries.at(-1);
          if(!entry||closed)return;
          visible=entry.isIntersecting;
          if(collapsed)return;
          if(visible&&(first||resting)){void start();return}
          syncVisibility();
        });
        observer.observe(dialog);
      }
      else void start();
    }
  } else close();
  return { close, element: dialog };
}
