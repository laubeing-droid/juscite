# 反重力 → Codex 收口交接单（2026-12-29）

> **交接口径**：本单只记录有实盘日志、提交 SHA 或 GitHub Actions 运行记录佐证的事实。不将探针通过数、重跑变绿或文档补齐等同于产品已可发布；所有 `ENV_LIMIT` / `NOT_RUN` / 开放票均按原口径保留，不改许可证、不洗史、不发新版本、不放宽验收门槛。

---

## 1. 仓库状态、分支与提交点验

### 1.1 远端 `origin/main` 实际提交链

- **仓库**：`https://github.com/laubeing-droid/juscite`（公开仓，默认分支 `main`）
- **接手基线**：`a7498fca`（2026-12-27 交接点）
- **主线推进**：`a7498fca..7fde0b33` 共 **82 个提交**（不含本交接单文档提交），全部直推 `origin/main`，零 `--no-verify`、零历史改写、提交作者统一为 `laubeing-droid <laubeing-droid@users.noreply.github.com>`，`core.hooksPath=tools/hooks`。
- **最近关键提交（新→旧）**：
  - `7fde0b33` — `fix(gates,verify): isolate b2-a4 Phase 1 plugins, prevent verify.ps1 LF->CRLF drift and fix failure accounting`（本次收口针对 Run `52513155993` 两处红灯的定向修复）
  - `74de0678` — `fix(tests): fix Windows test-harness cwd resolution and SQLite temp-dir cleanup`
  - `4d341101` — `chore(probes,docs): re-anchor probe-54/P07-W201/P13-W211, regenerate manifest, and record Wave 2 re-anchors`
  - `82a9404c` — `ci(win-gates): add #213 dev-pool guard and wire Bucket 2/3 probes`
  - `eb2b514b` — `fix(shell,probes): close #203 admitted-root registry, #215 boot flatMap/pageerror guards, #177 a11y parity, and P11-W208 8+1`
  - `26222cea` — `fix(plugins): close #208 #188 #187 and plugin-side #215/#177 items`
  - `55bcdbf4` / `5aa2b400` — `#224` 独立 `WINWORD.EXE` 预检 + 单实例 COM 编排 & Step 7 `$LASTEXITCODE` 重置
  - `3db763f8` / `abd3b88a` / `898eaf7a` — Wave 1 实质修复（`#212 #217 #218 #219 #220 #221 #223 #225 #227 #228 #229 #230`）
  - `06031882` — `docs/client/vendor` 287 MB 去重与 NSIS 静默卸载前置

### 1.2 本地 / 云端未提交与临时产物点验

- **工作树**：本交接单提交推送后，仓内工作树干净（0 未跟踪文件、0 未提交改动、无多余 git worktree，受限目录 `doc-worker` / `workspace-sync` / `acl-matrix` / `transport-core` / `device-sync` / `ooxml-redline` 全程零接触）。
- **云端历史本地分支**：云端 VM 内仍留有 29 条施工期间的本地特性分支（`feat/*`、`fix/*`、`opt/*`），逐条经 `git cherry origin/main <branch>` 与提交主题核对，**0 条存在未合入代码**（全部改动已合入 `origin/main`）；未执行批量删分支，工作树可随时恢复。
- **仓外云端产物（不入仓）**：云端环境脚本 `env-setup.sh`、会话缓存工具链（Node 26、Playwright/Chromium、Linux Electron 45、pwsh 7）及 4 份过程报告 artifact（瘦身战报、Windows 环境侦察、环境自检、发版检查单）。下载用于排障的 `/tmp/run-52513155993` 临时目录在收口前已清理。

---

## 2. 本轮修改文件与对应票台账

### 2.1 收口红灯修复提交（`7fde0b33`）改动清单

