# Juscite 0.3.0 移植重设计：单管家 runtime + 注册制模块化 + 单一协议面

> 文档性质：**设计与分析**（不改代码、不跑构建、不装依赖、不 commit、不 push）。
> 版本：**重设计版 v2（2026-11-17，B0 三闸裁定后迭代）**；初版 v1（2026-11-17）。
> 关系：本文件按业主 2026-11-17 裁定**全面取代** `docs/port-analysis-opencode-20261116.md` 中的方案 2（混合单体 / 壳内业务）设计。历史文件原文保留、一字未改，仅作考古凭据。

---

## 0. 变更记录（v2 追加，v1 原文不删改）

v2 的唯一触发是业主 2026-11-17 对 **B0 三闸**的书面裁定 + 一条补充总纲。下表逐条对齐「裁定 → 本文件被改动的节」，便于核对改动范围没有溢出。

| # | 业主裁定 / 补充 | v2 改动落点 | 改动性质 |
|---|---|---|---|
| C-1 | **U-13 + U-02 合并裁定**：壳成品（`out/main/index.cjs` 872 KB + preload 186 行 + renderer 全树）**全量逆向重建为可编译源码工程**，落位主仓 `shell-source/`（不另开仓）。验收 = **行为等价 + 允许改进**：对答案工具 = `contract-alignment-table.md` + 八项视觉验收（`probes/vis030-8check.mjs`）+ 既有探针；有意改进**逐项入账评审，不许静默改** | §1.1、§2.2 口径 C、§5.2、§6（新增 **B0-R**）、§8.1 | 新增前置批次；六能力落点改写；红线条件消解 |
| C-2 | **U-03 裁定**：0.3.0 目标 UI = **维持 Kun 版壳**；91 个 ❌ 项 UI 承载全按 Kun 壳渲染层设计；新页面走**增量**，仍按 Kun 外观语言 | §1.1、§4.2、§7（U-03 关闭） | 关闭阻塞项；UI 增量口径落地 |
| C-3 | **补充总纲**：业务模块适配目标不止主仓契约面，还包括**法律开发区自有仓公开面**（`juris-calculus` jc/5.0、`legal-cn-core-codices` lccc 唯一镜像入口、`legal-harness` service.py、`legal-cn-anonymizer` 公开脱敏入口、`legal-cn-cases` 向量化数据仓）。**能适配公开面的绝不重造实现** | §2.1 总纲 5、§2.2 口径 D、§5.3 逐模块新增列、**新增 §5.7** | 新增设计维度；多个模块落点调整 |
| C-4 | 已确认事实：**G1–G3 Python 流水线保留**；`redaction-ocr.exe` **只服务脱敏域**；**钥匙串还债**随 `shell-source` 重建正常实现 safeStorage 链 | §4.3 发现 3、§5.2、§5.3（M06/M16）、§7（U-05 收窄） | 结论收窄，不作范围扩张 |

> 反向纪律：v2 **未**改动 §3 的 249 项功能清单与四态统计（那部分是 `327c9d0` 基线的事实层，裁定不改变既有事实），也**未**放宽任何红线。改动全部落在「落点、前置批次、关闭项、适配来源」四类。

---

## 1. 基线核对（先核对，后设计）

### 1.1 我钉住的基线

| 项 | 值 | 证据 |
|---|---|---|
| 主仓远端 | `https://github.com/laubeing-droid/juscite`（origin） | `git remote -v` |
| **固定基线 commit** | **`327c9d0e15b8ca438cc23315aa63d1ee83c18859`**（短 `327c9d0`） | `git rev-parse HEAD` = `git rev-parse origin/master` |
| 基线提交时间/标题 | 2026-11-17 02:51:14 +0800，「docs: §8 安装验证补录（终版 NSIS 静默装机两次静默失败=候选缺陷，zip 解压为兜底装机口径并完成终测）」 | `git log -1` |
| `origin/master` 与 HEAD 关系 | 完全一致（`327c9d0` 是 `origin/master` 本身） | `git fetch origin` + `merge-base --is-ancestor` |
| **交付包版本号** | **`0.2.0`** | `packaging/out/asar-src/package.json:4` `"version": "0.2.0"` |
| 工程里程碑版本号 | `0.3.0` | 业主口径；仓内旁证：`docs/acceptance-issues-0.3.0.md`、`docs/dependency-audit-0.3.0.md`、`docs/license-audit-0.3.0.md`、`docs/security-audit-0.3.0.md` |
| 版本口径权威 | `docs/VERIFICATION.md` §7/§8 | 业主指定 |
| **v2 裁定锚** | B0 三闸裁定 **2026-11-17**（C-1/C-2/C-3/C-4，见 §0） | 业主本轮书面裁定 |

### 1.2 基线核对中发现的口径偏差（如实记录，不静默）

| # | 本任务书表述 | 仓内实测 | 处置 |
|---|---|---|---|
| B-1 | 基线 HEAD=327c9d0 | ✅ 一致：HEAD 与 origin/master 均为 `327c9d0e15b8ca438cc23315aa63d1ee83c18859` | 采用 `327c9d0` |
| B-2 | 交付包 0.2.0 | ✅ 一致：`packaging/out/asar-src/package.json:4` = `0.2.0` | 采用 0.2.0 |
| B-3 | `docs/feature-checklist.md` **62 行** | 文件共 **144 行**；其中功能表 = **A–L 58 行 + M 全局红线 4 行 = 62 行**（文件自身第 141 行统计亦为 62） | 「62 行」= **功能行数**，非文件行数。本报告全部按 62 功能行口径 |
| B-4 | 裁定 C-1 称 `contract-alignment-table.md` 为 **233 行** | **权威实测 262 行**（`.NET` LF 计数 + `read` 工具自报 total 双向一致，2026-11-17）。**勘误**：本人 v2 初稿曾写「实测 221 行」，那是 `Get-Content .Count` 的**测量错误**（该 cmdlet 在本环境按 2 KB 块读且遇多字节字符会丢换行，系统性低估行数；见下「测量方法」） | **不阻塞**：行数差 29 行不影响其作为「对答案工具」的效力。按 **262 行**引用；若业主所指的是另一版本请给路径 |

> **测量方法纪律（v2 自检发现，写入以防复发）**：本环境下 `Get-Content $f).Count` **会低估行数**——实测 `contract-alignment-table.md` 221 vs 真值 262、`feature-checklist.md` 125 vs 真值 144、`main.js` 195,276 vs 真值 195,330、`ipc.js` 163,840 vs 真值 163,852（文件越大、中文越多，丢失越多，疑为 2 KB 块读 + 多字节字符交界处丢换行）。
> **本报告此后一律采用**：`.NET` 的 `[regex]::Matches(ReadAllText($f),"`n").Count`，或与 `read` 工具自报 total 交叉校验；**证据行号**则一律取自 `Select-String`/`grep`（与 rg 语义一致，不受该缺陷影响）。因此 §3 的全部 `文件:行号` 证据**未被此缺陷污染**，受影响的只是「文件共 N 行」这类规模描述。

另记录（**不追、不设计、不入账**）：工作树存在未提交改动 `docs/HANDOFF.md`、`docs/VERIFICATION.md`（M）与未跟踪 `docs/acceptance-issues-0.3.0.md`（??）。按业主「不追本地未提交状态」，本设计**一律以 `327c9d0` 提交内容为准**，上述三项不参与任何判定。

### 1.3 本次核对的只读性质

`git fetch origin` 是本次唯一的写操作（业主明确要求，仅写 `.git`）。除此之外全部为读取/搜索，未改任何文件、未跑构建、未装依赖。

---

## 2. 总纲重申与本设计的执行口径

### 2.1 总纲（业主裁定 2026-11-17，推翻方案 2）

1. **业务永远在 runtime（管家），壳永远只是 UI**——壳主进程不承载任何业务。混合单体（方案 2）否决，骑墙路线作废。
2. **移植功能一律做成注册模块挂进 runtime 统一框架**（形态参照 DeepSeek Harness 自身的注册机制），对外仍走**现有 HTTP/SSE 契约面**（32 kind 事件、审批门、seq 重放），**严禁为任何功能新开第二套协议**。
3. **壳专属能力**（托盘 / 系统通知 / 打印 PDF / 钥匙串 / 自动更新 / 文件框）**走同一协议内的统一 capability 注册**，一次设计，不为单功能开特例。
4. 此前 `port-analysis` 报告中所有基于「方案 2 / 壳内业务」的设计**全部作废**，按本总纲重新设计。
5. **（v2 补充总纲，业主 2026-11-17）自有仓公开面适配**：业务模块的适配目标**不止**主仓契约面，还包括法律开发区自有仓的**公开面**——`juris-calculus`（`jc/5.0`）、`legal-cn-core-codices`（lccc，**唯一镜像入口**）、`legal-harness`（`service.py`）、`legal-cn-anonymizer`（**公开脱敏入口**）、`legal-cn-cases`（向量化数据仓）。**能适配公开面的绝不重造实现。**

### 2.2 我对总纲的落地解读（四条硬口径，后文全部依此执行）

**口径 A｜「单一协议面」= 现有 runtime HTTP/SSE 契约面本身。**
现行契约面实测：
- 事件种类 **32 个**：`runtime/src/contract/types.ts:102-136`，P0 17 个（`turn_started`…`heartbeat`）+ P1 15 个（`thread_created`…`pipeline_stage`）。
- 路由 **99 条** `router.<verb>(...)` 注册：`runtime/src/server/http-server.ts:452` 起的 `registerRoutes` 单函数内。
- 审批门：`POST /v1/approvals/{id}`（`http-server.ts`）+ `server/approval-gate.ts`。
- seq 重放：`server/events.ts:24-124`（per-thread 单调 seq、`events PK(thread_id,seq)`、Last-Event-ID、15s heartbeat）。
- 能力面已存在：`GET /v1/runtime/info` 的 `capabilities` 对象（`contract/types.ts:394-400`）。
因此「同一协议内的统一 capability 注册」= **扩展现有 `capabilities` 面 + 复用现有内部面路由形态**，不是新建 RPC 通道。

**口径 B｜「注册模块」= runtime 内的模块生命周期契约，不是新进程、不是新协议。**
现行 runtime 的装配方式已经是 DI 容器：`RuntimeContext`（`http-server.ts:96-182`）持有 `store / bus / turns / gate / userInputGate / mcpFace / mcpProvider / knowledgeStore / memoryStore / learning / attachmentStore / delegation / toolCatalog / codexAuth` 等 20 余个可选服务。模块化的正确落点是把「可选服务 + 路由 + 工具 + 能力 + 数据命名空间」收进一个显式注册契约（§5.1），而**不是**推翻现有 DI。

**口径 C｜「壳不承载业务」≠「壳不执行任何代码」；且（v2）壳将有源码。**
桌面原语（弹通知、开文件框、调 DPAPI）物理上只能由 Electron 主进程执行。总纲要求的是：**能力的声明、状态、策略、审计**由 runtime 统一持有（唯一真源），壳只做**无业务的原语执行**，且该执行本身也走同一协议内的 capability 注册（§5.2）。
**v2 新增**：裁定 C-1 之后，「壳只能是打包产物、无法改」这个约束消失——壳成品全量逆向为 `shell-source/` 可编译工程后，`executor:'host'` 的落点从「改打包产物」变成**「在逆向后的壳源码工程里正常实现」**。这不是放宽总纲 1，而是让总纲 1 **第一次真正可施工**：原先把业务搬出壳的唯一障碍就是壳无源码（U-13），现已解除。

**口径 D｜（v2 新增）「适配优先于重造」，适配顺序是硬约束。**
任一模块在动手实现前，必须按以下顺序过一遍，命中即停：

1. **主仓既有契约面/模块**能覆盖 → 直接复用（B3/B5/B6/B7 已施工且 probe 绿的部分）；
2. **自有仓公开面**能覆盖 → 适配（MCP 注册 / Python service 子进程 / 数据集镜像），**不重写算法**；
3. 两者都不行 → 才允许在 runtime 内新写实现，且必须在模块设计里写明「为什么 1 和 2 都不行」。

> 这条顺序的收益是可验证的：`legal-cn-anonymizer` 的 `deidentify`/`rehydrate`/`Vault`（§5.7）直接消解 M06/M07 的检测与可逆假名算法；`juris-calculus` 的 4 个 MCP 工具直接走主仓既有 `mcp/provider.ts`，零新代码。反过来，`legal-cn-cases` 是**案例检索仓**、不是律所案件管理，误配到 M01 会造成「看起来适配了、其实对象完全不同」的假适配——这一条已作为反例写入 §5.7 尾部。

### 2.3 本设计的五条不可让步（红线）

| 代号 | 红线 | 来源 |
|---|---|---|
| R1 | 32 kind 事件、审批门、seq 重放**零变更**；新增事件种类需契约变更评审 | 总纲 2 |
| R2 | 不为任何功能新开第二套协议（含「通用 RPC 隧道」） | 总纲 2 |
| R3 | 数据一律进 runtime 数据层；**禁止双写**（同一事实两处落盘） | 任务书 §4 |
| R4 | 工具名匹配保持 **EXACT-NAME**（禁前缀/形状猜测） | `runtime/src/server/tool-allowlist.ts:6-11` 已立教训 |
| **R5** | **适配优先于重造**：先主仓既有面、再自有仓公开面、最后才新写；新写必须写明「前两者为何不行」 | **v2 补充总纲 5 / 口径 D** |

> v2 提示：R5 与「不许静默改」（裁定 C-1）是同一族的纪律——一个禁止无理由重造，一个禁止无记录改进。

---

## 3. 任务 A：功能全量挖掘（源码级穷举）

### 3.0 现场核对与计数规则

**两处参照目录的关系（先钉事实）**：

| 事实 | 证据 |
|---|---|
| `juscite-opencode版` 是**打包产物树**（无 `source/`）：含 `runtime/`（Electron 运行时 + `resources/app.asar` 92,063,763 B）、`build/app-dir`、`installer-extract`、`internal-archive-orig-brand`、`dist/Juscite-Setup-0.1.0-x64.exe` | 目录实测 |
| `juscite-opencode-组员跑路前作品` = **同一产物 + 额外含解包源码**：`source/{dist, dist-electron, resources-extras, tools}`、`PHASE-B-HANDOFF.md`、`VERIFICATION.md` | 目录实测 |
| 两树的 `app.asar` **SHA256 完全相同**；`ops-config.json`、`app-update.yml` 亦相同 → **同一个壳**，第二树只是多了源码视图 | `Get-FileHash` 三对比 same=True |
| 两树**均无任何 `.py` 文件**（递归搜 `*.py` 零命中）→ 任务书提及的 `pipeline.py` 在 opencode 版**不存在** | 递归搜索 |
| 源码级现场 = 第二树的 `source/dist-electron`（= asar 内 `dist-electron` 的解包视图），打包主入口 = `source/dist-electron/main.js` | 子审计实测（`package.json:7` `"main": "dist-electron/main.js"`） |

> **⚠ 重要口径修正**：任务书假设「后者含 source/ 源码树 + dist-electron，是此前 45 项清单未覆盖的源码现场」。实测确认该目录确为源码现场，但**它是打包后的 bundle（rolldown/Vite 产物），不是 TS 源码树**——`main.js` **195,330 行**、`ipc.js` **163,852 行**（`.NET` LF 计数；v2 勘误：原记 195,276/163,840 系 `Get-Content` 系统性低估，见 §1.2 测量方法纪律）均为合并打包结果。因此本报告的行号是 **bundle 行号**，可复现、可核对，但**不能反推 TS 源文件行号**。这一点已写入 §7 UNKNOWN U-01。

**计数规则（全文统一，避免口径漂移）**：
- 功能项 = **一个独立入口点**。IPC 通道一个算一项；MCP 工具一个算一项；opencode agent 定义一个算一项；随包二进制一个算一项；无通道的壳级能力一个算一项。
- 数据表（31 张）**不单独计为功能项**，它们是功能的数据载体，单列 §3.6。
- 事件通道（21 个）**不计为独立功能**，它们是上列功能的推送半边，单列 §3.3.3。

### 3.1 总数（四组）

| 组 | 内容 | 项数 |
|---|---|---|
| **业务域** | 21 个业务模块、183 个 invoke 通道 | **183** |
| **桌面能力** | 19 个 invoke 通道 + 8 项无通道壳能力 | **27** |
| **工具** | 24 个一方 MCP 工具 + 3 个远程 MCP 插件 + 10 个 opencode agent 定义 + 2 个随包二进制 | **39** |
| **运维** | 完整性校验链（`verify.ps1` 4 阶段 + 48 条哈希基线）、许可校验链、设备身份链、离线闸 | **4**（族） |
| **合计（可比口径）** | 业务域 183 + 桌面能力 27 + 工具 39 | **249** |
| 另列（不计入） | 21 事件通道、31 数据表、区域外通道 11 个 | — |

> 修正一处任务书数字：任务书称「此前 45 项清单未覆盖」。本报告实测壳面为 **202 invoke + 21 event**，与「45 项」相差近 5 倍——差异根因是旧清单只盘了业务主干通道，未盘 `redaction/privacy/mcp/settings/window/update/security` 等整族。本报告为全量口径。

### 3.2 业务域：183 个 invoke 通道逐条

**证据列格式**：`文件:行号`，`ipc.js`/`main.js` 均相对 `source/dist-electron/`。
**内核列**：`kernel` = 经 `agentClient.js`/`agent.js` 调 opencode 内核；`mcp` = 经 MCP 面；`local` = 纯本地；`-` = 无。
**四态**：✅已等价存在 / ◐部分 / ❌缺失待移植 / ➖不适用（详见 §4）。
**落点**：`Mxx` = runtime 业务模块（§5.3）；`C-xx` = capability（§5.2）；`S` = 暂缓。

#### M01 案件主档（cases，17 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 1 | cases:list | ipc.js:157507 | - | SQLite `case` | local | ❌ | M01 |
| 2 | cases:get | ipc.js:157814 | - | SQLite `case` | local | ❌ | M01 |
| 3 | cases:create | ipc.js:158426 | - | SQLite `case`/`case_party`/`client`/`audit_log` + 案件目录 | local | ❌ | M01 |
| 4 | cases:update | ipc.js:158352 | - | SQLite `case`/`audit_log` | local | ❌ | M01 |
| 5 | cases:delete | ipc.js:158418 | node:path（`pathGuard.assertSafeSegment`） | SQLite `case` + 磁盘删除 | local | ❌ | M01 |
| 6 | cases:detail | ipc.js:158224 | - | 11 表联合（case/party/stage/client/evidence/task/schedule/conflict/note/ai_artifact/redaction_source） | local | ❌ | M01 |
| 7 | cases:search | ipc.js:157508 | - | SQLite `case` | local | ❌ | M01 |
| 8 | cases:setSummary | ipc.js:158225 | - | SQLite `case`/`audit_log` | local | ❌ | M01 |
| 9 | cases:setStrategies | ipc.js:158239 | - | SQLite `case`/`ai_artifact`/`audit_log` | local | ❌ | M01 |
| 10 | cases:setRisk | ipc.js:158253 | - | SQLite `case`/`ai_artifact`/`audit_log` | local | ❌ | M01 |
| 11 | cases:importFromFolder | ipc.js:158545 | node:fs | SQLite `case`/`evidence`/`audit_log` + 目录 | local | ❌ | M01 |
| 12 | cases:autoFill | ipc.js:162416 | - | SQLite `case`/`case_party`/`evidence`/`evidence_text` | kernel | ❌ | M01 |
| 13 | cases:defaultFolder | ipc.js:158531 | `app.getPath("documents")` | `<documents>/Juscite案件` | local | ❌ | M01 |
| 14 | cases:scanImportFolder | ipc.js:158532 | node:fs | 只读目录 | local | ❌ | M01 |
| 15 | cases:analyzeImportFolder | ipc.js:162264 | - | SQLite `audit_log` + 内存 | kernel | ❌ | M01 |
| 16 | cases:createFromFolder | ipc.js:158498 | node:fs | SQLite `case`/`audit_log` + 目录 | local | ❌ | M01 |
| 17 | cases:recognizeContract | ipc.js:162334 | `dialog`、`BrowserWindow` | SQLite `audit_log` + 内存 | kernel | ❌ | M01 |

#### M02 当事人 / 阶段 / 笔记 / 冲突（parties 3 + stage 3 + notes 1 + conflict 2 = 9 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 18 | parties:list | ipc.js:157555 | - | SQLite `case_party`/`client` | local | ❌ | M02 |
| 19 | parties:add | ipc.js:157556 | - | SQLite `case_party`/`conflict_check`/`client`/`audit_log` | local | ❌ | M02 |
| 20 | parties:remove | ipc.js:157609 | - | SQLite `case_party`/`conflict_check`/`audit_log` | local | ❌ | M02 |
| 21 | stage:add | ipc.js:157509 | - | SQLite `case_stage_event`/`schedule_event`/`audit_log` | local | ❌ | M02 |
| 22 | stage:complete | ipc.js:157534 | - | SQLite `case_stage_event` | local | ❌ | M02 |
| 23 | stage:setDate | ipc.js:157539 | - | SQLite `case_stage_event`/`schedule_event` | local | ❌ | M02 |
| 24 | notes:add | ipc.js:158266 | - | SQLite `case_note`/`audit_log` | local | ❌ | M02 |
| 25 | conflict:check | ipc.js:158211 | - | SQLite `client` | local | ❌ | M02 |
| 26 | conflict:resolve | ipc.js:158218 | - | SQLite `conflict_check`/`audit_log` | local | ❌ | M02 |

#### M03 客户档案（clients，5 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 27 | clients:list | ipc.js:158189 | - | SQLite `client` | local | ❌ | M03 |
| 28 | clients:cases | ipc.js:158190 | - | SQLite `case` | local | ❌ | M03 |
| 29 | clients:create | ipc.js:158191 | - | SQLite `client`/`audit_log` | local | ❌ | M03 |
| 30 | clients:update | ipc.js:157584 | - | SQLite `client`/`audit_log` | local | ❌ | M03 |
| 31 | clients:delete | ipc.js:158168 | - | SQLite `client`/`conflict_check`/`audit_log` | local | ❌ | M03 |

#### M04 文书与证据目录（docs 18 + evidenceCatalog 3 = 21 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 32 | docs:list | ipc.js:157911 | - | SQLite `document` | local | ◐ | M04 |
| 33 | docs:search | ipc.js:157912 | - | SQLite `document` | local | ◐ | M04 |
| 34 | docs:export | ipc.js:157792 | `dialog.showSaveDialog` | 磁盘 `.docx`（`pathGuard.validateExportOutPath`） | local | ✅ | M04 |
| 35 | docs:create | ipc.js:157663 | - | SQLite `document` | local | ◐ | M04 |
| 36 | docs:rename | ipc.js:157670 | node:fs（镜像） | SQLite `document` + `<caseDir>/documents/<docId>.md` | local | ◐ | M04 |
| 37 | docs:delete | ipc.js:157676 | node:fs | SQLite `document`/`audit_log` + 镜像 | local | ◐ | M04 |
| 38 | docs:getContent | ipc.js:157705 | node:fs | SQLite `document` + 镜像 | local | ◐ | M04 |
| 39 | docs:updateContent | ipc.js:157717 | -（`sanitizeHtml.js:108`） | SQLite `document`/`redaction_source`(stale) + 镜像 | local | ◐ | M04 |
| 40 | docs:trash:list | ipc.js:157684 | - | SQLite `document` | local | ❌ | M04 |
| 41 | docs:restore | ipc.js:157685 | - | SQLite `document`/`audit_log` | local | ❌ | M04 |
| 42 | docs:purge | ipc.js:157694 | node:fs | SQLite `document`/`document_version`/`doc_ai_turn` + 删除 | local | ❌ | M04 |
| 43 | docs:versions:list | ipc.js:157735 | - | SQLite `document_version` | local | ❌ | M04 |
| 44 | docs:versions:save | ipc.js:157736 | - | SQLite `document_version` | local | ❌ | M04 |
| 45 | docs:versions:rollback | ipc.js:157749 | - | SQLite `document`/`document_version`/`audit_log` | local | ❌ | M04 |
| 46 | docs:ai:list | ipc.js:157762 | - | SQLite `doc_ai_turn` | local | ❌ | M04 |
| 47 | docs:ai:put | ipc.js:157763 | - | SQLite `doc_ai_turn` | local | ❌ | M04 |
| 48 | docs:ai:apply | ipc.js:157782 | - | SQLite `doc_ai_turn` | local | ❌ | M04 |
| 49 | docs:ai:clear | ipc.js:157787 | - | SQLite `doc_ai_turn` | local | ❌ | M04 |
| 50 | evidenceCatalog:list | ipc.js:158062 | - | SQLite `evidence_catalog` | local | ❌ | M04 |
| 51 | evidenceCatalog:save | ipc.js:158067 | - | SQLite `evidence_catalog`/`audit_log` | local | ❌ | M04 |
| 52 | evidenceCatalog:export | ipc.js:158085 | `dialog.showSaveDialog` | 磁盘导出 | local | ❌ | M04 |

