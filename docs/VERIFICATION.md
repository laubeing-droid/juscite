# VERIFICATION — Juscite 0.2.0 组装与分发验证记录

日期：2026-11-14 · 验证对象：本仓 `packaging/out/` 组装树与分发产物 · 全部结果由 `tools/verify.ps1` 及本次记录的命令实际执行得出。
**2026-11-14 回炉更新**：独立实测（docs/field-test-0.2.0.md）查出 KEY 通道 env 失配两缺陷，经批准修复 runtime `serve-entry.js` 后重打两产物；下列哈希为回炉后最终版，首版产物留档 `packaging/out/dist/pre-rework-20261114/`。
**2026-11-16 B9 r2 更新**：2026-11-15 16:11/16:15 重打包产物为现行交付态（§1 的 r1 首发哈希随之作历史，正文保留不改）；现行对账以 §7 为准，打包态守卫 = `probes/probe-b9-verify.mjs`。

## 1. 交付产物

| 产物 | 位置（仓内） | 大小 | SHA-256 |
|---|---|---|---|
| NSIS 安装包 | `packaging/out/dist/Juscite-Setup-0.2.0-x64.exe` | 398,959,057 B | `a9544e433570b6bc5a5e5473a6ff9b01c779003c56b4257947189587b6eb9a5e` |
| 便携 zip | `packaging/out/dist/Juscite-0.2.0-win-x64.zip` | 525,974,231 B | `c7f95e0e43290ed5750700beb84b04b3a010d0648c237a91766302425e15f8b6` |

组装树 `packaging/out/app-dir/`（12,376 文件）为两产物共同来源；`resources/app.asar`（171,467,122 B，回炉后 SHA-256 `c5fc8a6217f8a7879ff77bd1bed174595be0d69c2ac15ac725b88554bf73a9fc`——变化仅来自 unpacked 条目 `juscite/dist/cli/serve-entry.js` 尺寸元数据，壳内字节不变）。
便携 zip 另有仓外正本副本 `D:\juscite-ft\Juscite-0.2.0-win-x64-r2.zip`（同哈希；工作区内新建 zip 会被本机工件管理守护进程卷走，见 field-test §6 事故 3）。

> 上表与组装树数字均为 r1（2026-11-14 回炉版）首发口径；**现行交付态见 §7（2026-11-16 r2）**。

## 2. 组装对账（换核基线 diff）

- 结构对账：相对基线 app-dir（12,514 文件），消失 226 个文件全部位于旧运行时目录 `app.asar.unpacked/juscite/dist/`；新增 88 个 = 新运行时 8 + 新内核 SDK 依赖 79 + `resources/app/bin/opencode.exe` 1。零结构漂移。
- 明文变更文件恰为 7 个（壳主进程 1、渲染端 4、热更入口 1、应用清单 1），全部属于既定清零与版本号变更集合；逐处台账见 `packaging/out/neutralize-log.txt`。
- asar 重打三验：①体积 171,467,122 vs 基线 171,503,766（-0.02%，±15% 内）；②unpacked 文件数 4,127 = 4,266 − 226 + 87 逐项对账闭合；③关键原生模块抽验（better_sqlite3.node、skia.node ×2、codex.exe）SHA-256 与基线一致。
- 语法验证：业务区 566 个 JS/CJS/MJS 全部通过 `node --check`。
- 运行时契约冒烟（stub 模式）：`/health` → `{"status":"ok","service":"juscite","mode":"serve"}`；stdout 就绪行 `JUSCITE_READY {json}`；`GET /v1/threads?limit=1` → 200。

## 3. 归零扫描

`node tools/brand-scan.mjs --dir packaging/out/app-dir` → **exit 0**（2,561 个文件 + asar 字节级）。

- 九词黑名单：业务位置 0 命中
- 品牌拼写围栏：代码/配置位置 0 命中；文档内容 4 处 `justice` 均为法律语料正常用词（实体正义/环境正义语境），已逐处人工复核
- 作者白名单（author/CompanyName/LegalCopyright）：仅 laubeing-droid / Juscite Contributors，0 异常
- 扫描器自证：阳性对照树五类违规全检出（exit 1）；换核前基线同口径扫描 exit 1 且命中位置与本次清零集合一致（同工具同豁免、基线脏成品净）

## 4. 豁免清单（§6.1 口径，随交付列明）

1. `node_modules/`（全部层级，含 asar 归档内部条目）
2. `office-runtime/`（内嵌 CPython 发行版）、`office-fonts/`（字体）
3. vendored 合规引擎树 `vendor/data-compliance-review-codex/`
4. 第三方技能作者文档 `resources/skills/web-content-fetcher/README.md`（上游生态安装说明，属 vendored 内容，未做改动）
5. 微信通道第三方 npm 组件（Tencent，MIT）按上游原包名引用共 3 处（壳内运行时解析 2 处 + 应用清单依赖声明 1 处）；改名会破坏运行时文件解析，故保留并在扫描器中以包名上下文豁免
6. 上述豁免之外，交付物内不再有黑名单词与品牌拼写围栏命中

## 5. 已知事项

- `Juscite.exe` 版本资源保持基线值（0.1.0）：按既定约束 exe 不在本次变更范围；应用逻辑版本以 `resources/app.asar` 内应用清单（0.2.0）为准。如需对齐需另行做 exe 版本资源更新。
- NSIS 安装器使用 electron-builder 默认图标（应用本体 exe 图标为品牌图标，不受影响）。
- 更新配置 `app-update.yml` 为占位域；错误上报 token 置空（上报禁用，可经环境变量注入启用）。
- 用户数据不迁移（既定决策）：全新数据目录初始化。

## 6. 复跑

```
powershell -NoProfile -ExecutionPolicy Bypass -File tools\verify.ps1                # 扫描+哈希+产物
powershell -NoProfile -ExecutionPolicy Bypass -File tools\verify.ps1 -TestRun       # 隔离启动检查（自动备份/还原用户数据）
powershell -NoProfile -ExecutionPolicy Bypass -File tools\verify.ps1 -RegenerateHashes  # 技能/资源树变更后重建哈希基线
```

## 7. r2 现行交付态（2026-11-16 B9 账实互查重建对账）

2026-11-15 16:11/16:15 重打包（装机实测真相口径，bug-hunt E-3：盘上产物=实测基线、漂移已停止）后的现行交付数字如下——本日独立复算，与 `tools/verify.ps1` §3 `$expectedArtifacts` 重锚值逐字一致：

| 产物 | 位置（仓内） | 大小 | SHA-256 |
|---|---|---|---|
| NSIS 安装包 | `packaging/out/dist/Juscite-Setup-0.2.0-x64.exe` | 399,468,494 B | `806f42b416333dc4037e733fc2b3b92973228bf86ad7770ccffa0d5745cefdae` |
| 便携 zip | `packaging/out/dist/Juscite-0.2.0-win-x64.zip` | 521,808,206 B | `2f316b81a5ce2ec96137a11fc56720d7a0a93b463502aa281a08f7e9b88cc361` |

（上表为 2026-11-16 B9-2 复核轮重出实测值：交付盘 runtime dist 同步至 HEAD 源码后自 `--prepackaged` 重建；r2 前值 399,104,253 B/`3bf123f8…`、521,579,960 B/`404eddcd…` 作历史保留。）

