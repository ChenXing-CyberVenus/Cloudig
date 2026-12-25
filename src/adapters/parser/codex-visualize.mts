import { createHash } from "node:crypto";
import { isJsonObject, type JsonObject } from "../../core/contracts/types.mts";
import { base64Chunks } from "./embedded-data.mts";

// FileChange is a journal, not a capability to open a local file. Replay only
// validated hunks against the exact predecessor; never offset or fuzzy match.
function applyChange(base: string, diff: string): string | undefined {
  const lines = (s: string) => s.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
  const original = lines(base), edits = lines(diff), result: string[] = [];
  const eol = base.includes("\r\n") ? "\r\n" : "\n";
  let at = 0, i = 0, hunks = 0;
  if (edits[0]?.startsWith("--- ") && edits[1]?.startsWith("+++ ")) i = 2;
  while (i < edits.length) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u.exec(edits[i++]!);
    if (!header) return;
    const removed = Number(header[2] ?? 1), added = Number(header[4] ?? 1);
    const start = Number(header[1]) - (removed ? 1 : 0);
    if (start < at || start > original.length) return;
    while (at < start) result.push(original[at++]!);
    const offset = result.length;
    if (offset !== Number(header[3]) - (added ? 1 : 0)) return;
    hunks++;
    while (i < edits.length && !edits[i]!.startsWith("@@ ")) {
      const line = edits[i++]!, op = line[0];
      if (op !== " " && op !== "+" && op !== "-") return;
      let body = line.slice(1).replace(/\r?\n$/u, "\n");
      if (edits[i]?.trimEnd() === "\\ No newline at end of file") {
        i++; body = body.replace(/\n$/u, "");
      }
      if (op === "+") result.push(body.replace(/\n$/u, eol));
      else {
        const before = original[at++];
        if (before === undefined || before.replace(/\r\n$/u, "\n") !== body) return;
        if (op === " ") result.push(before);
      }
    }
    if (at - start !== removed || result.length - offset !== added) return;
  }
  if (hunks) return result.join("") + original.slice(at).join("");
}

function fileKey(path: unknown): string | undefined {
  if (typeof path !== "string" || !/\.html?$/iu.test(path) || /[\u0000-\u001f]/u.test(path)) return;
  const normal = path.replaceAll("\\", "/");
  return /^[A-Za-z]:\//u.test(normal) ? normal.toLowerCase() : normal;
}

const marker = "\uE200visualize\uE202";
const reference = /^ {0,3}\uE200visualize\uE202(\{.*\})\uE201[ \t]*$/u;

/** One instance per logical transcript, fed in decoded inheritance order. */
export class CodexVisualizations {
  readonly #current = new Map<string, string>();
  readonly #ids = new Map<string, string>();
  readonly resources: JsonObject[] = [];

  observe(item: JsonObject): void {
    if (item["type"] !== "FileChange" || item["status"] !== "completed" || !isJsonObject(item["changes"])) return;
    for (const [name, change] of Object.entries(item["changes"])) {
      const key = fileKey(name);
      if (!key || !isJsonObject(change)) continue;
      const previous = this.#current.get(key);
      this.#current.delete(key);
      if (change["type"] === "add" && typeof change["content"] === "string") this.#current.set(key, change["content"]);
      if (change["type"] !== "update") continue;
      const target = change["move_path"] == null ? key : fileKey(change["move_path"]);
      if (!target) continue;
      this.#current.delete(target);
      const diff = change["unified_diff"];
      if (previous === undefined || typeof diff !== "string") continue;
      const next = diff === "" && change["move_path"] ? previous : applyChange(previous, diff);
      if (next !== undefined) this.#current.set(target, next);
    }
  }

  #block(raw: string): JsonObject | undefined {
    let ref: unknown;
    try { ref = JSON.parse(raw); } catch { return; }
    if (!isJsonObject(ref)) return;
    const path = ref["path"], key = fileKey(path);
    if (!key || typeof path !== "string") return;
    const name = path.replaceAll("\\", "/").split("/").at(-1)!;
    const entry = /[:#?%]/u.test(name) ? "index.html" : name;
    const title = typeof ref["title"] === "string" && ref["title"].trim() && [...ref["title"]].length <= 4096 ? ref["title"] : undefined;
    const source = this.#current.get(key);
    if (!source?.trim()) {
      // Keep the slot and metadata, without inventing prose on behalf of
      // the speaker or promising an executable entry we could not recover.
      const marker = "missing:" + key;
      let resource = this.#ids.get(marker);
      if (!resource) {
        resource = "r" + (this.resources.length + 1);
        this.#ids.set(marker, resource);
        this.resources.push({ id: resource, kind: "file", availability: "missing", name, mime: "text/html" });
      }
      return { type: "attachment", resource, ...(title ? { text: title } : {}) };
    }
    const bytes = Buffer.from(source), sha256 = createHash("sha256").update(bytes).digest("hex");
    let resource = this.#ids.get(sha256);
    if (!resource) {
      resource = "r" + (this.resources.length + 1);
      this.#ids.set(sha256, resource);
      this.resources.push({ id: resource, kind: "file", availability: "embedded", name: entry, mime: "text/html",
        bytes: bytes.length, sha256, data_base64: base64Chunks(bytes) });
    }
    return { type: "box", source: "codex_visualize", format: "html", entry, files: [{ path: entry, resource }],
      ...(title ? { title } : {}), ...(ref["mode"] === "wide" ? { data: { mode: "wide" } } : {}) };
  }

  project(block: JsonObject): JsonObject[] {
    const text = block["text"];
    if (block["type"] !== "markdown" || typeof text !== "string" || !text.includes(marker)) return [block];
    const out: JsonObject[] = [];
    let from = 0, fence = "";
    const prose = (end: number) => {
      const part = text.slice(from, end);
      if (part.trim()) out.push({ ...block, text: part });
    };
    for (const row of text.matchAll(/[^\n]*\n|[^\n]+$/gu)) {
      const line = row[0].replace(/\r?\n$/u, "");
      const tick = /^ {0,3}(\x60{3,}|~{3,})(.*)$/u.exec(line);
      if (fence) {
        if (tick?.[1]?.startsWith(fence) && !tick[2]?.trim()) fence = "";
        continue;
      }
      if (tick) { fence = tick[1]!; continue; }
      const raw = reference.exec(line)?.[1], work = raw && this.#block(raw);
      if (!work) continue;
      prose(row.index); out.push(work); from = row.index + row[0].length;
    }
    if (!out.length) return [block];
    prose(text.length);
    return out;
  }
}
