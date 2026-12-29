# 采云同源文档网页

维护：GPT-6-Astra·奥思·承卷开霁 Osis.ScrollborneDawn，2026-09-22。

只负责网站外框、路由与浏览器适配。文档正文、插图、目录/四档折叠、主题CSS和Reader组件仍直接取自生产模块，禁止在这里维护第二套正文或另画一套采云主题。

- 构建：`node scripts/build-document-site.mjs`，默认GitHub项目站点子路径 `/Cloudig/`。
- 本地查看：`node scripts/serve-document-site.mjs` → `http://127.0.0.1:4178/Cloudig/`。
- 交付：唯一派生目录 `artifacts/v1-document-site-live/`。公开仓库 `ChenXing-CyberVenus/Cloudig` 从 `main:docs/` 部署至 `https://chenxing-cybervenus.github.io/Cloudig/`。不上传整个工程或内部 Git 历史。
- 范例来源：由 `examples.json` 登记的 `artifacts/v1-public-edition/Cloudig-Examples.zip` 经原站点构建器核验、拆分。指南仅链接当前目录，不上传私人 Sample/Library，不重跑 Parser，不改签名载荷。
- 阅读投影：与桌面共用 `view-model-core.mts`；完整记录校验仍由桌面入口承担，网页构建时先对有限范例执行完整校验。网页无Engine、IPC、资料库或编辑权限。
- 部署适配：构建时只将应用 `/pages/`、`/assets/`、`/runtime/`、`/shared/` 等根路径前缀转换为站点子路径。原HTML/Conversation不做替换。
- 发布清单：`site-manifest.json` 登记来源和文件 SHA。交互站点首次默认 Dawn，主题与语言偏好仅留浏览器。

## 静态入口与引用

- `scripts/document-guides.mjs` 随站点构建，按章节标题及范例名从本轮公开材料生成 `guides/{zh-CN,en}/` 下的 chatgpt-branches、claude-offline、gemini-export、cloudig-standard 四对 HTML。即使章节换序也沿用原地址。更改标题、许可或退役范例时核对节选、作者、脚注和替代入口，不能靠下标或猜测重新对应。
- 首页保留原来的六个 # 路由。可折叠菜单、跨语言链接、软件引用和 JOG 历史入口使用普通超链接。站点地图只收首页与两种语言的独立页面，不加哈希或重复下载链接。
- 发新版时按正式发布信息维护根 `CITATION.cff` 的版本、发布日期和标签下的许可地址，核对与随包 LICENSE 署名一致。公开 main 根目录和 docs 下的 CITATION.cff 必须逐字节相同。文档单独更新不改变软件版本或日期。
- 构建后运行 `node --test tests/v1/ui/document-guides.test.mjs tests/v1/ui/document-site.test.mjs tests/v1/ui/document-editions.test.mjs`。验收桌面、手机、中文、英文、静态无脚本、三组 Reader 试读、JOG 章节回链与旧路由。核对 sitemap.xml 和线上清单。仅局部更新时以公开 main 为底，清单只合并获准文件和对应输入，逐项核回完整树。

网页验证用真实浏览器与实际指针；不把jsdom/构建检查称为视觉验收。签名安装包不重建，是否公开部署以老婆指示为准。

发布时保持文件字节：暂存静态输出使用命令级 `core.autocrlf=false`，用发布清单和 Git blob 核对；第三方许可/原始范例保留原有换行，不为消除空白提示重写。发布只使用独立的公开仓库临时检出；完成远端与实页核验后退役该自产检出，保留固定站点输出、Git 提交与本轮证据，不累积重复大目录。

## 分享预览

首页与八篇指南由 `scripts/document-guides.mjs` 在静态 head 写入 Open Graph 与 X 大图信息。正式图在 `release/media/site-cards/`，网站构建按原字节复制到 `share/`，地址带内容指纹。栏目 # 后面的内容不随 HTTP 请求发送，分享具体主题时用对应指南的独立地址。图片、标题或摘要发生改变后，已有社交平台缓存可能仍存在。

现行分享图沿用破晓与星夜的阅览室原画、题字及公开范例的桌面实拍。换图时核实范例、语言、图源和隐私，检查 1200×630 原图、320 与 360 像素宽的缩略图及 2∶1 居中裁切。只替换已审定的 JPEG，同步核对 `scripts/document-guides.mjs` 中对应的图片说明。普通构建不需要浏览器。

本机排版与审阅入口在 `artifacts/cloudig-share-en-20261227/`，其中 `screens/` 保留所用实拍，`render.cjs` 读取两份封面稿与这些截图，`index.html` 可对比原图和缩略图。中英文页面统一使用英文分享图，图片说明跟随页面语言。英文展示所需的范例标题与图表标签只在隔离演示库中翻译，保留原始数据与公开范例。`scripts/render-document-cards.cjs` 与 `scripts/document-card.html` 只复现此前的文字版式。不要把旧版输出覆盖到现行卡片。

发布前核对九个页面的正文、原署名和目录均未变化。发布后以匿名请求验证 HTML 和实际带版本的图片 URL、类型、尺寸及哈希。无需在社交平台试发，单改分享信息不通知 IndexNow。

## 发现与更新通知

Star、关注与作者介绍只在网页外框、范例操作区和静态指南显示。普通链接由读者自行打开。勿在共享的正文、Reader、导出文件或离线包内添加。官网构建保留项目目录内的 IndexNow 验证文本，按[官方文档的第二种方式](https://www.indexnow.org/documentation)指定 keyLocation。验证文本与软件签名无关。

1. 核对本次公开 main 差异，保留上一提交用于回滚。等待 Pages 部署成功，验证 HTTPS 响应、清单、正文和交互。只选择已核验且**实质变化**的规范页面。样式微调、重新构建、下载地址、其他项目与 # 路由不通知。日常测试与构建不提交请求。
2. 运行 `node scripts/notify-document-site.mjs --check <公开提交完整哈希> <规范网址> …`。逐项给出选定网址。检查公开分支、站点地图、验证文件、线上页面字节和 canonical，排除本地已有同内容回执的页面。自动比对只作第二道筛选。
3. 在本次发布授权内，将 --check 改成 --submit 只跑一次。单批 POST 到官方全局端点。将 `release/public/indexnow/` 下回执一同提交到工程，勿发到网站。200 表示收到，202 表示收到待核，均不保证收录。中途断线、拒绝或状态未明都保留回执，先核原因，禁止换端点重复通知。
4. 需要回滚时在公开 main 上对本次提交做反向提交，先看有无后继变更，逐项核验目标后正常推送、复查线上状态。保留通知历史，不因恢复而重新提交相同批次。