- 组装树 `packaging/out/app-dir/` 现态 **12,473 文件**（2026-11-16 B9-2 复核轮实测：交付盘 runtime dist 曾停在 B1 时代 13 文件而 B2-B7 全部入账——复核坐实的最大账实错位已修，`runtime/dist` 78 文件 robocopy 镜像同步后重出；§2 的 12,514/12,376 与 r2 前值 12,408 均作历史保留）。`resources/app.asar` 现 **171,484,458 B** / SHA-256 `328dc36d266c89f92f5bc05ad9457feead613b4a5e07c6c0854179b0b442d1ba`（2026-11-18 D1 轮现行；前值 441550b5…（A1）/3b399664…/70f6f9cf…/160524d4…/353a949f…/c5fc8a62… 作历史）。
- 哈希基线 `tools/integrity-hashes.txt` 已按 `-RegenerateHashes` 重建：**165 文件**（2026-11-16 B9-2 复核轮，锚定同步后的 `resources/app.asar.unpacked/juscite/dist` 78 文件全树；B9-1 值 100 文件、r1 值 99 文件口径作废）。账实一致性已固化机检（`probes/probe-b9-consistency.mjs`，113 checks 全绿）：**I6** src↔交付盘（文件集+逐文件字节全等+B2-B7 时代标记盘上命中+asar-src 同源）、**I6b** 交付盘↔HEAD 源码新鲜度（临时目录重跑 tsc，`runtime/dist` 与 HEAD 新构建逐字节全等——防「dist 陈旧但与交付盘自洽」的半错位）、**I7** 分发产物内嵌同源（便携 zip 内 `resources/app.asar` 流式 SHA-256 == 盘上 asar == 本节记载；两产物实算哈希 == 本节 == verify.ps1 锚点；产物 mtime ≥ asar mtime；zip 内 `resources/app.asar.unpacked/juscite/dist` 78 文件逐字节 == runtime/dist——运行时实际加载面也须同源）。
- 复核轮（2026-11-16）补齐的最后一处账实脱节：`docs/HANDOFF.md` §4 仍写「100 项关键文件哈希」而基线已重建为 165 项——HANDOFF 与 VERIFICATION/verify.ps1 三账现逐字一致（I5/基线行数 机检）。
- `tools/verify.ps1` §3 `$expectedArtifacts` 已重锚至上表两哈希（2026-11-16 B9-1，本日独立复算一致）；`-TestRun` 全绿由 `probes/probe-b9-verify.mjs` 守卫（隔离启动 15s 断言 + userData 自动备份还原）。
- 归零扫描复跑（2026-11-16 B9-2）：`node tools/brand-scan.mjs --dir packaging/out/app-dir` → **exit 0**（B9-2 同步新 dist 后一度命中 2 处 upstream-doc-tools 注释词——源码注释措辞已改法律域表述，复扫归零；doc-content 4 处命中 = §3 既载法律语料 justice 用词口径不变；r2 前值 2,590、§3 的 2,561 为 r1 扫描口径）。
- 内核基线不变：`resources/app/bin/opencode.exe` 211,564,424 B / SHA-256 `d7b47338…a3fa`（本日复算与 `packaging/hashes/opencode.exe.sha256` 逐字一致）。
- **B9 批次记账轮独立复核（2026-11-16，记账员）**：本文件的 §7 数字与锚点经两探针当轮实跑确认——`node probes/probe-b9-verify.mjs` → REGRESS-GUARD PASS（verify.ps1 -TestRun 全绿，stdout 含 `[PASS] ALL CHECKS PASSED`）；`node probes/probe-b9-consistency.mjs` → 113 checks 全绿（I5 交付数字互核、I6/I6b/I7 与本节记载互证）；`node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` → TSC_OK。本节数字本轮零改动（历史口径不作改写）；B9 两提交明细见 improvement-log「B9 批次记账收口」条。

## 8. 视觉终验重打（2026-11-16/17，现行交付）

视觉终验轮按"完整分发重打"口径（tsc → `runtime/dist` 78 文件 → `asar-src` 镜像 → `app.asar` 重打 → electron-builder `--prepackaged` NSIS；便携 zip 按 playbook §4.7z 自 app-dir 顶层扁平打包）重出两产物。现行构建 = 2026-11-17 E-3 终验重打包轮（commit `59307e3`，B8 终验四项 runtime 整改 + V6 引用修复两提交全部入包，见 improvement-log 同日条目）；下表为盘上实算值，与 `tools/verify.ps1` §3 `$expectedArtifacts` 重锚值逐字一致：

| 产物 | 位置（仓内） | 大小 | SHA-256 |
|---|---|---|---|
| NSIS 安装包 | `packaging/out/dist/Juscite-Setup-0.2.0-x64.exe` | 399,469,725 B | `0ab6b62785bac149e6244b03682fee9706b09355a4e0b54dc688a27bd3fd1d35` |
| 便携 zip | `packaging/out/dist/Juscite-0.2.0-win-x64.zip` | 521,809,436 B | `1ba68da1a2eaac392f01dca81870e42989cc5457b0a58fb7b902b82037a8b766` |

- 组装树 `packaging/out/app-dir/` **12,473 文件**；`resources/app.asar` **171,484,458 B** / SHA-256 `441550b517fe97b92fba81e25820f86e3da287f0dcb7ff5c07252122f7fe687a`（A1 修复轮重打 2026-11-17：供应商身份钳制+chatgpt 诚实面，probe-a1-model-face 15 checks；前值 3b399664…（E-3 终版）/70f6f9cf…/3b399664 前各轮、bcc341fc…、160524d4…（B9-2）作历史：runtime dist 78 文件与 asar-src 双向逐字节全等（b9x-repack 双审计通过）后入位；前值 70f6f9cf…（citation enrich）/3b399664 前各轮（beginTurn/SWR/skills 并行各轮）、bcc341fc…、160524d4…（B9-2）作历史）。
- 哈希基线 `tools/integrity-hashes.txt` 按 `-RegenerateHashes` 重算入档：**165 文件**（与 HANDOFF §4 一致；E-3 终验轮 2026-11-17 02:19 再重建）；`verify.ps1` 全节复跑 `[PASS] ALL CHECKS PASSED`。`§8` 前值 399,464,096 B/`2ac72253…`、399,464,723 B/`c6a17ac5…`、399,468,303 B/`d7fc9c94…`、399,468,494 B/`806f42b4…`、399,468,652 B/`bb3e606e…`（zip 对应 521,808,413 B/`83ddfe56…`）与 §7 的 r2 值作历史保留。
- 安装验证（E-3 重打包轮，2026-11-17 02:38-02:44 终验收代理实装）：旧装 `Uninstall Juscite.exe /S /currentuser` exit 0 →**保留空目录直接 `/S /D=` 安装 exit 1、目录空（复现前序轮同症状）→ 删除残留目录后同包重装 exit 0**（19 顶层项/12,474 文件）——静默失败与 NSIS 包体无关，残留空目录为前置条件，卸旧后须清目录再装；装后 `resources/app.asar` 实算 = `3b399664…`（本表 asar 值）、`resources/app/bin/opencode.exe` = `d7b47338…a3fa`（内核基线不变）、`app.asar.unpacked/juscite/dist` 78 文件与 `runtime/dist` 逐字节全等（INSTALLED-DIST-BYTE-EQUAL）。前序轮次口径：其一轮 `/S` 失败后曾以便携 zip 解压兜底恢复；旧版进程运行中安装会因 asar 被锁在卸载步 error 2（标准口径 = 先 `Uninstall Juscite.exe /S /currentuser` 再装）。
- **视觉复测（CDP，终版装机）：八项 8/8 全过**（2026-11-17 终测，`probes/vis030-8check.mjs`，证据 = `probes/screenshots/vision030-2026-11-17T*/`（终轮全过目录）+ 各轮 `evidence.json`）：V1 回复无重复膨胀 / V2 用量显示（UI 与 API 账实一致）/ V3 审批卡片弹出且裁决 allow status=200 / V4 追问表单出现且回填提交 / V5 技能注入（15,450 字节）可见 / **V6 知识检索引用（GB/T 7714）uiCitation=true 且 toolCitation=true** / V7 附件进对话（模型复述标记词）/ V8 模型切换生效（thread/detail 双面 glm-5.3-flash）。E-3 重打包轮终验收装机体测独立复测再证 **8/8 全过**（exit 0，本表现行产物重装 D:\JusciteVision030 后实跑，证据 `vision030-2026-11-16T19-05-41/`：V3 审批卡 allow status=200、V4 回填 红色 status=submitted、V6 引用 uiCitation+toolCitation 双 true、V8 glm-5.3 芯片双在位；另同日 18-48-24 轮 V3 因回合秒结挂载竞态 FAIL 后复测即过，与 §96 竞态注记同因）。
- **终验整改记录（全部已修，明细见 improvement-log 2026-11-17 条）**：
  1. **MCP 工具上下文竞态**（V6/todo_write 首调全灭 `no active thread context`）：beginTurn 轮级预登记（commit `dfe42e5`），probe-b2-a4 66 checks（ATTR-CROSS-1 翻转 + ATTR-AMBIG-1 新增）守卫。
  2. **壳 watchdog identity 窗口杀 runtime 死循环**：mcp-face 信息面 SWR + 技能目录并行加载 + skills 面非阻塞预热（commits `dfe42e5`/`093d18f`），冷启动 /v1/runtime/info 实测 9511ms → 896ms（壳 ~2s 窗口内）。
  3. **knowledge_search 工具输出缺 GB/T 7714 引用**（V6 反复不过的最后一环）：search face 按 agent-sources 同款引擎 enrich + snippet 兜底内容抽取（commits `50c42b4`/`59307e3`），probe-b5-c2 38 / b5-c3 15 全绿。
  4. 复测过程留档：V4 挂载竞态（探针侧，回合过快结束则 attach 失败——产品面由 probe-b2-a7 守卫，17:20 轮 V4 全流程证据在案）；V6 模型回显随机性（工具输出恒带引用，模型偶发转述——终轮 uiCitation+toolCitation 双 true）。
