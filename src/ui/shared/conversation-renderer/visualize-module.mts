import { parse, type Node } from "acorn";
import type { InteractiveFile } from "./interactive-protocol.mts";

/** Saved modules can use import.meta.url to determine the version of their
 * own distribution. Blob URLs lose its pathname. Restore the witnessed URL
 * only in executable expressions in the runtime copy, never in quoted source.
 * This neither fetches a URL nor bypasses the module's version check. */
export function visualModuleBytes(file: InteractiveFile): string | ArrayBuffer {
  const addresses = file.aliases?.filter(alias => /^https:\/\//u.test(alias));
  if (addresses?.length !== 1 || !/^(?:text|application)\/(?:java|ecma)script\b/iu.test(file.mime)) return file.bytes;
  const source = new TextDecoder().decode(file.bytes);
  if (!source.includes("import.meta")) return file.bytes;
  let program: Node;
  try { program = parse(source, { ecmaVersion: "latest", sourceType: "module" }); }
  catch { return file.bytes; }
  const text = JSON.stringify(addresses[0]);
  const ranges: Node[] = [], pending: unknown[] = [program];
  while (pending.length) {
    const node = pending.pop();
    if (!node || typeof node !== "object") continue;
    if ("type" in node && node.type === "MemberExpression") {
      const expr = node as import("acorn").MemberExpression;
      if (expr.object.type === "MetaProperty" && expr.object.meta.name === "import" &&
          expr.object.property.name === "meta" && !expr.computed &&
          expr.property.type === "Identifier" && expr.property.name === "url") {
        ranges.push(expr);
        continue;
      }
    }
    for (const value of Object.values(node)) if (value && typeof value === "object") pending.push(value);
  }
  if (!ranges.length) return file.bytes;
  let offset = 0, output = "";
  for (const {start, end} of ranges.sort((a,b) => a.start-b.start)) {
    output += source.slice(offset, start) + text;
    offset = end;
  }
  return output + source.slice(offset);
}
