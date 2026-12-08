import evaluator from "evaluatex/dist/evaluatex.js";
import { isJsonObject, type JsonObject } from "../../../core/contracts/types.mts";

export type GraphParameter = { name: string; value: number; min: number; max: number; step?: number };
export type GraphRow = { id: string; expression: string; color: string; visible: boolean };
const palette = ["#2478c5", "#198363", "#bb851b", "#d46637", "#986ac7", "#168b9d", "#c65089", "#737b35"];
const commands = new Set(
  "sin cos tan asin acos atan sinh cosh tanh sqrt frac abs exp log ln floor ceil".split(" "),
);
const objects = (v: unknown): JsonObject[] => (Array.isArray(v) ? v.filter(isJsonObject) : []);

function mathText(s: string): string {
  return s
    .replace(/\\(?:left|right)(?![a-z])/g, "")
    .replace(/\\(?:cdot|times)\b/g, "*")
    .replace(/\\(?:,|;|!|quad\b|qquad\b)/g, " ")
    .replace(/\\pi\b|π/g, "PI")
    .replace(/−/g, "-")
    .replace(/\\operatorname\{([a-z]+)\}/g, "\\$1")
    .replace(/\\lbrace|\\\{/g, "{")
    .replace(/\\rbrace|\\\}/g, "}");
}

function formulaBody(expression: string): string {
  return mathText(expression)
    .replace(/^\s*(?:y|[a-zA-Z]\(\s*x\s*\))\s*=\s*/, "")
    .trim();
}

function variables(expression: string): string[] {
  const names = new Set<string>();
  for (const match of formulaBody(expression).matchAll(/\\[a-zA-Z]+|[a-zA-Z]+/g)) {
    const word = match[0];
    if (word.startsWith("\\") || commands.has(word) || word === "PI") continue;
    for (const letter of word) if (letter !== "x" && letter !== "e") names.add(letter);
  }
  return [...names];
}

// Evaluatex interprets adjacent letters as one identifier. In the platform's
// Cartesian notation ax and kx mean products of the named lower/upper-case variables.
function numericExpression(source: string, parameters: readonly string[]) {
  const permitted = new Set(["x", "e", ...parameters]);
  // Rewrite a base-qualified log from the innermost call outwards, including
  // nested function arguments. Evaluatex's LaTeX log expects a different arity.
  let expanded = source;
  const baseLog = /\\log_(?:\{([a-zA-Z]|\d+(?:\.\d+)?)\}|([a-zA-Z]|\d+(?:\.\d+)?))\s*([({])/g;
  for (let pass=0; pass<64; pass++) {
    const found=[...expanded.matchAll(baseLog)].at(-1);
    if(!found)break;
    const open=found.index!+found[0].length-1, close=found[3]==="(" ? ")" : "}";
    let depth=1, end=open+1;
    while(end<expanded.length && depth){if(expanded[end]===found[3])depth++;if(expanded[end]===close)depth--;end++;}
    if(depth)throw new TypeError("Unclosed graph logarithm");
    const argument=expanded.slice(open+1,end-1), base=found[1]??found[2];
    expanded=expanded.slice(0,found.index)+"(\\ln("+argument+")/\\ln("+base+"))"+expanded.slice(end);
  }
  const expression = expanded
    .replace(/\\[a-zA-Z]+|[a-zA-Z]+/g, (word) => {
      const name = word.replace(/^\\/, "");
      if (name === "ln") return "log";
      if (name === "log") return "log10";
      if (name === "exp") return "exp";
      if (commands.has(name)) return "\\" + name;
      if (word === "PI") return word;
      if ([...word].some((c) => !permitted.has(c))) throw new TypeError("Unsupported graph symbol");
      return [...word].join("*");
    })
    .replace(/([a-zA-Z0-9})])(?=\\[a-zA-Z])/g, "$1*");
  if (!expression || /[^a-zA-Z0-9\\.+*/^(){}\s-]/u.test(expression))
    throw new TypeError("Unsupported graph operation");
  return evaluator.default(expression, { e: Math.E, PI: Math.PI }, { latex: true });
}

export function compileGraphRow(
  expression: string,
  parameters: readonly string[],
): (x: number, values: Record<string, number>) => number {
  const body = formulaBody(expression);
  const restricted = /\{([^{}]*(?:\\(?:geq?|leq?)\b|[<>≤≥])[^{}]*)\}\s*$/u.exec(body);
  const fn = numericExpression(restricted ? body.slice(0, restricted.index) : body, parameters);
  const bounds = restricted?.[1]
    ?.replace(/\\geq?\b|≥/g, ">=")
    .replace(/\\leq?\b|≤/g, "<=")
    .split(/(<=|>=|<|>)/);
  const terms = bounds?.filter((_, i) => i % 2 === 0).map((s) => numericExpression(s, parameters));
  return (x, values) => {
    const vars = { ...values, x };
    if (bounds && terms)
      for (let i = 0; i + 1 < terms.length; i++) {
        const a = terms[i]!(vars),
          b = terms[i + 1]!(vars),
          op = bounds[2 * i + 1];
        if (!(op === "<" ? a < b : op === ">" ? a > b : op === "<=" ? a <= b : a >= b)) return NaN;
      }
    return fn(vars);
  };
}

export function savedFunctionGraph(data: JsonObject, evidence: JsonObject) {
  let seed: JsonObject = {};
  if (typeof data["encoded_initial_values"] === "string") {
    try {
      const bytes = Uint8Array.from(atob(data["encoded_initial_values"]), (c) => c.charCodeAt(0));
      const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      if (isJsonObject(value)) seed = value;
    } catch {
      /* The human-readable formulas and original picture are independent evidence. */
    }
  }
  const captured = objects(evidence["rows"]);
  const original = objects(seed["rows"]).filter((r) => r["kind"] === "expression");
  const sources = original.length ? original : captured;
  const rows: GraphRow[] = sources
    .map((r, i) => {
      const same = captured.find((c) => c["id"] === r["id"]);
      const color = String(same?.["color"] ?? "");
      const colorIndex = Number(r["colorIndex"] ?? i);
      return {
        id: String(r["id"] ?? i),
        expression: String(r["content"] ?? r["tex"] ?? ""),
        visible: r["visible"] !== false,
        color: /^(?:#[0-9a-f]{3,8}|rgba?\([\d\s.,%/]+\))$/iu.test(color)
          ? color
          : (palette[colorIndex % palette.length] ?? palette[0]!),
      };
    })
    .filter((r) => r.expression.length > 0);
  const names = new Set(rows.flatMap((r) => variables(r.expression)));
  const controls = objects(evidence["parameters"]);
  const parameters: GraphParameter[] = [];
  for (const name of names) {
    const lookup = (r: JsonObject) =>
      String(r["label"] ?? "")
        .replace(/\s+value$/iu, "")
        .trim();
    const matches = controls.filter((p) => lookup(p).toLowerCase() === name.toLowerCase());
    const p = matches.find((p) => lookup(p) === name) ?? (matches.length === 1 ? matches[0] : undefined);
    const min = Number(p?.["min"] ?? -10),
      max = Number(p?.["max"] ?? 10),
      value = Number(p?.["now"] ?? p?.["value"] ?? 1);
    const step = Number(p?.["step"]);
    if (Number.isFinite(min) && Number.isFinite(max) && max > min && Number.isFinite(value))
      parameters.push({
        name,
        min,
        max,
        value: Math.max(min, Math.min(max, value)),
        ...(Number.isFinite(step) && step > 0 ? { step } : {}),
      });
  }
  return { rows, parameters };
}
