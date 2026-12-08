import type { JsonObject } from "../../../core/contracts/types.mts";
import type { DilViewOptions } from "./dil-view.mts";
import { compileGraphRow, savedFunctionGraph } from "./function-graph-math.mts";
import { capturedGraphAxes, graphTickLabel } from "./function-graph-axes.mts";
import { learningGraph, type LearningGraph } from "./learning-graph.mts";
import { readInteractiveState, saveInteractiveState } from "./interactive-protocol.mts";

const SVG = "http://www.w3.org/2000/svg";
const WIDTH = 420,
  HEIGHT = 340,
  MARGIN = 24;
const lineStyles = ["", "8 4", "2 3", "9 3 2 3", "12 3 3 3", "5 3"];
const formatNumber = (n: number) => String(Number(n.toPrecision(7)));

export function functionGraph(
  ctx: DilViewOptions,
  data: JsonObject,
  capture: JsonObject,
  snapshot: string | undefined,
  key: string,
): HTMLElement {
  const { document, language } = ctx,
    en = language === "en";
  const native = learningGraph(data, capture);
  const graph: LearningGraph =
      native ??
      (!capture["state"] ? savedFunctionGraph(data, capture) : { rows: [], parameters: [] }),
    names = graph.parameters.map((p) => p.name);
  const saved = readInteractiveState(key);
  const host = document.createElement("section");
  host.className = "cloudig-function-graph";
  host.dataset["learningType"] = String(data["matched_type"] ?? "");
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, parent: Element) =>
    parent.appendChild(document.createElement(tag));
  const svgEl = <K extends keyof SVGElementTagNameMap>(
    parent: Element,
    tag: K,
    attrs: Record<string, string | number>,
  ) => {
    const child = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) child.setAttribute(k, String(v));
    return parent.appendChild(child);
  };
  const button = (parent: Element, label: string, action: () => void) => {
    const b = el("button", parent);
    b.type = "button";
    b.className = "cloudig-box-button";
    b.textContent = label;
    b.addEventListener("click", action);
    return b;
  };
  const title = String(data["title"] ?? (en ? "Function graph" : "函数图像"));
  host.setAttribute("aria-label", title);
  const values: Record<string, number> = {};
  const seenColors = new Map<string, number>();
  const rows = graph.rows.map((row, index) => {
    const color = row.color.replace(/\s+/g, "").toLowerCase();
    const occurrence = seenColors.get(color) ?? 0;
    seenColors.set(color, occurrence + 1);
    const dash = lineStyles[Math.max(occurrence, Math.floor(index / 8)) % lineStyles.length]!;
    const expression = saved["expr:" + row.id] ?? row.expression;
    const visible =
      saved["visible:" + row.id] !== undefined ? saved["visible:" + row.id] === "true" : row.visible;
    const compile = (s: string) => {
      if (s === row.expression && row.at) return row.at;
      try {
        const expr = row.vertical ? s.replace(/^\s*x\s*=\s*/, "").replace(/\by\b/g, "x") : s;
        if (row.vertical && /^\s*y\s*=/.test(s)) return undefined;
        return compileGraphRow(expr, names);
      } catch {
        return undefined;
      }
    };
    return { ...row, dash, expression, visible, calculate: compile(expression), compile };
  });
  const comparison = el("div", host);
  comparison.className = "cloudig-graph-comparison";
  const live = el("div", comparison);
  live.className = "cloudig-graph-live";
  const heading = el("div", live);
  heading.className = "cloudig-graph-heading";
  el("strong", heading).textContent = en ? "Interactive graph" : "交互图";
  if (native?.initial || (graph.rows.length > 0 && !snapshot && !capture["state"] && data["encoded_initial_values"])) {
    el("small", heading).textContent = en ? "Initial values" : "接口初值";
  }
  const toolbar = el("div", heading);
  toolbar.className = "cloudig-function-toolbar";
  const plot = svgEl(live, "svg", {
    class: "cloudig-function-plot",
    viewBox: "0 0 " + WIDTH + " " + HEIGHT,
    role: "img",
    "aria-label": title,
    tabindex: 0,
  });
  let home = {
    x: { center: 0, span: 20, step: 5, pi: false },
    y: { center: 0, span: (20 * (HEIGHT - 2 * MARGIN)) / (WIDTH - 2 * MARGIN), step: 5, pi: false },
  };
  if (graph.bounds) {
    plot.dataset["axisSource"] = "saved-scene";
    const [l, r, b, t] = graph.bounds as [number, number, number, number];
    home = {
      x: { center: (r + l) / 2, span: r - l, step: 10 ** Math.floor(Math.log10((r - l) / 4)), pi: false },
      y: { center: (t + b) / 2, span: t - b, step: 10 ** Math.floor(Math.log10((t - b) / 4)), pi: false },
    };
  }
  let positioned = saved["span"] !== undefined;
  let span = Number(saved["span"]) || home.x.span,
    cx = positioned ? Number(saved["cx"]) || 0 : home.x.center,
    cy = positioned ? Number(saved["cy"]) || 0 : home.y.center;
  const readout = el("output", live);
  readout.className = "cloudig-learning-readout";
  const handles = new Map<string, (x: number, y: number) => [string, number]>();
  function remember() {
    const state: Record<string, string> = {
      ...readInteractiveState(key),
      cx: String(cx),
      cy: String(cy),
      span: String(span),
    };
    for (const p of graph.parameters) state["param:" + p.name] = String(values[p.name]);
    for (const row of rows) {
      state["expr:" + row.id] = row.expression;
      state["visible:" + row.id] = String(row.visible);
    }
    saveInteractiveState(key, state);
  }
  const plotWidth = WIDTH - 2 * MARGIN,
    plotHeight = HEIGHT - 2 * MARGIN;
  function draw() {
    plot.replaceChildren();
    const scale = plotWidth / span,
      yScale = plotHeight / ((home.y.span * span) / home.x.span),
      xmin = cx - span / 2,
      ymax = cy + plotHeight / 2 / yScale;
    const px = (x: number) => MARGIN + (x - xmin) * scale,
      py = (y: number) => MARGIN + (ymax - y) * yScale;
    const tickStep = (step: number, pixels: number) => step * 2 ** Math.ceil(Math.log2(40 / (pixels * step)));
    const step = tickStep(home.x.step, scale),
      yStep = tickStep(home.y.step, yScale);
    const grid = svgEl(plot, "g", { class: "graph-grid" }),
      axes = svgEl(plot, "g", { class: "graph-axes" }),
      labels = svgEl(plot, "g", { class: "graph-labels" });
    for (
      let i = Math.ceil(xmin / step);
      Number.isSafeInteger(i) && i <= Math.floor((xmin + span) / step);
      i++
    ) {
      const x = i * step,
        pos = px(x);
      svgEl(i === 0 ? axes : grid, "line", { x1: pos, x2: pos, y1: MARGIN, y2: HEIGHT - MARGIN });
      svgEl(labels, "text", {
        x: pos,
        y: Math.max(MARGIN + 13, Math.min(HEIGHT - 4, py(0) + 14)),
        "text-anchor": "middle",
      }).textContent = graphTickLabel(x, home.x.pi);
    }
    for (
      let i = Math.ceil((ymax - plotHeight / yScale) / yStep);
      Number.isSafeInteger(i) && i <= Math.floor(ymax / yStep);
      i++
    ) {
      const y = i * yStep,
        pos = py(y);
      svgEl(i === 0 ? axes : grid, "line", { y1: pos, y2: pos, x1: MARGIN, x2: WIDTH - MARGIN });
      if (i !== 0)
        svgEl(labels, "text", {
          x: Math.max(MARGIN, Math.min(WIDTH - 52, px(0) + 5)),
          y: pos - 3,
        }).textContent = graphTickLabel(y, home.y.pi);
    }
    const curves = svgEl(plot, "svg", {
      x: MARGIN,
      y: MARGIN,
      width: plotWidth,
      height: plotHeight,
      viewBox: "0 0 " + plotWidth + " " + plotHeight,
      overflow: "hidden",
    });
    for (const row of rows) {
      if (!row.visible || !row.calculate) continue;
      const path: string[] = [];
      let last: number | undefined;
      for (let i = 0; i <= (row.vertical ? plotHeight : plotWidth); i++) {
        let y: number;
        try {
          y = row.vertical
            ? px(row.calculate(ymax - i / yScale, values)) - MARGIN
            : py(row.calculate(xmin + i / scale, values)) - MARGIN;
        } catch {
          last = undefined;
          continue;
        }
        if (!Number.isFinite(y) || Math.abs(y) > plotHeight * 8) {
          last = undefined;
          continue;
        }
        path.push(
          (last === undefined || Math.abs(y - last) > plotHeight ? "M" : "L") +
            (row.vertical ? y.toFixed(2) + " " + i : i + " " + y.toFixed(2)),
        );
        last = y;
      }
      const curve = svgEl(curves, "path", {
        d: path.join(" "),
        stroke: row.color,
        fill: "none",
        "stroke-width": 2.4,
        "vector-effect": "non-scaling-stroke",
        "data-curve": row.id,
        "stroke-dasharray": row.dash || "none",
      });
      curve.style.setProperty("--curve-source", row.color);
    }
    handles.clear();
    const geometry = graph.geometry?.(values);
    if (geometry) {
      if (geometry.unit)
        svgEl(curves, "ellipse", {
          cx: px(0) - MARGIN,
          cy: py(0) - MARGIN,
          rx: scale,
          ry: yScale,
          fill: "none",
          stroke: "currentColor",
          "stroke-width": 1.5,
        });
      for (const [x, y, u, v] of geometry.lines)
        svgEl(curves, "line", {
          x1: px(x!) - MARGIN,
          y1: py(y!) - MARGIN,
          x2: px(u!) - MARGIN,
          y2: py(v!) - MARGIN,
          stroke: "currentColor",
          "stroke-dasharray": "4 3",
        });
      for (const p of geometry.points) {
        if (!Number.isFinite(p.x + p.y)) continue;
        const x = px(p.x) - MARGIN,
          y = py(p.y) - MARGIN;
        svgEl(curves, "circle", {
          cx: x,
          cy: y,
          r: p.move ? 7 : 4,
          class: "cloudig-graph-point",
          "data-point": p.label,
        });
        svgEl(curves, "text", { x: x + 9, y: y - 7, fill: "currentColor" }).textContent = p.label;
        if (p.move) handles.set(p.label, p.move);
      }
      readout.textContent = geometry.readout;
    }
  }
  function zoom(factor: number, x = cx, y = cy) {
    positioned = true;
    const next = Math.max(0.002, Math.min(2e6, span * factor)),
      ratio = next / span;
    cx = x + (cx - x) * ratio;
    cy = y + (cy - y) * ratio;
    span = next;
    draw();
    remember();
  }
  const plus = button(toolbar, "+", () => zoom(0.75)),
    minus = button(toolbar, "−", () => zoom(1 / 0.75));
  plus.setAttribute("aria-label", en ? "Zoom in" : "放大");
  minus.setAttribute("aria-label", en ? "Zoom out" : "缩小");
  const updateControls: (() => void)[] = [];
  button(toolbar, en ? "Reset" : "复位", () => {
    positioned = false;
    cx = home.x.center;
    cy = home.y.center;
    span = home.x.span;
    for (const p of graph.parameters) values[p.name] = p.value;
    rows.forEach((row, i) => {
      const orig = graph.rows[i]!;
      row.visible = orig.visible;
      row.expression = orig.expression;
      row.calculate = row.compile(row.expression);
    });
    updateControls.forEach((fn) => fn());
    draw();
    remember();
  });
  function point(event: MouseEvent) {
    const pt = plot.createSVGPoint();
    pt.x = event.clientX;
    pt.y = event.clientY;
    const matrix = plot.getScreenCTM();
    return matrix ? pt.matrixTransform(matrix.inverse()) : pt;
  }
  let drag: { id: number; x: number; y: number; cx: number; cy: number; handle?: string } | undefined;
  plot.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const p = point(e);
    const handle = (e.target as Element).getAttribute("data-point");
    drag = { id: e.pointerId, x: p.x, y: p.y, cx, cy, ...(handle && handles.has(handle) ? { handle } : {}) };
    plot.setPointerCapture(e.pointerId);
  });
  plot.addEventListener("pointermove", (e) => {
    if (drag?.id !== e.pointerId) return;
    const p = point(e);
    if (drag.handle) {
      const moved = handles.get(drag.handle)?.(
        cx + ((p.x - WIDTH / 2) * span) / plotWidth,
        cy - ((p.y - HEIGHT / 2) * span * home.y.span) / home.x.span / plotHeight,
      );
      const param = moved && graph.parameters.find((v) => v.name === moved[0]);
      if (moved && param) {
        const step = param.step ?? 0.1;
        values[param.name] = Math.max(
          param.min,
          Math.min(
            param.max,
            Number((param.min + Math.round((moved[1] - param.min) / step) * step).toPrecision(12)),
          ),
        );
        updateControls.forEach((fn) => fn());
        draw();
      }
      return;
    }
    cx = drag.cx - ((p.x - drag.x) * span) / plotWidth;
    cy = drag.cy + ((p.y - drag.y) * span * home.y.span) / home.x.span / plotHeight;
    positioned = true;
    draw();
  });
  plot.addEventListener("lostpointercapture", () => {
    if (drag) {
      drag = undefined;
      remember();
    }
  });
  plot.addEventListener("keydown", (e) => {
    if (e.key === "+" || e.key === "=") zoom(0.75);
    else if (e.key === "-") zoom(1 / 0.75);
    else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
      cx += ((Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft")) * span) / 10;
      cy +=
        ((Number(e.key === "ArrowUp") - Number(e.key === "ArrowDown")) * span * home.y.span) /
        home.x.span /
        10;
      positioned = true;
      draw();
      remember();
    } else return;
    e.preventDefault();
  });
  plot.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const p = point(e);
      zoom(
        e.deltaY < 0 ? 0.8 : 1.25,
        cx + ((p.x - WIDTH / 2) * span) / plotWidth,
        cy - ((p.y - HEIGHT / 2) * span * home.y.span) / home.x.span / plotHeight,
      );
    },
    { passive: false },
  );
  const controls = el("div", host);
  controls.className = "cloudig-graph-parameters";
  for (const p of graph.parameters) {
    const val = Number(saved["param:" + p.name]);
    values[p.name] = Number.isFinite(val) ? Math.min(p.max, Math.max(p.min, val)) : p.value;
    const label = el("label", controls);
    el("span", label).textContent = p.name === "\\theta" ? "θ" : p.name;
    const slider = el("input", label),
      output = el("output", label);
    const increment = p.step ?? Number(((p.max - p.min) / 200).toPrecision(4));
    const steps = (p.value - p.min) / increment;
    slider.type = "range";
    slider.min = String(p.min);
    slider.max = String(p.max);
    slider.step = Math.abs(steps - Math.round(steps)) < 1e-7 ? String(increment) : "any";
    slider.setAttribute("aria-label", p.name);
    const sync = () => {
      slider.value = String(values[p.name]);
      output.textContent = formatNumber(Number(slider.value));
    };
    sync();
    updateControls.push(sync);
    slider.addEventListener("input", () => {
      values[p.name] = slider.valueAsNumber;
      sync();
      draw();
      remember();
    });
  }
  const legend = el("div", host);
  legend.className = "cloudig-graph-formulas";
  rows.forEach((row) => {
    const line = el("div", legend),
      label = el("label", line),
      show = el("input", label),
      formula = el("span", label);
    show.type = "checkbox";
    const sample = svgEl(label, "svg", { viewBox: "0 0 26 8", width: 26, height: 8, "aria-hidden": "true" });
    const stroke = svgEl(sample, "path", {
      d: "M0 4H26",
      stroke: row.color,
      "stroke-width": 2.5,
      "stroke-dasharray": row.dash || "none",
    });
    stroke.style.setProperty("--curve-source", row.color);
    label.insertBefore(sample, formula);
    show.style.accentColor = row.color;
    const editor = el("input", line);
    editor.className = "cloudig-graph-editor";
    editor.hidden = true;
    editor.setAttribute("aria-label", en ? "Expression" : "函数表达式");
    const sync = () => {
      show.checked = row.visible;
      editor.value = row.expression;
      formula.replaceChildren(ctx.text({ type: "math", tex: row.expression, display: false }));
    };
    sync();
    updateControls.push(sync);
    show.addEventListener("change", () => {
      row.visible = show.checked;
      draw();
      remember();
    });
    if (graph.geometry) return;
    const edit = button(line, en ? "Edit" : "编辑", () => {
      editor.hidden = false;
      editor.focus();
      editor.select();
    });
    const commit = () => {
      if (editor.hidden) return;
      const calc = row.compile(editor.value);
      if (!calc) {
        editor.setCustomValidity(en ? "Check the expression" : "请检查表达式");
        editor.reportValidity();
        return;
      }
      row.expression = editor.value;
      row.calculate = calc;
      editor.hidden = true;
      sync();
      draw();
      remember();
    };
    editor.addEventListener("input", () => editor.setCustomValidity(""));
    editor.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        commit();
        if (editor.hidden) edit.focus();
      }
      if (e.key === "Escape") {
        editor.hidden = true;
        sync();
        edit.focus();
      }
    });
    editor.addEventListener("change", commit);
  });
  if (snapshot) {
    const details = el("details", comparison);
    details.className = "cloudig-graph-original";
    el("summary", details).textContent = en ? "Captured graph" : "采集时的图像";
    details.open = saved["snapshot"] !== "closed";
    details.append(ctx.image(snapshot, title, "drawing"));
    details.addEventListener("toggle", () => {
      const current = readInteractiveState(key);
      saveInteractiveState(key, { ...current, snapshot: details.open ? "open" : "closed" });
    });
    void ctx
      .readFile(snapshot, ctx.signal)
      .then((file) => {
        if (!file || ctx.signal.aborted || !file.mime.startsWith("image/svg+xml")) return;
        const xml = new document.defaultView!.DOMParser().parseFromString(
          new TextDecoder().decode(file.bytes),
          "image/svg+xml",
        );
        const axes = capturedGraphAxes(xml.documentElement);
        if (!axes || native?.bounds) return;
        home = axes;
        if (!positioned) {
          cx = home.x.center;
          cy = home.y.center;
          span = home.x.span;
        }
        plot.dataset["capturedAxes"] = "true";
        draw();
      })
      .catch(() => {
        /* Keep the numeric grid when a capture has no readable axes. */
      });
    if (!graph.geometry && !rows.some((row) => row.calculate)) {
      details.open = true;
      live.hidden = true;
    }
  }
  if (!snapshot && !graph.geometry && !rows.some((r) => r.calculate)) {
    live.hidden = true;
    const formula = String(data["content"] ?? "");
    if (formula) host.append(ctx.text({ type: "math", tex: formula, display: true }));
  }
  draw();
  return host;
}