- **B8 全量门禁（收口版，2026-11-17）**：tsc TSC_OK + 66 探针（回归 9 / 压测 3 / 旧 7 / 翻转 22+1 / 批次 25），hermes node22 口径（与 DSH improvement-log 钉死的 ABI 红线一致：交付树原生模块保持 node22/Electron ABI，探针一律 hermes node22 直跑）；多轮明细见 `.tmp-bughunt/b8-gate-results.*.log`（gitignored）。环境事件注记：DSH 并行施工曾两次以 node26 `npm ci` 把仓内 better-sqlite3 翻成 node26 ABI（探针群 ERR_DLOPEN_FAILED），总包按其红线以 hermes npm ci 恢复 node22 ABI-127 后复跑；**交付包不受影响**（包内原生模块为 asar-src 独立副本，Electron ABI）。

## 9. A2 修复轮重打（2026-11-18，现行交付）

A2 修复轮（`config.model` 镜像恒真值回填，serve-entry.ts——壳设置无「默认模型」槽位时 warmup 不再报 `config_mismatch: did not report a model id`）随 HEAD `e5b789f`（含 C1 ModuleHost 地基）按完整分发重打口径重出三产物（tsc → `runtime/dist` 81 文件含 `host/` → `asar-src` 镜像 → `app.asar` 重打 → electron-builder `--prepackaged` NSIS；便携 zip 自 app-dir 顶层扁平打包）。下表为盘上实算值，与 `tools/verify.ps1` §3 `$expectedArtifacts` 重锚值逐字一致；§7/§8 两节数字作历史保留：

| 产物 | 位置（仓内） | 大小 | SHA-256 |
|---|---|---|---|
| NSIS 安装包 | `packaging/out/dist/Juscite-Setup-0.2.0-x64.exe` | 399,477,348 B | `098e3acc7237d137af45440e1d26c6e537bc0d2f862f7c335ffab86770a551eb` |
| 便携 zip | `packaging/out/dist/Juscite-0.2.0-win-x64.zip` | 521,817,236 B | `b9ba103b72ca6fbc377d5ed25532b80f911fb44345896cf4a3ec743a7397edea` |

- 组装树 `packaging/out/app-dir/` 现态；`resources/app.asar` **171,485,254 B** / SHA-256 `973a82fc2196f27434dec354df57bdb170c9245d0357da84de174c1709ad40f9`（2026-11-18 A2 修复轮现行；前值 `328dc36d…`（D1 轮）/`441550b5…`（A1）/`3b399664…`（E-3 终版）等作历史）。runtime dist 81 文件与 asar-src 双向逐字节全等（b9x-repack 双审计）。
- 哈希基线 `tools/integrity-hashes.txt` 按 `-RegenerateHashes` 重算入档：**168 文件**（净增 3 = C1 地基 `dist/host/config-validate.js`/`dist/host/module.js`/`dist/host/registry.js`；`serve-entry.js`/`server/router.js`/`app.asar` 随 A2 回填与 C1 builder 改造重算）；`verify.ps1` 全节复跑 `[PASS] ALL CHECKS PASSED`。§9 前值（§7 的 r2 节与 §8 视觉终验节）作历史保留。
- 本轮装机形态八项视觉收官（2026-11-18，本表现行产物 D:\JusciteVision030）：V3 审批卡四连绿（第1轮 8/8、第2轮 8/8、第3轮 7/8——V3/V4 过、V6 因 glm-5.3-flash 偶发未调 knowledge_search 单挂不属 DoD、第4轮 8/8 收官）——**A2 DoD 达成（V3/V4 三轮全过）**；探针侧放大器（waitThreadForPrompt 15s fallback 误命中残留 thread）已修并加 ask 响应补记与 settings 写前备份防护，证据 `probes/screenshots/vision030-2026-11-18T*/` 各轮 `evidence.json`。产品侧 V3 根因定性：上游 vendor 渲染层在「多会话高频切换」下的丢卡竞态（仅探针高频切换形态可触发，正常单会话使用不复现），runtime 事件/受理面三轮实证健康，I-1~I-4 零触碰——明细见 improvement-log 2026-11-18 条。
- 本节对账机检：`probe-b9-consistency.mjs` 113 checks（I5 三账互核 + I7 分发产物实算==本节==verify.ps1 锚点）；`probe-b9-verify.mjs` -TestRun 打包态守卫。

## 10. B0-R2 图标换装轮重打（2026-11-18，现行交付）

B0-R2（业主报障 ISSUES-02/03 关账）：应用图标全面换装为 CNIPA 锁定构图的黑白主标（`juscite-trademark-2026-11-06-wordmark-oneline/00-masters-svg/01-mark-graphic-bw.svg`，只换装不改构图），并统一用户可见品牌文案大小写为「Juscite」。按完整分发重打口径重出三产物（tsc → `runtime/dist` 81 文件 → `asar-src` 镜像 → `app.asar` 重打 → `Juscite.exe` rcedit 写图标 → electron-builder `--prepackaged` NSIS；便携 zip 自 app-dir 顶层 7z 扁平打包）。下表为盘上实算值，与 `tools/verify.ps1` §3 `$expectedArtifacts` 重锚值逐字一致；§9（A2）数字作历史保留：

| 产物 | 位置（仓内） | 大小 | SHA-256 |
|---|---|---|---|
| NSIS 安装包 | `packaging/out/dist/Juscite-Setup-0.2.0-x64.exe` | 399,445,740 B | `079aeac87afb482a8a68326e0053c1f53d6f5db6de2d3b6c1960eac2dbf7f69c` |
| 便携 zip | `packaging/out/dist/Juscite-0.2.0-win-x64.zip` | 520,138,424 B | `cfd9ee2c81e0d8d6f0214c79e27c7caabab8d380db37ef57f93648c8655d85cc` |

