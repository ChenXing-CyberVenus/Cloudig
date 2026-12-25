import { isJsonObject, type JsonObject, type JsonValue } from "../contracts/types.mts";
import resourceLimits from "../contracts/machine/resource-limits.json" with { type: "json" };
import codes from "./limitation-codes.json" with { type: "json" };

export const rows = (v: JsonValue | undefined): JsonObject[] => Array.isArray(v) ? v as JsonObject[] : [];
export function messageId(step: JsonObject): string {
  return String(step["id"] ?? (step["ref"] as JsonObject | undefined)?.["id"]);
}
export function checkConversationWrite(record: JsonObject): void {
  if (!Array.isArray(record["messages"])) return;
  const bytes = resourceLimits.base64_decoded_chunk_bytes;
  for (const resource of rows(record["resources"])) {
    const parts = resource["data_base64"];
    if (!Array.isArray(parts)) continue;
    for(const [i,part] of parts.entries()){
      const size=typeof part==="string"?Buffer.byteLength(part,"base64"):0;
      if (!size || size>bytes || (i<parts.length-1 && size!==bytes))
        throw new TypeError("Invalid embedded resource segment size");
    }
  }
  for (const item of rows(record["limitations"])) {
    const code = String(item["code"]);
    if (!Object.hasOwn(codes,code)) throw new TypeError("Unregistered Conversation limitation: " + code);
  }
}

export type SequenceVisitor = {
  message: (message: JsonObject, path: string) => void;
  leave?: (id: string) => void;
  reuse?: (id: string, path: string) => void;
  fork?: (fork: JsonObject, path: string, terminal: boolean) => void;
};

/** Walk written definitions, never follow references or materialize shared subtrees. */
export function visitSequence(sequence: JsonObject[], visitor: SequenceVisitor, base="/messages"): void {
  for (const [i, step] of sequence.entries()) {
    const path = base + "/" + i;
    if (step["branches"]) {
      visitor.fork?.(step,path,i === sequence.length-1);
      for (const [j,branch] of (step["branches"] as JsonObject[][]).entries())
        visitSequence(branch,visitor,path + "/branches/" + j);
    } else if (step["id"] !== undefined) {
      visitor.message(step,path);
      if (step["messages"]) visitSequence(rows(step["messages"]),visitor,path + "/messages");
      visitor.leave?.(String(step["id"]));
    } else visitor.reuse?.(messageId(step),path);
  }
}

/** One row per stored definition, including unopened branches and independent replies. */
export function messageDefinitions(record: JsonObject): JsonObject[] {
  const tree = record["messages"];
  if (isJsonObject(tree)) return rows(tree["items"]);
  const items: JsonObject[] = [];
  visitSequence(rows(tree),{message(m) { items.push(m); }});
  return items;
}

export function messageRange(items: readonly JsonObject[]): JsonObject | undefined {
  let min=Infinity, max=-Infinity;
  for (const m of items) {
    if (typeof m["timestamp"] !== "string") continue;
    const at=Date.parse(m["timestamp"]);
    if (Number.isFinite(at)) { min=Math.min(min,at); max=Math.max(max,at); }
  }
  return min===Infinity ? undefined : {start:new Date(min).toISOString(),end:new Date(max).toISOString()};
}
