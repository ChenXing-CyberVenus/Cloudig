/** Two input adapters, one isolated rendering contract. Plain HTML works and
 * Claude's Visualize have their own defaults and never opt into this host. */
export function usesVisualizeHost(source: unknown): boolean {
  return source === "codex_visualize" || source === "chatgpt.com_visualize";
}

// Serialized into the sandbox after the in-memory Storage shim is installed.
// No access to the app bridge, the original conversation, or a platform API.
export function installVisualizeHost(captured: unknown, language: string): void {
  const root = document.documentElement;
  const saved = "cloudig.openai.widget-state";
  let state = captured ?? null;
  try {
    const raw = localStorage.getItem(saved);
    if (raw !== null) state = JSON.parse(raw);
  } catch { /* keep the captured state */ }
  const scheme = () => root.dataset["cloudigTheme"] === "star-night" ? "dark" : "light";
  const notify = (globals: object) => window.dispatchEvent(new CustomEvent("openai:set_globals", { detail: { globals } }));
  Object.defineProperty(window, "openai", { value: Object.freeze({
    get theme() { return scheme(); },
    get widgetState() { return structuredClone(state); },
    async setWidgetState(next: unknown) {
      const json = JSON.stringify(next);
      if (json === undefined) throw new TypeError("Expected JSON widget state");
      if (json === JSON.stringify(state)) return;
      localStorage.setItem(saved, json);
      state = JSON.parse(json);
      notify({ widgetState: structuredClone(state) });
    }
  }) });
  if (!root.lang) root.lang = language;
  const onTheme = () => {
    root.dataset["theme"] = scheme();
    root.classList.toggle("dark", scheme() === "dark");
    notify({ theme: scheme() });
  };
  onTheme();
  const theme = new MutationObserver(onTheme);
  theme.observe(root, { attributes: true, attributeFilter: ["data-cloudig-theme"] });

  // Some archived web documents supply their own controls. Never bind a
  // second handler when that part of the captured host is present.
  document.addEventListener("DOMContentLoaded", () => {
    const has = (part: string) => !!document.getElementById("codex-visualization-" + part);
    if (!has("tabs")) {
      function activate(tab: HTMLElement, focus: boolean) {
        const list = tab.closest('[role="tablist"]');
        if (!list || tab.matches(':disabled,[aria-disabled="true"]')) return;
        const selected = tab.getAttribute("aria-controls");
        if (!selected || !document.getElementById(selected)) return;
        for (const item of list.querySelectorAll<HTMLElement>('[role="tab"]')) {
          if (item.closest('[role="tablist"]') !== list) continue;
          item.classList.toggle("active", item === tab);
          item.setAttribute("aria-selected", String(item === tab));
          const panel = document.getElementById(item.getAttribute("aria-controls") ?? "");
          if (panel) panel.hidden = panel.id !== selected;
        }
        if (focus) tab.focus();
      }
      document.addEventListener("click", e => {
        const tab = e.target instanceof Element && e.target.closest<HTMLElement>('.nav-pills [role="tab"]');
        if (tab) activate(tab, false);
      });
      document.addEventListener("keydown", e => {
        const tab = e.target instanceof Element && e.target.closest<HTMLElement>('.nav-pills [role="tab"]');
        if (!tab || e.altKey || e.ctrlKey || e.metaKey || !["ArrowRight","ArrowLeft","Home","End"].includes(e.key)) return;
        const list = tab.closest('[role="tablist"]');
        if (!list) return;
        const tabs = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]:not(:disabled,[aria-disabled="true"])')).filter(t => t.closest('[role="tablist"]') === list);
        const next = e.key === "Home" ? 0 : e.key === "End" ? tabs.length-1 : (tabs.indexOf(tab)+(e.key==="ArrowRight"?1:-1)+tabs.length)%tabs.length;
        if (tabs[next]) { e.preventDefault(); activate(tabs[next]!, true); }
      });
    }
    if (!has("tooltip")) {
      let tip: HTMLElement | undefined;
      function hide() { tip?.remove(); tip = undefined; }
      const show = (e: Event) => {
        const el = e.target instanceof Element && e.target.closest<HTMLElement>("[data-tooltip]");
        if (!el || !el.dataset["tooltip"]) return;
        hide(); tip = document.createElement("div"); tip.className="cloudig-viz-tooltip";
        tip.setAttribute("role","tooltip");tip.textContent = el.dataset["tooltip"];document.body.append(tip);
        const r=el.getBoundingClientRect(), t=tip.getBoundingClientRect();
        tip.style.left = Math.max(4, Math.min(innerWidth-t.width-4, r.left+(r.width-t.width)/2))+"px";
        tip.style.top = Math.max(4,r.top>t.height+8?r.top-t.height-6:Math.min(innerHeight-t.height-4,r.bottom+6))+"px";
      };
      for (const name of ["pointerover","focusin"]) document.addEventListener(name,show);
      for (const name of ["pointerout","focusout","scroll"]) document.addEventListener(name,hide);
      document.addEventListener("keydown",e=>{if(e.key==="Escape")hide()});
    }
    if (!has("lucide-initialization")) {
      const library = (globalThis as unknown as { lucide?: { createIcons(options: object): void } }).lucide;
      library?.createIcons({attrs:{width:16,height:16}});
    }
  }, {once:true});
  window.addEventListener("pagehide",()=>theme.disconnect(),{once:true});
}
