# Windows 候选包取证与安装复验

**结论**　[送验版本 2883c6f5](https://github.com/laubeing-droid/juscite/commit/2883c6f51dc5b7c68e50c8e25c284735796f55cf) 已在独立 Windows 账户完成新装、办案、重开恢复、同版覆盖和卸载。两台构建机、ZIP、新装及覆盖目录的 73,440 个产品文件逐件相符。安装后 94 项业务检查通过。最终打包作业仍为失败，唯一失败来自原冻结基线，另有真实上一版升级未测。功能作业 64 项通过、2 项环境受限。尚无发布裁决。

[分项回执与全量表](https://github.com/laubeing-droid/juscite/tree/8dbee73c2f99e921f83ee0e9a008d319cb716367/windows-reference/52612841899)保存在独立证据分支。下文按故障和修复过程记录，早期失败均保留。查当前结果可直接看文末「最终送验版本」和「安装文件逐件追溯」。工作流中的用户数据、合同、邮件及模型应答均为隔离合成数据。

接手点为 `origin/main` 的 `e02b5808`。它只在 `7fde0b33` 之上增加了[交接单](HANDOVER-ANTIGRAVITY-TO-CODEX-20261229.md)。修复分支为 `fix/windows-payload`。本记录不授权发版，不替换冻结哈希和分发物锚点。

## 能直接归因于 14 合 9 的升级故障

旧的桌面端首次启动会把 14 个默认插件的绝对路径写入用户目录中的 `runtime/dsh-plugins/plugins.json`，并记录 `bundledSource` 和 `installedSource`。升级时 `PluginManifestOwner.ensure()` 只补入新插件、更新仍在使用的路径，遇到已退役的名字直接跳过。宿主遍历用户清单时还会尝试加载这五个旧位置。

在隔离的临时用户目录中读取 `6f7aed19` 的真实插件顺序，按原桌面逻辑写入绝对路径和来源，再运行当前桌面清单代码和真实服务。修前仍有 14 行，data-provider、calc、viz、patent、memory 的 package.json 均报 ENOENT，实测 9 启动、5 失败。修复 `1cefcb98` 后剩 9 行，9 启动、0 失败、0 跳过。测试只使用旧注册信息和合成配置。

- 只迁移确认由程序安装、来源没有手工改动、当前包内已有接手方的五类旧条目。原始私有配置在同目录保存一份 `plugins.json.before-domain-merge-<时间>`。迁移前备份失败则保留原件。重复启动不会反复备份。
- 把原有设置交给 workspace.dataProvider、legal.calc、legal.patent、cases.viz 和 knowledge.memory。新配置中同名项优先。插件停用时只关闭相应模块。手工改过的来源、显式指定的清单和第三方插件不做这类自动合并，不向替换后的第三方转送私有设置。
- 实测旧计算器配置指定的位置生成了 SQLite 数据库。再用一份将五个旧域全部禁用的清单启动，九个接手域均启动成功，停用的计算器未打开数据库。默认启用时重新执行计算、可视化、数据和专利探针，分别为 29、47、26、54 项通过。新增三项迁移测试后两个类型工程与 155 个文件中的 1,001 项 Vitest 通过。

[补件前的 Windows 安装包](https://github.com/laubeing-droid/juscite/actions/runs/52553431902)即使从空用户目录开始，也出现另一个问题。三次冷启动和安装、覆盖、卸载都通过，业务 UI 和重启测试却都只启动了 6/10。原生运行时除 9 个内置域外还由 AnonymizerConfigurationOwner 添加公开脱敏组件，所以这项检查有 10 个入口。[失败原文摘要](https://github.com/laubeing-droid/juscite/actions/runs/52565063758)与下述四个漏包对应。

## 为什么源码能用，打包后有四个入口导入失败

原来的 `stage-plugins.mjs` 对每个包执行文件白名单筛选、离线 npm pack 和逐字节检查。未列入清单的间接导入不会出现在任何一次比对中。运行时在开发树里可见这些文件，发到安装包里的入口无法解析它们。单看进程存活、owner.json 出现和源码池全部启动都发现不了这个问题。

用 `7fde0b33` 干净检出实际装配，按产品目录放置同版本依赖和 dsh-shims，再依次 import 九个包的根导出。首次得到四个 ERR_MODULE_NOT_FOUND。补齐首层以后继续检查了它们的子依赖和按路径启动的 Python。下列脚本在 `6f7aed19` 的白名单和冻结清单中已经缺失。不能据此把这些遗漏全部归因于后来的域合并。

| 业务 | 补入包的源码 | 引入源文件的提交 |
| --- | --- | --- |
| 案件关系、快递轨迹 | `cases/relations.js`、`cases/courier-provider.js` | `1151c5b9`、`eac93b3b` |
| 文书字段抽取和人工复核 | `docs/extracts.js`、`docs/extracts-manual.mjs` | `e166abb4` |
| 知识库图标 | `knowledge/branding.mjs`、`knowledge/branding.py` | `1151c5b9` |
| 引证复核及办案技能 | `skills/casework-citation.mjs` 和 `casework-assets` 中的 374 份交付资源 | `5357f2d4` 等 |

`01cb9c99` 修正了四份 package.json。两条重打路径均在镜像完成后用新的 Node 进程从最终解包目录导入所有入口。办案技能保留默认关闭，只放行技能正文直接引用的八份示例 Markdown，其余示例及私件防线仍生效。移除运行时不需要、引用源码仓构建工具的 `cases/viz/build-client.mjs`，源码构建入口仍存在。

[两次 Windows 参考构建交叉核对](https://github.com/laubeing-droid/juscite/actions/runs/52557887723)显示，从 `0dc7503b` 的 73,059 个文件到 `01cb9c99` 的 73,439 个文件，正好新增上列 381 个文件，去掉 1 个构建脚本，改动 4 份 package.json 和 app.asar。两个版本各有 684 件编辑器资源。这个比较用于核对补丁范围。

## 旧基线的来源和实测

- 原始失败来自 [52535576924](https://github.com/laubeing-droid/juscite/actions/runs/52535576924) 的 [162539879501](https://github.com/laubeing-droid/juscite/actions/runs/52535576924/job/162539879501)。功能回执见 [162539880002](https://github.com/laubeing-droid/juscite/actions/runs/52535576924/job/162539880002)。打包原记录为 14 PASS、1 FAIL、1 NOT_RUN。功能原记录为 64 PASS、2 ENV_LIMIT。
- `laubeing-droid` 于 2026-12-26 04:55:39 +0800 在 `6f7aed19` 提交 10,626 行清单。前序 `70e731c0` 重锚了 NSIS 和 ZIP。两个时代的 stack-lock 均指向 0.9.0，版本号不足以选择文件清单。原作者机器的具体 Windows 版本、生成命令全参、工作树是否干净没有可核实的原始记录。
- 仓内生成入口是 `tools/verify.ps1 -RegenerateHashes`，读取 `packaging/out/app-dir` 下六个固定文件及 `resources/app.asar.unpacked/juscite` 下 dist、plugins/dsh-engine、dsh-shims 三棵树。清单原件 SHA-256 为 `16de1967a78fac3290bf14b01369264ae5caa0c57f95ac11f513f33dac3c649f`。旧清单里有在 `de97f38e` 已退出跟踪的模型，哈希与该提交前的文件一致。旧清单不等于该提交的纯净检出。
- 原 CI 从 Windows x64 干净检出和 LFS 开始，使用 `.github/actions/win-setup`、Node 26.13.1、Electron 45.5.0、runtime 与 shell-source 的 npm ci、MemOS 和时间模块的独立锁、KS vendor 清单、@electron/asar 4.3.2 和 electron-builder 25.1.8。Windows PowerShell 执行 `tools/gate.ps1 -Steps all -AssetsMode repair`，将 app-dir 输入 NSIS 与 7-Zip。老链的 reanchor 会改本轮工作树中的分发哈希，CI 用后还原。此步骤不证明签发来源。
- [原始差异](https://github.com/laubeing-droid/juscite/blob/d8b6ddd80ad052c5eb5dd9c2b40e0ccf49cac1e1/windows-52535576924.tsv)取自原运行产物 18155960186 的观测清单，经 [52551993083](https://github.com/laubeing-droid/juscite/actions/runs/52551993083) 对冻结清单重算差集。[逐件证据](https://github.com/laubeing-droid/juscite/blob/b9baef3e894654455c9de5cdb6a7deb6a59cbae1/proof-52535576924.tsv)补充源码、生成物和继承位置，优先看这份修正了部分迁移位置的表。空白不代表已匹配。只有哈希相同才能认定字节相同，同哈希多路径也可能是重复内容。

### 逐件核对结果

两侧分别有 10,626 和 10,562 个路径，交集 6,921，其中哈希相同 4,335。下列三类合计 9,932 条差异事件，迁移通常会同时产生一条旧路径缺失和一条新路径新增。

| 旧域缺失 | 继承人及边界 | 提交 | Linux 实测 |
| --- | --- | --- | --- |
| memory 2,895 | knowledge/memory 与 knowledge/upstream/MemOS，保留案件隔离、版本冲突和隐私 | `a1de14a5` | P15 三组通过 |
| viz 76 | cases/viz，保留导出 | `f5b5bd8b` | probe-115 共 47 项 |
| calc 29 | legal/calc 和 legal/client/calc | `e4edd7a5` | probe-113 共 29 项 |
| patent 11 | legal/patent 和 legal/client/patent-page.js | `2627661c` | probe-131 共 54 项 |
| data-provider 7 | workspace/data-provider，保留原 API | `7e96817f` | probe-122 共 26 项 |

注册表在 `39631ebf` 从 14 减至 12，在 `e2f46a14` 从 12 减至 9。上表共 3,018 条。旧域 `package.json` 和补丁定义由目标域接管。七份独立说明文档随旧包退役。旧 `memory/notes.js` 在入口只构造局部对象，没有对外调用。MemOS 有 44 个编译输出在移动后改变。两目录 Git 源树完全相同，用旧提交的 CRLF 输入可复现旧哈希，当前锁定源码构建能复现新哈希。

另有 680 条缺失对应 `06031882` 后的编辑器归属变化。OnlyOffice、Docxodus 与 office-pdf 从 docs/client/vendor 转至 `resources/app.asar.unpacked/out/renderer/dsh/docs`。570 件与现源码原字节相同，110 件转换成 CRLF 后吻合。原校验不枚举 renderer。两条重打路径现在都从源头避免重复打包这三组，先核对 renderer 源副本，再核对实际解包后的文件集合和字节。renderer 总计还包括另外四件。Linux 同输入实测旧、新单次装配 81.7 秒和 50.9 秒，输出逐文件相同。补齐运行文件后的另一次装配为 65.9 秒。没有把这组计时换算成 Windows 安装耗时。

剩余七条中，文书报表路由转至 `docs/core/routes-reports-exports.js`，两个浏览器工具和审批策略合入 `workspace/browser.js`，标题锚点转入 `attachments/document-map.js`。技能构建脚本和无引用的旧脱敏词表已退役。最后一项为不应随包分发的音色模型，模型卡的许可标记为 Unknown。安装包排除缓存和未完成下载。用户可在其有权使用的本地环境配置 Piper 和匹配的模型，工具支持 `node tools/fetch-voice-model.mjs --data-dir "<运行时数据目录>"`。运行时校验大小、SHA-256 和配套配置。无模型或损坏时实测返回 503。

- 2,586 条同路径内容差异中，2,082 条可由现源码做 CRLF 字节转换精确复现。另 4 条旧哈希精确匹配 npm 分发包 `@js-sdsl/ordered-map@4.4.2` 和 `protobufjs@7.6.6` 内的混合换行文件。其余 448 条脚本和资源的新哈希逐件匹配当前源文件，446 条也匹配历史源码或其 CRLF 版本。另有 50 个运行时编译或复制件、1 个 esbuild 启动文件和 1 个 ASAR。两版运行时使用各自源码、TypeScript 5.9.3 和对应的换行输入复验，启动文件用各自版本的 bundle-runtime-cli 构建。旧 ASAR、旧 `legal/reference-materials.js`、旧 `workspace/video/main/services/vision/frameScenePrompt.shared.js` 的确切旧字节来源未能独立复原。
- 3,641 条新增中，2,872 条来自迁移后的 MemOS 编译物和依赖，710 条匹配仓内源码，59 条匹配本次运行时构建。材料库 43 条、研究 26 条、视频 6 条均在 710 条内，源码和实际 staging 双重匹配。材料入口引用 materials-lib，研究入口引用 research 各执行阶段，视频入口引用 video 取证与处理模块。10 个 Windows 平台专属依赖无法在 Linux 安装树中逐字节复验，原 Windows 运行已能与旧路径一一比对。

## Windows 实物复验

[在 main 再建](https://github.com/laubeing-droid/juscite/actions/runs/52551326023)未改产品。按[跨运行对账](https://github.com/laubeing-droid/juscite/actions/runs/52562031556)从 52535576924 和 52551326023 分别取出运行时保留的观测记录，10,562 个路径与内容摘要逐一相同。原三类差异由此精确复现。

第一轮参考机与完整打包机有一项意外差异。73,059 个共同文件全部相同，NSIS 阶段额外写入 `resources/elevate.exe`，SHA-256 为 `9b1fbf0c11c520ae714af8aa9af12cfd48503eedecd7398d8992ee94d1b4dc37`。electron-builder 25.1.8 的 `app-builder-lib/out/targets/nsis/nsisUtil.js` 中 `CopyElevateHelper.copy` 默认把提权助手注入预组装目录。Juscite 自己的更新器使用 shell.openPath 打开安装器，未走 electron-updater 的提权路径。安装器支持用户级安装。修复 `34aafa75` 在 NSIS 配置关闭此注入，保留原来的权限选择。热构建只清理匹配上述字节的旧缓存，对未知文件和再次注入直接失败。

打包作业原本连做两次壳构建。在 gate 自行负责构建的两个作业中取消准备阶段的重复构建。功能作业仍保留壳构建。[两台干净参考机](https://github.com/laubeing-droid/juscite/actions/runs/52562031556)在 `01cb9c99` 和 `abeaaff3` 之间全量 73,439 个路径和哈希一致。无新增运行时依赖。

### 为什么安装成功仍会缺三件

[补入插件后的首次安装](https://github.com/laubeing-droid/juscite/actions/runs/52555781629)通过重启与协议检查。首次安装及同版覆盖均出现相同的 3 条缺失、0 个错配、0 个额外文件。[安装差异原文](https://github.com/laubeing-droid/juscite/actions/runs/52568745070)来自两次安装后分别保留的 delta.json。三件都在 knowledge/upstream/MemOS/node_modules 下。

- `@huggingface/transformers/src/models/audio_spectrogram_transformer/feature_extraction_audio_spectrogram_transformer.js`。
- `onnxruntime-web/lib/onnxjs/ort-schema/flatbuffers/onnxruntime/fbs/runtime-optimization-record-container-entry.js` 和同名的 `.ts`。

相对 app-dir 的长度为 211、205、205 个字符，下一档 203 个字符的两个文件都安装成功。electron-builder 25.1.8 的 `templates/nsis/include/extractAppPackage.nsh` 会先经 `$PLUGINSDIR\\7z-out` 解压，再用 CopyFiles 复制。错误集中在路径最长的文件。安装器本身没有提供区分解压和复制环节的失败记录。

`cbf828df` 只在打包阶段把整个 MemOS 根移到 `knowledge/mem`。保留 npm 锁、模板、原始许可和原有依赖边界。记忆核心与面板 SQLite 按同一根解析。Linux 本机两次真实装配的 2,894 件逐条同哈希，最长相对路径为 200。附件含 Linux 路径表。新装配版再开两次，合成文书恢复至第 4 版。P15 三组通过。Windows 的数量另计。

### 真实业务操作核对

- 首次新加的律师流程只在查询瞬间发现首次设置框才关闭，异步挂载时遮罩挡住应用栏。改为在没有模型的合成账户两次启动都实际等待并关闭。按当前批次导入界面确认、保存和载入文字。另用原单件解析接口核对“已读取文档文字层”、需人工确认及与批次文字逐字相同。Linux Chromium 加真实客户端组件及真实 HTTP 服务试验覆盖建案和 23 个节点、导出与重开恢复。这里的组件装载和桥接不等同于安装状态。
- 旧业务探针把本机 HTTP 模型服务填进只允许 HTTPS 的远程“自定义”入口。按当前 BYOK 安全策略逐步验证。先确认该入口拒绝请求，合成服务收到零次清单请求，再用“本地 Ollama”的本机兼容接口运行原业务断言。使用的是测试自带的合成回环服务，未调用真实付费模型。
- [077c12e1 的打包失败](https://github.com/laubeing-droid/juscite/actions/runs/52569868882)是本轮把新增用例放进 src/main 导致的。tsc 生成生产主进程测试 JS，打包时扫描到 Vitest 依赖并报缺少 @vitest/mocker。保留这次失败。用例已移至既有 tests 目录，完整构建时清理旧输出。本机重新编译后生产依赖入口为 node-pty、semver、zod，闭包共 4 个包。

## 复跑路径

需要带 LFS 的 Git 检出。按当前代码运行时，应在工作流里选定待测引用。两台 Windows 运行器各自检出同一提交。参考机完成 mirror、deps、elayer、node、shellbuild、renderer、shellmain、repack、wheels、assets，在启动前记录整个 app-dir。候选机执行完整 gate，并保留冻结基线检查和原有的重生成自检。参考清单有平台、版本、Git SHA、stack-lock 摘要、run、attempt、job、条目数和清单摘要。必须整轮复跑，不能拿另一次尝试的参考件拼接。

```sh
gh workflow run win-gates.yml --repo laubeing-droid/juscite --ref fix/windows-payload -f tier=all
gh run list --repo laubeing-droid/juscite --workflow win-gates.yml --limit 5
gh run watch <运行号> --repo laubeing-droid/juscite --exit-status
```

`verify.ps1` 无参数仍查冻结原件，`-CandidateReference reference` 在 package 作业使用 reference 作业产生的全量清单，禁止与 `-RegenerateHashes` 同用。候选 ZIP 逐成员读出并核对，NSIS 在首次安装和覆盖后分别遍历安装目录。单独校验 NSIS 生成的卸载器存在、非空和后续实际卸载，记录其摘要。安装目录的其余文件没有例外。compare 作业另在 Linux 上对每条路径及字节摘要比较，差异保存为 `comparison/delta.tsv`。同轮 SS3 分发物哈希与重生成自检只说明本轮流水线中的一致性，不能凭此签发。

取证可复用下列命令。前两条在修复分支跑。最后一条使用原始运行日志中的观测文件，复现有差异时应退出 1。对比前检出 `7fde0b33` 的插件源码可复验对应历史源码字节，后续补丁会影响源码证据列，不影响差异类别或哈希。

```sh
node packaging/scripts/stage-plugins.mjs --selftest
python tools/test_windows_payload.py -v
python tools/delivery_audit.py tools/integrity-hashes.txt <原始观测清单> <空闲输出路径.tsv>
```

历史产物到期后，利用原表中每一行的 actual_sha256 恢复观测清单。以原冻结清单为初值，先断言每行的 expected_sha256 等于原路径值，空值表示原来不存在。删除 actual_sha256 为空的路径，其余按 actual_sha256 赋值。这个副本只供历史分析，不能用作候选参考件。两份原始文件的路径交集与三类差异总数均已按此复算。

## Linux 实测范围

- 用 Node 26.13.1、真实服务、真实打包启动入口与已装配插件测试。Linux 临时环境使用同版本 better-sqlite3 的 Linux 本机二进制。两次启动、合成合同正文与表格、建案、23 个节点、材料关联、编辑、拒绝旧版写入、生成 DOCX、退出、重启、恢复到第 4 版、原件和成果回读通过。另有文书宿主 17 项、案件工作台 24 项、技能 P12-W05、插件池 #213 共 8 项通过。
- 原线程操作探针三轮各 66 项通过。分别用时 3.859、3.055、3.199 秒。全池本机 HTTP 下对 50 个线程依次创建、读取、写读目标和写读待办，300 次请求全部成功。中位 1.47 ms，95 分位 4.54 ms，最大 75.00 ms。测量不含模型推理和桌面绘制，未改超时。
- 装配出的插件目录有 10,777 个文件。对临时副本在 cases/relations.js 翻转一位、移除该文件、增加同内容的 unexpected.js，三次均只报对应的 1 条错配、缺失或新增。另查编辑器漏件、同长损坏和残留，均被拒绝。
- 对隔离 Python 环境中的 piper-tts 1.9.3 和已有历史模型做合成冒烟。实测中文 WAV 121,388 字节、22,050 Hz、约 2.75 秒。工作进程正常完成会删除暂存件。首次事后直接读暂存件得到 ENOENT，复验在进程退出前保存原件与 API 返回逐字节核对。没有分发模型、安装 Piper 到用户机器或验证真实扬声器播放。
- 修正菜单分组类型推断和测试输入类型，保留全部断言。TypeScript 两个工程检查通过，154 个测试文件的 998 项全部通过。对产品菜单代码做了同参数编译，前后发射的 JavaScript 一致。

在 `34aafa75` 再次用前述装配版运行合成业务，回读第 4 版通过，附件 synthetic 下附合同和核对意见。Linux 源码池 #213 在只设置 JUSCITE_KS_NODE 时实际出现 1/8 失败。隔离探针只继承 PATH 等系统变量，知识库启动时看不到 Linux 扩展。确认开发机和插件锁定的 better-sqlite3 同为 13.2.0 后，只在 Linux 本地向 KS 的 prebuilds 临时补入 runtime 已安装的 linux-x64.node。未改探针，三轮各 8 项通过，插件 9/9 启动，用时 11.960、9.605、10.159 秒。已撤出临时二进制。Windows 独立作业使用项目的 Windows 二进制。

### 早期失败回执

Linux 开发环境缺包和 KS 本机依赖时，probe-113 先出现 formula_lookup 不可用，补齐一部分后仍有 3/29 失败。P12-W05 未装配 @deepseek-ai/dsh-tools 时也失败。补齐项目锁定的依赖、仓内 shim 和对应 Linux SQLite 二进制后原探针通过。Shell 首次类型检查有错，已修正。因本机无法直接取用 SheetJS CDN，Linux 用仓内同版本且经清单核验的副本。Windows 执行原 npm ci。

更新器 58、81、85 在 Linux 有 13/28、15/32、8/17 条失败。更新器限制当前分发为 Windows x64。未伪造平台。在[真实 Windows](https://github.com/laubeing-droid/juscite/actions/runs/52555785724)三项分别通过，耗时 3.6、3.3、4.7 秒。同一作业线程操作耗时 4 秒，插件池探针用时 46.2 秒。[分项记录](https://github.com/laubeing-droid/juscite/actions/runs/52563239363)来自该作业的原始 results.tsv 和日志。

## 需要专用原件和环境的复验

1. [#165](https://github.com/laubeing-droid/juscite/issues/165) 缺已发布上一版安装原件。远端无标签和 Release 附件，在首次查询的 49 个 Actions 产物与 /workspace 中都未找到历史安装器。README 提到旧快照无法证明它就是紧邻上一版。在隔离 Windows 用户下取得经授权的 N-1 原件并核对分发摘要。用 `/S /D=<目录>` 安装，正常启动、建立合成案件和文书、保存工作区和非默认偏好，记录配置值、版本、材料与成果哈希。退出后同一用户用 N 的 `/S --updated /D=<同目录>` 进行升级。重开同一数据目录，核对配置、版本历史、附件、原件和 DOCX 哈希，实际编辑保存后再重开。最后静默卸载，查安装残留与用户文件保留。同版覆盖不能替代这一步。
2. B9 要在受控私有工作区还原与候选对应的真实 `docs/internal/HANDOFF.md` 和 `docs/internal/VERIFICATION.md`。准备 app-dir、NSIS、ZIP 及相应分发锚点后执行 `node probes/probe-b9-consistency.mjs`。两份文档在公开仓禁发，不用占位文档，也不把 gates-five 的 b9=skip 当作通过。
3. [#224](https://github.com/laubeing-droid/juscite/issues/224) 需含独立 WINWORD.EXE 和 WPS 的授权 Windows 交互账户。执行 `pwsh -NoProfile -File tools/com-office-fidelity.ps1 -PreflightOnly` 核对实际引擎，再执行 `node probes/probe-b6-g6-rich-copy.mjs`，复核 S7/S7p 在两套实际程序的四项粘贴结果。按需使用 `powershell -STA -NoProfile -File tools/com-office-fidelity.ps1 -Engine both -Files <合成文件.docx> -ResultPath <结果.json>`。COM 自检和 DOCX 文件结构检查均不能替代粘贴实测。
4. [#176](https://github.com/laubeing-droid/juscite/issues/176) 另外两个随包技能仍不完整。原票记载法律备忘录缺 8 件、商标参考缺 73 张图。另对当前 `packaging/assets-src/skills` 实盘逐条检查，legal-memo-generator 的 SKILL.md 有 6 份参考和 2 个检索脚本缺失，trademark-assistant 的 Markdown 内有 300 个不同的本地 JPG 目标缺失。附件 issue176.tsv 给出文档、行号、目标及存在性。原票明细在未提供的维护归档，无法确认两次检查覆盖是否相同。检查本地 Git 可见历史也未找到 308 个目标的同名文件。此处与 23 份办案技能分开，需具备原始来源和使用授权后复验。

## 安装和桌面业务的后续取证

[52569868882](https://github.com/laubeing-droid/juscite/actions/runs/52569868882) 记录了本轮引入并已修正的构建回归。放在 src/main 下的配置迁移单测随壳生产代码编译，引入 Vitest 和 @vitest/mocker。迁移测试现位于 shell-source/tests，打包清除上次编译残留后再构建。另一次 probe-health 关停超时没有足够数据唯一定位。复现了插件复制中收到退出请求仍继续遍历的问题，已将停止信号传给枚举和复制，等待已开始的复制收尾再清理。相同阶段关停实测 3,018/1,963/1,935 毫秒降至 12/15/16 毫秒，均无临时目录残留。不能据此断言历史超时只有这一原因。

[52571644302](https://github.com/laubeing-droid/juscite/actions/runs/52571644302) 在 a29a8624 首次同时通过以下几项。

- 两台 Windows 的干净构建各有 73,440 个文件，全量差异 0。ZIP 解压后、首次安装后、同版覆盖后缺失、错配、多余都为 0。安装目录单列 NSIS 自身的卸载器。三次冷启动和卸载无安装目录文件残留的检查均通过。
- 安装后的合成用户持久配置迁移通过。新建与重开分别为独立进程，10 个运行入口可用，两次退出码为 0。真实打开材料、编辑意见、导出 DOCX、恢复第 4 版，文件 1,831 字节。该轮 Windows 原功能 64 PASS、2 ENV_LIMIT。
- 本轮打包总计 23 PASS、2 FAIL、1 NOT_RUN。旧基线为缺失 3,705、错配 2,586、多余 4,022。与原运行相比新增 381 个包内交付件。另一失败是同一份证据在登记和复核两个位置同时显示，工作台定位未指定范围。c0936288 定位登记行后比对了材料 ID 和内容哈希。706f3136 在并发编辑被正确拒绝后只点击案件工作台刷新并复核名称。

## 计算器和真实下载

[#144](https://github.com/laubeing-droid/juscite/issues/144) 以竞品 13 项为参考并允许按需增删。A5 要求输入、结果、依据回链和 XLSX，A8 要求对拍。[#126](https://github.com/laubeing-droid/juscite/issues/126) 要求扩容。经业主复核，原来的“按钮数等于 13”不再作为功能定义。[旧断言原文](https://github.com/laubeing-droid/juscite/blob/706f3136/probes/probe-candidate-business-ui.mjs)和[第 22 项的失败](https://github.com/laubeing-droid/juscite/actions/runs/52576078492)保留。当时停在这里，未走到的业务不能计为通过。20a12159 临时保留失败并向后探查。[52578603873](https://github.com/laubeing-droid/juscite/actions/runs/52578603873) 的业务探针也未通过。

- 按 legal/calc/calculators.js 注册表比对运行时和真实导航，逐个点击分类、选择方法、核对中文名称与表单。14 个计算分类和费率表、已装计算工具两个扩展共 47 个菜单位置。民间借贷及违约金均可进入单利，去重后 44 个内置计算方法及 2 个扩展。执行清偿的两个选项原先直接显示内部方法名，现补中文标题。原安装业务的诉费 2,300 元、真实法条、下载、历史重开均继续单独验。
- 共享 #126 原有公开扩展样本，加上 #113 有独立预期的单利、加日和加月。55 例两轮一致，覆盖全部 44 个菜单方法和兼容接口 labor.overtime。逐方法用实际计算 API 保存底稿，再用项目已锁定的 SheetJS 读回每个 XLSX，核对参数、主要结果、完整结果、规则及具体引文。原先年休、日期差、读法、大写、单利、风险代理费上限等主要结果栏会空白。现在工作簿明列主值和单位，条文、原文地址和本机定位各有独立行。纯算术及约定参数标明口径，不附会法律依据。交强险限额保留监管公告和适用时点。
- 46c816ef 和 3dc6ab25 分别把收费意见的引用与正文标识改成两个不同值。原界面点击回链找不到正文。恢复原始 moj-lawyer-fees-2021-87，并兼容历史底稿的两种改名。原文第六项含 18%、15%、12%、9%、6% 五档均实测。另恢复 0db26d3d 误改的竞业指引第十九条原文。计算器挂接后加载关联模块需要数据目录，法条独立进程也指定隔离数据目录。原法条探针先 21/22，修复回链后 22/22。使用随包五文件镜像另逐方法核对所有引用正文和标识，两个历史 ID 都能返回同一原文。
- 原计算器界面 25 项、营收界面 27 项、费用服务 36 项、传输 5 项、工具面 29 项及 P08-W05 通过。扩展使用合成线程和真实审批组件。费率未核不能试算，改值撤销核验，未批准的工具不执行。发现拒绝第二次调用后旧结果仍可导出。现在参数改变、重新提交和改动费表会清除旧结果及其操作，异步迟到的回复不能恢复旧值。复跑后费表金额、费表内容、工具参数和审批拒绝四种状态均无旧结果或导出按钮。两种扩展实际下载的四份 XLSX、DOCX 均经 CRC、XML 和字段核验。计算器原界面另加编辑后不可导出旧值检查，26 项通过。
- 在锁定的 Electron 45.5.0 上用编译后的桌面下载控制器和本机 blob 复现 TypeError。DownloadItem 没有 getResponseHeaders，强制类型转换掩盖了 API 错误。原代码还在异步对话框结束后才调用只允许在 will-download 回调期间设置的 setSavePath，取消时可能删掉用户已有文件。改用原生保存对话框、getFilename 和完成后的 getSavePath。外链出站审核保持不动。Linux Electron 实际中文文件名保存和完成登记通过，取消保留原文件且不登记。CDP 自动下载通道实测读回同一 10,281 字节的诉费工作簿。CDP 模式由浏览器接管保存地点，未提供真实路径时不登记猜测的路径。两个壳类型工程以及 156 个文件中的 1,004 项 Vitest 全通过。

### 计算器复验条件

1. 在已装锁定依赖的环境执行 node probes/probe-113-calc-toolface.mjs、node probes/probe-144-calc-transport.mjs、node probes/probe-144-finance.mjs、node probes/absorb-run.mjs P08 P08-W05。构建壳后执行 node probes/probe-144-calculator-ui.mjs、node probes/probe-144-finance-ui.mjs。原界面测试保留合成法条管道，真实镜像由 node probes/probe-144-article-links.mjs --mirror-root "<随包 resources/law-data-subset>" 及安装业务检验。
2. docs/absorption/104-calc-domain/对拍基准-v1.json 属于忽略目录。当前仓库、可查提交及现有工作区未找到原始 23 例。取回原件后在原路径执行 node probes/probe-126-calculators.mjs。缺件时原 23 例和合并 75 例两项明确失败，其他检查仍运行。没有用公开样本冒充原始底稿。复跑的 82 项中 80 项通过。Linux 改为原生 python3，Windows 保留 py -3。

## 案件和材料完整性

- `50054ba2` 同时处理法律用语损坏。按 `0db26d3d^` 逐处核实，除上述竞业条款外，还有 184 处把违约金、租金、抚恤金等与后面的“标准”连读成禁词。另有两条法律原文在两份 CSV 中被误换，涉及人民币印制和图书重印。恢复后两份 CSV 与清理前的 Git 对象一致。保留独立禁词、同段混合、历史对象和私件拦截。清理和发布检查共用精确的词边界，不跳过文件。发布检查自测 38/38，清理预演改动 0。开发用散件与随包 ZIP 是两个输入，前者的自带摘要本来就未能通过，未改写摘要。候选使用经清单校验的 ZIP 和授权文件。
- `6c09d84c` 修复来件登记后再作人工复核时的 400。案件库补入的代理费、利益冲突审查信息和立案状态属于人工决定。工作区只把识别字段送回识别校验，完整人工草稿仍交案件库校验和保存。另修复当事人档案表单，供应商角色未设置时选项值为空串，原先提交 unknown 会被拒绝。编辑原档案时保留表单没展示的资料。重新打包两个前端。实测来件复核、转案、衍生待办、当事人建档、关联和 CSV 回读通过。
- 实测来件转案并办结全部 25 个节点后，移入回收站再执行永久清理。/cases/purge 会按 case_intakes 返回 409，/workbench/purge 却返回 200 并删除了合成案件。现将六张业务表的关联保护移入共用删除事务，在动笔记、案件和文件区前拦截。两入口复验都返回 409 和正确关联表，案件能恢复，来件关联仍存在。
- `node probes/probe-142-intake.mjs` 原 34 项有一项失败，新增四项通过，现合计 37/38。旧 case-protection 对 /cases/delete 要求 409。P13-W17 的 K0461 已将其改为移入回收站，要求允许恢复。保留该失败和旧断言。没有将回收站改回永久删除。两个旧源码检查最初找不到拆分后的定义，P12-W07 现读取全客户端及两面板和调用方，P13-W17 在 lib/registry/helpers.js 读取审计函数，原有负向和行为断言全部保留。执行 `node probes/absorb-run.mjs P12 P12-W07`、`node probes/absorb-run.mjs P12 P12-W11`、`node probes/absorb-run.mjs P13 P13-W17` 均通过。

## 桌面复验的逐步记录

用 Linux Electron 45.5.0 在独立用户目录里跑同一业务流程，使用真实壳、渲染器、IPC、密钥环和插件。邮件只到本机合成 SMTP 和 IMAP，模型使用本机可控协议服务。主程序的出站和授权检查保持启用。Linux 诊断副本适配 X11、临时密钥环和进程清理，文书回读先在 Linux 不能启动 Windows Python，后来只在诊断目录映射本机 Python 3.12.14。所有 Linux 结果单列。

- 费用和人工日期使用电脑本地日历，庭期按表单指定的北京时间。原探针把亚洲日期写入 UTC 电脑，跨日时形成将来发生的费用。现同时核对服务端 as_of。未改统计实现或预期金额。庭期新增预计时长，在未填时先查没有写入，再输入 20 分钟核对存储值。多处同名操作限定在案件工作台内。
- 合同审查提示前有审查尺度，合成服务过去只认字符串开头，给两个分段都回了非 JSON。现按完整指令行区分阶段，保持第二段首次拒绝、独立意见保留、五条线程、六次请求、无工具、无身份信息和 Word 修订的原断言。选中一条修订导出，文书模块实际回读一处变化，重开仍有选中记录。
- 经本机协议收信后，单机 /notification-sources 返回 502。该路由略过了请求上下文，邮箱 ACL 取不到 actor。现在走既有单机身份上下文，保留邮箱、组织过滤和团队授权。保护模式拒绝发信后，任务完结会随进度状态自动收起错误。现在保留最新失败回执可见，并按任务 ID 复验错误提示。
- 附加原探针的失败单列。node probes/probe-173-mail.mjs 修复前在 IMAP 后中断，修复后通过 31/32。剩余一项要求整个案件域恰好有 111 条路由，实测 822 条。node probes/probe-163-notifications.mjs 通过 3 项，3 组未通过。其一数据库写入全部 15 个现有种类后断言等于 7，其二模拟源把 15 种都声明为可用却仅提供 7 个列表，其三模拟巡检缺案件工作台路由，case_calendar 收到 404 并多报一条巡检错误。两份原探针均未修改，后续未跑到的断言不计通过。
- `node probes/probe-174-couriers.mjs` 的原 33 项通过 31 项。空库为 0 件，人工状态 UNVERIFIED，路由现为 12 条，旧检查要求 8 条。另一项与 #142 相同，原断言期望 /cases/delete 拒绝移到回收站。另以合成快递验证 /cases/purge 返回带 case_couriers 的 409，工作台永久删除也被阻止。原来列表选乙案后，在返回的几毫秒内还可以点甲案内容。现在用返回数据对应的筛选条件匹配当前视图，加载中停用旧结果，详情同时提供案件范围。桌面复验材料选择、过滤后只见乙案、乙案读甲案快递返回 404 均通过。
- `node probes/absorb-run.mjs P13 P13-W176` 通知偏好、任务和巡检简报通过。真实桌面已走到七类来源、第一页 20 项、翻页、邮件提醒标已读不影响业务状态、跳回对应邮件、主动业务已读和全部已读，原期限与待办状态未改变。设置了邮件模拟凭据后备份，验证压缩包有案件数据、无密钥文件和明文或 Base64 邮件口令。附件不分发该备份。

### 逐项输入和下载

另开 Linux Chromium 156，使用原计算器探针的合成利率和法规镜像，对照公开样本实际填写表单、提交和点击下载。三个缺少显示的金额组由 `b81e74d4` 补回。分段利息另列本息合计 103,000 元，律师费另列上浮前费用 8,000 元。工亡样例的三项每月 3,200、2,400、3,200 元，合计 8,800 元，超过月上限 8,000 元。页面和工作簿明确提示须依法分配，未自动替律师决定分摊。一次性费用和抚恤金分别列示。复验 44 方法、54 组输入、54 份真实下载逐一通过，页面异常 0。保留首次发现遗漏和补测时把业务警示误判为异常的记录。与真实镜像下的逐方法回链核查分开。另一个兼容接口 labor.overtime 不在 44 个菜单方法内。

结案要经过预检。第一次桌面流程未处理原生确认框，默认取消。增加预检内容核验和取消动作，核对版本未变、未产生代理费，再确认结案。复验代理费为 2,000 元，未错用 500,000 元标的，再次确认保存仍只有一笔。至此原 76 项全部走完。后续聊天的通用 textarea 定位误选了处于禁用状态的朗读框，改为定位聊天编辑器本身。

### 聊天与文件栏

模型设置保存并重连成功后，输入框仍保留过期的 deepseek-flash，第一次发消息报“已失效”。`f2b65235` 在用户明确启用模型并成功连接后更新输入框。设置界面退出后不刷新，核对显示的新模型，改主题和字号后再读设置，仍为所选值。右栏曾把用于比较的全小写工作区标识当成真实路径，区分大小写时导致读目录失败。文件树、对话文件和预览现在使用原始路径。复验时在合成工作区实际创建中英文混合名称材料，用键盘展开文件树，核对文件按钮。小于 384 像素的侧栏只展示对话附件，最初在窄栏查找工作区文件的失败仍保留。

Linux 诊断早期的工作区在系统临时路径，产品会要求另选目录。该次诊断中止，后续使用独立合成账户的 Desktop。正式复验以一次完整运行的结果为准。desktop/run17.log 记录原业务 76 项、#165 的 6 项和附加 12 项全部走完，94 PASS。6 次正常发送后执行 /compact，真实 Pi 协议仅发一次摘要请求，下一次输入由 72,312 字节变为 51,889 字节，保留目标日期和当次输入，旧前缀没有重发。退出后读三个日志和正常备份，均无合成口令及其 Base64。两个类型工程与 156 个文件的 1,004 项 Vitest 再次通过。用例成功不代表真实第三方模型、邮箱或外网测试。

### 交接单里的端口问题

保留原 `node probes/probe-l5-errorcodes.mjs` 的失败，首次运行缺 Electron 定位，再用本机已装的 Electron 路径运行得到 A1 失败，随后 runtime_offline。核查 `49e565b7`，#165 已将 50 次顺延改为冲突后申请 OS 分配端口，旧探针模拟 spawnOnce 成功却没有真实子进程，markReady 拒绝置为就绪。未恢复过时的常量或绕开归属校验。附件 occupied-port.cjs 实际占用一个回环端口返回 404，用编译后的桌面主管同时请求两次启动，三轮均只有一个进程、第一代，操作系统分配的端口 /health 实测 200，原端口仍为 404。健康重连 PID 及代数不变，停止后 PID 为空，分别用时 818、611、629 毫秒（到就绪，不含重连和停止）。原探针中未达的其他项目不计通过。

再次于 2026-12-29 19:25 UTC 查询，GitHub API 返回标签与 Release 均为 0，84 份 Actions 产物最大 7,058,719 字节，未发现上一版安装器。在整个工作区检索同样没有找到安装包及缺失的 B9、#126 原件。另查三个 wip 分支的完整目录树 `3cdf0d85`、`671f7454`、`7a72899b`，上述文件均无匹配。未将 wip 分支内容并入产品。

## 资产装配失败与修复

[52595756984](https://github.com/laubeing-droid/juscite/actions/runs/52595756984) 使用 `f2b65235`。装配参考机和打包机均在资产步骤失败。失配首件在“类案纠纷案例库加强版”下的“合同纠纷/SKILL.md”。参考清单因此没有产生，后面两项找不到 reference 的错误也保留。该作业没有走完，三次进程冷启动不能说明分发物正确。

`50054ba2` 恢复法律用词时我遗漏了 `packaging/hashes/assets.sha256` 的历史来源核对。另一次干净检出用原 repair 复现了相同的首件错误。独立资产清单中的 `b4834fdd` 记录的是 `0db26d3d` 误改后的文案。合同纠纷中“违约金标准”被改成了“违约基准参照”。对 47 个文件的 93 处文字逐件回查，恢复后每一件都和误改前 `7ef92c93` 完整 Git 对象相同。

- 38 件直接取 `7ef92c93` 已提交的资产清单原行。另外 9 件在此前的 `75df437f` 已加署名，当时的资产表还指向署名前的版本。先核对原表与署名前的完整对象相等，再逐件验证差集只有该提交新增的署名行，使用该提交里的已署名 Git 原件做预期。所有现有许可和署名保持原样。附件 assets/anchor.py 及 anchors.tsv 可重放，此程序的预期只读历史 Git 对象。未以候选输出目录或本轮工作树生成预期，未改 `tools/integrity-hashes.txt`。
- `ac45e04b` 在交付目录写入前检查所有资产正本。即使缓存里的旧文件正确，坏掉的输入也会被拒绝。原有文件集合和输出字节检查照常执行。原来 Linux 检出法规许可文件为 LF，和既有 Windows 锁不符。将此单一路径按原锁固定检出为 CRLF，不改变许可文本或已提交的文件对象。表格技能生成器在 Linux 原本将 7 件未改文字的文件重写为 LF，现仅在正文变更时写回，保留原换行。
- 在隔离目录做四次破坏性试验。保持安装面旧副本完好只破坏源，repair 拒绝。恢复源后对装配面翻转一位、移除原文件、额外放入同内容文件，分别出现 1 个错配、1 个缺失、1 个多余。每次退出 1。最后恢复，缺失、错配、多余全部为 0。两个独立构建的 Windows 验证和这些负向测试分开。

从 `ac45e04b` 再作一次独立稀疏检出（packaging 和 plugins/dsh-engine/skills），未复用之前的输出目录。内置脱敏、原始法律镜像 stage、资产修复、资产 verify、sha256sum -c、表格生成后 Git 漂移检查和 workflow-schema 验证全部通过。资产表实际 22,971 条，DOCX 引用覆盖 2,166 份技能，母本中立性扫描 149 份技能。安装仍由 Windows 独立运行。

## 本轮 Windows 结果

[功能与 UI 作业 162748544916](https://github.com/laubeing-droid/juscite/actions/runs/52595756984/job/162748544916) 在 `f2b65235` 运行，64 PASS、0 FAIL、2 ENV_LIMIT。Vitest 1,004 项通过。gates-five 的线程操作套件 4 秒，完整五门 16.4 秒。#213 独立插件池 49 秒。B9 FULL 及富文本复制仍为环境受限，COM 脚本自身检查通过。分项数据从[日志审计 52601812135](https://github.com/laubeing-droid/juscite/actions/runs/52601812135) 取回。

后续只改 4 份资产打包相关文件。为避免重复消耗，`ac45e04b` [复跑打包及安装](https://github.com/laubeing-droid/juscite/actions/runs/52598786864)，没有将上一次的功能检查标成在新提交运行。参考机从检出到结束 547 秒，上一次成功参考构建 `a29a8624` 为 614 秒。不同运行器的单次样本无法分离缓存和机器差异。

[打包 162758978469](https://github.com/laubeing-droid/juscite/actions/runs/52598786864/job/162758978469) 结束为 23 PASS、2 FAIL、1 NOT_RUN。冻结清单仍为 3,705 缺失、2,586 错配、4,022 多余。[独立校验](https://github.com/laubeing-droid/juscite/actions/runs/52598786864/job/162801804491) 两份 73,440 件的 Windows 产物逐件一致。ZIP、NSIS 首次和覆盖后核对均通过，安装用时 542.8 秒、覆盖用时 556.1 秒。三次冷启动、重开案件和第 4 版文书恢复、旧配置迁移、再次启动与许可、卸载零安装目录残留通过。真 N-1 待原件。

### 窄屏分隔条的故障

上述两项失败的另一项发生在安装后业务检查第 91 项，原 76 项及 11 项附加业务已走到，聊天、压缩和下一次请求通过，未到达的外观和邮件日志核对保留未测。旧作业未上传每侧焦点数据，只能确认分隔条组合断言失败。对同一渲染器用 Linux 1024×768 诊断定位到相同失败。原先 1440×950 下两个分隔条都有调节空间，宽窗口结果不能推断窄窗口可用。默认缩放下容器宽 1,164，减去 48、4、3 像素的应用栏和两个分隔条以及主区至少 480，左右栏可用 629。左侧 End 后为 309，原算法总是先压缩右侧，右侧范围变成 320 到 320。即使右侧被选中，按键或拖动也无法取回空间。此时 Tab 往返、轮廓线和焦点都符合要求。

改动让正在操作的一侧优先使用两侧最低宽度之外的余量，键盘、拖动和屏幕阅读器报出的允许范围一致。两侧最小值与主区 480 不变。原组合断言完整保留。新增回归在旧算法下失败。修复后右侧一次方向键从 320 到 336，End 到 405，左侧仍有 224。Linux 原 10 项聚焦诊断重新通过，附件含 narrow1、narrow2 两组逐侧数据。后续 Windows 日志另记录 S165_SPLITTERS，首行数组为实际窗口宽高，随后两组为左右最小、最大、最终值及 Tab 离开、返回、受控面板存在、焦点、轮廓五个布尔值。

Linux 最后复跑改用独立 Xvfb 1024×768 屏幕，撤掉此前为 Linux 诊断加的 viewport 指定，运行同一产品的整个业务探针。窗口内宽 1,023、高 767，左侧 224 至 308、右侧 320 至 404。两侧的五个布尔值全部为真。desktop/run18.log 共 94 项通过，无未达项。类型检查通过，156 文件共 1,005 项 Vitest 通过。原先的窄屏失败和单测首次失败均保留。

## 最终送验版本

产品提交为 [2883c6f51dc5b7c68e50c8e25c284735796f55cf](https://github.com/laubeing-droid/juscite/commit/2883c6f51dc5b7c68e50c8e25c284735796f55cf)。[52612841899](https://github.com/laubeing-droid/juscite/actions/runs/52612841899) 执行 tier=all，四个作业均为这一提交。最终状态为失败。当前可以确认合成案件流程在新装的 Windows 产品内可用。未发布，未替换冻结交付清单。

| 作业或实测 | 原始结果 |
| --- | --- |
| [参考机 162807276774](https://github.com/laubeing-droid/juscite/actions/runs/52612841899/job/162807276774) | 独立干净检出装配成功，历时 600 秒 |
| [独立比较 162840960241](https://github.com/laubeing-droid/juscite/actions/runs/52612841899/job/162840960241) | 参考 73,440、实际 73,440、同路径比较 73,440，缺失、错配、多余均 0 |
| [Windows 功能/UI 162807276510](https://github.com/laubeing-droid/juscite/actions/runs/52612841899/job/162807276510) | 64 PASS，0 FAIL，2 ENV_LIMIT。gates-five 15.4 秒，线程操作 4 秒，插件池 43.1 秒。B9 和 Office 仍缺实测条件 |
| [打包与安装 162807276229](https://github.com/laubeing-droid/juscite/actions/runs/52612841899/job/162807276229) | 24 PASS、1 FAIL、1 NOT_RUN。唯一失败为 verify.ps1 baseline，未测项为真上一版升级 |
| 成品与 ZIP | 独立参考核验 50.1 秒、ZIP 核验 24.9 秒。三次启动探测窗口为 5、4.7、4.7 秒，均通过。未测可交互时间 |
| 首装 | 安装 425.8 秒、全量校验 19.3 秒、安装态冷启动均通过 |
| 安装后的操作 | 律师工作流及重开恢复 17.2 秒，旧用户 14→9 配置迁移 6 秒，业务 UI 和文件导出 114.9 秒，重启与同意状态 16.8 秒，均通过 |
| Windows 键盘分隔条 | 窗口 1,024×720，左 224 到 309、右 320 到 405，各侧定位、Tab 往返、焦点与轮廓正常。原第 91 项故障消失 |
| 同版覆盖及卸载 | 覆盖和冷启动 442.1 秒，覆盖后全量检查 19.4 秒，通过。卸载成功，安装目录零残留。未用它证明 N-1 升级 |

原清单仍精确报告 10,626 项中 6,921 个同路径，3,705 旧路径缺失、2,586 内容有别、4,022 个新增路径，共 10,313 个事件。与最初 9,932 个事件的净差为 381。前述旧目录迁移、编辑器换位和漏件补齐均有独立证据。旧清单还期待已不再分发的模型。不可把历史清单直接当现版文件集合，或为消除提示而重新放回退役路径。原交接单第 3 项亦明确正式冻结须另获发布指令。

### 保存与复验 Windows 取证材料

2026-12-29 21:59 UTC 通过 GitHub API 取得四个作业的完成状态和验收注解，已保留 162807276229 的安装分项原文、162840960241 的全量计数、[Windows 功能作业的分项记录](https://github.com/laubeing-droid/juscite/actions/runs/52618744884)、原故障逐路径表和合成成果。日志中的计时为该次 CI 运行的实际记录。

| 取证物 | Actions 原件 ID |
| --- | --- |
| 当前参考与候选 | [18183953986](https://github.com/laubeing-droid/juscite/actions/runs/52612841899/artifacts/18183953986)、[18186311356](https://github.com/laubeing-droid/juscite/actions/runs/52612841899/artifacts/18186311356) |
| 打包日志与两份安装清单 | [18188645507](https://github.com/laubeing-droid/juscite/actions/runs/52612841899/artifacts/18188645507) |
| 功能日志与差异文件 | [18185083207](https://github.com/laubeing-droid/juscite/actions/runs/52612841899/artifacts/18185083207)、[18188060593](https://github.com/laubeing-droid/juscite/actions/runs/52612841899/artifacts/18188060593) |
| 前次长路径参考 | [18159422792](https://github.com/laubeing-droid/juscite/actions/runs/52555781629/artifacts/18159422792) |

附件的 candidate/collect-local.py 依赖有 Actions 读权限的 gh 和 Python 3.11 或更高。在单独的干净 `2883c6f5` 检出根目录，解压证据包到仓外，执行 `python3 <证据目录>/candidate/collect-local.py`。它核对提交、作业、原件编号和清单摘要，并逐条比较安装件、原长路径件和 22,971 条资产输入。日志产物保留期为 7 天。过期后需要重新运行同一提交的完整作业，并保留新运行编号与原件编号的区别。不能把后次运行当作本次原件。

### 安装文件逐件追溯

[打包及安装日志审计](https://github.com/laubeing-droid/juscite/actions/runs/52622712929) 和[独立归档校验](https://github.com/laubeing-droid/juscite/actions/runs/52623262187) 已完成。两个用户态安装目录都验出 73,440 个产品文件，缺失、错配、多余各为 0。另有 NSIS 生成且分别校验的卸载器，两个摘要相同。三次打包态、安装及覆盖各一次启动，日志均报 appdataLeak=0。该探测只覆盖探针监测位置。卸载目录剩余件数为 0。Windows 最长路径那次修复前后的 MemOS 目录共 2,881 件一一对应，全部同字节。

- 安装后以不同进程建案和重开，实测 PID 7680、2472，均加载 10 个入口，均正常退出。合成材料读取后编辑文书，导出成果 1,831 字节，恢复至第 4 版，回读摘要为 `77849fadbc573de1388139a8644589e4dd5f9852aaa169fa86dba89da21a0bf4`。完整业务通过 76+6+12 共 94 项，未达为 0。归档读取了 94 个互异的 PASS 标识和 44 个互异的计算书方法 ID。外部模型、邮箱、Word/WPS 和真实案件未据此宣称已验。
- [原 9,932 条事件对安装件逐项追溯](https://github.com/laubeing-droid/juscite/blob/8dbee73c2f99e921f83ee0e9a008d319cb716367/windows-reference/52612841899/original-9932-to-installed.tsv)。按目标路径与旧摘要、前次观测摘要的顺序核对，3,407 条等于旧字节，6,360 条等于前次观测字节，152 条对应内容有变化的目标，11 条已退役，另 2 条对应同一个仅供构建的脚本。该脚本仍在源码树，安装件的 viz/client.js 与源码一致。没有按目标路径去重后重新计为通过。
- [从旧观测到当前版本](https://github.com/laubeing-droid/juscite/blob/8dbee73c2f99e921f83ee0e9a008d319cb716367/windows-reference/52612841899/after-original-run.tsv)。单独列明 MemOS 根移动后，新增 382 件，去除上述 1 个脚本，32 个同路径变化。新增为办案技能等 375、案件 2、文书 2、知识 3。其中补入遗漏 381 件，另 1 件为短路径解析模块 memos-root.js。新增 382 件和同路径变化中 28 件均与产品提交对应的 Git 对象完全相同。另 4 个生成件为 ASAR、启动脚本、host.js 和 staging.js，由干净双构建相互复验。特别抽核原来报多余的 workspace/materials-lib 43 件、research 26 件、video 6 件，均与原运行相同。22,971 条资产源映射到 22,919 个不同交付位置，所有源摘要与交付文件一致。
- [冻结清单逐路径差异](https://github.com/laubeing-droid/juscite/blob/8dbee73c2f99e921f83ee0e9a008d319cb716367/windows-reference/52612841899/frozen-vs-installed.tsv) 保留 10,313 条。冻结检查的三个目录和固定文件在安装清单里共有 10,943 个路径，交集 6,921 个。全量候选清单另包含冻结检查未覆盖的大部分文件。[原始 10,626 行](https://github.com/laubeing-droid/juscite/blob/6f7aed19/tools/integrity-hashes.txt) 未改一字。

独立参考清单 SHA-256 为 `1d7774429ad2320c75c3f402a11c2be2b49847ce5f53cef30e5e077ebc78368d`。归档提交 `98e9d1d3` 保留参考、候选身份及安装核对结论，`8dbee73c` 增补逐条追溯并移除临时归档任务。再次从远端按提交取回文件，先逐字节核对，再用原始观测记录及历史差异表分别复算，所得表一致。以下命令在独立干净检出运行，要求 Python 3.11 或以上，输出只写到专用临时目录。

```sh
git fetch origin refs/heads/fix/windows-payload
git switch --detach 2883c6f51dc5b7c68e50c8e25c284735796f55cf
git fetch origin refs/heads/audit/windows-52535576924-52551993083
git fetch origin refs/heads/audit/windows-candidate-52612841899
out=$(mktemp -d)
git archive 8dbee73c2f99e921f83ee0e9a008d319cb716367 windows-reference/52612841899 | tar -x -C "$out"
python3 "$out/windows-reference/52612841899/trace.py"
```

追溯脚本以已存的验收记录和 Git 对象为输入。要重新构建并安装，按文中「复跑路径」执行 Windows Gates。文档提交与实际送验的产品提交分开，按标签或 0.9.0 版本号无法确定送验来源。
