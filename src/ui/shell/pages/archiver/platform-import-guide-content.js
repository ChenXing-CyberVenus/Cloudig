import { platformJsonDefinitions, platformJsonImportGuides } from './platform-json-presentation.js';

// Chinese steps reproduce ChenXing's manuscript; figure markers become images.
// Editorial changes require her approval. English is a faithful translation.
const step = (zh, en, ...figures) => ({ zh, en, figures });
export const manuscriptGuides = Object.freeze([
  { id: 'deepseek', name: 'DeepSeek', website: 'https://chat.deepseek.com/', methods: [{ steps: [
    step('点击设置→数据管理→导出所有历史会话', 'Click Settings → Data Management → Export all chat history', 1),
    step('点击下载按钮。', 'Click Download.', 2),
    step('在采云选择下载的完整 ZIP，或将它复制进 Inbox，无需解压。', 'In Cloudig, choose the downloaded ZIP or copy it into Inbox. Leave the archive intact.'),
    step('仅旧版导出：解压 ZIP 文件。', 'Legacy exports only: extract the ZIP file.', 3),
    step('在采云导入解压后的conversations.json，或将此文件复制入Cloudig\\Inbox\\', 'Import the extracted conversations.json into Cloudig, or copy it into Cloudig\\Inbox\\', 4)
  ] }] },
  { id: 'qwen', name: 'Qwen', website: 'https://chat.qwen.ai/', methods: [{ steps: [
    step('点击设置→聊天→导出对话', 'Click Settings → Chats → Export chats', 1),
    step('在采云导入下载的chat-export-*.json，或将此文件复制入Cloudig\\Inbox\\', 'Import the downloaded chat-export-*.json into Cloudig, or copy it into Cloudig\\Inbox\\', 2)
  ] }] },
  { id: 'mistral', name: 'Mistral', website: 'https://chat.mistral.ai/', methods: [{ steps: [
    step('点击左下角profile→Vibe→Export', 'Click Profile at the bottom left → Vibe → Export', 1),
    step('点击Download', 'Click Download', 2),
    step('在采云导入下载的chat-export-*.zip，或将此文件复制入Cloudig\\Inbox\\', 'Import the downloaded chat-export-*.zip into Cloudig, or copy it into Cloudig\\Inbox\\', 3)
  ] }] },
  { id: 'grok', name: 'Grok', website: 'https://grok.com/', methods: [{ steps: [
    step('点击左下角头像→设置→数据管理→导出账户数据', 'Click your avatar at the bottom left → Settings → Data Controls → Export account data', 1),
    step('点击下载账户数据后会收到邮件通知', 'Click Download account data. You will receive an email notification', 2, 3),
    step('登录邮箱检查邮件，点击Download data', 'Check your email and click Download data', 4),
    step('在采云导入下载的*.zip，或将此文件复制入Cloudig\\Inbox\\', 'Import the downloaded *.zip into Cloudig, or copy it into Cloudig\\Inbox\\', 5)
  ] }] },
  { id: 'claude', name: 'Claude', website: 'https://claude.ai/', methods: [{ title: ['方法1', 'Method 1'], steps: [
    step('点击左下角头像→Settings→Privacy→Export data', 'Click your avatar at the bottom left → Settings → Privacy → Export data', 1),
    step('选择你想要导出的范围→Export', 'Select the range you want to export → Export', 2),
    step('登录邮箱，会收到等待通知邮件', 'Check your email. You will receive a notification that your export is in progress', 3),
    step('收到正式下载邮件后，点击Download data', 'When the download email arrives, click Download data', 4),
    step('打开下载的manifest-*.json文件', 'Open the downloaded manifest-*.json file', 5),
    step('找到 "category": "conversations","filename": "conversations-000.zip"一段，复制export_url后的地址，输入浏览器，下载文件。', 'Find the section containing "category": "conversations","filename": "conversations-000.zip". Copy the address after export_url, paste it into your browser, and download the file.', 6),
    step('解压conversations-000.zip', 'Extract conversations-000.zip', 7),
    step('在采云导入解压后的conversations.json，或将此文件复制入Cloudig\\Inbox\\', 'Import the extracted conversations.json into Cloudig, or copy it into Cloudig\\Inbox\\', 8)
  ] }, { title: ['方法2', 'Method 2'], steps: [
    step('封号后，点击Export your data，把下载的文件解压后，得到conversations.json，将其导入采云，或将此文件复制入Cloudig\\Inbox\\', 'After your account is suspended, click Export your data. Extract the downloaded file to obtain conversations.json, then import it into Cloudig or copy it into Cloudig\\Inbox\\', 9)
  ] }] },
  { id: 'chatgpt', name: 'ChatGPT', imagePrefix: 'GPT', website: 'https://chatgpt.com/', methods: [
    { title: ['方法1:', 'Method 1:'], steps: [
      step('点击左下角头像→设置→数据管理→导出数据', 'Click your avatar at the bottom left → Settings → Data Controls → Export data', 1),
      step('确认导出，可能需要重新验证登录与邮箱。', 'Confirm the export. You may need to verify your login and email again.', 2),
      step('邮箱中收到“数据导出已启动”邮件，然后耐心等待。', 'When you receive the “Data export has started” email, wait patiently.', 3),
      step('收到“数据导出已准备就绪”邮件，点击下载数据导出。', 'When you receive the “Your data export is ready” email, click Download data export.', 8),
      step('将下载的*.zip直接导入采云，或将此文件复制入Cloudig\\Inbox\\', 'Import the downloaded *.zip directly into Cloudig, or copy it into Cloudig\\Inbox\\')
    ] },
    { title: ['方法2:', 'Method 2:'], steps: [
      step('登录privacy.openai.com网站，提交隐私请求，选择下载我的数据。', 'Sign in to privacy.openai.com, submit a privacy request, and choose to download your data.', 4),
      step('按照发送的邮件指示操作后，会得到文件OpenAI-export.zip', 'Follow the instructions in the email to obtain OpenAI-export.zip', 5),
      step('解压文件', 'Extract the file', 6),
      step('打开User Online Activity文件夹，导入conversations*.zip，或将此文件复制入Cloudig\\Inbox\\', 'Open the User Online Activity folder and import conversations*.zip, or copy it into Cloudig\\Inbox\\', 7)
    ] }
  ] }
]);
export const guideImagePath = (guide, figure) => `/pages/archiver/assets/import-guide/${guide.name}-${String(figure).padStart(2, '0')}.png`;