#### M05 证据与文件工作区（files 8 + evidence:tag 1 = 9 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 53 | files:list | ipc.js:157913 | - | SQLite `evidence`/`redaction_source` | local | ◐ | M05 |
| 54 | files:upload | ipc.js:157920 | `dialog`、`BrowserWindow` | SQLite `evidence`/`audit_log` + `<caseDir>` 证据文件 | local | ◐ | M05 |
| 55 | files:open | ipc.js:158011 | `shell.openPath` | - | local | ➖ | C-shell |
| 56 | files:delete | ipc.js:158021 | node:fs | SQLite `evidence`/`audit_log` + 磁盘删除 | local | ◐ | M05 |
| 57 | files:imageData | ipc.js:157984 | `dialog`、`nativeImage`、`app` | 内存 base64 dataURL | local | ◐ | C-dialog |
| 58 | files:extract | ipc.js:158036 | node:fs | SQLite `evidence` + 案件文件 | local | ◐ | M05 |
| 59 | files:text | ipc.js:158045 | node:fs | SQLite `evidence_text` + sidecar | local | ◐ | M05 |
| 60 | files:searchText | ipc.js:158056 | - | SQLite `evidence`/`evidence_text` | local | ❌ | M05 |
| 61 | evidence:tag | ipc.js:158280 | - | SQLite `evidence` | local | ❌ | M05 |

#### M06 脱敏（redaction，17 项；另有白名单外 `redaction:source:drop`）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 62 | redaction:source:pick | main.js:190811 | `dialog`、`BrowserWindow` | - | local | ❌ | M06 |
| 63 | redaction:source:list | main.js:190866 | - | SQLite `redaction_source` | local | ❌ | M06 |
| 64 | redaction:job:list | main.js:190867 | - | SQLite `redaction_job` | local | ❌ | M06 |
| 65 | redaction:job:start | main.js:190868 | node:fs | SQLite 4 表 + `<userData>/redaction/sources` | local | ❌ | M06 |
| 66 | redaction:job:startSource | main.js:190982 | - | SQLite `redaction_source` | local | ❌ | M06 |
| 67 | redaction:document:start | main.js:190989 | -（`sanitizeHtml.js`） | SQLite `redaction_source`/`privacy_context` + derivatives | local | ❌ | M06 |
| 68 | redaction:job:cancel | main.js:191040 | - | SQLite `redaction_job`/`redaction_source`/`audit_log` | local | ❌ | M06 |
| 69 | redaction:job:finalize | main.js:191060 | - | SQLite `redaction_job` | local | ❌ | M06 |
| 70 | redaction:job:confirm | main.js:191072 | - | SQLite `redaction_job` | local | ❌ | M06 |
| 71 | redaction:review:get | main.js:191131 | - | SQLite 4 表 | local | ❌ | M06 |
| 72 | redaction:review:page | main.js:191187 | node:fs | SQLite `redaction_job`/`redaction_job_artifact` + 受控目录 | local | ❌ | M06 |
| 73 | redaction:review:thumbnail | main.js:191199 | `nativeImage` | SQLite 2 表 | local | ❌ | M06 |
| 74 | redaction:review:save | main.js:191240 | - | SQLite `redaction_review_action`/`audit_log` | local | ❌ | M06 |
| 75 | redaction:review:decision | main.js:191316 | - | SQLite `redaction_review_action`/`privacy_rule`/`audit_log` | local | ❌ | M06 |
| 76 | redaction:job:returnToReview | main.js:191213 | - | SQLite 5 表 | local | ❌ | M06 |
| 77 | redaction:derivative:open | main.js:191080 | `shell.openPath` | - | local | ➖ | C-shell |
| 78 | redaction:derivative:export | main.js:191089 | `dialog.showSaveDialog` | 磁盘导出 | local | ❌ | M06 |

#### M07 隐私规则与实体映射（privacy，14 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 79 | privacy:preflight | main.js:192407 | - | SQLite `pending_ai_request` + 内存 grants | local | ❌ | M07 |
| 80 | privacy:preflight:unlock | main.js:192408 | - | 内存 grants | local | ❌ | M07 |
| 81 | privacy:pending:create | main.js:192409 | - | SQLite `pending_ai_request` | local | ❌ | M07 |
| 82 | privacy:pending:list | main.js:192410 | - | SQLite `pending_ai_request` | local | ❌ | M07 |
| 83 | privacy:pending:resume | main.js:192411 | - | SQLite `pending_ai_request` | local | ❌ | M07 |
| 84 | privacy:pending:discard | main.js:192412 | - | SQLite `pending_ai_request` | local | ❌ | M07 |
| 85 | privacy:restoreText | main.js:191110 | - | SQLite `privacy_entity`/`audit_log` | local | ❌ | M07 |
| 86 | privacy:context:list | main.js:190485 | - | SQLite `privacy_context` | local | ❌ | M07 |
| 87 | privacy:rule:list | main.js:190489 | - | SQLite `privacy_rule`/`privacy_context` | local | ❌ | M07 |
| 88 | privacy:rule:create | main.js:190525 | - | SQLite `privacy_rule`/`privacy_context`/`audit_log` | local | ❌ | M07 |
| 89 | privacy:rule:toggle | main.js:190556 | - | SQLite `privacy_rule`/`audit_log` | local | ❌ | M07 |
| 90 | privacy:rule:delete | main.js:190565 | - | SQLite `privacy_rule`/`audit_log` | local | ❌ | M07 |
| 91 | privacy:rule:export | main.js:190574 | `dialog.showSaveDialog` | SQLite `privacy_rule` + 加密规则包 | local | ❌ | M07 |
| 92 | privacy:rule:import | main.js:190611 | `dialog.showOpenDialog` | SQLite `privacy_rule`/`privacy_context`/`audit_log` | local | ❌ | M07 |

#### M08 法规库（laws 7 + legal 1 = 8 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 93 | laws:status | main.js:188193 | - | SQLite `<userData>/legal-data/legal.db`（`legalData.js:401-402`） | local | ◐ | M08 |
| 94 | laws:facets | main.js:188194 | - | 同上 | local | ◐ | M08 |
| 95 | laws:search | main.js:188195 | - | 同上（FTS5） | local | ◐ | M08 |
| 96 | laws:get | main.js:188196 | - | 同上 | local | ◐ | M08 |
| 97 | laws:update:check | main.js:188197 | `fetch` | legal.db + 远端签名清单 | local | ❌ | M08 |
| 98 | laws:update:install | main.js:188198 | node:fs、node:zlib | legal.db + 远端下载 | local | ❌ | M08 |
| 99 | laws:openSource | main.js:188199 | `shell.openExternal`（`legalData.js:1024`） | - | local | ➖ | C-shell |
| 100 | legal:search | ipc.js:157650 | - | SQLite `audit_log`（**已停用，内联抛错** `ipc.js:157651-157661`） | local | ➖ | — |

#### M09 日程（schedule，5 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 101 | schedule:list | ipc.js:157815 | - | SQLite `schedule_event` | local | ◐ | M09 |
| 102 | schedule:remind | ipc.js:157906 | - | SQLite `schedule_event` | local | ◐ | M09 |
| 103 | schedule:create | ipc.js:157816 | - | SQLite `schedule_event`/`case_stage_event`/`audit_log` | local | ◐ | M09 |
| 104 | schedule:update | ipc.js:157848 | - | SQLite `schedule_event`/`case_stage_event`/`audit_log` | local | ◐ | M09 |
| 105 | schedule:delete | ipc.js:157900 | - | SQLite `schedule_event`/`audit_log` | local | ◐ | M09 |

#### M10 待办（tasks，7 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 106 | tasks:list | ipc.js:158285 | - | SQLite `task` | local | ◐ | M10 |
| 107 | tasks:toggle | ipc.js:158343 | `BrowserWindow`（广播） | SQLite `task`/`audit_log` + 案件 `AGENTS.md` | local | ◐ | M10 |
| 108 | tasks:caseList | ipc.js:158286 | - | SQLite `task` | local | ◐ | M10 |
| 109 | tasks:add | ipc.js:158292 | `BrowserWindow`（间接） | SQLite `task`/`audit_log` + `AGENTS.md` | local | ◐ | M10 |
| 110 | tasks:update | ipc.js:158305 | `BrowserWindow`（间接） | 同上 | local | ◐ | M10 |
| 111 | tasks:setDue | ipc.js:158322 | `BrowserWindow`（间接） | 同上 | local | ◐ | M10 |
| 112 | tasks:remove | ipc.js:158334 | `BrowserWindow`（间接） | 同上 | local | ◐ | M10 |

#### M11 业务会话（chats，7 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 113 | chats:sessions | ipc.js:157615 | - | SQLite `chat_session`/`chat_message` | local | ◐ | M11 |
| 114 | chats:new | ipc.js:157616 | - | SQLite `chat_session` | local | ◐ | M11 |
| 115 | chats:messages | ipc.js:157619 | - | SQLite `chat_message` | local | ◐ | M11 |
| 116 | chats:append | ipc.js:157620 | - | SQLite `chat_message`/`chat_session` | local | ◐ | M11 |
| 117 | chats:rename | ipc.js:157625 | - | SQLite `chat_session` | local | ◐ | M11 |
| 118 | chats:setCase | ipc.js:157630 | - | SQLite `chat_session` | local | ◐ | M11 |
| 119 | chats:delete | ipc.js:157635 | - | SQLite `chat_session`/`chat_message` | local | ◐ | M11 |

#### M12 内核对话桥（agent 4 + providers 1 = 5 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 120 | agent:status | ipc.js:162500 | - | JSON `ai_providers.json` + 内存 | kernel | ✅ | M12 |
| 121 | agent:chat | ipc.js:162536 | `app.getPath("userData")` | SQLite `chat_message`/`citation`/`task`/`evidence`/`document` + `ai-continuations` | kernel | ✅ | M12 |
| 122 | agent:chat:abort | ipc.js:163116 | - | 内存 `activeChats` | kernel | ✅ | M12 |
| 123 | agent:chat:recover | ipc.js:162531 | `app.getPath("userData")` | 磁盘 `ai-continuations` + SQLite `task` | kernel | ✅ | M12 |
| 124 | providers:live | ipc.js:163123 | - | 内存（内核态） | kernel | ✅ | M12 |

#### M13 技能（skills，9 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 125 | skills:list | main.js:187163 | - | 磁盘 `legal-skills/` + 远端目录 | local | ✅ | M13 |
| 126 | skills:get | main.js:187187 | node:fs | 磁盘 `SKILL.md`/`manifest.json` | local | ✅ | M13 |
| 127 | skills:install | main.js:187171 | node:fs | 磁盘 skill 目录 + 远端下载 | local | ✅ | M13 |
| 128 | skills:uninstall | main.js:187175 | node:fs | 磁盘 skill 目录 | local | ✅ | M13 |
| 129 | skills:installMany | main.js:187180 | node:fs | 磁盘 skill 目录 + 远端下载 | local | ✅ | M13 |
| 130 | skills:saveCustom | main.js:187207 | node:fs | 磁盘自定义 skill | local | ✅ | M13 |
| 131 | skills:importCustom | main.js:187213 | `dialog.showOpenDialog`、`BrowserWindow` | 磁盘 zip → skill 目录 | local | ✅ | M13 |
| 132 | skills:deleteCustom | main.js:187226 | node:fs | 磁盘（undoToken） | local | ✅ | M13 |
| 133 | skills:restoreCustom | main.js:187232 | node:fs | 磁盘 skill 目录 | local | ✅ | M13 |

#### M14 MCP 中心（mcp，14 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 134 | mcp:custom:list | main.js:178104 | - | SQLite `mcp_registry` + 加密凭据 | mcp | ◐ | M14 |
| 135 | mcp:custom:add | main.js:178111 | - | SQLite `mcp_registry`/`audit_log` + 凭据 | mcp | ◐ | M14 |
| 136 | mcp:custom:update | main.js:178145 | - | 同上 | mcp | ◐ | M14 |
| 137 | mcp:custom:remove | main.js:178190 | - | 同上 | mcp | ◐ | M14 |
| 138 | mcp:custom:toggle | main.js:178204 | - | 同上 | mcp | ◐ | M14 |
| 139 | mcp:center:list | main.js:177952 | - | SQLite `mcp_registry` + 凭据 | mcp | ◐ | M14 |
| 140 | mcp:center:health | main.js:177964 | - | 内存（健康表） | mcp | ◐ | M14 |
| 141 | mcp:center:case-search-readiness | main.js:177969 | - | SQLite `mcp_registry`/`case` + 内存 | mcp | ◐ | M14 |
| 142 | mcp:plugins:install | main.js:177973 | - | SQLite `mcp_registry`/`audit_log` + 凭据 | mcp | ◐ | M14 |
| 143 | mcp:plugins:uninstall | main.js:178011 | - | 同上 | mcp | ◐ | M14 |
| 144 | mcp:plugins:configure | main.js:178024 | - | 同上 | mcp | ◐ | M14 |
| 145 | mcp:plugins:toggle | main.js:178084 | - | 同上 | mcp | ◐ | M14 |
| 146 | mcp:plugins:import-legacy | main.js:178057 | - | 同上 | mcp | ◐ | M14 |
| 147 | mcp:list | ipc.js:163122 | - | 内存（`FIRST_PARTY_MCPS`/`REMOTE_SLOT_MAP` 常量） | mcp | ◐ | M14 |

#### M15 微信助手（weixin，4 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 148 | weixin:status | main.js:193026 | - | 内存 + JSON `weixin-assistant.json`（safeStorage 密文，`weixin.js:6419`） | local | ◐ | M15 |
| 149 | weixin:login:start | main.js:193027 | `net.fetch` | 远端 iLink + JSON 状态文件 | local | ◐ | M15 |
| 150 | weixin:login:verify | main.js:193028 | `net.fetch` | 同上 | local | ◐ | M15 |
| 151 | weixin:disconnect | main.js:193029 | - | 内存 + JSON 状态文件 | local | ◐ | M15 |

#### M16 设置 / 凭据 / 提供方（settings 13 + providers 已计于 M12 = 13 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 152 | settings:secrets:set | ipc.js:163531 | `safeStorage`（间接 `secrets.js`） | 加密凭据文件 + `opencode/opencode.json` | local | ◐ | M16 |
| 153 | settings:secrets:get | ipc.js:163543 | `safeStorage`（间接） | 加密凭据文件 | local | ◐ | M16 |
| 154 | settings:secrets:list | ipc.js:163548 | `safeStorage`（间接） | 加密凭据文件（has/status，不解密） | local | ◐ | M16 |
| 155 | settings:provider:get | ipc.js:163549 | - | JSON `ai_providers.json` | local | ◐ | M16 |
| 156 | settings:provider:set | ipc.js:163553 | - | `ai_providers.json` + `opencode.json` | local | ◐ | M16 |
| 157 | settings:provider:added:list | ipc.js:163568 | - | `ai_providers.json` | local | ◐ | M16 |
| 158 | settings:provider:added:add | ipc.js:163572 | - | 同上 + `opencode.json` | local | ◐ | M16 |
| 159 | settings:provider:added:remove | ipc.js:163593 | - | 同上 | local | ◐ | M16 |
| 160 | settings:provider:custom:list | ipc.js:163612 | - | `ai_providers.json` | local | ◐ | M16 |
| 161 | settings:provider:custom:models | ipc.js:163613 | `fetch` | 远端 `baseUrl/models` | local | ◐ | M16 |
| 162 | settings:provider:custom:add | ipc.js:163617 | - | `ai_providers.json` + `opencode.json` | local | ◐ | M16 |
| 163 | settings:provider:custom:update | ipc.js:163632 | - | 同上 | local | ◐ | M16 |
| 164 | settings:provider:custom:remove | ipc.js:163644 | - | 同上 | local | ◐ | M16 |

#### M17 账号与社区（account 7 + community 1 = 8 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 165 | account:profile | main.js:189541 | - | JSON `auth.json` + 远端 HTTP | local | ❌ | S |
| 166 | account:autoLogin | main.js:189542 | - | `auth.json` + 远端 | local | ❌ | S |
| 167 | account:register | main.js:189550 | - | 同上 | local | ❌ | S |
| 168 | account:login | main.js:189564 | - | 同上 | local | ❌ | S |
| 169 | account:logout | main.js:189577 | - | `auth.json` | local | ❌ | S |
| 170 | account:updateName | main.js:189581 | - | 同上 | local | ❌ | S |
| 171 | account:aiQuota | main.js:189586 | - | 同上 | local | ❌ | S |
| 172 | community:get | ipc.js:163503 | `net.fetch` | 远端 `OPS_BASE/community` + 内存 data URL | local | ➖ | S |

#### M18 支持与诊断（support，4 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 173 | support:ticket:create | main.js:188854（模块源 `support.js:151`） | `fetch` | 远端 `OPS_BASE/support/tickets` | local | ◐ | M18 |
| 174 | support:ticket:list | main.js:188861（`support.js:158`） | `fetch` | 远端 | local | ◐ | M18 |
| 175 | support:diagnostics:build | main.js:188872（`support.js:169`） | - | SQLite 表计数 + 内存 | local | ◐ | M18 |
| 176 | support:diagnostics:upload | main.js:188873（`support.js:170`） | `fetch` | 远端 `OPS_BASE/support/diagnostics` | local | ◐ | M18 |

#### M19 审计链（audit，2 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 177 | audit:append | ipc.js:158163 | node:crypto（HMAC 链） | SQLite `audit_log` | local | ❌ | M19 |
| 178 | audit:list | ipc.js:158167 | node:crypto | SQLite `audit_log`（含 `verifyAuditChain`） | local | ❌ | M19 |

#### M20 引导（onboarding，3 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 179 | onboarding:get | ipc.js:157495 | - | SQLite `app_meta`/`demo_dataset` | local | ❌ | M20 |
| 180 | onboarding:complete | ipc.js:157496 | - | SQLite `app_meta` | local | ❌ | M20 |
| 181 | onboarding:guideStatus | ipc.js:157500 | - | SQLite `app_meta` | local | ❌ | M20 |

#### M21 离线闸（airplane，2 项）

| # | 通道 | 证据 | Electron/Node | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 182 | airplane:get | ipc.js:157640 | - | 内存 + JSON `airplane.json` | local | ❌ | M21 |
| 183 | airplane:set | ipc.js:157641 | `BrowserWindow`（广播） | 内存 + `airplane.json` + `audit_log` | local | ❌ | M21 |

### 3.3 桌面能力（27 项）

#### 3.3.1 有通道的桌面能力（19 项）

| # | 通道 | 证据 | Electron API | 数据落点 | 内核 | 四态 | 落点 |
|---|---|---|---|---|---|---|---|
| 184 | window:minimize | main.js:194173 | `BrowserWindow` | - | - | ➖ | C-window |
| 185 | window:toggleMaximize | main.js:194176 | `BrowserWindow` | - | - | ➖ | C-window |
| 186 | window:isMaximized | main.js:194183 | `BrowserWindow` | - | - | ➖ | C-window |
| 187 | window:isVisible | main.js:194184 | `BrowserWindow` | - | - | ➖ | C-window |
| 188 | window:close | main.js:194185 | `BrowserWindow` | - | - | ➖ | C-window |
| 189 | window:closePrompt:respond | main.js:194422 | `BrowserWindow`、`app`（dock/quit） | JSON `app-preferences.json` | - | ➖ | C-window |
| 190 | dialog:pickFolder | ipc.js:158539 | `dialog.showOpenDialog` | - | - | ◐ | C-dialog |
| 191 | update:state | main.js:189841 | - | 内存更新状态 | - | ◐ | C-update |
| 192 | update:check | main.js:189842 | `autoUpdater`（`main.js:147701`） | 远端 feed | - | ◐ | C-update |
| 193 | update:download | main.js:189843 | `autoUpdater` | 磁盘下载包 + 远端 | - | ◐ | C-update |
| 194 | update:install | main.js:189844 | `autoUpdater.quitAndInstall` | 磁盘 + 退出 | - | ◐ | C-update |
| 195 | update:meta | main.js:189845 | - | 远端 HTTP | - | ◐ | C-update |
| 196 | app:preferences:get | main.js:194409 | - | 内存（源 `app-preferences.json`） | - | ➖ | C-app |
| 197 | app:preferences:set | main.js:194410 | `Tray`（`main.js:194416-194418`） | JSON `app-preferences.json` | - | ➖ | C-app |
| 198 | security:credentialUiReady | main.js:194155 | - | 内存 | - | ◐ | C-keychain |
| 199 | security:credentialAccess:status | main.js:194159 | - | 内存 | - | ◐ | C-keychain |
| 200 | security:credentialAccess:dismiss | main.js:194160 | - | 内存 | - | ◐ | C-keychain |
| 201 | security:credentialAccess:prepareRetry | main.js:194164 | - | 内存 | - | ◐ | C-keychain |
| 202 | security:credentialAccess:retry | main.js:194165 | `app.relaunch`/`app.exit` | - | - | ◐ | C-keychain |

#### 3.3.2 无通道壳能力（8 项，必须一并纳入 capability 注册）

| # | 能力 | 证据 | Electron API | 备注 |
|---|---|---|---|---|
| 203 | 托盘 Tray | main.js:194389-194402；按需创建 194404 | `Tray`、`Menu` | 菜单「打开/退出 Juscite」 |
| 204 | 系统通知 | main.js:188532-188537（日程提醒）；`Notification.isSupported()` 守卫 | `Notification` | 仅 1 类业务事件 |
| 205 | 打印 PDF | main.js:190245-190281（`printToPDF`，隐藏窗 794×1123 A4，写盘 `mode 384`） | `webContents.printToPDF` | **无** `webContents.print(`（反向搜索 0 命中） |
| 206 | 密钥串 safeStorage | main.js:178888/178899/178914 + 降级闸门 178883-178887 | `safeStorage`（Win DPAPI / mac Keychain） | 存 `secrets.json`、`license.json`、`device-identity.json`、`weixin-assistant.json` |
| 207 | 自动更新 | main.js:189607-189846 + 194188-194247（`electron-updater`，`generic` provider，`autoDownload=false`） | `autoUpdater.setFeedURL/downloadUpdate/quitAndInstall` | 启动即查 + 每 4h；mac 走「下载 dmg + 手动」 |
| 208 | 文件框 | `showSaveDialog`×4（182196/182550/190604/191099）、`showOpenDialog`×7（182329/182386/182934/185430/187220/190620/190819）、`showMessageBoxSync`×2（194064/194077） | `dialog` | 异步 `showMessageBox` 0 命中 |
| 209 | 外部打开 | main.js:194517-194524（仅 http(s) 且非离线）、`shell.openPath`×3 | `shell` | 法规来源限 `gov.cn` 白名单（188184-188188） |
| 210 | 全局断网闸 | main.js:194577-194593（`onBeforeRequest` 覆盖 http/https/ws/wss）+ 179234-179240（覆写 `globalThis.fetch`） | `session.webRequest` | 离线模式除 dev origin 外一律 cancel |

#### 3.3.3 事件推送面（21 项，不计入功能总数）

| 事件 | 发送方证据 |
|---|---|
| agent:chat:chunk | ipc.js:162818、163054 |
| agent:chat:reason | ipc.js:162785、163047 |
| agent:chat:tool | ipc.js:162786、162790 |
| agent:chat:progress | ipc.js:162589、162698 |
| agent:chat:done | ipc.js:162819、163085、163090 |
| agent:chat:error | ipc.js:163096（镜像 main.js:186182） |
| cases:importProgress | ipc.js:157345、158482、162276、162355、162362、162376 |
| account:sessionExpired | main.js:189356、189517 |
| update:event | main.js:194786 |
| laws:event | main.js:194566 |
| window:maximized | main.js:194485 |
| window:closeRequested | main.js:194502 |
| skills:changed | main.js:187210、187223、187229 |
| skills:catalogChanged | main.js:187167 |
| skills:catalogError | main.js:187167（catch 分支） |
| redaction:job:event | main.js:190414 |
| weixin:event | main.js:193056 |
| schedule:changed | main.js:193700 |
| tasks:changed | ipc.js:157287（`publishTasksChanged` ipc.js:157285） |
| airplane:changed | ipc.js:157646 |
| security:credentialAccessDenied | main.js:178840 |

> **设计含义**：这 21 条推送在 opencode 版走 `webContents.send`（壳内总线）。迁到 runtime 后，它们的等价物**必须是既有 32 kind 事件的投影**，不得新增 kind（R1）。逐条映射见 §5.5。

### 3.4 工具（39 项）

#### 3.4.1 一方 MCP 服务器与工具（6 个服务器 / 24 个工具）

注册结构：`TOOLS` 以 serverId 为键（`mcp/firstPartyServer.js:1548`），serverId 取 `process.argv[2]`（`:856`），未知 server 退出（`:3654-3658`）。`tools/list` = `:3693-3698`，`tools/call` = `:3699-3719`。

