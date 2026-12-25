import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { Ajv2020 } from "ajv/dist/2020.js";
import { isInboxSource } from "../../core/records/layout.mts";
import { parseRecordJson } from "../../core/records/json.mts";
import { resolveRecordPath, type RecordChange } from "../storage/record-store.mts";
import { writeRecordInternalJson } from "../storage/record-projection.mts";
import schema from "./inbox-arrivals.schema.json" with { type: "json" };

type Arrival = { sha256: string; imported_at: string; basis: "import" | "first_seen"; physical?: string };
type Register = { schema: string; files: Record<string, Arrival> };
type Observed = { path: string; stamp: string; sha256: string };
const valid = new Ajv2020({ strict: true }).compile<Register>(schema);
const filename = "appdata/imports/inbox.json";
const missing = (e: unknown) => e instanceof Error && "code" in e && e.code === "ENOENT";
const physicalId = (stamp: string) => {
  const [volume, id] = stamp.split(":");
  return volume && id && id !== "0" ? volume + ":" + id : undefined;
};

// This is a Library fact. No index, modification time, or capture timestamp can recreate it.
async function load(root: string) {
  let data: Buffer;
  try { data = await readFile(await resolveRecordPath(root, filename)); }
  catch (e) {
    if (!missing(e)) throw e;
    return { files: {} as Register["files"], expected: null };
  }
  const value = parseRecordJson(data.toString("utf8"));
  if (!valid(value) || Object.entries(value.files).some(([p, a]) =>
    !isInboxSource(p) || !Number.isFinite(Date.parse(a.imported_at)) || new Date(a.imported_at).toISOString() !== a.imported_at))
    throw new TypeError("入库时间登记损坏或版本不受支持。 / Invalid Inbox arrival register: " + filename);
  return { files: value.files, expected: createHash("sha256").update(data).digest("hex") };
}
function encode(files: Register["files"]) {
  const value = { schema: schema.properties.schema.const, files };
  if (!valid(value)) throw new TypeError("Invalid Inbox arrival");
  return JSON.stringify(value) + "\n";
}

// No-replace import and its arrival share the transaction, including rollback.
export async function recordArrival(root: string, path: string, sha256: string): Promise<RecordChange> {
  const { files, expected } = await load(root);
  files[path] = { sha256, imported_at: new Date().toISOString(), basis: "import" };
  return { action: "binary", path: filename, data: Buffer.from(encode(files)), expected };
}

// The caller owns the Library writer lock. Use one durable write for an entire scan.
export async function observeArrivals(root: string, observed: readonly Observed[], at: string) {
  const { files } = await load(root);
  const seen = new Set(observed.map(s => s.path));
  const moved = new Map<string, Arrival | null>();
  let changed = false;
  for (const [path, entry] of Object.entries(files)) {
    if (seen.has(path)) continue;
    // A concurrent import after enumeration must survive this older scan.
    try { await lstat(await resolveRecordPath(root, path)); continue; }
    catch (e) { if (!missing(e)) throw e; }
    if (entry.physical) {
      const key = entry.physical + ":" + entry.sha256;
      moved.set(key, moved.has(key) ? null : entry);
    }
    delete files[path];
    changed = true;
  }
  for (const s of observed) {
    const physical = physicalId(s.stamp), previous = files[s.path];
    if (previous?.sha256 === s.sha256 && previous.physical === physical) continue;
    if (previous?.sha256 !== s.sha256) {
      // Do not replace a newer, confirmed import with stale enumeration results.
      const info = await lstat(await resolveRecordPath(root, s.path), { bigint: true });
      if ([info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":") !== s.stamp)
        throw new TypeError("来源文件已变化，请刷新。 / Source changed during Inbox scan.");
    }
    const key = physical + ":" + s.sha256;
    const original = previous?.sha256 === s.sha256 ? previous : moved.get(key);
    moved.delete(key);
    files[s.path] = { sha256: s.sha256, imported_at: original?.imported_at ?? at,
      basis: original?.basis ?? "first_seen", ...(physical ? { physical } : {}) };
    changed = true;
  }
  if (changed) await writeRecordInternalJson(root, filename, encode(files));
  return files;
}

export async function renameArrival(root: string, from: string, to: string, sha256: string): Promise<RecordChange> {
  const { files, expected } = await load(root);
  const prior = files[from];
  if (!prior || prior.sha256 !== sha256) throw new TypeError("入库记录已变化，请刷新。 / Inbox entry changed. Refresh first.");
  files[to] = prior;
  delete files[from];
  return { action:"binary", path:filename, data:Buffer.from(encode(files)), expected };
}
