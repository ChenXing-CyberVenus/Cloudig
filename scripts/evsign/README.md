# 采云发布机 · EvSign

[本机设置](../../配置采云签名.cmd)由当前 Windows 用户双击打开。填入 EvSign 账户密钥，若服务端另设签名密码再填第二栏。只需配置一次。已配置时两个输入框仍为空。修改时要重新输入完整值；输入新密钥且密码留空会清除旧密码。移除本机凭据不会注销云端密钥。

## 存放与限制

- Windows 凭据管理器的普通凭据 `Cloudig.Release/EvSign/v1`，限定本机当前用户。其他以此用户身份运行的进程也可能读取。设置窗口不联网，不查询额度，不验账户，不触发签署。不要在聊天里发送凭据。
- [EvSign CLI 文档](https://wiki.evsign.cn/cli)和 3.0.2 实际帮助都要求签名时以参数传入密钥。仅在开发机本地子进程中组装参数，不交给命令解释器，不记录客户端原始输出。使用者仍须知晓[本机进程命令行可能被审计](https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/manage/component-updates/command-line-process-auditing)。不要在公开 CI、参数可见的共享机上运行。工具不更改审计策略，不自动改走全量上传 API。
- 当前发布机已备好独立 Windows CLI。换机请从官方取得对应版本，核对数字签名、时间戳与 SHA-256，放到工程 `manager/.cache/evsign/3.0.2/evsign_cli_v3.0.2.exe`。摘要 `0A004A07DBD3FA6233B3F2CC5B7E4557BBAD02352AB060F7223540CC13434C11`。只固定这份开发工具的字节。变更客户端需重新检查参数、发行签名和摘要。采云各个产物的正式签名仍允许证书轮换。
- 此工具不随采云程序交付。配置脚本可用 Windows PowerShell 5.1，发布端需 PowerShell 7.4 及以上、Node、既有 .NET SDK 与 Inno Setup 工具链。

## 执行

先按正式流程完成实测、冻结与未签名备份。每个候选用独立目录。确认产品版本、前一版已发布的精确目录与安装测试输入。以下从 AIChatArchive 根目录执行。

只读复查已签 V1.0.14，既不取凭据也不调 CLI。

```powershell
pwsh -NoProfile -File scripts/sign-windows-release.ps1 -Version 1.0.14 -CandidateName rc2
```

下一版示例。仅当老婆授权签署且已冻结同一候选时，才执行第二条。若候选没有子目录就省略对应参数。前一版指定 rc2，因为 1.0.14 上级目录中的旧包已停发。

```powershell
pwsh -NoProfile -File scripts/sign-windows-release.ps1 -Version 1.0.15 -CandidateName rc1
pwsh -NoProfile -File scripts/sign-windows-release.ps1 -Version 1.0.15 -CandidateName rc1 -FromVersion 1.0.14 -FromCandidate rc2 -Execute
```

1. 验证发行预检、白名单、构建证据、冻结文件及备份。检查 CLI 和本机凭据。仅接受四份固定内部文件。每轮对临时副本调用一次 CLI，默认 SHA-256 与自动时间戳。
2. 回读每份文件，验证签名、时间戳和签名以外的全部原字节。原件未变化才将合格副本交回。复用现有 Inno 脚本打包。
3. 在本次创建的隔离目录实测安装、占用、修复、搬迁及从前一已发布版本升级。核实旧资料、标记、截图记录与临时安装清理，V1.0.15 只签一份外层安装器。V1.0.16 起第二轮同时核对并签署完整包和升级包。
4. 复用现有终验，检查签后安装、更新器验签、载荷清单与校验文件。最后人工复核验收画面和发布范围。签名命令不上传 GitHub，不发布。

## 出错时

先用同一命令去掉 `-Execute` 和 `-RetryPending` 查看状态。已签且核验通过的文件不会重签。已签好、还未交回的副本可恢复。EvSign 返回非零、未写出签名、断网或中断时，核实服务端记录后再考虑是否加 `-RetryPending`。此开关允许重试仍与冻结输入相同的未签副本，不覆盖不同内容。禁止把真实账户用于测试样本。回执不完整、字节异常或隔离安装目录已存在时保留现场，先审查再继续，不能靠重签绕过。

## 离线回归

已发布的历史安装器若只留差量，回放要求本机有 `zstd.exe` 及同版签名安装器。回放先核对发布回执和安装器摘要，再按原签前回执核对全部输出，直接写入测试夹具。正常签名仍使用未压缩备份。见[历史回放与取回](../../releases/README.md#签名前安装器的历史回放)。

```powershell
powershell.exe -NoProfile -STA -ExecutionPolicy RemoteSigned -File tests/v1/release/evsign-vault.ps1 -WithForm
pwsh -NoProfile -File tests/v1/release/evsign-vault.ps1 -WithCli
pwsh -NoProfile -File tests/v1/release/evsign-replay.ps1
node --test tests/v1/release/windows-signing-paths.test.mjs tests/v1/release/certificate-rotation.test.mjs tests/v1/release/preflight.test.mjs tests/v1/ui/update-check.test.mjs
```

前两条在单独进程用一次性测试目标，不读取正式凭据。第三条用本地已签历史件模拟服务返回，无需真实账户。测试不证明云端接受新程序或账号可用。

## 双包发布

从 V1.0.16 起，完整离线包和差量更新包共用一份签后的程序文件清单。使用 Windows PowerShell 7.4 及以上和工程配套 Node。生产入口仍为 `scripts/sign-windows-release.ps1`，保留签前验收和冻结要求。不要把测试版、演练或运行中资料库作为发布输入。

| 读者 | 构建目录内的角色 | GitHub Release 附件名 |
| --- | --- | --- |
| 新用户、离线安装、修复、较早旧版 | Cloudig-X-Setup.exe | Cloudig-X-Full.exe |
| 软件内更新、已有兼容版本 | Cloudig-X-Update.exe | Cloudig-X-Setup.exe |

命名差异只在上传时映射。不要手工按本地文件名上传。先上线并核实支持两个附件的官网脚本，官网直下 Full，老版程序请求 Setup。README 的新装链接和正式发布说明同样使用 Full。版本、公开源地址、作者定稿、日期和下载链接要按实际版本核准。

### 本地联调

在完整桌面构建之后，可以运行以下命令。最后一项为此前不存在的隔离目录。演练不访问签名账户，产生的试验回执不能供正式流程使用。大型试验包使用后按工程规范退役。

```powershell
node scripts/windows-delta.mjs --trial tests/private/windows-trial/run1
node --test tests/v1/release/windows-delta.test.mjs tests/v1/release/paired-release.test.mjs
```

### 正式流程

1. 固定版本、验收和签前备份沿用现行规范。封版后由已获授权的发布人员调用下列签名入口。未获签名授权时不使用 Execute。只签四个内部文件和两个外层安装器。安装器由已核准的 Inno 模板编译，升级包取各已发布起点与目标的文件差异并集。首次支持 V1.0.14、V1.0.15。版本跳跃无须逐个下载中间包。发现旧程序路径退役时，先核实迁移，禁止按目录清空。
2. 脚本验证旧版升级、新装、两轮签名、签前原字节和最终安装清单。收到正式候选、公开源码和发布说明后，按已有发布流程核准隔离源码、源码 ZIP、对应版本分支与轻量标签。源码回执沿用 `artifacts/release-publication-X/with-signing` 下的 source-verified.json、source-zip-verified.json 和 verified.json，放入对应的已核准源码 ZIP。发布说明为 `release/public/vX.md`，摘要与候选记录一致。
3. 运行 plan 在候选的 distribution 目录产生公开清单和校验文件，二进制沿用原路径。只读核实每项哈希和发布预检。用输出的 review 摘要绑定发布稿与附件。实际发布前同步 CITATION 的发布日和公开入口链接。审批范围以本次实际授权为准。
4. upload 向本仓草稿传两份程序、一个源码 ZIP、公开清单和校验文件。中断后重跑会跳过完全一致的已上传附件。遇到残缺、重复、异名或其他人改过的项停下检查，不覆盖旧件。publish 复核公开源码分支、标签、网站脚本、发布稿与全部附件后才公开。verify 用匿名接口核对最新正式版。完成后用已发布客户端和官网分别实点验证。仅需复核时不重发。

```powershell
pwsh -NoProfile -File scripts/sign-windows-release.ps1 -Version 1.0.16 -CandidateName rc1 -FromVersion 1.0.15 -FromCandidate rc1 -Execute
node scripts/publish-windows-release.mjs plan 1.0.16 rc1
# 以下示例要求当次明确的发布授权。$review 取 plan 输出。
node scripts/publish-windows-release.mjs upload 1.0.16 rc1 $review
node scripts/publish-windows-release.mjs publish 1.0.16 rc1 $review
node scripts/publish-windows-release.mjs verify 1.0.16 rc1 $review
```

后续版本相应替换版本号和候选目录。保留公开清单、发布回执与原始签名程序的恢复证据。独立组件历史目录不纳入整包，也不在升级时删除。新宿主按自己的版本和原始文件摘要选择组件。
