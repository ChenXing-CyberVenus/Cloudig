import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { learningGraph } from "../../../src/ui/shared/conversation-renderer/learning-graph.mts";
import { functionGraph } from "../../../src/ui/shared/conversation-renderer/function-graph.mts";
import {
  capturedGraphAxes,
  graphTickLabel,
} from "../../../src/ui/shared/conversation-renderer/function-graph-axes.mts";
import {
  compileGraphRow,
  savedFunctionGraph,
} from "../../../src/ui/shared/conversation-renderer/function-graph-math.mts";

test("twelve curves retain distinguishable legend keys and the saved picture starts open", () => {
  const dom = new JSDOM("<main></main>"),
    document = dom.window.document;
  const rows = Array.from({ length: 12 }, (_, i) => ({ id: String(i), tex: "y=x+" + i }));
  const ctx = {
    document,
    language: "en" as const,
    theme: "dawn" as const,
    stateKey: "many-graphs",
    signal: new AbortController().signal,
    readFile: async () => undefined,
    image: () => document.createElement("img"),
    attachment: () => document.createElement("a"),
    text: () => document.createElement("span"),
  };
  const graph = functionGraph(ctx, {}, { rows }, "capture.svg", "many-graph-colors");
  const signature = (p: Element) => [p.getAttribute("stroke"), p.getAttribute("stroke-dasharray")].join("/");
  const curves = [...graph.querySelectorAll("path[data-curve]")].map(signature);
  assert.equal(new Set(curves).size, 12);
  assert.deepEqual([...graph.querySelectorAll(".cloudig-graph-formulas svg path")].map(signature), curves);
  assert(graph.querySelector("details[open] img"));
  dom.window.close();
});

test("axis calibration accepts evenly spaced pi and negative ticks, declines inconsistent scales", () => {
  const xml = new JSDOM(
    '<svg viewBox="0 0 200 100"><text x="50" y="68">−π/2</text><text x="100" y="68">0</text><text x="150" y="68">π/2</text><text x="94" y="10">2</text><text x="94" y="35">1</text><text x="94" y="85">−1</text></svg>',
    { contentType: "image/svg+xml" },
  );
  const svg = xml.window.document.documentElement,
    axes = capturedGraphAxes(svg)!;
  assert(Math.abs(axes.x.center) < 1e-12);
  assert(Math.abs(axes.x.span - 2 * Math.PI) < 1e-12);
  assert.equal(axes.y.span, 4);
  assert.equal(graphTickLabel((-2 * Math.PI) / 5, true), "−2π/5");
  svg.querySelector("text")!.textContent = "π/7";
  assert.equal(capturedGraphAxes(svg), undefined);
  xml.window.close();
});

test("function graph evaluates implicit products, powers, fractions and domain restrictions with live parameters", () => {
  const p = { a: 2, b: 1, c: 2 };
  const fn = compileGraphRow("f(x)=ae^{-bx}\\sin(cx)\\left\\lbrace x\\geq 0\\right\\rbrace", Object.keys(p));
  assert(Number.isNaN(fn(-1, p)));
  assert(Math.abs(fn(1, p) - 2 * Math.exp(-1) * Math.sin(2)) < 1e-12);
  assert.equal(fn(1, { ...p, a: 4 }), 2 * fn(1, p));
  assert.equal(compileGraphRow("y=\\frac{ax^{2}}{2}", ["a"])(3, { a: 4 }), 18);
});
test("function graph matches original case-sensitive symbols to their saved control labels and row colors", () => {
  const seed = {
    rows: [{ id: "row", kind: "expression", content: "y=A\\sin(kx+p)+B\\cos(kx-p)", visible: true }],
  };
  const { rows, parameters } = savedFunctionGraph(
    { encoded_initial_values: Buffer.from(JSON.stringify(seed)).toString("base64") },
    {
      rows: [{ id: "row", color: "rgb(4, 184, 76)" }],
      parameters: [{ label: "a value", min: "-2", max: "7", now: "3" }],
    },
  );
  assert.deepEqual(
    parameters.map((p) => p.name),
    ["A", "k", "p", "B"],
  );
  assert.equal(parameters[0]?.value, 3);
  assert.equal(rows[0]?.color, "rgb(4, 184, 76)");
});

test("explicit logarithm bases and captured domain endpoints survive offline plotting", () => {
  const log = compileGraphRow("y=\\log_{2}(x){x>0}",[]);
  assert(Math.abs(log(8,{})-3)<1e-12);
  assert(Math.abs(compileGraphRow("y=\\ln(x)",[])(Math.E,{})-1)<1e-12);
  assert.equal(compileGraphRow("y=\\log(x)",[])(100,{}),2);
  assert(Number.isNaN(log(0,{})));
});

test("an unfamiliar widget name uses the owned explicit plot plan and responds to its parameter", () => {
  const dom = new JSDOM("<main></main>"), document = dom.window.document;
  const state = {
    inputs: [{variable:"k",value:2,min:-8,max:8,step:1}],
    values: {rows:[{id:"row-new",kind:"expression",content:"y=kx+7"}]},
    scene: {plots:[{id:"row-new",kind:"equation",restrictions:[],renderPlan:{kind:"explicit",dependentVariable:"y",relation:"=",expressions:[[
      {type:"identifier",value:"k"},{type:"identifier",value:"x"},{type:"operator",value:"*"},{type:"number",value:7},{type:"operator",value:"+"}
    ]]}}]}
  };
  const data={matched_type:"A_FUTURE_TYPE"};
  const graph=functionGraph({document,theme:"dawn",language:"en",signal:new AbortController().signal,stateKey:"new-type",
    readFile:async()=>undefined,image:()=>document.createElement("img"),attachment:()=>document.createElement("a"),text:()=>document.createElement("span")},data,{state},undefined,"renamed-card");
  const path=()=>graph.querySelector("path[data-curve]")?.getAttribute("d");
  const before=path(); assert(before && before.length>20);
  const slider=graph.querySelector<HTMLInputElement>('input[type=range]')!;slider.value="5";slider.dispatchEvent(new dom.window.Event("input"));
  assert.notEqual(path(),before);assert.equal(learningGraph(data,{state})!.rows[0]!.at!(2,{k:5}),17);
  state.scene.plots[0]!.renderPlan.kind="implicit";assert.equal(learningGraph(data,{state}),undefined);
  dom.window.close();
});
