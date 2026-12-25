import { DatabaseSync } from "node:sqlite";
import type { SessionInputs } from "./agent-session.mts";

// Antigravity App's recorded step envelope. Descend only the two declared
// paths carrying (call id, name); arbitrary text and nested payloads cannot
// create a tool identity. Unknown layouts fall back to the transcript.
function members(blob: Uint8Array, wanted: number): Uint8Array[] {
  let pos = 0;
  const found: Uint8Array[] = [];
  function integer() {
    let value = 0;
    for (let shift = 0; shift < 10; shift++) {
      const byte = blob[pos++];
      if (byte === undefined) throw new Error("Incomplete field");
      if (shift < 5) value += (byte & 127) * 2 ** (7 * shift);
      if (!(byte & 128)) return value;
    }
    throw new Error("Invalid field");
  }
  while (pos < blob.length) {
    const tag = integer(),
      wire = tag % 8,
      field = Math.floor(tag / 8);
    if (!field) throw new Error("Invalid field");
    if (wire === 2) {
      const length = integer(),
        end = pos + length;
      if (end > blob.length) throw new Error("Incomplete step");
      if (field === wanted) found.push(blob.subarray(pos, end));
      pos = end;
    } else if (wire === 0) integer();
    else if (wire === 1) pos += 8;
    else if (wire === 5) pos += 4;
    else throw new Error("Unknown step layout");
    if (pos > blob.length) throw new Error("Incomplete step");
  }
  return found;
}
export function antigravityToolSteps(file: string, sessionId: string): NonNullable<SessionInputs["toolSteps"]> {
  const result = new Map<
    number,
    { calls?: { id: string; name: string }[]; result?: { id: string; name: string } }
  >();
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN");
    const tables = db
      .prepare(
        "SELECT name, type FROM pragma_table_list WHERE schema='main' AND name IN ('steps','trajectory_meta')",
      )
      .all();
    if (tables.length !== 2 || tables.some((t) => t["type"] !== "table")) return result;
    const columns = (table: string) =>
      new Set(
        db
          .prepare("SELECT name FROM pragma_table_info(?)")
          .all(table)
          .map((row) => row["name"]),
      );
    const steps = columns("steps"),
      trajectory = columns("trajectory_meta");
    if (
      ["idx", "step_type", "step_payload"].some((name) => !steps.has(name)) ||
      ["cascade_id", "trajectory_id"].some((name) => !trajectory.has(name))
    )
      return result;
    const meta = db.prepare("SELECT cascade_id, trajectory_id FROM trajectory_meta LIMIT 2").all();
    if (!meta.some((r) => r["cascade_id"] === sessionId || r["trajectory_id"] === sessionId)) return result;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for (const row of db
      .prepare("SELECT idx,step_type,step_payload FROM steps WHERE step_type IN (15,132)")
      .iterate()) {
      if (!(row["step_payload"] instanceof Uint8Array) || typeof row["idx"] !== "number") continue;
      try {
        const planner = row["step_type"] === 15;
        const calls = members(row["step_payload"], planner ? 20 : 5)
          .flatMap((b) => members(b, planner ? 7 : 4))
          .flatMap((pair) => {
            const id = members(pair, 1)[0],
              name = members(pair, 2)[0];
            return id?.length && name?.length ? [{ id: decoder.decode(id), name: decoder.decode(name) }] : [];
          });
        if (planner && calls.length) result.set(row["idx"], { calls });
        else if (!planner && calls.length === 1) result.set(row["idx"], { result: calls[0]! });
      } catch {
        /* An unknown protobuf variant supplies no attribution. */
      }
    }
    return result;
  } finally {
    db.close();
  }
}