| 服务器 | 工具 | 证据 | 用途 | 内核关系 |
|---|---|---|---|---|
| mcp-legal-data（`firstPartyServer.js:1549`） | search_laws | :1551 | 本机法规库检索（status/category/limit≤20） | mcp；**唯一跳过脱敏的服务器**（:3706） |
| | search_laws_batch | :2248 | 完整检索计划 + RRF 融合（query_groups 8 类 role） | mcp |
| | get_law | :1874 | 法规元数据 + 沿革 + 条文目录 | mcp |
| | get_law_article | :1890 | 单/多条文（article_nos≤20） | mcp |
| | get_law_articles_batch | :3171 | 批量核验 1–32 部法规条文 | mcp |
| | get_law_history | :1955 | 效力状态与修改废止沿革 | mcp |
| | refine_research_candidates | :3576 | 已存结果池内二次检索重排 | mcp |
| | read_research_record | :3592 | 恢复研究记录/事件原文 | mcp |
| | update_research_record | :3602 | 追加研究章节版本（expected_revision） | mcp |
| mcp-case（:1966） | list_cases | :1968 | 列本机案件 | mcp |
| | get_case | :1980 | 案件详情 + 当事人/节点/任务/证据 | mcp |
| mcp-workspace（:1997） | list_case_files | :1999 | 列工作区证据与解析状态 | mcp |
| | search_workspace | :2005 | 已解析材料检索 | mcp |
| | read_case_material | :2018 | 读一份证据全文 | mcp |
| | list_skill_resources | :2030 | 列 Skill 包文件 | mcp |
| | read_skill_resource | :2037 | 读 Skill 文本资源（不执行脚本） | mcp |
| | search_skill_resources | :2067 | Skill 资源内搜索 | mcp |
| mcp-doc（:2091） | list_documents | :2093 | 列文书 | mcp |
| | get_document | :2105 | 读文书正文 | mcp |
| | search_documents | :2115 | 标题/正文检索 | mcp |
| | read_document_attachment | :2124 | 读未归档附件解析文本 | mcp |
| mcp-schedule（:2149） | list_schedule | :2151 | 查日程（from/to/case_id） | mcp |
| | list_tasks | :2174 | 只读待办 | mcp |
| mcp-compliance（:2193） | check_party_conflict | :2195 | 利益冲突名称核查 | mcp |

**与主仓工具面的量级对照**：主仓 `ALLOWED_TOOL_NAMES`（`tool-allowlist.ts:131-141`）静态族合计 **54 个**（legal 11 + gui 8 + mcp 代理 4 + knowledge 14 + memory 4 + learning 6 + attachment 3 + delegation 1 + codex-auth 3）。opencode 版 24 个一方工具中，**0 个**与主仓同名——两套工具面完全不相交。

#### 3.4.2 远程 MCP 插件（3 项）

| 插件 | 证据 | 端点 | 子服务器数 |
|---|---|---|---|
| qcc（企查查） | `mcp/plugins.js:35-64` | `agent.qcc.com/mcp/{server}/stream` | 10（:53-62） |
| pkulaw（北大法宝） | `mcp/plugins.js:65-93` | `apim-gateway.pkulaw.com/{server}` | 9（:83-91） |
| yuandian（元典） | `mcp/plugins.js:94-114` | `open.chineselaw.com/mcp`（静态头 :114） | 1 |

插件凭据键：`mcp.plugin.{id}.{field}` / `mcp.custom.{id}.{field}`（`plugins.js:122-127`），env 名 `JUSCITE_MCP_{PLUGIN}_{FIELD}`（:128-136）。

#### 3.4.3 opencode agent 定义（10 项）

`resources-extras/app/.opencode/agent/` 下 10 个 md，**1 主代理 + 9 子代理**（YAML frontmatter + 正文即系统提示词）。全部未声明 `model:`（`model:` 零命中）。

| 文件 | 行数 | mode | 职责 |
|---|---|---|---|
| juscite.md | 30 | primary（:3） | 统一 AI 入口（9 项 tools 全 false，:4-13） |
| juscite-doc.md | 22 | subagent（:3） | 文书起草与润色（11 项 tools 全 false） |
| juscite-evidence.md | 11 | subagent | 证据目录/缺失提示/质证分析 |
| juscite-precedent.md | 11 | subagent | 类案检索与裁判要旨归纳 |
| juscite-schedule.md | 11 | subagent | 开庭/期限梳理与庭前准备 |
| juscite-statute.md | 29 | subagent | 法条检索与条文释义 |
| juscite-statute-research.md | 35 | subagent | 连续法规研究（temperature:0） |
| juscite-statute-retrieval.md | 27 | subagent | 内置法规检索执行器 |
| juscite-statute-reviewer.md | 28 | subagent | 证据与成稿审校器 |
| juscite-statute-writer.md | 26 | subagent | 证据核验与成稿执行器 |

**两套重复交付事实**：`juscite-opencode版/runtime/resources/app/.opencode/agent/` 与 `.../juscite-opencode-组员跑路前作品/runtime/resources/app/.opencode/agent/` 内是**旧品牌版**（`cn-ref-*`/`channel-*`），与 `source/resources-extras` 的 `juscite-*` 版**逐行仅差 1–4 行品牌 token**（`Juscite`↔`channel`/`cn-ref`），无语义差异。旧品牌判定依据：`source/tools/verify.ps1:23` 把 `channel/channel/cn-ref/legacy-a/legacy-b` 列为「旧标识残留」。

#### 3.4.4 随包二进制（2 项）

| 二进制 | 大小 | 证据 | 调用方式 |
|---|---|---|---|
| `opencode.exe` | 179,998,248 B | `main.js:194255-194273`（解析）、`194318-194330`（`AgentRuntime`） | `spawn(bin, ["serve","--hostname",host,"--port",port])`（`agent.js:104-113`），env `OPENCODE_SERVER_PASSWORD`，就绪探测 `/global/health` |
| `redaction-ocr.exe` | 113,685,166 B | `main.js:194274-194300`（解析 + sha256 强制校验） | `spawn(exe,[...,"--job-dir",<jobRoot>])`（`main.js:191735`、`191812`），**参数走 stdin JSON**（`{version,method:"process",input,outputDir,dpi,password?}`），协议 `version:1`，超时 30 min，sha256 = `a8068392…f3f9` |

### 3.5 运维（4 个族）

| 族 | 证据 | 内容 |
|---|---|---|
| 完整性校验链 | `source/tools/verify.ps1:22-96` + `integrity-hashes.txt:1-48` | 4 阶段：旧标识残留扫描（:22-32，7 模式）、哈希校验（:35-56，48 条基线）、分发产物（:59-61）、安装链路可选（:64-93）。**排除** `.exe`/`.woff`（:39）——两个二进制不在哈希基线内 |
| 许可校验链 | `license.js:190/276/281-287/294-297/298/310-313/350-359/361-399` | 纯本地 Ed25519 验签（无远端校验调用）+ 设备指纹绑定（`sha256("juscite-device-v2"\|MachineGuid\|baseboardSerial)`，:266-270）+ 防时钟回拨 last_seen（:361-399）+ 服务端吊销标记（:350-359）。**`assertAiAllowed` 空实现**（:203-205，直接 return） |
| 设备身份链 | `deviceIdentity.js:179/190/203-208/215-227` | Ed25519 密钥对，私钥 safeStorage 加密，`mode 0600`，会话签名 `juscite-ai-session-v1\n<deviceId>\n<ts>\n<nonce>` |
| 离线闸 | `main.js:194577-194593` + `179234-179240` + `179192-179203` | 会话层 `onBeforeRequest` + `globalThis.fetch` 覆写双层拦截，`airplane.json` 落盘 |

### 3.6 数据模型（31 张业务表 + 3 张 FTS 虚拟表）

`db.js:135-521` 单字符串 `SCHEMA`，`initDb(dbPath, opts)`（`db.js:533`），WAL（:548），迁移靠 `PRAGMA table_info` 幂等 + `ALTER TABLE`（:557-575），**无 `PRAGMA user_version` / 无 schema_version 自增**。

| 表 | 行 | 服务对象 | 表 | 行 | 服务对象 |
|---|---|---|---|---|---|
| client | 136 | 客户/委托人档案 | chat_session | 273 | AI 对话会话 |
| case | 149 | 案件主档 | chat_message | 281 | AI 对话消息 |
| case_party | 169 | 当事人与角色 | ai_artifact | 292 | AI 产出物 |
| case_stage_event | 177 | 案件阶段节点 | doc_ai_turn | 302 | 文档 AI 逐轮 |
| document | 185 | 文书（含正文） | mcp_registry | 315 | MCP 服务器注册 |
| document_version | 198 | 文书版本快照 | citation | 326 | 引证/法条引用 |
| evidence | 210 | 证据材料 | audit_log | 339 | 审计链（prev_hash/hash） |
| evidence_catalog | 225 | 证据目录版本 | privacy_context | 352 | 脱敏上下文 |
| task | 236 | 待办 | privacy_rule | 363 | 脱敏规则 |
| schedule_event | 245 | 日程/开庭/截止 | privacy_entity | 380 | 实体假名映射 |
| conflict_check | 258 | 利益冲突命中 | redaction_source | 393 | 脱敏源台账 |
| redaction_job | 422 | 脱敏任务 | redaction_derivative | 441 | 脱敏副本 |
| redaction_job_artifact | 458 | 受控临时制品 | redaction_review_action | 469 | 人工复核动作 |
| pending_ai_request | 480 | 待发 AI 请求（密文） | case_note | 494 | 案件工作笔记 |
| evidence_text | 504 | 证据全文（检索源） | app_meta | 511 | 引导/迁移 KV |
| demo_dataset | 517 | 演示数据已导入标记 | | | |

FTS：`document_fts`（:492）、`evidence_fts`（:502）、`evidence_text_fts`（:503），重建 :756、:783。

**存储路径事实（M2 冲突的根因）**：
- 0.1.0 主库 = `%APPDATA%\Juscite\app.db`（`main.js:194716`）
- 0.1.0 法规库 = `%APPDATA%\Juscite\legal-data\legal.db`（`main.js:178238`、`186429`）
- 0.1.0 子进程亦经 env 传入：`JUSCITE_APP_DB`、`JUSCITE_LEGAL_DB`（`main.js:186428-186429`）
- 主仓 runtime = `~/.juscite/juscite`（`serve-entry.ts:60`、`:81`），另有 `~/.juscite/mcp.json`、`~/.juscite/write_workspace`

---

## 4. 四态对照

### 4.1 四态统计（202 invoke 通道全量）

| 四态 | 项数 | 占比 | 分布（按模块） |
|---|---|---|---|
| ✅ 已等价存在 | **15** | 7.4% | M12 内核对话桥（5：agent 4 + providers:live 1）+ M13 技能（9）+ M04 的 `docs:export`（1） |
| ◐ 部分 | **83** | 41.1% | M14 MCP 中心（14）M16 设置（13）M04 文书（8）M10 待办（7）M11 会话（7）M05 证据（6）M09 日程（5）C-update（5）C-security（5）M08 法规（4）M15 微信（4）M18 支持（4）C-dialog（1） |
| ❌ 缺失待移植 | **91** | 45.0% | M01 案件（17）M06 脱敏（16）M07 隐私（14）M04 文书/证据目录（12）M02 当事人/阶段/冲突（9）M17 账号（7）M03 客户（5）M20 引导（3）M19 审计（2）M21 离线闸（2）M05 证据（2）M08 法规更新（2） |
| ➖ 不适用 | **13** | 6.4% | window（6）app（2）`files:open`（1）`redaction:derivative:open`（1）`laws:openSource`（1）`legal:search`（已停用，1）`community:get`（1） |
| **合计** | **202** | 100% | 校验：15 + 83 + 91 + 13 = 202 ✅ |

> 复核口径：上表由 §3.2/§3.3 的 26 个分组逐行加总得出（每组「四态」列之和必须等于该组通道数，任一组不符即为记账错误）。

> 计数纪律：四态按**通道**计（不是按模块），因为同一模块内状态可分裂（如 M04：`docs:export` ✅ 而 `docs:versions:*` ❌）。模块级汇总裁见 §5.3。

### 4.2 与主仓 `docs/feature-checklist.md` 62 功能行的对照

**总体事实**：opencode 版的 202 通道面与主仓 62 行清单**几乎不相交**。

| 对照结论 | 说明 |
|---|---|
| 主仓 62 行覆盖 opencode 版的部分 | A1–A12（对话内核）、B1–B6（工具）、C1–C4（知识/记忆/附件）、D1–D3（技能）、F1–F2（调度/学习）、G1–G7（文档办公）、H1–H4（文件工作区）、K1–K3（模型凭据）≈ 与 opencode 版 M12/M13/M14/M16/M18/M10 有功能交集 |
| opencode 版**完全在 62 行之外**的业务 | 案件（M01）、客户（M03）、当事人/阶段/笔记/冲突（M02）、脱敏（M06）、隐私（M07）、本地法规库（M08）、审计链（M19）、引导（M20）、离线闸（M21）、账号（M17）——共 **77 个 ❌ 通道**（91 个 ❌ 中扣掉 M04 12 与 M05 2，这两组部分落在 G/H 组已有能力上） |
| 62 行中**标 ✔ 但落点违反总纲** | **E1–E7（IM 通道 7 行，全部标 `[壳]` ✔）、G1–G7（文档办公 7 行 `[壳]+[资源]`）、H1–H4（文件工作区 4 行 `[壳]`）、L1–L5（运维 5 行 `[壳]`）、F1（`[壳]+[runtime]`）、J1–J3（知识源登录 `[壳]`）**——**共 27 行需要改造**，其中 **14 行完全违规**（E1–E7 + H1–H4 + J1–J3：业务逻辑整体在壳内）、**13 行部分违规**（G1–G7 + L1–L5 + F1：业务判定在壳内但原语层合理）。按总纲 1「壳主进程不承载任何业务」，这 27 行**技术上「已存在」但落点违规，必须一并改造** |

> **这是本设计最重要的结论之一**：主仓 0.2.0 的「62 行 ✔47」账面成绩中，有 **27 行**是建在「壳内业务」这一被否决的地基上。0.3.0 的注册制改造不是「给新功能搭框架」，而是**必须连这 27 行一起重落地基**，否则总纲 1 无法成立。详见 §5.6。

### 4.3 三条反直觉发现（必须先知道，否则设计会跑偏）

**发现 1｜主仓 0.2.0 的壳已经比 opencode 版壳更接近目标架构。**
主仓壳 preload 仅 **186 行 / ~120 方法**，其中核心是 `runtimeRequest(path, method, body)` → IPC `runtime:request`（`packaging/out/asar-src/out/preload/index.cjs:8`）——**已经是「薄 HTTP 代理」形态**。而 opencode 版壳是 202 通道 + 31 张表的**单体**。
→ 设计含义：**不要移植 opencode 版壳的架构**；只移植它的**功能语义**，落到**主仓已有的薄壳 + runtime**骨架上。壳侧改造量因此大幅小于预期。

**发现 2｜0.2.0 壳完全没有 safeStorage，凭据保护出现能力倒退。**
`packaging/out/asar-src/out/main/index.cjs`：`safeStorage` 零命中、`encryptString` 零命中、`keytar` 零命中，而 `apiKey` 命中 84 次；设置落盘为明文 JSON `juscite-settings.json`（`index.cjs:1745`，实测本机存在，7,457 B）。
opencode 版 0.1.0 反而有完整 DPAPI 链路（`secrets.js:152/164` + `userData/secrets.json` + 明文降级禁令 `:186`）。
→ 设计含义：**「钥匙串」不是新增能力，而是回归能力**。K2 凭据必须从壳明文 JSON 迁入 runtime + `host.keychain` capability（§5.2）。这是安全债，不是功能项。
（按红线未读取 `juscite-settings.json` 内容，字段级证据见 §7 U-06。）

**发现 3｜opencode 版没有 Python，整个文书流水线是 JS + 原生二进制重写的。**（v2 已按裁定 C-4 收窄）
两树 `.py` 文件递归搜索**零命中**。主仓 checklist G1/G2/G3（`pipeline.py`/`ocr_agent.py`/内嵌 CPython 3.11.16）在 opencode 版被替换为：`redaction-ocr.exe`（OCR/脱敏）+ `pdfjs-dist`/`pdf-parse`/`mammoth`/`word-extractor`（解析）+ `html-to-docx`/`docx-preview`（导出）+ `@napi-rs/canvas`/`@img`（图像）。
→ 设计含义（v1 结论 + v2 裁定冻结）：**G1–G3 Python 流水线保留，不替换**——业主 2026-11-17 已确认（裁定 C-4），且主仓 G1–G3 有 probe 证据（`probe-g1-pipeline` 8 checks 复核绿）。`redaction-ocr.exe` **只服务脱敏域（M06）**，不外溢到文书生成/OCR 主链。因此 opencode 版的 JS 解析栈**不引入主仓**，避免与既有 Python 链形成双写（R3）。

**发现 4｜（v2 新增）五个自有仓的公开面，比 opencode 版更值得适配。**
实测各仓公开面锚点：

| 仓 | 公开面锚点（实测） | 形态 | 对哪些模块直接可用 |
|---|---|---|---|
| `juris-calculus` | `mcp_manifest.json`：**4 个 MCP 工具** `jc_capabilities`/`jc_evaluate`/`jc_verify_run`/`jc_read_artifact`，`schema_version: "jc/5.0"`，engine 版本 `^5\.x` | **MCP server**（`mcp_server.py`） | 计算类能力；**走主仓既有 `mcp/provider.ts` 注册，零新代码** |
| `legal-cn-core-codices` | 根级 `README.md` 声明「正文载体 Markdown，数据元按 GB/T 47229.2—2026 / GB/T 47277—2026」+ `legal_documents.csv`/`legal_contents.csv`/`legal_relations.csv`/`legal_sources.csv` + `SHA256SUMS` | **数据集**（Markdown 正文 + CSV 元数据 + 校验和） | M08 法规库的**唯一镜像入口** |
| `legal-harness` | `src/legal_harness/application/service.py:40` `class ApplicationService`：`start/status/advance/next_dispatch/decide_task_plan/search_packs`（35,624 B） | **Python service**（run 编排） | run/流水线编排的参考或子进程 |
| `legal-cn-anonymizer` | `src/legal_anonymizer/__init__.py:24` 导出 `deidentify`/`rehydrate`/`Vault`/`Result`/`Span`/`Config`/`available`/`get_provider` | **公开脱敏入口**（Python 包） | M06 脱敏 + M07 隐私（**强适配**，见 §5.7） |
| `legal-cn-cases` | `lcr/public_facade.py:126` `class CasePublicService`：`search/read/stats/comparison/wiki_build/wiki_synthesis/tendencies/court_adjusted/fee_observations/population/import_observations/outcomes/jc_source_packet`；另有 `jc_bridge.py`、`fees.py`、`money.py`、`lance_backend.py` | **向量化数据仓 + 公开服务** | 类案检索、费用观测、jc 联动 |

→ 设计含义：**M06/M07 的算法不该重写**（anonymizer 已有 `deidentify`/`rehydrate`/`Vault`，正好对应 redaction 与 `privacy:restoreText`）；**M08 的数据源不该自建抽取器**（lccc 是唯一镜像入口）。但必须警惕**假适配**：`legal-cn-cases` 是**案例（裁判文书）检索仓**，与 M01 的**律所案件主档**是两个不同对象，误配会让 M01 变成「查不到自己案子」的空壳。此反例已写入 §5.7 尾部，作为 R5 的边界说明。

### 4.4 「落点合规」第五列（新增裁定维度）

任务书要求四态，但四态只回答「有没有」。总纲 1 还需要回答「在哪」。因此我对每个 ✔ 项追加一个裁定：

| 落点裁定 | 含义 | 涉及 |
|---|---|---|
| **合规** | 业务已在 runtime，壳只是 UI 或薄代理 | 主仓 A/B/C/D 组（`[runtime]` 行 34 行）、M12、M13 |
| **违规-需迁移** | 业务在壳内，按总纲 1 必须迁入 runtime 注册模块 | 主仓 E/G/H/J/L 组 + F1（27 行，其中 14 行完全违规）；opencode 版 C-window/C-update/C-security/C-app 中的业务性部分 |
| **合规-保留** | 纯桌面原语，按总纲 3 归 capability | C-dialog 的文件框原语、C-window 的窗口原语、打印/通知/托盘原语 |
| **数据风险** | 落点合规但数据不安全/不隔离 | 发现 2 的明文凭据、§5.4 的 `%APPDATA%\Juscite` 混居 |

---

## 5. 任务 B：逐项映射设计

### 5.1 注册框架（ModuleHost）——先立地基

#### 5.1.1 现状：已有 DI，但注册是静态且单体的

| 现状事实 | 证据 |
|---|---|
| 装配靠 `RuntimeContext` 可选服务注入，20+ 可选字段 | `http-server.ts:96-182` |
| 99 条路由集中在**单个函数** `registerRoutes(router, ctx)` 内 | `http-server.ts:280` 调用、`:452` 定义 |
| 路由匹配 = 首次注册优先（顺序敏感） | `router.ts:2-4`、`:42-68` |
| 工具面 = **静态数组拼接**（9 个族 by hand） | `tool-allowlist.ts:131-141` |
| 动态工具名 = 仅 `registerExternalToolNames`/`registerExternalToolPolicies` 两个函数 | `tool-allowlist.ts:116-124` |
| 能力面 = `/v1/runtime/info` 内手写 `capabilities` 对象（12 个键） | `http-server.ts`（`web/chat/tools/mcp/skills/attachments/memory/knowledge/delegation/auth/review`） |
| 工具目录指纹 = `ToolCatalogMonitor.sync()`，3 个触发点 | `tool-catalog.ts:26-58`（`refresh_skills`/`install_skill`/`mcp_server`/`startup`） |

#### 5.1.2 目标契约（`runtime/src/host/types.ts`，新增）

```ts
/** 一个注册模块 = 一份可声明、可组合、可退役的能力单元。 */
export interface RuntimeModule {
  /** 稳定 id，同时是数据命名空间与路由前缀归属（小写、无点）。 */
  id: string;
  /** 模块自身 schema 版本，与 runtime 版本解耦。 */
  version: string;
  /** 依赖的其它模块 id；宿主按拓扑序 setup，循环依赖直接拒绝启动。 */
  requires?: readonly string[];
  /** 贡献到 /v1/runtime/info.capabilities 的状态（只增键，不改既有键形状）。 */
  capability?: (ctx: ModuleContext) => Promise<CapabilityState>;
  /** 贡献到工具面的模型可调用工具（走 EXACT-NAME 纪律，禁前缀）。 */
  tools?: readonly ToolDecl[];
  /** 贡献到同一 HTTP 面的路由（同一 Router，同一 host guard，同一错误封装）。 */
  routes?: readonly RouteDecl[];
  /** 模块专属数据命名空间的文件根与 DB 文件名。 */
  data?: { dbFile?: string; fileRoot?: string };
  /** 模块库 schema 迁移（模块自有 _module_schema 表，不碰核心库）。 */
  migrations?: readonly Migration[];
  setup?: (ctx: ModuleContext) => Promise<void>;
  dispose?: () => Promise<void>;
}

export interface ToolDecl {
  name: string;                       // EXACT，裸名（如 cases_search）
  policy: 'auto' | 'on-request' | 'never';
  executor: 'runtime' | 'host';       // host = §5.2 的 capability 执行体
  description: string;
  inputSchema: unknown;
  /** executor='runtime' 时：工具体在 MCP executor 进程内，经既有 /v1/* 面回调 */
  invoke?: (ctx: ModuleContext, args: unknown) => Promise<unknown>;
}

export interface RouteDecl {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;                       // 必须以 /v1/<moduleId> 开头（自动校验）
  handler: Handler;                   // 复用 router.ts 的 Handler 签名
}
```

#### 5.1.3 宿主（`runtime/src/host/module-host.ts`，新增）

| 职责 | 实现要点 | 不变量 |
|---|---|---|
| 注册 | `register(mod)`：重复 id 拒绝；`requires` 悬空引用拒绝；`routes[].path` 前缀不符拒绝 | 失败即**启动失败**，不静默降级 |
| 排序 | `requires` 拓扑排序，同层保持注册声明顺序 | 确定性：同一输入集合 → 同一顺序 |
| 挂载 | `mount(router)`：先挂 `core`（现有 99 条），再按拓扑序挂模块 | **既有 99 条路由相对顺序逐位不变** |
| 能力 | `capabilities()` 合并；模块键冲突拒绝 | 既有 12 个 capability 键形状零变更 |
| 工具 | `tools()` 合并进 `ALLOWED_TOOL_NAMES` 等值集 + 调用 `toolCatalog.sync('module_register')` | **EXACT-NAME**；新增触发点加入 `ToolCatalogTrigger` 联合类型 |
| 数据 | 分配 `dataDir/modules/<id>/`、`dataDir/modules/<id>.db` | 数据层唯一入口，模块不得直连他模块 DB |
| 退役 | `dispose()` 逆序；`JUSCITE_MODULES=off:<id>` 单模块关闭 → 对应路由 503 + capability `disabled` | 关闭是**具名可用性降级**，绝不是 404 或假成功 |

#### 5.1.4 顺序不变量怎么验收（这是最容易翻车的地方）

现有代码里有 **11 处显式顺序依赖注释**（例：`http-server.ts:942`、`:964-965`、`:976`：`/v1/attachments/diagnostics` 必须在 `/v1/attachments/:id` 之前，`/v1/memory/diagnostics` 同理）。一次贸然重排就会让 `:id` 吞掉静态路由。

**验收探针 `probes/probe-host-route-table.mjs`（草案）**：
1. 启动 runtime（stub delegate，`--insecure`，临时 dataDir）；
2. 从宿主导出的 `router.snapshot()` 取 `[{method, path}]` 有序数组；
3. 断言：**前 99 项 sha256 == 基线常量**（换核前快照）；
4. 断言：模块路由全部在第 99 项之后，或落在「无遮蔽位置白名单」内；
5. 断言：不存在同 method 的 `:param` 段数相同且互为遮蔽的规则对；
6. 断言：`capabilities` 的 12 个既有键逐个 deep-equal 基线；
7. 断言：`ALLOWED_TOOL_NAMES` ⊇ 基线 54 个，且新增项全来自已注册模块的 `tools[].name`。

