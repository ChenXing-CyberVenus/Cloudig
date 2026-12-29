import { isJsonObject, type JsonObject, type JsonValue } from "../../core/contracts/types.mts";

const rows = (v: JsonValue | undefined) => Array.isArray(v) ? v.filter(isJsonObject) : [];

/** A proposal is local to a single tool invocation. A library listing can
 * describe the target at export, never the outcome of this invocation. */
export function skillProposals(call: JsonObject, failed: boolean, write: (source: string, index: number) => string): JsonObject[] {
  if (call["name"] !== "propose_skills" || !isJsonObject(call["input"])) return [];
  const proposals = call["input"]["proposals"], facts = rows(call["skill_proposals"]);
  if (!Array.isArray(proposals)) return [];
  const cards: JsonObject[] = [];
  proposals.forEach((proposal, index) => {
    if (!isJsonObject(proposal)) return;
    const { skillMd, ...info } = proposal;
    if (typeof skillMd !== "string" || !skillMd.trim()) return;
    const matches = facts.filter(row => row["index"] === index);
    const fact = matches.length === 1 ? matches[0] : undefined;
    const state = failed ? "error" : fact?.["state"] ?? "unknown";
    const data: JsonObject = { call: call["id"]!, index, proposal: info, state };
    if (fact) {
      for (const field of ["state_source", "row_key"]) if (typeof fact[field] === "string") data[field] = fact[field];
      const receipt = fact["receipt"], library = fact["library"];
      if (state === "saved" && isJsonObject(receipt) && receipt["state"] === "saved") {
        data["receipt"] = receipt;
        if (isJsonObject(library) && library["id"] && library["id"] === receipt["skill_id"]
          && (!receipt["plugin_id"] || library["plugin_id"] === receipt["plugin_id"])) data["library"] = library;
      }
      const current = fact["target_current"];
      if (proposal["kind"] === "improvement" && proposal["target"] && isJsonObject(current)
        && [current["id"],current["name"]].includes(proposal["target"])) data["target_current"] = current;
    }
    const resource = write(skillMd, index);
    cards.push({ type:"interactive", display:"box", source:"claude.ai_skill_proposal", format:"structured",
      title: typeof info["name"] === "string" && info["name"].trim() ? info["name"] : "SKILL.md",
      data, entry:"SKILL.md", files:[{ path:"SKILL.md", resource }] });
  });
  return cards;
}