| 文件 | 改动内容 | 对应问题 |
|---|---|---|
| `.gitattributes` | 为 `plugins/dsh-engine/**` 与 `runtime/dsh-shims/**` 增加 `-text`（对齐既有 `packaging/assets-src/** -text`） | Run `52513155993` `verify.ps1 baseline` 中 3,264 个纯 `LF→CRLF` 误漂移 |
| `tools/verify.ps1` | 保留 UTF-8 BOM；修正 Section 2 计数口径（改为 `$missing` 缺失 + `$mismatched` 哈希不符 + `$unexpected` 新增未入账三项分账，分母改为 `$total baseline ($checked hashed)`）；保留完整性校验且**未改写** `tools/integrity-hashes.txt` | Run `52513155993` 误报 `7485 hash failures of 6921` 且漏报新增文件 |
| `probes/probe-b2-a4-threadops.mjs` | Phase 1 传入临时空 `JUSCITE_PLUGINS_MANIFEST` 隔离 9 域插件后台冷加载（`finally` 清理）；`waitTurnDone` 8s→15s 且超时显式抛错；`GOAL-10`/`TODO-10`/`CMP-5` `collectSse` 5s→15s；**66 条断言零删减、零放宽** | Run `52513155993` `gates-five` `b2-a4-threadops` 2/66 偶发失败（24s） |
| `tools/gates-five.mjs` | 失败日志改为 `formatFailureOutput()`（保留最多 40 行 `FAIL|ERROR|AssertionError|TypeError|ReferenceError` + 末尾 1,500 字符），替代原 `.slice(-900)` | Run `52513155993` 截断吞掉 2 条具体失败断言 ID |
| `docs/handover/20261227/改尺子清单-20261227.md` | 增补第 14 节记录上述探针隔离与失败诊断改动及保留不变量 | 探针重锚台账留痕 |

### 2.2 GitHub Issues 关票与未关票盘点

- **本轮已实质关闭（45 张）**：
  - 前置卫生：`#186`（2026-12-27）
  - 批 1 + Wave 1 + Wave 2（2026-12-29，44 张）：`#177`、`#185`、`#187`、`#188`、`#191`–`#223`、`#225`–`#231`。每张均已补齐代码修复、对应探针/单测与证据评论后关闭。
- **当前仍 OPEN（9 张，严禁强关，留交 Codex / 业主）**：
  - **真机 / 外部交付阻塞（2 张）**：
    - `#165`（NSIS 干净安装与同版覆盖已在 CI 通过，但**真 `N-1 → N` 同用户升级**尚无上一版安装包，仍为 `NOT_RUN`）
    - `#224`（`tools/com-office-fidelity.ps1` 独立 `WINWORD.EXE` 预检与单实例 COM 编排已落地且 23/23 自测通过，但**验收项 1：有独立 Microsoft Word / WPS 真机环境下的富文本粘贴保真核对**无法在无 Office 的 CI Runner 上完成，仍为 `ENV_LIMIT / NOT_RUN`）
  - **产品缺件 / 远期需求 / 未完立项（5 张）**：
    - `#176`（随包 `legal-memo-generator` 缺 8 项脚本/参考、`trademark-assistant` 缺 73 张参考图片——需业主补齐原件资产）
    - `#137`（模型网关三合一：设置页内收缩已完成，涉及远期立项总验收未强关）
    - `#141`（侧栏「智能」组 AI 保姆站位，本轮不做）
    - `#146`（关注与资源 + 联系反馈入口页，远期）
    - `#178`（桌面便签登记案件日期主动盯办，新需求）
  - **业主新提调研票（2 张，原样未动）**：
    - `#232`、`#233`（脱敏出口边界与路径隐藏调研）

---

## 3. Run `52513155993` 两处红灯根因、修复与复验

### 3.1 红灯一：`verify.ps1 baseline` 报 `7485 hash failures of 6921`（Packaging Job `162463688610`）

