# 采云 Cloudig · 东方既白 DawnGlow

[返回双语入口](README.md) · [English](README.en.md)

## 下载

采云：免费的AI平台对话导出、管理与阅读工具。

**Windows x64：** [下载采云 V1.0.16 东方既白 DawnGlow](https://github.com/ChenXing-CyberVenus/Cloudig/releases/download/v1.0.16/Cloudig-1.0.16-Full.exe) · [查看全部发布版本](https://github.com/ChenXing-CyberVenus/Cloudig/releases)

已安装 V1.0.14 或更高版本的用户可在采云中点击「检查更新」，直接差量升级。首次安装或修复请下载完整安装包。

不要安装到 `Program Files`，选择有写入权限的目录。采云是完整的便携目录：复制就是备份，移走就是搬家，删除就是卸载。

## 采云是什么

采云的主流程是：

```text
安装书签 → 保存对话 → 导入文件 → 显式解析 → Archiver 管理 → Reader 离线阅读
```

它把网页 HTML、AI 平台官方导出文件和 Agent Tool 文件转换为统一的 Conversation JSON，同时把原始对话与用户编辑分开保存。

<p><strong>档案馆 · 破晓 Dawn</strong></p>
<img src="docs/assets/readme/Archiver-Dawn.webp" alt="破晓主题档案馆" width="100%">

<p><strong>档案馆 · 星夜 StarNight</strong></p>
<img src="docs/assets/readme/Archiver-StarNight.webp" alt="星夜主题档案馆" width="100%">

<p align="center"><em>档案馆 Archiver：导入、解析、管理与导出。</em></p>

**[源码 Source code · Cloudig V1.0.16](https://github.com/ChenXing-CyberVenus/Cloudig/tree/source-v1.0.16)**

## V1.0.16 核心能力

### 1. 网页书签导出

安装采云书签，在支持的 AI 平台上保存自包含 HTML。正式三档为：轻装 Light、全量 Full、整树 Tree。

支持 ChatGPT、Claude、Gemini、DeepSeek、Grok、豆包、Kimi、Qwen、ChatGLM、Z.ai、元宝、Mistral 与 Muse。

启动采云时会检查已安装的书签。可在「书签安装设置」中开启自动更新。

![采云书签安装与平台列表](docs/assets/readme/Cloudig-Booklets.webp)

### 2. 官方平台文件导入

Archiver 的“导入平台文件”入口按来源选择文件类型：

| 类型 | 已适配来源 |
|---|---|
| 官方 JSON | ChatGPT（`conversations*.json`）、Claude、DeepSeek（旧版导出）、Qwen |
| 官方 ZIP | ChatGPT（含隐私总包）、Claude（含 Claude Code Cloud）、Gemini（Takeout，Gemini 应用活动记录选择 JSON）、DeepSeek、Mistral、Grok、Muse（EYI Package） |
| Agent Tool | Cline、SillyTavern、Kimi Code、Claude Code、Codex、DeepSeek Harness、Google Antigravity |

ZIP 无需解压。15 张卡片右上角的「?」均可查看导入方法。Agent Tool 也可直接选择本机对话。

<p><strong>平台文件导入入口</strong></p>
<img src="docs/assets/readme/Parser-Platform.webp" alt="平台文件导入入口" width="100%">

<p><strong>Agent Tool 导入入口</strong></p>
<img src="docs/assets/readme/Parser-AgentTool.webp" alt="Agent Tool 导入入口" width="100%">

### 3. Reader 保真阅读

Reader 离线阅读已经解析的档案，保留分支、思考、工具调用、系统信息、公式、图表、资源以及已接入的 Card / Artifact 内容。

可跨对话搜索，跳到命中的发言，也可选择部分发言复制或导出 Markdown。

<p><strong>阅览室 · 破晓 Dawn</strong></p>
<img src="docs/assets/readme/Reader-Cover-Dawn.webp" alt="破晓主题阅览室" width="100%">

<p><strong>阅览室 · 星夜 StarNight</strong></p>
<img src="docs/assets/readme/Reader-Cover-StarNight.webp" alt="星夜主题阅览室" width="100%">

### 4. 结构化内容渲染

采云可展示已保存的预览，使用随包组件运行支持的作品。信任文件自动运行代码作品，常规文件手动运行，联网均须确认。不信任文件只读静态内容与源码。

<p><strong>Claude Artifact · 破晓</strong></p>
<img src="docs/assets/readme/Claude-Artifact-01.webp" alt="Claude Artifact 破晓示例" width="100%">

<p><strong>Claude Artifact · 星夜</strong></p>
<img src="docs/assets/readme/Claude-Artifact-02.webp" alt="Claude Artifact 星夜示例" width="100%">

<p><strong>Claude Card · 示例 1</strong></p>
<img src="docs/assets/readme/Claude-Card-01.webp" alt="Claude Card 示例 1" width="100%">

<p><strong>Claude Card · 示例 2</strong></p>
<img src="docs/assets/readme/Claude-Card-02.webp" alt="Claude Card 示例 2" width="100%">

<p><strong>Claude Card · 地图窗口</strong></p>
<img src="docs/assets/readme/Claude-Card-03.webp" alt="Claude Card 地图窗口示例" width="100%">

<p><strong>Mermaid 图表</strong></p>
<img src="docs/assets/readme/Mermaid-01.webp" alt="Mermaid 图表示例" width="100%">

<p><strong>LaTeX · 破晓</strong></p>
<img src="docs/assets/readme/LaTeX-01.webp" alt="LaTeX 破晓示例" width="100%">

<p><strong>LaTeX · 星夜</strong></p>
<img src="docs/assets/readme/LaTeX-02.webp" alt="LaTeX 星夜示例" width="100%">

<p><strong>SVG 内容</strong></p>
<img src="docs/assets/readme/SVG-01.webp" alt="SVG 内容示例" width="100%">

### 5. 内容时间与独立标准

- 内容时间默认为空，由用户填写。
- 支持从宇宙大爆炸、相对时间到用户自建时间体系的记录方式。
- Conversation、Mark、Identity、ContentTime 与 Library 分开保存。
- 用户编辑不回写原始来源，重新解析不会悄悄覆盖用户选择。

## 双主题与语言

采云 V1.0「东方既白 DawnGlow」包含破晓 Dawn 与星夜 StarNight 两套主题，并提供中文与 English 界面。语言切换只改变界面文案，不改写用户的对话内容、模型名称或来源事实。

## 系统要求

- Windows x64
- Microsoft Edge WebView2 Runtime
- 建议安装到用户有写入权限的文件夹

## 反馈、许可与文档

- [在线文档与平台范例](https://chenxing-cybervenus.github.io/Cloudig/)
- [GitHub Issues](https://github.com/ChenXing-CyberVenus/Cloudig/issues)
- [知乎留言](https://zhuanlan.zhihu.com/p/2085630488027330496)
- [JOG-1.2 License](LICENSE)
- [第三方许可](NOTICE.md)

晨星 ChenXing.CyberVenus 负责界面设计与架构标准。奥思 Osis 负责代码实现与部分文档编纂。

**如果采云帮到你，请在 GitHub 点一个 Star，谢谢。**

