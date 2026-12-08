import { isJsonObject, type JsonObject } from "../../../core/contracts/types.mts";
import { compileGraphRow, type GraphRow, type GraphParameter } from "./function-graph-math.mts";

type Values = Record<string, number>;
type Fn = (coordinate: number, v: Values) => number;
type Series = GraphRow & { at?: Fn; vertical?: boolean };
type Point = { x: number; y: number; label: string; move?: (x: number, y: number) => [string, number] };
type Geometry = { points: Point[]; lines: number[][]; unit?: boolean; readout: string };
export type LearningGraph = {
  rows: Series[];
  parameters: GraphParameter[];
  bounds?: number[];
  geometry?: (v: Values) => Geometry;
  initial?: boolean;
};
const obj = (v: unknown): JsonObject => (isJsonObject(v) ? v : {});
const list = (v: unknown): JsonObject[] => (Array.isArray(v) ? v.filter(isJsonObject) : []);
const unary: Record<string, (a: number) => number> = {
  neg: (a) => -a,
  ln: Math.log,
  log10: Math.log10,
  exp: Math.exp,
  abs: Math.abs,
  sqrt: Math.sqrt,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  sign: Math.sign,
};
const binary: Record<string, (a: number, b: number) => number> = {
  "+": (a, b) => a + b,
  "-": (a, b) => a - b,
  "*": (a, b) => a * b,
  "/": (a, b) => a / b,
  "^": (a, b) => a ** b,
};
// A native render plan contains postfix arithmetic only. Verify the whole
// expression before sampling so a missing operation never becomes a zero.
export function compilePostfix(tokens: unknown, names: readonly string[], axis = "x"): Fn | undefined {
  if (!Array.isArray(tokens) || !tokens.length || tokens.length > 4096) return;
  const ops: ((s: number[], x: number, v: Values) => void)[] = [];
  let depth = 0;
  for (const item of tokens) {
    const { type, value } = obj(item);
    if (type === "number" && typeof value === "number" && Number.isFinite(value)) {
      depth++;
      ops.push((s) => {
        s.push(value);
      });
    } else if (
      type === "identifier" &&
      typeof value === "string" &&
      [axis, "e", "pi", ...names].includes(value)
    ) {
      depth++;
      ops.push((s, x, v) => {
        s.push(value === axis ? x : value === "pi" ? Math.PI : value === "e" ? Math.E : v[value]!);
      });
    } else if (
      type === "operator" &&
      typeof value === "string" &&
      Object.hasOwn(binary, value) &&
      depth >= 2
    ) {
      depth--;
      ops.push((s) => {
        const b = s.pop()!;
        s.push(binary[value]!(s.pop()!, b));
      });
    } else if (
      type === "function" &&
      typeof value === "string" &&
      Object.hasOwn(unary, value) &&
      depth >= 1
    ) {
      ops.push((s) => {
        s.push(unary[value]!(s.pop()!));
      });
    } else return;
  }
  if (depth === 1)
    return (x, v) => {
      const s: number[] = [];
      for (const op of ops) op(s, x, v);
      return s[0]!;
    };
}
const fmt = (n: number) => (Number.isFinite(n) ? String(Number(n.toFixed(6))) : "—");
const palette = ["#2478c5", "#198363", "#a46b08", "#d46637", "#986ac7", "#168b9d", "#c65089", "#737b35"];
const row = (id: string, expression: string, at: Fn, color = palette[0]!): Series => ({
  id,
  expression,
  at,
  color,
  visible: true,
});
function initialValues(d: JsonObject): JsonObject {
  try {
    return obj(
      JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(
          Uint8Array.from(atob(String(d["encoded_initial_values"])), (c) => c.charCodeAt(0)),
        ),
      ),
    );
  } catch {
    return {};
  }
}
export function learningGraph(d: JsonObject, evidence: JsonObject): LearningGraph | undefined {
  const type = d["matched_type"],
    captured = isJsonObject(evidence["state"]),
    state = obj(evidence["state"]),
    v = captured ? obj(state["values"]) : initialValues(d);
  const scene = obj(state["scene"]),
    fields = list(state["inputs"]);
  const viewport = obj(scene["viewport"]),
    bounds = obj(viewport["bounds"]);
  const domain =
    Array.isArray(viewport["xDomain"]) && Array.isArray(viewport["yDomain"])
      ? [...viewport["xDomain"], ...viewport["yDomain"]]
      : [bounds["xMin"], bounds["xMax"], bounds["yMin"], bounds["yMax"]];
  const validBounds =
    domain.length === 4 &&
    domain.every((n) => typeof n === "number" && Number.isFinite(n)) &&
    Number(domain[1]) > Number(domain[0]) &&
    Number(domain[3]) > Number(domain[2]);
  const parameters: GraphParameter[] = fields.map((p) => ({
    name: String(p["variable"]),
    value: Number(p["value"]),
    min: Number(p["min"]),
    max: Number(p["max"]),
    step: Number(p["step"]),
  }));
  if (
    parameters.some(
      (p) =>
        !p.name ||
        ![p.min, p.max, p.step, p.value].every(Number.isFinite) ||
        p.min >= p.max ||
        p.step! <= 0 ||
        p.value < p.min ||
        p.value > p.max,
    ) ||
    new Set(parameters.map((p) => p.name)).size !== parameters.length
  )
    return;
  const model: LearningGraph = {
    parameters,
    rows: [],
    ...(validBounds ? { bounds: domain as number[] } : {}),
    initial: !captured,
  };
  if (captured && Array.isArray(scene["plots"]) && scene["plots"].length && Array.isArray(v["rows"]) && v["rows"].length) {
    const plots = list(scene["plots"]),
      rows = list(v["rows"]),
      names = parameters.map((p) => p.name);
    const constants: Values = Object.create(null);
    for (const [key, n] of Object.entries(obj(scene["constants"])))
      if (typeof n === "number" && Number.isFinite(n)) constants[key] = n;
    if (
      !plots.length ||
      rows.length !== plots.length ||
      rows.some(r=>typeof r["id"] !== "string" || !r["id"] || typeof r["content"] !== "string" || (r["kind"] !== undefined && r["kind"] !== "expression")) ||
      new Set(rows.map(r=>r["id"])).size !== rows.length ||
      new Set(plots.map((p) => p["id"])).size !== plots.length
    )
      return;
    for (const r of rows) {
      const plot = plots.find((p) => p["id"] === r["id"]),
        plan = obj(plot?.["renderPlan"]),
        vertical = plan["dependentVariable"] === "x",
        expressions = plan["expressions"];
      if (
        !plot ||
        plot["kind"] !== "equation" ||
        plan["kind"] !== "explicit" ||
        plan["relation"] !== "=" ||
        !["x", "y"].includes(String(plan["dependentVariable"])) ||
        !Array.isArray(expressions) ||
        expressions.length !== 1
      )
        return;
      const fn = compilePostfix(expressions[0], [...names, ...Object.keys(constants)], vertical ? "y" : "x"),
        restrictions = plot["restrictions"];
      if (
        !fn ||
        !Array.isArray(restrictions) ||
        !restrictions.every(
          (b) =>
            isJsonObject(b) &&
            ["x", "y"].includes(String(b["axis"])) &&
            typeof b["value"] === "number" &&
            typeof b["inclusive"] === "boolean" &&
            typeof b["minimum"] === "boolean",
        )
      )
        return;
      const hasConstants = Object.keys(constants).length > 0;
      const limits = list(restrictions),
        at: Fn = (n, variables) => {
          const value = fn(n, hasConstants ? { ...constants, ...variables } : variables);
          for (const b of limits) {
            const coord = b["axis"] === (vertical ? "x" : "y") ? value : n,
              delta = (coord - Number(b["value"])) * (b["minimum"] ? 1 : -1);
            if (!(b["inclusive"] ? delta >= 0 : delta > 0)) return NaN;
          }
          return value;
        };
      const color = String(plot["color"] ?? "");
      model.rows.push({
        ...row(
          String(r["id"]),
          String(r["content"]),
          at,
          /^#[\da-f]{6}$/i.test(color) ? color : palette[model.rows.length % palette.length],
        ),
        vertical,
        visible: r["visible"] !== false,
      });
    }
    return model;
  }
  const series = list(scene["series"]),
    known = (id: string, names: string[]) =>
      compilePostfix(series.find((p) => p["id"] === id)?.["rpn"], names);
  function control(name: string, key: string, min: number, max: number, step: number) {
    const value = v[key];
    if (typeof value !== "number" || !Number.isFinite(value)) return false;
    if (!captured) parameters.push({ name, value, min, max, step });
    const p = parameters.find((p) => p.name === name);
    return !!p && Math.abs(p.value - value) < 1e-6;
  }
  if (type === "UNIT_CIRCLE" && control("\\theta", "angleDeg", 0, 360, 1)) {
    model.bounds = [-1.72, 1.72, -1.35, 1.35];
    model.geometry = (p) => {
      const deg = p["\\theta"]!,
        a = (deg * Math.PI) / 180,
        x = Math.cos(a),
        y = Math.sin(a);
      return {
        unit: true,
        lines: [
          [0, 0, x, y],
          [x, 0, x, y],
        ],
        points: [
          { x, y, label: "P", move: (u, v) => ["\\theta", ((Math.atan2(v, u) * 180) / Math.PI + 360) % 360] },
        ],
        readout: `θ = ${fmt(deg)}°　(cos θ, sin θ) = (${fmt(x)}, ${fmt(y)})`,
      };
    };
  } else if (
    type === "DERIVATIVE_AS_SECANT" &&
    control("h", "h", 0.05, 4, 0.05) &&
    typeof v["xValue"] === "number"
  ) {
    const x = v["xValue"];
    let f = known("function", []);
    if (!captured)
      try {
        f = compileGraphRow(String(v["functionExpression"]), []);
      } catch {
        return;
      }
    if (!f) return;
    const fn = f,
      y = fn(x, {}),
      slope = (h: number) => (fn(x + h, {}) - y) / h;
    const t =
      known("tangent", []) ??
      ((u: number) => y + ((u - x) * (fn(x + 0.00001, {}) - fn(x - 0.00001, {}))) / 0.00002);
    model.rows.push(
      row("function", "f(x)", fn),
      row("secant", "l_h(x)", (u, p) => y + (u - x) * slope(p["h"]!), palette[1]),
      row("tangent", "l_0(x)", t, palette[2]),
    );
    model.geometry = (p) => {
      const h = p["h"]!,
        z = fn(x + h, {});
      return {
        points: [
          { x, y, label: "P" },
          { x: x + h, y: z, label: "Q", move: (u) => ["h", u - x] },
        ],
        lines: [
          [x, y, x + h, y],
          [x + h, y, x + h, z],
        ],
        readout: `[f(a+h) − f(a)] / h = ${fmt(slope(h))}`,
      };
    };
  } else if (
    type === "LOGARITHM_INVERSE_EXPONENTIAL" &&
    control("b", "base", 1.2, 4, 0.1) &&
    control("x", "input", -1.5, 1.5, 0.1)
  ) {
    const exp = captured ? known("exponential", ["b"]) : (x: number, p: Values) => p["b"]! ** x;
    const log = captured
      ? known("logarithm", ["b"])
      : (x: number, p: Values) => Math.log(x) / Math.log(p["b"]!);
    if (!exp || !log) return;
    model.rows.push(
      row("exponential", "b^x", exp),
      row("logarithm", "\\log_b(x)", log, palette[1]),
      row("reflection", "y=x", (x) => x, palette[2]),
    );
    model.geometry = (p) => {
      const x = p["x"]!,
        y = exp(x, p);
      return {
        points: [
          { x, y, label: "P", move: (u) => ["x", u] },
          { x: y, y: x, label: "Q", move: (_u, v) => ["x", v] },
        ],
        lines: [[x, y, y, x]],
        readout: `${fmt(p["b"]!)}^${fmt(x)} = ${fmt(y)}　⇔　log₍${fmt(p["b"]!)}₎(${fmt(y)}) = ${fmt(x)}`,
      };
    };
  } else return;
  return model;
}
