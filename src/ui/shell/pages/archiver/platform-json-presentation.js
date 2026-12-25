// Platform presentation is independent of the source Adapter. Author copy is literal.
export const platformJsonDefinitions = Object.freeze([
  { id: 'chatgpt', name: 'ChatGPT', group: 'official', icon: 'platform-chatgpt.svg', available: true },
  { id: 'claude', name: 'Claude', group: 'official', icon: 'platform-claude.svg', available: true },
  { id: 'gemini', name: 'Gemini', group: 'official', icon: 'platform-gemini.svg', available: true },
  { id: 'deepseek', name: 'DeepSeek', group: 'official', icon: 'platform-deepseek.svg', available: true },
  { id: 'grok', name: 'Grok', group: 'official', icon: 'platform-grok.svg', available: true },
  { id: 'qwen', name: 'Qwen', group: 'official', icon: 'platform-qwen.svg', available: true },
  { id: 'mistral', name: 'Mistral', group: 'official', icon: 'platform-mistral.svg', available: true },
  { id: 'muse', name: 'Muse', group: 'official', icon: 'platform-muse.svg', available: true },
  { id: 'cline', name: 'Cline', group: 'agent', icon: 'platform-cline.svg', available: true },
  { id: 'sillytavern', name: 'SillyTavern', group: 'agent', icon: 'platform-sillytavern.svg', available: true },
  { id: 'kimi-code', name: 'Kimi Code', group: 'agent', icon: 'platform-kimi-code.svg', available: true },
  { id: 'claude-code', name: 'Claude Code', group: 'agent', icon: 'platform-claude-code.svg', available: true },
  { id: 'antigravity', name: 'Google Antigravity', group: 'agent', icon: 'platform-antigravity.svg', available: true },
  { id: 'dsh', name: 'DeepSeek Harness', group: 'agent', icon: 'platform-dsh.svg', available: true },
  { id: 'codex', name: 'Codex', group: 'agent', icon: 'platform-codex.svg', available: true }
]);
// User-facing picker instructions must describe the actual file picker and
// ZIPs remain whole Inbox sources. No export-folder import is offered.
export const platformJsonImportGuides = Object.freeze({
  chatgpt: { input: 'zip-json', file: '*.zip / conversations*.json', zh: '选择官方 ZIP（含隐私总包），或多选对话 JSON 分片。隐私总包只导入对话包。单独导入 JSON 不含包内附件。', en: 'Choose an official ZIP or one or more conversation JSON files. Only the conversation archive is imported from a privacy bundle. JSON alone omits bundled files.' },
  claude: { input: 'zip-json', file: 'conversations.json / *.zip', zh: '支持 Claude 官方对话 ZIP、JSON 和 Claude Code Cloud 导出 ZIP。', en: 'Choose a Claude conversation ZIP, conversations.json or Claude Code Cloud ZIP.' },
  gemini: { input: 'zip', file: 'takeout-*.zip', zh: '选择含 Gemini Apps 活动记录的 Google Takeout ZIP。导出时请选择 JSON 格式。', en: 'Choose the Google Takeout ZIP containing Gemini Apps activity in JSON format.' },
  deepseek: { input: 'zip-json', file: 'deepseek_data-*.zip', zh: '直接选择官方 ZIP。旧版可选 conversations.json。', en: 'Choose the official ZIP or a legacy conversations.json file.' },
  grok: { input: 'zip', file: '*.zip', zh: '选择官方导出的完整ZIP，无需解压。对话和附件从包内读取。', en: 'Choose the complete official ZIP. No extraction needed; conversations and attachments are read from the archive.' },
  qwen: { file: 'chat-export-*.json', zh: '一个文件可包含多篇对话。', en: 'One file can contain multiple conversations.' },
  muse: { input: 'zip', file: 'EYI Package*.zip', zh: '选择完整 ZIP。主聊与旁聊按导出顺序合为一篇，工作区文件另列。', en: 'Select the full ZIP. Main and side chats share a timeline. Workspace files are listed separately.' },
  mistral: { input: 'zip', file: 'chat-export-*.zip', zh: '选择官方导出的完整ZIP，无需解压。包内多篇对话统一列出，可逐篇或批量解析。', en: 'Choose the complete official ZIP without extracting it. Select individual conversations or parse several together.' },
  cline: { file: '*.json', zh: '选择 Cline 导出的 JSON。API 记录与 ui_messages.json 都可直接导入；不选项目目录。', en: 'Choose a Cline JSON export. API records and ui_messages.json are supported; do not select a project folder.' },
  sillytavern: { input: 'jsonl', file: '*.jsonl', zh: '选择 SillyTavern 的聊天 JSONL 文件；每个文件是一篇对话。', en: 'Choose a SillyTavern chat JSONL file; each file is one conversation.' },
  'kimi-code': { input: 'jsonl', file: '*.jsonl', zh: '选择 Kimi Code 的 wire JSONL 文件；每个文件是一篇对话。', en: 'Choose a Kimi Code wire JSONL file; each file is one conversation.' },
  'claude-code': { input: 'jsonl', file: '*.jsonl', zh: '选择 Claude Code 的 session JSONL 文件；每个文件是一篇对话。', en: 'Choose a Claude Code session JSONL file; each file is one conversation.' },
  antigravity: { input: 'session', file: 'transcript_full.jsonl', zh: '从本机对话中选择，或手动导入完整、简版日志。', en: 'Choose a local conversation or import a full or compact transcript.' },
  dsh: { input: 'zip-jsonl', file: 'session.v4.jsonl.zstd', zh: '选择对话导出的 ZIP 可保留包内图片和子 Agent，也可选择单份 JSONL 或压缩日志。', en: 'Choose a session ZIP to include its images and subagents, or select an individual JSONL or compressed log.' },
  codex: { input: 'jsonl', file: '*.jsonl / *.jsonl.zst', zh: '选择 Codex 的 rollout JSONL 或 JSONL.ZST 文件；分页对话请一并选择保留原始名称的所有分片。', en: 'Choose Codex rollout JSONL or JSONL.ZST files. For paginated sessions, select all shards with their original filenames.' }
});
export const platformJsonQuotes = Object.freeze({
  'zh-CN': ['为何“采云”？意义就在深渊与星河之间，在文字与思念之中。', '“慰藉逐渐地来自信息——同时来自真实的和想象的信息。”——赛斯·劳埃德《编程宇宙》'],
  en: ['Why "Cloudig"? Meaning lives between Abyss and Starlight, in words and in thoughts.', '"Consolation has gradually come from information—from bits both real and imagined." — Seth Lloyd, Programming the Universe']
});
const originals = new WeakMap();
export function presentPlatformJson(host, definition, language) {
  if (!definition || definition.id === 'claude') return;
  if (!originals.has(host)) originals.set(host, {
    art: [...host.querySelectorAll('.archiver-claude-title-left')].map(node => [node, node.getAttribute('src')]),
    quotes: [...host.querySelectorAll('.archiver-claude-quote')].map(node => [node, node.innerHTML])
  });
  host.dataset.parserPlatform = definition.id;
  host.querySelector('.archiver-claude-title-left.archiver-theme-dawn').src = '/assets/archiver/TitleDec-Conquer.svg';
  host.querySelector('.archiver-claude-title-left.archiver-theme-star-night').src = '/assets/archiver/TitleDec-Planet.svg';
  for (const [locale, selector] of [['zh-CN', '.archiver-language-zh'], ['en', '.archiver-language-en']]) {
    const quote = host.querySelector(`.archiver-claude-quote${selector}`), strong = host.ownerDocument.createElement('strong');
    strong.textContent = platformJsonQuotes[locale][1];
    quote.replaceChildren(host.ownerDocument.createTextNode(platformJsonQuotes[locale][0]), host.ownerDocument.createElement('br'), strong);
  }
  const title = host.querySelector('[data-claude-title]'), icon = host.ownerDocument.createElement('img'), label = host.ownerDocument.createElement('span');
  icon.src = `/assets/platforms/${definition.icon}`; icon.alt = ''; icon.className = 'archiver-json-title-icon';
  label.textContent = `${definition.name}${language === 'en' ? ' Conversation File Parser' : '对话文件解析'}`;
  title.replaceChildren(icon, label);
}
export function restorePlatformJson(host) {
  const original = originals.get(host);
  if (original) { for (const [node, src] of original.art) node.setAttribute('src', src); for (const [node, html] of original.quotes) node.innerHTML = html; }
  originals.delete(host); delete host.dataset.parserPlatform;
}