// Keep current file choices separate from the signed screenshot walkthroughs.
// Paths are literal Windows Explorer locations, never local user data.
const locations = {
  cline: ['.cline/data/tasks', 'AppData/Roaming/Code/User/globalStorage/saoudrizwan.claude-dev/tasks'],
  sillytavern: ['SillyTavern/data', 'Documents/SillyTavern/data'],
  'kimi-code': ['.kimi-code/sessions', '.kimi/sessions'],
  'claude-code': ['.claude/projects'],
  antigravity: ['.gemini/antigravity', '.gemini/antigravity-ide', '.gemini/antigravity-cli'],
  dsh: ['.dsh/sessions'],
  codex: ['.codex/sessions', '.codex/archived_sessions']
};
const manual = {
  cline: step('打开任务目录，选 api_conversation_history.json 或 ui_messages.json。', 'Open a task folder and select api_conversation_history.json or ui_messages.json.'),
  sillytavern: step('打开用户目录，在 chats 下找到角色，选择对应的 .jsonl 聊天记录。', 'In your user folder, open chats, find the character and select the chat’s .jsonl file.'),
  'kimi-code': step('进入工作区的对话目录，选择 wire.jsonl。', 'Open the session folder for your workspace and select wire.jsonl.'),
  'claude-code': step('进入项目目录，选择主对话的 .jsonl 文件。Claude Code Cloud 的 ZIP 请从官方导出中的 Claude 卡片导入。', 'In the project folder, select the main session’s .jsonl file. For a Claude Code Cloud ZIP, use the Claude card under Official exports.'),
  antigravity: step('打开 brain 下的对话目录，再打开 .system_generated\\logs。优先选 transcript_full.jsonl，简版可选 transcript.jsonl。', 'In brain, open the session folder, then .system_generated\\logs. Prefer transcript_full.jsonl. For a compact log, choose transcript.jsonl.'),
  dsh: step('优先选择对话 ZIP，保留包内的图片和子 Agent。也可单独选择 session.v4.jsonl 或 session.v4.jsonl.zstd。', 'Choose the session ZIP to keep included images and subagents. You can also select session.v4.jsonl or session.v4.jsonl.zstd on its own.'),
  codex: step('按日期找到 rollout-*.jsonl 或 .jsonl.zst。对话分成多份时，保留原文件名，一次选齐全部分片。', 'Find the rollout-*.jsonl or .jsonl.zst files by date. For a split session, keep the original names and select all parts together.')
};
function localGuide(platform) {
  return {
    website: null,
    defaultPaths: locations[platform.id].map(dir => '%USERPROFILE%\\' + dir.replaceAll('/', '\\')),
    methods: [
      { title: ['从本机导入', 'Import from this computer'], steps: [
        step(`返回导入，点击 ${platform.name}，勾选对话，再点「导入所选」。`, `Go back to Import, open ${platform.name}, check the sessions you want and click Import selected.`),
        step('列表里找不到时，点「选择目录」指定对话目录，再点「刷新」。', 'If the sessions are missing, use Choose folder to locate them, then click Refresh.')
      ] },
      { title: ['手动选择文件', 'Choose files'], steps: [manual[platform.id]] }
    ]
  };
}
const official = {
  gemini: { website: 'https://takeout.google.com/', methods: [{ steps: [
    step('在 Google Takeout 取消全选，选择「我的活动记录」，在活动数据中勾选 Gemini 应用。', 'In Google Takeout, deselect all products. Select My Activity and include Gemini Apps in the activity data.'),
    step('将活动记录的格式设为 JSON，创建导出并下载 ZIP。', 'Set the activity format to JSON. Create the export and download the ZIP.'),
    step('在采云选择 Gemini，直接导入 takeout-*.zip，无需解压。', 'In Cloudig, choose Gemini and import takeout-*.zip without extracting it.')
  ] }] },
  muse: { website: 'https://muse.ai/', methods: [{ steps: [
    step('在 Muse 申请导出个人数据，下载完整的 EYI Package ZIP。', 'Request a copy of your data in Muse and download the complete EYI Package ZIP.'),
    step('在采云选择 Muse，直接导入 ZIP，无需解压。', 'In Cloudig, choose Muse and import the ZIP without extracting it.'),
    step('主聊和旁聊按导出顺序合为一篇，工作区文件单独列出。', 'Main and side chats share one timeline in export order. Workspace files are listed separately.')
  ] }] }
};
const shortcuts = {
  claude: step('可以直接导入 Claude 对话 ZIP 或 Claude Code Cloud 导出 ZIP，无需解压。已有 conversations.json 也可单独导入。', 'Import a Claude conversation ZIP or a Claude Code Cloud ZIP directly. No extraction needed. You can also choose conversations.json.'),
  chatgpt: step('可直接导入 OpenAI-export.zip，采云只取其中的对话包。也可选 conversations*.zip 或一次选齐 conversations*.json 分片。单独导入 JSON 不含包内附件。', 'Choose OpenAI-export.zip to import only the conversation archive. You can also choose conversations*.zip or all conversations*.json parts together. JSON alone omits bundled attachments.')
};
export const platformImportGuides = Object.freeze(platformJsonDefinitions.filter(p => p.available).flatMap(p => {
  const guide = p.group === 'agent'
    ? locations[p.id] && manual[p.id] && localGuide(p)
    : manuscriptGuides.find(g => g.id === p.id) ?? official[p.id];
  return guide ? [{ ...p, ...guide, file: platformJsonImportGuides[p.id].file, shortcut: shortcuts[p.id] }] : [];
}));