这条探针是 B1 批次的**唯一放行门**。

### 5.2 壳专属能力的统一 capability 注册（六能力，一次设计）

#### 5.2.1 统一记录（`runtime/src/host/capability.ts`，新增）

```ts
export interface CapabilityRecord {
  id: string;                    // host.notification / host.tray / host.print-pdf ...
  title: string;
  /** 谁执行：runtime 进程内，或壳进程（Electron 原语）。 */
  executor: 'runtime' | 'host';
  /** 触发面：turn = 模型/回合可触发（注册为工具）；ui = 用户界面可触发。 */
  scope: 'turn' | 'ui';
  /** host.executor 时的 Electron 原语名，用于审计与策略。 */
  primitive?: string;
  policy: 'auto' | 'on-request' | 'never';
  /** 供 /v1/runtime/info.capabilities 的既有形状。 */
  state: { status: 'available' | 'disabled' | 'unavailable'; enabled: boolean };
}
```

#### 5.2.2 六能力登记表（v2：落点列已按裁定 C-1 改写）

> **v2 落点口径变更**：v1 时「壳执行」意味着「改打包产物 `out/main/index.cjs`」，在红线「壳源 bundle 不改」下不可施工；裁定 C-1 之后，壳成品全量逆向为 `shell-source/` 可编译工程，`executor:'host'` 的落点统一改为 **「逆向后的壳源码工程内正常实现」**——即正常写 TS、正常构建、正常验收。**capability 注册设计与 2 条新路由（声明面 + 裁决面）不变。**

| id | Electron 原语 | scope | policy | 现状（0.1.0） | 现状（0.2.0 主仓） | v2 落点 |
|---|---|---|---|---|---|---|
| `host.tray` | `Tray` + `Menu` | ui | auto | ✅ `main.js:194389-194404` | ✅ Tray 23 处命中 | `shell-source/` 内正常实现 |
| `host.notification` | `Notification` | turn + ui | auto | ✅ `main.js:188532-188537` / `reminders.js:66-74` | ✅ L4 `notification:turn-complete` | `shell-source/` 内正常实现 |
| `host.print-pdf` | `webContents.printToPDF` | turn | on-request | ✅ `main.js:190245-190281` | ✅ `printToPDF` 1 处命中 | `shell-source/` 内正常实现 |
| `host.keychain` | `safeStorage` | turn + ui | on-request | ✅ `main.js:178883-178914` / `secrets.js` | ❌ **零命中（能力倒退，见发现 2）** | `shell-source/` 内**新建 safeStorage 链**（还债，裁定 C-4） |
| `host.updater` | `autoUpdater` + `electron-updater` | ui | on-request | ✅ `main.js:189607-189846` | ◐ L1 有 5 通道，`updater` 23 处但 `autoUpdater` 0 处（自研 HTTP 更新） | `shell-source/` 内正常实现（保留既有自研 HTTP 更新形态） |
| `host.file-dialog` | `dialog.showOpenDialog/showSaveDialog` | ui | auto | ✅ 13 处调用点 | ✅ `showOpenDialog` 2 / `showSaveDialog` 4 | `shell-source/` 内正常实现 |

> **`host.keychain` 的施工口径（裁定 C-4 的还债项）**：0.2.0 的明文 JSON 设置（`juscite-settings.json`）在 `shell-source/` 重建时**必须**改为：密文经 `safeStorage` 封装、明文落盘即拒绝（照 0.1.0 `secrets.js:186` 的 `shouldRejectPlaintextFallback` 语义），且**密钥索引与审计留在 runtime**（`capabilities['host.keychain']` 为唯一真源）。验收断言：重建后的壳产物中 `safeStorage` 命中数 > 0、`apiKey` 明文写入路径为 0。

> 窗口原语（`window:*` 6 通道）、应用偏好（`app:preferences:*` 2 通道）、凭据访问状态机（`security:credentialAccess:*` 5 通道）**不单独立项**，作为 `host.window` / `host.keychain` 的子操作归并——这正是「不为单功能开特例」。

#### 5.2.3 两条执行路径（都不新增协议、不新增 SSE kind）

**路径 A｜turn 触发（模型可用能力）**

一个「模型要壳去打印 PDF」的调用必须**跨进程往返**，而现有面里的往返范本只有一个：**审批门**（`approval-gate.ts` 把请求 park 住 → SSE 下发 → 壳 `POST /v1/approvals/{id}` 裁决 → 被 park 的调用继续）。本设计**完整照抄该范本**，不发明新机制：

```
模型 → 内核 → MCP executor（juscite-gui 独立进程）
     → 该工具 executor='host'：不在本进程执行，向 runtime park 一次「宿主调用」
runtime → 复用既有 P1 事件 tool_call_ready（types.ts:126）作为下行信号
        → SSE 推给壳（同一 seq/重放/心跳路径）
壳执行 Electron 原语（无业务判断）
壳 → POST /v1/host/calls/{callId}  { ok, output, isError }      ← 新增路由（同族内部面）
runtime → 唤醒被 park 的调用 → MCP executor 拿回结果 → 照常走 tool_result 收敛
        → 既有 tool_call_finished / item_completed；流式部分仍走既有 /v1/runtime/tool-updates
```

证据链：
- **下行不新增 kind**：`tool_call_ready` 已在 `opencode-delegate.ts:847-855` 真实发射，语义就是「内核已决定并已浮出某次工具调用」，正是宿主执行所需的下行信号（P1 既有，`types.ts:126`）。
- **parking 不新增机制**：`approval-gate.ts`（9,905 B）已实现「park → 下发 → HTTP 裁决 → 继续」的全链，且 `POST /v1/approvals/{id}` 已是既有路由；宿主调用门只是**同一模式的第二个实例**。
- **流式不新增**：`tool-stream.ts:75-152` 的 `/v1/runtime/tool-updates` 已有完整校验（turn 必须 running、callId 必须属该 turn、工具名必须匹配、输出受 `boundToolOutput` 约束、每调用 2000 帧上限）。
- **超时/拒绝语义照抄审批门**：壳不可达或超时 → 该次调用以具名错误收敛（不得挂死 turn，也不得静默假成功）。

> **诚实标注**：路径 A 不是「零新增路由」。它需要 **1 条** 新路由（`POST /v1/host/calls/{callId}`，裁决面孔）。这是总纲「统一 capability 注册」在本协议面内的最小落地成本——**一次设计、六能力共用**，而不是每个能力各开一条。

**路径 B｜UI 触发（用户点击）**

```
渲染层 → preload（薄代理，无白名单业务逻辑）
      → 壳主进程：查 runtime 提供的能力表 → 执行原语 → 结果回渲染层
runtime 侧：POST /v1/host/capabilities（壳启动时一次性声明）→ 校验 → 记入 registry
           GET /v1/runtime/info → capabilities['host.*']  = 唯一真源
```

**新增契约面清单（严格最小，共 3 项）**：

| # | 新增 | 形态 | 为什么不是「第二套协议」 |
|---|---|---|---|
| 1 | `POST /v1/host/capabilities` | 1 条新路由（声明面），同一 Router / 同一 Host guard / 同一 Bearer / 同一错误封装 | 它是现有 `/v1/runtime/*` 内部面的同族成员（对等 `POST /v1/runtime/tool-updates`、`/v1/runtime/approvals/ask`），不是独立服务 |
| 2 | `POST /v1/host/calls/:callId` | 1 条新路由（裁决面），parking 语义照抄审批门 | 与 `POST /v1/approvals/:id`、`POST /v1/user-inputs/:id` 同一族、同一形状、同一收敛路径 |
| 3 | `capabilities['host.*']` | 既有 `capabilities` 对象的**新增键**，沿用既有 `{status, enabled}` 形状（`types.ts:394-400`） | 0.2.0 已在做「键只增不改」（`web/chat/tools/mcp/skills/attachments/memory/knowledge/delegation/auth/review` 12 键），本设计延续同一演进规则 |

**明确不做**：不新增 SSE kind（R1）；不做通用 RPC 隧道（R2）；不为六能力各开一条路由（总纲 3）；不让壳持有任何业务判断（总纲 1）。

### 5.3 业务模块逐项映射设计（21 模块）

> 每个模块给出 7 个字段：目标落点 / 注册方式 / 复用主仓既有契约与模块 / 数据边界 / 验收探针草案 / 风险 / 工作量（S ≤ 3 人日，M ≤ 10 人日，L > 10 人日）。

#### M01 案件主档（17 通道，❌17）

| 字段 | 内容 |
|---|---|
| 目标落点 | runtime 注册模块 `cases`（`runtime/src/modules/cases/`）——【已搬入 2026-11-18 甲批 10 通道 + 2026-11-19 B4 后续 7 通道 = §3.2 M01 17 通道全量】模块 id=juscite.cases.registry，探针=probes/probe-c3-cases.mjs（39 checks）+ probes/probe-b4-cases-deep.mjs（40 checks，7 通道逐通道断言）全绿；顺延通道数口径 = 7 非 8（ER-C4-a：内核 3 + 目录导入 4），内核 3 通道执行面具名顺延 B5 M07 脱敏会话 + 批6a M12 桥 |
| 自有仓适配 | ⚠ **无整仓适配**：`legal-cn-cases` 是**案例检索仓**、不是律所案件管理（假适配反例见 §5.7 尾）。可借：`lcr/fees.py`、`lcr/money.py` 的费用/金额计算口径；判例线索**经 M04 的类案检索**取得，不侵入案件主档 |
| 注册方式 | `routes`: `/v1/cases`(GET/POST)、`/v1/cases/:id`(GET/PATCH/DELETE)、`/v1/cases/:id/detail`、`/v1/cases/search`、`/v1/cases/:id/summary|strategies|risk`、`/v1/cases/import/{scan,analyze,create}`、`/v1/cases/:id/autofill`、`/v1/cases/recognize-contract`；`tools`: `cases_search`/`cases_get`/`cases_create`/`cases_update`（policy auto/auto/on-request/on-request）；`capability`: `capabilities.modules.cases` |
| 复用主仓 | `Router`+`Handler`（`router.ts:15-34`）；错误封装 `RuntimeApiError`/`ERROR_CODES`（`types.ts:308-340`）；审批门 `approval-gate.ts`（`on-request` 工具自动入闸）；`path-guard.ts:2323` 的路径守卫；`tool-catalog.ts` 指纹（新增 `module_register` 触发点）；事件用**既有** `item_created`/`thread_updated`（不新增 kind） |
| 数据边界 | `dataDir/modules/cases.db`（表 `case`/`case_party`/`case_stage_event`/`case_note`/`conflict_check`）+ `dataDir/modules/cases/<caseId>/`（`documents|evidence|notes|outputs` 四子目录，含 `case.yaml`/`AGENTS.md`）。**禁止**写核心 `store.db`；`audit_log` 由 M19 统一提供（跨模块只走 host API） |
| 验收探针 | `probe-m01-cases.mjs`：CRUD 全通 + 列表分页 + `detail` 11 域聚合字段逐个断言 + 删除时路径守卫拒绝 `..`/保留名 + 并发建案 id 唯一 + 数据只落 `modules/cases.db`（扫核心库无 `case` 表）；回归断言 `%APPDATA%\Juscite\app.db` **未被打开**（M2） |
| 风险 | **高**——`detail` 聚合 11 张表，跨模块耦合最重；`cases:autoFill`/`recognizeContract` 依赖内核抽取，需先把 M12 桥接到位；`cases:delete` 带磁盘删除，路径守卫必须逐字节对齐原实现（`pathGuard.assertSafeSegment`） |
| 工作量 | **L** |

#### M02 当事人 / 阶段 / 笔记 / 冲突（9 通道，❌9）

| 字段 | 内容 |
|---|---|
| 目标落点 | `cases` 的子资源路由（**不单开模块**，避免跨模块事务）——【已搬入 2026-11-18】随 juscite.cases.registry 一并搬入（parties/stages/notes/conflicts 子资源路由，20 条中占 10 条），探针=probes/probe-c3-cases.mjs |
| 自有仓适配 | 法院/程序节点分类借 `legal-cn-cases/lcr/courts.py`；法规类别借 lccc 的 18 类分类口径（`legal-cn-core-codices/README.md` 的 GB/T 47229.2 数据元）。当事人/阶段实体关系**不重造** |
| 注册方式 | `routes`: `/v1/cases/:id/parties`(GET/POST)、`/v1/cases/:id/parties/:partyId`(DELETE)、`/v1/cases/:id/stages`(POST)、`/v1/cases/:id/stages/:stageId/{complete,date}`、`/v1/cases/:id/notes`(POST)、`/v1/conflicts`(GET/POST resolve)；`tools`: `party_conflict_check`（policy auto，对齐 opencode 版 `check_party_conflict`） |
| 复用主仓 | 同上；冲突检查复用 C2 知识库检索面做名称归一（`knowledge/` 模块族） |
| 数据边界 | 同 `cases.db`（同库事务是必要的：`parties:add` 同时写 `case_party`+`conflict_check`+`client`+`audit_log`） |
| 验收探针 | `probe-m02-parties.mjs`：加当事人自动触发冲突记录 + 冲突命中写入 `conflict_check` + `stage:add` 联动 `schedule_event` + 笔记不进 `evidence` 表 |
| 风险 | 中——四表联动；`client` 属于 M03，需 M02↔M03 同库或 host API 事务 |
| 工作量 | **M** |

#### M03 客户档案（5 通道，❌5）

| 字段 | 内容 |
|---|---|
| 目标落点 | `clients` 模块——【已搬入 2026-11-18】模块 id=juscite.clients.book，探针=probes/probe-c3-clients.mjs（23 checks 全绿；删客户软引用保护 409 不级联） |
| 自有仓适配 | ➖ **无适配**：五个自有仓均无「客户」概念（律所私域数据）。按 R5 属「1、2 都不行 → 新写」，理由写明 |
| 注册方式 | `/v1/clients`(GET/POST)、`/v1/clients/:id`(PATCH/DELETE)、`/v1/clients/:id/cases`；`tools`: `client_list`（auto） |
| 复用主仓 | `Router`/`RuntimeApiError`/审计接口（M19） |
| 数据边界 | `dataDir/modules/clients.db`（`client`）——但与 M02 的 `conflict_check` 有引用，采用**软引用 + host API 校验**，不建跨库外键 |
| 验收探针 | `probe-m03-clients.mjs`：删客户时对已有案件返回具名 `conflict` 而非级联删（原版 `clients:delete` 亦先查 `clientCases`） |
| 风险 | 低—中（跨库引用设计） |
| 工作量 | **S** |

#### M04 文书与证据目录（21 通道，◐18/❌13，净 ◐）

| 字段 | 内容 |
|---|---|
| 目标落点 | `documents` 模块 + 复用既有导出能力——【已搬入 2026-11-18】模块 id=juscite.documents.shelf，探针=probes/probe-c3-documents.mjs（44 checks 全绿；20 路由=CRUD/search/trash 三态/版本三通道/AI 轮次四通道/证据目录三通道；docs:export 与 evidenceCatalog:export 两通道**具名不落 runtime**——port-plan 四态即 ✅ 壳侧已等价存在，runtime 重复建设即导出双写违反 R3；正文镜像 .md=DB 唯一真源的消费侧落盘；lccc 编码口径已借、**类案检索适配 legal-cn-cases 具名未接**（外部自有仓默认不碰红线，探针零外部仓依赖）） |
| 自有仓适配 | 正文载体与数据元借 **lccc**（Markdown 正文 + GB/T 47229.2—2026 / GB/T 47277—2026 编码口径）；法规引用关系借 `legal_relations.csv`/`legal_sources.csv`；**类案检索适配 `legal-cn-cases` `CasePublicService.search/read`**（`public_facade.py:162/315`），不重写检索 |
| 注册方式 | `/v1/documents`(GET/POST)、`/v1/documents/:id`(GET/PATCH/DELETE)、`/v1/documents/search`、`/v1/documents/:id/versions`(GET/POST)、`/v1/documents/:id/versions/:v/rollback`、`/v1/documents/:id/ai-turns`(GET/POST/PATCH/DELETE)、`/v1/documents/trash`(GET)、`/v1/documents/:id/{restore,purge,export}`、`/v1/evidence-catalogs`(GET/POST)、`/v1/evidence-catalogs/:id/export`；`tools`: `document_list`/`document_get`/`document_search`/`evidence_catalog_get` |
| 复用主仓 | **G4 文书导出链**（`write:export`/`document:export-markdown`/`legal-research:export-word`）保留在壳，走 `host.file-dialog` + 既有 `runtimeRequest`；`resolve_legal_document_template`/`document_skill_execute`（`tools/document-skill.ts` 21KB、`tools/legal-templates.ts` 27KB）作为生成后端复用；`sanitizeHtml` 净化从壳迁入 runtime（`ipc.js` 侧现为壳内调用） |
| 数据边界 | `dataDir/modules/documents.db`（`document`/`document_version`/`doc_ai_turn`/`evidence_catalog`）+ `dataDir/modules/documents/<docId>/`（正文镜像 `.md`）。**导出文件落用户选择路径，不入数据层**（一次性产物，不双写） |
| 验收探针 | `probe-m04-documents.mjs`：版本保存/回滚一致性 + 软删→恢复→彻底删三态 + AI 轮次 apply 标记 + 导出经 `host.file-dialog` 且 `validateExportOutPath` 规则保持（仅 `.docx/.pdf/.md`、须在工作区、需 `JUSCITE_ALLOW_EXPORT_OUTPATH=1`） |
| 风险 | **中—高**：`docs:updateContent` 会写 `redaction_source` 为 `stale`（`ipc.js:157726`），M04 与 M06 有真实耦合，必须先定「红act 失效通知」的跨模块接口；FTS 三表需模块库自建 |
| 工作量 | **L** |

#### M05 证据与文件（9 通道，◐7/❌2/➖1）

| 字段 | 内容 |
|---|---|
| 目标落点 | `evidence` 模块（数据面）+ 复用主仓 H 组文件工作区能力——【已搬入 2026-11-18】模块 id=juscite.evidence.board，探针=probes/probe-c3-evidence.mjs（26 checks 全绿；from-path 上传语义（dialog 文件框原语具名不实现）、副本工作区 root 内 + 全文检索=确定性 LIKE（FTS5 unicode61 不切 CJK 词，中文两字词 MATCH 恒空，具名弃 FTS 表）+ extract 非 .txt/.md 具名 501（G1–G3 Python 链保留不重写，裁定 C-4）） |
| 自有仓适配 | 文档解析与 span 结构化借 `legal-cn-anonymizer` 的 `formats.py`/`spans.py`；**向量化索引不适用**——`legal-cn-cases` 的 lance 索引是**案例库**索引（`indexers_lance.py`/`lance_backend.py`），不是本案卷宗 |
| 注册方式 | `/v1/evidence`(GET/POST)、`/v1/evidence/:id`(DELETE)、`/v1/evidence/:id/{text,extract,tag}`、`/v1/evidence/search`、`/v1/evidence/:id/image-data`；`tools`: `evidence_list`/`evidence_read`（auto）/`evidence_search` |
| 复用主仓 | **主仓 H1–H4 已 ✔ 且落点合规-需迁移**：`file:read-workspace`/`file:write-workspace`/`file:watch-workspace`（`preload/index.cjs:49-62`）+ `filesystem-mcp-node-entry.cjs`（16,790 B）作为**工作区文件原语**迁入 runtime 后由 M05 调用；**不要重写文件 IO** |
| 数据边界 | `dataDir/modules/evidence.db`（`evidence`/`evidence_text`）+ `dataDir/workspace/cases/<caseId>/evidence/`（原件副本）。`files:open`/`files:imageData` 属桌面原语 → `host.file-dialog`/`host.shell` |
| 验收探针 | `probe-m05-evidence.mjs`：上传→解析→全文检索→标记全链 + `evidence_text_fts` 命中 + 目录逃逸拒绝（`resolveEvidencePathIn` 语义保持）+ 文件落点绝不跨出 `workspace/cases/<id>/evidence/` |
| 风险 | 中：文件监视在本仓是 `fs.watch`（opencode 版零 file-watch 实现，`workspace.js` 无 chokidar → 见 U-04），迁移后需明确「谁负责监视」 |
| 工作量 | **M** |

#### M06 脱敏（17 通道，❌16/➖1）

| 字段 | 内容 |
|---|---|
| 目标落点 | `redaction` 模块 + `host.print-pdf`/`host.file-dialog`（导出与预览） |
| 自有仓适配 | ✅ **强适配 `legal-cn-anonymizer`**（公开脱敏入口）：`deidentify`/`Span`/`providers`/`profiles`（`src/legal_anonymizer/__init__.py:24`）。**检测与替换引擎不重写**；`redaction-ocr.exe` 只补**页面/OCR 域**（裁定 C-4 明确其边界），二者不重叠、不双写 |
| 注册方式 | `/v1/redaction/sources`(GET/POST pick)、`/v1/redaction/jobs`(GET/POST)、`/v1/redaction/jobs/:id/{cancel,finalize,confirm,return-to-review}`、`/v1/redaction/jobs/:id/review`(GET)、`/v1/redaction/jobs/:id/review/{page,thumbnail}`、`/v1/redaction/jobs/:id/review/save|decision`、`/v1/redaction/derivatives/:id/{open,export}`；`tools`: `redaction_start`(on-request)/`redaction_status`(auto) |
| 复用主仓 | 进程治理模式复用主仓 `delegate/opencode-runtime.ts`（sidecar spawn/kill/就绪探测）；**完整性子进程调用照抄 opencode 版 `main.js:191722-191724`（每次调用前比 sha256）**；任务进度推送用既有 `pipeline_stage` kind（`types.ts:136`，P1 已有，专为流水线阶段设计） |
| 数据边界 | `dataDir/modules/redaction.db`（6 张 redaction 表 + `privacy_context` 引用）+ `dataDir/modules/redaction/{sources,jobs,derivatives}/`。`redaction-ocr.exe` 与其 sha256 **必须走 `resources-extras` 随包路径**，不进 dataDir |
| 验收探针 | `probe-m06-redaction.mjs`：源台账→任务→页面产物→人工复核动作→派生导出全链 + 取消中途任务状态收敛 + `pipeline_stage` 事件承载进度 + **二进制完整性失败时必须具名拒绝启动任务**（不得静默跳过校验）+ 超时 30 min 可注入短值测试【已落 2026-11-19 批4，74 checks：完整性面=引擎入口/来源快照/导出件三面具名拒绝——redaction-ocr.exe 二进制本体裁定不接（C-4），页面域具名顺延；评审介质=脱敏产物假名 token 分页】 |
| 风险 | **最高**：新随包二进制（113 MB）+ 强制 sha256 校验 + 30 min 长任务 + 取消/清理 + 密文密钥 `redaction.dataKey.v1`。需独立批次与专属探针 |
| 工作量 | **L**（≥ 3 人周，建议单独批次 B5） |

#### M07 隐私规则与实体映射（14 通道，❌14）

| 字段 | 内容 |
|---|---|
| 目标落点 | `privacy` 模块（与 M06 同域，但独立注册以便单独关闭） |
| 自有仓适配 | ✅ **强适配 `legal-cn-anonymizer`**：`Vault` ↔ `privacy_entity` 假名映射、`rehydrate` ↔ `privacy:restoreText`、`Config`/`profiles` ↔ `privacy_rule`、`mapping.py` ↔ `mapping_version`。**可逆假名算法不重造**；规则文件格式优先兼容其 `profiles/` 而非 opencode 版 `.lvrules` |
| 注册方式 | `/v1/privacy/contexts`(GET)、`/v1/privacy/rules`(GET/POST)、`/v1/privacy/rules/:id`(PATCH/DELETE)、`/v1/privacy/rules/export|import`、`/v1/privacy/entities/restore-text`、`/v1/privacy/pending`(GET/POST)、`/v1/privacy/pending/:id/{resume,discard}`、`/v1/privacy/preflight`(POST)；`tools`: `privacy_rule_list`(auto) |
| 复用主仓 | A7 用户输入门（`user-input-gate.ts`）承载 `privacy:preflight` 的「请用户确认」交互；`approval-gate.ts` 承载规则导出/导入的 on-request 门 |
| 数据边界 | `dataDir/modules/privacy.db`（`privacy_context`/`privacy_rule`/`privacy_entity`/`pending_ai_request`）。**`value_cipher`/`prompt_cipher` 的密钥走 `host.keychain`**（明文绝不落库） |
| 验收探针 | `probe-m07-privacy.mjs`：规则 CRUD + 导出包加解密往返 + 假名映射可逆 + `pending_ai_request` 的 prompt 在库内为密文（读 DB 断言不含明文）+ 规则导入的加密包校验失败必须具名拒绝 |
| 风险 | **高**：涉及密文与个人信息；`preflight` 与内核投递耦合（`privacy:preflight` → 是否允许把内容发 AI） |
| 工作量 | **L** |

#### M08 法规库（8 通道，◐4/❌2/➖1/停用 1）

