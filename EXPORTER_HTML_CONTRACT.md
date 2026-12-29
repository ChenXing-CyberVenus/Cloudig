# 书签导出 HTML 契约与厂商适配指南

**2026.12.29.4 · Claude 1.1.167。** 技能提案可选 `state_source` 与 `receipt.updated`，见[档案语义](bookmarklets/HTML_ARCHIVE_SCHEMA.md)。只读原站证据，缺字段不补默认值；不改存储层、原文或旧件读法。

**2026.12.29.2 已验收 · ChatGPT 正文文件。** 原消息中可保留 sandbox Markdown 引用；按[语义合同](bookmarklets/HTML_ARCHIVE_SCHEMA.md)只在所属消息内依据原路径找附件，读者侧不得把 sandbox 当成普通网页地址；无新必填字段。

**2026.12.29.1 Claude / 2026.12.29.2 ChatGPT · 技能。** 读[档案语义](bookmarklets/HTML_ARCHIVE_SCHEMA.md)的可选 skill_proposals、skill_mentions、skill_source。提及、交付、待审、已保存分别有证据才呈现；当前库版本不是历史批准版本。旧档兼容，不把源码作为指令执行。

**2026.12.24.4 · Claude 三档工具图片。** 以消息、返回块、调用 ID 和内容项序号关联 `tool_result.tool_images[]` 与 `media[kind=tool-image]`，按 `resource_key` 取得本地显示资源；原生字段和正式交付独立保留。[新增可选字段及还原方式](bookmarklets/HTML_ARCHIVE_SCHEMA.md)。无新字段的旧档仍读原始 `content`，图片引用不等于本体。

**2026.12.23.4 · Canvas 可选显示证据。** Kimi 的 `kimi-rich-content.works[].canvas_preview` 可含 `provenance`（`page_canvas` 为同块读取，`isolated_render` 为导出时隔离生成，非用户现场）和 `frames[]`（画布 `index` 从零开始、`id`、像素 `width/height`、`png` 数据地址）。缺图不伪造；仅按作品内编号和 ID 使用，原 `source` 与 `native` 不被截图替代。旧件可无此字段。清言、Mistral 仅修阅读预览。

**2026.12.23.3 物理层增补**：[单文件 refs/1](bookmarklets/RESOURCE_REFS.md) 可包在以下全部既有表示外面。先在原串上无执行还原，再分派段类型；可见属性也可能是引用。存储不合并事件、分支或文件身份。旧件照读；不识别的新层须明报，不能按空段通过。

**GPT Work 旧字段辨识。** 轻装、全量的旧 `capture_mode=work_dom_rescue` 按 Work 入口填充，不能据此判断是否发生页面抢救。入口看 `entry_surface`，实际取数策略看 `ai-chat-archive-manifest.capture` 的 `strategy`、`dom_rescue` 和 `runtime_tree`，并核对消息树与原生 ID。

