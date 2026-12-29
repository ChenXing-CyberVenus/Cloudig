# Cloudig component updates · 采云组件更新

This branch serves signed component inventories and content-addressed files for Cloudig. For the Windows application, use [Cloudig releases](https://github.com/ChenXing-CyberVenus/Cloudig/releases). The presence of a component inventory does not announce a Windows release.

本分支供采云检查书签、解析器和阅览室组件更新。请从[正式发布页](https://github.com/ChenXing-CyberVenus/Cloudig/releases)获取安装包。

## 1.0.15 · 2026.12.30.1

支持离线阅读 ChatGPT 和 Claude 的技能文档，保留 Claude 技能提案状态。修复正文附件定位，改进五个平台的对话导出。

Read ChatGPT and Claude skill files offline and see Claude skill proposal status. Fixed inline attachment links and improved chat exports on five platforms.

- 适用于 Windows 正式版 V1.0.15。在采云中确认更新，完成后重启生效。仅供离线阅读，不在采云中执行技能。
- For Cloudig 1.0.15 on Windows, accept the update in Cloudig and restart when prompted. You can read skills offline. Cloudig does not execute them.
- ChatGPT · Claude · 豆包 Doubao · Mistral · Z.ai
- 书签 Bookmarklets `2026.12.29.4` · Parser `1.1.92` · Reader · 6.39 MiB from the bundled version
- [本批源码与书签文件 / Changed source and shipped bookmarklets](1.0.15/updates/2026.12.30.1/source) · [正式版源码 / Base source](https://github.com/ChenXing-CyberVenus/Cloudig/tree/57650454be58fce520e22bc79d2a72fc8c8c79d9)
- Build `45be425662054df801a465e4f012ef40c762c6b3` · Sequence 2 · [JOG-1.2](LICENSE) · [Third-party notices](NOTICE.md)

## 1.0.15 · 2026-12-25

- Initial inventories cover the bundled set and a separate acceptance set with earlier component versions. Both resolve to the same 45 files. The updated parser checks worker startup and resolves example files from the installation. The Reader and bookmarklets match the public V1.0.14 release.
- 现行随包版本和联网验收用的旧组件副本分别核验。两者指向同一批 45 个文件。解析器增加工作进程启动检查，并从安装目录读取范例。阅览室和书签与公开的 V1.0.14 正式版一致。
- Source / 源码 · [V1.0.14](https://github.com/ChenXing-CyberVenus/Cloudig/tree/source-v1.0.14) with the two updated source files under [1.0.15/source](1.0.15/source). Build revision 28e1a052685dfa66b16a07d05bd0de722863a00b.
- [JOG-1.2](LICENSE) · [Third-party notices](NOTICE.md)