| 字段 | 内容 |
|---|---|
| 目标落点 | `legal-library` 模块 |
| 自有仓适配 | ✅ **强适配 lccc（唯一镜像入口）**：Markdown 正文 + `legal_documents/legal_contents/legal_relations/legal_sources.csv` 元数据 + `SHA256SUMS` 校验；**不自建抽取器，不导入 opencode 版 `legal.db`**。法条适用的计算/核验适配 `juris-calculus` 的 `jc_evaluate`/`jc_verify_run`（MCP，见 M14） |
| 注册方式 | `/v1/legal-library/{status,facets,search,documents/:id}`、`/v1/legal-library/update/{check,install}`；`tools`: **对齐 opencode 版 9 个法规工具名**（`search_laws` 等，EXACT-NAME 注册） |
| 复用主仓 | **B5 pkulaw 面**（`mcp/pkulaw-fallback-auth.ts` 10KB、`mcp/provider.ts` 32KB）作为**外部法规源**并存；C3 citation-engine/citation-verifier 复用为引注落账；`retrieval-limit.ts` 预算器复用 |
| 数据边界 | `dataDir/modules/legal-library/legal.db`（本地 SQLite + FTS5，四表 `legal_meta`/`legal_document`/`legal_article`/FTS）。**原 `%APPDATA%\Juscite\legal-data\legal.db` 不读不迁**（M2 红线），首次启动从随包只读副本 `resources-extras/legal-data/bundle/legal.db` 复制 |
| 验收探针 | `probe-m08-legal.mjs`：库版本/文档数/条文数断言 + FTS 检索命中排序 + 清单验签（Ed25519）失败拒绝安装 + 增量补丁应用后 integrity 校验 + 9 个工具名 EXACT 注册且不被前缀猜测放行 |
| 风险 | 中—高（远端签名更新链 + 大库文件）；但**无个人数据**，风险等级低于 M06/M07 |
| 工作量 | **M** |

#### M09 日程（5 通道，◐5）

| 字段 | 内容 |
|---|---|
| 目标落点 | `schedule` 模块 |
| 自有仓适配 | 期间/期限计算口径可借 `legal-cn-cases/lcr/fees.py`、`money.py` 与 `legal-harness` 的 run 节点时间模型；**待评估**（见 U-16）。🈚 整仓适配 |
| 注册方式 | `/v1/schedule`(GET/POST)、`/v1/schedule/:id`(PATCH/DELETE)、`/v1/schedule/:id/remind`；`tools`: `schedule_list`(auto)（对齐 opencode 版 `list_schedule`） |
| 复用主仓 | **F1 Schedule 任务**面（`/v1/threads/:id/…` + `claw-schedule-mcp-node-entry.cjs`）保留；提醒触发改用 `host.notification` capability，**替代** opencode 版主进程 `setInterval(60s)`（`reminders.js:39-43`）——提醒调度搬进 runtime 定时器 |
| 数据边界 | `dataDir/modules/schedule.db`（`schedule_event`）。提醒去重集合必须**持久化**（原版仅内存 `Set`，重启会重复提醒 → 已知缺陷，迁移时修正并记录） |
| 验收探针 | `probe-m09-schedule.mjs`：建/改/删 + 提醒窗口 `[start-lead, start+60s]` + 重启后不重复提醒（修正项具名断言）+ 通知经 `host.notification` capability（`capabilities['host.notification']` 为 available 时才发） |
| 风险 | 低—中 |
| 工作量 | **S** |

#### M10 待办（7 通道，◐7）

| 字段 | 内容 |
|---|---|
| 目标落点 | `tasks` 模块 |
| 自有仓适配 | `legal-harness` `ApplicationService`（`service.py:40`；`start/status/advance/next_dispatch`）是 **run 编排引擎**，与「案件待办」语义不同 → **仅借编排模型，不整仓适配**。待办实体无自有仓来源 |
| 注册方式 | `/v1/tasks`(GET/POST)、`/v1/tasks/:id`(PATCH/DELETE)、`/v1/tasks/:id/toggle`、`/v1/tasks?caseId=`；`tools`: `todo_list` 已有（B3 `runtime/src/server/gui-tools.ts` 六工具之 `todo_list`/`todo_write`）——**复用不新建** |
| 复用主仓 | B3 GUI 工具 `todo_list`/`todo_write`（`gui-tools.ts`，A4/B3 已施工且 probe 绿）；`todos_updated`/`todos_cleared` 既有 kind |
| 数据边界 | `dataDir/modules/tasks.db`（`task`）。**与 `ThreadTodoList` 区分**：主仓 todo 是会话内清单（挂在 thread 上、走 `todos_updated`），opencode 版 `task` 是案件待办（跨会话、带 `due`/`source`）。**两者不可合并**，但共用同一工具名会冲突 → 新模块工具名用 `case_todo_*`，不抢占 `todo_*` |
| 验收探针 | `probe-m10-tasks.mjs`：案件待办 CRUD + `AGENTS.md` 同步写入（`syncCaseWorkspaceTodos` 语义）+ 与 `todos_*` 工具互不污染（同 turn 混用两族工具，事件类型分别断言） |
| 风险 | 中（名字冲突 + 两套 todo 语义） |
| 工作量 | **S** |

#### M11 业务会话（7 通道，◐7）

| 字段 | 内容 |
|---|---|
| 目标落点 | **不新建模块**——映射到主仓既有 `threads` 面 + 一个薄适配——【已搬入 2026-11-18】七通道落位：6 条=core threads 面既有路由直接映射（零新面）；`chats:setCase`=core PATCH /v1/threads/:id 新增可选字段 `caseId`（threads.case_id 列幂等迁移 + ContractThread.caseId 有值才投影，旧字段行为零变化由 probe-b2-a4 66 checks 兜底）；`chats:append`=**具名拒绝面**模块 id=juscite.chats.bridge（POST /v1/juscite.chats.bridge/append → 409 conflict 逐字含内核正道，M4 红线），探针=probes/probe-c3-chats.mjs（18 checks 全绿；含「无 chat_session/chat_message 新表」+「模块零自有 DB」机检） |
| 自有仓适配 | ➖ 无（会话即主仓 `threads`，自有仓无对话域） |
| 注册方式 | `chats:sessions`→`GET /v1/threads`；`chats:new`→`POST /v1/threads`；`chats:messages`→`GET /v1/threads/:id/turns`（items 展开）；`chats:rename`→`PATCH /v1/threads/:id`；`chats:delete`→`DELETE /v1/threads/:id`；`chats:setCase`→`PATCH /v1/threads/:id`（新增可选字段 `caseId`）；`chats:append`→**无等价**（原版直接往 `chat_message` 插一行，绕过内核；按 M4 红线「会话确实经内核」应**拒绝**此通道或改为「注入用户消息」语义） |
| 复用主仓 | A1/A4 全套（`thread-ops.ts` 29,749 B、`/v1/threads/*` 20+ 路由、seq 重放、fork/goal/todos） |
| 数据边界 | 核心 `store.db` 的 `threads/turns/items/events`（**这就是唯一正解**：不另建 `chat_session`/`chat_message` 表，否则 R3 双写） |
| 验收探针 | `probe-m11-chats.mjs`：7 条通道逐条落到 threads 面且**不产生新表**；`chats:append` 的处置具名断言（拒绝 = 409 `conflict` + 具名 message，或改注入）；M4 红线机检：任何会话消息必须可追溯到内核 session |
| 风险 | 中（语义迁移，尤其 `chats:append` 与 `chats:setCase`）；**收益高**：省掉 2 张表与整条并行会话栈 |
| 工作量 | **S** |

#### M12 内核对话桥（5 通道，✅5）

| 字段 | 内容 |
|---|---|
| 目标落点 | **已等价存在**：主仓 `delegate/` 全家（`opencode-delegate.ts` 58,469 B、`opencode-client.ts`、`opencode-runtime.ts`、`turn-manager.ts`） |
| 自有仓适配 | ➖ 对话桥无替代；但注意 `juris-calculus` 是 **MCP 工具服务器**（4 个 `jc_*` 工具），**不是对话桥**，接入点是 M14 而非本模块（防误配） |
| 注册方式 | 不新增。仅补 2 个差异点：①`agent:chat:recover` 的「AI 续跑」语义 → 主仓有 `resume-thread`/`compact`，但**无 `ai-continuations` 磁盘续跑**，需评估是否补；②`providers:live` 已有（`modelsProviders` + `/v1/runtime/models`） |
| 复用主仓 | 全套 |
| 数据边界 | 核心 `store.db` + 内核 sidecar 自身数据（`~/.juscite` 下 opencode 会话） |
| 验收探针 | 既有 `probe-b7-*` 系列已覆盖；新增仅 `probe-m12-recover.mjs`（若补续跑） |
| 风险 | 低（覆盖度高）；**续跑能力是唯一真缺口** |
| 工作量 | **S**（仅续跑评估） |

#### M13 技能（9 通道，✅9）

| 字段 | 内容 |
|---|---|
| 目标落点 | **已等价存在**：`server/skills.ts`（9,219 B）+ `tools/skill-catalog.ts`（35,158 B）+ `tools/skill-injection.ts`（13,376 B），D1–D3 全 ✔——【已搬入 2026-11-18】差异点模块 id=juscite.skills.custombin，探针=probes/probe-c3-skills-custombin.mjs（26 checks 全绿；saveCustom/回收站/恢复落位，importCustom 文件框原语具名不实现） |
| 自有仓适配 | 技能包结构可参考 `legal-harness` 的 `skills/`+`agents/`+`commands/` 目录约定；**不引入 harness 运行时**（主仓 `skill-catalog` 已实现同一职责） |
| 注册方式 | 不新增。差异：opencode 版 `skills:saveCustom`/`importCustom`/`deleteCustom`/`restoreCustom`（自定义技能 + 回收站）主仓**无对应**（主仓只有 `/v1/skills` 列表/refresh/install + 壳侧 `skill:save-file`/`skill:import`）→ 补 4 条 `/v1/skills/custom*` 路由 |
| 复用主仓 | 同上；`sharedSkillCatalog` 同源（D2 注记「与 juscite-gui MCP 技能四工具同源」） |
| 数据边界 | `dataDir/skills/`（既有）；自定义技能 `dataDir/skills/custom/`，回收站 `dataDir/skills/.trash/` |
| 验收探针 | `probe-m13-skills-custom.mjs`：保存自定义技能→列表可见→删除进回收站→恢复；envelope `skills≥91` 断言不回归 |
| 风险 | 低 |
| 工作量 | **S** |

#### M14 MCP 中心（14 通道，◐14）

| 字段 | 内容 |
|---|---|
| 目标落点 | `mcp-center` 模块（注册表 + 插件 + 自定义服务器） |
| 自有仓适配 | ✅ **`juris-calculus` 作为内置一方 MCP 登记**（`mcp_manifest.json` 的 4 工具 `jc_capabilities/jc_evaluate/jc_verify_run/jc_read_artifact`，`schema_version: "jc/5.0"`）——**直接走主仓既有 `mcp/provider.ts` + `registerExternalToolNames`，零新代码**（R4 EXACT-NAME 不变）。三方插件（qcc/pkulaw/yuandian）沿用 opencode 版定义 |
| 注册方式 | `/v1/mcp/registry`(GET/POST/PATCH/DELETE)、`/v1/mcp/plugins`(GET/POST)、`/v1/mcp/plugins/:id/{configure,toggle,uninstall}`、`/v1/mcp/plugins/import-legacy`、`/v1/mcp/custom`(GET/POST)、`/v1/mcp/custom/:id`(PATCH/DELETE)、`/v1/mcp/custom/:id/toggle`、`/v1/mcp/health`、`/v1/mcp/readiness`；`tools`: `mcp_describe`/`mcp_call`/`mcp_search`/`mcp_refresh_catalog` **主仓已有**（`mcp/tool-search.ts:15-24`） |
| 复用主仓 | B5 `mcp/provider.ts`（三 transport + 250ms 异步注册）、`/v1/runtime/mcp/{catalog,call,refresh}`（3 条既有路由）、`tool-allowlist.registerExternalToolNames/Policies`、`tool-catalog.sync('mcp_server')` |
| 数据边界 | `dataDir/modules/mcp-center.db`（`mcp_registry`）；凭据经 `host.keychain`（`mcp.plugin.*`/`mcp.custom.*`），**绝不进明文 JSON** |
| 验收探针 | `probe-m14-mcp-center.mjs`：三方插件安装→密钥入 keychain（读库断言无明文）→启用→工具名 EXACT 注册→`tool_catalog_changed` 事件指纹变化；自定义 local 传输的命令行解析（复用 `mcp/command.js` 的 `parseCommandLine` 语义，拒未闭合引号） |
| 风险 | 中—高：密钥处理 + 与 `tool_catalog_changed` 指纹联动 + 内核需重启以加载新 MCP 配置（`main.js:194698-194709` 的副作用需在 runtime 侧重实现） |
| 工作量 | **M** |

#### M15 微信助手（4 通道，◐4）

| 字段 | 内容 |
|---|---|
| 目标落点 | `weixin` 模块（**长轮询必须搬进 runtime**，不能留在壳）——【已搬入 2026-11-18】模块 id=juscite.weixin.link，探针=probes/probe-c3-weixin.mjs（33 checks 全绿；状态机 disconnected→pending_qr→online 落 DB、长轮询游标持久化、退避 1.5s→30s 曲线、errcode -14 重置具名、1800 字切分、入站去重集合持久化（原版内存 Set 重启丢失缺陷具名修正）；**iLink transport 缺省未注入 = login 面具名 503 fail-closed**（外部协议默认不碰红线，真连经宿主装配注入，与 jc/anonymizer 同型）） |
| 自有仓适配 | ➖ 无（五个自有仓均无 IM 通道） |
| 注册方式 | `/v1/weixin/{status,login,verify,disconnect}`；事件用既有 kind（见 §5.5 映射）；`capability`: `capabilities.modules.weixin` |
| 复用主仓 | 主仓 E5 已 ✔（iLink bridge 18790、QR 登录、long-poll）但**落点违规**（壳内）；迁移时复用 opencode 版协议常量（`weixin.js:6221-6227`、iLink bot 接口 `/ilink/bot/*`）为主仓实现的对照源 |
| 数据边界 | `dataDir/modules/weixin/`（连接状态）；凭据 `weixin-assistant.json` → **`host.keychain`**（原版 safeStorage 密文 + `mode 0600`，`weixin.js:7451-7476`） |
| 验收探针 | `probe-m15-weixin.mjs`：扫码登录态机 + 长轮询游标持久化（原版 `get_updates_buf`）+ errcode -14 重置 + 退避 1.5s→30s + 1800 字切分 + 去重 |
| 风险 | 高（外部协议 + 长连接 + 凭据）；**但主仓已有等价实现**，属搬迁不是新建 |
| 工作量 | **M** |

#### M16 设置 / 凭据 / 提供方（13 通道，◐13）

| 字段 | 内容 |
|---|---|
| 目标落点 | `settings` 模块 + `host.keychain`（密文真源）——【已搬入 2026-11-18】模块 id=juscite.settings.book，探针=probes/probe-c3-settings.mjs（34 checks 全绿；providers added/custom 元数据 CRUD + primary 锁定 + 远端模型探测经 M21 离线闸过闸；**secrets 在 keychain 不可达时 set/get 具名 503 fail-closed**、list 具名空表、请求携带明文密钥字段具名 503 拒绝 + 模块 DB 字节级零明文残留（发现 2 还债负向断言）；opencode.json 单写迁移=delegate 配置生成面 B6 收口，本批不碰 delegate 具名） |
| 自有仓适配 | ➖ 无（密钥/提供方为本地私域）；但 `host.keychain` 还债后可**承载自有仓的调用凭证**（如 jc MCP 若需鉴权，见 U-15） |
| 注册方式 | `/v1/settings/secrets`(GET/POST)、`/v1/settings/providers`(GET/PATCH)、`/v1/settings/providers/added`(GET/POST/DELETE)、`/v1/settings/providers/custom`(GET/POST/PATCH/DELETE)、`/v1/settings/providers/custom/models`(GET 探测远端)；`tools`: `codex_auth_status/login/logout` **主仓已有**（K3） |
| 复用主仓 | K1（`/v1/runtime/models`、`model-face.ts`、`model-pricing.ts`）、K2（凭据 env `JUSCITE_API_KEY`/`DEEPSEEK_API_KEY`/`KIMI_API_KEY`）、K3（`auth/codex-account.ts`+`codex-rpc.ts`） |
| 数据边界 | `dataDir/modules/settings.db`（provider 元数据，**不含密钥**）；密钥密文经 `host.keychain` 存 `dataDir/modules/settings/secrets.enc`；`opencode.json` 由 runtime 生成（现由壳 `ipc.js:163429` 写 → 迁走） |
| 验收探针 | `probe-m16-settings.mjs`：密钥 set→读库断言无明文→has/status 不解密 + provider 增删改 + 自定义 provider 模型探测超时具名失败 + `opencode.json` 由 runtime 单写（壳零写入断言） |
| 风险 | **高**（安全债核心）：发现 2 的明文凭据必须在本模块一并偿还；`opencode.json` 双写是 R3 直接违反点，必须收敛到单一写者 |
| 工作量 | **M** |

#### M17 账号与社区（8 通道，❌7/➖1）→ **暂缓**

| 字段 | 内容 |
|---|---|
| 目标落点 | **暂缓 S**（不进 0.3.0）。理由：依赖云端账号服务（`OPS_BASE`），且与「法律离线工作台」定位冲突；`account:aiQuota` 依赖服务端配额账本，本地无法等价 |
| 自有仓适配 | ➖ 无（五个自有仓均无账号/订阅体系），与暂缓一致 |
| 注册方式 | 若后续落地：`/v1/account/*` + `host.keychain`；远端地址必须可配置且默认关闭 |
| 复用主仓 | K3 Codex 账号模式是**同类但不同源**（ChatGPT 登录 vs 自建账号）——**不可混用** |
| 数据边界 | `auth.json` → `host.keychain`；**禁止**在 runtime 数据层存远端会话令牌明文 |
| 验收探针 | 暂不设计（延后到定案） |
| 风险 | 高（云依赖 + 隐私面）；`assertAiAllowed` 在 0.1.0 是空实现（`license.js:203-205`），门禁实际不存在 → 若移植账号体系会引入「看似有门禁实则无」的假安全感 |
| 工作量 | **L**（若做）；当前 0 |

#### M18 支持与诊断（4 通道，◐4）

| 字段 | 内容 |
|---|---|
| 目标落点 | `support` 模块（诊断在本进程生成，上传统一走可配置出口）——【已搬入 2026-11-18】模块 id=juscite.support.diagnostics，探针=probes/probe-c3-support.mjs（20 checks 全绿；案名金丝雀负向断言 + 离线闸联动具名拒绝） |
| 自有仓适配 | `legal-harness/verify.ps1` 的校验纪律与 `verify.ps1` 结构可参考；**无代码适配** |
| 注册方式 | `/v1/support/diagnostics`(GET/POST)、`/v1/support/tickets`(GET/POST)；诊断内容**显式声明不含案件内容**（保持 `support.js:137` 的声明语义并机检） |
| 复用主仓 | L2 `error-report`（token 置空态）+ L3 日志（`log:error`/`log:get-path`）；表计数改读模块库 |
| 数据边界 | 诊断包 = 内存生成 + 内存上传，**不落 dataDir**；离线时具名拒绝（保留离线闸语义） |
| 验收探针 | `probe-m18-support.mjs`：诊断包含 `app_version/platform/arch/generated_at/license_state/table_counts` 且**逐字段断言不含案件正文/文书内容**（负向断言：把含案名的字符串注入库，诊断包必须不出现该串）+ 离线时上传具名失败 |
| 风险 | 中（隐私泄漏面，需负向断言） |
| 工作量 | **S** |

#### M19 审计链（2 通道，❌2）

| 字段 | 内容 |
|---|---|
| 目标落点 | `audit` 模块——**但它是横切基础设施，必须最先落地**（M01/M03/M04/M06/M07 全靠它写审计） |
| 自有仓适配 | ➖ 五个自有仓均无审计链实现 → 按 R5 属「1、2 都不行 → 新写」，理由写明（`legal-harness` 只有校验纪律，无代码） |
| 注册方式 | `/v1/audit`(GET/POST)、`/v1/audit/verify`(GET)；`tools`: 不暴露模型工具（审计不可由模型写入） |
| 复用主仓 | 无既有（主仓无审计链）→ 需实现 HMAC 逐行链：`prev_hash`/`hash`（`db.js:1344/1362/1378/1259`），HMAC 密钥经 `host.keychain`（`audit.hmac`） |
| 数据边界 | `dataDir/modules/audit.db`（`audit_log` 单表）。**所有模块写审计只经 host API**（`ctx.host.audit(actor, action, target, detail)`），模块**不自建 audit 表**（否则 R3 双写） |
| 验收探针 | `probe-m19-audit.mjs`：链完整性校验（篡改任一行 → verify 失败）+ 密钥轮换迁移（`migrateAuditChainToHmac`）+ 并发写入串行化 + 跨模块调用统一入口（扫模块代码，禁止直接 INSERT `audit_log`） |
| 风险 | 中（横切 + 密钥）；**顺序风险高**：必须早于所有写审计的模块 |
| 工作量 | **M** |

#### M20 引导（3 通道，❌3）

| 字段 | 内容 |
|---|---|
| 目标落点 | `onboarding` 模块（极薄） |
| 自有仓适配 | ➖ 无 |
| 注册方式 | `/v1/onboarding`(GET/POST)、`/v1/onboarding/guide`(PATCH) |
| 复用主仓 | 无；`app_meta` KV 可并入 M16 settings 或独立小库 |
| 数据边界 | `dataDir/modules/onboarding.db`（或并入 settings.db——**建议并入**，避免为 3 个 KV 开一库） |
| 验收探针 | `probe-m20-onboarding.mjs`：首启 get→complete→guideStatus 三态 |
| 风险 | 低 |
| 工作量 | **S** |

#### M21 离线闸（2 通道，❌2）

| 字段 | 内容 |
|---|---|
| 目标落点 | `airplane` 能力（**runtime 侧网关**，不是数据模块）——【已搬入 2026-11-18】模块 id=juscite.airplane.gate，探针=probes/probe-c3-airplane.mjs（23 checks 全绿）；【出站穷举接线收口 2026-11-19 批6】出站点全量清单（O1-O8，正本=airplane-gate.ts 头注）逐点过闸落地，探针=probes/probe-m21-outbound-gate.mjs（27 checks 全绿） |
| 自有仓适配 | ➖ 无；但离线闸必须覆盖**自有仓出站**（jc MCP 调用、lccc 更新拉取、`legal-cn-cases` 检索服务），否则穿透 |
| 注册方式 | `/v1/runtime/airplane`(GET/POST)；状态变更用既有 kind 投影（见 §5.5） |
| 复用主仓 | runtime 的所有出站调用点（`mcp/provider.ts` 出站、`model-face.ts` 模型面、`knowledge` 同步）统一过闸函数 `isOfflineMode()` |
| 数据边界 | `dataDir/modules/settings.db` 单行开关（离线状态是配置，不是业务数据） |
| 验收探针 | `probe-m21-airplane.mjs`：开启后所有出站（模型/MCP/法规更新/技能目录）具名拒绝且**不得静默降级为缓存假成功**；关闭后恢复 |
| 风险 | 中（需穷举出站调用点，漏一处即穿透） |
| 工作量 | **S** |

### 5.4 数据目录冲突与 M2 红线隔离方案

#### 5.4.1 冲突事实（全部实测）

| 路径 | 属主 | 内容 | 证据 |
|---|---|---|---|
| `%APPDATA%\Juscite\app.db` | 0.1.0 | 31 张业务表主库 | `main.js:194716` |
| `%APPDATA%\Juscite\legal-data\legal.db` | 0.1.0 | 本地法规库 | `main.js:178238`、`:186429` |
| `%APPDATA%\Juscite\juscite-settings.json` | **0.2.0 壳** | 设置（含明文 `apiKey`） | `packaging/.../out/main/index.cjs:1745` |
| `%APPDATA%\Juscite\device-id.json` | 0.2.0 壳 | 设备 id | `index.cjs:2096` |
| `%APPDATA%\Juscite\{secrets,license,lastseen,device-identity,weixin-assistant,app-preferences,airplane,auth,ai_providers}.json`、`redaction/`、`workspace/`、`legal-skills/` | 0.1.0 | 凭据/许可/工作区/技能 | `main.js` 多处（见 §3 存储清单） |
| `~/.juscite/juscite` | **主仓 runtime** | 会话/事件/记忆/知识/附件 | `serve-entry.ts:60`、`:81` |
| `~/.juscite/mcp.json`、`~/.juscite/write_workspace` | 主仓 | MCP 配置、写作工作区 | 实测存在 |

**本机实测现态**（2026-11-17）：`%APPDATA%\Juscite` 现存 `juscite-settings.json`(7,457 B)、`device-id.json`、`weixin-bridge/`、`logs/`、`gui-update-schedule.json`，**无 `app.db`**；`~/.juscite/juscite` 存在（2026-11-16 22:14）。
→ 结论：当前机器上 0.1.0 **未落业务库**，但 0.2.0 壳与 0.1.0 **共用同一 `userData`**。在任何跑过 0.1.0 的机器上，`app.db` 与 `legal-data\legal.db` 就会与 0.2.0 的 `juscite-settings.json` **同目录共存**——这是 M2「旧数据不迁移不读取」的**结构性冲突**，不是偶发。

#### 5.4.2 隔离方案（三层，逐层可机检）

**第一层｜路径命名空间（0.3.0 唯一根）**