- **原始失败日志**：`https://github.com/laubeing-droid/juscite/actions/runs/52513155993/job/162463688610`
- **逐字节根因拆解**（比对仓内冻结基线 `tools/integrity-hashes.txt`［停留在交接前提交 `6f7aed19`，共 `10,626` 行］与 Run `52513155993` 实际产出的 `10,562` 个文件清单：交集 `6,921`、基线缺失 `3,705`、新增未入账 `3,641`）：
  1. **脚本分母与漏报缺陷（`tools/verify.ps1` Section 2）**：原实现遇 `missing` 文件时递增 `$bad` 后直接 `continue` 跳过 `$checked++`，导致 `3,705 missing + 3,780 hash mismatch = 7,485` 除以仅被哈希的 `6,921`（打出荒谬的 `7485 hash failures of 6921`），同时完全不检测多出的 `3,641` 个未入账文件。
  2. **`3,780` 条 `hash mismatch` 的真实构成**：
     - **`3,264` 条（86.3%）= 纯 `LF → CRLF` 行尾漂移**：`.gitattributes` 原仅对 `packaging/assets-src/**` 设了 `-text`，遗漏了 `plugins/dsh-engine/**` 与 `runtime/dsh-shims/**`，Windows CI 默认 `core.autocrlf=true` 检出后把大量 LF 文件翻成 CRLF（仅 `plugins/dsh-engine/knowledge/ks/node_modules/**` 就占 `3,049` 条；实测核对 `node-fetch/package.json` 基线为 LF 哈希 `000a0b3b...`，CI 检出为 CRLF 哈希 `1330ace3...`）。
     - **`452` 条** = 阶段二～五一等源码合法修改（`workspace` 156、`cases` 112、`docs` 84、`legal` 36、`knowledge` 31、`skills` 12、`butler` 10、`schedule-links` 9、`flow` 2）。
     - **`64` 条** = 重建产物变更（`runtime/dist/**` 50、`plugins/dsh-engine/node_modules` 6、`dsh-shims` 6、`app.asar` 1、`boot/serve-entry.js` 1）。
  3. **`3,705` 条 `missing` 的真实构成**：
     - **`3,018` 条** = 阶段三合规合域退役的 5 个旧插件（`memory` 2,895、`viz` 76、`calc` 29、`patent` 11、`data-provider` 7）。
     - **`681` 条** = `docs/client/vendor/{onlyoffice,docxodus,office-pdf}` 287 MB 重复静态件清理（`06031882`）及阶段四模块化拆分。
     - **`6` 条** = 阶段四文件拆分重命名（`workspace` 3、`dist` 2、`skills` 1）。
- **已落地的修复（`7fde0b33`）**：
  - `.gitattributes` 补齐 `plugins/dsh-engine/** -text` 与 `runtime/dsh-shims/** -text`，根除 3,264 条无意义 `LF→CRLF` 漂移；
  - `tools/verify.ps1` 修正缺失/错配/新增三项分账与分母显示，并保留 UTF-8 BOM；
  - **刻意未覆盖 `tools/integrity-hashes.txt`**：因当前未发布新版本，严禁用 `-RegenerateHashes` 覆盖冻结基线来掩盖阶段二～五以来的真实文件变动。**正式发版冻结口径**留给 Codex 与业主在发版前统一执行（见 §6）。
- **复验记录（Run `52535576924` / Job `162539879501`）**：
  - `verify.ps1 baseline` 现准确输出：`[FAIL] 9932 hash failures (3705 missing, 2586 mismatched, 3641 unexpected) of 10626 baseline (6921 hashed)`（三项分账 + 分母完整，不再漏报新增文件）。
  - **关键实测发现（解释了为何旧 `6f7aed19` 基线在干净 Windows 克隆上天生无法零漂移）**：加 `-text` 后，`plugins/dsh-engine/knowledge/ks/node_modules/**` 的 `hash mismatch` 从 **3,049 条骤降至 52 条**；但原 `workspace/vendor`（1,017 条）与各域 `*/upstream`（797 条）反之由命中变为不符——抽检 `workspace/vendor/doc-worker-deps/underscore/amd/keys.js` 证实：`6f7aed19` 基线哈希 `003f0f77...` 为 **CRLF**，而 git blob 实际为 **LF**（`9c53eb94...`）。即 `6f7aed19` 基线本身混合了「`autocrlf=true` 检出的 CRLF 文件」与「`npm` 直接解压的 LF `node_modules` 文件」，在任何新克隆的 Windows 机器上都不可能同时满足。`.gitattributes` 加 `-text` 后，仓库侧全树已锁定为跨机确定性 LF；待发版冻结重生成 `tools/integrity-hashes.txt` 后即可永久消除 `core.autocrlf` 导致的误漂移。
  - Packaging Job 其余 14 项实测门禁全绿（`gate.ps1 -Steps all`、`verify.ps1 -RegenerateHashes` 与重生成自检、`3× 冷启动` `appdataLeak=0`、`P13-W183`、`P13-W184` 3/3、`NSIS` 静默安装/冷启动/同版覆盖/静默卸载），`nsis true N-1 to N upgrade` 仍诚实记为 `NOT_RUN`。

