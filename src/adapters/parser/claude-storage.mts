import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { isJsonObject, type JsonObject, type JsonValue } from "../../core/contracts/types.mts";
import { parseRecordJson } from "../../core/records/json.mts";

export const CLAUDE_SECTION_TYPE = "application/vnd.cloudig.bytes-v2+json";
const limit = 512 * 1024 * 1024;
const decode = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
function requireSection(ok: unknown): asserts ok {
  if (!ok) throw new TypeError("Invalid Claude archive byte storage");
}
function bytes(data: unknown) {
  requireSection(typeof data === "string" && data.length <= limit * 2);
  const b = Buffer.from(data, "base64");
  requireSection(b.toString("base64") === data);
  return b;
}
function length(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= limit;
}

// Decode inert data only. The digest covers the entire logical pre-storage
// payload, including order, wire text and the separately stored file bytes.
export function restoreClaudeSection(out: JsonObject): JsonObject {
  const z = out["cloudig_section"];
  requireSection(isJsonObject(z) && z["codec"] === "claude-json-gzip/1" && length(z["packed"]) && length(z["bytes"]));
  requireSection(typeof z["wire"] === "boolean");
  const packed = gunzipSync(bytes(z["data"]), { maxOutputLength: z["packed"] });
  requireSection(packed.length === z["packed"]);
  const pair = parseRecordJson(decode.decode(packed));
  requireSection(Array.isArray(pair) && pair.length === 2);
  const [table, body] = pair;
  requireSection(Array.isArray(table) && table.every(s => typeof s === "string") && isJsonObject(body));
  let budget = z["bytes"];
  const expand = (value: JsonValue): JsonValue => {
    if (Array.isArray(value)) return value.map(expand);
    if (!isJsonObject(value)) return value;
    if (Object.hasOwn(value, "cgString")) {
      const i = value["cgString"];
      requireSection(Object.keys(value).length === 1 && typeof i === "number" && Number.isSafeInteger(i) && i >= 0 && i < table.length);
      const s = table[i] as string;
      requireSection((budget -= Buffer.byteLength(s)) >= 0);
      return s;
    }
    for (const k of Object.keys(value)) value[k] = expand(value[k]!);
    return value;
  };
  expand(body);
  if (z["wire"] === true) {
    const c = body["http_capture"];
    requireSection(isJsonObject(c) && c["raw_body_base64"] === null && body["raw_conversation"] === null && typeof c["raw_body_text"] === "string");
    c["raw_body_base64"] = Buffer.from(c["raw_body_text"]).toString("base64");
    body["raw_conversation"] = parseRecordJson(c["raw_body_text"]);
  }
  const src = z["src"], keys = z["keys"];
  requireSection(Array.isArray(src) && Array.isArray(keys) && new Set(keys).size === keys.length);
  for (const i of src) {
    const artifacts = body["artifacts"], data = out["resource_data"];
    requireSection(typeof i === "number" && Number.isSafeInteger(i) && Array.isArray(artifacts) && isJsonObject(data));
    const a = artifacts[i];
    requireSection(isJsonObject(a) && a["source"] === null && typeof a["file_data_ref"] === "string");
    const url = data[a["file_data_ref"]];
    requireSection(typeof url === "string" && /^data:[^,]*;base64,/u.test(url));
    const content = bytes(url.slice(url.indexOf(",") + 1));
    requireSection((budget -= content.length) >= 0);
    a["source"] = decode.decode(content);
  }
  requireSection(keys.length === Object.keys(body).length + Object.keys(out).length - 1);
  const result = Object.fromEntries(keys.map(k => {
    requireSection(typeof k === "string" && k !== "cloudig_section" && Object.hasOwn(body, k) !== Object.hasOwn(out, k));
    return [k, Object.hasOwn(body, k) ? body[k]! : out[k]!];
  }));
  const text = JSON.stringify(result).replace(/</gu,"\\u003c").replace(/\u2028/gu,"\\u2028").replace(/\u2029/gu,"\\u2029");
  requireSection(Buffer.byteLength(text) === z["bytes"] && createHash("sha256").update(text).digest("hex") === z["sha256"]);
  return result;
}
