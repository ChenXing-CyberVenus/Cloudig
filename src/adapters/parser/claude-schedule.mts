import { parseFragment, type DefaultTreeAdapterTypes as T } from "parse5";
import { isJsonObject, type JsonObject, type JsonValue } from "../../core/contracts/types.mts";

const str = (v: JsonValue | undefined) => typeof v === "string" ? v : "";
const obj = (v: JsonValue | undefined): JsonObject => isJsonObject(v) ? v : {};
const attr = (n: T.Element, key: string) => n.attrs.find(a => a.name === key)?.value ?? "";
const children = (n: T.ParentNode) => n.childNodes.filter((c): c is T.Element => "tagName" in c);
const plain = (n: T.ParentNode): string => n.childNodes.map(c => "value" in c ? c.value : "childNodes" in c ? plain(c) : "").join("");

export function isScheduleCall(block: JsonObject | undefined): boolean {
  return block?.["type"] === "tool_use" && (block["name"] === "ReadNotifications" ||
    /^mcp__claude-code-remote__(?:send_later|create_trigger|update_trigger|delete_trigger|fire_trigger)$/u.test(str(block["name"])));
}

function deliveredNotifications(result: JsonObject | undefined) {
  if (!result || result["is_error"] === true) return [];
  const content = result["content"];
  const body = Array.isArray(content) ? content.map(c => str(obj(c)["text"])).join("\n") : str(content);
  if (!body.startsWith("[SYSTEM NOTIFICATION - NOT USER INPUT]")) return [];
  const count = Number(body.match(/^Exactly (\d+) notifications? (?:was|were) queued\b/mu)?.[1]);
  const heads = [...body.matchAll(/^--- Notification (\d+) of (\d+) [^\r\n]+ ---\r?$/gmu)];
  if (!count || count !== heads.length) return [];
  const events = [];
  for (const [index, head] of heads.entries()) {
    if (Number(head[1]) !== index + 1 || Number(head[2]) !== count) return [];
    if (!/\borigin: scheduled trigger\b/u.test(head[0])) continue;
    const segment = body.slice(head.index + head[0].length, heads[index + 1]?.index).replace(/\s*\d+ notifications? remains? queued\.\s*$/u, "").trim();
    const footer = segment.match(/(?:^|\n)<system-reminder>This task fired at (?:[A-Za-z]{3} )?(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) UTC\.[^<\n]*?Fired by routine \(trigger_id: ([\w-]+)\)\.<\/system-reminder>$/u);
    if (footer && Number.isFinite(Date.parse(footer[1] + "T" + footer[2] + "Z")))
      events.push({task:footer[3]!, when:footer[1] + " " + footer[2] + " UTC", body:segment.slice(0, footer.index).trim()});
  }
  return events;
}

/** Cards belong to one recorded call inside one message. A read can deliver several notifications. */
export function claudeSchedules(blocks: JsonObject[], reading?: string): Map<string, JsonObject[]> {
  const calls = new Map(blocks.filter(b => isScheduleCall(b) && typeof b["id"] === "string").map(b => [String(b["id"]),b]));
  const output = new Map<string, JsonObject[]>();
  if (!calls.size) return output;
  function add(call: string, event: string, task: string, title: string, fields: JsonObject) {
    const block = { type:"box", source:"claude.ai_schedule", format:"structured", ...(title ? {title} : {}),
      data:{event, call_id:call, ...(task ? {task_id:task} : {}), ...fields} };
    output.set(call,[...output.get(call) ?? [],block]);
  }
  if (reading?.includes("data-osis-reminder")) {
    function visit(node: T.Element) {
      const event = attr(node,"data-osis-reminder"), id = attr(node,"data-schedule-call"), task = attr(node,"data-schedule-id");
      const call = calls.get(id), name = str(call?.["name"]);
      if (node.tagName !== "details" || !call || !(event === "fired" ? name === "ReadNotifications" :
          ["operation","scheduled"].includes(event) && name !== "ReadNotifications")) {
        for (const child of children(node)) visit(child);
        return;
      }
      const summary = children(node).find(n => n.tagName === "summary");
      if (!summary) return;
      const main = children(summary).find(n => attr(n,"class").split(/\s+/u).includes("schedule-main"));
      const title = main && children(main).find(n => n.tagName === "strong");
      const subtitle = main && children(main).find(n => n.tagName === "small");
      const state = children(summary).find(n => attr(n,"class").split(/\s+/u).includes("schedule-state"));
      const body = children(node).find(n => attr(n,"class").split(/\s+/u).includes("schedule-detail"));
      const lines = body ? children(body).filter(n => n.tagName !== "details").map(plain).filter(Boolean) : [];
      const facts = obj(call["schedule_presentation"]), receipt = obj(facts["receipt"]), current = obj(facts["current"]);
      add(id,event,task,title ? plain(title) : "",{status:state ? plain(state) : "", subtitle:subtitle ? plain(subtitle) : "",lines,
        ...(task && receipt["id"] === task ? {receipt} : {}), ...(task && current["id"] === task ? {current} : {})});
    }
    for (const child of children(parseFragment(reading))) visit(child);
  }
  // A hidden branch may retain the native structured receipt without a rendered card.
  for (const [id,call] of calls) {
    if (output.has(id)) continue;
    const facts = obj(call["schedule_presentation"]), args = obj(call["input"]);
    const result = blocks.find(b => b["type"] === "tool_result" && b["tool_use_id"] === id);
    if (call["name"] === "ReadNotifications") {
      for (const event of deliveredNotifications(result)) add(id, "fired", event.task, "", {status:"已触发", subtitle:event.when, lines:[event.body].filter(Boolean)});
      continue;
    }
    const receipt = obj(result?.["scheduled_task_receipt"] ?? facts["receipt"]);
    if (facts["cancelled"] === true) add(id,"operation",str(args["trigger_id"]),str(args["name"]) || str(facts["caption"]),{status:"操作已停止",lines:[str(args["prompt"] ?? args["message"] ?? args["text"])].filter(Boolean)});
    else if (receipt["id"] && result && result["is_error"] !== true) {
      const current = obj(facts["current"]);
      add(id,"scheduled",str(receipt["id"]),str(receipt["name"]),{status:"已安排",receipt,subtitle:str(receipt["display_when"]),lines:[str(args["message"])].filter(Boolean),
        ...(current["id"] === receipt["id"] ? {current} : {})});
    }
  }
  return output;
}
