# 采云 Cloudig

[采云文档 / Cloudig Docs](https://chenxing-cybervenus.github.io/Cloudig/#standard) · [中文 README](README.zh-CN.md) · [English README](README.en.md)

## 下载

采云：免费的AI平台对话导出、管理与阅读工具。

**Windows x64：** [下载采云 V1.0.16 东方既白 DawnGlow](https://github.com/ChenXing-CyberVenus/Cloudig/releases/download/v1.0.16/Cloudig-1.0.16-Full.exe) · [查看全部发布版本](https://github.com/ChenXing-CyberVenus/Cloudig/releases)

已安装 V1.0.14 或更高版本的用户可在采云中点击「检查更新」，直接差量升级。首次安装或修复请下载完整安装包。

不要安装到 `Program Files`，选择有写入权限的目录。采云是完整的便携目录：复制就是备份，移走就是搬家，删除就是卸载。

**[源码 Source code · Cloudig V1.0.16](https://github.com/ChenXing-CyberVenus/Cloudig/tree/source-v1.0.16)**

## Download

Cloudig: Free tool to export, organize & read AI conversations from 13 web platforms

**Windows x64:** [Download Cloudig V1.0.16 DawnGlow](https://github.com/ChenXing-CyberVenus/Cloudig/releases/download/v1.0.16/Cloudig-1.0.16-Full.exe) · [All releases](https://github.com/ChenXing-CyberVenus/Cloudig/releases)

Already using V1.0.14 or later? Select **Check for Updates** in Cloudig to get the smaller delta update. For a new installation or repair, download the full installer.

Do not install it in `Program Files`; choose a directory with write access. Cloudig remains portable after installation: copy it to back up, move it to migrate, and delete it to uninstall it.

**[Source code · Cloudig V1.0.16](https://github.com/ChenXing-CyberVenus/Cloudig/tree/source-v1.0.16)**

<p><strong>Reader · 破晓 Dawn</strong></p>
<img src="docs/assets/readme/Reader-Cover-Dawn.webp" alt="Cloudig Reader Dawn" width="100%">

<p><strong>Reader · 星夜 StarNight</strong></p>
<img src="docs/assets/readme/Reader-Cover-StarNight.webp" alt="Cloudig Reader StarNight" width="100%">

## 进一步了解 · Learn more

- [中文完整介绍](README.zh-CN.md)
- [Full English overview](README.en.md)
- [在线文档与平台范例](https://chenxing-cybervenus.github.io/Cloudig/)
- [JOG-1.2 License](LICENSE)

**如果采云帮到你，请在 GitHub 点一个 Star，谢谢。**

## Full English overview

### Download

Cloudig: Free tool to export, organize & read AI conversations from 13 web platforms

**Windows x64:** [Download Cloudig V1.0.16 DawnGlow](https://github.com/ChenXing-CyberVenus/Cloudig/releases/download/v1.0.16/Cloudig-1.0.16-Full.exe) · [All releases](https://github.com/ChenXing-CyberVenus/Cloudig/releases)

Already using V1.0.14 or later? Select **Check for Updates** in Cloudig to get the smaller delta update. For a new installation or repair, download the full installer.

Do not install it in `Program Files`; choose a directory with write access. Cloudig remains portable after installation: copy it to back up, move it to migrate, and delete it to uninstall it.

**[Source code · Cloudig V1.0.16](https://github.com/ChenXing-CyberVenus/Cloudig/tree/source-v1.0.16)**

### What Cloudig does

```text
Install bookmarks → Save conversations → Import files → Parse explicitly → Manage in Archiver → Read offline in Reader
```

Cloudig turns captured HTML, official platform exports, and Agent Tool files into independent Conversation JSON records while keeping source facts and user edits separate.

### V1.0.16 highlights

#### Web bookmark export

Install a Cloudig bookmarklet and save self-contained HTML from supported AI platforms. The three profiles are Light, Full, and Tree.

Supported HTML bookmark platforms include ChatGPT, Claude, Gemini, DeepSeek, Grok, Doubao, Kimi, Qwen, ChatGLM, Z.ai, Yuanbao, Mistral, and Muse.

Cloudig checks installed bookmarklets for updates at startup. You can enable automatic updates in Bookmark Installation Settings.

<p><strong>Bookmark installation and platform list</strong></p>
<img src="docs/assets/readme/Cloudig-Booklets.webp" alt="Cloudig bookmark installation and platform list" width="100%">

#### Official platform files and Agent Tools

Archiver's **Import Platform Files** entry routes each source to its correct input form:

| Input | Supported sources |
|---|---|
| Official JSON | ChatGPT (`conversations*.json`), Claude, DeepSeek (legacy exports), Qwen |
| Official ZIP | ChatGPT (including privacy bundles), Claude (including Claude Code Cloud), Gemini (Takeout with Gemini Apps activity in JSON), DeepSeek, Mistral, Grok, Muse (EYI Package) |
| Agent Tool | Cline, SillyTavern, Kimi Code, Claude Code, Codex, DeepSeek Harness, Google Antigravity |

Leave ZIP files intact. Click **?** on any of the 15 cards for instructions. For Agent Tools, you can select local sessions directly.

<p><strong>Platform file import</strong></p>
<img src="docs/assets/readme/Parser-Platform.webp" alt="Platform file import" width="100%">

<p><strong>Agent Tool import</strong></p>
<img src="docs/assets/readme/Parser-AgentTool.webp" alt="Agent Tool import" width="100%">

#### Faithful offline reading

Reader displays parsed records offline while preserving branches, reasoning, tool calls, system context, formulas, diagrams, resources, and supported Card / Artifact content.

Search across conversations, jump to a matching message, or copy and export selected messages as Markdown.

<p><strong>Reader · Dawn</strong></p>
<img src="docs/assets/readme/Reader-Cover-Dawn.webp" alt="Cloudig Reader Dawn" width="100%">

<p><strong>Reader · StarNight</strong></p>
<img src="docs/assets/readme/Reader-Cover-StarNight.webp" alt="Cloudig Reader StarNight" width="100%">

#### Structured content rendering

Cloudig uses saved previews and bundled libraries for supported works. Trusted files can run code automatically. Standard files require a manual start. Both require confirmation to go online. Untrusted files allow only static content and source code.

<p><strong>Claude Artifact · Dawn</strong></p>
<img src="docs/assets/readme/Claude-Artifact-01.webp" alt="Claude Artifact Dawn example" width="100%">

<p><strong>Claude Artifact · StarNight</strong></p>
<img src="docs/assets/readme/Claude-Artifact-02.webp" alt="Claude Artifact StarNight example" width="100%">

<p><strong>Claude Card · Example 1</strong></p>
<img src="docs/assets/readme/Claude-Card-01.webp" alt="Claude Card example 1" width="100%">

<p><strong>Claude Card · Example 2</strong></p>
<img src="docs/assets/readme/Claude-Card-02.webp" alt="Claude Card example 2" width="100%">

<p><strong>Claude Card · Map window</strong></p>
<img src="docs/assets/readme/Claude-Card-03.webp" alt="Claude Card map window example" width="100%">

<p><strong>Mermaid diagram</strong></p>
<img src="docs/assets/readme/Mermaid-01.webp" alt="Mermaid diagram example" width="100%">

<p><strong>LaTeX · Dawn</strong></p>
<img src="docs/assets/readme/LaTeX-01.webp" alt="LaTeX Dawn example" width="100%">

<p><strong>LaTeX · StarNight</strong></p>
<img src="docs/assets/readme/LaTeX-02.webp" alt="LaTeX StarNight example" width="100%">

<p><strong>SVG content</strong></p>
<img src="docs/assets/readme/SVG-01.webp" alt="SVG content example" width="100%">

#### Content time and independent data standards

- Content time starts empty and is set by the user.
- The system can describe everything from deep time and relative time to user-defined timelines.
- Conversation, Mark, Identity, ContentTime, and Library are separate records.
- User edits do not rewrite source records, and reparsing does not silently overwrite them.

#### Themes and language

Cloudig V1.0 DawnGlow includes Dawn and StarNight themes, with Chinese and English interfaces. Switching the interface language does not rewrite user content, model names, or source facts.

#### Requirements

- Windows x64
- Microsoft Edge WebView2 Runtime
- Install in a directory where the user can write

#### Documentation, feedback, and license

- [Online documentation and platform examples](https://chenxing-cybervenus.github.io/Cloudig/)
- [GitHub Issues](https://github.com/ChenXing-CyberVenus/Cloudig/issues)
- [Zhihu](https://zhuanlan.zhihu.com/p/2085630488027330496)
- [JOG-1.2 License](LICENSE)
- [Third-party notices](NOTICE.md)

ChenXing.CyberVenus is responsible for interface design and architectural standards. Osis is responsible for implementation and selected documentation.

**If Cloudig helps you, please give it a Star on GitHub.**