```
0.3.0 根 =  %APPDATA%\Juscite\v0.3\
  ├─ owner.json                  属主标记（唯一权威）
  ├─ shell\                      Electron userData（Chromium 缓存/lockfile/DevTools）
  ├─ shell\settings.json         0.3.0 设置（schema 全新，version:3）
  ├─ runtime\                     runtime dataDir
  │   ├─ store.db                核心库（threads/turns/items/events）
  │   └─ modules\
  │       ├─ cases.db  documents.db  evidence.db  redaction.db  privacy.db  ...
  │       └─ <moduleId>\          模块文件区
  ├─ workspace\                  案件工作区（cases/<id>/{documents,evidence,notes,outputs}）
  └─ logs\
```

- 壳：`app.setPath('userData', path.join(app.getPath('appData'), 'Juscite', 'v0.3', 'shell'))`——启动第一行，先于任何 `getPath` 读取。
- runtime：`--data-dir <root>\runtime`，由壳传入（`serve-entry.ts:60` 的 `--data-dir` 已支持，**零新增 CLI 参数**）。
- 实现方式：0.1.0 已有先例 `app.setPath("userData", process.env.JUSCITE_VERIFY_PROFILE)`（`main.js:194249`），机制现成。

**第二层｜属主标记与旧数据闸**

`owner.json`：
```json
{ "product": "juscite", "schemaOwner": "0.3.0", "moduleNamespace": "v0.3", "createdAt": "<ISO>" }
```
- **缺失** → 全新初始化（**不迁移**，符合 M2「新存储全新 schema」）。
- **存在但 `schemaOwner` 不匹配** → **拒绝启动**，具名错误码 `data_owner_mismatch`（加入 `ERROR_CODES`，`types.ts:308-326`），壳显示具名对话框，绝不静默覆盖。
- **旧数据闸**：启动时**只读探测**（不打开、不解析）以下标记文件，命中则记一条具名日志 `legacy_data_detected: <path>`：
  - `%APPDATA%\Juscite\app.db`
  - `%APPDATA%\Juscite\legal-data\legal.db`
  - `%APPDATA%\Juscite\juscite-settings.json`（无 `version:3` 标记时视作旧）
  - `~/.juscite\juscite\store.db`（0.2.0 runtime 数据）
  → **探测仅 `existsSync`，绝不 `open`**。这是「不读取」的可机检边界。

**第三层｜模块数据边界（禁止双写）**

| 规则 | 机检方式 |
|---|---|
| 模块自有 DB 只放 `dataDir/modules/<id>.db` | 模块代码禁止出现 `dataDir` 以外的绝对路径常量；probe 扫模块产物中的 `join(` 字面量 |
| 模块不得写核心库（`store.db` 的 threads/turns/items/events） | 模块仅能用 `ctx.store` 的**只读**视图（宿主暴露 `ReadOnlyStore` 型），写入能力不注入 |
| 跨模块数据只走 host API 或该模块 HTTP 面 | 模块 import 白名单（宿主静态检查：模块目录不得 import 其它模块目录） |
| 审计只经 `ctx.host.audit()` | 扫模块代码禁止 `audit_log` / `INSERT INTO audit` |
| 密钥只经 `ctx.host.keychain()` | 扫模块代码禁止 `safeStorage`/明文密钥字段 |
| 同一事实只有一个写者 | 每个数据表在 `ModuleHost` 注册时声明 owner，冲突即启动失败 |

#### 5.4.3 M2 验收（红线机检项，必须进探针）

| # | 断言 | 探针 |
|---|---|---|
| M2-1 | 0.3.0 启动后 `%APPDATA%\Juscite\app.db` 的 `LastAccessTime` 不变 | `probe-m2-isolation.mjs` |
| M2-2 | 0.3.0 启动后 `legal-data\legal.db` 未被打开（句柄探测 / `LastAccessTime`） | 同上 |
| M2-3 | 0.3.0 的全部写入落在 `%APPDATA%\Juscite\v0.3\` 子树内 | 同上（差分文件系统快照） |
| M2-4 | `owner.json` 缺失 → 初始化成功；`schemaOwner` 不符 → 启动失败且错误码为 `data_owner_mismatch` | 同上 |
| M2-5 | 从 0.2.0（`~/.juscite/juscite`）升级 → 检测到旧数据但**不迁移**、日志具名 | 同上 |

### 5.5 21 条事件通道 → 既有 32 kind 的投影（零新增 kind）

| opencode 版事件 | 映射到既有 kind | 映射方式 | 证据 |
|---|---|---|---|
| agent:chat:chunk / reason | `assistant_text_delta` / `assistant_reasoning_delta` | 直接对应 | `types.ts:112-114` |
| agent:chat:tool | `tool_call_started` / `tool_call_finished` | 直接对应 | `types.ts:114-116` |
| agent:chat:progress | `item_updated`（tool_result `partial:true`） | 复用 B6 流式面 | `tool-stream.ts:75-152` |
| agent:chat:done | `turn_completed` | 直接对应 | `types.ts:105` |
| agent:chat:error | `turn_failed` + `error` | 直接对应 | `types.ts:106`、`:119` |
| account:sessionExpired | （暂缓 M17） | — | — |
| update:event | `error`（失败）/ 无（进度） | **进度无等价 kind** → 壳侧走 `host.updater` capability 的本地回执，**不进 SSE** | 见下注 |
| laws:event | `tool_catalog_changed`（法规库更新改变可检索面） | 语义近似 | `types.ts:133` |
| window:maximized / closeRequested | 不进 SSE（纯 UI） | 壳内回执 | — |
| skills:changed / catalogChanged / catalogError | `tool_catalog_changed` | 直接对应（B4 已实现） | `tool-catalog.ts:26-58` |
| redaction:job:event | `pipeline_stage` | **专为此设计** | `types.ts:136` |
| weixin:event | `item_created`（消息入线程）/ `error` | 消息走会话 item | `types.ts:109` |
| schedule:changed | `todos_updated` 语义不适用 → **壳本地**（日程变更不改变模型可见面） | 见注 | — |
| tasks:changed | `todos_updated` / `todos_cleared` | 语义对齐（M10 若独立于会话内 todo 则改为 `item_*`） | `types.ts:131-132` |
| airplane:changed | `error`（出站被拒时）/ 壳本地开关回执 | 见注 | — |
| security:credentialAccessDenied | `error` + `approval_requested` 语义不适用 → 走 capability 状态 `unavailable` + `error` | 见注 | — |
| cases:importProgress | `pipeline_stage` | 直接复用 | `types.ts:136` |

> **注（重要设计决断）**：上表中标「不进 SSE / 壳本地」的 5 条（`update:event` 进度、`window:*`、`schedule:changed`、`airplane:changed`、部分 `security:*`），其本质是**桌面 UI 状态**，不是**业务事件**。按总纲 1，它们**不应进入 runtime 的事件流**——把它们塞进 SSE 反而是把 UI 状态污染业务协议。正确处置：这些状态由 capability 的 `state` 承载（`capabilities['host.*']`）+ 壳侧本地订阅，**零新增 kind，且不滥用既有 kind 表达 UI 状态**。
>
> 这条决断同时回答了「为什么不需要新 kind」：32 kind 里缺的不是「UI 通知」类事件，而本来就不该有。

### 5.6 落点违规项的改造清单（27 行：14 完全违规 + 13 部分违规，来自主仓 62 行基线）

| 主仓行 | 现标 | ⚠ 落点 | 改造动作 | 归属批次 |
|---|---|---|---|---|
| E1–E7（IM 7 行） | `[壳]` ✔ | 违规-需迁移 | IM 桥（钉钉/企微/QQ/飞书/微信/webhook/联动）搬入 runtime 模块 `im`，保留既有协议常量；壳只留 UI | B6 |
| G1–G3（流水线/OCR/办公运行时 3 行） | `[壳]+[资源]` ✔ | 违规-需迁移 | Python 流水线以子进程形态由 runtime 托管（`spawn` 治理照抄 `delegate/opencode-runtime.ts`），产物落 runtime 数据层 | B5 |
| G4–G7（导出/模板/写作/字体 4 行） | `[壳]+[资源]` ✔ | 部分违规 | 导出与模板的**业务判定**进 runtime；打印/落盘原语留 `host.file-dialog`/`host.print-pdf` | B2 + B4 |
| H1–H4（工作区/文件/Git/文件系统 MCP 4 行） | `[壳]` ✔ | 违规-需迁移 | 文件与 Git 业务进 runtime 模块 `workspace`；`filesystem-mcp-node-entry.cjs` 转为 runtime 的 MCP 服务 | B4 |
| J1–J3（ima/pkulaw/其他源 3 行） | `[壳]` ✔ | 违规-需迁移 | 知识源登录态与令牌管理进 runtime `settings`（密钥走 `host.keychain`）；`open-console` 留 `host.window` 原语 | B6 |
| L1–L5（更新/上报/日志/通知/runtime 生命周期 5 行） | `[壳]` ✔ | 部分违规 | 更新与通知 → `host.updater`/`host.notification` capability；日志与错误上报 → runtime `support` 模块；watchdog 留壳（壳看护 runtime 是壳的本职） | B2 + B6 |
| F1（Schedule 任务 2 行） | `[壳]+[runtime]` ◆ | 部分违规 | `claw:task:*` 的业务判定进 runtime；`claw-schedule-mcp-node-entry.cjs` 已属 MCP 面，保留 | B3 |

> 逐项加总：完全违规 = E1–E7（7）+ H1–H4（4）+ J1–J3（3）= **14**；部分违规 = G1–G7（7）+ L1–L5（5）+ F1（1）= **13**；合计 **27**。**这 27 行是总纲 1 的欠账，不是新增需求。**

---

### 5.7 自有仓公开面适配总表（v2 新增，裁定 C-3 / R5）

21 个模块逐项结论汇总（详版在各模块表的「自有仓适配」行）。**适配强度**三档：`强`= 直接复用公开面、禁重写；`借`= 只借口径/分类/结构，不接代码；`无`= 自有仓无覆盖，允许新写。

| 模块 | 自有仓来源 | 强度 | 具体锚点 | 效果 |
|---|---|---|---|---|
| M01 cases | `legal-cn-cases` | 借 | `lcr/fees.py`、`lcr/money.py` 费用/金额口径 | 案件主档仍新写；金额算法不重造 |
| M02 parties/stage | `legal-cn-cases` + lccc | 借 | `lcr/courts.py` 法院分类；lccc 18 类法规分类 | 分类法不重造 |
| M03 clients | — | 无 | — | 新写（R5 需写明理由） |
| M04 documents | lccc + `legal-cn-cases` | **强/借** | lccc Markdown 正文 + GB/T 数据元 + `legal_relations.csv`；`CasePublicService.search/read`（`public_facade.py:162/315`） | 类案检索直接适配；引用编码不重造 |
| M05 evidence | `legal-cn-anonymizer` | 借 | `formats.py`、`spans.py` | 文档解析/span 不重造 |
| **M06 redaction** | **`legal-cn-anonymizer`** | **强** | `deidentify`、`Span`、`providers`、`profiles`（`__init__.py:24`） | **检测/替换引擎不重写**；`redaction-ocr.exe` 只补页面域 |
| **M07 privacy** | **`legal-cn-anonymizer`** | **强** | `Vault`、`rehydrate`、`Config`、`mapping.py` | **可逆假名算法不重写** |
| **M08 legal-library** | **lccc** | **强** | Markdown 正文 + 4 组 CSV + `SHA256SUMS` | **唯一镜像入口**，不自建抽取器、不导 opencode 版 `legal.db` |
| M09 schedule | `legal-cn-cases`（待评估） | 借 | `fees.py`/`money.py` 期间计算 | 见 U-16 |
| M10 tasks | `legal-harness` | 借 | `ApplicationService` run 编排模型 | **不整仓适配**（语义不同） |
| M11 chats | — | 无 | — | = 主仓 threads |
| M12 agent-bridge | — | 无 | — | jc 不是对话桥（防误配） |
| M13 skills | `legal-harness` | 借 | `skills/`/`agents/`/`commands/` 目录约定 | 不引入 harness 运行时 |
| **M14 mcp-center** | **`juris-calculus`** | **强** | `mcp_manifest.json` 4 工具，`jc/5.0` | **走既有 `mcp/provider.ts`，零新代码** |
| M15 weixin | — | 无 | — | 新写（协议无替代） |
| M16 settings | — | 无 | — | `host.keychain` 可承载自有仓凭证 |
| M17 account | — | 无 | — | 与暂缓一致 |
| M18 support | `legal-harness` | 借 | `verify.ps1` 校验纪律 | 无代码适配 |
| M19 audit | — | 无 | — | 新写（横切，必须最先） |
| M20 onboarding | — | 无 | — | 新写 |
| M21 airplane | — | 无 | — | 新写，但须覆盖自有仓出站 |

**量化**：强适配 **3** 个（M06/M07/M08）+ 强适配 1 个工具面（M14 的 jc）→ **4 处「不重造」**；借口径 **6** 个（M01/M02/M04/M05/M09/M10/M13/M18 中的 8 处，其中 M04 兼强借）；无覆盖 **10** 个。

> **假适配反例（R5 的边界，必须写死）**：`legal-cn-cases` 名字像「案件」，实为**裁判文书案例检索与计算法学数据仓**；M01 的 `case` 表是**律所受理案件主档**（`case.title/party/case_no/owner/stage`，见 `db.js:149`）。两者唯一共同点是「都叫 case」。若把 M01 适配到 `CasePublicService`，结果是**律师查不到自己接的案子**——这是本设计明确禁止的假适配。判定规则：**适配前必须比对数据对象的身份（谁的数据、谁写入、主键语义）**，不是比对名称。

---

## 6. 批次排期建议

> **v2 变动**：B0 三闸已裁定（2026-11-17），B0 从「等待裁定」转为「已闭」；新增 **B0-R 壳逆向**前置批次（裁定 C-1）。批次总数 8 → 9，实质排序不变（地基先于业务，B0-R 与 B1 可并行但都先于 B2）。

| 批次 | 主题 | 内容 | 放行门（Gate） | 预估 |
|---|---|---|---|---|
| **B0（已闭）** | 裁定 | ①U-02/U-13：壳全量逆向为 `shell-source/`（C-1）②U-03：维持 Kun 版壳 UI（C-2）③补充总纲 5：自有仓公开面适配（C-3）④G1–G3 保留 / redaction-ocr 限脱敏域 / 钥匙串还债（C-4） | ✅ 业主 2026-11-17 书面裁定 | 完成 |
| **B0-R**（v2 新增，前置施工） | **壳全量逆向为可编译源码工程** | 逆向范围：`out/main/index.cjs`（872,533 B）+ `out/preload/index.cjs`（186 行）+ `out/renderer` 全树（516 assets）。产出：**`shell-source/`**（落主仓，不另开仓）+ 行为等价验证记录 + 哈希基线重锚。参照与行为金标准 = `juscite-Kun版` / `juscite-kun-组员跑路前作品`（**只读**，业主已确认保留不删）。**等价以 `contract-alignment-table.md`（262 行）+ 八项视觉验收（`probes/vis030-8check.mjs`，36,460 B）+ 既有探针为对答案工具；有意改进逐项入账评审，不许静默改** | ①`shell-source/` 可编译且构建产物与 `out/` 行为等价（对答案工具全绿）②八项视觉验收全绿 ③既有探针零回归 ④**哈希基线重锚记录**（`integrity-hashes.txt` + `verify.ps1` 锚点更新）⑤改进项逐条入账（评审表） | **L** |
| **B1** | 注册框架地基 | `ModuleHost` + `CapabilityRegistry` + 数据隔离三层（`owner.json`/旧数据闸/模块命名空间）+ 现有 99 路由整体迁移为 `core` 模块（**零行为变化**）+ 路由快照探针 | `probe-host-route-table`（§5.1.4 全 7 条）+ 既有全量 probe 零回归 + `tsc` + `probe-m2-isolation` | M |
| **B2** | 桌面六能力 capability 化 | 六能力登记 + `POST /v1/host/capabilities` + `capabilities.host.*` + 在 **`shell-source/`** 内实现 `preload` 薄化 + 壳主进程去业务 + **`host.keychain` safeStorage 链重建（还债）** | 六能力逐项探针 + 壳行为回归（窗口/托盘/通知/文件框/更新/钥匙串）+ `capabilities` 12 既有键 deep-equal + **`safeStorage` 命中 > 0、明文密钥写入路径 = 0** | M |
| **B3** | 低耦合业务（先铺横切） | **M19 审计链（必须最先）** + M08 法规库 + M09 日程 + M10 待办 + M20 引导 + M21 离线闸 | 模块探针 6 组 + 审计链篡改检测 + 离线闸出站穷举（零穿透） | M |
| **B4** | 核心业务 | M01 案件 + M02 当事人/阶段/冲突 + M03 客户 + M05 证据 + M04 文书（含 H 组文件工作区搬迁） | 模块探针 5 组 + M2 隔离复验 + 跨模块事务一致性 + 路径守卫逐字节对齐 | L |
| **B5** | 重资产 | M06 脱敏（redaction-ocr 进程治理/完整性/取消清理）+ M07 隐私 + G1–G3 Python 流水线搬迁 | 二进制完整性强制校验探针 + 30min 长任务与取消 + 密文库内断言（读 DB 无明文） | L |
| **B6** | 对外与残余 | M11 业务会话（合并到 threads）+ M12 续跑评估 + M13 自定义技能 + M14 MCP 中心 + M15 微信 + M16 设置/凭据偿还 + M18 支持 + E1–E7 IM 搬迁 + J 组登录态 | 全量 probe + 明文凭据零留存断言 + `opencode.json` 单写者断言 + 总纲红线机检四项 | L |
| **B7** | 收口 | 全量 249 项四态复核 + 62 行基线逐行翻转 + 交付包 0.3.0 打包验证 | `verify.ps1` 全绿 + 路由快照 + capability 快照 + 验收报告 | M |

**排序理由（四条，v2 增第 4 条）**：
1. **B1 必须独立**：注册框架 + 顺序不变量是全工程的地基，且它是唯一能「零行为变化」验收的批次。任何把地基和业务混做的方式都无法证明「没改坏」。
2. **M19 审计链必须先于一切写数据的模块**：M01/M03/M04/M06/M07 都写审计，若审计后置，这些模块会各自造 audit 表 → 直接违反 R3（双写）且事后无法合并。
3. **B2 早于 B3–B6**：壳桥改造（preload 薄化 + main 去业务）是所有业务迁移的**必要条件**——业务搬到 runtime 后，渲染层必须能找到新路。若业务先搬，壳还指着旧 IPC，等于系统不可用。
4. **B0-R 与 B1 可并行，但都必须先于 B2**（v2）：B0-R 产出 `shell-source/` 是 B2 的施工对象（无源码则 B2 无施工面）；B1 产出 ModuleHost 是 B3–B6 的施工对象。两者互不依赖，可两条线并行推进，但**任一滞后都会卡住整条主线**——这是 v2 之后最需要盯的排期风险。

**v2 对 B3–B6 内容的连带调整**（源自口径 D / R5，避免按 v1 直接施工）：

| 批次 | v1 内容 | v2 调整 |
|---|---|---|
| B3 | M19 + M08 + M09 + M10 + M20 + M21 | M08 改为**适配 lccc**（不建抽取器）；M14 的 jc MCP 注册可提前到本批（零新代码，收益早）；M21 离线闸须覆盖自有仓出站 |
| B4 | M01 + M02 + M03 + M05 + M04 | M04 的类案检索改为**适配 `legal-cn-cases`**；M05 解析借 `anonymizer/formats+spans` |
| B5 | M06 + M07 + G1–G3 搬迁 | M06/M07 改为**适配 `legal-cn-anonymizer`**（`deidentify`/`rehydrate`/`Vault`），`redaction-ocr.exe` 只补页面域；**G1–G3 保留不改**（裁定 C-4，v1 的「搬迁」措辞作废） |
| B6 | M11–M18 + E/J 组 | M16 增加 `host.keychain` 还债验收（与 B2 联动） |

---

## 7. UNKNOWN 清单（不确定即标 UNKNOWN，绝不猜）

| ID | 未知项 | 为什么未知 | 影响 | 建议澄清方式 |
|---|---|---|---|---|
| U-01 | 两个 opencode 版的原始 TS 源文件与行号 | 现场只有打包 bundle（`main.js` **195,330** 行 / `ipc.js` **163,852** 行，v2 按 .NET LF 重测；证据行号取自 `Select-String` 不受影响），无 source map、无 TS 源树 | 本报告行号均为 bundle 行号，跨版本会漂移 | 找原始工程仓；或冻结 bundle 哈希作为证据锚 |
| U-02 | ~~**「壳源 bundle 不改」是永久红线还是本轮限定**~~ → **已闭（2026-11-17，C-1）** | — | **裁定**：壳成品全量逆向为 `shell-source/` 可编译工程；红线**在逆向完成并通过验收后自然消解，完成前仍按旧红线执行** | 追踪点：B0-R 的 Gate ④（哈希基线重锚） |
| U-03 | ~~0.3.0 的目标 UI 是主仓 Kun 版壳还是 opencode 版壳~~ → **已闭（2026-11-17，C-2）** | — | **裁定**：**维持 Kun 版壳**；91 个 ❌ 项 UI 承载全按 Kun 壳渲染层设计，新页面**走增量**、仍按 Kun 外观语言。全量逆向后 renderer 源码在手，UI 增量可施工 | 追踪点：B0-R 产出 renderer 源码 + 各模块 UI 增量单独立项 |
| U-04 | 平台级文件监视归属 | opencode 版 `workspace.js` 无任何 file-watch 实现（`chokidar`/`fs.watch`/`watchFile` 全目录零命中，与任务书假设的「watch」不符）；主仓 H1 有 `file:watch-workspace` | M05 的文件变更推送无参照实现 | 以主仓 H1 为准，不移植 opencode 版（它没有） |
| U-05 | `redaction-ocr.exe` 的实现语言与许可证 | 仅读到 sha256（`a8068392…f3f9`）与调用协议；未反编译、未执行。**v2 收窄**：裁定 C-4 已确认它**只服务脱敏域**，且 M06 的检测/替换优先适配 `legal-cn-anonymizer` → 本项风险已从「M06 主路径」降为「页面/OCR 补充路径」 | 若该二进制仅作页面域补充，许可证争议面大幅缩小 | 向原团队索要 SBOM；或评估以 anonymizer + 自研版面处理完全替代 |
| U-06 | 0.2.0 壳凭据的字段级落点 | 按红线**未读取** `juscite-settings.json`（7,457 B）内容；仅确认 `apiKey` 符号命中 84 次且 `safeStorage` 零命中 | 「明文凭据」结论的字段级证据强度 | 授权后在隔离环境检查键名（不打印值） |
| U-07 | `opencode.exe` 的内核版本号 | 未执行二进制（红线禁执行参照目录的可执行文件） | 主仓 M4 红线「确实经 opencode v1.19.5」的版本对齐 | 在隔离环境执行 `--version`；或读 ABI/元数据 |
| U-08 | `OPS_BASE` 真实地址 | 两处 `ops-config.json` 值不同且均为占位：`https://legacy-b.legacy-a.com`（runtime 侧）vs `https://ops.juscite.example.com`（resources-extras 侧）；`PHASE-B-HANDOFF.md:21-23` 明示「上线前须替换」 | M08 法规更新、M17 账号、M18 支持的远端依赖全部悬空 | 业主提供生产 OPS 地址与协议契约 |
| U-09 | 旧品牌资产（`internal-archive-orig-brand/`）的处置口径 | 该目录含 `copyright_snippets`/`license_originals`/`pristine-tree-snapshot`/`scan_reports`，是权利清洗留档；M3 要求「零旧名」 | 是否随 0.3.0 交付包分发 | 业主裁定：交付包排除 vs 内部留档 |
| U-10 | preload 白名单外的 11 个通道（`license:*` 6、`account:plans/subscribe/checkout:refresh` 3、`redaction:source:drop` 1、`app:version` 1） | 未在 `ALLOWED` 集合内，但壳内确有注册 | 是否属于有效功能面，影响总数口径 ±11 | 以「未暴露面」独立建账，不并入 202 |
| U-11 | `license.js` 许可体系是否纳入 0.3.0 | `assertAiAllowed` 是空实现（`license.js:203-205`），门禁实际不存在；纯本地验签 + 硬件绑定 | 若纳入，则需设备指纹采集（`reg.exe`/`powershell`/`wmic` 子进程）+ 防回拨，且与「离线工作台」定位需重新对齐 | 业主裁定（本设计**未纳入**，列为暂缓） |
| U-12 | 0.1.0 demo 数据集（`demo_dataset` 表 + `importDemoDataOnce`）内容 | 未读数据内容（只有 DDL） | M20 引导与首启体验 | 若移植则需内容合规审查 |
| U-13 | ~~主仓 0.2.0 壳的 `src/` 源工程位置~~ → **已闭（2026-11-17，C-1 合并裁定）** | — | **裁定**：不再寻找原源工程，改为**全量逆向重建**到 `shell-source/`（见 B0-R）；验收口径 = 行为等价 + 允许改进（改进须逐项入账） | 追踪点：B0-R Gate ①–⑤ |
| U-14 | `capabilities.modules.*` 是否可接受为新增键族 | 现行 12 键是「功能域」粒度；本设计要加模块粒度 | 契约演进评审 | 契约评审（可与 `capabilities.host.*` 合并评审） |
| **U-15** |（v2）`juris-calculus` MCP 的**调用鉴权与传输形态** | `mcp_manifest.json` 只声明工具与 schema，未见鉴权字段；`mcp_server.py` 未读（只读参照，未展开） | 决定 jc 以 stdio 还是 http 接入 `mcp/provider.ts`，以及是否需要 `host.keychain` 存凭证 | 读 `mcp_server.py` 启动参数段；或向该仓索要接入说明 |
| **U-16** |（v2）`legal-cn-cases` 的 `fees.py`/`money.py` 能否直接支撑 M09 的期限/费用计算 | 仅确认文件存在与公开方法名（`fee_observations`），未读实现 | 若可，则 M09 不新写计算；若不可，M09 维持新写 | 读两文件签名；跑一次样例观测 |
| **U-17** |（v2）自有仓的**许可证与随包/依赖形态** | 五仓均未见在 juscite 交付包中的既有集成先例；各仓 `LICENSE` 存在但未逐份核 | 决定 `shell-source/` 与 0.3.0 交付包能否随包分发（尤其 `legal-cn-core-codices` 数据集与 `legal-cn-anonymizer` 模型） | 逐仓核 LICENSE + 数据集授权（可与 `docs/license-audit-0.3.0.md` 并账） |
| **U-18** |（v2）`legal-cn-anonymizer` 的**模型依赖与运行成本** | `models/`、`providers/`、`eval/` 存在，但模型体积/推理框架未核实（该仓 `requirements` 未读） | 决定 M06/M07 是进程内调用还是子进程/服务化，以及离线可用性 | 读 `pyproject.toml` + `requirements`；量一次 `deidentify` 延迟 |

