// Loaded only in an isolated work, for pinned module imports. Ordinary Plot
// exports preserve the upstream API. The adapters below add responsive sizing
// and the declarative controls used by saved dashboard fragments.
import * as Plot from "@observablehq/plot";
export * from "@observablehq/plot";

const mounts = new WeakMap();
export function mount(host, options) {
  mounts.get(host)?.destroy();
  let width = -1;
  function render() {
    width = host.clientWidth;
    if (!width) return;
    const chart = Plot.plot({ ...options, width: Math.min(options.width || width, width) });
    host.replaceChildren(chart);
    host.removeAttribute("data-visualize-await-ready");
  }
  const observer = new ResizeObserver(() => { if (width !== host.clientWidth) render(); });
  const view = {
    update(next) { options = { ...options, ...next }; render(); },
    destroy() { observer.disconnect(); mounts.delete(host); }
  };
  mounts.set(host, view);
  render(); observer.observe(host);
  return view;
}

export function mountChart(host, { rows, spec, height, title, showHeader = true }) {
  const { type, x, y, xLabel, yLabel, color } = spec;
  const channels = { x, y, tip: true };
  const fill = color || "var(--viz-series-1)";
  const mark = {
    bar: () => Plot.barY(rows, { ...channels, fill }),
    line: () => Plot.lineY(rows, { ...channels, stroke: fill, marker: "circle" }),
    area: () => Plot.areaY(rows, { ...channels, fill }),
    dot: () => Plot.dot(rows, { ...channels, fill })
  };
  if (!Object.hasOwn(mark, type)) throw new Error("Unavailable saved chart: " + type);
  return mount(host, { height, title: showHeader ? title : undefined, ariaLabel: title,
    x: { label: xLabel }, y: { label: yLabel, grid: true }, marginLeft: 56, marginBottom: 42, marks: [mark[type]()] });
}

class Filters extends HTMLElement {
  #items = [];
  #value = {};
  get items() { return this.#items; }
  set items(next) { this.#items = next; this.#render(); }
  get value() { return this.#value; }
  set value(next) { this.#value = next ?? {}; this.#render(); }
  connectedCallback() {
    for (const key of ["items","value"]) {
      if (!Object.hasOwn(this,key)) continue;
      const pending = this[key]; delete this[key]; this[key] = pending;
    }
    this.#render();
  }
  #render() {
    const row = document.createElement("div"); row.className = "viz-controls";
    for (const item of this.#items) {
      const label = document.createElement("label"), select = document.createElement("select");
      label.className = "form-label"; label.textContent = item.label;
      select.className = "form-select";
      select.add(new Option(document.documentElement.lang.startsWith("en") ? "All" : "全部", ""));
      for (const [i, option] of item.options.entries()) {
        const el = new Option(option.label, String(i));
        el.selected = this.#value[item.id] === option.value; select.add(el);
      }
      select.addEventListener("change", () => {
        const choice = select.value === "" ? null : item.options[Number(select.value)].value;
        this.#value = { ...this.#value, [item.id]: choice };
      });
      label.append(select); row.append(label);
    }
    this.replaceChildren(row);
  }
}
for (const name of ["dash-filters","experimental-dash-filters"]) {
  if (!customElements.get(name)) customElements.define(name, class extends Filters {});
}
