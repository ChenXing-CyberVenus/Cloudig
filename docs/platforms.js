// Display order and public site labels shared by the desktop screens and the
// package builder. Import formats are independent of browser export capability.
export const webPlatforms = Object.freeze([
  ["chatgpt", "ChatGPT", "chatgpt.com"],
  ["claude", "Claude", "claude.ai"],
  ["deepseek", "DeepSeek", "chat.deepseek.com"],
  ["gemini", "Gemini", "gemini.google.com"],
  ["grok", "Grok", "grok.com"],
  ["doubao", "豆包", "doubao.com"],
  ["kimi", "Kimi", "kimi.com"],
  ["qwen", "Qwen", "chat.qwen.ai"],
  ["chatglm", "智谱清言", "chatglm.cn"],
  ["zai", "Z.ai", "z.ai"],
  ["yuanbao", "元宝", "yuanbao.tencent.com"],
  ["mistral", "Mistral", "chat.mistral.ai"],
  ["muse", "Muse", "muse.ai"]
].map(row => Object.freeze(row)));
const platformIcon = id => "/Cloudig/assets/platforms/platform-" + id + (id === "doubao" ? ".png" : ".svg");
export const agentPlatforms = Object.freeze([
  ["cline","Cline"], ["sillytavern","SillyTavern"], ["kimi-code","Kimi Code"],
  ["claude-code","Claude Code"], ["codex","Codex"], ["dsh","DeepSeek Harness"], ["antigravity","Google Antigravity"]
].map(([id,name]) => Object.freeze([id,name,platformIcon(id)])));
export const webSources = Object.freeze(webPlatforms.map(([id,name]) => Object.freeze([id,name,platformIcon(id)])));
export const sourcesById = Object.freeze(Object.fromEntries([...webSources,...agentPlatforms].map(([id,name,icon])=>[id,[name,icon]])));
