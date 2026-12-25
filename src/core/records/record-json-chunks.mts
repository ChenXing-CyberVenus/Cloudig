import type { JsonValue } from "../contracts/types.mts";

export const RECORD_ENCODING_LIMITS = Object.freeze({ textChunkCharacters: 65_536, conversationDepth: 4096, maxIndentLevels: 12 });
type Frame = { value: JsonValue; depth: number; index?: number; keys?: string[] };

function* quoted(value: string): Generator<string> {
  yield '"';
  for (let start = 0; start < value.length;) {
    let end = Math.min(value.length, start + RECORD_ENCODING_LIMITS.textChunkCharacters);
    if (end < value.length && value.charCodeAt(end - 1) >= 0xd800 && value.charCodeAt(end - 1) <= 0xdbff) end--;
    const part = value.slice(start,end);
    // Most large slices are base64. Only skip JSON escaping if no control,
    // quote, backslash or UTF-16 surrogate can require escaping.
    yield part.length >= 1024 && !/["\\\x00-\x1f\ud800-\udfff]/u.test(part) ? part : JSON.stringify(part).slice(1,-1);
    start = end;
  }
  yield '"';
}

function* fragments(value: JsonValue): Generator<string> {
  const conversation = !!value && typeof value==="object" && !Array.isArray(value) && Array.isArray(value["messages"]) && String(value["schema"]).startsWith("cloudig/conversation/");
  // Beyond a dozen levels, more spaces add quadratic bulk without helping readers.
  const indent=(depth:number)=>"  ".repeat(conversation?Math.min(depth,RECORD_ENCODING_LIMITS.maxIndentLevels):depth);
  const stack: Frame[] = [{ value, depth: 0 }];
  while (stack.length) {
    const frame = stack.at(-1)!, v = frame.value;
    if (v === null || typeof v !== "object") {
      if (typeof v === "string") yield* quoted(v);
      else { const encoded = JSON.stringify(v); if (encoded === undefined) throw new TypeError("Cannot encode a non-JSON root or value"); yield encoded; }
      stack.pop(); continue;
    }
    if (conversation && frame.depth >= RECORD_ENCODING_LIMITS.conversationDepth) throw new RangeError("Conversation nesting exceeds the supported depth");
    const array = Array.isArray(v);
    if (frame.index === undefined) {
      // Runtime projections use ordinary optional object fields. Match JSON.stringify:
      // omit undefined object properties and encode absent array positions as null.
      frame.index = 0; if (!array) frame.keys = Object.keys(v).filter(key => (v as Record<string, JsonValue | undefined>)[key] !== undefined);
      yield array ? "[" : "{";
    }
    const length = array ? v.length : frame.keys!.length;
    if (frame.index === length) {
      if (length) yield `\n${indent(frame.depth)}`;
      yield array ? "]" : "}"; stack.pop(); continue;
    }
    yield `${frame.index ? "," : ""}\n${indent(frame.depth + 1)}`;
    const key = array ? frame.index : frame.keys![frame.index]!;
    if (!array) { yield* quoted(String(key)); yield ": "; }
    frame.index++;
    const child = (v as Record<string | number, JsonValue | undefined>)[key];
    stack.push({ value: child === undefined && array ? null : child!, depth: frame.depth + 1 });
  }
  yield "\n";
}

/** Two-space indentation and final LF, with bounded indentation for deep conversations. */
export function* recordJsonChunks(value: JsonValue): Generator<string> {
  let parts: string[] = [], length = 0;
  for (const part of fragments(value)) {
    if (length && length + part.length > RECORD_ENCODING_LIMITS.textChunkCharacters) { yield parts.join(""); parts = []; length = 0; }
    // Escaping a 64K source string may produce a larger chunk, but remains
    // bounded by six times that input size, never by the whole document.
    if (part.length >= RECORD_ENCODING_LIMITS.textChunkCharacters) yield part;
    else { parts.push(part); length += part.length; }
  }
  if (parts.length) yield parts.join("");
}