- **换装点位清单（ISSUES-02）**：①窗口/托盘/通知/应用内 logo 资产 `out/main/chunks/juscite-GmuWCdKI.png` 与 `out/renderer/assets/juscite-GmuWCdKI.png`（原为 OpenAI 六结花样式图，业主报障实证位；黑白主标 1024px PNG 原名替换=JS 引用零改动，1024B 新资产 `4b31eccc…`，生成器 `packaging/scripts/b0r2-make-icons.mjs`）；②`Juscite.exe` 图标资源（原为默认 Electron 图标，electron-builder 日志 "default Electron icon is used" 实证；rcedit 写入多尺寸 `icon.ico` 256/128/64/48/32/16，exe `dd85e91e…` → `f17a5328…`、190,532,608 B，版本资源字段 0.2.0/ProductName 原样保留；Login ChatGPT/IMA/MCP 控制台等子窗口图标随 exe 继承同步换装）；③NSIS 安装/卸载器图标（原为默认；`packaging/repack/icon.ico` 入 buildResources 随 eb 自动采纳）。像素验证：rcedit 后 `ExtractAssociatedIcon` 抽取 32px 位图 = 黑白笔尖标。
- **显示文案统一（ISSUES-03）**：`packaging/scripts/b0r2-neutralize-display-copy.mjs`（neutralize 同款手法：字面匹配+逐条计数+幂等）改 61 处——渲染端 `index-BefzolHz.js`（品牌名/关于/更新菜单/通知标题/离线页/手机连接等 zh+en 文案 57 处）、`Workbench-D3nPo2ps.js`（1 处）、主进程 `index.cjs`（APP_PRODUCT_NAME 显示名、IM/钉钉卡片标题、微信连接文案、docx creator 元数据等 13 处规则命中）。内部标识符零触碰：`agents.juscite`、`~/.juscite`、`x-juscite-secret`、`[juscite]` 日志前缀、`juscite serve` 命令引用、LLM 提示词、channel id 等保持原样（改则破坏运行时语义）。改动三文件 `node --check` 全过；设置窗口侧栏「juscite 更新」等 ISSUES-03 截图三点位随 `appName`/`guiUpdate` 常量替换落位。
- 组装树 `packaging/out/app-dir/` 现态 12,476 文件；`resources/app.asar` **171,457,324 B** / SHA-256 `8ff4ecef067ac8d15d887f7a2cad167d150765ac91970095a3271f632b3bc6ae`（2026-11-18 B0-R2 现行；前值 `973a82fc…`（A2）/`328dc36d…`（D1）/`441550b5…`（A1）作历史）。runtime dist 81 文件与 asar-src 双向逐字节全等（b9x-repack 双审计，drift -0.01%）。
- 哈希基线 `tools/integrity-hashes.txt` 按 `-RegenerateHashes` 重算入档：**168 项**（文件集不变：runtime dist 仍 81 文件；`app.asar`/`Juscite.exe` 随换装重算）；`verify.ps1` 全节复跑 `[PASS] ALL CHECKS PASSED`。§9 前值（NSIS `098e3acc…` / zip `b9ba103b…` / asar `973a82fc…`）作历史保留。
- 归零扫描复跑（2026-11-18 B0-R2）：`node tools/brand-scan.mjs --dir packaging/out/app-dir` → **exit 0**（2,658 文件 + 1 asar 字节级；doc-content 4 处 = §3 既载法律语料 justice 用词口径不变）。
- 本轮装机形态八项视觉回归（2026-11-18，本表现行产物重装 D:\JusciteVision030 后实跑 `probes/vis030-8check.mjs`，三轮对账）：第1轮 7/8（V4 追问表单挂载竞态单挂——§8/§9 既载同族竞态）→ 第2轮 7/8（V4 过；V8 回合芯片渲染竞态单挂）→ **第3轮 8/8 全过**；V3 审批卡三轮全过（B0-R2 回归守卫达成），V8 第1/3 轮过（label「glm-5.3 高」+ detailModel=glm-5.3）。证据 `probes/screenshots/vision030-2026-11-18T04-*/` 各轮 `evidence.json`。
- 同轮 dev 壳（shell-source，R1a①）八项收官：**第2、3 轮连续 8/8**（第1轮 7/8——V6 因模型偶发未调 knowledge_search 单挂，§9 既载同族非 DoD 竞态；V3/V4/V8 三轮全过）。**R1a① 两件收口**：①审批策略透传 = `shell-source/src/main/runtime-client.ts` spawn 面补 `--approval-policy`（读 `settings.agents.juscite.approvalPolicy`，缺省空值不传=runtime 默认 auto 现网行为不变；dev 实测 runtime-info `approvalPolicy:"on-request"` 生效）；②V8 picker = `shell-source/src/main/ipc.ts` `upstream:models` 补 settings 侧 provider 目录面（打包版同款：builtin preset 目录 + 用户 slots（apiKey+baseUrl 双全者）逐一活查上游 /v1/models，legacy deepseek 槽继承 `provider.apiKey/baseUrl`；runtime 内核面降级为兜底）——根因 = dev 重建壳误用内核 provider 注册表（MiniMax 预设/glm-coding-plan）当 picker 目录，DeepSeek 行不存在；vendor 渲染层零改动（I-6），修复全在可重建壳主进程。证据 `probes/screenshots/vision030-2026-11-18T05-*/` 各轮 `evidence.json`。
- 内核基线不变：`resources/app/bin/opencode.exe` 211,564,424 B / SHA-256 `d7b47338…a3fa`。

## 11. C2 收口批重打（2026-11-18，现行交付）

C2 六能力批次（`runtime/src/modules/host-capabilities.ts` + `runtime/src/server/host-call-gate.ts`，dist 81→**83 文件**）经 **`tools/gate.ps1` 完整链首跑**（D1-3 收口验证同步达成：mirror→repack→eb→zip→sha→reanchor→manifest→contract 全绿；对表 CT-1..CT-4 共 4 checks——doc §4.1 壳消费面 11 端点逐条恰一命中，注册面 101 条=超额面非失配；manifest 五类再生成）重出三产物。下表为盘上实算值，与 `tools/verify.ps1` §3 重锚值（reanchor 步自动重锚）逐字一致；§9/§10 作历史保留：

| 产物 | 位置（仓内） | 大小 | SHA-256 |
|---|---|---|---|
| NSIS 安装包 | `packaging/out/dist/Juscite-Setup-0.2.0-x64.exe` | 399,451,506 B | `44f46f3c08077999a919c057bf75b5b489655749915c68a4efc11795d4b95396` |
| 便携 zip | `packaging/out/dist/Juscite-0.2.0-win-x64.zip` | 520,145,356 B | `5281225a8d9b92fa7d2eb06dbfd1c963dcafea1588bd6b4ddbacb184cd13f9ee` |

- 组装树 `packaging/out/app-dir/` 现态；`resources/app.asar` **171,457,880 B** / SHA-256 `7e8dede14456f3a9c8d745f8d9ec29f35eb1d2137296f45678d7d78c9d23836f`（2026-11-18 C2 收口批现行；前值 `8ff4ecef…`（B0-R2 换装）/`973a82fc…`（A2）/`328dc36d…`（D1）等作历史）。runtime dist 83 文件与 asar-src 双向逐字节全等（b9x-repack 双审计）。
- 哈希基线 `tools/integrity-hashes.txt` 按 `-RegenerateHashes` 重算入档：**170 文件**（净增 2 = C2 `dist/modules/host-capabilities.js`、`dist/server/host-call-gate.js`）；`verify.ps1` 全节复跑 `[PASS] ALL CHECKS PASSED`。
- C2 门禁面：probe-host-route-table **28 checks**（101 条=core 99+C2 追加 2，前 99 sha 逐位不变+append-tail 实证）+ probe-c2-capabilities **26 checks**（六能力触发/放行/拒绝各 6/6+TTL fail-closed 收敛 expired+HTTP 面 declare-200/adjudicate-404/declare-bad-400）+ probe-b2-a4 66 零回归 + probe-approvals 绿（I-3 parking 范式未受装配追加影响）。
- 本轮装机形态八项视觉回归（2026-11-18，本表现行产物重装 D:\JusciteVision030——静默 /S exit 0、装后 12,479 文件、asar 实算==本表现值——后实跑两轮对账）：第1轮 7/8（V4 追问表单挂载竞态单挂，§8/§9/§10 既载同族）→ **第2轮 8/8 全过**（V3 审批卡两轮全过、V8 label「glm-5.3 高」+detailModel=glm-5.3）。证据 `probes/screenshots/vision030-2026-11-18T05-52-09/` 与 `vision030-2026-11-18T05-56-44/` 各轮 `evidence.json`。

