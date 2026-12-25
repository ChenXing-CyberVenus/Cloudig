import { createHash } from "node:crypto";
import { isJsonObject, type JsonObject, type JsonValue } from "../../core/contracts/types.mts";
import type { AdapterParseContext, SourceMessageFacts } from "../../app/parser/adapter.mts";
import { base64Chunks, embeddedBase64DataUrl } from "./embedded-data.mts";

export const obj = (v: unknown): JsonObject => isJsonObject(v) ? v : {};
export const list = (v: unknown): JsonObject[] => Array.isArray(v) ? v.filter(isJsonObject) : [];
export const str = (v: unknown): string => typeof v === "string" ? v : typeof v === "number" ? String(v) : "";
export const web = (v: unknown): string => {
  if (typeof v !== "string" || !/^https?:\/\//i.test(v)) return "";
  try { return new URL(v).href; } catch { return ""; }
};
export function iso(v: unknown): string | undefined {
  if (typeof v !== "number" && (typeof v !== "string" || !v)) return;
  const d = new Date(v);
  if (Number.isFinite(d.valueOf()) && d.getUTCFullYear() > 0 && d.getUTCFullYear() < 10000) return d.toISOString();
}
export function safeVirtualPath(path: string): boolean {
  return !/[\\\u0000-\u001f:#?%]/u.test(path) && path.split("/").every(piece => !!piece && piece !== "." && piece !== "..");
}

type Binary = { sha256: string; mime: string; byteLength: number; dataBase64: string[] };
/** One byte body per content hash; each owner retains its own block/virtual path. */
export class SurfaceRecord {
  readonly resources: JsonObject[] = [];
  readonly messages: JsonObject[] = [];
  readonly sources: JsonObject[] = [];
  readonly limitations: JsonObject[] = [];
  readonly #byHash = new Map<string, string>();
  readonly #ids = new Set<string>();
  readonly #ctx: AdapterParseContext;
  constructor(ctx: AdapterParseContext) { this.#ctx = ctx; }
  binary(bytes: Binary, kind: string, name?: string, original?: JsonObject): string {
    const known = this.#byHash.get(bytes.sha256);
    if (known) return known;
    const id = "r" + (this.resources.length + 1);
    this.resources.push({ id, kind, availability: "embedded", ...(name ? { name } : {}), mime: bytes.mime,
      bytes: bytes.byteLength, sha256: bytes.sha256, data_base64: bytes.dataBase64, ...(original ? { original } : {}) });
    this.#byHash.set(bytes.sha256, id);
    return id;
  }
  dataUri(url: string, kind: string, name?: string, sha?: string, length?: number, original?: JsonObject): string {
    // Validate each supplied body before content deduplication, even for a repeated declared hash.
    const body = embeddedBase64DataUrl(url);
    if ((sha && body.sha256 !== sha) || (length !== undefined && body.byteLength !== length)) throw new TypeError("Archive resource integrity mismatch");
    return this.binary(body, kind, name, original);
  }
  file(text: string, name: string, mime = "text/html"): string {
    const bytes = Buffer.from(text, "utf8");
    return this.binary({ mime, byteLength: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), dataBase64: base64Chunks(bytes) }, "file", name);
  }
  unavailable(kind: string, name: string, mime: string, status: string, url = "", original?: JsonObject): string {
    const id = "r" + (this.resources.length + 1);
    this.resources.push({ id, kind, ...(name ? { name } : {}), ...(mime ? { mime } : {}), ...(original ? { original } : {}),
      ...(web(url) ? { url: web(url), availability: "external" } : { availability: status === "metadata_only" ? "metadata_only" : "missing" }) });
    return id;
  }
  source(url: string, title: string): string {
    const id = "ref" + (this.sources.length + 1);
    this.sources.push({ id, kind: "web", url, ...(title ? { title } : {}) });
    return id;
  }
  observe(block: JsonObject, facts: SourceMessageFacts): JsonObject {
    this.#ctx.record?.block(block, facts);
    return block;
  }
  push(id: string, role: string, time: string | undefined, content: JsonObject[], who: SourceMessageFacts = {}): void {
    if (!id || this.#ids.has(id)) throw new TypeError("Missing or duplicate source event identifier");
    this.#ids.add(id);
    const parent = str(this.messages.at(-1)?.["id"]);
    this.#ctx.record?.message(this.messages.length, { ...who, id, role, ...(parent ? { parent } : {}) });
    this.messages.push({ id, role, ...(parent ? { parent } : {}), ...(time ? { timestamp: time } : {}), content });
  }
  finish(platform: string, profile: string, locator: string, title: string, url: string, models: Set<string> = new Set()): JsonObject {
    const { manifest, source } = this.#ctx;
    const version = str(manifest["exporter_version"] ?? obj(manifest["exporter"])["version"]);
    const times = this.messages.map(m => str(m["timestamp"])).filter(Boolean).sort();
    const dates: Record<string, JsonValue> = {};
    if (times.length) dates["message_time"] = { start: times[0]!, ...(times[0] !== times.at(-1) ? { end: times.at(-1)! } : {}) };
    return {
      platform, ...(title ? { title } : {}), source: { file: source.file, bytes: source.bytes, sha256: source.sha256,
        format: "exporter-html", profile, ...(locator ? { locator } : {}), ...(web(url) ? { url: web(url) } : {}),
        ...(version ? { exporter: { id: platform + "-bookmarklet", version } } : {}) },
      messages: this.messages, ...dates, ...(models.size ? { models: [...models] } : {}),
      ...(this.resources.length ? { resources: this.resources } : {}), ...(this.sources.length ? { sources: this.sources } : {}),
      ...(this.limitations.length ? { limitations: this.limitations } : {})
    };
  }
}
