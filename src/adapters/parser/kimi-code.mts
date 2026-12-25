import { isDeepStrictEqual } from "node:util";
import { isJsonObject, type JsonObject } from "../../core/contracts/types.mts";
import type { SourceMessageFacts } from "../../app/parser/adapter.mts";

const obj = (v: unknown): JsonObject => isJsonObject(v) ? v : {};
const str = (v: unknown) => typeof v === "string" && v ? v : undefined;
const key = (v: unknown) => Number.isSafeInteger(v) ? String(v) : str(v);
type Turn = { time?: string | undefined; model?: string | undefined };
type WireInput = { body: unknown; origin: JsonObject; turn: Turn | undefined };

function contextTitle(kind: string) {
  switch (kind) {
    case "skill_activation": return "Kimi Code skill activation";
    case "background_task": return "Kimi Code background task";
    case "injection": return "Kimi Code context";
    default: return "Kimi Code context · " + kind;
  }
}

// A prompt/steer is delivered to the model as a second, user-shaped record.
// Pair only the adjacent delivery or a matching notification in the same turn.
function mirrors(input: WireInput, message: JsonObject, turn: Turn | undefined) {
  const origin = obj(message["origin"]), kind = str(origin["kind"]);
  return input.turn === turn && (!kind || !input.origin["kind"] || kind === input.origin["kind"])
    && ["activationId", "notificationId"].every(field =>
      !origin[field] || !input.origin[field] || origin[field] === input.origin[field])
    && isDeepStrictEqual(input.body, message["content"]);
}

/** Keep the wire order, including system deliveries between a tool call and its result. */
export function kimiCodeMessages(
  rows: readonly JsonObject[],
  content: (body: unknown, kind?: "text" | "reasoning") => JsonObject[],
  time: (value: unknown) => string | undefined
) {
  const messages: JsonObject[] = [], facts: SourceMessageFacts[] = [], models: string[] = [];
  const turns = new Map<string, Turn>(), notifications = new Map<string, WireInput>();
  const calls = new Map<string, { id: string; name: string; turn: Turn }>();
  let current: Turn | undefined, lastAnswer: Turn | undefined, sequence = 0;

  function append(role: "user" | "assistant" | "system", parts: JsonObject[], stamp?: string, turn?: Turn) {
    if (!parts.length) return;
    const model = role === "assistant" ? turn?.model : undefined;
    if (role === "assistant" && turn && turn === lastAnswer && model === facts.at(-1)?.model) {
      (messages.at(-1)!["content"] as JsonObject[]).push(...parts);
      return;
    }
    lastAnswer = role === "assistant" ? turn : undefined;
    const fact = { id: "m" + (messages.length + 1), role, ...(messages.length ? {parent:"m" + messages.length} : {}), ...(model ? { model } : {}) };
    messages.push({ ...fact, ...(stamp ? {timestamp:stamp} : {}), content:parts });
    facts.push(fact);
  }

  function input(body: unknown, origin: JsonObject, stamp: unknown) {
    const kind = str(origin["kind"]), blocks = content(body);
    if (!kind || kind === "user") return append("user", blocks, time(stamp));
    // Keep literal context as process text and leave embedded resources intact.
    append("system", blocks.map(b => b["type"] === "markdown" || b["type"] === "text"
      ? { type:"status", title:contextTitle(kind), text:b["text"]!, format:"text" } : b), time(stamp));
  }

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const type = row["type"];
    if (type === "turn.prompt" || type === "turn.steer") {
      if (type === "turn.prompt") {
        current = {time:time(row["time"])};
        turns.set(key(row["turnId"]) ?? String(sequence), current);
        sequence++;
        notifications.clear();
      }
      const entry = {body:row["input"] ?? (typeof row["prompt"] === "string" ? row["prompt"] : undefined),origin:obj(row["origin"]),turn:current};
      const next = rows[i+1], delivery = next?.["type"] === "context.append_message" ? obj(next["message"]) : undefined;
      if (delivery?.["role"] === "user" && mirrors(entry,delivery,current)) {
        // Some older prompts only identify the source on the delivery.
        input(entry.body, entry.origin["kind"] ? entry.origin : obj(delivery["origin"]), row["time"]);
        i++;
        continue;
      }
      const notification = str(entry.origin["notificationId"]);
      if (notification) notifications.set(notification,entry);
      input(entry.body,entry.origin,row["time"]);
    } else if (type === "context.append_message") {
      const message = obj(row["message"]), origin = obj(message["origin"]);
      if (message["role"] !== "user" || !str(origin["kind"])) continue;
      const id = str(origin["notificationId"]), pending = id && notifications.get(id);
      if (id && pending && mirrors(pending,message,current)) { notifications.delete(id); continue; }
      input(message["content"],origin,row["time"]);
    } else if (type === "llm.request") {
      const model = str(row["modelAlias"]) ?? str(row["model"]);
      const turn = turns.get(key(row["turnId"]) ?? "") ?? current;
      if (model && turn) { models.push(model); turn.model = model; }
    } else if (type === "context.append_loop_event") {
      const event = obj(row["event"]), eventType = event["type"];
      const call = str(event["toolCallId"]), parent = str(event["parentUuid"]);
      const previous = eventType === "tool.result" ? calls.get(call ?? "") ?? calls.get(parent ?? "") : undefined;
      const turn = previous?.turn ?? turns.get(key(event["turnId"]) ?? "") ?? current;
      if (!turn) continue;
      const stamp = time(row["time"]) ?? turn.time;
      if (eventType === "content.part") {
        const piece = obj(event["part"]);
        append("assistant",content(piece["text"] ?? piece["think"],piece["type"] === "think" ? "reasoning" : "text"),stamp,turn);
      } else if (eventType === "tool.call") {
        const uuid = str(event["uuid"]), id = call ?? uuid;
        const name = str(event["name"]) ?? str(obj(event["display"])["skill_name"]) ?? "Kimi Code tool";
        if (id) {
          const record = {id,name,turn};
          calls.set(id,record);
          if (uuid) calls.set(uuid,record);
        }
        append("assistant",[{type:"tool",kind:"call",title:name,...(id ? {call:id} : {}),
          input:event["args"] ?? event["arguments"] ?? event["input"] ?? null}],stamp,turn);
      } else if (eventType === "tool.result") {
        const result = obj(event["result"]), id = previous?.id ?? call ?? parent;
        append("assistant",[{type:"tool",kind:"result",title:previous?.name ?? "Kimi Code tool result",
          ...(id ? {call:id} : {}),output:result["output"] ?? result["content"] ?? result["text"] ?? event["result"] ?? null}],stamp,turn);
      }
    }
  }
  return {messages,facts,models};
}