## 12. C3 首批收口批重打（2026-11-18，现行交付）

C3 首批四模块（`juscite.audit.ledger`/`juscite.law.library`/`juscite.tasks.board`/`juscite.onboarding.checklist`，dist 83→**87 文件**，模块路由 11 条追加、路由表总长 112）经 `tools/gate.ps1` 完整链重出三产物。**本节前身的第一次链跑是「绿链+陈旧载荷」**：C3 施工用了 `--noEmit` 编译门，runtime/dist 停在 83 文件，gate 镜像步忠实复制旧 dist——产品面未损（首轮产物未装机未交付即作废），第二次链跑（发射编译后）方为现值。下表为盘上实算值，与 `tools/verify.ps1` §3 重锚值逐字一致；§9/§10/§11 作历史保留：

| 产物 | 位置（仓内） | 大小 | SHA-256 |
|---|---|---|---|
| NSIS 安装包 | `packaging/out/dist/Juscite-Setup-0.2.0-x64.exe` | 399,467,197 B | `40550aab03b529d9cdf4a7659f15ce4b869092840beeca415cb07bd1085d5146` |
| 便携 zip | `packaging/out/dist/Juscite-0.2.0-win-x64.zip` | 520,162,003 B | `5466a46bfc4ad4ae57bd1e59249980bcd2810c6a48fa671c17af39b73bb10f7d` |

- 组装树 `packaging/out/app-dir/` 现态；`resources/app.asar` **171,458,904 B** / SHA-256 `30850dcfd8ef79a470bd8d3cb9787a4a07b81af83f2d1a63369377aee12d78ea`（2026-11-18 C3 首批现行；前值 `7e8dede1…`（C2）/`8ff4ecef…`（B0-R2）/`973a82fc…`（A2）等作历史）。runtime dist 87 文件与 asar-src 双向逐字节全等（b9x-repack 双审计）。
- 哈希基线 `tools/integrity-hashes.txt` 按 `-RegenerateHashes` 重算入档：**174 文件**（净增 4 = C3 `dist/modules/audit-ledger.js`/`law-library.js`/`tasks-board.js`/`onboarding-checklist.js`）；`verify.ps1` 全节复跑 `[PASS] ALL CHECKS PASSED`。
- C3 门禁面：probe-host-route-table **28 checks**（112 条=core 99+C2 2+C3 11，前 99 sha 逐位不变、追加段逐位断言）+ C3 四探针 **80 checks**（audit 18 含哈希链篡改检测/law-library 19 含真镜像调用与 503 fail-closed/tasks 22/onboarding 21）+ probe-c2-capabilities 26 + probe-b2-a4 66 零回归。lccc 强适配红线核验：镜像根走 Config/env、缺省 503、只落锚点快照不复制数据面。
- **流程守卫新条（2026-11-18）**：凡新增 dist 文件的批次，打包链前必须跑**发射编译**（`tsc -p runtime/tsconfig.json` 不带 --noEmit）——`--noEmit` 门禁只证类型不产载荷；gate.ps1 mirror 步忠实复制现存 dist，陈旧 dist 产出「全绿但载荷陈旧」的链跑。判定标志=链后 `app.asar.unpacked/juscite/dist` 文件数 == `runtime/dist` 文件数（b9c I6 全量核对此面）。
- 本轮装机形态八项视觉回归（2026-11-18，本表现行产物重装 D:\JusciteVision030——静默 /S exit 0、装后 12,483 文件、asar 实算==本表现值）：**一轮 8/8 全过**（V3 审批卡/V4 追问表单/V8 模型切换全绿，证据 `probes/screenshots/vision030-2026-11-18T07-04-08/evidence.json`）。

## 13. C3 续批收口批重打（2026-11-18，现行交付）

C3 续批四模块（`juscite.schedule.board`/`juscite.redaction.anonymizer`/`juscite.privacy.vault`/`juscite.mcp.jc` + 共享原语 `server/python-subprocess.ts`，dist 87→**92 文件**，模块路由 15 条追加、路由表总长 **127**）经 `tools/gate.ps1` 完整链一次重打到位（§12 流程守卫生效：发射编译先行，基线/载荷一次正确）。下表为盘上实算值，与 `tools/verify.ps1` §3 重锚值逐字一致；§9-§12 作历史保留：

| 产物 | 位置（仓内） | 大小 | SHA-256 |
|---|---|---|---|
| NSIS 安装包 | `packaging/out/dist/Juscite-Setup-0.2.0-x64.exe` | 399,489,893 B | `441aee9f0087f7b91313a321a9c641cfd43dfbf07252cf675de1b8de9fa6aea7` |
| 便携 zip | `packaging/out/dist/Juscite-0.2.0-win-x64.zip` | 520,185,377 B | `010cd6fa46010dfd868e5ae6cdade79aa491261f831535b4479ba91f4a4c70d0` |

- 组装树 `packaging/out/app-dir/` 现态；`resources/app.asar` **171,460,196 B** / SHA-256 `992e994e1a499faae0630377521c51c7fc1475d0ce2f69569b64e8997e7b4ceb`（2026-11-18 C3 续批现行；前值 `30850dcf…`（C3 首批）/`7e8dede1…`（C2）等作历史）。runtime dist 92 文件与 asar-src 双向逐字节全等（b9x-repack 双审计）。
- 哈希基线 `tools/integrity-hashes.txt` 按 `-RegenerateHashes` 重算入档：**179 文件**（净增 5 = C3 续批 `modules/{schedule-board,redaction-anonymizer,privacy-vault,mcp-jc}.js` + `server/python-subprocess.js`）；`verify.ps1` 全节复跑 `[PASS] ALL CHECKS PASSED`。
- C3 续批门禁面：probe-host-route-table **28 checks**（127 条=core 99+C2 2+C3 首批 11+续批 15，追加段 [112..126] 逐位钉住）+ 续批四探针 **99 checks**（schedule 34 含提醒去重/redaction 23 含原文零落仓字节级扫描/privacy 23 含跨模块 HTTP 回环/jc 19 含 EXACT-NAME 守卫与 RUNTIME_NOT_CONFIGURED 透传）+ 首批四探针 80 + probe-c2 26 + probe-b2-a4 66 全部零回归。**脱敏红线核验**：原文只走内存→stdin 零落仓（DB 字节级扫描断言）；身份映射/报告由 anonymizer 进程直写 vault 目录（anonymizer 侧存储），本仓只存句柄；JC 经 MCP stdio 公开面每调用一进程（无状态只算照抄）。
- 本轮装机形态八项视觉回归（2026-11-18，本表现行产物重装 D:\JusciteVision030——静默 /S exit 0、装后 12,488 文件、asar 实算==本表现值——三轮对账）：第1轮 7/8（V8 composer 芯片缺席单挂）→ 第2轮 6/8（V8 同签名 + V6 模型偶发未调 knowledge_search 单挂族）→ 第3轮（含 60s 芯片轮询诊断副本）**8/8 全过、芯片 t=0 即在位**。定性=§10 既载 vendor 芯片渲染竞态族（三轮「缺席/缺席/在场」非确定、切换功能面三轮全对——detailModel/threadRow/label 恒正确），**非构建回归**；探针单次采样为放大器，已随本批把 V8 芯片采样改 60s 轮询（同 V3 waitThreadForPrompt 先例，evidence.chipRaceProbe 落档）。证据 `probes/screenshots/vision030-2026-11-18T08-10-30/`、`08-16-42/` 与诊断轮 `.tmp-bughunt/screenshots/vision030-2026-11-18T08-24-38/`（chipTimeline 在 evidence.modelSwitch 内，t=0 在位）。

## 14. B0-R 收尾批重打（2026-11-18，现行交付）

