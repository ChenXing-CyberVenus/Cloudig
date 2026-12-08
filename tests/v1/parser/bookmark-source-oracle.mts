import { createRequire } from "node:module";
import { isJsonObject, type JsonObject } from "../../../src/core/contracts/types.mts";

// Use the exporter's independent readback for expected values in private-sample tests.
const { readBookmarkStorage } = createRequire(import.meta.url)("../../../scripts/read-bookmark-storage.mjs") as {
  readBookmarkStorage: (html: string) => ReadonlyMap<string, unknown>;
};
export function bookmarkPayload(html: string, section: string): JsonObject {
  const payload = readBookmarkStorage(html).get(section);
  if (!isJsonObject(payload)) throw new Error("Missing bookmark section " + section);
  return payload;
}