### 3.2 红灯二：`gates-five (b9=skip)` -> `probe-b2-a4-threadops` 报 `2 FAILED of 66`（Probes Job `162463689049`）

- **原始失败日志**：`https://github.com/laubeing-droid/juscite/actions/runs/52513155993/job/162463689049`
- **如实说明（原始 2 条断言 ID 不可追溯）**：Run `52513155993` 的原始日志（`gates-five__b9_skip_.log`）中，因旧版 `tools/gates-five.mjs` 使用 `.slice(-900)` 截断输出，日志仅保留末尾 `KRN-2..KRN-5` 与汇总行 `probe-b2-a4-threadops: 2 FAILED of 66`，未能记录具体的 2 条失败断言编号（耗时 24s，常态为 4–7s；同一提交 `74de0678` 在随后的 Run `52521651486` 中该项耗时 17.6s 并通过）。
- **定位的真实根因**：
  - `probes/probe-b2-a4-threadops.mjs` Phase 1 测试纯核心线程 API（`fork`/`goal`/`todos`/`compact`/`resume-thread`），但启动 `spawnRt({ port: PORT })` 时未传入空 `JUSCITE_PLUGINS_MANIFEST`。
  - 在刚构建完 `MemOS/dist` 的 Windows CI Runner 上，`serve-entry.js` 输出 `JUSCITE_READY` 后立刻在后台同步加载全部 9 域重型 DSH 插件（同机全插件挂载在 `probe-213` 需 ~60s），长时间抢占单线程事件循环，挤爆 Phase 1 的 `waitTurnDone(..., 8000)`（原代码超时静默返回而不抛错）与 `GOAL-10`/`TODO-10`/`CMP-5` 的 `collectSse(..., 5000)`。
- **已落地的修复（`7fde0b33`）**：
  - Phase 1 传入临时空清单 `JUSCITE_PLUGINS_MANIFEST`（`{version:1,plugins:[]}`）并在 `finally` 清理；全插件 9 域挂载仍由 `probe-213-dev-plugin-pool.mjs` 独立守卫；
  - `waitTurnDone` 预算 8s→15s 且 `runTurn` 超时立即抛错；`GOAL-10`/`TODO-10`/`CMP-5` `collectSse` 预算 5s→15s；**66 条断言一条未删、口径未降**；
  - `tools/gates-five.mjs` 改为保留最多 40 条失败行 + 末尾 1,500 字符，杜绝再次吞掉断言 ID。
- **复验记录**：
  - 本地 Linux 复跑：`node probes/probe-b2-a4-threadops.mjs` 连续 3 遍 **66/66 PASS**（6s / 4s / 5s）；`node tools/gates-five.mjs` **5/5 PASS**（`b2-a4-threadops` 4s）。
  - Windows CI 复跑（Run `52535576924` / Job `162539880002`）：**`Windows probes and UI` 全绿 `PASS`（64 PASS / 2 ENV_LIMIT / 0 FAIL）**；其中 `gates-five (b9=skip)` 5/5 全部通过，**`b2-a4-threadops` 耗时从 24s（FAIL）/ 17.6s 降至 4s（PASS，66/66）**，`#187` 5/5 连续通过、`#213` 8/8、`#205` 等其余 63 项零倒退。

---

## 4. 解决的真实问题 vs 尚未解决的真实问题与环境限制

