// Anthropic uses the same sentinel in web trees and account exports.
// Only this reserved value means "start". Keep other missing links as evidence.
export const CLAUDE_ROOT = "00000000-0000-4000-8000-000000000000";
export function claudeParent(value:unknown):string|undefined {
  const id=typeof value==="string" ? value.trim() : "";
  return id && id!==CLAUDE_ROOT ? id : undefined;
}