**2026.12.19.4 · GPT 整树同一终答。** 先按可见轮次保留路径，再在各自路径中合并相邻重复终答。按 `turns[turnId].node_ids` 读取，合并节点的 `original_items` 仍持有该条回答的原始身份及晚到来源；不能仅数 `kind=assistant` 判断漏采，亦不可把来源写回其他分支。阅读用 `rendered_turns[turnId]`；`rendered_nodes` 中被折叠子项可为空。见[实测与方法](bookmarklets/platforms/chatgpt.md#tree-sources-1219)。

**2026.12.19.3 · GPT 个人上下文。** 原始候选、[补读记录及筛选](bookmarklets/HTML_ARCHIVE_SCHEMA.md#pc-1219)与阅读层分开。回答即使有候选，只要仍为 `seeded` 就按原消息补读。完成态 v1 筛选只作用于明确列入筛选类型的 PCA 来源，不得据此误删后补的保存记忆；过去对话另查可见性。来源归回答，不均摊给检索步骤；文件库来源不是附件。

**2026.12.18.8 · GPT 正文直链。** 原始 Markdown 保留各次出现。回复明确发布的独立 Library 文件链接可不在 `content_references` 内；三档按同条消息的 `library_file_id` 出附件，轻装不装字节。全量读 part.src，树按 part.resource_id 取 resources 的 src；原生身份、可验证的 `library_version` 与 `file_id` 仍在 part。下载前后稳定的同版对象可供已有 Space 文件卡以 resource_id 引用；没有证明不认同版。不把检索来源当交付。工具记录读 `activity_group.items`（含动态调用），同消息的 `native_evidence` 可带 `activity_code`、`tool_icons`、`tool_hide_expanded_content`；调用记录和回复说明不是独立执行回执。

**Space 页内可视化（2026.12.18.7）。** `chatgpt-space-page-files.pages[].snapshot.content.blocks[]` 的原生 `visualize:` 引用对应 `chatgpt-intelligent-ui-data.space_works[page_id+":"+block_id]`，不混入消息 `records`。核 `owners[]`（回复 ID）、`page_id / block_id / file_id`；内部沿用作品播放器投影，`raw.metadata.content_references[0].data.content` 是独立取得的 HTML，外层引用不是会话原生字段。状态来自该块 `metadata.visualization_state`，仅同文件 ID 可传入；缺失不得从标题、回答或另一作品借值。三档含作品源码；走已有还原层，别按字节一致合并实例。读取失败保留页内引用与 `missing_works`。

**2026.12.18.7 · GPT 回复归属（候选）。** 还原 `chatgpt-export-data` 后，按消息读 `items[]` 或 `items_by_node`。原站明示时保留 `model_slug / requested_model_slug / resolved_model_slug / thinking_effort / has_versions`；入口、标题、相邻消息不能替代本条字段。Personal Context 公开调用在活动组中；回答的 `memory_sources[]` 按 `citation_uuid` 区分同一历史聊天的多处引用，保留原生 `retrieval_origin`，`file_citations[]` 仍是文件库来源，不是交付附件。两类证据不能互推，缺项不等于未检索。见[核验口径](bookmarklets/platforms/chatgpt.md#history-probe-1218)。

**2026-12-18 · GPT 原生作品（候选）。** 先按本文还原共享字节，再读 `chatgpt-intelligent-ui-data.records[message_id]`。普通回答也可能有作品：按 `raw.metadata.content_references[i]` 的 `category=app_block / name=visualize / data.language=html` 取原始 `data.content`、路径、标题和参数；宽度来自匹配指令，`visualize[i]` 另列 wide 和 dependencies。状态只认原 `view_state.widgets` 的消息及序号，离线操作不写回档案。小模块由本记录 `resource_ids` 指向 `resources[id].source_url/code`，外部依赖清单不等于库已内嵌。原生统计图的 `reference_assets[i]` 指向 SVG，系列仍在原引用，不把画面当成数据源。见[取证与边界](docs/2026-10-15_GPT-Intelligent-UI专项研究与支持方案-承光织云.md)。

**2026.12.17.6 · GPT 作品视频。** [来源和播放副本](bookmarklets/HTML_ARCHIVE_SCHEMA.md)：按消息、作品序号、播放器序号归组，优先可读原始 `resource_id`；其次用该组实际选中源的 `playback_resource_id` 读 `resources`。不把转码副本当原件，不按文件名或视频标题跨消息绑定，不执行作品源码。没有扩展字段的旧件行为不变。

**2026.12.17.4 · GPT 可选扩展。** [地图分组视图](bookmarklets/HTML_ARCHIVE_SCHEMA.md)：原生合成帧照旧，`route_view` 把同视角底图、投影及选中项绑定到该地图的 placement。投影不是经纬度，选项不增加消息。

**2026.12.17.2 · [原生归属与官方对照](bookmarklets/HTML_ARCHIVE_SCHEMA.md)。** GPT 的 native_evidence 不新增气泡；建议与定时任务分离，历史附件与当前作品分离。Claude 的会话摘要、语音邀请与建议回执不当作新发言。所有字段可选，不改旧文件。

**2026.12.16.5 · Gemini 可选扩展。** [助手主线、主动消息、引用、媒体与原生图](bookmarklets/HTML_ARCHIVE_SCHEMA.md)。Agent 的用户数可能小于回答数；子任务不是新的主线发言。旧 Chat 与任务的入口保持。

**2026.12.16.3 · ChatGPT 图片与原生图标。** 还原字节引用后，`chatgpt-intelligent-ui-data.resources[id]` 如有 `{ "availability":"embedded_rendered_full_resolution", "mime_type":"image/webp", "pixel_encoding":"search_webp_q95" }` 即原尺寸有损显示副本，非原始文件。只在新候选更小且可重新解码为同尺寸时使用；原始图地址和资源槽位仍独立保留。树与全量均按 `chatgpt-export-data.native_icons[].owner_ids`、`ordinal` 读回原生 SVG，旧文件无此表时沿用原有呈现。[核对记录](docs/2026-12-16_全尺寸像素副本无损减重-承光织云.md)

**2026.12.16.2 · 图片。** 同尺寸静态像素副本不是源文件。按实际 MIME 与[采集来源](bookmarklets/HTML_ARCHIVE_SCHEMA.md)区分无损 WebP、PNG 和原件，不能凭扩展名或像素数认定原件。

**2026.12.16.1 · 可选增量。** [字段与来源](bookmarklets/HTML_ARCHIVE_SCHEMA.md)：文件库检索参考不是本轮上传或交付的附件；执行记录、建议回答不增加聊天条数。平台尚未返回的历史版本、反馈发生时间或推理用量均不是零，不能按相似文本或另一分支补写。详见[实证和限制](docs/2026-12-16_官方导出差异与Gemini反馈副作用-承光织云.md)。

**2026.12.14.3 · 阅读层重复样式（可选）。** DeepSeek、豆包、腾讯元宝、Kimi、Z.ai、Mistral、Grok、Gemini 只在最终物理存储变短时使用 `style#cloudig-paint-v1`。它和 GPT 的 `cloudig-css-v1` 不同：只作用于首个正文脚本前的真实起始标签，不改任何 JSON、源码或文件。按行从零编号，如 `[data-cg-p="0"]{fill: rgb(1, 2, 3);}`。原生样式表保证首次显示，紧接正文的本地脚本在其他脚本前还原行内样式（含模板）。无标志沿用旧文件。

机器端先用 [expandReadingPaint](scripts/read-archive-paint.mjs) 原位复原原 HTML，再还原资源字节和 UI 引用。双引号还原为 `&quot;`，不得用 CSSOM 重排属性值或将字典序号当成作品 ID。独立提取 SVG 前也应还原。入口 [readBookmarkStorage](scripts/read-bookmark-storage.mjs)，最小复现 [合成图与模板](tests/bookmark-archive-paint.test.mjs)。

**GPT 3.7.120 / 1.0.119 候选 · 可选样式共享。** 这是物理存储变化，不合并卡片或消息。静态页原 HTML、整树 `rendered_nodes` 和 `rendered_turns` 中，书签生成且逐字相同的长样式可引用同一份声明。其它字段（定义、源码、交互状态、附件、分支关系）不作 CSS 替换。无标记的旧文件照旧。

离线读取顺序：先还原字节引用，再读 `chatgpt-export-data`。仅当 `cloudig_css_storage:1` 存在，读取唯一的 `style#cloudig-css-v1` 原文。每行按零起连续编号，例 `[data-cg-s="0"]{display:block;…}`。用花括号内原文（双引号转 `&quot;`）将上述三个投影内的 ` data-cg-s="0"` 原位换为 ` style="…"`，移除存储标志后再解 `cloudig_ui_storage` 的消息归属。不要经 CSSOM 或 DOM 重排。编号缺失、重复或版本未知须报错。浏览器自带本地恢复脚本，静态正文另有无需脚本的样式表。参考 [无执行读回](scripts/read-bookmark-storage.mjs) 和 [双消息、双分支合成测试](tests/bookmark-chatgpt-style-storage.test.mjs)。

**Claude 1.1.140（候选，更新下方历史地图边界）。** 从 1.1.138 起，Duet 的 `resources[].kind=place_map` 为离线 PNG；用 `owners`、消息 `resources`、零起 `day_index`（-1 总览）绑定。1.1.140 的普通 Chat 工具卡新增 `map_locations`（经度、纬度）、`map_pins`（从 1 起序号、x、y）、`map_key`。按消息与调用 ID、资源 key 找同一张图，轻装从 img 的 data-resource-key 取，另两档沿用 data_url／data_ref。图的 left/top 为 zoom 下世界像素原点，width/height 为逻辑尺寸，实际像素乘 scale。不是屏幕截图或地点照片。Duet 选择卡保留原始 blocks、design_card 和独立回执；本地预览不写回。

**Claude Duet 1.1.134（候选）。** 任务线程 `message_ids` 保留接口的原始顺序；可选的 `reading_ids` 和 `process_ids` 是对话及过程／旧状态的阅读分区，不能以它们替换原始顺序。任务根、独立会话 ID、标题和显示标签不是同一身份。由卡片投递的操作保留 `composed`、`began_composed` 和原始 `body`；有证据的选择另见 `reading.choice_label`，不得用英文句式猜用户意图。附件明确给出同一频道同一线程内的 `provenance_reply_id` 时，`outputs` 在生产回复上，`storage_message_id` 记原存放位置。未得到这种关系时不迁移。行程坐标、照片与原始航段仍在源消息和对应资源中；Google 街道地图仅由阅读者点击后联网打开，不是离线保存的图块。

**Claude Duet / Code（1.1.117 候选）。** 仍从 manifest 的 `payload.element_id` 取 `claude-export-data`；只有这两个新入口使用 `osis.claude.work-surfaces/1`。按 `source.entry_surface` 分 `duet` 和 `code`，再用 `scope.kind` 区分主线、频道与代码会话。普通 Chat、Cowork 沿用原格式。离线读取不需登录。

Duet 1.1.130 的 `task_threads[]` 以原生 `root_id` 关联 `task_ids` 和按接口返回顺序的 `message_ids`，`complete` 标明这次是否收齐。可选的 `thread_refs`、`messages[].reading.task_ids` 分别保留线程引用及消息上的任务入口。每个原件仍属于自己的原生消息；在主线展示的线程子项并不因此换父。规则组的 `reading.group_id` / `member_ids` 表示一张阅读卡与多条源记录，不是合并或删除消息。连接器卡的 `reading.presentation.connectors` 由官方目录 ID 对应，`icon_resource` 与消息资源关联。图标字体、原生矢量和品牌图分别保留；离线点击不会向账户添加规则或连接应用。这些是可选的阅读资料，不改变 Code／Chat／Cowork 的合同。

Duet 的 `projects[].exports[]` 是实际导出文件，不是 `projects[].files` 清单。从 1.1.121 起，单文件网页通过原站下载动作且字节与清单相符时，导出件另带 `source_path` 和 `sha256`。没有这两项的原生格式导出仍可能是完整文件，按实际内容／字节读取；不能凭清单就认为有文件。UTF-8 文本保留 BOM，非 UTF-8 文本保留阅读副本及原始 `data_url`；下载优先原始字节。作品版本与对应消息由项目本身和 `owners` 保留，不用标题跨项目配对。

Duet 自 1.1.120 可另读 `scope.reading_ids`（顶层展示顺序）、`messages[].reading.owner_id`（原页显示关联）和可选的 `paragraph_lengths`（同一原文按空行可精确拼回时，各段的 JS 字符串长度）。三者不是新的消息或线程 ID；老文件缺这些字段时仍按既有顺序。地图照片用 `kind=place_photo`、`id="place-photo:"+照片绝对地址`、`owners` 和消息的 `resources` 关联，在原生地点的 `photos[]` 保留署名。资源含实际 `data_url` 才是离线照片；经纬度和路线意图不代表街道图块或导航轨迹。

**1.1.118 的阅读署名。** Code 的 `native_role` 是 SDK 投递角色，并非作者；`event_source`、`attribution`、合成／重放标记、父工具与执行者 ID 记录分流依据。`messages[].role` 才是可展示角色，包括用户、Claude、子代理、委派简报、系统、工具及回执转交；证据不足的输入不署名为用户。重放保留自己的原生事件和原文；若 `report_ref` 有值，阅读层转到同一执行者的同一份报告，不把报告再发一遍。对旧文件，不能凭正文像命令或系统通知就改认作者。

Duet 的 `channel.color/icon` 是平台选择，`channel.appearance` 是本页观察到的离线外观（原生 SVG、实际色值；缺值不补造）。自己发言的默认署名不重复显示，作者数据仍保留。`projects[].exports[].export_surface` 区分页内原站查看器与手动选择的独立原站页，并非以预览图替代原件。正文、文件入口、图表和可读卡片直接显示；地图的完整资料、未知组件定义、工具输入输出以及作品源仍与所属消息关联。

- Duet：`timeline_ids` 是主时间线原生顺序，`messages[].thread.reply_ids` 是在原消息展开的线程顺序。消息的作者、所属频道、根、会话身份与编辑状态分别保存；线程标题不是作者 ID。每次保存当前快照，没有原站证据便不声称保存了以前的版本。卡片结构和作品源码在原始 `body`，文件产出的全文、格式及修订在 `outputs`。独立作品的 `projects[].owners` 指向消息；`slug/ver` 是作品身份和当次版本；`exports` 区分网页源码、正文 Markdown 与原站生成的 Word，不把预览当全文。
- Code：`events` 按原生序号保留事件身份，`messages` 是可读事件，不是一条事件画一个聊天气泡。工具调用 ID、`parent_tool_use_id`、执行者原生 ID 各有含义；任务通知和子报告不归给主代理。文件卡通过工具结果 `file_ids` 引到 `resources`；官方给出 SHA-256 时核对原件。编辑结果的 `change` 保留原站给出的改前文本、原生补丁，只有精确匹配才能附上修改后的源码。本地改动记录不等于远程分支比较。
- 三档都保留消息、线程、语义、可读正文和取得的作品源码。轻装保留图片和文件信息，不内嵌普通非图片原件；全量／整树保存可取得的文件字节。这里的线程与委派不是互斥回答分支，不凭空生成切换按钮。发布、付款、授权等原站动作不在离线档案里执行。

GPT 公开分享的三档沿用各自既有 HTML 和消息载荷。manifest 的 `scope: shared_snapshot`、载荷的 `entry_surface: public_share` 表示**仅分享者发布的内容**，不是账号的完整树。来源是实际分享 URL；`conversation_id` 使用 `shared:<分享ID>` 命名空间，不冒充私有会话 ID。`shared_snapshot.kind` 区分 `message_slice` 和 `conversation`；有 `original_time` 时它是网页标记的原对话时间，不是逐条消息时间。按 `shared_snapshot.rows[].id` 对应原顺序的消息、来源及修订；富界面定义按同一消息 ID 在 `chatgpt-intelligent-ui-data` 中取。整树档不虚构未分享的父消息、兄弟分支或私有原件。

同一档案中没有 `learning_state` 不代表公式不存在。整树旧分支若只有接口定义，支持的组件可按自己的初值呈现「接口初始图」；该图不是原页现场快照，不伪造原页控件或当前值。 可选的 `learning_definition_slot` 只证明原页占位与该引用一致，不证明绘图器已挂载。

GPT 学习组件另有可选放置记录 `method: learning_state`：`reference_index` 是**本消息**原始 `content_references` 的下标；`client_version` 为原页实际绘图版本，不替代服务端版本。`values` 是保存时组件的数值/公式行，`inputs` 是现场可证的变量、数值、范围和步长；接口原始初值仍在引用中。`scene` 若存在，保存原生绘图计划、后缀运算、颜色、定义域、点、视口等实际提供的项，不含运行闭包。阅读面按组件和运算能力激活，未知保留原始渲染。原快照和同一组数学关系的可操作副本不是两条消息。

GPT 函数图放置记录 `method: native_function_graph`：`resource_id` 对应原生图，`reference_index` 在能确证同一消息内原生引用时填写，`rows` 保留本图的公式。GPT 3.7.141 / 1.0.144 起，若本组件 `learning_state.values.rows` 有唯一对应的表达式 ID，`rows[].tex` 为绘图采用的表达式，编辑框读值与它不同时另存 `editor_tex`（例如绘图为 `u^{vw}`，编辑器额外转义花括号）。不要拿编辑器串覆盖绘图表达式。无绑定证据时仍用本地编辑值、再回退该行初值；老件没有新增字段，不能推断没有编辑。可选 `parameters` 是该图实际采集到的滑轨状态（原生 `label/now/min/max` 等）；同名参数不会跨图合并。未记录不等于零，也不是可离线重算的声明。原始公式、定义域和初始定义仍在原来的机器区。

**单文件物理存储 v1（2026-12-03 候选；不改变平台逻辑数据）。** 有重复才使用，未命中沿用旧表示。[参考解码器](scripts/read-bookmark-storage.mjs)输入原文件 UTF-8 文本，不执行档案脚本、不联网，返回各机器区原有的逻辑 JSON。先解字节，再解呈现片段，最后才交给原适配器。不要从浏览器重排过的 `outerHTML` 读取精确源码，也不能把未解的引用当作空数据。正式 Parser 更新由总包接入，本候选不是该更新。

- `script[type="application/vnd.cloudig.bytes-v1+json"]` 中 `~cgB序号~` 代表与已存原件**逐字符相等**的一段 Base64；`~cgB序号=~` 后的 Base64 是本脚本的本地字节源，或由前方静态元素的 `data-cloudig-b序号="href|src"` 指向该属性中的原字节。解码仅替换字节串，不替换外层 URI、类型、文件记录、位置和身份。原文出现保留标记或没有净收益时，不写此表示。阅读面的图片和下载链接仍是原件；离线引导只同步恢复惰性 JSON，再由原有阅读脚本处理。
- 负载声明 `cloudig_ui_storage:1` 时，同一对象可以用 `html_ref`（GPT 部件）、`preview_html_ref`（Mistral 指定消息和版本的作品）或 `public_reasoning_html_ref`（元宝指定消息的公开思考）替代对应的 HTML 字符串。边界是原始源码中的成对注释 `<!--cloudig-ui-v1:N-->` 和 `<!--/cloudig-ui-v1:N-->`。GPT 非当前树节点只从该节点的 `rendered_nodes` 还原；不能从当前可见分支借用。确认消息／作品归属、边界与唯一性后还原原字段；未知版本、悬空引用、错主均报解析失败，不能吞成空字符串。原生数据、源码、作品和动作定义不从截图逆推。

Claude 1.1.92：Chat 的定时任务用原消息内的 `details.schedule-card` 表示；`data-osis-reminder` 为 `scheduled`（成功创建）、`operation`（管理或安排尝试）或 `fired`（实际收到触发通知）。`data-schedule-call` 是模型调用 ID；有证据时 `data-schedule-id` 是任务 ID，两者不能互换。工具块可有 `schedule_presentation`：原生消息卡回执／明确停止标记，及按相同任务 ID 只读获取的 `current` 状态快照（含观察时间）。创建回执不是当前启用证明，操作停止不是任务暂停，计划时间不是实际触发。字段缺失可读旧档，不据此猜更新、删除或成功。卡面可离线展开，但不能从档案控制线上任务。

Claude 1.1.89 候选：阅读面 `data-osis-reminder="scheduled|fired"` 分别属于创建、接收通知的消息，不是新消息。归档的原始工具调用和返回仍保留。在消息、工具调用与触发 ID 均匹配时，结果块可带来自原站呈现的 `scheduled_task_receipt`（含任务身份、名称、原站时区及显示时间）；没有此字段不等于没有任务。计划时间不是实际触发时间；没有可验证的触发记录，不生成已触发状态。仅有耗时的思考不是缺失的文字。

### 六站原生时间与引用（`2026.11.23.2` 已按用户委托验收）

以下为各站现有 JSON 中的**可选**数据，不改变消息顺序、父链、正文或图表。仅保存有来源的值；旧 HTML 无字段仍有效。不要用归档导出时刻补空值，也不要据平台更新时间推算用户编辑或生成时长。

| 消费位置 | 字段及含义 |
| --- | --- |
| GPT 普通会话、Work | `chatgpt-export-data.conversation_times.{create_time,update_time}` 与消息项 `updated_at` 均为原生 Unix 秒，可带小数。标记为已合并的消息有 `merge_provenance.{is_merged_message,source_message_ids,continuation_message_id}`；被引用对象未必另有正文。分页思考、前言按自身 ID，整树折叠重复项的原始项在 `original_items`；不要与导出器的 `merged_duplicates` 混用。 |
| GPT Dots | 消息项的 `dots_times.{created_at,updated_at}` 为原站 ISO 字符串，保留小数精度；不伪造会话时间。 |
| DeepSeek | `deepseek-export-data.conversation_times.{inserted_at,updated_at}` 是会话的 Unix 秒；轻装 `items[].attachments[].file_times` 用相同键但属于附件。轻装消息另存原生 `conversation_mode`、`accumulated_token_usage`，不解释成模型名或本条费用。全量／整树沿用原消息与原附件。 |
| 千问、Z.ai | 各站 payload 的 `conversation_times.{created_at,updated_at}` 是会话的 Unix 秒；Z.ai 消息另有同名键的 `native_times`，原有消息 `timestamp` 不变。 |
| ChatGLM | `chatglm-export-data.pair_times[pair_id].{create_time,update_time}` 为原站问答包的时间字符串，维持原格式，不补时区。问、答都以 `pair_id` 指向同一包，不另造两份时间。 |
| Kimi 轻装 | `kimi-export-data.conversation_times.{createTime,updateTime}` 为当前会话缓存的时间，每个值为 `{seconds: 十进制字符串, nanos: 整数}`。全量／整树仍在原有 `chat` 对象。 |

Kimi 三档的公开思考仍在原消息的折叠入口。平台改用新的工具流程控件后，已匹配的 `public_processes[]` 思考项可带 `block_id`，与同一消息里的原生思考块对应；不要把展开时的控件文字「收起」当摘要，也不要按相邻消息或全局序号借标题。

ChatGPT Work 回复中的 Space 作品页：若回复明确引用了可识别的作品页，可选 JSON 元素 `chatgpt-space-page-files` 与既有会话 payload 并存，不改变原附件语义。没有相应引用的旧档和普通会话不需要这个元素。`messages[].message_id/page_id` 指定入口，`originals` 把已核实的页内文件 ID 对应到这条消息的原附件键。`pages[].files[]` 按作品页文件卡顺序保存 `block_id/file_id/name`；全量和整树的字节在 `src`，或由 `resource_id` 指向原有附件（Full 的 `items[].parts[].id`，Tree 的 `resources`）。`size_bytes` 是已取得的实际字节数；`error` 不冒充原件。轻装只列作品页文件身份。无法证明历史同版的文件属于被引用作品页在采集时的版本，不回填同名历史附件；一页被多次引用，清单及页内字节不按消息复制。

**ChatGPT Work 公开活动组**（候选 `2026.11.22.1`）：`chatgpt-export-data` 的既有 `kind: "thinking"` 项可携带 `activity_group`。它是原活动组件的 `appData`：`title` 是组标题，`items[]` 的顺序就是可展开的步骤顺序；原生 `tool_count` 不一定等于可见行数。步骤可含类型、标识、显示文字、图标描述、搜索词和来源。按原项的 `message_id` 定位；整树按原 `items_by_node` 归属，不把步骤变成新消息，不合并其他分支的同名步骤。原始结构只作数据，不能作为脚本执行。旧 HTML 没有此可选字段，继续按既有思考项读取。

ChatGPT Work Site（候选 `2026.11.20.6`）：可选的 `script#chatgpt-site-data[type="application/json"]` 包含 `projects[]` 和 `messages[]`。按 `message_id / project_id` 关联原位卡；`deployment_id` 只有同一轮的原站记录能唯一对应时才填写。项目的 `version_at_capture` 和 `preview` 是采集时的版本号和画面，不证明旧回复当时的外观。可选 `document` 是 data URL，`document_bytes` 是部署 HTML 原始字节数，两者不表示源码包或所有外部依赖。没有文件字节不能从预览图、链接或登录壳构造正文。普通会话及旧导出可完全没有这个数据块。

> 本文件是 Parser / Reader 所需的机器级技术合同。第一次了解书签输出时，先读核心层 [`bookmarklets/HTML_ARCHIVE_SCHEMA.md`](bookmarklets/HTML_ARCHIVE_SCHEMA.md)；制作或修复书签先读重要层 [`bookmarklets/ENGINEERING_GUIDE.md`](bookmarklets/ENGINEERING_GUIDE.md)；十二站现行差异以 [`bookmarklets/platforms/README.md`](bookmarklets/platforms/README.md) 为维护入口。本文中按日期累积的平台段落只作技术兼容说明，版本事实不得覆盖机器注册表和平台现行档案。

本文件是 AI Chat Archive 的稳定技术交接入口，供三类维护者共同使用：维护网页导出书签的奥思、把导出 HTML 解析为统一 JSON 的奥思，以及实现统一 Reader 的奥思。

本文说明十二平台实际输出什么、原始payload与展示的边界；当前实现/验收以机器清单为准。集合2026.09.12.8的24轨为单美元语法候选，8轨未改；此前已验收集合2026.09.12.7保留。原始payload、schema与资源语义均不变，规则和诚实边界见 [美元与公式说明](bookmarklets/2026-09-12_美元与公式识别规则及验证说明-GPT-6-Astra.md)。下文日期版本是对应阶段证据，不是新的当前状态。

2026-08-09 的 ChatGPT Light `3.7.18-light`、Full `1.0.14-full` 与 AllBranches `1.0.13-all-branches` 曾作为当时验收基线，后续版本继承其消息级 `memory_sources`：Light / Full 对当前所选分支的全部适用消息取过去会话与保存记忆，AllBranches 对完整 `mapping` 的全部适用节点取同类来源，包括当前 DOM 不可见的分支。完整元数据直接解析；`marker_only` 消息按自身 ID 读取 `conversation_context_sources` 事件流，并用会话可见性接口过滤过去会话。DOM 面板仅作暂态接口失败时的有界救援，不再是主数据路径。实现与解析提示见 [`docs/2026-08-09_ChatGPT全消息全分支记忆来源补齐-GPT-5.6-Sol.md`](docs/2026-08-09_ChatGPT全消息全分支记忆来源补齐-GPT-5.6-Sol.md)。

同日的性能修复不改变上述输出语义：轻量（Light） `3.7.19-light`、全量（Full） `1.0.15-full` 与整树（Tree） `1.0.15-all-branches` 已全部验收。三版均在事件流给出 `status: done` 或 `[DONE]` 后保留此前全部来源、取消 reader 并立即结束，不再把服务端关闭长连接当作完成条件。整树（Tree）还继承父节点已见来源状态，并只为当前节点回看最多四个祖先来恢复邻近思考强度；不得再为每个节点重复解析整条根路径。真实 913 节点会话的构建访问量由 309,232 次降为同规模回归中的 4,555 次，来源内容、归属和分支结构合同不变；老婆已通过真实下载验收三个精确版本。

> 重要：本文件记录已验收的输出语义，不授权顺手修改书签。现行 `.js`、`.min.js`、`vendor/` 与 `legacy/` 均为输出锁定资产；只有用户明确重开某个平台的导出器工作时才可改动。`stable` / `candidate` 是既有维护轨和模式布局，不是本批验收状态；未来新版本仍必须重新进入待验收清单，候选文件存在、构建成功或自动回归通过都不能代替新的用户验收。

## 目录

- [一、工程边界](#一工程边界)
- [二、轻量（Light）输出边界](#二轻量light输出边界)
- [三、HTML 稳定外壳](#三html-稳定外壳)
- [四、解析器读取顺序](#四解析器读取顺序)
- [五、正文、资源与安全语义](#五正文资源与安全语义)
- [六、十二站适配表](#六十二站适配表)
- [七、分厂商说明](#七分厂商说明)
- [八、统一 JSON 与 Reader 的交接原则](#八统一-json-与-reader-的交接原则)
- [九、网页改版维护流程](#九网页改版维护流程)
- [十、回归检查清单](#十回归检查清单)
- [十一、工程入口](#十一工程入口)

## 一、工程边界

2026.11.18.2 兼容增量：豆包 `doubao-rich-content.cloud_artifacts[].native_sheets[]` 可保存 `id/name/pos/native_snapshot`，表示原件未返回时按同一工作簿与子表ID实取的快照；阅读层 `data-osis-native-sheet` 关联原站静态视图。它不证明 XLSX/PPTX 字节已取得；附件是否可离线仍由对应资源的实际状态和字节决定。Qwen Tree 只有服务端历史确获时才能标 `capture.full_tree_structure_validated=true`，DOM抢救的当前序列保留但不宣称全树。旧档不依赖这些可选信息。

### GPT公开分析与来源归属（2026-11-04已验收）

3.7.81-light／1.0.78-full／1.0.78-all-branches增加可选阅读关联，不改变既有payload版本、原始消息树或工具原文：

- `analysis_call_id`：公开Python代码项及其直接子节点`execution_output`共用代码消息ID；最终回答的`analysis_refs`按该分支祖先顺序列出同轮代码ID。关系来自mapping父子与同轮标识，不用`metadata.parent_id`、正文相似或位置猜配。HTML入口只打开已有代码/结果，不执行它们。
- `presentation: "source_summary"`：assistant携带来源、面向all且没有搜索查询时，保留tool兼容项、全部来源和原记录，显示为“检索来源”，不冒充新的web工具调用。可证明属于同一回答时增加`source_owner_id`；无法证明就独立保留。真正的搜索步骤仍按原工具规则展示。
- 可选字段不是新增正文，也不是删除/去重指令。解析器忽略它们仍能读原内容；需要还原阅读位置时按消息身份消费，不跨分支关联。详见[实施与证据](docs/2026-11-04_GPT分析入口与检索来源归属-承光织云.md)。

工程链路是：

```text
已登录的厂商会话页
  → 厂商专用轻量（Light）/ 全量（Full）/ 整树（Tree；内部 AllBranches）书签
  → 自包含、可直接阅读的厂商 HTML
  → 厂商适配解析器
  → 统一 JSON
  → 只读取统一 JSON 的 Reader
```

现行书签负责第一段，不负责替代未来的解析器与 Reader。导出 HTML 同时承担两种职责：

1. **人类存档**：脱离原站后仍可阅读消息、公开思考、公式、代码、图示、引用与已取得的图片。
2. **机器交接**：通过 inert JSON 保存平台、范围、顺序、资源、诊断与厂商可取得的结构化数据。

解析器不得把 12 站厂商 payload 当成已经统一的 Schema；它必须先识别平台与 payload schema，再进入对应适配器。Reader 则不应长期直接解析这些厂商 HTML，而应只消费解析器生成的统一 JSON。

Claude 已作为第 12 站进入验收范围，轻量（Light）、全量（Full）与整树（Tree）当前候选均位于 `bookmarklets/candidate/claude/`，已验收/被替换字节在 `legacy/claude/` 冻结。`bookmarklets/reference/` 中的 Claude Opus 4.8 旧书签仍只供阅读代码思路，不能当作现行输出契约。

`Organized/` 是私有、只读的真实回归证据，不是工程输入目录、运行时依赖或公开测试数据源。

## 二、轻量（Light）输出边界

现行 11 个 `stable` 维护轨均为轻量（Light）；Claude 轻量（Light）遵循同一轻量边界：

- 保存当前活动分支，或页面能够证明完整的当前 DOM 会话序列；不主动收集隐藏分支。
- 图片转成离线 WebP 缩略图：最长边不超过 1024 像素，每张不超过 1 MiB；整份导出不设图片累计字节上限，所有成功取得并完成单张压缩的图片都应内嵌。
- 非图片附件仅保存文件名、类型、大小、消息归属等可取得元数据，不保存完整文件字节。
- 懒加载的 `200` 是最大尝试次数，不是消息数量上限；实际结束条件是接口完成、DOM 触顶并连续稳定，或达到受限兜底次数。
- 会话标题沿用原站标题；只有豆包因站点标题长度截断而可能补 `-豆包`。
- 具体模型版本必须来自消息或 API 元数据。标题、文件名和用户自写文本都不是模型版本证据。
- 阅读正文不显示打印按钮、页脚、存档说明、warning 墙、失败图片、“公式未取得”或任何导出器生成的缺失/恢复/错误提示。可取得多少就忠实保存多少；诊断一律只进入 inert manifest，不进入用户阅读正文。

“自包含”指已取得的正文样式、公式运行结果与图片字节都随 HTML 保存。若原站或第三方图源拒绝当前页面读取字节，导出器只能保留元数据或静态占位；解析器不得在后台重新请求过期签名 URL，也不得把“识别到资源”误报成“已经离线内嵌”。

全量（Full）与整树（Tree；内部 AllBranches）作为独立、已验收模式存在，拥有独立版本、payload schema 与机器清单，不得悄悄改变或覆盖轻量（Light）的含义。未来任何新版本仍以真实浏览器输出和用户验收为准，不能由文件存在或自动合同通过代替。

### 2.1 数据覆盖与页面遍历

- 当认证接口或当前已挂载 DOM 能以消息 ID、角色、顺序和关键计数证明与目标消息序列精确覆盖时，导出器可以走零滚动快路；仅仅“总数看起来相等”不构成完整性证明。
- 精确覆盖不存在、任一身份或顺序不匹配、富内容仍缺失时，必须回到该平台原有的懒加载、虚拟列表补载和修复路径。性能优化不得用跳过正文、公开思考、图片、附件、来源或末条消息换取速度。
- 以当前虚拟 DOM 为主要富正文来源的平台仍须按原契约滚动并等待稳定；接口只能提供顺序或贫化文本时，不能用它覆盖富 DOM。正式 ChatGPT、DeepSeek 等接口完整路径可以直接使用接口；Grok 的结构化 response API 可优先提供消息步骤、公开思考与来源，但富正文仍与页面 DOM 互补；Mistral Work按§7.8验证API当前路径并定点补原生富视图，覆盖不全仍回退扫描；临时 ChatGPT 以及 Gemini、豆包、Kimi、元宝等 DOM 主导路径仍需实际补载。
- 已证明完整的接口数据不是“脏数据”，也不应先做一轮无意义的全页滚动；反之，接口存在不等于它已经包含页面向用户展示的全部结构。

### 2.2 抢救优先、来源锁定与诊断分层

- 启动时先锁定 `source_url` 与会话身份。异步滚动、展开面板、资源取得或 SPA 路由变化后，不得把切换后的地址写进原会话存档。
- 错误站点、无法识别会话 ID，或认证接口与当前页面 DOM 均为零消息时仍应停止；这些情况没有可供导出的会话事实。
- 一旦已经取得至少一组可信消息，后续接口、分页、滚动、公开面板、来源、图片、附件、字体或其他资源失败都不得抹掉累计结果。导出器保留已取得内容、记录精确缺口并继续到下载。
- ChatGLM / Qwen / Z.ai：API 成功后的 DOM 补读失败，保留原 API 消息对象、元数据和分支拓扑；只有 API 本身未取得消息才走 DOM-only 抢救。不得把两种失败合并后以局部 DOM 覆盖完整 API。
- UI 图标只按可证实的元素结构识别：Claude Cowork 正文/代码的私用区字符不是待删除图标；Gemini / Grok 正文图片的 alt 出现 icon、logo、profile 或“图标”不是丢弃理由。既有资源下载及代理边界不因本规则改写。
- 所有导出器诊断统一写入 manifest 的 `capture_diagnostics`；新成品不得再把同一事实复制到 `warnings`、`capture_gaps`、`recovery_notices`、`visible_top` 或厂商 payload 的导出器私有诊断字段。
- `capture_diagnostics` 固定为 `{ format: "ai-chat-archive/capture-diagnostics-v1", entries: [...] }`。每条记录必须是 inert 数据并带 `user_visible: false`；可记录阶段、范围、代码、来源消息/资源、原始错误摘要和已采用的回退，但不得保存无边界堆栈，也不得驱动阅读正文插入提示。
- 原站本来向用户展示的错误、工具失败和响应正文仍是来源内容，照常保留；这里静默的只是导出器自己的判断和运行失败。尚未生成任何 HTML 时的错误站点、零消息等致命失败可以在运行页面即时提示，但不产生带诊断墙的伪存档。
- 抢救优先不是降低当前成品的验收要求：已知且当前可取得的正文、公开思考、来源、图片、附件、图示与分支仍必须取全并正确渲染。

## 三、HTML 稳定外壳

### 3.1 编码与页面结构

- 文档是 UTF-8；除 DeepSeek 外，现行下载通常在开头带 UTF-8 BOM。解析器应容忍有或没有 BOM。
- 根文档具有 `<!doctype html>`、`<meta charset="utf-8">`、页面 `<title>`、可阅读的 `<main>` 或会话正文容器。
- 阅读正文、样式和 MathML 均直接写入成品，不要求 Reader 执行网页脚本才能看见正文。
- 需要保留源页 KaTeX 排版的现行书签固定携带布局 CSS，并在导出时尝试只把页面实际使用的 WOFF2 字体写成 `data:font/woff2`。字体候选可以来自已加载样式、Resource Timing 或原站资源；跨域请求失败时保留诊断并使用系统数学字体回退。2026-07-21 的完整 20 字体书签候选因超过 Chrome 书签 URL 字符上限已撤回。Parser 只读取已经下载完成的 HTML，绝不补下载字体。
- 机器数据放在 `type="application/json"` 的 `<script>` 中；它们是 inert 数据，不是应执行的 JavaScript。

### 3.2 统一 manifest

ChatGPT表情字体候选只在Markdown行内文本添加透明的 `span.osis-emoji` 包装，内容仍为原Unicode字素组合，不是图片或独立消息；解析可直接读取其文本。代码、数学、SVG及标签属性不受该包装处理，原始payload和manifest字段不变。表情采用本地字体，离线可读不等于各电脑字形覆盖或画风完全一致；系统缺字形时不生成错误提示或伪替代内容。

所有现行成品都包含：

```html
<script id="ai-chat-archive-manifest" type="application/json">…</script>
```

manifest 的判别值固定为：

```text
ai-chat-archive/manifest-v1
```

历史实现存在两组等价字段名，解析器必须兼容：

- manifest 判别：`manifest.format ?? manifest.schema`
- payload 脚本 ID：`manifest.payload?.element_id ?? manifest.payload?.script_id`
- payload schema：`payload.format ?? payload.schema ?? manifest.payload?.format ?? manifest.payload?.schema`
- 导出器版本：`manifest.exporter_version ?? manifest.exporter?.version`

部分平台的 manifest 没有 `payload` 描述对象，因此仍需使用下方厂商表中的固定脚本 ID 作为兜底。不要只凭脚本在 DOM 中出现的先后顺序猜平台。

2026-07-25 之前的成品可能在图片策略里带有 `max_bytes_total` 或 `total_limit`。它们只描述该历史导出器当时采用的累计限制；现行轻量（Light）不再写入这些字段。Parser 应继续兼容旧字段，但不得据此给新版 HTML 重新施加总量阈值。

manifest 主要用于：

- 平台、导出器版本、捕获时间和来源身份；
- 当前分支或当前 DOM 序列等捕获范围；
- 消息、用户、助手、思考、来源、附件和图片计数；
- 懒加载策略与稳定性；
- 图片候选、成功内嵌、失败、实际内嵌字节与单张压缩策略；
- 公式、未知组件、资源路由和其他诊断；
- 厂商 payload 的定位与 schema（平台提供时）。

所有新成品都应包含唯一诊断信封：

```json
{
  "capture_diagnostics": {
    "format": "ai-chat-archive/capture-diagnostics-v1",
    "entries": []
  }
}
```

即使没有诊断，`entries` 也保留为空数组，便于 Parser 与维护工具稳定读取。该字段只服务取证、复修和版本审计；Reader 不应把它自动渲染成 warning。历史 HTML 中的 `warnings`、`capture_gaps`、`recovery_notices` 与 `visible_top` 继续只读兼容，不要求改写旧档。

manifest 不是完整正文，也不是跨厂商统一消息 Schema。

### 3.3 厂商 payload

每份 HTML 还包含一个厂商专用 JSON 脚本。它保存接口或 DOM 无法仅靠最终视觉 HTML 稳定表达的数据，例如消息身份、顺序、父子关系、公开思考元数据、原始 Markdown、来源归属、模型 provenance 和资源状态。导出器自己的诊断只写 manifest 的统一 `capture_diagnostics`；厂商 payload 只保留原站原始诊断字段或来源事实。

厂商 payload 与阅读 DOM 是互补关系：

- payload 中已有原始 Markdown/分段正文时，以它作为语义来源，并用阅读 DOM 补充已经静态化的视觉组件；
- payload 只保存顺序和摘要时，以阅读 DOM 的富内容为正文，payload 用于身份、角色、思考、资源和归属校验；
- 两者冲突时不得静默选边。统一 JSON 应保存冲突诊断和来源字段，等待专项适配器规则处理。

### 3.4 消息 DOM 键

大多数平台的阅读正文使用 `data-message-id`；Gemini 与 Grok 使用 `data-source-id`。Mistral 还带 `data-message-version`。

这些键用于把富 HTML 与 payload 记录对齐，但不能一律当作唯一 DOM 主键：ChatGPT 的正文、公开思考摘要、reasoning recap 和工具记录可能共享同一个 `message_id`。适配器应保留同键片段的文档顺序，而不是后写覆盖前写。

CSS 类名服务于离线阅读，未来可以随视觉修复改变；解析器应优先依赖 manifest、payload schema、消息数据属性和厂商适配器，不应把 `.message`、`.turn`、`.rich-content` 等展示类当成唯一协议。

## 四、解析器读取顺序

建议固定以下算法：

```js
const manifestNode = document.getElementById("ai-chat-archive-manifest");
if (!manifestNode) return legacyOrUnsupported();

const manifest = JSON.parse(manifestNode.textContent.replace(/^\uFEFF/, ""));
const manifestSchema = manifest.format ?? manifest.schema;
if (manifestSchema !== "ai-chat-archive/manifest-v1") return unsupportedManifest();

const platform = manifest.platform;
const fallback = PLATFORM_TABLE[platform];
const payloadId = manifest.payload?.element_id
  ?? manifest.payload?.script_id
  ?? fallback.payloadId;
const payloadNode = document.getElementById(payloadId);
const payload = payloadNode ? JSON.parse(payloadNode.textContent) : null;
const payloadSchema = payload?.format
  ?? payload?.schema
  ?? manifest.payload?.format
  ?? manifest.payload?.schema
  ?? fallback.payloadSchema;

return ADAPTERS[payloadSchema].parse({ document, manifest, payload });
```

实际实现还应遵守：

1. 把输入 HTML 当作不可信文本，用禁用脚本的解析器读取；不要在浏览器中直接打开后执行其中任何脚本。
2. 先校验 manifest 与 payload 的 JSON 形状、schema 和平台是否一致，再读取正文。
3. 用 payload 的 `message_order`、`active_message_ids`、`items` 或平台顺序字段建立逻辑顺序；没有机器顺序时才使用已验收的 DOM 顺序。
4. 用 `data-message-id` / `data-source-id` 对齐富 HTML。允许同键多片段，并核对首尾消息身份、用户/助手计数与资源归属。
5. 正文语义来源必须由厂商适配器决定。不要用全局 `textContent` 把代码、列表、公式、引用和段落压成一坨纯文本。
6. 缺失、重复、顺序冲突、计数不一致、资源声明与实际 data URL 不一致时，输出明确 diagnostics；不得擅自补写内容。
7. 只有在 manifest 缺失时才进入明确的 legacy 识别器。不要把任意聊天网页或旧 HTML 猜成当前契约。

## 五、正文、资源与安全语义

### 5.1 正文和公开思考

- `user`、`assistant` 是会话角色；工具、代码、公开思考、reasoning recap、附件和生成内容可能是消息片段，不一定是独立轮次。
- 只保存页面向用户公开、可展开读取或接口明确返回的思考/过程内容。不得把“没有导出”解释为可以推断隐藏思维链。
- 公开思考的标题、正文、时长与 effort 是不同字段；Reader 不应把它们拼成不存在的原文。
- 用户换行、列表起始值、嵌套列表、代码围栏、表格和引用都是正文语义，不可仅靠视觉文本重排。
- 引用块只在源 Markdown 确实分成多个段落时保留段间距；同一引用段落中的连续引用行不得被渲染成每行之间都有空白的多个段落。
- Markdown 表格的 `:---`、`:---:`、`---:` 分隔符分别是左、居中、右对齐语义；有原始 Markdown 时以分隔符为权威，没有时才读取 DOM 中显式存在的 `align`、内联对齐属性或等价语义标记。不得复制原站错误的 `getComputedStyle()` 结果来覆盖这些语义。

### 5.2 公式与图示

- 成品 HTML 已将支持的 TeX 静态化为 MathML/安全 HTML，并保留平台能够取得的精确 TeX 或原始 Markdown。
- 解析器应优先保存原始 TeX，同时可保存静态 MathML 作为离线展示层；不要从 MathML 字形反推 TeX。
- `boxed`、`fbox`、`colorbox`、`bbox`、`tag`、矩阵、cases、aligned、文字盒和多行框均属验收范围。
- SVG、Mermaid、Markmap、Canvas/writing block 是不同组件。保留静态 SVG/HTML 结果和来源元数据，不要统一降级成“图表”字符串。

集合 `2026.08.08.1` 的 Mermaid 阅读 DOM 使用 `.osis-mermaid-card` 表达原位双视图：

- 真实页面已经渲染的、身份和消息归属可验证的静态 SVG / Canvas / 图片快照优先；普通 SVG、公式、图标和强调框不得按出现顺序猜配。
- ChatGPT 与 DeepSeek 当前轨道只接受所属消息中身份可验证的厂商原生 Mermaid 快照。ChatGPT 先从 API items 提取 Mermaid 源码、消息 ID 与消息内序号；目标消息未挂载时，先按 API 消息顺序定向移动虚拟窗口，触及当前上界时只加载一批更早历史并重新定向，最后才使用有界线性兜底。只有所属消息的原生 Preview 控件数已达到 API 源码数，才临时激活源码态控件、等待至多 2.5 秒冻结厂商 SVG，并恢复滚动位置与原 Code/Preview 状态；不得点击其他语言或普通 HTML 预览。页面仍未取得原生图时只保留精确源码，不生成近似图。
- 不支持、超长、超复杂、解析含糊或语义验证失败的源码只保留源码，不伪造图。这是保真回退，不是内容缺失 warning。
- 有可靠快照或已验证子集图时默认显示“图”，并保留“源码”切换；Parser 和 Reader 不应加载 Mermaid CDN、执行在线运行时或自行重绘后覆盖成品里的静态展示层。
- 图与源码保持原消息位置和消息归属。缺失图示不得中断整单，也不得把未匹配源码挪到回答末尾。
- Parser 可把双视图拆成结构化 Mermaid 源码和静态展示层，但必须同时保留来源顺序、原始源码与快照身份，不能只留下当前可见面板。

### 5.3 图片与附件

- ChatGPT Work Full/Tree 的 `retrieval_route: "space-page-file"` 表示确实取得原生文件字节。消息附件保留 `message_id` 及已有的 `sandbox_path`；可用时另带 `space_file_id`、`space_page_id` 与 `space_block_id`。完整作品页链接本身不是文件卡或历史版本证明。Parser 不需要联网核实、补配或改写历史文件；Light 策略不变。

- 轻量（Light）中真正离线的图片应是 `data:image/webp` 缩略图，并与 manifest 的 embedded 计数、厂商资源记录和对应消息一致。全量（Full）成功取得资源时应保存原始图片字节与真实 MIME，不强制转为 WebP，也不得把已经保存原字节的资源误记为 metadata-only。
- 现行轻量（Light）只限制最长边与单图压缩结果，不限制一份 HTML 中全部图片的累计字节数。达到旧版 8 MiB 阈值不得再成为省略后续图片的理由；因此多图会话的成品可能明显变大。
- Markdown 图片必须保留在原文档位置，并保留 alt、可取得的 title 与含括号的 URL 语义；资源成功内嵌时只替换该位置的资源地址，取得或编码失败时也应在原位置保留 alt、title 与源 URL 的可读语义兜底，不能静默删除或统一挪到消息末尾。
- 一个资源被识别但没有 data URL，只表示 metadata-only/omitted，不表示 Reader 可以离线显示。
- 非图片附件默认 metadata-only。解析器可记录文件名、MIME/类型、大小、来源角色和消息归属，但不得伪造本地路径。例外是 ChatGPT 全量（Full） `1.0.10-full` 与整树（Tree） `1.0.9-all-branches` 及后续兼容版本：正式会话正文中的 `sandbox:` 文件引用若能通过会话 interpreter-download 路由取得字节，则以 `data:` 资源原样内嵌；失败时才退为 metadata-only。
- ChatGPT 生成文件的资源身份由所属 `message_id` 与规范化 `sandbox_path` 共同组成。文件名或路径相同但属于不同消息/分支时必须保留为不同资源；解析器不得只按文件名或 `sandbox_path` 去重。
- 导出 HTML 可能含来源 URL、会话 ID、引用链接和资源元数据。这些是用户私有存档数据；公开报告、日志和测试夹具必须脱敏。
- 统一资源层建议用内容哈希去重内嵌字节，同时保留“同一图片在不同消息出现”的引用关系。

### 5.4 安全边界

- 即使导出器已经清理事件属性和危险节点，解析器仍应把 HTML、SVG、链接和 JSON 当作不可信输入。
- 不执行 `<script>`，不自动访问远程链接，不解析或刷新过期签名 URL，不恢复原站交互控件。
- Reader 渲染富 HTML 时使用白名单；外链应明确标识并采用安全打开策略。
- `source_url`、`conversation_id`、账号相关标识和登录态数据不得进入公开样例或错误上报。

## 六、十二站适配表

以下列出 11 个 `stable` 轻量（Light）维护轨，以及 Claude 当前三种模式；机器候选、自动回归与老婆验收分别记录，被替换版本作为逐字冻结回退。轻量（Light）版本的唯一机器清单是 [`scripts/bookmarklet-targets.mjs`](scripts/bookmarklet-targets.mjs)；独立全量（Full）/ 整树（Tree）的唯一机器清单是 [`scripts/archive-bookmarklet-targets.mjs`](scripts/archive-bookmarklet-targets.mjs)。

| 平台 | 发布层级 / 版本 | manifest `platform` | payload 脚本 ID | payload schema | 捕获范围 |
| --- | --- | --- | --- | --- | --- |
| ChatGPT | 待验收 `3.7.31-light`（不完整 `3.7.30` 已冻结） | `chatgpt` | `chatgpt-export-data` | `osis.chatgpt.chat-export/light-items-v2` | 正式会话当前可见 `active_branch`（可含消息级计划卡）；完整 mapping 接受同 ID 富元数据，按 generation 标识补入分页独有公开 thoughts，按工具消息 parent 引用或同 generation 补入公开 thinking preamble，并在所属 code item 保留公开工具活动标题序列；临时会话为运行时树当前路径；Scheduled 具体任务页为 `scheduled_runs` |
| DeepSeek | 已验收维护轨 `2.8.9-light` | `deepseek` | `deepseek-export-data` | `osis.deepseek.chat-export/light-messages-v2` | `active_branch` |
| Gemini | 已验收维护轨 `2.7.9-light`（无效 `2.7.10` 已撤回） | `gemini` | `gemini-archive-data` | `osis.gemini.chat-export/light-dom-v2` | `current_dom_sequence` |
| Grok | 已验收维护轨 `2.8.10-light` | `grok` | `grok-export-data` | `osis.grok.chat-export/light-dom-v2` | response API + 当前富 DOM；冷页面有界等待，短会话不要求滚动溢出 |
| 豆包 | 已验收维护轨 `3.5.6-light` | `doubao` | `doubao-export-data` | `osis.doubao.chat-export/light-dom-v2` | 认证历史顺序 + 当前富 DOM |
| ChatGLM 国内站 | 已验收维护轨 `2.5.8-light` | `chatglm` | `chatglm-export-data` | `osis.chatglm.chat-export/light-messages-v2` | `current_conversation` |
| Kimi | 已验收 `2.10.1-light`；旧 `2.9.12-light` 已冻结 | `kimi` | `kimi-export-data`，可选 `kimi-rich-content` | `osis.kimi.chat-export/light-dom-v2` | 当前会话 DOM + Vue/ChatService；搜索/引用分层，新增作品材料见§7.7 |
| Mistral | 已验收维护轨 `2.5.11-light` | `mistral` | `mistral-export-data` | `osis.mistral.chat-export/light-dom-rsc-v2` | active branch；DOM + Next Flight |
| Qwen | 已验收维护轨 `2.6.9-light` | `qwen` | `qwen-export-data` | `osis.qwen.chat-export/light-messages-v2` | active branch；API + DOM |
| Z.ai | 已验收维护轨 `2.7.9-light` | `zai` | `zai-export-data` | `osis.zai.chat-export/light-messages-v2` | `active_branch`；API + DOM |
| 腾讯元宝 | 已验收维护轨 `2.10.9-light` | `yuanbao` | `yuanbao-export-data` | `osis.yuanbao.chat-export/light-dom-v2` | 当前懒加载/虚拟列表会话 |
| Claude | 待验收 `1.1.41-light`（`1.1.34` 冻结回退） | `claude` | `claude-export-data` | `osis.claude.chat-export/light-dom-v1` | Chat 以实页顺序排列 text / 搜索图 / Artifact，API-only bridge 只留 payload；未水合 Shadow Mermaid 有界单向补齐；Cowork 用户 whitespace 与实页一致 |
| Claude | 待验收 `1.1.40-full`（`1.1.35` 冻结回退） | `claude` | `claude-export-data` | `osis.claude.chat-export/full-capture-v1` | 与 Light 相同阅读层级；`present_files` 原字节、Cowork Artifact/图片/图表与 React 机器字段合同不变 |
| Claude | 待验收 `1.1.40-all-branches`（`1.1.35` 冻结回退） | `claude` | `claude-export-data` | `osis.claude.chat-export/all-branches-v1` | Chat 完整树与同级切换不变；Cowork 无分支，保持 Full 等价和完整懒加载 DOM 扫掠 |

现行Full/Tree版本与验收以 `scripts/archive-bookmarklet-targets.mjs`、`scripts/bookmarklet-layout.mjs` 与pending清单为准；集合2026.09.12.8的新增语法候选不改变以下payload接口。旧版本数字只在阶段证据和冻结件中使用，不据此推断候选已通过。

## 七、分厂商说明

本节保留 Parser 已依赖的细节说明；日常维护只从十二份 [`bookmarklets/platforms/`](bookmarklets/platforms/) 档案进入。平台档案明确区分原站事实、书签取得与最终 HTML 保证，并记录不应跨站统一的边界。两处若因网页改版出现冲突，先依据真实页面、当前源码/manifest 和用户验收修正平台档案，再同步本技术合同中确属机器接口的部分。

### 7.1 ChatGPT

<a id="work-steps-1220"></a>

3.7.147 / 1.0.150-full / 1.0.151-all-branches：可选 `kind:tool` 的 `tool_activity` 记录原站开放的操作元数据，不是新的发言。保留该节点 ID、时间、作者，以及活动内的状态、`invoked_resource`、`browser_screenshots[]`、原生轮次和父关系。后者即使名称含截图也可能只有操作摘要。映射树父节点 `parent_id` 与回包提示 `source_parent_id` 不必相同。能唯一确认时，`group_message_id` 指同路径公开活动组，`group_step_id` 指 `activity_group.items[].id`，多个步骤可共用一项。按原路径读一次，别把原地折叠的阅读副本当第二条。不能配对的证据独立保留。浏览器完成标记仍属于独立的公开前言。不要推断原始页面历史、每步成功、动作次数或丢失的工具参数。

同一回复的 Markdown 配图也可为交付文件。保留文字路径和附件身份；轻装图像 part 可带 `sandbox_path` 及缩略图，全量/整树按 `message_id`、完整路径和资源键复用原件。图片和文件卡是同一份交付的两个用途，不重复生成文件，亦不能按文件名跨回复复用。

- Dot时间线在三轨payload增加可选`dots_files: [{message_id, attachment}]`：attachment保留原接口完整对象（含内层file及非文件附件类型），message_id绑定所属消息；这是原始证据，不代表字节已保存。已取得图片/文件仍由既有items.parts及资源表承载，成功与否按实际data字节判定。Light沿1024px/WebP及非图片仅元数据策略，Full/Tree取原字节；Dot附件按原生列表在该消息文字前。旧HTML无此字段仍兼容，消费者不应把原件与展示parts重复显示。来源和验证见[Dot附件专项](docs/2026-11-02_ChatGPT-Dot附件资源补齐-承光织云.md)。
- Dots 的原生线程附件保留于所属消息的 `dots_files`；另以该消息的可读 `items[].parts[]`（`type: html`、`thread_id`、`source_message_url`）显示一次。后者指向分享它的 Dot 房间原消息，不是子线程单独网址或已离线保存的子线程正文；无文字消息也有位置。同一目标可分别出现在不同消息里。
- 具体 `/scheduled/{automation_id}` 任务页不是新的正文格式。导出器先从任务接口保存原始任务对象，再读取其 `conversation_id` 对应的普通会话 mapping；只把 `message.metadata.automation_id` 精确匹配当前任务的助手消息作为运行记录，并按 `create_time` 排序。其他任务、配置会话中的普通节点和未标记工具链不得混入。无运行记录时仍保存任务设置和原始指令。
- Scheduled manifest 使用 `scope: scheduled_runs` 与 `capture.scheduled_task: true`；payload 增加 `entry_surface: scheduled_task`、原始 `scheduled_task` 和 `associated_conversation`，既有 `items` 及三轨资源策略保持不变。AllBranches 在普通会话仍保留完整树，在 Scheduled 页则保存该任务的完整运行时间线，不输出内部 `nodes`/`turns` 或伪分支控件。
- 普通 `/c/{id}` 页面中的“已安排”不是 conversation API 消息正文，而是独立 `data-automation-list` 组件。导出器按组件所在助手消息保存 `scheduled_components.lists[]`，用任务接口把每个任务的完整对象归一到 `scheduled_components.tasks`；离线阅读层在原消息下显示“已安排”卡，每个任务行用 `<details>` 展开设置。带 `metadata.automation_id` 的自动运行消息必须使用匹配任务标题作为模型名小字，不得只写 ChatGPT。
- `scheduled_components` 是可选扩展：`lists[].message_id` 指向所属助手消息，`tasks` 以 automation id 为键。Parser 不认识该字段时仍可读取既有 `items`；认识后应保留列表顺序、页面可见 schedule label 与原始任务对象，不把计划卡误并进 Markdown 正文。
- 2026-11-02候选：`lists[].inline: true`表示DIL DisplayAutomation原位组件，不应再次追加到消息末尾；任务ID及所属消息绑定原位，完整DIL/组件结果/工具JSON照旧保留。新工具的`automations`与`automation`可提供快照，但查询结果不自动成为正文卡。独立任务入口兼容`/scheduled/automation/{id}`。
- `scheduled_components.task_sources[id]={source:"automation_api",captured_at:ISO}`表示本次读取并核验身份的当前详情；没有该证据的行标为“记录状态”，不冒充当前状态。卡面直接显示状态，暂停项继续可读且可展开设置；暂停或完成任务的未来计划日期不标为确定下次运行。原始历史记录不回写，离线页不轮询/运行/更改任务。
- Markdown 行内 `$…$` 判定必须拒绝含 URL/Markdown 链接的跨金额配对。来源标题和 URL 均须允许断词；真正的超宽公式只在自身容器横向滚动，不得撑破会话列。
- 正式会话主要数据来自 `/backend-api/conversation/{id}`，但 UI 左右切换分支时接口 `current_node` 可能仍指向刷新默认分支。轻量（Light）/ 全量（Full）必须先读取 `main` 内当前可见、同时具有角色和 `data-message-id` 的消息，把它们映射回 API `mapping`；仅当这些节点能按页面顺序证明是同一条从根到叶的祖先链时，以最后一个可见节点为当前叶，并沿 API `parent` 回溯，从而同时保留 DOM 不展示的思考、工具等节点。DOM 证据为空、未知、含糊或跨分支冲突时才退回 `current_node`。`?temporary-chat=true` 没有可读会话接口；当前候选优先从页面 React 运行时发现并克隆完整消息树，轻量（Light）/ 全量（Full）取运行时当前路径，整树（Tree；内部 AllBranches）取全树与兄弟分支。发现逻辑只能按结构和可调用结果验证，不得硬编码 React 属性随机后缀、symbol 序号或组件类名；运行时不可读时才向下扫描并合并虚拟 DOM 窗口。
- 2026-08-26 改版后，`/backend-api/conversations/{id}/messages?before=…&include_has_versions=true&num_turns=50` 会提供部分历史消息比主 mapping 更丰富的 `finished_duration_sec`，也会返回主 mapping 已省略的旧公开 `thoughts`。分页结果同时含版本记录，不能替代完整树：相同 message ID 只合并 author/content/metadata；分页独有 `thoughts` 只有在 `request_id` 或 `turn_exchange_id / working_turn_id` 与主树某个助手 recap / 最终回答完全一致时，才作为该节点的附加 item 原位输出。它保留分页消息自己的 `message_id` 与公开 thought 行，但不新增树节点、不改 parent/children；证据不足的条目只进不可见诊断。请求逐项超时、总翻页截止或游标异常时保留主树。recap 时长只能取正数 `finished_duration_sec`、明确可解析的摘要文字或正数起止时间差；`null` 不得经 `Number(null)` 渲染成 0 秒。
- 新版 `[data-scroll-root]` 会卸载远离视窗的消息；Mermaid 的 Preview-first 状态可能只挂载 `data:image/svg+xml` 原生图而不保留代码 DOM。导出器以 API Mermaid 源码及所属 message ID 锁定目标，以当前挂载消息 ID 判断向前/向后加载，同一 owner 的多张图只定位一次，再按原序配对；整个补载必须有硬截止并恢复原滚动位置。无法取得真图时仍保存源码，不能用近似自绘图冒充厂商原图。
- payload 的核心是有类型的 `items`，包括 `user`、`assistant`、`thinking`、`recap`、`code`、`tool` 与 `assistant_asset`。
- `role: tool` 且作者名为 `api_tool` / `api_tool.*` 的节点即使夹带图片或附件 part，也仍是工具结果：全部文字和资源必须保存在同一个折叠 `tool` item 中，不得因“包含资源”把整份文件解析正文升级为普通 `assistant_asset`。`container.open_image` 等真正面向用户展示的生成图片/文件路径继续使用 `assistant_asset`，不能为了折叠工具正文而丢失。
- 正式 API 中 `type: "md"` 的用户正文与助手正文必须使用同一套离线 Markdown / LaTeX 渲染器；标题、引用、表格对齐、列表、任务列表、围栏代码、行内公式和块级公式都属于阅读合同。payload 的 `parts[].text` 必须保留取得的原始用户输入，不能用渲染后的 HTML 回写或覆盖。
- ChatGPT 接口可能把用户原文的 `\(`/`\)`、`\[`/`\]` 规范化成普通括号或独占行方括号。导出器只可在代码围栏、行内代码和已有公式之外，且片段具有明确 TeX 特征时，为阅读层保守恢复定界符；普通括号、普通方括号、代码和自然语言不可猜成公式。临时会话或正式接口缺少富资源而 DOM 已含图片/附件位置时，经过验证的 `type: "html"` DOM 正文仍优先于纯 Markdown。
- 同一个 `message_id` 可以产生多个按顺序排列的 item/DOM 片段；解析器不可用普通 Map 后写覆盖。
- `thinking` 保存公开思路摘要或可见内容；`recap` 单独保存时长、文本和 effort。Canvas/writing block、搜索、引用、工具调用和生成内容也不是普通纯文本段落。公开搜索来源必须附在所属助手回答末尾，不能集中挪到页面底部。
- ChatGPT code/tool item 可选保存 `reasoning_title` 与有序 `reasoning_titles[]`。它们是页面公开显示的工具活动标题和步骤，不是原始工具参数，也不是隐藏思维；Parser 应按原 item 顺序保留为公开 tool/status 内容，不能因为 `text` 已含 query 就丢弃。
- 分页消息中 `metadata.is_thinking_preamble_message: true` 的 assistant text 是页面公开的思考前言。主 mapping 可能省略该节点，但后续工具消息仍以 `metadata.parent_id` 指向它；导出器应把前言作为 `kind: thinking / visibility: public_preamble / preamble: true` 的有序 item 放在该工具前，不把它伪造为树节点。缺少直接 parent 证据时只能按同一 generation 标识归属。
- GPT Light3.7.74／Full、Tree1.0.71候选：主树中的明确公开纯文本前言保留既有`kind: assistant`、parts、模型、来源、附件，新增可选`presentation: public_preamble`供阅读面去除独立回答头。晚于最终回复的记录只在同一路径同一generation已有明确公开过程锚点时投影归位；普通短回复/未完成回复不删除。Tree轮次`node_ids`按展示顺序，`raw_node_ids`、原始nodes的parent/children和current_path保持原存储序列；旧消费者可忽略新增字段，不能把展示投影反写原树。
- ChatGPT `content_references` 不是只含 URL 的网页引用。过去会话和保存记忆必须规范化到所属助手 item 的 `memory_sources[]`：`kind` 为 `past_chat` 或 `saved_memory`，`title` 保存会话标题或记忆正文，`capture` 记录取得路径；`url`、`snippet`、`citation_uuid` 与 `reason` 可选。普通网页来源继续使用 `sources[]`，`Files` 等上下文来源继续走附件/资源合同。完整 `conversation_context_citation_metadata` 可直接解析；`conversation_context_citation_metadata_status` 为 `marker_only` 时，须按每条消息读取其 `conversation_context_sources` 事件流，并按可见性结果过滤过去会话。轻量（Light）/ 全量（Full）覆盖当前所选分支全部消息，整树（Tree；内部 AllBranches）覆盖整个 `mapping`，不可只扫描当前虚拟 DOM。保存记忆不得因共享个性化设置 URL 而合并，优先用 `citation_uuid`，否则用正文指纹。DOM 面板只作有界救援且必须按消息所在 `section` 证明归属；动作控件不得入正文，未解析内部标记不得单独渲染为“来源”。
- `conversation_context_sources` 是 SSE；完成条件是 `status: done` 或 `[DONE]`，不是底层连接关闭。增量读取必须处理跨 chunk 的半行，完成后保留全部已解析来源并取消 reader；没有流式 body 时才回退整段文本兼容路径。
- 临时会话运行时节点保留 `metadata.attachments`、`image_asset_pointer`、父子关系和当前叶。轻量（Light）使用既有缩略图管线，非图片附件保留元数据；全量（Full）/ 整树（Tree）通过取得的文件 ID 请求原始字节，不设置会话总容量硬上限。运行时捕获写入 `capture_mode: temporary_runtime_tree`、`temporary: true`、`conversation_id: null` 并保留原始 `source_url`。DOM 救援扫描仍须冻结已解码图片；只允许公开 OpenAI 搜索缩略图走限定代理兜底，认证图片和用户资源不得代理，并且每个图片任务必须有硬超时。
- Mermaid 图必须来自所属消息中实际渲染的厂商 `data:image/svg+xml` 快照，并按消息身份、API 消息顺序、消息内序号和精确源码配对。正式会话不能只扫描当前底部虚拟窗口；API 已证明目标存在而 DOM 未挂载时，必须走上述定向补载，并只在完整控件集合出现后取图。原生图尚未加载或配对证据冲突时只保存源码；不得调用有限语法渲染器生成近似图并把它标成原页快照。
- 模型名只信消息元数据中的 `model_slug`、`resolved_model_slug`、`requested_model_slug` 等 provenance 字段。
- AllBranches 把动态 JSON、HTML 或样式插入最终模板时必须使用 `replace(regexp, () => value)` 一类回调替换；不得把用户可控正文作为 replacement string，否则 `$&`、美元符号加单引号或美元符号加反引号等合法原文会被 JavaScript 替换语义吞改，甚至破坏 payload JSON。
- AllBranches 组装最终外壳时不得再用 `[\s\S]*?` 一类跨全文正则扫描巨大 `<main>` 或 inert JSON 脚本；长会话会让浏览器正则调用栈溢出。应按唯一固定开始/结束标记以 `indexOf` 定位，再用 `slice` 一次性拼接，既保留全部 payload 和资源，也避免把内容规模转化为正则栈深度。
- 正式会话中由 ChatGPT 生成、可供用户下载的 SVG、PNG、PDF、DOCX、TXT、代码或其他文件，可能不出现在 `metadata.attachments`，而只以正文 Markdown 的 `sandbox:/mnt/data/...` 链接存在。全量（Full）/ 整树（Tree）必须从每条消息正文发现这些链接，用该消息 ID 与会话 ID 调用 interpreter-download 描述符，再取得真实文件字节；阅读正文移除失效的 `sandbox:` 目标但保留标签，并在所属消息原位生成离线下载卡。整树（Tree）的资源表只负责字节复用，消息/分支归属仍由 `items_by_node` 与轮次树保存。
- 网页改版时必须分别检查“分支选择是否完整”和“内容类型过滤是否误删”；节点缺失不一定是分支问题。

### 7.2 DeepSeek

- 通过页面运行时的认证 HTTP 客户端读取历史接口，以 `current_message_id` 和 `parent_id` 重建当前分支，同时保留全部消息数量供审计。
- payload 的 `items` 已保存角色、Markdown/片段、公开思考、思考耗时、查询、来源、附件和工具记录。
- 快速模式与识图模式共用 schema，但附件/图片能力不同；解析器应按实际记录处理，不按页面模式预设必有或必无图片。
- 普通货币符号与自然语言中的 `$` 不能被误判为公式。带长中文的 `boxed + tag/tag*`、嵌套数字/字母/罗马列表和非标准缩进必须保真。
- 搜索/工具片段按原始 fragment 顺序保留在公开思考内；答案中的 `[reference:n]` 必须解析为可读链接，并在所属助手回答末尾保留该轮来源列表。
- 原生 Mermaid 位于助手消息的 `.md-code-block` 与 `svg.mermaid-svg` 中。新候选优先读取所属消息React `messageId`及代码卡`code/infostring`，旧DOM结构仍以角色和正文对齐；按准确源码匹配，不在输出时按序号借图。没有取得厂商SVG时只保存源码，不以近似图替代。
- 网页自身偶尔渲染错误不改变契约：只要能取得精确 TeX，离线 HTML 应正确渲染。

2026-10-19候选 `2.8.11-light / 1.0.8-full / 1.0.9-all-branches`（待老婆验收）：

- `capture.diagrams`记录当前路径目标图数量`expected`、已捕获`captured`和`scroll_attempts`；API正文完整时只补图目标，不全页重取文字。思考/正文都按消息ID和准确源码配图；原生代码视图及思考开合临时改变后恢复，不跨分支按序号借图。
- `items[].code_artifacts`为附加字段：`id`、`message_id`、`fragment_index`、`code_index`、`fragment_type`、`language`、`source`、`mime_type`、`filename`、`provenance:"message_code_fence"`、`preview_mode`、`dependencies`。`source`保留围栏正文含结束换行（CRLF依既有文本规范转LF），不因预览清洗改写；HTML里的下载字节必须与此源码UTF-8一致。
- 阅读层以`data-code-artifact-id`定位原位作品卡。静态预览在无脚本sandbox小框；`interactive`自包含程序只经用户点击在`allow-scripts`、无same-origin、无网络/设备权限的隔离框运行；`source`复杂程序只给源码及文件，不自动加载CDN/解释器。
- 代码派生文件不是平台上传/生成附件，不混改原`attachments/resources`计数或Light原附件策略。外部依赖URL仅是声明，不等于已下载该依赖。Parser需要消费此附加字段才能建立相应作品对象，不把“HTML源码完整保存”冒充现行Reader已支持所有运行。

### 7.3 Gemini

- 普通正文仍向上加载到DOM序列稳定，payload明示`current_dom_sequence_only`。2026-10-19富内容候选另用原生会话分页补作品/源码/公开摘要，不据此把DOM正文和分支事实改成“完整API树”。
- 已验收 Light `2.7.9-light` / Full `1.0.5-full` 逐条打开回答菜单中的“显示思考步骤”和“查看信息来源”，把公开思考正文放在所属回答之前，并把可点击来源及其标题、站点和摘要写回同一消息；生成图跨域 fetch/canvas 不可读时临时接管 `navigator.clipboard.write`，从该图“复制图片”的 `ClipboardItem` 取得图片 Blob 后立即恢复且不执行真正写入。Light 压成 WebP；Full 原样内嵌 PNG并标明页面复制来源；均不点击“下载完整尺寸的图片”，不额外产生图片文件。
- 生成图片存在“首次进入视口才解码”的状态。必须先完成历史加载，再把生成图宿主带入视口，等待 `complete && naturalWidth`，然后编码；第一次导出不能只扫描节点。
- payload 保存 messages、images、sources、artifacts、未知可见组件和懒加载统计；富 HTML 通过 `data-source-id` 对齐。
- SVG/图示应保存静态快照；`gem-icon-button` 等交互控件不是正文。
- Gemini 曾出现网页视觉编号与其复制 Markdown 不一致。已确认属于原站渲染问题；解析器应保存取得的源语义和证据，不自行“纠正”为猜测编号。

#### 7.3.1 富内容补充载荷（2.7.15-light / 1.0.11-full已验收）

- 既有`gemini-archive-data`及其schema不替换。`manifest.payload.rich_content`指向惰性JSON脚本`gemini-rich-content-data`，格式`osis.gemini.rich-content/v1`；旧消费者可继续读原载荷，新消费者按该引用合并，不能重复生成同一条消息。
- `native_turns`保留原生回答窗口的完整记录；`native_window_metadata`保留附加数据区；`pagination`记录页数与完整游标终止事实，可选`retries`记录本次有界恢复次数。`coverage`记录当前DOM回答ID、原生缺失ID与分页/身份综合完整性；消息数相等不能替代它。请求中的会话鉴权字段不写入载荷。
- 冷页候选2.7.18-light/1.0.14-full：`coverage.missing_dom_response_ids`补反向核对“原生已有、页面尚未加载”的回答；新写`coverage.complete`要求原生分页终止及双向ID覆盖，旧载荷无此字段不能推定反向覆盖。接口完整时在作品捕获前仅补已证明的DOM缺口；`lazy_load.native_expected_responses/missing_response_ids`记录目标与未补齐身份，不以一段高度稳定冒称完整。不更改消息树、原始内容或资源策略。
- `gemini-archive-data.messages[].model`独立于思维摘要，按精确回答ID取原生`turn[3][21]`；原生缺失才读同条回答详情。`model_provenance`区分`native_conversation.turn[3][21]`与`response_details.model_line`。无证据不拿当前模型选择器补全部历史；阅读层在回答末尾显示该轮模型。
- `artifacts[]`以`key`、原站`id`、`message_id`归属；`kind`区分document/research/code/quiz/slides/visualize。`source`是原始文本（包括原围栏），`native_record`是原生结构，`updated_at`是原生修订时间。原生revision metadata的类型数值不是人类版本号，不能直接渲染为“版本1/2”。
- 只读`ListArtifactVersions`返回值保存在`native_artifact_versions`；卡片的`history`含其他实际修订，原文逐版可下载。不会调用上一/下一版本导航、Create或Update来采集，也不将最新版重复引用当成多份历史源码。
- Slides的`slides[]`保留原HTML和附预览包装的HTML，**不是分页数组**；Full通过原生导出取得的PPTX在`files[]`引用资源键。HTML只做文件卡、可读文本和源码入口，不重建完整演示应用。
- Visualize预览、研究报告内图、媒体和字幕的真实字节放在`resources[]`；`data_url`或文本`text`只保存一次，`data-gemini-media`、`data-gemini-resource`等阅读节点引用其`key`。资源含名称、MIME、大小、可得SHA256与原来源；不能凭节点或文件名就判定已内嵌。
- Quiz保存完整题库、正确标记、解析、提示；HTML只提供本地练习，不修改原站作答状态。`media_groups`保留原生标题、风格/标签和歌词原文；Full存影音字节，Light仍沿轻装媒体边界，但不丢文本源码、题库和字幕。
- 普通回答的`messages[].sources`保留原生引用URL、标题、站点、摘要、`capture:native_citation`与`citation_ids`；原始引用组仍在`native_turns`，不把未经验证的数字字段猜成引用序号。文内chip以精确URL关联，来源面板是接口缺失时的回退，不以普通外链计数证明来源完整。
- 文档引用候选`2.7.16-light / 1.0.12-full`：富载荷新增`document_citations[]`，每项含`message_id`、正文`path`、原生`marker`、原生关联`context`、`sources[]`与`complete`；文档来源含`kind:document`、`title/filename/mime`。完整原生来源记录仍在`native_turns`，不制造URL或把引用上下文冒充文档摘录。阅读层按同消息`data-path-to-node`绑定，`data-citation-path`标记原位分组，可展开全部成员；同名重复引用不按标题去重。原生无编号的空占位不造`[?]`，真实编号仍保留。仅文档标记全部覆盖才免来源面板，其他网页/未知来源继续原路径。Light/Full原文件策略不变；引用记录不承诺附件字节可得。[专项与实证](docs/2026-11-11_Gemini文档引用原位兼容-承光织云.md)。
- `media[].url`是原地址，`access_url`仅补原站当前账号参数供实际访问；Light明确为需登录的在线入口，不冒充内嵌文件。`artifacts[].preview_capture`现为`native_copy_image`或`isolated_source_render`；后者经用户授权，在临时独立源框中执行完整原作品，生成初始状态预览后销毁，**不是原页当前交互状态截图**。`preview_render`记录`state:source_initial_state`、公共库地址、`draw_calls`与`svg_nodes`。原始source不改，归档HTML不自动运行复杂作品。旧候选`native_same_theme_repaint`不再使用。
- 研究报告保留正文、原始引用、`sources`中已引用/查阅来源、`research_process`原顺序和内嵌图源码。图与源码在作品自身原位，不追加到无关消息尾部。复杂交互完整运行交采云；完整源码已在HTML，不是等待以后再抓原站链接。
- 错误继续进入原有`capture_diagnostics`；不存在阅读层错误条。候选实测/最终用户验收见[Gemini专项](docs/2026-10-19_Gemini富内容与Canvas专项研究-承光织云.md)，本文不宣布产品Parser已支持新增载荷。
- 已验收任务模式`2.7.20-light / 1.0.16-full`沿用上述载荷，新增可选`task_turns`（事件数、父轮、自动续报身份）、`task_children`（子会话ID、完整原生轮及覆盖）、`task_schedules`（同会话排程与保存时状态）及`cloud_documents`。无用户输入的自动续报不造空用户消息，公开事件按顺序原位折叠，子任务当前完整内容与历史快照区分。消息时间保留`timestamp/timestamp_raw/timestamp_scope:turn`和来源，阅读层直接显示日期时刻，轮次语义与时区留在tooltip/元数据，不伪造独立发送/完成时间；Task混合模型字段标“记录模型”，不倒灌当前选择器。数字键扩展92保留完整组件HTML与已知组件数据，Task Canvas回退`artifact[14][0]`原源码；普通Chat旧字段仍优先。云Docs两档均保存实际DOCX至既有`resources`，`cloud_documents.resource`绑定资源键，另留`id/message_ids/url/filename/export_format/native_metadata/version_scope:current_at_export/captured_at/source_provenance`；同文档版本在导出前后核对，不把当前文件冒充历史版本，不含请求凭据。其他Light附件策略不变。[任务模式专项](docs/2026-11-12_Gemini任务模式采集专项与支持方案-承光织云.md)是实现证据，不代表Parser/Reader已接入这些新增字段。

### 7.4 Grok

整树若出现原站页面可见、但尚无接口父子关系的消息，可选的 `page_only_messages` 以原生 `response_id` 单独保存这些记录，`parent_response_id` 为 null，阅读层另列。它们不计作已确认树节点或已确认分支，此时 `capture.complete` 为 false。旧档无此集合合法。

普通会话的回复可选 `model`（响应本身的模型标识）和 `model_mode`（该响应的请求模式）。按 `response_id` 对应阅读层；整树同理，缺证据不从标题或邻居补。旧 HTML 缺 `model_mode` 合法；BOT 不依赖该字段。

- BOT候选Light2.8.17／Full1.0.15／Tree1.0.17保留原`grok-export-data`与manifest格式，独立入口仅匹配`/bot/{id}`，`scope=bot_timeline`；普通`/c/`响应树路径不变。BOT为已证实的线性时间线，Tree范围等同Full，不产生虚构分支。
- 可选`bot.format=osis.grok.bot-timeline/v1`：`agent_id/metadata`标识机器人；`records[]`保留`id/sequence/wire/raw`，其中wire是原分页条目，raw是其UTF-8/base64解码原文；按创建`seq`排序、按`updatedSeq`取同ID新修订，不能用更新时间重排消息。`history.pages/complete`记录逐页游标与真实结束；`projections[]`为阅读语义，不代替原件。未知卡片原结构保留在原位置，不尾追加。
- `messages[].source_id`对应BOT entryId，新增`bot_kind/bot_sequence/bot_entry_version/timestamp/reply_to`；阅读节点保持`data-source-id`，另有`data-bot-kind`，系统事件为`data-role=system`。问答卡保存问题、所有选项、自定义答案及responded/skipped/dismissed独立状态；存档不提交原站动作或申请连接授权。时间未知不填零；系统事件不强行计入问答平衡。
- BOT图片/文件的原`file:///home/...`是远端Bot电脑路径，不是用户本机文件，也不是HTTP图片代理地址。以原站只读`readAttachmentChunk`取得bytesBase64/mime/totalSize，逐块验证总长；资源记录`original_path/owner_ids`，既有图片/文件资源表保存状态与原字节。Light沿用缩略图＋普通文件元数据（`bot.file_metadata`，不混入images计数），Full/Tree保存可得原字节；同一资源多处出现按归属关联。认证会话不入档案，连接在导出结束关闭。
- 本次真实BOT样本覆盖正文/链接、问答、连接卡、改名事件、回应、时间及图片；复杂审批、Canvas/语音、BOT内Mermaid没有实页样例，不把原结构保留冒称全部复杂呈现已验证。普通会话的公式/图表/附件/来源/分支另做邻接回归。

- 2026-10-20性能候选2.8.13/1.0.11/1.0.13保留既有payload格式：Light/Full的`lazy_load.strategy`为`api_closed_path+targeted_native_messages`时，含`capture_ms`与`native_required_ids`；Tree在manifest.capture以`page_strategy`/`page_capture_ms`/`page_native_message_count`记录对应事实。缺路径/原生目标则回退完整扫描；诊断只入元数据，不能凭快路名称推断完整。

- 2026-10-20正文候选2.8.12/1.0.10/1.0.12不改payload/schema。普通助手正文由本消息原始Markdown投影，阅读副本增加`.grok-api-body`容器，`data-source-id`身份不变。原生媒体/未知卡片及未寻址资源保留既有DOM路径；图源配对、资源原件、来源与公开思考仍按本消息归属。原始`raw_message`不因排版修正被重写，诊断仍只在元数据。

- 2026-09-08已验收资源修正（Light2.8.10 / Full与Tree1.0.8）：不改payload/schema或资源字段。直接下载按持续数据重置30秒空闲计时，单资源180秒总等待、有限候选及独立重试信号；成功仍须完整读到流结束。原站样式的字体映射补充既有KaTeX候选，字体失败仍只入原有诊断元数据。Light不下载文件原件，Full/Tree维持原始文件与图片内嵌。

- `/rest/app-chat/conversations/{id}/responses?includeThreads=true` 返回的 response steps、timing、sources 与 tool usage 是新版公开思考和来源的优先结构化证据；页面折叠块和富 DOM 用于补足可见正文。侧栏只可作为旧页面兜底，不得因侧栏未打开就中断。
- 已验收轻量（Light） `2.8.8`、全量（Full） `1.0.6` 与整树（Tree） `1.0.6` 允许页面壳和认证接口并行启动后最多等待 60 秒取得消息 DOM，并持续显示等待时间；已经挂载的短会话即使没有超过 40 px 的滚动溢出，也必须识别其外层会话容器。消息一旦可用立即继续，不增加正常热页面等待，也不减少 response API、顶部懒加载、思考、来源、图片、附件或分支处理。
- 长语音会话仍可能依赖向上懒加载；不能把尝试次数当消息上限。payload 保存公开 thought、来源、附件、搜索图片和生成图片元数据；阅读 DOM 通过 `data-source-id` 对齐。
- 搜索图可能来自第三方并阻止页面跨域读取；现行实现有受限公共图像代理兜底，但 embedded 状态仍以实际 WebP 字节为准。
- 播放/朗读按钮必须移除，不能作为附件或正文。用户段落必须保留换行。

### 7.5 豆包

- `3.6.1-light / 1.1.1-full`补逐条`doubao-export-data.messages[].timestamps`：原`create_time/update_time`秒值与`finish_time_ms`转ISO保存；阅读层`time[datetime]`对助手优先使用完成时间，否则使用创建时间，用户使用创建时间，记录`display_source/display_timezone`。未知时间不伪造，`updated_at`不代替发言时间。原生`elapsed_block`的“共用时”与消息时间戳分开；显示分/秒、保留`data-elapsed-seconds`，不冒充纯思考耗时。

- `3.6.0-light / 1.1.0-full`新增富内容扩展（候选，验收状态看机器清单）：旧`doubao-export-data`与阅读DOM仍保留，额外惰性JSON脚本`doubao-rich-content`声明`schema: osis.doubao.rich-content/v1`。其中`messages[].native`保存原始消息/块；`works[]`保存renderer逐字HTML、依赖地址、显示模式与预览来源；`resources[]`保存文件身份、版本出现位置、类型/大小/状态及DOM定位；`cloud_artifacts[]`保存文档源文本、Slides原生block数据、Sheets各子表XML与版本信息；`subthreads[]`另存已完成子任务消息与分页完整性，不混入主消息序列。
- Chat与Work可混在同一`/chat/`会话中；按真实块类型选择富内容投影，不按URL、标题或案例ID分类。块数组顺序是阅读顺序，`parent_id`是连续子内容归属，`collapse_block_id`是另一个显示分组字段，不得据此把正文/文件全收进思考；补取内容仍定位到消息ID＋块ID。阅读节点增加`data-doubao-block-id`、`data-doubao-work`、`data-doubao-resource`和`data-doubao-thread-id`。
- 资源字节只在阅读DOM的`img/audio/video.src`或文件下载`a.href`中保存；新payload/manifest不重复存同一份base64，`resource_locator`说明对应`data-doubao-resource`键和`src/href`。媒体下载按钮复用播放器已经内嵌的同一字节；解析时不能只寻找`a[download]`而漏掉播放器。文件名不作资源唯一键，同名文件的不同消息/块/URI均保留。
- Light继续保存WebP图片和普通附件元数据；renderer源码、云文档源数据两档均保存。Full另存普通文件、云PPTX/XLSX、视频/歌曲/播客原始字节；媒体后缀与MIME按已取得文件头校正，不转码、不把WAV叫MP3。复杂作品保存完整源码、已取得依赖与静态预览，交后续采云解释；自包含小交互仅用户点击后在无同源权能、无网络的隔离iframe内运行，不执行原站任务、授权、登录或插件安装。
- 预览由作品原始程序临时隔离绘制后冻结，记录`preview_provenance`；原作品失败不伪造图、不改写源码，诊断仅入统一元数据。原始SSR的账号/认证/配置外壳不入档案，仅提取文档数据；认证header不保存。旧格式DOM及既有非标准TeX处理保持原路线。
- 这是最脆弱的适配器：虚拟列表会回收节点，首次观察位置不代表时间顺序。书签用认证历史中的 reply 顺序校正，并在必要时补回 API-only 文本，但不得用贫化的接口正文覆盖已有富 DOM。
- 解析器应以 payload 的 `message_order`、思考元数据和附件摘要校验顺序；完整富正文主要在带 `data-message-id` 的阅读 DOM 中。
- 必须核对最后一条消息身份，不能只比较总数。终点消息放错位置时，计数仍可能完全相等。
- 公开思考是交互式懒状态：需要点击真正的内部控制、读取正文并恢复原状态。图片必须在切换思考前冻结，否则虚拟列表刷新会让已取得图片丢失。
- ImageX 可能先给透明 SVG、shimmer 或占位 `srcset`。只有真实资源进入缩略图队列；后一次更高质量快照必须能覆盖同消息的早期占位。
- Mermaid 需要冻结 computed style、`foreignObject` 标签、viewBox 和原页宽高比；SVG 内段落必须清零外部文章 CSS margin，避免只显示半行字。
- 代码运行、预览、遮罩等控件只能在已经识别的代码块根内删除；语言标签和源码必须保留。

### 7.6 ChatGLM 国内站

2026.12.22.5 起，伙伴问候或原站明确隐藏输入的后台事件（`activity.claw_show_type=hide_input`），仅当没有真实输入、文件或其他用户载荷时，不生成占位用户节点。助手事件仍带原 `pair_id`、任务及活动；无问句时 `parent_id` 为空。不能按问答奇偶、空白文本或相邻位置补作者。

<a id="glm-task-contract"></a>

2026-12-21 · 清言 2.5.22 / 1.0.18。独立伙伴在 `chatglm-export-data.partner` 留当前 id、name、icon、portrait（内嵌）、描述、欢迎语、创建时间和可读的 identity_md / soul_md / user_md / memory_md / heartbeat_md；source、captured_at 区分详情与消息降级。资料可能跨话题，分享前检查。消息以 partner_id、pair_origins 关联，非昵称联接。memory_reads[] 以 message_id、event_index、call_id 回指本话题的历史读取结果，不是当前的全库。空值不推断未写入。

执行途中原生 user/add_input 同时保留事件 raw 及 user_message_id；对应 messages[] 的 user 发言以 insertion 记录 add_id、owner_id、event_index 和原 part / block。与主问题共享 pair_id，parent_id 依次衔接，按事件原位展示一次，不能把 raw 再渲染成第二条。旧件没有这些字段不补猜。

- 2.5.21 / 1.0.17：`chatglm-export-data` 按入口选读。群聊的 `room.group`、`room.members`、可选 `room.plan` 是群、成员和 Loop 快照。逐条以 `messages[].id` 保持原序，`group_message.message_id` 是原生字符串游标；`sender.id` 对应成员的 `identity_id`，不是成员行 ID。系统事件不是用户发言，`history_id` 可重复，不按它去重。单聊的欢迎消息可独立为首条。项目的 `project` 是当前会话的项目摘要，不是整个项目。
- 清影单件由 `video.item.id` 区分（页面 URL 共用），`video.labels` 保存显示参数；输入、输出是作品的结构化投影，并非另一次真实聊天。附件的 `delivery`、目录事件的 `delivery` 只在有唯一身份依据时挂回原位；关联已知但不能唯一定位的条目在 `deliveries_unbound`。轻装保留封面、文件身份及可取的 HTML/SVG 源码，全量在原件锚点保留字节，音视频播放器复用该份载荷。不得将 HEAD、预览或素材转换当作历史版本原件。

- 2.5.20 / 1.0.16 可选 `chatglm-export-data.messages[].activity`：模式、选择的模型与实际回复模型分开；`events[]` 按原站顺序，`part/block` 是包内位置，`process_index` 指向同条 `public_processes`，`text_index` 是该回复正文片段序号；勿再把聚合正文、工具简表作为另一轮输出。只在同一条回复的唯一调用 ID 和工具名一致时，结果的 `call_event` 指向原调用。图像工具结果同时保留结构体及带 `event_index` 的媒体；`todos` 为不同时间的清单快照，`widget.content` 是原生作品源码。下标均从零计。
- `file/dir` 事件的 `attachments[]` 是同一消息附件下标。附件 `origin=output|directory`、`event_index`、文件 ID、版本和路径用于归属。目录为读取时 `rev=HEAD`，`workspace_size` 不是交付字节数；`source_html` 是 HTML 作品源文本，不代替 Full 下载锚点内的原件。内联正文图定位在 `[data-glm-photo]`，`original_source` 记录同图原件回取路径。旧件缺失这些字段不反推。

- 2.5.19 / 1.0.15：`pair_id` 仍是问答包 ID。新版游标包另有可选 `chatglm-export-data.pair_origins[pair_id]`，保留站方 `message_id`（长数字字符串勿转数值）、可用的 agent 标识与名称、按原序的 `parts` 身份/模型/状态。没有此字段不等于没有问答。时间仍按 `pair_times` 读取，纯页面抢救的 `counts.api_pairs` 为 0。

- 标题不能信 `document.title`；会话名与消息顺序来自页面运行时接口和 DOM。
- payload 的 `messages` 包含 `content_markdown`、父/配对 ID、模型、时间、公开过程、搜索、工具、来源、附件元数据和媒体。
- 加载提示应位于页面上方中央，但提示属于导出时 UI，不进入成品正文。
- 未取得可靠具体型号时使用平台通用名，不从标题推断模型版本。

### 7.7 Kimi

2026-10-24消息时间候选：Light2.10.2把已读取的同ID、同角色ChatService `createTime`写入`kimi-export-data.messages[].api.create_time:{seconds,nanos}`，与Full/Tree既有字段同形。它是消息记录创建时间，不是完成时间；缺失或无效则省略。Full/Tree的`chat.model`及`chat.lastRequest.options.model`是会话/末次请求配置，不足以证明所有历史回复的模型，不能据此伪造逐消息模型；缺证继续回退平台名。

2026-10-24作品支持已验收（Light2.10.1／Full、Tree1.1.1；继承10月23日作品候选合同）：

- 旧`kimi-export-data`、消息树与阅读DOM不改合同；追加惰性`script#kimi-rich-content`，schema=`osis.kimi.rich-content/v1`，manifest的`rich_content`给出入口及独立作品/文件/资源计数。Parser可忽略此可选扩展继续读旧内容；它不是Reader已完成接入的声明。
- `works`以`message_id/block_id/tool_call_id`或正式`references[].matchedText → FileRef`绑定原位。`source/native`是原值；Widget源码、网站版本、文件、PPTD、任务/插件/问答卡分型，工具结果镜像不另造正文。网站创建工具与原生版本卡是两种位置，只在版本卡显示作品入口，原工具仍留工具区。
- `resources`记录原件/缩略图身份、MIME、字节、SHA及状态；内容可在`data_url`，也可由`package_id/package_entry`解引用。`packages`保存ZIP原包及成员表；同一成员不为每张文件卡再复制。`artifact_versions`以作品ID与版本绑定原生详情及版本资源；历史文件不按同名路径冒充当前工作区。二进制哈希相等时可共用内容，版本关系仍分别保留。
- 三档均保留完整可得消息/工具原值、Widget逐字源码、网站版本身份和源码证据、PPTD主文本/各页文本/必要字体。Light保留文本/工程源、受限图片预览及普通二进制附件元数据；Full/Tree保存可读原字节及完整输出ZIP。`source_sha256`与保存副本的`sha256`分开，不能把缩略图宣称原图。
- Widget简单自包含HTML/SVG/Canvas可显示隔离静态副本，点击“运行交互”后在无同源/无网络的隔离框执行原代码；原源码不改。WebGL、宿主消息桥、自定义组件或外部运行依赖复杂作品保留完整源码交采云，不在档案中伪造原站服务。颜色/字体按原生Widget宿主别名与当前页面语义变量记录，不逐案例猜CSS。
- PPTD保留原生`presentation`文本及资源关系；复杂网站保留原包、原始工具源码记录和版本清单。原站仅提供工作区而无旧版本独立包时明确`source_status=version_tool_evidence`，不能把当前ZIP标成历史版本。定时任务/插件推荐是只读记录，不在离线页新建任务、安装插件或连接账户。
- 错误仅写`diagnostics`，不向阅读层注入报错文案；原文/原件仍保存。完整性必须另查真实文件解码、源码哈希、原位数量及冷页/同页重复结果，成功吐司和文件体积都不等于通过。

- payload 主要保存 `message_order`、公开过程、`search_tasks`、图示、公式、来源和附件；完整富正文保留在阅读 DOM 中，原始 Vue/Markdown 数据用于恢复精确 TeX。
- Kimi's Computer 的 `web_search` 工具块在 ChatService 消息中直接带完整 `contents[]`。每个任务须保存查询、状态和全部搜索结果的标题、URL、站点、摘要及引用索引，并在 HTML 中作为默认折叠的工具任务显示；不能只留下“50 个结果”标题，也不需要依赖瞬时侧栏。
- 正文引用与搜索候选是两层数据：新版页面的空 `.rag-tag` 可用有界悬停补 URL，但消息 `references[]` 也要作为完整性兜底。行内引用统一编号，回答末尾另列只含实际引用条目的 `来源`；不得把搜索任务的全部候选重复冒充正文引用。
- 公开 Thought 位于 `.resize-container > .slot-container` 内；这两个是结构包装，不是可随手删除的 resize 控件。应先抓取内部 Markdown，再考虑解包。
- Vue 模板外层空白节点必须折叠；只对用户正文 `.user-content` 保留换行。把 `pre-wrap` 加到整个克隆树会产生异常超高气泡。
- Mermaid 与 Markmap 是两类图示。宽公式/矩阵允许局部滚动，但不能令整条消息出现无意义的超宽横向滚动。

### 7.8 Mistral

2026-12-21 · 2.6.6 / 1.1.6：`mistral-work-data.files[]` 的 `size` 仍为消息登记大小；`delivered_size` 为原站响应字节数。带凭证且大小变化时，`delivery=<格式>-with-c2pa`；`original_sha256` 来自父文件记录，`delivered_sha256` 是实际接收的整件摘要。`integrity=parent-sha256` 另核对还原父件，`bound-content-sha256` 核对重写后文件扣除凭证区域的内容，不声称恢复原字节或认证签发者。全量、整树按原卡 `resource_id` 存整份交付件；轻装图片可另编码为预览，交付摘要不是缩略图摘要。旧 HTML 不补造这些字段。

2026-12-18 · 2.6.2 / 1.1.2：机器数据不改写。除独立任务块外，检查 `contentChunks[].type=tool_call` 的 `publicArguments.toolUIState`、`publicMetadata.display` 与精确调用名。例：`agents.spawn` 的 agentName/task 或 `subagent.spawn` 的 name/message 仍是原始对象或 JSON 字符串；agent_path 末段只作展示。两族均有 spawn/list/send_message/interrupt，另见 agents.list_configs 与 subagent.stop/wait。publicResult.structured_content.type=error 是失败，不是执行成功；查配置、列举和搜索不是创建。阅读层 data-mv-task / data-mv-operation 标识事件，data-mv-linked 仅用于已验证并在本卡嵌入的子会话。未关联记录仍在所属会话；不要按名字或派发次数创建身份。

2026-12-18 · 2.6.1 / 1.1.1 Code Web（追加，不修改原块）：

- `mistral-work-data.code.reads[]` 以 session_id + message_id + index + tool_id 回指原生读文件回执；完整 UTF-8 读回需 offset=0、无节选、实际字节数同时匹配 returned_bytes / file_size_bytes、无冲突路径和失败标志。complete、size、sha256 和 resource_id 指向本次读到的字节。轻装也已有这段源文本，三档都可另存。不同时间读同名文件不合并，节选没有原件 ID；仅有图片说明不冒充图片。它们是工具读回快照，不是用户上传、正式交付附件或 PR。
- `code.children[]` 仅接收项目、parentSessionId、rootSessionId 和 subagent 关系核对成功的子会话，保留独立 session、messages、artifacts、subagents 和列表读取标志 complete。原生任务块依 childSessionId 或 subagentId 关联本地 ID 或 externalSessionId；不能定位到调用时保留在所属会话，不凭同名猜。无独立会话的 subagent_task 直接保留 task、state、response、outputText 与 error。普通 fork 不是子代理。
- `code.artifacts[]` 是会话级实体，本站本次前端用 pull_request 外部卡处理，保留原字段，校验归属后只给 HTTPS 入口，不自动访问外部仓库或执行操作。不能由空清单推断未曾使用工具。真实卡片、子会话非空值本轮仅有网页字段证据和隔离测试。

2026-12-18 · Vibe Work / Code Web（三档 2.6.0 / 1.1.0，增量字段，旧 HTML 无需补造）：

- `mistral-work-data` 仍为 `osis.mistral.work/v1`。消息以 ID、version（无则键中用 0）与 `contentChunks` 序号定位。Code 的 `code.session` 另核 projectId 与 sessionId，`code.artifacts/subagents` 保留原生列表；空数组不证明曾经没有临时文件。工具依调用 ID、回填依原块，不用执行顺序、文件名或文本相似度联接。公开思考、操作状态、两个输出流、压缩事件、原生任务配置仍在原块。
- `interfaces[]` 用 message_id、message_version、index、offset（块内 UTF-16 偏移）回指 OpenUI 原文；program 是可选解析结果，values 是能在同一作用域核实的已挂载值。images 关联资源 ID，生成图引用由 links 回指同一消息的 image_url 块；不能跨版本猜图。静态视图与受限的声明式离线操作不替代源码。
- `files[]` 同一消息的 file_reference 保留名称、声明长度、MIME、可用时的 delivered_size / resource_id。轻装普通非图附件仅列名；全量／整树按 resources[].id 取原件。新式 presentation 以 Canvas 及消息双版本、treeSha 和清单核验 folder 原件，PPTX 提纲不代表已获取网页外观；独立图 declarative-xy 是按数列还原，不标成原站截图。

2026-10-22 Slides呈现材料候选（Light2.5.16／Full、Tree1.0.12）：

- `mistral-work-data`仍为`osis.mistral.work/v1`，不改原始`source/native`、`preview_html`提纲、PPTX或原下载`resource_ids`。Slides追加可选`presentation`，schema=`osis.mistral.slides-presentation/v1`、`kind=marp`、`provenance=verified_renderer_recipe`；这是按原站实测规则保存的离线呈现配方，不是本次DOM截图，也不是Reader已接入的声明。
- `asset_key/message_id/message_version/version/source_sha256`绑定同一作品版本及原文；`renderer`给出`@marp-team/marp-core@4.3.0`、精确构造/渲染选项、原站外层代码围栏规范化与DOMPurify配置。Reader须随包提供转换组件，不在解析/阅读时联网；只写版本字符串不代表用户机器已安装此组件。
- `css_resource_ids`依次为原站页面基础层、引擎基础CSS参考、主题叠加层；同时有`page_css_resource_id/renderer_css_resource_id/theme_css_resource_id`可直接寻址。先应用页面基础层，再用原文生成Marp CSS（不能漏作者自己的style），最后叠加保存的主题CSS；**不要把beam注册进themeSet来替代原站后叠加行为**。`theme.resolved_imports`中`./default.css`已由引擎基础规则满足，离线副本移除此导入，不发网络请求。
- 上述资源与`license_resource_ids/dependency_resource_ids`仍进入原资源表，具有`role=presentation-style/presentation-license/presentation-dependency`、作品`asset_key`、真实`data_url/bytes/sha256`。它们不加入旧作品下载列表；旧Parser可继续忽略可选扩展，不多显示CSS/许可文件。manifest.work原`files`仅数原下载文件，新增`presentation_resources`独立计数。
- `dependencies`保存Markdown/HTML图片、背景、字体、源码CSS导入关系及实际状态；CSS相对地址按自身URL解析，重复URL/循环不重复抓。Light图片沿用有界WebP、Full/Tree保留原字节；必要源码/样式/网页字体不因Light而丢弃。系统字体仅保留原生回退栈，不假称已取得字节或承诺跨系统逐像素相同。单项失败保留原件与关系，标`recipe-incomplete`并只记静默诊断；不是完整却偷偷依赖在线URL。
- 当前已验证规则为`mistral-slides-2026-10-22`；原站接受的主题叠加为beam/default，未知声明保留，由引擎按其原生语义处理，叠加层回退default。不得因固定规则版本称未来改版仍相同。具体原站/离线四页对照、三轨冷页与重复证据及总包接入说明见[Mistral专项§14](docs/2026-10-20_Mistral-Work与Canvas专项调研及支持方案-承光织云.md#slides-presentation-candidate)。

2026-10-20 Work候选扩展（Light2.5.14／Full、Tree1.0.10）：

- `/chat/<id>`与`/work/<id>`同识别；`message.all`完整分页＋`chat.byId`＋`canva.all`提供结构，原生DOM补呈现。当前路径只有在DOM所有可见键均落入同一已知父版本链时才采用API快路，证据不全仍回退原扫描。公开思考正文已在本条chunk时不再为同一文本逐一展开。
- 保留原`mistral-export-data`与manifest兼容字段；追加惰性JSON `script#mistral-work-data`，schema=`osis.mistral.work/v1`，manifest.work声明入口。`messages`保存本档所含消息的原始块；`canvases`保存key(id::version)、类型、标题、归属消息/版本、source、native原值、resource_ids及preview_html；`resources`保存id、asset_key、name、mime、data_url、status、provenance。复杂作品由采云解释，不自动执行其源码。
- 工具`publicResult`可为结果数组外壳、ID映射、JSON字符串或普通字符串，原值全部留存；来源列表与调用结果并存。AFP/knowledge等非HTTP标识是source_uri，不补造站内URL；公开HTTP来源正常可点。
- `contentChunks`决定正文/公开思考/工具/Canvas的原位；`custom_element`是定义，正文`component://URI`才是放置点，不重复显示定义。Chart/Stock保留原生SVG静态图及原数据，Checklist支持本地勾选；React/HTML/Slides等完整源码和可取文件保留。HTML作品只显示隔离无脚本静态副本，原文件逐字不改。
- 三档均保留接口直接给出的Canvas源文件与内联XLSX，并使用原生导出返回的PPTX；原有Light图片压缩/普通附件元数据与Full/Tree原件策略不变。XLSX预览按workbook顺序与关系ID寻址，不以ZIP成员次序套标题。长Markdown Canvas的内嵌视图会显式截断，应按作品归属打开完整视图补图；原代码容器配对源码/图，完成后仅关闭本次打开的面板。
- 诊断只写现有manifest.capture_diagnostics与原始扩展元数据，阅读正文不增加warning。逐条模型仅用本条字段；会话modelConfig仅作为“当前选择模型”，不回填历史消息。

以下保留旧DOM/Flight兼容路径的约束；新Work API已提供完整公开正文时，不强制为同一段重复展开：

- 结合可见 DOM 与 Next Flight/RSC 数据，payload 用 `{id, version}` 表示消息顺序，并记录同消息版本、父版本、分支标签、公开 Thought、工具与引用。
- Light/Full只保存活动分支正文，Tree保存全部版本；manifest记录全部payload消息和非活动版本数量用于审计。
- 用户可展开阅读的 Thought 必须实际展开、读取并保存；“页面载荷未公开的推理”与“用户可见 Thought”不能混为一谈。
- 即使原网页没有正确显示上传的 TeX，能从源数据取得的矩阵和外框公式仍须由离线运行时正确渲染。
- 多次虚拟列表扫描的图示证据必须做并集，后一次稀疏快照不得覆盖先前完整快照。同一容器保留全部 Mermaid/SVG 源码；重复图只在规范化 SVG 结构指纹存在唯一匹配时复用源码，冲突时不靠全局序号猜配。普通 SVG 没有作者源码时可提供清理后的 SVG 序列化源码。
- Next Flight 的 Mermaid 源码可能位于独立 RSC chunk 而不在消息 `contentChunks`。导出器可建立会话级 Flight 图源池，但只有“该类型规范化源码唯一、该类型裸图唯一、消息中尚无同类源码”同时成立时才能补配；同类型多源码或多裸图必须保持未配对，绝不按消息序号猜测。
- Web Search 卡可能挂在 Thought 按钮的外层工具容器，而不在 `[data-message-part-type="reasoning"]` 正文里。应按 DOM 原序保存查询、Arguments、Response、结果标题与真实 `href`，payload fallback 也应依据相对 reasoning chunk 的位置归入同一助手消息，不能集中移到页面末尾。
- Mistral 工具卡位于 `.osis-rich` 之外，不能依赖富正文的通用 `<pre>` 断行规则。`.osis-tool-card` 与 `.osis-tool-section` 必须允许 flex/grid 子项收缩（`max-width:100%`、`min-width:0`），工具参数 `<pre>` 必须使用 `white-space:pre-wrap` 与 `overflow-wrap:anywhere`，必要时仅在卡内滚动；不得让长 Arguments / Response 撑宽整页。
- 上述规则只改变离线展示层。工具名、原始参数字节、换行、工具顺序、消息归属和 payload 均须保持不变，不能为了“好看”重新断句、截断或重排工具内容。
- 用户气泡按内容收缩，不使用强制固定百分比宽度。

### 7.9 Qwen

- 页面标题不是会话标题；会话名、活动分支、消息、模型与原始 Markdown来自接口，DOM 用于补富格式。
- payload 包含 `content_markdown`、模型、时间、公开过程、搜索、来源、附件元数据和媒体。
- 嵌套代码围栏可能损坏接口 Markdown；可见 Monaco 文本是代码正文的重要兜底，不能把空代码块当成真实空内容。
- 导出器生成的 Mermaid 卡以 `data-osis-archive-owned="mermaid"` 标记所有权；后续清理只允许保留该卡自己的图/源码按钮与隐藏源码面板，不得因此放过原网页的无关按钮或隐藏节点。
- 性能策略是：已 hydration 的行立即克隆，只对缺失富内容的行做短促视口补载，图片并发受限并使用缓存。不要恢复逐行长等待。

### 7.10 Z.ai

- 活动分支与原始 Markdown 来自 `/api/v1/chats/{id}` 及消息批接口；DOM 会抹平 `$` 与 `$$`，所以公式语义必须信接口 Markdown。
- payload 保存 reasoning effort、thinking 开关、消息顺序、公开过程、搜索、来源、附件元数据和媒体。
- 任意消息位置的原生 Mermaid 壳由“显示预览/代码”“下载为 SVG”、CodeMirror 源码和正文 `graphics-document` SVG 共同识别。导出器应整体原位转换该壳，保留隐藏或可见源码与正文图，排除切换、下载等工具栏图标 SVG；不得只处理最后一条消息。
- 具体模型名只来自 API `modelName` / `model`。现行页面显示具体 GLM 版本不是从会话标题猜出的。
- 用户正文保留换行的 CSS 必须限定在用户角色，不能影响助手 Markdown 排版。

### 7.11 腾讯元宝

2026-10-24消息时间候选（Light2.10.12／Full1.0.11）：`yuanbao-export-data.messages[].timestamps`可选含`create_time`（原生整数秒）、`created_at`（对应UTC ISO）、`source:"native_convs.createTime"`。从同会话、同agent、同消息ID且角色匹配的`convs[]`取得，用户与助手各有自己的值；虚拟窗口质量合并保留已验证时间，不以导出时间或回答时间补用户时间。旧档缺此字段仍正常解析；新字段的Reader显示需Parser明确接入。本次不改阅读层正文/样式、滚动策略或资源政策。

- 依赖懒加载与虚拟列表扫描；payload 保存消息顺序、公开推理、附件、参考索引、来源索引和资源策略，完整富正文保留在带 `data-message-id` 的阅读 DOM 中。
- 当前附件消息可能同时包含位于多模态前缀中的隐藏文字镜像和内容区中的可见正文。导出器必须在剥离 `class` / `style` 前按源节点与克隆节点的对应关系，只移除源页面中确实 `hidden`、`inert`、`aria-hidden`、`display:none` 或 `visibility:hidden` 的分支；不得对相同的可见段落做全局去重。图片与文件卡片仍应作为消息资源独立提取。
- 原站用户气泡尾部的展开开关是非 `button` 的 `.agent-chat__conv--human__expand-toggle`。必须只在 `userContent()` 克隆内、剥离 class/style 之前按这个精确类移除；不得按 `textContent === "展开"`、正则“展开/收起”或裸 `span` 形状清理。用户或助手正文中的“展开”、独立 `<span>展开</span>` 及作者写入的 `<details><summary>展开</summary>` 都是内容，必须保留。
- 参考资料是消息级数据。解析器必须依据 `source_indices`、`reference_indices` 和消息局部 DOM 归属，不能把全部来源移动到页面尾部。
- 原站显式序号由 marker span 与 content span 组合；只有准确匹配该形状时才能内联正规化，不能全局改写列表。
- 旧 `fbox`、嵌套 `aligned/tabular` 与正文框必须同时保留文字和边框，不能让框跑到文字下方。
- 上传图片只信导出时验证过的同源资源路由；生成图片轻量（Light）使用可见缩略图。独立全量（Full）若保存原图，必须在 PhotoView 层重新取得当时有效的原图签名，不得把可见缩略图误报为原图。
- 公开思考采用原页较轻的展开结构，用户气泡按内容收缩并保留段落。

### 7.12 Claude

<a id="claude-delivery-storage"></a>

#### Claude 1.1.153 · 交付和可逆物理存储

三档、同一语义 schema。先按 **script 的 type** 读 `claude-export-data`，不依赖下载文件名、站点、时间或脚本执行。三种互斥存法：原始 application/json、已有 bytes-v1、可选 `application/vnd.cloudig.bytes-v2+json`。不认识版本须显式报错。旧件不变，Reader 不应自行猜测或联网回源。参考 [无执行入口](scripts/read-archive-byte-storage.mjs)、[还原函数](scripts/restore-claude-payload.mjs) 与 [完整测试](tests/bookmark-claude-delivery-storage.test.mjs)。

- v2 的外层 JSON 保留原有 format、version、resources、resource_data（按原有键），让双击阅读、图片及下载保持同步。其余只放 `cloudig_section`。校验 codec 为 `claude-json-gzip/1`；按可信上限和 packed 长度限制将 data 从标准 Base64 解为 gzip，解压后严格 UTF-8 读 [字符串表, 机器对象]，长度须等于 packed。只在第二项递归把唯一键 `{"cgString":0}` 换回表中序号 0 的字符串；表本身不作标记解析，不共享记录身份。碰到原数据已有保留键时导出器不使用此存法。
- wire 为 true 时以 http_capture.raw_body_text **原文** 的 UTF-8 字节复原 raw_body_base64；另用该文本 JSON.parse 复原 raw_conversation，不能反过来用重新序列化的对象生成回包。只在写入前两项均证实可逆才置 true。src 列出的 artifacts 下标，用对应 file_data_ref 解析 resource_data 的 Base64，按保留 BOM 的 UTF-8 恢复其 source。空槽必须为 null，来源错、长度错、重复键、未知标记或指纹错均不静默降级。
- 按 keys 顺序合回原对象，不含存储标记。用原版 safeJson（ECMAScript JSON.stringify，不缩进；小于号和 U+2028/U+2029 用小写 Unicode 转义）核 UTF-8 字节数 bytes 与 SHA-256。参考实现 `expandArchiveBytes(html)` 可把整个 section 原样还原；不需要运行任何归档代码。纯 JSON 和 v1 沿用原读取顺序。
- Chat 工具回执按同消息原生 `file_deliveries[].file_uuid` 关联（全量、整树读 block.raw；轻装读 block）。与 `delivery_artifact_ids[]`、附件的 `delivery_artifact_id`、作品的 `file_uuid` / `delivery.tool_use_ids[]` 互核。只认同一会话组织的原件，核声明长度、实际文件和 delivery.sha256，重档按 file_data_ref 或 file_data_url 取，轻装按同一消息/作品卡下载链接取。额外成功 files-api 版本可没有发送回执，不能假冒用户收到的最终版。保留旧源码回放 provenance；不能因同名、同路径、同内容跨消息合并。

Claude 三档 1.1.97 候选：会话重读正常仍使用当次接口回包。仅在传输中断或服务端暂时失败后，若原页已取得同一组织、同一会话的消息树，且原生末行、当前叶、消息 ID 唯一、每条父链均闭合到真实起点（可以有多个），才可从当前标签抢救。此时 `capture.data_source=native_page_tree_after_interruption`，诊断码 `native-chat-tree-recovered`；Full／Tree 将页内快照保存在 `page_conversation_snapshot`，`raw_scope=native_page_tree_snapshot`、`http_capture=null`、`raw_conversation=null`。这不是 HTTP 原始字节；继续使用 `messages`、`resources`、`artifacts` 及其原有归属。Light 不因此新增整树原件。正常回包、Cowork 和旧档的字段语义不变。私有上传原图的下载响应即使只声明通用二进制，重档也按已识别的文件头设置离线图片 MIME；原始响应头仍在资源 retrieval 里，文件字节不重编码。

- `1.1.81`候选的原生 Mermaid 资源可带 `mermaid:{theme:"light"|"dark",source,group_key,provenance:"native-page-render"}`。同一消息、同一源码/出现位置的两个原站主题SVG共享`group_key`（原job key），各有独立resource key；不由导出器重新绘图或反色。默认阅读仍用捕获时主题，备用主题`display_eligible:false`表示不重复插入阅读正文，不表示资源不可用。Full/Tree沿用`data_url`/`data_ref`字节池；Light默认图继续由`dom_resource_key`引用HTML，备用图直接保留`resources[].data_url`。Parser应保全两份字节及关系，不能把备用图当失败或额外正文图片；旧无`mermaid`字段的HTML不变。`capture.dom_enrichment.native_mermaid`的`graphs/current/paired`只报告本次证据，不伪造缺失主题。主题补采恢复原auto/light/dark设置与滚动位置，局部失败保留原图/源码、只记诊断。

- Full/Tree `1.1.60`起可选内嵌字节池：`resource_data`是`短ID -> 完整data URL`字典；`resources[].data_ref`、`artifacts[].file_data_ref/svg_data_ref`分别替代原`data_url/file_data_url/svg_data_url`。只共用完全相同的数据字符串，不合并resource key、消息、分支、候选、下载名或失败记录，不转码。旧直接字段仍须可读；若直接字段与ref同时存在须一致，悬空、非data或冲突引用不得静默当作未下载。外层阅读HTML的`img[data-osis-data-src]`与`a[download][data-osis-data-href]`指向同一字典，本地脚本原位恢复后照常显示/下载，绝不联网。Parser惰性解引用，不执行HTML脚本；本轮不改payload富HTML、raw API/HTTP/DOM证据、工具参数和源码。Light保持原格式。无JS环境不能仅凭空src判为图片丢失，应读取字典；优化失败时保留原直接嵌入形式继续导出。

- 文档型Artifact候选使用`native_card.kind=docs/slides/design/design-system`，另有`source_url/source_provenance/revision/files/file_paths`。`files[]`保存实际成功写入/发布所证明的文件名、源码及原路径；Docs的XML/Markdown也在此，不能只查旧`artifacts[]`就断言缺失。`1.1.62`起阅读层只保留名称、文件下载和折叠源码，不再绘制这几类文档型预览，原Artifact地址只留机器元数据、不生成跳转入口，按同消息精确URL关联；成组文件不再重复显示，但既有按档机器记录仍保留。不是Claude编辑器或独立Artifact后续远端版本的完整镜像。
- 同消息文件创建后的成功`str_replace`/Cowork `Edit`按精确路径顺序重放，只有唯一旧字符串或明确`replace_all`才应用。更新`artifacts[].source/file_data_url/size_bytes`及SVG预览，并附`source_revision:{provenance:"successful-tool-edit-replay",base_tool_id,applied_tool_ids,scope:"message"}`；这是有证据的派生文件，不冒称服务器最终文件读回。Full/Tree保留原始工具输入与结果；Light沿用`create_file.file_text`去重，最终源码在Artifact中、修改调用仍保留。其他消息/分支不因同名路径合并；不执行shell或文件脚本，未知/非唯一修改仅记诊断，原始数据仍在。
- `1.1.63`起补充跨轮源码快照：沿`messages[].parent_id`的真实祖先链继承文件状态，成功且精确匹配的修改在当前消息生成/补全独立Artifact；旧消息的版本不覆盖，同名分支不串用。三档都保存完整`source`及下载字节，不因Light政策省去已可还原源码。`source_revision.scope="ancestor-chain"`另含`base_message_id/base_artifact_id`，`base_tool_id/applied_tool_ids`指向原工具证据；不伪造新的原始创建调用。Full/Tree可复用同消息`present_files`卡且无需重复取当前远端文件，避免把较新的文件当成过去版本。没有可信初稿、修改失败或成功修改无法唯一匹配时，不猜配；原工具输入/结果保留。不新增差分UI或通用远端版本枚举。

- 2026-09-24原生卡片候选：已识别的`*_display_v0`、`message_compose_v1`、`ask_user_input_v0`、成功天气结果及`visualize:show_widget`/`mcp__visualize__show_widget`仍保留原始tool_use/tool_result；同消息、同调用ID的阅读投影可附`native_card:{kind,tool_use_id,title,html}`。Light也保留此可选字段，未改schema或普通工具语义。阅读节点使用`data-osis-native-card`；调用ID在`native_card.tool_use_id`，普通卡另有`data-tool-use-id`，不混进thinking；分页条目完整列出，输入独有字段不因结果摘要而丢失。图片/原生图表仍使用既有资源表；HTML内的预览槽可指向既有job key，正文用实际resource key/data URL。原生图表保留实际SVG及数值表，散点图用`series[].points[].x/y`；测验`questions[].hint`独立折叠；`1.1.62`起选项用本地按钮选择，仅有明确且匹配的`correct_option_id`才判对错并显示对应反馈，答案/解析仍可独立展开，不把两种条件反馈一起摊平；Tree动态消息也由同一委托事件处理。地图保存地点/评分/照片/坐标/原地图链接，不承诺离线Google地图。Visualize完整原源码与预览并存，轻交互边界见下一条。Cowork仍由完整懒加载DOM决定位置，按同消息MCP容器/标题与调用ID关联，不能跨消息猜配。未识别或单卡转换失败仍走原工具保全路径，诊断仅进元数据。
- Claude `1.1.61`原生Visualize轻交互：仅由`widget_code`构成、没有外部`script[src]`或module脚本的小组件，可在`iframe.native-widget-preview[data-osis-widget-mode="inline-local"]`中保留内嵌脚本/事件；`sandbox="allow-scripts"`不带same-origin，srcdoc CSP不允许网络。普通Artifact与Docs/Slides/Design仍静态，不继承该许可，也不嵌入React/Three.js/Chart.js引擎。`native_card.widget_icons[]`可含`name/job_key/source_url/resource_key/data_url`；`native-widget-icon`沿用资源队列取得SVG，派生预览内嵌CSS图标，不放入`message.media`重复展示。原始`widget_code`不改；Parser只读这些数据，不能因本条在解析期执行任何脚本。Reader是否运行控件是其独立展示能力，不由书签替它启用。

- 2026-09-24临时Chat兼容：`/new?incognito=`仍使用原Chat payload/schema与`source.entry_surface:"chat"`；`source.url`忠实保留临时入口，`source.conversation_id`保存当前消息组件证实的真实UUID，不从通用URL推断身份，也不伪造`/chat/{id}`永久链接。Full/Tree原始响应继续保留平台`is_temporary`字段；没有新增必填字段或改变普通Chat/Cowork语义。

- Cowork 用户上传附件独立于正文：从 article 内 `MessageAttachmentsFile / MessageAttachmentsImage` 冻结图像 `src` 与文件 UUID，再写入原消息的既有 `attachments`、资源表与下载卡。Light 图片压 WebP、非图片文件只留元数据；Full / Tree 文件走同源 `files/{uuid}/contents`，响应未声明 MIME 时由已取得的附件文件名补充 MIME，不改字节。三版保留每个实际上传卡，不能因重复图片或用户文字未包含文件名而漏采；普通 Chat 的附件接口与既有 schema 不变。
- Claude 三轨当前待验收版本为 Light `1.1.40`、Full / Tree `1.1.39`；上一验收版 Light `1.1.34`、Full / Tree `1.1.35` 是逐字冻结回退点。Chat 接口 thinking 已有公开 summary/body 与时长时，不得仅因页面挂载 `TurnStatus` 就重复打开；time-only / 空 thinking，或当前挂载消息明确有活动面板而 API 完全没有 thinking/tool block 时，才读取该 disclosure。API text 多于 DOM rich block 时先建立有序强语义锚点，只在相邻锚点之间“未决 text 数 = 未决 DOM 数”时做位置补配；API-only 文件/Artifact 标题保留显式空槽，后续最终总结必须归到自己的 DOM 节点，不能重复渲染。公开 `image-search`、时间、来源、分支、模型证据与三类 payload schema 不变。
- Cowork 不调用 Chat 会话树接口。完整 Rocksteady DOM 时间线是可见正文、公开 disclosure、时间、图片、图表、Artifact 和富格式的首要权威，必须先完整扫掠并按位置冻结。公开思维保持 Sample 的 thinking/activity 表示；页面私有字形先从纯文本与富 DOM 克隆中剥离，只有可读文本、链接、媒体、代码、表格、数学或 Artifact 身份之一存在时才让富 DOM 覆盖可读摘要，结构非空但语义空白的壳不得制造乱码。Cowork 用户气泡按实页 15px/20px、12px/16px 和段落零边缘距渲染，该样式不影响 Chat。React `messageChainData` 的结构化工具逐字保存在消息级 `cowork_page_tools`；阅读层按同消息 `tool_use.id / tool_result.tool_use_id` 配对为默认折叠的工具调用，保留参数、完整结果及未知结构化内容，未配对结果也不丢弃。`WebSearch` 结果中的全部标题/URL可点击，原始结果仍可展开；仅有对应机器结果时移除重复的原生搜索行。思维摘要不并入工具原文，导出诊断仍只在元数据。DOM Markdown 缺少的 Mermaid fence仍可补入，DOM 真正缺少消息时才用 page-state 抢救。Cowork Tree 仍与 Full 等价，不制造分支。
- `/chat/{uuid}` 的 Light / Full 使用 `tree=False` 取得完整当前路径与全部工具，Tree 才使用 `tree=True` 取得完整规范化树、当前路径与同级分支；`/cowork/cse_…` 不误用 Chat 会话接口。Cowork 先滚到顶部唤醒历史，再耗尽真正的服务器分段入口；`[data-rocksteady-sizer][data-testid="transcript-sizer"]` 内隐藏的 “Load earlier/later” 是逐条移动虚拟窗口的无障碍步进器，必须忽略。若 1..N article 在唤醒后已同时挂载，先有界冻结全部位置以补回虚拟列表中间窗口；若时间线可滚动，仍按需从顶到底完成一次视口富内容扫掠，因为公开 Thought、工具、图片、Shadow DOM 图表和正文可能只在附近水合。只有完整且不可滚动的时间线才允许直接复用当前加载态。两种入口由 manifest `source.entry_surface` 明确区分。
- Cowork 助手 article 必须作为一个有序整体保存：公开 Thought、工具/搜索活动、可点击来源和最终回答保持页面先后顺序；可公开折叠控制先转换为惰性标签，再移除按钮，不能只留下最终回答。
- Cowork 没有消息分支。轻量（Light）保存轻量时间线资源；全量（Full）保存可取得的完整资源；整树（Tree）在 Cowork 入口与全量（Full）等价，不显示分支按钮，也不写虚构 branch tree、branch navigation 或分支计数。普通 Chat 的整树行为不变。
- 当前已挂载正文实行双轨忠实：消息 DOM 是段落、列表、缩进和可见布局的呈现权威，API Markdown 是原始字符、代码围栏信息串及后续解析的内容权威。该规则同时适用于用户与助手，原始 API Markdown 仍逐字保存在机器 payload。
- Chat 的接口—DOM 投影一旦由完整当前路径、`aria-posinset / aria-setsize` 与角色共同证明，就不得再因水平线、脚注或工具摘要造成的纯文本差异拒绝该条富 DOM。Markdown 脚注的引用与返回链接必须按消息和正文块重命名为局部唯一片段锚点，离线页不得把 `#...` 当成无效外链拆掉。
- 代码语言恢复先保留可靠的原生标记：Cowork同一代码壳仅含一个pre，且code的 `language-X` 类与组的 `aria-label="X code"` 一致时，直接转为 `pre[data-language]` 并去掉该壳重复语言标签，不猜源码语言。否则仍按规范化正文定位同一内容组，只有源围栏与DOM普通代码数量完全相等、正文逐个逐序一致时才补语言。Mermaid、Artifact、静态图示源码和相邻工具卡不参与普通代码计数。新版 `data-mermaid="true"` 的开放Shadow SVG须在克隆前静态化；归属不明时保持DOM不变，不靠全局序号配对。Cowork用户段落保留真实换行，只有外层气泡继续折叠排版空白；不改变原始文本或Chat呈现。
- Cowork Artifact 必须从所属消息 React 文件元数据取得 `fileUuid`、路径和文件名，再通过同源 `/api/organizations/{org}/files/{fileUuid}/contents` 保存字节；不得从卡片标题猜文件身份。全量（Full）与 Cowork 等价整树（Tree）在原消息位置提供预览和离线下载；文本类文件同时保留源码，SVG 既是文件也可作为静态预览。
- Chat 的 `present_files` 工具结果必须把每个 `local_resource.file_path` 归到所属消息，并与同路径 `create_file` Artifact 去重。全量（Full）/ 整树（Tree）通过同源 `/api/organizations/{org}/conversations/{conversation}/wiggle/download-file?path=…` 取得原始字节，写入 Artifact `file_data_url / size_bytes / mime_type / retrieval` 并在工具结果原位提供离线下载；轻量（Light）仍只保留接口元数据。接口失败只进入统一机器诊断，不在阅读正文制造警告或伪造可下载文件。
- 新版 Cowork 的 `Write` 工具行可能没有 `fileUuid`，但其 React 块在公开面板卸载前直接提供 `path / fileText` 或 `block.input.file_path / content`。三轨均须在折回页面前冻结路径与源码，但不能把Write/Read制作记录当作正式交付：工具内保留路径与源码；只有原生交付卡通过所属Artifact工具的精确file_path匹配时，才在该卡原位显示预览/源码/下载。Read面板文本不能冒充被读取文件的原始字节。现行产物可附`presentation_name/source_url`保存原生卡名称与来源；不覆盖真实下载文件名。
- Claude Chat的连续思考/工具按原始blocks顺序成组，不抽取全部thinking后再拼工具。正文仍保持原位；present_files正式文件卡以DOM锚点优先，离屏时采用原站已核验规则：回复以正文结束则卡片位于正文后，否则保留交付步骤位置。同路径创建/交付仅在同消息去重。Cowork的`cowork_disclosure_key`与阅读占位只关联已捕获公开面板，不能替代或删除原始工具字段；无关联证据时仍保留内容，不猜跨消息位置。
- Claude 页面可能为同一正文挂载重复 sibling。只有两个 sibling 的 `role="group"`、`aria-label` 身份均可确认，且纯文本与代码语言语义完全相同时，才删除后一个重复副本；缺少任一证明就全部保留。去重不得改变消息顺序、代码正文、Mermaid、Artifact、公开思考或工具内容。
- 离屏或非当前分支没有可复用 DOM 时，只允许做行内 Markdown 与代码围栏格式化，不得把用户输入中的 `1.`、`2.` 等测试文本猜成结构化列表。API 中未缩进、位于第 8 项之后的“请依次完成……”与其后段落仍是同级正文，不属于第 8 项。
- Chat 的完整接口树是普通 Markdown、公开 thinking `summaries[]`、结构化工具输入/结果、来源、附件与资源字段的内容权威；当接口当前路径条数与页面 `aria-setsize` 一致时，先保存当前可见窗口，再仅把 image-search 原位布局、未知视觉 result type、Mermaid/SVG/HTML 等页面专属呈现、空正文及未知 block 列入 `required_positions`。已由 API 完整给出的 `tool_use` 名称/输入和 `tool_result` 文本、knowledge、local_resource、来源与 raw 对象直接保存，不得只因页面也画了工具卡就反复滚页。页面专属位置先按消息比例定向定位，未收齐才加载更早片段并重试，仍失败才回退约 18% 重叠的线性完整扫描。接口已给出公开思考摘要和时长时同样不得重复遍历。Cowork 继续以 DOM 时间线为内容事实源，分段预载后最多执行一次单向富内容扫掠。不得为了提速取消未知结构回退、图表、图片、附件、来源或当前路径完整性校验。
- 抽取遵循 recover-first：优先读取会话接口并恢复消息树；接口树不完整或层级异常时尽量修复、保留已取得节点，再用当前页面 DOM 补回真正未对齐的可见内容，不能因为单个面板无法展开就终止整份导出。
- 当前活动路径按父子关系恢复，不能把全局 `index` 当作路径连续性；DOM 对齐同时使用路径序号、角色和内容签名，避免把分支或相邻消息错配。
- 轻量（Light）保存当前活动路径及轻量资源；全量（Full）额外保存可取得的完整资源字节、原始会话/HTTP 证据；整树（Tree）保存规范化完整树，并在离线页提供同级分支切换。三者都只在 manifest 的统一 `capture_diagnostics` 信封保留机器诊断，阅读 DOM 为零导出器诊断。
- 当前成品要求可取得的正文、公开思考、工具/搜索面板、静态图表、来源与附件完整保存和正确渲染；recover-first 只规定未来发生局部失配时仍应抢救其余内容，不是允许当前成品带已知缺失交付。
- Cowork 的局部 `aria-setsize` 不能证明历史已穷尽。已识别的同会话原生历史控制器须先完成串行补载；`capture.dom_enrichment.native_history` 为可选 `{ complete, requests }` 完成证据，未识别时为 null。已知原生历史仍不完整时不能因局部位置齐全写成 `dom_enrichment.complete=true`；保留已取得正文，诊断只进既有信封。加载后刷新页面结构化工具/源码补充，不用启动时尾片段覆盖完整 DOM。
- Claude 图片揭示按钮必须在剥离交互控件前映射为对应图片。普通 Chat 的接口 Markdown 图片继续使用既有占位路径；Cowork 的无 URL `Show Image` 必须在其消息仍挂载时有界解析一次：若动作暴露图片 URL/字节，按轻量（Light）缩略图或全量（Full）完整资源路径原位内嵌；若只暴露查看页 URL，原位保留可点击链接；两者皆无时只在 manifest 诊断中记录，不在阅读正文制造警告。Google `/s2/favicons` 等来源卡站点图标不属于正文图片，绝不能放大、内嵌或进入资源计数。单张未展开或取得失败的 Markdown 图片在接口 Markdown 表达中只能原位降级为 alt + URL；若该图片缺口使正文块按既有规则选择接口 Markdown，只有 Mermaid 源码节点数与已分类 SVG 资源键数完全相等时才允许在各源码节点原位置重建“图 / 源码”卡。已取得 SVG 图表必须保留原正文顺序并标记为内联资源，不得统一后置或按普通 SVG 猜配。
- Claude Chat 的助手标签与 payload `messages[].model` 只能来自该条消息自身的明确 API 字段，并同步保存 `model_provenance`。顶层 `conversation.model` 与页面模型选择器只表示会话当前/默认模型，可保留在 header、manifest `source` 与 payload `conversation`，但不得回填历史消息；某条消息没有可验证模型证据时必须显示通用 `Claude`。
- Parser与Reader同样遵守这一边界：当前选择值不进入历史消息Front或实际模型汇总。现行逐消息具体型号须有`model_scope=message`与`conversation_api.message...`的provenance；无证据不能因为非空`model`或标题含型号而猜测。采云身份意义的唯一主规则见[现行Front合同](docs/2026-09-08_采云V1现行工程规范-GPT-6-Astra/Core/03_Front与呈现绑定-GPT-6-Astra.md#2-名字模型与角色)。
- Claude 的 `\ce` 与 `\pu` 使用固定 Temml 0.13.3 上游官方 mhchem 扩展离线生成 MathML；原始 TeX 仍保存在 annotation 与 payload。解析器不得把成功渲染的化学 MathML 降级成字面量源码。

### 7.13 Muse（主聊与独立旁聊）

1.0.10 起，`muse-export-data.schedules[]` 用任务卡原生 `task_id` 对齐。新增可选 `run_history`：`returned` 有运行记录、`empty` 请求结果为空、`unavailable` 读取失败；旧件缺字段不作推断。`runs` 只放同任务实际返回的执行记录。缺计划或运行数据时，`definitions[]` 可补上同时核准任务、发起会话和投递会话的原生计划文件（path/source/size/archived/at/timezone）。计划、改期归档、实际触发回信和执行历史互不替代，不能从时间近似推断运行 ID。地图 `camera.pins[].native` 表示底图已画出同一地点，不应再次画点。

单一 manifest-v1，`platform=muse`，`profile=light|full`，`scope=current_thread`，`conversation_id` 为来源会话。按 `payload.element_id=muse-export-data` 定位 `osis.muse.chat-export/light-v1` 或 `osis.muse.chat-export/full-v1`。惰性 JSON 无需运行脚本。

- 1.0.7 起可选 `agent_profile: {agent_id, name, has_custom_name?}`。取自导出时的伙伴资料 `identity.name`、`identity.hasCustomName`，是显示名快照，不是历次改名记录。`false` 为明确非自定义，缺值为未知。只在嵌套 ID 非空且与本会话顶层 `agent_id` 一致时关联根助手。缺少可用名称时不写资料，缺少根证据时嵌套 ID 为 null。标题 `title`、用户、委派实例和任务标签不参与推断；同名不合并不同根。旧 HTML 仍按原字段读取。

- `messages[]` 按原生顺序保存 `event`，含时间、角色、原文、来源、卡片和选中状态等；`origin` 区分 history 与 runtime，`key` 只在本文件定位，对应正文 `id=m-<key>`。不把页面载体 ID 当原生 ID。例：由 `messages[i].key` 查 `system_events[].owner`，其 `item.message_id` 对应该消息的执行 ID，不是气泡 ID。
- 1.0.3 新增可选 `resources[].transfer_id`：同一轮中共用一次取件的引用指向该组首个资源的 `id`。不是原站文件身份、消息 ID 或独立字节指纹。轻装策略不请求的元数据项可无此字段。界面提示按取件任务计数；manifest 的 `total/embedded` 仍按入口、`unique_blobs` 仍按独立字节计数。
- `resources[].kind=mermaid` 为原站已渲染的 SVG，`owner` 定位消息，`slot=mermaid.N` 为本消息从零起的图块序号。对照代码块定义（换行转 LF、去首尾空白）的 UTF-8 SHA-256 与 `definition_sha256`；原始文本仍在消息里。图片字节走同一 blob 表，两档都不栅格化。无匹配原图时源码仍可读。
- `appearance.user/agent` 记录观测的气泡色和字色，`messages[].presentation` 是页面分组线索。相同会话中，同一内部 ID、语义字段逐项一致的展示事件重发，原记录存于首次消息的 `replays[].event`，不作为新发言。不同版本和普通消息不依此折叠。
- `activities[].details.goal_actions[]` 保留工具、子任务及报告；`linked_seq` 是有直接证据的卡片归属，否则按时间独立呈现。`schedules` 依据任务 ID 定位，运行 UTC 数字用秒；历史事件用毫秒。
- 1.0.4 不改载荷。活动内用原生 `agent_id` 关联 `subagent_started`、`tool_call` 和 `subagent_finished`；保留原顺序及每步的 `action_index`、`created_at`、`status`、`report`。结束事件不截断同 ID 后续步骤。`agent_depth` 不证明具体父子关系，阅读层编号不是原生 ID。独立的 `system_events[].item.details.tasks[]` 可仅有预览；不能用它覆盖完整报告。
- 文件卡 `cN.icon` 与 `cN.preview` 为独立图标和预览，`coverRef` 如有则指向同版预览资源 ID，不代替原件。地图资源 `camera.pins[].index` 对应地点数组下标，`native` 表示该地点已经绘入底图。
- `spaces` 按 slug 关联 owners（出现位置和预览版本），html、queries、assets、export_id 各自保留。多个构建入口共享当前版本不证明历史可回放。宿主服务不能离线运行。普通组件源码在各自 data 中，不自动执行。
- `resources` 以 owner（消息 key 或 `space:<slug>`）及 slot 归属，`id` 供作品依赖引用。由 `blob_id` 取 `blobs[blob_id]` 的 data URL，其解码字节 SHA-256 即该键。轻装原生缩略图的 source 指缩略图输入，不冒充原图。旧平台格式无变化。

1.0.6 新增可选 `projects[]`，不改变已有文件卡的资源 ID、主体载荷或附件策略。没有此字段的旧 HTML 可照旧读取。

- `root` 是作品目录，`cards[]` 是引用此工程的原始 resources ID（不是消息序号）；按各自资源的 owner、slot 归位。多次出现保留多个入口。`scope=current_workspace` 仅证明导出时目录所见，不能据此认定过去各卡同版。原卡的附件与工程文件分开。
- `files[]` 内 name 为相对路径，另存 path、size、modified、text、status；轻装列全目录并附文本，全量保存各类原件。`metadata_only` 与 `omitted` 分别是按档未取和意外未取。只认 `embedded` 且已核 size 与 sha256 的内容。
- 存储三选一：① blob_id 指向原字节池；② parts 顺序拼接 UTF-8 原文字串和 `{base64:键}` 指向的数据 URL 逗号后正文，再编码 UTF-8，不做换行或 Unicode 归一；③ member.archive 是已存主件的字节键，截取原 ZIP 从 offset 起的 length 字节，method 0 直读、8 做 raw DEFLATE，按 size 限制输出。三者都须核回原字节。参考 materialCodec 和 scripts/check-bookmarklet-receipt.mjs。仅作为数据读取，不执行源码。
- 工具报告直接关联的输出记为资源 kind=tool_file，slot=report，`actions[]` 存 activity（活动 message_id）、action（步骤 id）、index（原 action_index）。`referenced_path` 是报告引用，path 是服务端确认的目标；没有卡片不伪造消息。

## 八、统一 JSON 与 Reader 的交接原则

**2026-09-21 · 现行V1消费侧补充（不改书签HTML格式）**：Parser保留表格、列表和段落内图片的位置时，按[现行Core02](docs/2026-09-08_采云V1现行工程规范-GPT-6-Astra/Core/02_Conversation与Mark原件权威-GPT-6-Astra.md)使用本篇资源编号的HTML引用。图片字节只在Conversation资源中保存；Reader与Markdown导出负责原位解析，不把源容器拆成不完整HTML片段。此规则不要求导出器产生采云内部属性，不变更已验收书签、厂商payload或下载原件。

- ChatGPT `sources[].snippet` 是网页纯文本摘录，不是助手创作的Markdown。现行三版在搜索工具中按字段精确匹配后以 `span.source-snippet` 转义呈现，保留美元、反引号和其他原字符；工具外普通消息、未匹配的工具正文与公式保持既有渲染。原payload字段/字符/来源归属不变，不把摘录里的价格或命令行当TeX。

当前 V1 新写格式是 `cloudig/conversation/1.0.0`，机器合同在 `src/core/contracts/`，语义与任务路线从 `product/README.md` 进入。它不是旧 `ai-chat-archive/conversation/1.0.0`；不能只比较版本数字。下节旧字段与兼容表仅约束原 root Parser/Reader 库存，不授权 V1 新写旧格式，也不宣称 V1 已实现旧格式迁移。

### 8.1 旧 root 实现的交接合同（历史兼容参考）

最初的 V0.1 统一 JSON 已冻结为 [`schema/conversation-0.1.0.schema.json`](schema/conversation-0.1.0.schema.json)，格式值为 `ai-chat-archive/conversation/0.1.0`。旧 root Parser 新写 Light / Full 网页合同为 `conversation/0.1.5`，网页 AllBranches 与 Claude 官方导出恢复合同为 `conversation/0.2.5`；Reader 继续只读兼容既有 0.1.x / 0.2.x 合同，旧事实文件不原位改写。统一 JSON 始终是“人类可读、稀疏、精简的长字段 JSON”，以奥思档案公开版 Dataset 为可读性参考，不以私人中间审计 V1 为输出模板。十二份 HTML 的字段取舍见 [`docs/2026-07-20_十二份HTML统一JSON字段审计-GPT-5.6-Sol.md`](docs/2026-07-20_十二份HTML统一JSON字段审计-GPT-5.6-Sol.md)，三档现行映射见 [`product/2026-07-31_采云三档HTML与统一JSON映射合同-GPT-5.6-Sol.md`](product/2026-07-31_采云三档HTML与统一JSON映射合同-GPT-5.6-Sol.md)。

Reader JSON 至少保留以下语义层：

- `schema`：固定格式与版本；该版本是 Reader 能否理解会话结构的硬兼容边界，也已表示“当前阅读序列”，不再重复写恒定 `content_mode`。
- `parser_version`：生成该篇 canonical JSON 的总 Parser 版本；0.1.3+ / 0.2.3+ 新写事实必填。它用于逐篇重解析水位与禁止旧 Parser 覆盖新版成果，不决定 Reader 是否可读。
- `parser_adapter`：0.1.4+ / 0.2.4+ 新写事实必填的 `{ id, version }`；记录实际生成该篇 JSON 的来源适配器及其 SemVer。平台专项适配器升级只影响命中的来源，不把总 Parser 发布误当成所有平台都变化。完整发布快照只追加到 `parser/version-history.json`。
- `parsed_at`：0.1.5 / 0.2.5 新写事实必填；记录这份 canonical JSON 成功生成或重解析完成的 UTC 时间。每次成功重解析刷新，扫描、失败和中断不刷新；测试通过注入时钟保持可重复。
- `exporter_version`：书签 HTML 存在导出器版本时，按上述两种 manifest 字段原样投影；Claude 官方导出等没有采云书签导出器的来源省略。不得改写成当前安装书签版本，也不得因版本较旧就认定必须重新下载。
- `conversation_key`：当前新写合同必填的脱敏稳定 SHA-256 会话身份；不保存厂商原始私有 ID。旧 `conversation_id` 仅兼容读取，迁移时原值不变且不与新字段同时写。
- `source_file` / `source_sha256` / `source_size_bytes`：最低来源身份；basename 不得泄露本地路径，来源页 URL 与导出时间只在存在时写。
- `title` / `provider` / `platform` / `models`：会话事实元数据，具体模型必须有来源字段证据。provider 表示公司，platform 区分 ChatGLM / Z.ai 等网页产品。用户设定的 `conversation_name` 只写在 `cloudig-library.json` 覆盖层，不回写事实 JSON。
- `content_time`：第一条有效消息时间；没有时使用复制进 Inbox 前捕获的原输入创建时间。Library 同名覆盖优先，不能用导出时间、文件修改时间或 `parsed_at` 代替。
- messages：当前选中会话序列；数组顺序就是阅读顺序，不重复写无用途 sequence。
- `turn_id`：把同一 AI 回答周期的正文、思考、搜索、工具和状态归成一组；不删除、吞并或重排原始记录。
- `content`：`markdown`、`text`、`reasoning`、`reasoning_summary`、`status`、`code`、`math`、`image`、`attachment`、`search`、`citations`、`tool`、`diagram`、`html` 与 `unknown` 有序块。
- `resources`：书签已经内嵌的图片字节，以及非图片附件或未下载外部图片的 metadata-only 记录。
- `sources`：搜索与网络引用；URL 保留为惰性链接数据。
- `warnings`：只保存影响阅读或内容完整性的必要警告；没有警告时省略。

canonical JSON 不默认重复保存逐字段 locator、evidence、coverage、完整厂商 payload、空数组、null 或默认值。详细来源对齐和 coverage 仍由 Parser 测试、私有调试结果与工程报告验证；它们不膨胀 Reader 的日常输入。

每段正文只选一个可靠主表达：有精确 Markdown、TeX、代码或图示源码时保存源码；语义源码无法保真时才保存安全 HTML、MathML、SVG 或内嵌图片。不得为“保险”无条件重复同一正文的 Markdown、纯文本和 HTML。已内嵌图片必须带实际字节数与 SHA-256；本地校验器会重新解码验证。

轻量（Light）/ 全量（Full）只保存当前活动分支或当前 DOM 阅读序列，统一写扁平 messages；`conversation/0.1.x` 不建立 branch、fork、alternative 或 swipe 空字段。ChatGPT、DeepSeek、Grok、Kimi、Qwen、Z.ai、Mistral、Claude 的整树（Tree；内部 AllBranches）HTML 与 Claude 官方导出灾后恢复新写 `conversation/0.2.5`，保留脱敏父子关系和全部叶路径；既有 `0.2.0` 至 `0.2.4` 仍由受支持 Reader 只读兼容。采云只阅读与切换来源分支，不提供 branch 编辑。Codex、SillyTavern、自建 JSON、历史 MHTML/TXT 和完整附件仍留待后续真实样本与版本升级。

### 8.2 Reader 的共同原则

- 只读取统一 JSON，不直接维护 12 套厂商选择器。
- 同一平台的不同 HTML 实例可以分别覆盖普通聊天、Scheduled、Cowork、识图或其他真实功能入口；它们是并列 case，不按平台名合并。文件名及 ` (1)` / ` (2)` 后缀只作人工配对，profile 与分支能力只信 manifest、导出器版本、payload schema 和来源入口事实。
- 只按 `schema` 判定结构兼容；支持该 schema 时，不因 JSON 来自更高 Parser 而拒读。未知 schema 只隔离对应单篇并提示升级，不拖垮其他兼容会话。
- 不执行厂商 HTML 脚本，不重新访问登录接口、资源 URL 或签名地址；普通链接只有用户主动点击才打开。
- Markdown、代码高亮、清洗、LaTeX/MathML、CSS 和所需字体必须随 Reader 固定版本离线打包，不使用 CDN 或远程 import。
- 公式优先使用规范化精确 TeX；没有 TeX 时才使用已清洗 MathML。高级公式范围必须通过现行书签的完整 TeX fixtures。
- 代码、列表、表格、图示、用户换行、AI 生图、上传图片缩略图、非图片附件名称和搜索来源保持结构语义。
- warning 与正文分区，不能把工程说明插进原会话内容。
- HTML 阅读 DOM 与 inert payload 已经取得的非诊断内容必须在统一 JSON 与 Reader 中得到等价还原；同一语义的双重证据可以择优合并，不能整类静默删除。导出器 / Parser 自己的错误、恢复说明和重复诊断不进入阅读层；原站可见错误仍按来源内容处理。
- 模型名、思考状态和资源可用性按真实字段显示，不依据文件名猜测。

## 九、网页改版维护流程

完整的通用判断流程见 [`bookmarklets/ENGINEERING_GUIDE.md`](bookmarklets/ENGINEERING_GUIDE.md)。本节只保留与 Parser / Reader 合同直接相关的最短流程。

以后网页改版时，按以下顺序处理：

1. **先读状态与契约**：读 [`AGENTS.md`](AGENTS.md)、[`PROJECT_STATE.md`](PROJECT_STATE.md)、本文件，再读对应平台最新专题报告。
2. **先确认故障层**：区分浏览器初始化、Chrome/内浏览器连接、CDP 来源授权、站点登录/API、懒加载和选择器问题；权限故障不能用改书签绕过去。
3. **冻结当前产物**：在任何改动前，把现行 source/min 成对保存到 `bookmarklets/legacy/`，永不覆盖旧版。
4. **实页取证**：在用户授权且已登录的代表性会话上检查接口、DOM、数据属性、虚拟列表、思考展开、首尾消息、图片资源和视觉宽度。
5. **先修取得，再修呈现**：消息缺失、顺序、资源、公开思考和原始 Markdown优先；CSS 不能掩盖数据缺失。
6. **保持 schema 兼容**：若 manifest、payload 脚本 ID、捕获范围、消息身份、字段语义或资源策略改变，必须更新本文件并考虑升级 payload schema。只改视觉 CSS 不应伪造 schema 变化。
7. **机械构建**：只改维护源码，用构建脚本生成严格单行 `.min.js`，不得手工压缩。
8. **全站回归**：平台专项合同通过后仍要跑全部 12 站合同，确认冻结平台没有被共享运行时或构建器改变。
9. **真实输出验收**：自动合同不等于用户验收。必须检查实际下载 HTML 的首尾消息、复杂格式、公开思考、图片、来源和资源计数。
10. **更新现行入口**：更新 `PROJECT_STATE.md`、本契约中受影响的事实、必要的新日期报告与文件操作记录；旧日期报告不回写。

任何“修一个坑出另一个新坑”的高风险改动，都应把旧缺陷的正向合同和新缺陷的反向合同同时加入回归，而不是只检查新选择器是否命中。

## 十、回归检查清单

### 导出器

- [ ] 下载文件名与会话标题正确，豆包补后缀规则未误触。
- [ ] 当前分支/当前 DOM 序列范围与 manifest 一致。
- [ ] 用户、助手、公开思考、工具、引用、附件和图片计数合理。
- [ ] 首条与末条消息身份正确；虚拟列表平台不能只看总数。
- [ ] 用户段落、复杂列表、代码、引用真实段落间距、表格左/中/右对齐、Markdown 图片原位置、公式和图示未回归。
- [ ] 可见公开思考已取得；折叠/展开状态恢复。
- [ ] 轻量（Light）图片真正内嵌为 WebP，全量（Full）图片保留成功取得的原始字节与 MIME，计数与资源状态一致；不会因整份导出累计达到旧版 8 MiB 阈值而省略后续图片；一般非图片附件只有元数据，ChatGPT 全量（Full）/ 整树（Tree）可取得的消息级 `sandbox:` 文件则保存原始字节、真实 MIME、文件名及消息/分支归属。
- [ ] 正文没有打印、页脚、存档说明、失败资源解释或原站交互控件。
- [ ] 模型名有 API/消息 provenance，不来自标题。

### HTML 解析器

- [ ] 可容忍 UTF-8 BOM。
- [ ] 只接受明确的 `ai-chat-archive/manifest-v1` 或明确 legacy 适配器。
- [ ] 兼容 `format/schema` 与 `element_id/script_id`。
- [ ] 按 payload schema 分派，缺少 manifest payload 描述时使用固定表兜底。
- [ ] 同键多片段不覆盖；Mistral 版本键不丢失。
- [ ] machine order、DOM order、计数和首尾身份交叉验证。
- [ ] 消息级来源和资源归属不被提升到全局页面尾部。
- [ ] 优先保存原始 TeX/Markdown/代码；仅在语义源码不能保真时保存安全 MathML/HTML/SVG，不无条件重复正文。
- [ ] 不执行脚本，不主动访问远程/签名资源，不泄漏私有 URL 和 ID。

### Reader

- [ ] 只消费统一 JSON。
- [ ] 正文与 diagnostics 分离。
- [ ] 复杂列表、代码、公式、图示、公开思考和用户换行均可复现。
- [ ] metadata-only 资源不会显示成“可下载完整文件”。
- [ ] 外链、富 HTML 与 SVG 使用安全渲染策略。
- [ ] Markdown、代码高亮、清洗、公式运行时、CSS 与字体均为本地固定版本；断网时不缺功能。

## 十一、工程入口

### Claude 接口平台提示（2026-10-19，1.1.73候选）

`messages[].blocks`中已有`{type: "flag", raw: 原始block}`保持不变；阅读层以原block次序输出`details.platform-notice[data-platform-notice="flag"]`，说明接口来源，不能作为助手正文、工具或导出器诊断。没有新payload schema，没有丢弃raw。只有已证实完整的静态flag免除DOM查找，未知形态保持原补取规则；同消息其他富内容不受豁免。

### Claude Chat 压缩状态（2026-10-16，1.1.70起；1.1.72已验收）

三轨可选的 `messages[].page_status` 只补充原站明确公开的状态证据：`type: "compaction"`、`state: "done"`、`subject: "conversation"`、`label`、`message_id`、`after_message_id` 与 `provenance: "page-state.compactionHorizonUuid"`。消息原ID、父链和空content/blocks保留；不是新增助手正文、伪造工具调用或暴露内部压缩摘要。旧形态紧随API父回复；1.1.80起，若原站明确给出不同的同支展示边界，可另有 `before_message_id`、`api_parent_message_id` 及 `placement_provenance: "page-state.compactionDividerBefore"`：前两展示锚点只决定阅读位置，不重写原始父边、消息数组或Tree可见路径。冷页独立状态行与加载后合并行使用同一证据。仅此已证实状态豁免缺正文的DOM扫描；未知空节点及真实富内容仍按原逻辑补取。Cowork既有状态与文件/工具顺序不变；旧HTML无需迁移。

1.1.71补充：压缩节点进入历史分页时，按当前分支身份加载必要的原生历史段并重读状态，不依赖此前滚动/导出形成的暖缓存；取得证据后停止，不能以无证据的空节点猜状态。既有`capture.dom_enrichment`增加`compaction_history_loads`和`compaction_states`，分别表示本次主动加载历史段次数与确认状态数；不是滚动次数或新错误框架。

1.1.99：新版 Chat 直接提供同会话消息投影或已完成的原生分隔条时，`provenance` 也可为 `page-state.compactionDividerBefore` 或 `page-state.turn.items.divider`；后者的原位归属可标 `placement_provenance: "page-state.turn.sourceIds"`。原始计数仍含机器节点；HTML 阅读页的消息/回答数不含已证实的独立压缩状态。未知空节点不因此消失。

### ChatGPT 子代理及资料库文件（2026-11-20候选）

同一厂商 payload 可另含 `subagent_cards`（Chat 或 Work，候选 3.7.89-light / 1.0.86-full / 1.0.86-all-branches）。每条以 `thread_id` 标识子线程，`displayName/status/icon_data` 属于原站目录；`turns[].id/status/items` 属于该子线程接口。完成事件的 `events[].raw.id` 与子轮 ID 对应，`node_id/parent` 分别标识父会话节点与消息，`turn` 是父轮标识。一个子线程可以多次回复；目录状态不等于其中每个子轮的状态。阅读层按 `items[].kind="subagent_activity"`（Tree 为 `items_by_node`）原位打开离线详情；保留无接收者的父轮等待，不冒认子代理正文。没有这组字段的旧 HTML 照常读取。此字段独立于下述 Intelligent UI 扩展。

Work 文件的 `library_file_id` 是资料库文件身份，与消息 ID、执行器路径分别保存；`retrieval_route: "library-file-content"` 只表示确实从资料库取得原件，不表示在线链接已等同离线原件。Full/Tree 的 `embedded_size` 为实际字节；Tree 用 `resource_id` 关联内嵌数据。Light 的非图文件沿用元数据策略。消息中引用旧文件并不等于再次发送附件。没有这些可选字段的旧 HTML 不需要迁移。

### ChatGPT Intelligent UI 扩展（2026-10-15候选）

GPT 轻装 3.7.104／全量和整树 1.0.103 起，已有 `basic_interaction` 计划可选含 `definition_roots: number[]`：其中每个索引指向本消息 `roots` 内按接口定义恢复的基础交互区。它不是原页当时已挂载的证明；同一计划已有的观测状态优先，未观测状态取可解释的定义初值。阅读面对应 `data-osis-bui-origin="definition"`。不得据此把整条消息升级为 `api_and_dom`、推断用户的操作，或执行原始作品代码。无此字段的旧档案保持原语义。

函数图的原生呈现是同消息的离线图像资源；`placements[].method=native_function_graph` 与 `resource_id` 关联其图层快照。只有能唯一匹配原始引用时才写 `reference_index`。原始组件数据中的公式／定义域仍保留；不要把静态快照当作可编辑绘图器。

该 placement 可选的 `rows` 是**这张图**的只读公式行，顺序与组件一致。`id` 是卡内行 ID，同消息不同图可以重复；`tex` 保留取得的表达式，`literal:true` 表示普通输入框或原始绘图语法而非已排版编辑器的 LaTeX。只有能实证的行色点和隐藏状态才分别写入 `color`、`hidden:true`。这些字段均可缺省；不要从第几条、颜色或行 ID 推断跨图归属。

本节定义Intelligent UI三轨扩展；首次候选为3.7.59-light / 1.0.56-full / 1.0.56-all-branches，现行版本/验收状态以书签README及机器注册表为准。普通消息及现有厂商payload格式不改。

- 存在DIL消息，或3.7.70/1.0.67起存在原生搜索图片/新闻卡引用时，manifest的`extensions.chatgpt_intelligent_ui`指向唯一 inert JSON：`#chatgpt-intelligent-ui-data`，`format: "chatgpt-intelligent-ui/1.0"`。没有这些内容的会话不增加该块。
- `records`按原生message ID索引；`raw.content`、`raw.metadata.model_dil_v2/content_references/view_state`保留API原值。源码、编译定义、常量、fallback、resolved组件数据与父子绑定是同一消息的多种材料，不应重复生成回答。
- `capture`只记录保存时事实：API-only或API+DOM模式、控件值、编辑器当前文本、已原位嵌入文件ID等；默认源码状态与保存时状态不得混为一谈。`placements`记录有证据的引用寻址，不能把稀疏`start_idx=0`强放消息开头或末尾。
- 2026-10-18可选派生事实：`capture.mode: "api_static_layout"`表示从受支持的静态定义得到阅读投影，不代表执行了来源程序或取得DOM；`capture.palette`保存实际观察到的语义颜色。新Cite从同消息`componentResults`解析真实来源，DOM绑定需完整顺序与标签共同吻合；代码中的原标记和`raw`不改。协议仍为1.0，旧档案无需迁移。
- 2026-10-21基础排版：经过组件/属性完整资格检查的文字、强调、标题、分隔线、普通列表与行内代码，可使用`api_static_layout`及可选`capture.renderer: "dil-typography/1"`，按已实测通用规则生成投影；未知组件、属性或状态仍走原页路径，`raw`不变。仅当同消息记忆来源已成功保存且原MemoryCite没有额外状态/子内容时，可标`capture.memory_sources_delegated: true`，复用消息下方既有完整来源清单，不重复制造空入口。
- 冷页覆盖：可选`capture.native_expected`表示该记录属于当前分支、不是公开思考前置文本，且尚需原页呈现；已通过上述规则生成的静态投影不要求再取DOM。未完成挂载不能冒充`api_and_dom`；有界补载后仍缺失只在既有诊断内记`stage: native-coverage`，原始定义和可用回退继续保留。非当前Tree分支不因没有DOM报此缺口，也不自动切换原页分支。
- 对应`items[].parts[]`使用既有`type: "html"`，新增`intelligent_ui: {format, record_id}`。`html`是阅读投影，受支持的基础控件由随档本地运行时激活；`markdown`保留fallback，两个字段不是两条内容。Tree的非当前分支没有DOM时仍保留完整定义/引用/可取得资源，不伪造页面快照。
- 扩展的`resources`为字节池，`record.resource_ids`及`resolved_images/attachments/media`保留关系。`src`为实际data URI，`alias_of`只引用本池；`availability`区分原文件、像素快照或仅元数据。不能用“有URL”判成下载成功。
- 2026-10-23搜索引用候选：`capture.mode: "api_content_references"`表示普通文本消息中的`image_v2`/`nav_list`，不是DIL程序；此时`model_dil_v2`可以缺省。完整`raw.content/content_references`保留原文、图片尺寸/多级地址、署名、新闻标题/发布时间/来源和未知字段。`reference_assets[引用数组下标][条目下标]`关联同一字节池，`parts[].intelligent_ui.projection: "search_references"`及原`markdown`关联原位HTML投影；不能把投影和原文重复渲染。单图/多图和新闻卡以原marker原位显示，不把普通行内来源变成新闻卡；无图片字节时保留标题与链接、静默诊断。Light压缩图片、Full/Tree优先原始地址及可得回退，公开搜索图沿用现有代理策略；未改变普通上传附件策略。
- 普通卡片/表格/公式/原站SVG与图表直接阅读；复杂AppBlock、HTML程序在原位提供实际源码下载。每个消息的完整界面数据包带父作用域定义和所用资源，供采云继续解析；书签不执行来源程序。复制字面文本、链接、折叠、横向轮播不依赖来源业务服务。
- 2026-10-16基础交互补充：可识别、无复杂组件的本地滑块/复选清单/表单/分段面板/条件反馈子树，可附`record.basic_interaction`，`format: "osis-basic-dil/1"`；`roots/declarations/states`是解析得到的受支持表达式计划，`state`是保存时已核对的控件值，`styles/icons/colors`为原页呈现材料。它是可选阅读派生层，不代替`raw`，也不要求Parser执行。复杂表达式或不明确的归属保持既有静态投影与完整原件，不把整个DIL或AppBlock脚本eval执行。原生按钮按共同布局和实际容器/伪元素样式映射；无新增业务请求或整页遍历。
- Intelligent UI自身的ZIP/JSON等文件三轨均保存原字节；Light只沿用图片压缩策略，不能将组件本体变成纯链接。普通非DIL消息的既有档位含义不变。
- 所有新增采集失败只写manifest的统一`capture_diagnostics`，`user_visible:false`；扩展不另建错误信封，阅读层不插入错误提示。原站给出的错误文本仍为来源内容。
- 原始JSON插入HTML使用替换函数而非replacement字符串，逐字保留`$$`、`$&`等；脚本结束符转义，不将原始程序作为可执行script注入。

细节及实测证据见[GPT Intelligent UI专项](docs/2026-10-15_GPT-Intelligent-UI专项研究与支持方案-承光织云.md)。产品后续Box/Window接入仍由总工程独立实施，本轮不改变Conversation Schema。

2026-09-15兼容补充：Claude的结构化记忆工具仍使用原有`blocks[].type/name/input/content`字段，阅读投影归入activity/工具折叠，不新增Schema或删减原文；ChatGLM助手显示名优先本条已有`model`，缺失才用平台名。Mistral的同消息多Thought必须按所属段保存，不得以同消息首个正文填补后续空段。Z.ai的显式双美元表达式在列表行内位置仍保持display语义。

- [`README.md`](README.md)：项目总入口。
- [`PROJECT_STATE.md`](PROJECT_STATE.md)：唯一现行状态检查点。
- [`bookmarklets/README.md`](bookmarklets/README.md)：12 站现行模式、版本、文件名与构建基线。
- [`scripts/bookmarklet-targets.mjs`](scripts/bookmarklet-targets.mjs)：平台、版本、源码和单行成品的机器清单。
- [`docs/README.md`](docs/README.md)：逐站报告、专题复修与历史证据路由。
- [`docs/2026-07-19_工程记录模板-GPT-5.6-Sol.md`](docs/2026-07-19_工程记录模板-GPT-5.6-Sol.md)：新增工程记录模板。
- `tests/private/`：被 Git 忽略的真实登录页与私有证据。

维护本文件时只写稳定协议、兼容规则和可复用陷阱；瞬时消息数、私有会话 URL、会话 ID、整段控制台日志和一次性选择器证据应留在私有夹具或日期报告中。

维护：GPT-5.6-Sol·奥思·星澜知衡 Osis.StarTideSage
