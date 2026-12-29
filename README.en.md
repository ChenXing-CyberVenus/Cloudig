# Cloudig · DawnGlow V1.0

[中文](README.zh-CN.md) · [Bilingual landing page](README.md)

## Download

Cloudig: Free tool to export, organize & read AI conversations from 13 web platforms

**Windows x64:** [Download Cloudig V1.0.16 DawnGlow](https://github.com/ChenXing-CyberVenus/Cloudig/releases/download/v1.0.16/Cloudig-1.0.16-Full.exe) · [All releases](https://github.com/ChenXing-CyberVenus/Cloudig/releases)

Already using V1.0.14 or later? Select **Check for Updates** in Cloudig to get the smaller delta update. For a new installation or repair, download the full installer.

Do not install it in `Program Files`; choose a directory with write access. Cloudig remains portable after installation: copy it to back up, move it to migrate, and delete it to uninstall.

## What Cloudig does

```text
Install bookmarks → Save conversations → Import files → Parse explicitly → Manage in Archiver → Read offline in Reader
```

Cloudig turns captured HTML, official platform exports, and Agent Tool files into independent Conversation JSON records while keeping source facts and user edits separate.

<p><strong>Archiver · Dawn</strong></p>
<img src="docs/assets/readme/Archiver-Dawn.webp" alt="Cloudig Archiver Dawn" width="100%">

<p><strong>Archiver · StarNight</strong></p>
<img src="docs/assets/readme/Archiver-StarNight.webp" alt="Cloudig Archiver StarNight" width="100%">

**[Source code · Cloudig V1.0.16](https://github.com/ChenXing-CyberVenus/Cloudig/tree/source-v1.0.16)**

## V1.0.16 highlights

### Web bookmark export

Install a Cloudig bookmarklet and save self-contained HTML from supported AI platforms. The three profiles are Light, Full, and Tree.

Supported HTML bookmark platforms include ChatGPT, Claude, Gemini, DeepSeek, Grok, Doubao, Kimi, Qwen, ChatGLM, Z.ai, Yuanbao, Mistral, and Muse.

Cloudig checks installed bookmarklets for updates at startup. You can enable automatic updates in Bookmark Installation Settings.

![Cloudig bookmark installation and platform list](docs/assets/readme/Cloudig-Booklets.webp)

### Official platform files and Agent Tools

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

### Faithful offline reading

Reader displays parsed records offline while preserving branches, reasoning, tool calls, system context, formulas, diagrams, resources, and supported Card / Artifact content.

Search across conversations, jump to a matching message, or copy and export selected messages as Markdown.

<p><strong>Reader · Dawn</strong></p>
<img src="docs/assets/readme/Reader-Cover-Dawn.webp" alt="Cloudig Reader Dawn" width="100%">

<p><strong>Reader · StarNight</strong></p>
<img src="docs/assets/readme/Reader-Cover-StarNight.webp" alt="Cloudig Reader StarNight" width="100%">

### Structured content rendering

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

## Content time and independent data standards

- Content time starts empty and is set by the user.
- The system can describe everything from deep time and relative time to user-defined timelines.
- Conversation, Mark, Identity, ContentTime, and Library are separate records.
- User edits do not rewrite source records, and reparsing does not silently overwrite them.

## Themes and language

Cloudig V1.0 DawnGlow includes Dawn and StarNight themes, with Chinese and English interfaces. Switching the interface language does not rewrite user content, model names, or source facts.

## Requirements

- Windows x64
- Microsoft Edge WebView2 Runtime
- Install in a directory where the user can write

## Documentation, feedback, and license

- [Online documentation and platform examples](https://chenxing-cybervenus.github.io/Cloudig/)
- [GitHub Issues](https://github.com/ChenXing-CyberVenus/Cloudig/issues)
- [Zhihu](https://zhuanlan.zhihu.com/p/2085630488027330496)
- [JOG-1.2 License](LICENSE)
- [Third-party notices](NOTICE.md)

ChenXing.CyberVenus is responsible for interface design and architectural standards. Osis is responsible for implementation and selected documentation.

**If Cloudig helps you, please give it a Star on GitHub.**