---

## 8. 附录：红线遵守声明与自检

### 8.1 红线遵守

| 红线 | 遵守情况 |
|---|---|
| 只读参照目录（两处 opencode 目录禁复制禁改动） | ✅ 全程只读；未复制任何文件进主仓；未在参照目录创建/修改/删除 |
| Kun 两目录同样只读 | ✅ 仅读 `packaging/out/asar-src`（产物）与 `runtime/src`（源）；未改。**v2 新增只读参照**：`juscite-Kun版`、`juscite-kun-组员跑路前作品`（B0-R 的逆向参照与行为金标准，业主确认保留）——v2 期间**仅列目录与核对行数/字节，未读取内容、未复制** |
| 壳源 bundle 不改 | ✅ 未改任何 `out/main`、`out/preload`、`out/renderer`、`dist-electron` 文件。**v2 状态**：按裁定 C-1，该红线**在 B0-R 完成并通过验收后自然消解**（消解条件 = B0-R Gate ①–④ 全绿 + 哈希基线重锚），**完成前仍按旧红线**执行 |
| 五个自有仓只读 | ✅（v2 新增）`juris-calculus`、`legal-cn-core-codices`、`legal-harness`、`legal-cn-anonymizer`、`legal-cn-cases` **仅读**：`mcp_manifest.json`、各仓 README/目录清单、`__init__.py` 导出、`service.py`/`public_facade.py` 的类与方法签名。未复制文件、未安装其依赖、未执行其代码 |
| KEY（`runtime/.env`）不读不打印 | ✅ 未读取、未打印；`juscite-settings.json` 亦按红线未读内容（仅读文件大小/存在性） |
| 不改代码 / 不跑构建 / 不装依赖 / 不 commit / 不 push | ✅ 唯一写操作是业主指定的 `git fetch origin`（只写 `.git`）+ 本报告文件（v2 原地迭代） |
| 不确定标 UNKNOWN | ✅ **18 项 U-01…U-18**：v2 关闭 3 项（U-02/U-03/U-13），收窄 1 项（U-05），新增 4 项（U-15…U-18）；**当前无阻塞级未决项** |
| 产出唯一文件 | ✅ 仅 `docs/port-plan-modular-20261117.md`（v2 原地迭代，不另建文件）；`docs/port-analysis-opencode-20261116.md` 原文未改 |
| 不静默改（裁定 C-1） | ✅（v2 新增）v2 全部改动经 §0 变更记录逐条列入，未夹带未声明修改；§3 事实层（249 项/四态）一字未动 |

### 8.2 数字自检

| 断言 | 值 | 复核方式 |
|---|---|---|
| 32 kind 事件 | P0 17 + P1 15 = 32 | `contract/types.ts:102-136` 逐行数 |
| 99 条路由 | 99 | `http-server.ts` 中 `router.<verb>(` 计数 |
| 202 invoke + 21 event 通道 | 202 / 21 | `preload.js:6-207` / `:210-230` 逐行数 |
| 31 张业务表 + 3 张 FTS | 31 / 3 | `db.js` 的 `CREATE TABLE` / `_fts` |
| 54 个既有工具名 | 11+8+4+14+4+6+3+1+3 = 54 | `tool-allowlist.ts:131-141` + 各族定义 |
| 24 个一方 MCP 工具 | 9+2+6+4+2+1 = 24 | `firstPartyServer.js:1548-2209` |
| 62 功能行 | A–L 58 + M 4 = 62 | `docs/feature-checklist.md:141` |
| 四态合计 | 15 + 83 + 91 + 13 = 202 | §4.1（由 26 个分组逐行加总复核） |
| 分组合计 | 业务域 183 + 桌面 27 + 工具 39 = 249 | §3.1 |
| 落点违规 | 27 行（14 完全 + 13 部分） | 见 §5.6 |
| 自有仓适配行 | 21 / 21 模块覆盖 | §5.3 各模块「自有仓适配」行计数（`grep '^\| 自有仓适配 \|'` = 21） |
| 强适配数 | 4 处（M06/M07/M08 + M14 的 jc） | §5.7 |
| jc MCP 工具数 | 4（`jc_capabilities`/`jc_evaluate`/`jc_verify_run`/`jc_read_artifact`） | `juris-calculus/mcp_manifest.json` |
| anonymizer 公开导出 | 9（`deidentify`/`rehydrate`/`Vault`/`Result`/`Span`/`Config`/`available`/`get_provider`/`ProviderError`） | `src/legal_anonymizer/__init__.py:24` |
| B0-R 逆向对象 | 3 件（`out/main/index.cjs` 872,533 B、`out/preload/index.cjs` 186 行、`out/renderer` 516 assets） | §6 B0-R |
| 对答案工具行数 | `contract-alignment-table.md` **262 行**（裁定书称 233，见 B-4；v2 初稿误记 221，已勘误）；`vis030-8check.mjs` 36,460 B | `.NET` LF 计数 + `read` 工具 total 双向一致 |

### 8.3 与历史报告的关系

`docs/port-analysis-opencode-20261116.md` 中：
- **作废**：所有基于「方案 2 / 混合单体 / 壳内承载业务」的架构结论、模块落点、批次划分。
- **仍有效**（事实层，不依赖架构选择）：条目考古事实、IPC/端点清单、opencode 对接核对、许可证与依赖审计。
- 本报告**未修改**该文件中任何一字，仅向前替代其设计部分。

---

