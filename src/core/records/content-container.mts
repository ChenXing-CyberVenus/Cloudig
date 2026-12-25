import type { JsonObject } from "../contracts/types.mts";

/** Reading projection only. Never changes an archived 1.0.1 block in place. */
export function containerDisplay(value: JsonObject): "box" | "window" | undefined {
  const kind = value["type"];
  if (kind === "box" || kind === "window") return kind;
  if (kind === "interactive" && (value["display"] === "box" || value["display"] === "window")) return value["display"];
  return undefined;
}

// Earlier Mistral adapters emitted every saved canvas as a Window. Give those
// existing records the inline view without changing the archive or its marks.
const legacyCanvas = new Map<string, string[]>([
  ["chat.mistral.ai_html", ["html"]], ["chat.mistral.ai_react", ["react"]],
  ["chat.mistral.ai_document", ["document"]], ["chat.mistral.ai_table", ["document"]],
  ["chat.mistral.ai_spreadsheet", ["document"]], ["chat.mistral.ai_presentation", ["document"]],
  ["chat.mistral.ai_slides", ["slides", "document"]]
]);

export function inlineWork(value: JsonObject): boolean {
  const mode = containerDisplay(value), format = String(value["format"]);
  if (mode === "box") return ["html", "react", "svg", "document", "slides"].includes(format);
  return mode === "window" && legacyCanvas.get(String(value["source"]))?.includes(format) === true;
}