### 4.1 本轮已解决且有实测佐证的真实问题

1. **三张历史受阻票与批 1 阻塞清零**：`#186` 临时件清理、`#191` `app.asar` 缺壳顶层依赖导致冷启动崩且写 `%APPDATA%`（现连续 3× 冷启动 `alive=True owner=True appdataLeak=0`）、`#200` 壳 POST 缺 `Content-Length` 致 413（`P13-W184` 3/3 PASS）、`#210` 侧栏展开挤压写作模板网格（`probe-210` 11/11 + `P07-W210` PASS）。
2. **阶段二～五架构与代码收敛**：场景化渐进工具暴露试点、7 个法律数据连接器接入与 `host.keychain` 503 fail-closed 投影缝、14→9 域合域、全仓瘦身（可编辑一等源码 `>400` 行文件 0 个、`>60` 行函数 0 个，一等代码净减约 9.8 万行）、`docs/client/vendor` 287 MB 去重与 NSIS 静默覆盖安装防挂死。
3. **Wave 1 + Wave 2 真实故障修复**：涵盖 `#177` 12 项可操作性补齐、`#187` 拖拽排序（CI 5/5 连续通过）、`#188`、`#192`–`#199`、`#201`–`#209`、`#211`–`#223`、`#225`–`#231`，以及 `#224` 的独立 `WINWORD.EXE` 预检脚本与单实例 COM 编排（`com-office-fidelity.ps1 -SelfTest` 23/23 PASS）。
4. **Windows CI 流水线建立**：`.github/workflows/win-gates.yml` 覆盖 `probes`（66 项门禁/单测/Playwright UI 探针）与 `package`（`gate.ps1 -Steps all`、`verify.ps1`、3× 冷启动、NSIS 静默安装/同版覆盖/静默卸载）。

### 4.2 尚未解决的真实问题与技术债务（必须留给 Codex）

1. **`tools/integrity-hashes.txt` 与 `tools/verify.ps1` `$expectedArtifacts` 尚未按新基线冻结**：当前仍停在 `6f7aed19`；CI `verify.ps1 baseline` 必然持续报红，直至发版前执行完整冻结流（含 `docs/internal/{HANDOFF,VERIFICATION}.md` 同步）。
2. **`probes/probe-l5-errorcodes.mjs` 存在实盘失败（未纳入 `win-gates.yml`）**：本地实跑报 `FAIL [A1]`（`PORT_FALLBACK_ATTEMPTS` 导出为 `undefined`），随后 `shell-source/out/main/runtime-client.js:156` 在 `RuntimeSupervisor.markReady` 抛未捕获 `RuntimeError('runtime_offline')`。需 Codex 核查导出面与重启时序边界。
3. **启动耗时与全量 251 探针覆盖缺口**：
   - `win-gates.yml` 覆盖核心 66 项探针/套件 + 打包链，未跑全仓 251 条探针（其余历史守卫/视觉探针未逐一在 Windows 上全量复跑）；
   - 阶段四瘦身前后真机冷启动耗时 A/B 实测未执行（`NOT_RUN`）；
   - 自动化探针不能替代真机重载桌面长稳走查与真实法务业务流人工验证。
4. **9 张 OPEN GitHub Issues**：见 §2.2（特别是 `#165`、`#176`、`#224` 与新调研 `#232`、`#233`）。
5. **代码签名证书缺失**：当前 NSIS 安装包未做 Authenticode 代码签名（业主已确认无证书、发版时跳过）。

### 4.3 两项环境限制与真 `N-1 → N` 升级（严禁计入已过）