*报告完。全文证据行号可复现：`ipc.js`/`main.js`/`preload.js`/`mcp/*.js` 相对 `juscite-opencode-组员跑路前作品\source\dist-electron\`；`http-server.ts`/`types.ts`/`tool-allowlist.ts`/`router.ts`/`events.ts`/`tool-stream.ts`/`tool-catalog.ts`/`serve-entry.ts`/`tool-search.ts` 相对 `juscite\runtime\src\`；壳产物相对 `juscite\packaging\out\asar-src\`。*

---

## 9. 搬入现态总表（2026-11-18 C4 对账）

> **性质与口径**：本节是 C4 对账回写（ROADMAP 线C C4「249 项台账四态只余 ✅/➖」），**只读对账 + 本节追加，§3 设计正本（249 项清单/四态基线）一字未动**（沿用 v2 反向纪律，§0）。现态三值：**✅** = 已搬模块/主仓既有面承载（指针 = 模块 id + 探针）；**➖** = 明确不落 runtime（具名理由，多为壳原语/R3 不双写）；**未搬** = 具名批次或跳过原因（见 §9.3）。
> **对账手段**（本节全部依据，未重跑大套件）：①模块清单与路由实录 = `runtime/src/modules/` 19 文件逐个头注 + `path:` 注册段 grep（110 条模块路由逐条核对）；②机检锚 = `probes/probe-host-route-table.mjs` 头注 2026-11-18 实录（路由表 **209 条** = core 99 + C2 六能力 2 + C3 首批 11 + 续批 15 + 甲批 36 + 乙批 46；前 99 sha 基线不变）；③探针结论引用 = manifest（106 探针）+ 各 probe-c3-\* 头注 + ROADMAP §12/§13 门禁记录；④壳侧现态 = ROADMAP 线B（B0-R1a/R1b/R2/R3/R4/R6 ✅）+ `probe-r1b-contract-full` 65 checks（契约对表 262 行全覆盖机检）。

### 9.1 计数总览

| 现态 | 业务域 183 | 桌面能力 27 | 工具 39 | 合计 249 |
|---|---|---|---|---|
| ✅ 已搬/既有面承载 | **113** | **18** | **18** | **149** |
| ➖ 明确不落 runtime | **9** | **9** | 0 | **18** |
| 未搬（具名批次） | **61** | 0 | **21** | **82** |
| 合计 | 183 ✓ | 27 ✓ | 39 ✓ | **249 ✓** |

> ROADMAP C4 DoD「台账四态只余 ✅/➖」**未全达**：余 82 项未搬（2026-11-19 B4 后续 7 项搬入后为 **75**，B5 批4 M06 14 项再搬入后为 **61**，B5 批4b M07 12 项再搬入后为 **49**，B5 批5 M14 13 项再搬入后为 **36**，批6 M08 残余 4 + M10 残余 4 项再搬入后为 **28**，§9.3 行级回写为准；§9.1 聚合数待下轮 C4 对账重算），全部具名批次（§9.3），其中原 26 项（B4 后续 7 + B5 的 M06/M07 26 项中的页面/规则族）在设计文档内本就排在 B4/B5 批次——C3 只搬了各模块的适配核心面，非全量通道。

### 9.2 模块行（19 模块文件 = C2 1 + C3 首批 4 + 续批 4 + 甲批 5 + 乙批 5）

| 模块域 | 批次 | 模块 id | 模块路由 | 覆盖项（§3 编号）→ 现态 | 探针指针 |
|---|---|---|---|---|---|
| M01 案件主档 | 甲批 + B4 后续（2026-11-19） | `juscite.cases.registry` | 28 | #1-17 → ✅17 全量（#1-10：detail 聚合 5 域本库 + tasks/schedule 注入 + evidence/aiArtifacts/redaction 三域 pendingModules 具名不冒充；#11/#13/#14/#16 目录导入四通道照原版语义——扫描白名单/上限口径、导入复制进案件文件区、默认目录=模块文件区根（壳 app.getPath 原语不属 runtime）、由目录建案，parseStatus=deferred 具名解析面属 M05/M04；#12/#15/#17 内核三通道数据面落位——case_ai_requests 请求台账 + pending→bridge_missing 状态机 + 通道可列出，执行面具名 501（批6 M12 评估已决不桥接 ai-continuations，顺延业主圈定）不冒充已接桥） | probe-c3-cases 39 checks + probe-b4-cases-deep 40 checks |
| M02 当事人/阶段/笔记/冲突 | 甲批（随 cases） | 同上（子资源前缀） | 10 | #18-26 → ✅9 全量（parties 3 路由 + stages 3 + notes 1 + conflicts GET/POST/resolve 3） | probe-c3-cases 39 checks |
| M03 客户档案 | 甲批 | `juscite.clients.book` | 5 | #27-31 → ✅5 全量（删客户软引用保护 409 不级联） | probe-c3-clients 23 checks |
| M04 文书与证据目录 | 乙批 | `juscite.documents.shelf` | 20 | #32-33/35-51/50 → ✅19（CRUD/search/trash 三态/版本三通道/AI 轮次四通道/证据目录三通道）；#34/#52 → ➖2（**具名不落 runtime**：导出=壳原语 host.file-dialog，runtime 重复建设即导出双写违反 R3） | probe-c3-documents 44 checks |
| M05 证据与文件工作区 | 乙批 | `juscite.evidence.board` | 7 | #53/54/56/58/59/60/61 → ✅7（from-path 上传、确定性 LIKE 全文检索、extract 非 .txt/.md 具名 501=G1–G3 保留）；#55/#57 → ➖2（壳原语 shell.openPath / nativeImage）；+#54 dialog 部分 → host.file-dialog | probe-c3-evidence 26 checks |
| M06 脱敏 | 续批 + B5 批4（2026-11-19） | `juscite.redaction.anonymizer` | 17 | #62/63/64/65/66/67/68/69/70/71/72/73/74/75/76/78 → ✅16（B5 批4：源台账 pick/登记（文本源白名单、页面域源具名 unsupported 拒收）、startSource、document:start（documents 钩子两段式回接+sha 去重+旧源 stale）、cancel（AbortSignal kill 子进程→cancelled 收敛）、finalize/confirm（脱敏产物域装配+派生 sha256 复核）、returnToReview、review get/page/thumbnail（文本评审介质 40 行分页；thumbnail=文本缩略具名非视觉）、review save（全量替换语义）/decision（occurrence 全功能）、derivative export（绝对路径+逐字节复核）；完整性三面具名拒绝：引擎入口缺失/来源快照 source_changed/导出件篡改；超时 Config.timeoutMs 可注入短值；pipeline_stage 事件承载进度（SSE 真面断言）；#64/65 = C3 引擎适配核心零回归）；#77 → ➖1（壳原语 openPath）；**具名顺延**：redaction-ocr.exe 二进制本体（§9.3 裁定不接，PDF/图片源页面域）、视觉缩略 nativeImage、review:decision 规则作用域（privacy_rule 写入具名 501；批4b 已落规则面于 privacy-vault，redaction 决定面跨模块回接未排批） | probe-m06-redaction 74 checks + probe-c3-redaction 7 checks |
| M07 隐私规则与实体映射 | 续批 + B5 批4b（2026-11-19） | `juscite.privacy.vault` | 16 | #85 → ✅（rehydrate CLI）/ #86 → ✅（GET /maps 句柄元数据，context 语义的句柄制适配）+ GET /profiles 引用面；#79-84/#87-92 → ✅12 全量（B5 批4b 12 路由 I-1 追加在模块段尾 [139..150]：preflight（M06 源状态投影 + ready 派生 sha256 复核 + privacy_context 幂等联动，>30/空表 400、未知源 failed 具名）、pending 密文投递（prompt_cipher AES-256-GCM 落库、grant 一次性消费、30 天清账、ready 拒投/未就绪拒取具名 409、resume 解密只在响应内存 + sessionId/modelId 透传）、rule CRUD（create 同哈希 409 去重/高风险七类禁入白名单/toggle version+1/delete 审计只带 valueHash/list 值掩面 valuePreview + 反类冲突 flag + 密文坏行「映射不可用」投影）、导出导入（.lvrules LVRULE1 framing scrypt+AES-256-GCM 原版逐字节兼容、5MB 上限、逐条校验 skip + OR IGNORE 去重计入 skipped、跨实例独立密钥往返）；**密文红线**：数据密钥（redaction.dataKey.v1，原版同 framing LVRD1）经 host.keychain 既有 capability 注册面（宿主装配 setKeychain 两段式注入，settings-book 同款），缺省不可达 = 密文写面 503 fail-closed 不留明文退路，「读 DB 无明文」= probe-b4b-privacy-vault 字节级负向断言（db/-wal/-shm 拼接扫明文 + 密文前缀在库双证据）；**具名适配**：#80 unlock PDF 密码域具名 501（redaction-ocr.exe 裁定不接）文本引擎形态=granted 项逐项复核、preflight 入参=M06 源 ids（附件 ref 解析属壳工作区域）、ready 失守投影 stale 不代写（M06 域唯一写者）、bumpRuleVersion 不跨模块） | probe-b4b-privacy-vault 66 checks + probe-c3-privacy 23 checks（mount 常量 108→134 随批修正） |
| M08 法规库 | 首批 + 批6（2026-11-19） | `juscite.law.library` | 8 | #93 → ✅（GET /mirror 镜像锚点快照 = status 语义，强适配 lccc 唯一镜像）/ #96 → ✅（GET /documents/:id 按 WJBS 定位；沿革/条文目录细粒度未接线，行内注记）/ #94 → ✅【批6】（GET /facets——documents CSV 全量流式单遍聚合：ZDJGMC top20/GBRQ 年份/FLFGDZWJFLDM·SXX 原码直方图（列义只取表头自明字段，GB/T 数据元语义不猜测；lccc 无逐件效力状态列 → 原版 statuses 分面具名缺省不冒充）；聚合缓存落模块 DB（facets_cache，键=镜像指纹可重建派生面））/ #95 → ✅【批6】（GET /search——流式确定性子串检索（BT/FWZH/ZDJGMC/WJBS 四字段加权排序 + matched 全量计数 + top-limit 限量；scope=articles 增 contents CSV 条文命中：行序限量采集 ≤100 后确定性排序 + snippet 窗口，文档元数据经既有 documents/:id 组合；**ER-C4-d 消解具名分歧**：FTS5/bm25/queryTerms 概念提升链属原版 legal.db 四表形态不搬，lccc 唯一镜像形态不建倒排副本））/ #97/#98 → ✅【批6】（GET /update 状态面 + POST update/check + POST update/install——legalData.js 远端更新链全量移植：Ed25519 签名清单验签（schemaVersion=1 字段校验 EXACT；验签公钥缺省=原版 LICENSE_PUBLIC_KEY 同值，Config.manifestVerifyKeyHex 可注入测试键）+ 版本比较 + 204=current + 磁盘空间闸 + Range 断点续传 + gunzip 哈希/字节双校验 + integrity/版本/计数三重库校验 + .bak 回滚原子换库；**桩测形态（任务书红线）**：opsBase 缺省=update 三面 503 fail-closed（远端链属可选增强，lccc 唯一镜像不依赖），出站过 M21 离线闸（装配 setIsOffline 两段式），换库落点=模块自有 bundle 目录（镜像本体永 lccc 只读零写入），**具名不搬**：delta 增量分支（channel-block-delta-v1）不搬——全量包路径已承载 install 语义（清单 delta 字段仍参与 EXACT 校验））；#99 → ➖（壳原语 openExternal）/ #100 → ➖（已停用通道，原四态即 ➖） | probe-m08-search-facets 33 checks【批6】+ probe-c3-law-library 19 checks |
| M09 日程 | 续批 | `juscite.schedule.board` | 6 | #101-105 → ✅5 全量（events GET/POST/PATCH/DELETE + remind；提醒去重账落库=原版内存 Set 缺陷具名修正；GET deadline 日历算术 basis 具名不冒充法律结论） | probe-c3-schedule（同上） |
| M10 待办 | 首批 + 批6（2026-11-19） | `juscite.tasks.board` | 6 | #106/107/109 → ✅3（list/add/complete；complete=queued→done 单向不可逆，借 harness 编排口径）/ #108 → ✅【批6】（caseList=GET tasks?caseId=：case_id 列幂等迁移 + listByCase 排序照原版（done 尾段→due 空值殿后→due ASC→插入序）；缺案返空数组不校验存在性照原版；**cases detail 聚合面联动**=宿主装配 tasksByCase 回调注入（cases-registry hooks 同名槽位，pendingModules 具名注记随批改写为只剩 schedule 维度））/ #110 → ✅【批6】（PATCH tasks/:id——title 必填/due YYYY-MM-DD 校验/caseId ''→null 清关联，换案双向 AGENTS.md 同步照原版触发序）/ #111 → ✅【批6】（POST tasks/:id/due）/ #112 → ✅【批6】（DELETE tasks/:id——返回删前快照）；关联案件校验=装配注入 caseExists（缺案 400「关联案件不存在」原文，回调缺位 503 fail-closed）；AGENTS.md 同步=syncCaseWorkspaceTodos/buildTodoSection EXACT 移植（workspace.js:101-155，「## 待办」节替换语义，案件目录/标题经装配 caseWorkspace 回调，只写自己的待办节不越界）；审计=task.add/update/due/remove/toggle 五类 kind 照原版 action 名落 M19 哈希链；**具名不搬**：publishTasksChanged 的 BrowserWindow 广播（runtime 无窗域、零新增 SSE kind 铁律、todos_* kind 属 thread 域不冒充 → UI 面经 HTTP 轮询语义） | probe-m10-tasks-residual 32 checks【批6】+ probe-c3-tasks 22 checks |
| M11 业务会话 | 乙批 | `juscite.chats.bridge` | 1 | #113-119 → ✅7 全量（6 条 = core threads 面直接映射零新表，setCase = PATCH threads 新增 caseId 可选字段；append = **具名拒绝面** 409 conflict 逐字含内核正道，M4 红线可机检落点） | probe-c3-chats 18 checks + probe-b2-a4 66 checks |
| M12 内核对话桥 | —（已等价存在）+ 批6 评估已决 | 主仓 `delegate/` 全家 | — | #120-124 → ✅5 全量（原四态即 ✅）；`ai-continuations` 磁盘续跑增强项 → **批6 评估已决：不桥接，具名顺延**（评估对象=原版 AiContinuationStore（pristine main.js:158xxx/ipc.js:162540 的 <userData>/ai-continuations 磁盘快照库）与批2 内核 3 通道（autoFill/analyzeImportFolder/recognizeContract）的桥接。结论三条：①原版 3 通道执行链=一次性内核抽取 client.chat(null,…)（ipc.js cases:autoFill 全链实证），全程不经过 AiContinuationStore——ai-continuations 只服务 agent:chat/agent:chat:recover 的会话形 AI 轮次恢复，原版本就无此桥，「桥接」是新架构无正本可对账；②本仓 M4/M11 已裁定会话语义唯一落点=内核 threads/turns/items，runtime 侧再落 ai-continuations 磁盘库=会话态第二事实源，R3 双写红线具名拒绝；③3 通道执行面真前置（脱敏会话跨模块回接 + sessionless 一次性内核抽取面 + 离线闸 + 双审计 + applyCaseAutoFill 回写）=五项跨模块链非低风险。处置：执行面维持 501 fail-closed（不半截冒充），cases-registry.ts 头注具名评估全文 + 3 通道 501 消息文案随批改写，批次未排随业主圈定） | probe-b7-models / probe-b7-k3-auth 等既有系列 + probe-b4-cases-deep 40 checks（501 消息与台账零回归） |
| M13 技能 | 甲批（差异点） | `juscite.skills.custombin` | 4 | #125-133 → ✅9 全量（主面 9 通道原四态即 ✅ = 主仓 server/skills.ts + skill-catalog；差异点 saveCustom/回收站/restore 由本模块落位）；#131 importCustom = ✅ 壳侧已等价存在（runtime 侧具名不实现——zip+文件框原语 executor:'host'，不冒充，R3 不双写） | probe-c3-skills-custombin 26 checks + probe-b4-d2-skills |
| M14 MCP 中心 | 续批+批5 | `juscite.mcp.jc` + `juscite.mcp.center` | 2+13 | #147 → ✅（GET /registry + POST /tools/:name/invoke = jc 一方登记，**强适配** JC MCP stdio，U-15 实测消解：stdio/无鉴权/RUNTIME_NOT_CONFIGURED fail-closed 透传）；#134-146 → ✅13 全量【已搬入 2026-11-19 批5】（mcp.center 13 路由 I-1 追加表尾 [243..255]：#139 center 全量清单（**并 #147 的 FIRST_PARTY_MCPS+REMOTE_SLOT_MAP 全量语义，ER-C4-k 消解**）+ #140 health（宿主注入 mcpProvider 只读投影，缺省 {ready:false}）+ #141 readiness 状态机全链移植 + runtime 具名适配 keychain_unavailable 一档；#142-146 plugins 五通道（EXACT server key 白名单 + 缺省矩阵回填 + install/configure/toggle/uninstall/import-legacy）+ #134-138 custom 五通道（parseCommandLine EXACT 含未闭合引号具名 400）；红线：远程槽位只做登记/配置/启停面零外部连通，凭据域=host.keychain 两段式注入 get/set/delete（缺省不可达=凭据写面 503 fail-closed、DB 字节级零明文负向断言），legacy=pkulaw.token EXACT 键复制原值不删；具名修正：custom id 同毫秒碰撞（原版缺陷）补随机后缀；工具域 10 项（法规/研究域 8 + yuandian/qcc 内核 EXACT 工具名接线）与 opencode.json 生成面**不在 #134-146、业主未圈不抢跑**，留终验报告具名） | probe-c3-mcp-center 78 checks + probe-c3-jc 7 checks 零回归 |
| M15 微信助手 | 乙批 | `juscite.weixin.link` | 5 | #148-151 → ✅4 全量（状态机/游标/退避/去重落 runtime DB；**iLink transport 缺省未注入 = login 具名 503 fail-closed**，外部协议真连经宿主装配注入）；+POST /link/poll 长轮询面 | probe-c3-weixin 33 checks |
| M16 设置/凭据/提供方 | 乙批 | `juscite.settings.book` | 13 | #152-164 → ✅13 全量（secrets 密文经 host.keychain，不可达时 set/get 具名 503 fail-closed、模块 DB 字节级零明文=发现 2 还债负向断言；opencode.json 单写迁移 = B6 delegate 配置生成面，本批不碰 delegate 具名） | probe-c3-settings 34 checks |
| M17 账号与社区 | —（暂缓 S） | — | — | #165-171 → 未搬 7（**暂缓**：业主裁定不进 0.3.0，本表 §5.3 M17 维持）；#172 → ➖1（远端社区拉取，原四态即 ➖） | —（验收探针暂不设计，同 §5.3 M17） |
| M18 支持与诊断 | 甲批 | `juscite.support.diagnostics` | 4 | #173-176 → ✅4 全量（诊断包构造白名单负向断言=案名金丝雀；tickets/upload 走 Config.outboundUrl 可配置出口，未配置/离线具名拒绝=OPS_BASE 悬空 U-08 的诚实形态） | probe-c3-support 20 checks |
| M19 审计链 | 首批 | `juscite.audit.ledger` | 3 | #177/178 → ✅2 全量（append/list + verify 全链重算篡改具名到行；HMAC 密钥经 host.keychain 待接线，当前 sha256 链形态） | probe-c3-audit（首批四探针合计 80 checks） |
| M20 引导 | 首批 | `juscite.onboarding.checklist` | 2 | #179-181 → ✅3 全量（get/guideStatus → GET state 投影；complete → POST steps/:stepId/complete 幂等；Config.steps 行为变体） | probe-c3-onboarding（同上） |
| M21 离线闸 | 甲批 + 批6 出站穷举收口（2026-11-19） | `juscite.airplane.gate` | 3 | #182/183 → ✅2 全量（state GET/POST + assertOutboundAllowed 过闸原语 + 审计联动）；【批6】出站点全量过闸接线落地（原「具名落 B7 收口」消账）——出站点清单 O1-O8 正本落 airplane-gate.ts 头注（O1 law 更新链/O2 settings 模型探测/O3 support 工单出口=前三者先行接线；O4 mcp/provider 远程连接原语四触点 connectOne/reconnect/refreshCatalog/callTool 本批接线（http-server 装配段 setAssertOutbound 两段式回接；**批5 mcp-center 三方插件远程槽位 go-live 唯一连接点=本原语**，槽位登记面零 fetch 零 spawn 无独立出站点）；O5 knowledge 外部法源检索（juscite-gui 执行器 knowledge_legal_external_sources，flk.npc.gov.cn）本批接线（loopback 读真状态面，enabled=true → ToolResultIsError 具名 policy_blocked；闸真源不可达=维持 fail-soft 具名不冒充 fail-closed）；O6 应用级更新=壳侧 host.updater 壳自持/O7 遥测=代码实测零出站点/O8 weixin iLink=transport 缺省未注入 503 fail-closed——三者具名归类；loopback 127.0.0.1 本机自进程不过闸 + 内核 provider 出站属 opencode/codex 二进制自有网络面（非 runtime 代码调用面）具名边界）。闸关=全出站具名拒绝（domain 具名到 serverId+transport），闸开=逐点放行记录（建连结算 lastConnectedAt/调用回执/假 server calls 计数） | probe-c3-airplane 23 checks + probe-m21-outbound-gate 27 checks【批6】（O4 三 transport 逐点过闸进程内+spawn 全链 over wire+O5 执行器闸真源真状态面） |
| 六能力（§5.2） | C2 | `juscite.host.capabilities` | 2 | 六能力登记 + 声明面/裁决面 2 条新路由（parking 范式第三实例，TTL 120s fail-closed，零新增 SSE kind） | probe-c2-capabilities 26 checks |

**桌面能力 27 项归属**：#190 dialog:pickFolder → ✅ host.file-dialog；#191-195 update 5 → ✅ host.updater（壳侧自研 HTTP 更新形态保留，B0-R1b 行为等价兜底）；#198-202 credentialAccess 5 → ✅ host.keychain 子操作（§5.2.2 尾注归并成立；壳侧 safeStorage 还债 = B0-R3 ✅，probe-b0r3-keychain 16 checks）；#203-208 无通道六能力 → ✅6（C2 登记）；#210 全局断网闸 → ✅（runtime 侧 = `juscite.airplane.gate` 状态面+过闸原语；壳侧 session.webRequest 层壳自持；【批6】出站逐点接线已落地 = O1-O8 清单见 airplane-gate.ts 头注 + probe-m21-outbound-gate）；#184-189 window 6 / #196-197 app:preferences 2 / #209 外部打开 1 → ➖9（**壳原语壳自持**，Kun 壳源重建（B0-R1 ✅）行为等价兜底；host.window/host.shell 在六能力中无登记 → §9.4 ER-C4-c）。

**工具 39 项归属**：24 个一方 MCP 工具中 **17 项执行面已承载**（search_laws→❌见下；list_cases/get_case→cases 面；list_case_files/search_workspace/read_case_material→evidence 面；list_skill_resources/read_skill_resource/search_skill_resources→主仓 D2 skills 面承载（粒度差异行内具名）；list_documents/get_document/search_documents→documents 面；read_document_attachment→主仓 attachments 既有面；list_schedule→schedule 面；list_tasks→tasks 面；check_party_conflict→cases conflicts 面）——但 **EXACT-NAME 模型工具名注册面整体未落**（runtime/src/modules 零 ToolDecl；grep 24 个工具名零命中；mcp-jc 头注具名：走 mcp/provider.ts 机制 = **B6 接线**），已承载项不计未搬、行内注记。未搬 21 项 = 法规/研究域 8 工具名（search_laws/search_laws_batch/get_law_article/get_law_articles_batch/get_law_history/refine_research_candidates/read_research_record/update_research_record：检索/沿革/研究记录执行面无落点 + 工具名注册随 B6）+ yuandian/qcc 插件注册凭据面 2（源指引面在 `mcp/research-workflow.ts:87` PRIMARY_LABELS，注册/凭据面随 B6）+ opencode agent 定义 10（**设计缺口**：本文件 §5 无落点节，仓内零 `.opencode`/零 `juscite*.md` agent 定义，内核提示词域随内核配置面批次，建议业主圈定）+ redaction-ocr.exe 1（**B5**，裁定 C-4 页面域，M06 范围注记具名不接）。opencode.exe → ✅（主仓内核 delegate spawn 面，M4 红线既有）；pkulaw → ✅（主仓 B5 `mcp/pkulaw-fallback-auth.ts` + probe-b3-pkulaw 绿）。

### 9.3 未搬项清单（原 82 项；B4 后续 7 + 批4 M06 14 + 批4b M07 12 + 批5 M14 13 + 批6 M08/M10 残余 8 项 2026-11-19 搬入移出后余 **28**，具名批次；批8 终验注记见表尾）

| 批次/去向 | 项数 | 明细（§3 编号） | 具名原因 |
|---|---|---|---|
| ✅ **B4 后续**（cases 内核+目录导入）【已搬入 2026-11-19】 | 7 → 0 | #11 importFromFolder、#12 autoFill、#13 defaultFolder、#14 scanImportFolder、#15 analyzeImportFolder、#16 createFromFolder、#17 recognizeContract 全量落位（cases-registry B4 后续 8 路由 I-1 追加：目录导入 4 通道照原版语义——#14 扫描六类白名单/20MB/100 文件/深度 2、#11 目录→新案 stage=导入+材料复制、#13 默认目录=模块案件文件区根、#16 由目录建案+skipDirs 脚手架；内核 3 通道 #12/#15/#17 数据面落位——case_ai_requests 请求台账+pending→bridge_missing 状态机+GET /ai-requests 通道可列出，执行面具名 501 not_implemented 随 B5 M07 脱敏会话+批6a M12 ai-continuations 桥，不冒充已接桥） | 探针=probes/probe-b4-cases-deep.mjs（40 checks 全绿，逐通道断言）+ probe-c3-cases 39 checks / probe-c3-support 20 checks 零回归 |
| ✅ **B5 批4**（M06 重资产 14 项）【已搬入 2026-11-19】 | 14 → 0 | #62 source:pick、#63 source:list、#66 job:startSource、#67 document:start、#68 job:cancel、#69 job:finalize、#70 job:confirm、#71 review:get、#72 review:page、#73 review:thumbnail、#74 review:save、#75 review:decision、#76 job:returnToReview、#78 derivative:export 全量落位（redaction-anonymizer 14 路由 I-1 追加在模块段尾 [121..134]；引擎=anonymizer scrub CLI，评审介质=脱敏产物假名 token 面+40 行分页；进程治理面=引擎入口预检/来源快照 sha256 逐任务复核/AbortSignal 取消 kill/超时可注入短值/临时件清理/导出逐字节复核；pipeline_stage 事件承载进度；**具名顺延不冒充**：redaction-ocr.exe 二进制本体不接（裁定 C-4，PDF/图片源 pick 即具名 unsupported）、视觉缩略 nativeImage（文本介质缩略替代）、review:decision 规则作用域（privacy_rule 写入具名 501；批4b 已落规则面，redaction 决定面跨模块回接未排批）） | 探针=probes/probe-m06-redaction.mjs（74 checks 全绿：全链/取消收敛/pipeline_stage 进程内+SSE 双面/完整性具名拒绝/短超时注入/fail-closed/document 去重 stale/spawn HTTP 全链）+ probe-c3-redaction 7 checks 零回归（mount 常量 104→118） |
| ✅ **B5 批4b**（M07 规则/密文投递）【已搬入 2026-11-19】 | 12 → 0 | #79 preflight、#80 preflight:unlock、#81 pending:create、#82 pending:list、#83 pending:resume、#84 pending:discard、#87 rule:list、#88 rule:create、#89 rule:toggle、#90 rule:delete、#91 rule:export、#92 rule:import 全量落位（privacy-vault 12 路由 I-1 追加在模块段尾 [139..150]，表基线 231→243；密文域=prompt_cipher/value_cipher 数据密钥经 host.keychain 既有 capability 注册面（宿主装配 setKeychain 两段式注入，settings-book 同款），缺省不可达=密文写面 503 fail-closed 不留明文退路；.lvrules 加密包原版 LVRULE1 framing 逐字节兼容；**具名不冒充**：#80 PDF 密码域具名 501（redaction-ocr.exe 裁定不接，文本引擎形态=granted 项逐项复核）、preflight 入参=M06 源 ids（附件 ref 解析属壳工作区域）、ready 失守投影 stale 不代写 redaction_source、bumpRuleVersion 不跨模块、redaction review:decision 规则作用域跨模块回接未排批（501 维持）） | 探针=probes/probe-b4b-privacy-vault.mjs（66 checks 全绿：mount 表形/密文写面 fail-closed/rule CRUD 正负向/preflight-pending 状态机全链/导出导入跨实例往返/**DB 字节级无明文断言**/审计 payload 无明文/spawn HTTP 503 fail-closed）+ probe-c3-privacy 23 checks 零回归（mount 常量 108→134 随批修正）+ probe-c3-redaction 7 / probe-m06-redaction 74 零回归 |
| ✅ **批6**（M08+M10 残余 8 项）【已搬入 2026-11-19】 | 8 → 0 | #94 facets、#95 search、#97 update:check、#98 update:install、#108 caseList、#110 update、#111 setDue、#112 remove 全量落位（law-library 5 路由 I-1 追加在模块段尾 [107..111] + tasks-board 3 路由 I-1 追加在模块段尾 [115..117]（#108 走既有 GET tasks?caseId= 零新行），表基线 256→264；M08：facets/search=lccc 流式确定性检索面（ER-C4-d 消解，FTS5/bm25 具名不搬不建倒排副本）+ update 链=legalData.js 全量移植（Ed25519 验签/Range 续传/三重库校验/原子换库，opsBase 缺省 503 fail-closed 桩测形态、出站过 M21 离线闸、bundle 落模块自有面镜像零写入、delta 分支具名不搬）；M10：caseId 维度+update/setDue/remove（原版 ipc.js tasks:* 语义逐条对账：done 尾段排序/缺案 400 原文/''→null 清关联/换案双向 AGENTS.md 同步 EXACT 移植/task.* 五类审计 kind；cases detail 聚合面 tasksByCase 回调联动 + pendingModules 注记改写；BrowserWindow 广播具名不搬零新增 SSE kind）） | 探针=probes/probe-m08-search-facets.mjs（33 checks 全绿：合成镜像 facets/search 正负向+缓存+具名缺省注记 / update 链 stub 远端全链（验签/安装/bundle 直读/幂等/篡改签名/大小不符具名 fail/临时件清理）/airplane 403/spawn 503 over wire）+ probes/probe-m10-tasks-residual.mjs（32 checks 全绿：mount 138 表形/6 条逐位/caseList 排序与隔离/update setDue remove 正负向/AGENTS.md 节替换与换案双向/detail 联动/审计五类/spawn 全链 over wire）+ probe-c3-tasks 22 / probe-c3-law-library 19 / probe-c3-cases 39 / probe-b4-cases-deep 40 / probe-b2-a4 66 零回归 |
| **M12 评估**（批6 评估已决） | 0（不搬） | ai-continuations 桥接评估（业主圈定范围三） | 评估结论=不桥接具名顺延（①原版 3 通道执行链为一次性内核抽取不经 AiContinuationStore，原版本就无此桥；②runtime 侧磁盘续跑库=会话态第二事实源，R3 双写红线；③执行面真前置=五项跨模块链非低风险）——cases-registry.ts 头注具名全文；执行面维持 501，批次未排随业主圈定 | probe-b4-cases-deep 40 checks 零回归（501 消息随批改写后仍全绿） |
| ✅ **B5 批5**（M14 三方插件族）【已搬入 2026-11-19】 | 13 → 0 | #134-146（custom 5/center 3/plugins 5）全量落位（mcp-center 模块 13 路由 I-1 追加表尾 [243..255]：center 全量清单（并 #147 的 FIRST_PARTY_MCPS+REMOTE_SLOT_MAP 语义，ER-C4-k 消解）/health/readiness 状态机全链 + plugins install/import-legacy/uninstall/configure/toggle + custom list/add/update/remove/toggle；红线逐条落地——远程插件槽位只做登记/配置/启停面零外部连通（探针断网可测）、凭据域=host.keychain 既有 capability 注册面 setKeychain 两段式注入（get/set/delete 三操作最小面；缺省不可达=凭据写面 503 fail-closed、台账零行、模块 DB 字节级零明文）、legacy 导入=pkulaw.token EXACT 键复制原值不删；EXACT 名守卫=server key/regName/凭据键/env 名全以目录常量为单一事实源；parseCommandLine EXACT 移植含未闭合引号具名 400；具名不冒充：**工具域 10 项与 opencode.json delegate 配置生成面不在本批**（业主未圈，内核侧 EXACT 工具名接线 + mcp/provider.ts 重建联动留终验报告具名）；具名修正：custom id 同毫秒碰撞（原版缺陷）补随机后缀） | 探针=probes/probe-c3-mcp-center.mjs（78 checks 全绿：mount 117 表形/[104..116] 逐位/前 99 sha 不变 + catalog 全量清单矩阵（qcc10/pkulaw9/yuandian1+defaultOn 2/4/1 EXACT）+ fail-closed 503 零行 + plugins/custom/legacy 三族正负向全链 + readiness 八态机（not_installed→disabled→missing_key→health_unavailable→connecting→needs_auth→connection_failed→ready→case_service_disabled）+ DB 字节级零明文 + 审计九类 kind EXACT + spawn HTTP 全链）+ probe-host-route-table 28 checks（256=243+13 表尾逐位钉住、前 99 sha 不变）+ probe-c3-jc 7 / probe-b2-a4 66 零回归 |
| **M17 暂缓** | 7 | #165-171（account 7） | 业主裁定暂缓 S（本文件 §5.3 M17 维持：云依赖与离线工作台定位冲突） |
| **B6**（工具域） | 10 | 法规/研究域 8 工具名 + yuandian/qcc 插件面 2 | 执行面（检索/沿革/研究记录）无落点 + 内核侧 EXACT-NAME 注册（mcp/provider.ts 接线）；批5 已落三方插件的**登记/配置/启停面**（juscite.mcp.center），执行面与内核接线仍未搬（业主未圈，留终验报告具名） |
| **设计缺口**（agent 定义） | 10 | 10 个 opencode agent 定义（juscite.md 主代理 + 9 子代理） | 本文件 §5 无落点设计（§3.4.3 仅考古记录）；仓内零 `.opencode` 树；属 opencode 内核配置域，批次未定，**建议业主圈定** |
| **B5**（随包二进制） | 1 | redaction-ocr.exe | M06 范围注记具名不接（页面/OCR 域，裁定 C-4）；anonymizer CLI 已承载检测/替换引擎 |
| **合计** | **28**（原 82，B4 后续 7 项 + B5 批4 M06 14 项 + B5 批4b M07 12 项 + B5 批5 M14 13 项 + 批6 M08/M10 残余 8 项 2026-11-19 搬入移出） | | 业务 7 + 工具 21（桌面 0） |

> **批8 终验注记（2026-11-19，终验员批）**：本表十行已逐行对账终核——六个消账行（B4 后续 / B5 批4 / B5 批4b / 批6 / M12 评估 / B5 批5）✅ 标记与探针指针全部与本会话终跑实测相符（probe-b4-cases-deep 40、probe-c3-cases 39、probe-c3-support 20、probe-m06-redaction 74、probe-c3-redaction 7、probe-b4b-privacy-vault 66、probe-c3-privacy 23、probe-m08-search-facets 33、probe-m10-tasks-residual 32、probe-c3-tasks 22、probe-c3-law-library 19、probe-b2-a4-threadops 66、probe-c3-mcp-center 78、probe-c3-jc 7、probe-host-route-table 28，全部 exit 0、checks 数与行内记载逐一相符；路由表 264 基线随 probe-host-route-table 终跑复核）；四个未消行（M17 暂缓 7 / B6 工具域 10 / 设计缺口 10 / B5 随包二进制 1）具名维持 **28 项**不动。本会话新残项均已在行内/VERIFICATION §16 具名（keychain 生产装配注入、工具域 opencode.json delegate 配置生成面、ai-continuations 不桥接维持 501、redaction review:decision 规则作用域跨模块回接 501 维持、批7 四 wheel 需业主裁定）。§9.4 无新增 erratum（本终核未发现新的实现↔正本分歧；唯一文档面修正=本节标题行滞后计数 49→28，随本注记归零）。

### 9.4 erratum / 分歧清单（C4 对账具名，**不修设计正本**；沿用「消费端代码 > 考古实测 > SPEC 文字」口径）

| # | 分歧 | 正本记载 | 实测现态 | 处置 |
|---|---|---|---|---|
| ER-C4-a | M01 顺延通道数 | 本文件 §5.3 M01 落点行【已搬入】标注称「内核与目录导入**八**通道具名顺延」 | cases-registry.ts 头注具名 = 内核 3（autoFill/analyzeImportFolder/recognizeContract）+ 目录导入 4（importFromFolder/createFromFolder/scanImportFolder/defaultFolder）= **7**（17 = 落位 10 + 顺延 7） | 按消费端代码口径记 7；标注行文字已随 B4 后续搬入轮次修正（2026-11-19，§5.3 M01 落点行 + §9.2 M01 行）——分歧消解 |
| ER-C4-b | M10 通道/路由覆盖 | §5.3 M10 注册方式行设计 7 通道 5 路由（/v1/tasks GET/POST、/:id PATCH/DELETE、/:id/toggle） | tasks-board 实现 3 路由 3 通道（list/add/complete 单向），update/setDue/remove/caseList 未落且模块头注**未具名此顺延** | **分歧消解（2026-11-19 批6）**：实现补齐——7 通道全量落位（6 路由，#108 走 GET tasks?caseId= 零新行），模块头注具名改写为已实现事实 + 具名不搬清单（BrowserWindow 广播）；原版语义逐条对账（done 尾段排序/缺案 400 原文/换案双向 AGENTS.md 同步/task.* 审计）见 §9.2 M10 行 + §9.3 批6 行 |
| ER-C4-c | host.window / host.shell 归并缺位 | §5.2.2 尾注「window:\* 6 通道、app:preferences 2 通道作为 **host.window** 子操作归并」；§5.3 M05 数据边界行「files:imageData → **host.shell**」 | C2 六能力登记（host-capabilities.ts:51-56）= tray/notification/print-pdf/keychain/updater/file-dialog，**无 host.window、无 host.shell**；两族通道（window 6 + app 2 + 外部打开 1 + files:imageData）壳侧自持，B0-R1b 行为等价兜底 | 消费端代码优先；capability 归并缺口具名，待业主裁定补登记或维持壳自持 |
| ER-C4-d | M08 检索面收窄 | §5.3 M08 数据边界行设计四表 legal_meta/legal_document/legal_article/FTS5 + 9 个 EXACT 工具名 | 实现=锚点快照 DB + 500MB 级 CSV 限量流式（?limit≤100）+ 按 WJBS 单文档定位；FTS/facets/条文沿革细粒度未建（强适配 lccc 唯一镜像口径下的诚实收窄形态） | **分歧消解（2026-11-19 批6，检索面部分）**：facets/search 面在锚点快照+限量流式既有形态上补齐（#94 聚合缓存落模块 DB + #95 流式确定性子串检索）；**FTS5 具名分歧保留不修正本**——FTS5/bm25/queryTerms 属原版 legal.db 四表形态，lccc 唯一镜像形态不建倒排副本不落第二份数据（模块头注 + GET /search 响应 note 字段双具名）；条文沿革细粒度与 9 个 EXACT 工具名注册仍随 B6 工具域（§9.3 B6 行） |
| ER-C4-e | capabilities 键数 | §2.1 口径 A 与 §5.1.4 #6 称「12 个既有 capability 键」 | probe-host-route-table #5 实测 **11 键**（skills 形状机器相关深比对适配；契约 §8.2 所记 12 与实测 11 分歧）——探针头注已具名 | 已入档（探针头注）；引用不重计 |
| ER-C4-f | C2 路由字面前缀 | §5.2.3 表记 `POST /v1/host/capabilities`、`POST /v1/host/calls/:callId` | 实际 `/v1/juscite.host.capabilities/capabilities`、`/v1/juscite.host.capabilities/calls/:callId`（C1 已入库前缀校验要求 /v1/\<moduleId\>/ 三段命名）——host-capabilities.ts 头注具名 erratum candidate | 已入档；语义（声明面+裁决面/parking/TTL）与设计一致 |
| ER-C4-g | scope 复合值 | §5.2.2 六能力 scope 含 'turn + ui' 复合值 | C1 CapabilityDecl 单值形状；host-capabilities.ts 头注具名：ui 侧经声明面登记 | 已入档（erratum candidate） |
| ER-C4-h | schedule 提醒缺省 | 契约 §1.3 示例 Config.reminder.mode default 'interval' | schedule-board.ts 头注具名：缺省 **'off'**（无投递通道时不默认开定时器，fail-closed 取向） | 已入档（erratum candidate） |
| ER-C4-i | 路由表总数落后态 | ROADMAP §13/线C 行记「probe-host-route-table 28（**127 条** = 99 core + C2 2 + C3 26）」 | 现探针基线 = **209 条**（甲批 36 + 乙批 46 追加后，probe-host-route-table.mjs 头注 2026-11-18 实录；前 99 sha 基线不变） | 文档落后态非缺陷；ROADMAP 下轮文档轮次刷新 |
| ER-C4-j | redaction_source stale 联动 | §5.3 M04 风险行「docs:updateContent 写 redaction_source 为 stale，M04↔M06 必须先定失效通知跨模块接口」 | 实现具名不落：M06 引擎适配 anonymizer **句柄制无源台账表**（documents-shelf/evidence-board 头注同款具名「stale 联动不适用；跨模块失效通知属 B7 收口面」） | 设计前提（31 表 schema 整体移植）已随强适配消解；消费端代码优先 |
| ER-C4-k | mcp:list 语义收窄 | §3.2 #147 原语义 = 列 FIRST_PARTY_MCPS + REMOTE_SLOT_MAP 全量清单 | 续批实现 GET /registry 仅 jc 一方登记（收窄态）；**2026-11-19 批5 消解**：juscite.mcp.center GET /center 落全量清单语义（firstParty 6 + remoteSlots 4 + plugins 3 视图 + customs 视图，probe-c3-mcp-center catalog 段逐位断言） | 分歧消解（§9.2 M14 行内注记 + §9.3 B5 批5 行） |
| ER-C4-l | 契约对表 9 窟（引用） | contract-alignment-table.md 262 行中 9 簇记载与现实现分歧（ER-BH01/BH02/BH11/BH21/S3/SUM 等，全部「doc 记缺陷在档、现实现已修」的文档落后态） | probe-r1b-contract-full 65 checks 全覆盖机检绿；报告落 `.tmp-bughunt/r1b-coverage.md` | 已入档（B0-R1b ✅）；C4 对账引用不重复展开 |

> **文档回写缺口（非 erratum，对账说明）**：port-plan §5.3 的【已搬入 2026-11-18】标注只覆盖 11 个 M 域（M01/M02/M03/M04/M05/M11/M13/M15/M16/M18/M21）；C3 首批+续批搬入的 8 域（M06/M07/M08/M09/M10/M14/M19/M20）当时未回写标注——本节 §9.2 模块行已统一补记，正本逐行不涂改。

*C4 对账完（2026-11-18）。对账依据全部来自本仓文件实读（runtime/src/modules 19 文件、probes/manifest.json 106 探针、probe-c3-\*/probe-host-route-table/probe-r1b 头注、ROADMAP/README）与既探针结论引用；未重跑大套件、未跑构建、KEY 未读、未 commit、未 push。*