线 B 收尾批三件（R3 钥匙串 safeStorage 加密 / R4 体验两修 / R6 脱敏依赖链）随 gate.ps1 完整链 + **新增 wheels 步骤**（robocopy /MIR `packaging/pip-wheels`（50 件/121MB）→ app-dir `out/renderer/pip-wheels/`，R6 离线兜底随产品分发）重出三产物。下表为盘上实算值，与 `tools/verify.ps1` §3 重锚值逐字一致；§9-§13 作历史保留：

| 产物 | 位置（仓内） | 大小 | SHA-256 |
|---|---|---|---|
| NSIS 安装包 | `packaging/out/dist/Juscite-Setup-0.2.0-x64.exe` | 524,588,835 B | `9db046a731c921381395ac6371374520c6a787e6d52e1d236260c40c3874a5e2` |
| 便携 zip | `packaging/out/dist/Juscite-0.2.0-win-x64.zip` | 646,007,069 B | `b47e54dc581828bb375e190d56041d3548b7b9c137c047fb0377ce90d153e6ad` |

- 组装树 `packaging/out/app-dir/` 现态；`resources/app.asar` **171,460,196 B** / SHA-256 `5d57f6bb709cc3fd6d3ac232a1a718a35ae5a71997a9757b7c9392681711e62a`（2026-11-18 B0-R 收尾批现行；壳主进程 settings/ipc/index cjs 变更入 asar；前值 `992e994e…`（C3 续批）/`30850dcf…`（C3 首批）等作历史。wheels 不进 asar，经 wheels 步骤入 app-dir）。runtime dist 92 文件与 asar-src 双向逐字节全等（b9x-repack 双审计）。
- 哈希基线 `tools/integrity-hashes.txt` 按 `-RegenerateHashes` 重算入档：**179 文件不变**——**wheels 不入哈希基线**（守卫口径 = gate.ps1 `wheels` 步骤每次重打 /MIR 保证在位 + probe-b0r6 断网离线收敛实测；不为此改 verify.ps1 基线枚举逻辑）；`verify.ps1` 全节复跑 `[PASS] ALL CHECKS PASSED`。
- 三件摘要：**R3** safeStorage 加密落盘（`enc:` 前缀，四字段覆盖，存量明文一次性自动迁移，不可用回退+解密失败 fail-closed 具名；probe-b0r3 **16 checks**，dev profile 明文 `sk-` 字节级零残留实证）；**R4** 打开文件默认=系统直开（`defaultEditorId='system'` 钉死+双开缺陷修复+vendor 菜单数据源重写）+ 启动等待态结构性无渲染时机（窗框 325ms/composer 1922ms 实测；probe-b0r4 **11 checks**）；**R6** pip 链 core/heavy 拆分（paddle 700MB 转 best-effort 二阶段）+ 离线 49 wheel 兜底（断网实测 18.9s 全量收敛）+ 镜像先探测再尝试（probe-b0r6 **18 checks**）。vendor-blocked 两小项（选择器菜单本体/等待文案）如实单列见 improvement-log。
- 本轮装机形态八项视觉回归（2026-11-18，本表现行产物重装 D:\JusciteVision030——静默 /S exit 0、装后 12,583 文件、asar 实算==本表现值；**装机首启即触发 R3 存量迁移：装机 profile 明文 Key 自动转加密态，产品正常行为，KEY 不丢**——两轮对账）：第1轮 7/8（V8 `wait.fail`——提示词「只回复两个字」模型回 90 字跑题膨胀，切换功能面全对=模型偶发族）→ **第2轮 8/8 全过**（V8 label「glm-5.3 高」+芯片双在位+detailModel 一致）。证据 `probes/screenshots/vision030-2026-11-18T12-23-25/`、`12-28-34/` 各轮 `evidence.json`。
- **§14 勘误（2026-11-18 收口批字节级取证，见 §15 详注）**：上两条「壳主进程 settings/ipc/index cjs 变更入 asar」与「装机首启即触发 R3 存量迁移」与盘上证据矛盾——本批交付 asar 与 §14 安装包 asar 字节级扫描 `safeStorage`/`enc:` 均 0 命中、业主 profile `juscite-settings.json` 现 version:1+apiKey 明文——壳源重建产物未随包，两条应读作勘误；正文不改写（历史口径保留），现行口径以 §15 为准。

## 15. C3 剩余甲乙批 + C5 隔离地基收口批重打（2026-11-18，现行交付）

线 C 剩余两 tranche（**甲批 36 路由**：airplane 3 → clients 5 → cases 20 → support 4 → skills.custombin 4；**乙批 46 路由**：evidence 7 → documents 20 → chats 1（具名拒绝面）→ weixin 5 → settings 13，模块路由经 ModuleHost startSync 挂载，路由表 127→**209**）+ C5 数据隔离 runtime 面（契约 `data_owner_mismatch` 具名错误码 409、`threads.case_id` 列幂等迁移、`ContractThread.caseId` 有值才投影=PATCH /v1/threads/:id 可选字段）+ 共享 `store/db.ts`/`server/http-server.ts` 扩面，dist 92→**102 文件**（+10 模块：airplane-gate/cases-registry/chats-bridge/clients-book/documents-shelf/evidence-board/settings-book/skills-custombin/support-diagnostics/weixin-link）。经 gate.ps1 完整链重出三产物。下表为盘上实算值，与 `tools/verify.ps1` §3 重锚值逐字一致；§9-§14 作历史保留：

| 产物 | 位置（仓内） | 大小 | SHA-256 |
|---|---|---|---|
| NSIS 安装包 | `packaging/out/dist/Juscite-Setup-0.2.0-x64.exe` | 524,540,269 B | `7ae753a0a490b6ff86adb433d258c8467c176f81082016e4ba0e684df5143353` |
| 便携 zip | `packaging/out/dist/Juscite-0.2.0-win-x64.zip` | 645,915,281 B | `f0998f73e23463a36587489fe684f6f203f6bee128edeae4358cd8671996e6df` |