| 项目 | 当前状态 | 缺失条件 | 本机 Windows 复验路径与命令 |
|---|---|---|---|
| **`b9-consistency FULL`** | `ENV_LIMIT`（未过） | 公开仓按 `tools/publish-rules.json` `denyPaths` 不含 `docs/internal/HANDOFF.md` 与 `docs/internal/VERIFICATION.md` | 在含内部交付文档的私有工作区中，先跑完 `gate.ps1 -Steps all` 产出 `packaging\out\*`，再执行：<br>`pwsh -NoProfile -Command "Remove-Item Env:JUSCITE_B9_DELIVERY -ErrorAction SilentlyContinue; node probes/probe-b9-consistency.mjs"` |
| **Office 富文本 COM 保真（`probe-b6-g6-rich-copy` 4 项 COM + `#224` 验收项 1）** | `ENV_LIMIT`（未过；非 COM 34/34 通过，4 项 COM 报 `REGDB_E_CLASSNOTREG`） | `windows-latest` Runner 未装独立 Microsoft Word 或 WPS | 在已安装**独立 Microsoft Word（`WINWORD.EXE`）或 WPS** 的 Windows 真机上执行：<br>1) `pwsh -NoProfile -File tools/com-office-fidelity.ps1 -PreflightOnly`（核实 `verdict` 为 `standalone_word`，严禁把 `compat_proxy` 当独立 Word）<br>2) `node probes/probe-b6-g6-rich-copy.mjs`（确认 `38/38 PASS` 且 4 项 COM 粘贴格式保真） |
| **NSIS 真 `N-1 → N` 同用户升级（`#165`）** | `NOT_RUN`（未测；仅同版本覆盖安装已过） | 尚无已发布的 `N-1` 版本安装器 | 在干净 Windows 虚拟机/独立账户中：<br>1) 静默安装上一正式版 `Juscite-Setup-<N-1>-x64.exe /S` 并启动生成用户数据；<br>2) 退出后运行新版 `packaging\out\dist\Juscite-Setup-0.9.0-x64.exe /S` 覆盖升级；<br>3) 验证冷启动、`%APPDATA%\Juscite` 数据完整保留及版本更新，随后卸载复核无残留 |

---

## 5. 逐项验证结果与日志链接

### 5.1 GitHub Actions 实盘运行台账

