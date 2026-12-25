import { isJsonObject, type JsonObject } from "../../core/contracts/types.mts";

// Physical storage only. Keep the exact declaration text, including duplicate
// properties and their order. Never interpret styles in the archive host.
export class BookmarkStyles {
  readonly attribute: string;
  readonly #rules: string[];

  constructor(kind: "paint" | "css", body: string) {
    this.attribute = kind === "paint" ? "data-cg-p" : "data-cg-s";
    const pattern = kind === "paint" ? /^\[data-cg-p="(\d+)"\]\{([^\r\n<>{}&]+)\}$/u : /^\[data-cg-s="(\d+)"\]\{([^{}<>]+)\}$/u;
    this.#rules = body.split("\n").map((rule, i) => {
      const row = pattern.exec(rule);
      if (!row || row[1] !== String(i)) throw new TypeError("Invalid archive style dictionary");
      return row[2]!.replaceAll('"', "&quot;");
    });
  }

  // Only real attributes in reading markup, never strings in a title, script,
  // CSS, or code example. Skip quoted values without regexp backtracking.
  expand(html: string): string {
    if (!html.includes(this.attribute)) return html;
    const parts: string[] = [];
    let last = 0;
    const start = /<!--[^\0]*?-->|<(script|style|textarea|title)\b|<[a-z][a-z0-9:-]*\b/giu;
    for (let m; (m = start.exec(html));) {
      if (m[0].startsWith("<!--")) continue;
      let from = start.lastIndex, changed = false;
      for (; from < html.length && html[from] !== ">"; from++) {
        const c = html[from]!;
        if (c === '"' || c === "'") {
          from = html.indexOf(c, from + 1);
          if (from < 0) throw new TypeError("Unclosed archive attribute");
        } else if (c === " " && html.startsWith(this.attribute, from + 1)) {
          const value = from + 1 + this.attribute.length;
          if (!html.startsWith('="', value) || changed) throw new TypeError("Invalid shared style attribute");
          const end = html.indexOf('"', value + 2);
          const id = html.slice(value + 2, end);
          if (end < 0 || !/^(0|[1-9]\d*)$/u.test(id) || !Object.hasOwn(this.#rules, id))
            throw new TypeError("Unresolved archive style reference");
          parts.push(html.slice(last, from), ' style="', this.#rules[Number(id)]!, '"');
          last = end + 1;
          from = end;
          changed = true;
        }
      }
      if (m[1]) {
        const close = html.indexOf("</" + m[1] + ">", from);
        if (close < 0) throw new TypeError("Unclosed archive raw text");
        from = close + m[1].length + 2;
      }
      start.lastIndex = from + 1;
    }
    return parts.length ? parts.join("") + html.slice(last) : html;
  }

  expandTree(data: JsonObject): void {
    for (const key of ["rendered_nodes", "rendered_turns"]) {
      const group = data[key];
      if (Array.isArray(group)) {
        for (const [i, value] of group.entries()) if (typeof value === "string") group[i] = this.expand(value);
        continue;
      }
      if (!isJsonObject(group)) continue;
      for (const [id, value] of Object.entries(group)) if (typeof value === "string") group[id] = this.expand(value);
    }
  }
}

export function readBookmarkStyles(head: string): BookmarkStyles | undefined {
  const markers = [...head.matchAll(/<style id="cloudig-(css|paint)-v(\d+)">/gu)];
  const marker = markers[0];
  if (!marker) return;
  const at = marker.index + marker[0].length, end = head.indexOf("</style>", at);
  if (markers.length !== 1 || marker[2] !== "1" || end < 0) throw new TypeError("Invalid archive style header");
  return new BookmarkStyles(marker[1] === "css" ? "css" : "paint", head.slice(at, end));
}