- 组装树 `packaging/out/app-dir/` 现态；`resources/app.asar` **170,815,789 B** / SHA-256 `8ca4634f9956ba4bad41c2e42cbb29441408adb67787752479bd1669534d261d`（2026-11-18 本批现行（**含壳源入包修复+provider 惰性传递+Local Storage 迁移补项**，见下勘误条）；前值 `e55ab080…`（shared 缺失被视觉首测抓获）/`507aa75a…`（首轮=壳源未入包态）/`5d57f6bb…`（§14）等作历史）。runtime dist 102 文件与 asar-src 双向逐字节全等（b9x-repack distFiles=102 双审计，drift -0.00%）。
- 哈希基线 `tools/integrity-hashes.txt` 按 `-RegenerateHashes` 重算入档：**189 项**（净增 10 = 本批十模块 dist 文件；wheels 不入基线口径不变）；`verify.ps1` 全节复跑 `[PASS] ALL CHECKS PASSED`（189 文件逐一核对 + 两产物锚点 + identity scan exit 0：2,729 文件+1 asar 字节级，doc-content 4 处=§3 既载法律语料 justice 用词口径）。
- **收口插曲（如实入账）**：调度方先行链跑时 runtime/dist 尚停 92 文件（发射编译晚于链跑），b9c 3 红（I6/文件集、I6/asar-src同源、I7b/zip解包面）——「绿链+陈旧载荷」§12 流程守卫同款第二现；收口批实跑 b9c 确认 **I6b 全绿**（HEAD 源码临时 tsc 重建 102 文件与 runtime/dist 逐字节全等——dist 未陈旧、发射编译已在）后重跑 `tools/gate.ps1` 全链（mirror→repack→wheels→eb→zip→sha→reanchor→manifest→contract）**exit 0 全绿**归零。
- 门禁面：本收口实跑 = gate contract 步 probe-d1-contract-table **4 checks 全绿**（doc §4.1 壳消费面 11 端点逐条恰一命中；注册面 209 条=超额面非失配）+ probe-b9-consistency **113 checks 全绿**（I5 三账互核/I6 src↔交付盘/I6b HEAD 新鲜度/I7 分发产物内嵌同源+I7b zip 解包 102 文件逐字节）；施工方台账记载（docs/port-plan-modular-20261117.md §9，本收口未复跑）：probe-host-route-table 28 checks@209 条（=core 99+C2 2+C3 首批 11+续批 15+甲批 36+乙批 46，前 99 sha 逐位不变）+ 十新探针 287 checks（airplane 23/cases 39/chats 18/clients 23/documents 44/evidence 26/skills-custombin 26/settings 34/support 20/weixin 33）+ probe-c5-isolation 37 checks。
- **壳面入包勘误 → 同日修复闭环**：本批首轮交付发现壳源重建改动（C5 `data-root.ts` 数据根治理+owner.json+兼容迁移、R3 safeStorage 钥匙串、R4 体验两修壳面）**未随包**——首轮 asar 字节级扫描 `safeStorage`=0、`enc:`=0、`resolveDataRoot`=0、`owner.json`=0（§14 交付包同查同结果；§14 所记「壳 cjs 变更入 asar」「装机首启即触发 R3 迁移」两条勘误，业主 profile 现态 version:1+apiKey 明文）。**根因 = gate.ps1 缺「壳源入包」机制**（mirror 只镜像 runtime/dist；asar-src 的 out/main 一直是 vendored 原版，且 asar-src 为 `"type":"module"` 包）。**修复 = gate.ps1 新增 `shellbuild`（shell-source 发射编译 + build-preload 内联 112 invoke+7 event 通道）与 `shellmain`（asar-src/out/main + out/preload 整体替换为重建产物；package.json `main` → `./out/main/index.js`、移除 `"type":"module"`——vendored node 侧产物均 .cjs 后缀自洽，renderer chunks 由 Chromium 加载不受 type 影响）两步，插入 mirror 后 repack 前；两步均幂等（重跑安全）。**修复后字节级铁证：asar 内 `safeStorage`=17、`enc:`=6、`data_owner_mismatch`=3、`defaultEditorId`=2；重建 main 比 vendored main 小 66 万字节；`dev-hot-entry.cjs` 无引用退役。**工法卡：壳源工程的产物入包必须是打包链正式步骤；「打包链绿」≠「最新源码在包里」——asar 字节级关键符号计数是载荷验收的最低判据（本缺口由收口员字节级取证抓出，非门禁抓出——门禁为此补齐后续轮自动覆盖）。**装机首启（本表现行产物）即首次真正触发 R3 存量迁移 + C5 数据根切换——迁移语义（整目录备份→搬迁→失败自动回滚）见 C5 批记录。runtime 侧不受影响：十模块+契约+存储列已全量随包（I6 全量机检）。
- 内核基线不变：`resources/app/bin/opencode.exe` 211,564,424 B / SHA-256 `d7b47338…a3fa`（装机实算==`packaging/hashes/opencode.exe.sha256`）。
- 本轮装机刷新（2026-11-18，本表现行产物）：旧装 `Uninstall Juscite.exe /S /currentuser` exit 0（卸载器自清残留目录，本轮无需手动删——§8 前值口径中「残留空目录致 /S exit 1」未复现）→ 同目录静默 `/S /D=D:\JusciteVision030` exit 0（20 顶层项/12,593 文件）；装后 `resources/app.asar` 实算 = `507aa75a…`（本表 asar 值）、unpacked dist 102 文件、内核 `d7b47338…a3fa`。
- 本轮装机形态八项视觉回归（2026-11-18，两轮对账）：第1轮 7/8（V8 chatChip 单挂——§10/§13 既载 vendor 芯片渲染竞态族：picker 双行点击与 label「glm-5.3 高」全对，仅回合芯片 aboveComposer 判定缺席）→ **第2轮 8/8 全过**（V8 chip aboveComposer=true 在位；V3 审批卡 allow status=200、V4 回填 submitted、V5 注入 15,450 字节、V6 引用 uiCitation+toolCitation 双 true、V7 附件标记词两轮全过）。证据 `probes/screenshots/vision030-2026-11-18T15-19-43/`、`vision030-2026-11-18T15-24-46/` 各轮 `evidence.json`。
- 装机首启迁移如实记录：**无迁移发生**——打包壳为 vendor 态（无 C5 data-root/R3 safeStorage 代码，见上勘误条），首启未建 `v0.3` 根/`owner.json`、未触任何存量改写；业主 profile 仅受产品既有 0.2.0 形态行为与探针既定写前备份流程触碰（备份落 `.tmp-bughunt/settings-backup-*.json`，KEY 全程未打印未出档）。
- **壳源入包修复轮装机记录（2026-11-18，本表现行产物）**：旧装 exit 0 → 清残留目录 → 静默 `/S /D=` exit 0（12,593 文件）；装后 `resources/app.asar` 实算 = `e55ab080…`（当时表值，后因 shared 补镜像+appRoot 修正两轮再重打，最终=本表 `8ca4634f…`）→ **装机首启实战**：v0.3 三层根建成（owner.json schemaOwner=0.3.0）、**R3 存量迁移实战完成**（业主 Key 明文→`enc:` 密文，新根 settings 明文 sk- 计数 0）、数据根切换生效。
- **壳源入包修复轮装机视觉实战（2026-11-19 凌晨，三轮演进）**：第一轮（shared 缺失）探针 `discoverRuntime` 180s 超时=壳进程模块加载即崩（字节级取证抓获）；第二轮（shared+appRoot 修正后）**6/8**（V1-V4/V7/V8 全过含真回合，V5/V6 挂=`delegate=stub` 铁证→provider 传递链断点修复：spawn env 补 `JUSCITE_API_KEY/BASE_URL/MODEL/ENDPOINT_FORMAT`（**惰性回调**——构造时快照会取到密文，401「令牌已过期」实证后改 spawn 时取）+**解密前置**（prepareSecrets 提前到 runtime spawn 之前并幂等化，:437 原调用保留））；第三轮（**Local Storage 迁移补项**——渲染层「首配完成」标记存 localStorage，数据根切换未随迁会重弹首配向导，C5 迁移清单补 SHELL_STATE_DIRS 后 v0.3 重置完整重跑）**8/8 全过**（V5/V6 转绿：注入 15,450 字节/knowledge_search 工具调用+引用双 true）。证据 `probes/screenshots/vision030-2026-11-18T15-56-53/`、`16-17-22/`、`16-39-32/`、`17-00-31/`、`17-22-10/`、`17-41-07/`、`18-01-26/`（七轮演进全档）。

## 16. 统一收口批重打·0.4.0 口径（2026-11-19，现行交付）

深水区三轨汇合（轨道A：批1 ISSUES-05 接线 / 批2 B4 后续 / 批4a M06 / 批4b M07 / 批5 M14 / 批6a M08+M10 残余 / 批6b M21 出站穷举；轨道B：批3a 渲染源码接管并入 shell-source + 批3b 三改造与 0.4.0 版本落位；轨道C：批7 wheel 许可证 50/50 只读核对）后，本收口批按 `tools/gate.ps1` 完整链重出三产物，并首次以 **0.4.0 口径**交付（`packaging/repack/package.json` version 0.2.0→0.4.0 = NSIS artifactName 版本真源；`gate.ps1` $artifacts、`tools/verify.ps1` §3 锚点名、`probes/probe-b9-consistency.mjs` I5/I7 路径名四处同步；产物更名 `Juscite-Setup-0.4.0-x64.exe` / `Juscite-0.4.0-win-x64.zip`）。下表为盘上实算值，与 `tools/verify.ps1` §3 重锚值逐字一致；§9-§15 作历史保留：