| Run ID | 提交 SHA | 触发方式 | Probes Job | Package Job | 关键事实 | 日志链接 |
|---|---|---|---|---|---|---|
| `52513155993` | `74de0678` | `push` | `FAIL`（Job `162463689049`：63 PASS / 2 ENV_LIMIT / 1 FAIL = `gates-five` `b2-a4-threadops` 2/66） | `FAIL`（Job `162463688610`：14 PASS / 1 NOT_RUN / 1 FAIL = `verify.ps1 baseline` 7485 of 6921） | 暴露本次两处红灯；`#187` 5/5、`#213` 8/8、`#205`、`3× 冷启动`、NSIS 安装/同版覆盖/卸载全过 | [Run 52513155993](https://github.com/laubeing-droid/juscite/actions/runs/52513155993)（[Package](https://github.com/laubeing-droid/juscite/actions/runs/52513155993/job/162463688610) / [Probes](https://github.com/laubeing-droid/juscite/actions/runs/52513155993/job/162463689049)） |
| `52521651486` | `74de0678` | `workflow_dispatch` (`all`) | **`PASS`**（Job `162492332562`：64 PASS / 2 ENV_LIMIT / 0 FAIL，`gates-five` 17.6s PASS） | `FAIL`（Job `162492331863`：14 PASS / 1 NOT_RUN / 1 FAIL = 仅 `verify.ps1 baseline`） | 佐证 `b2-a4-threadops` 为插件加载争用导致的偶发红灯 | [Run 52521651486](https://github.com/laubeing-droid/juscite/actions/runs/52521651486)（[Package](https://github.com/laubeing-droid/juscite/actions/runs/52521651486/job/162492331863) / [Probes](https://github.com/laubeing-droid/juscite/actions/runs/52521651486/job/162492332562)） |
| `52535576924` | `7fde0b33` | `push` | **`PASS`**（Job `162539880002`：64 PASS / 2 ENV_LIMIT / 0 FAIL；`gates-five` 5/5，`b2-a4-threadops` **4s PASS**） | `FAIL`（Job `162539879501`：14 PASS / 1 NOT_RUN / 1 FAIL = 仅未冻结的 `verify.ps1 baseline`：`9932` = `3705 missing + 2586 mismatched + 3641 unexpected` of `10626`） | 验证红灯二已根除（`b2-a4` 24s→4s），红灯一分账修正且 `ks/node_modules` 漂移 `3049→52`；其余成果零倒退 | [Run 52535576924](https://github.com/laubeing-droid/juscite/actions/runs/52535576924)（[Package](https://github.com/laubeing-droid/juscite/actions/runs/52535576924/job/162539879501) / [Probes](https://github.com/laubeing-droid/juscite/actions/runs/52535576924/job/162539880002)） |

### 5.2 本机最小复验结果（`7fde0b33`）

- `node probes/probe-b2-a4-threadops.mjs`（连续 3 遍）：`66/66 PASS`（6s / 4s / 5s）
- `node tools/gates-five.mjs`：`GATES-FIVE ALL PASS (b9=skip)`（`runtime-tsc` 9s、`shell-source-tsc` 0s、`b9-consistency` 0s、`host-route-table` 10s、`b2-a4-threadops` 4s）
- `node probes/gen-probe-manifest.mjs --check`：`PASS`（total=251）
- `pwsh` AST 校验 `tools/verify.ps1`：`verify.ps1 AST OK`（UTF-8 BOM `ef bb bf` 完好）
- `node tools/publish-guard.mjs --selftest`：`SELFTEST PASS 35/35`；提交与推送钩子全过

---

## 6. 最短复跑命令与留给 Codex 的接续清单

### 6.1 最短复跑命令

```bash
# 1. 核心五门 + 单跑 b2-a4-threadops（Linux/Windows 通用，需 Node 26）
node probes/probe-b2-a4-threadops.mjs
node tools/gates-five.mjs

# 2. 复现未解问题 probe-l5-errorcodes
node probes/probe-l5-errorcodes.mjs

# 3. 远程触发 Windows CI（可按需只跑 probes 或 package）
gh workflow run win-gates.yml --repo laubeing-droid/juscite --ref main -f tier=probes
gh workflow run win-gates.yml --repo laubeing-droid/juscite --ref main -f tier=package

# 4. 出域防线与探针清单自检
node tools/publish-guard.mjs --selftest
node probes/gen-probe-manifest.mjs --check
```

### 6.2 必须留给 Codex 接手的工作（按优先级）

1. **修复 `probes/probe-l5-errorcodes.mjs` 实盘失败**：排查 `PORT_FALLBACK_ATTEMPTS` 导出缺失与 `RuntimeSupervisor.markReady` 抛 `runtime_offline` 竞态，并决定是否纳入 `win-gates.yml`。
2. **在有独立 Word / WPS 与内部文档的真机 Windows 环境补齐三项未过验收**：
   - `b9-consistency FULL`（合入 `docs/internal/{HANDOFF,VERIFICATION}.md` 后执行）；
   - `probe-b6-g6-rich-copy.mjs` 完整 38/38（核实独立 `WINWORD.EXE` / WPS 富文本保真，对应关闭 `#224`）；
   - 真 `N-1 → N` NSIS 同用户升级（对应关闭 `#165`）。
3. **正式发版前的完整性基线冻结（待业主下发发版指令后再做）**：
   - 在干净 Windows 检出（已含 `.gitattributes` `-text` 规则）跑 `powershell -NoProfile -ExecutionPolicy Bypass -File tools\gate.ps1 -Steps all`；
   - 经业主确认文件清单变更后执行 `verify.ps1 -RegenerateHashes` 更新 `tools/integrity-hashes.txt`（保持 UTF-8 BOM），同步重锚 `tools/verify.ps1` 内 `$expectedArtifacts` 的最新 SHA-256 及内部交付文档；
   - 再次运行 `powershell -NoProfile -ExecutionPolicy Bypass -File tools\verify.ps1` 确认无 `-RegenerateHashes` 零漂移全绿。
4. **处理剩余开放票与资产缺件**：向业主确认 `#176` 缺失资产、`#232`/`#233` 脱敏边界调研结论，以及 `#137`/`#141`/`#146`/`#178` 的后续排期。