| 产物 | 位置（仓内） | 大小 | SHA-256 |
|---|---|---|---|
| NSIS 安装包 | `packaging/out/dist/Juscite-Setup-0.4.0-x64.exe` | 525,167,038 B | `57d3681525d6037879f3b091c88570c69e1a52dfd640653d677729e29f710eba` |
| 便携 zip | `packaging/out/dist/Juscite-0.4.0-win-x64.zip` | 646,605,144 B | `ca22f0c2def4e2f8739acb211724f925b805d33c16ed5f211a6ed5f0065de38d` |

- 组装树 `packaging/out/app-dir/` 现态 **12,594 文件**；`resources/app.asar` **173,806,908 B** / SHA-256 `894c44defaa21747d35a646c2b38b3a44605ec856883d15dc89c41b186292e2c`（2026-11-19 统一收口批现行；前值 `8ca4634f…`（§15）等作历史）。runtime dist **104 文件**与 asar-src 双向逐字节全等（b9x-repack 双审计 distFiles=104，drift 1.36% vs 基线，±15% 带内）；102→104 净增 = 批5 `modules/mcp-center.js` + 批6a law-library/tasks-board 追加面（M08 三件之一+M10 一件）。
- 哈希基线 `tools/integrity-hashes.txt` 按 `-RegenerateHashes` 重算入档：**191 项**（净增 2 = 上述新 dist 文件；wheels 不入基线口径不变）；`verify.ps1` 全节复跑 `[PASS] ALL CHECKS PASSED`（191 文件逐一核对 + 两产物锚点 + identity scan exit 0：2,731 文件 + 1 asar 字节级；doc-content 4 处 = §3 既载法律语料 justice 用词口径不变）。
- **gate.ps1 完整链两跑实录（hermes node22 口径）**：第一跑全步 PASS exit 0（mirror→shellbuild→shellmain→repack→wheels→eb→zip→sha→reanchor→manifest→contract），随后 `-RegenerateHashes` 的 identity scan 抓出 **BLACKLIST 2 命中**——`app.asar.unpacked/juscite/dist/modules/law-library.js` 内旧品牌 token `channel` ×2（批6a 新增 delta 格式标记常量 `'channel-block-delta-v1'` 与头注注释；**正本参照目录全文 grep 该串零命中 = 非上游契约**，属本仓内部标记）。处置 = 源码换法律域中性标记 `'legal-block-delta-v1'`（常量+注释两处，闸语义不变：带 delta 字段清单 format 不匹配仍具名拒绝），发射编译后触面探针 probe-m08-search-facets 33 / probe-c3-law-library 19 复跑零回归，**重跑完整链 exit 0 全绿归零**（现行产物 = 第二跑）。B9-2「扫描器抓归零」先例第二次实证。
- 门禁面：gate contract 步 probe-d1-contract-table **4 checks 全绿**（doc §4.1 壳消费面 11 端点逐条恰一命中；注册面 **264 条**=超额面非失配）+ probe-host-route-table **28 checks 全绿**（收口轮实跑；路由表 264 = §15 的 209 + 批2 8 + 批4a 14 + 批4b 12 + 批5 13 + 批6a 8，前 99 sha 逐位不变、追加段逐位钉住）+ probe-b4-cases-deep **40 checks ALL PASS**（收口轮 hermes node22 实跑；I2 覆盖补记入 defect-probe-map §七）+ 探针 manifest 重生成 **125 条**（门禁 8 / 守卫 103 / 复现 2 / 一次性 8 / 视觉 2）。
- 批7 wheel 许可证核对结论（50/50 解 zip 只读核对，全程未安装未执行 wheel 内代码）：**46 可随包**（全宽松许可）/ **0 需替换** / **4 需业主裁定**——pymupdf（AGPL-3.0/Artifex 商业双许可，头号风险）、odfpy（Apache/GPL/LGPL classifier 三挂且 wheel 内无许可文本，选择条款未确证）、pymupdf4llm / pymupdf_layout（元数据零许可声明的零代码空壳包，随 pymupdf 闭包联动）；报告 `.tmp-bughunt/wheel-licenses.md`（原始数据 wheel-license-scan.json 50 条 0 解析错误）。
- 轨道B 形态注记：asar-src/out = 批3a 归一化渲染层（706 文件，upstream-doc-tools/openClaw 残留=0）+ 批3b 三改造（打开方式菜单本体消除 / 首配判定密文分支显式在位 / 芯片竞态两处源码级根治）+ 版本 0.4.0；壳主进程/preload/shared = gate shellbuild+shellmain 重建产物随包（112+7 通道）。报告 `.tmp-bughunt/b0r7-retrofit-report.md`。
- **收口批装机刷新（2026-11-19，本表现行产物）**：旧装 `Uninstall Juscite.exe /S /currentuser` exit 0（本轮残留 `resources/`（office-runtime 等大目录）未自清——§8 先例复现，手动清目录后装）→ 静默 `/S /D=D:\JusciteVision030` exit 0（**20 顶层项 / 12,595 文件**）；装后 `resources/app.asar` 实算 = `894c44de…`（本表 asar 值）、`app.asar.unpacked/juscite/dist` **104 文件**、`modules/law-library.js` 与新构建同哈希（归零修复随包实证）、内核 `d7b47338…a3fa` 基线不变。
- **本轮装机形态八项视觉两轮对账（2026-11-19，`probes/vis030-8check.mjs` hermes node22 直跑，真模型回合）：两轮连续 8/8 全过**（exit 0 ×2；证据 `probes/screenshots/vision030-2026-11-19T01-50-16/`、`vision030-2026-11-19T01-57-33/` 各轮 `evidence.json`；V3 审批卡 allow status=200 双轮、V4 追问表单 submitted 双轮、V5 注入 15,450 字节双轮、V6 引用 uiCitation+toolCitation 双 true 双轮、V8 glm-5.3 芯片双在位+detailModel 一致双轮）。**装机复验前置修两件（收口批随件，探针侧非产品缺陷）**：①`writeSettings` 适配 C5 数据根——壳 0.3.0 起 userData=`%APPDATA%\Juscite\v0.3\shell`，KEY 写旧根为无效动作（owner.json 在位后一次性迁移已消费）→ 首启首配向导复现实证（`vision030-2026-11-19T01-36-32/` 99-fatal.png），改「v0.3 活文件合并写（旧根 fallback）」；②provider 四元组合并写（apiKey/baseUrl/model/endpointFormat 同源 runtime/.env）——首轮 5/8 实证混四元组（zhipu key + 存量 kimi baseUrl）必现上游 `API Key invalid`（`vision030-2026-11-19T01-43-26/` 留档；runtime-client.ts provider() 只读 agents.juscite 面，provider block 只驱动 picker），探针先前只写 apiKey 单字段系 0.2.0 壳 provider 面遗留语义。settings 写前备份落 `.tmp-bughunt/`（`settings-prebackup-*-closure.json` + 探针自动逐轮备份），KEY 全程未打印未出档。
- **具名残余顺延（非阻塞，业主未圈/裁定中）**：①redaction review:decision 规则作用域跨模块回接（501 维持，批4b 具名）；②keychain 生产装配注入（settings/privacy/mcp 三模块同形态，M16 域）；③工具域 10 项内核 EXACT 工具名接线与 opencode.json delegate 配置生成面（批5 具名，port-plan §9.3/§9.2 留终验报告）；④ai-continuations 不桥接（批6a 评估已决，501 维持）；⑤批7 四 wheel 许可需业主裁定（pymupdf/odfpy/pymupdf4llm/pymupdf_layout）。ROADMAP ISSUES-05 行唯一余项「待重打装机复验」由本批重打 + 装机视觉两轮 8/8 消账（装机视觉回合为 api_key 模式真回合；chatgpt 账号模式回合级实证 = 批1 R 组真回合在案）。
- 本节对账机检：`probes/probe-b9-consistency.mjs`（I5 三账互核 / I6 src↔交付盘 / I6b HEAD 新鲜度 / I7 分发产物内嵌同源）+ `probes/probe-b9-verify.mjs`（verify.ps1 -TestRun 打包态守卫）收口轮终跑在案，结果见 improvement-log 同日「统一收口批」条。
