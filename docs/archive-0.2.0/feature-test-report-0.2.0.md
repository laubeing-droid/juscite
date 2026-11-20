# Juscite 0.2.0 功能测试报告（对照 docs/feature-checklist.md 逐项）

日期：2026-11-15 · 测试人：功能测试员（独立会话） · 依据：docs/feature-checklist.md（表体 58 功能行 + M 节 4 条红线，共 62 行）
口径：✔=壳侧自动保留（抽查）；◆/◉=runtime 侧（实测）；具名后置项按"清单既定口径"验收（stub 在位且如实，不静默）。
红线遵循：KEY 仅经进程 env 注入，本报告零 KEY 值、零掩码片段；壳 bundle 与资源树零改动；参照目录只读；未 push。

## 0. 测试对象与产物链取证（先读）

**功能测试对象 = 仓内组装树 `packaging/out/app-dir/`（2026-11-15 02:19-02:21 重打包版）**，探针对象 = `runtime/dist/`（仓内最新构建）。

**产物完整性取证（本轮实测，需业主裁定）**：

| 对象 | 文档记录（VERIFICATION/field-test） | 本轮实测 | 判定 |
|---|---|---|---|
| 仓外正本 `D:\juscite-ft\Juscite-0.2.0-win-x64-r2.zip` | zip `c7f95e0e…f8b6` | `c7f95e0e…f8b6`，内含 asar `c5fc8a62…a9fc` | ✅=交付正本 |
| 仓内 `packaging/out/dist/Juscite-0.2.0-win-x64.zip` | 同上应为 `c7f95e0e…` | **`a737f83f…5635`**（内含 asar `48d10467…7f00`） | ❌ 非交付版 |
| 仓内 `packaging/out/dist/Juscite-Setup-0.2.0-x64.exe` | `a9544e43…9a5e`（398,959,057 B） | **`00da15e4…d6d`（398,960,951 B）** | ❌ 非交付版 |
| `tools/verify.ps1` 哈希节 | 99 项基线 | **8/99 FAIL**（serve-entry.js、http-server.js、turn-manager.js、types.js、opencode-delegate.js、events.js、db.js、app.asar） | ❌ 基线停格在回炉前（4a699a4，2026-11-14 20:19），HANDOFF §4 要求改动后重建未执行 |
| runtime 源/树 serve-entry.js 三方 | — | repo `runtime/dist`=8ed31f46…；app-dir 树=1d4ba9a9…；基线=0192aa40… | 三值各异 |

结论：全量评审修复轮（348947f）之后仓内树做过一次**未入档的重打包**（dist 时间戳 2026-11-15 02:19），VERIFICATION/field-test 的哈希与资产仍指向 r2 交付版。**本轮功能测试跑的是较新的未入档树**；若以此树重新出产物，必须重建哈希基线并补验证记录。清单 M1"UI 不变"的证据链仍以 r2 时点对账（VERIFICATION §2）+ 本轮行为实测为准，第三版树的壳侧逐字节对账未做（见 §4-E）。

## 1. 结论速览

- **62 行逐项**：PASS 48（其中真行为实测 14、具名后置口径 10、壳侧抽查/资源冒烟 24）、FAIL 14、人工项随行注记 8 项（不计 fail，见 §5）。
- 自动化探针 8 项全绿（含本轮新增 2 项）；真模型消耗 1 轮短对话（工程预算 10-20 轮内）。
- **本轮查出的产品级异常（具名，均未静默）**：
  1. **L5 壳 watchdog 复活未发生**：杀 runtime 子进程后 153s 观察窗内零重启尝试、零 watchdog 日志、/health 不恢复（壳主进程存活）。端口 fallback（8899 占用→8900）与 401 语义两腿 PASS。
  2. **G1 文档流水线保存步崩溃**：`resources/document/pipeline.py:152,187` 使用 `json.dumps` 但全文件未 `import json` → Step 5/5 `NameError`。intake/parse/LDIR/semantic 四步正常。属资源树（换核零影响面）缺陷，修复需同步重建哈希基线。
  3. **产物链漂移**（§0 表）：仓内 dist ≠ 交付正本；verify.ps1 8/99 FAIL；基线未按 HANDOFF §4 重建。
  4. **清单账实不符两处**：①统计行写"54 项（17✔/14◆/23◉）"，表体实为 58 功能行（26✔/16◆/17◉）+M 节 4 条；②improvement-log 声称 A4 已记决策 #9 具名后置，清单 A4 行实际无注记（fork/goal/todos/compact/resume-thread 为 501 stub 且无具名记录）。
- F2 依赖面启动可见 ERROR：`[ERROR] [learning-iteration] no route /v1/knowledge/tree`（与 field-test §4 既有记录一致，C2 具名后置的直接后果）。

## 2. 自动化执行记录（autoRun，全部本轮实跑）

| # | 命令（cwd=仓库根） | 结果 | 覆盖 |
|---|---|---|---|
| 1 | `node probes/probe-health.mjs` | PASS | 进程契约：READY 握手/health 体/401 语义/threads 列表/runtime-info 回显/turn 生命周期/SSE 重放（stub） |
| 2 | `node probes/probe-threads.mjs` | PASS | CRUD/改名/turns/interrupt(discard)→turn_aborted+条目清理/steer→turn_steered/409 turn_in_progress/409 turn_not_running/400 validation_error/删除 |
| 3 | `node probes/probe-sse.mjs` | PASS | seq 自 1 起单调/since_seq 重放/Last-Event-ID 兜底/心跳持久化占号/重启水位回归 |
| 4 | `node probes/probe-approvals.mjs` | PASS | A6 具名降级守卫：approvals+user-inputs 501 not_implemented/capabilities 五键如实 unavailable/A6 白名单模式注记在清单 |
| 5 | `node probes/check-import-boundary.mjs` | PASS | src/ 除 delegate/ 外零 `@opencode-ai` import（SPEC §10 门禁） |
| 6 | `node probes/probe-turn-delegate.mjs` | PASS | **真模型端到端**：READY→建线程→turn→SSE `thread_created→turn_started→item_created→assistant_text_delta→assistant_reasoning_delta→item_completed→usage→turn_completed`，真回复"收到"（非 stub），delegate=opencode |
| 7 | `node probes/probe-deferred-stubs.mjs`（**本轮新增**） | PASS | 35 条具名 stub 路由全量 501 not_implemented（决不裸 404）；turn 带附件→501 拒绝不静默丢；/v1/usage 聚合形状+stub 轮后 total.turns≥1 |
| 8 | `node probes/probe-crash-recovery.mjs`（**本轮新增**） | PASS | A12：植入遗留 running turn→重启→stderr `recovered 1 interrupted turn(s)`→turn 转 aborted+turn_aborted 重放→线程解锁可再发 |
| 9 | `node tools/brand-scan.mjs --dir packaging/out/app-dir` | exit 0 | M3 归零扫描：业务位零命中；4 处法律语料 DOC-REVIEW（既有豁免口径） |
| 10 | `powershell -File tools\verify.ps1` | 哈希节 8/99 FAIL | §0 表产物链取证 |
| 11 | 打包态拉起系列（`D:\juscite-ft\probe-ft\ft2-*.ps1`，数据隔离：`%APPDATA%\Juscite` 4576 文 + `~/.juscite` 5 文挪存→测后原样还原逐数对账 OK；KEY 泄漏 grep=0 文件） | 见 §3 | 启动/IM 扫描/L5 两腿/清理 |
| 12 | OCR/办公运行时冒烟（`resources/office-runtime/python/python.exe`） | 见 G1-G3 | CPython/库/ocr_agent |
| 13 | asar 头部解析（python 结构化读 22,260 文件清单） | 见 §3 | F1/H4/I2/officecli 资产在位 |

新增探针入位：`probes/probe-deferred-stubs.mjs`、`probes/probe-crash-recovery.mjs`（stub 级、无额度消耗、临时数据目录自清理）。

## 3. 逐项结果（62 行）

> 图例：✅实测=真行为本轮实测；✅具名=按清单既定具名口径验收（stub/降级在位且如实）；✅抽查=壳侧资产/标记/启动级核验。❌=偏离清单预期且无具名覆盖。

### A. AI 对话内核

| # | 项 | 判定 | 证据与备注 |
|---|---|---|---|
| A1 | 对话主链路 | ✅实测 | probe-turn-delegate 真模型全链 PASS（autoRun#6）；多轮上下文：线程级 opencode session 复用在案（improvement-log 2026-11-15 评审轮真内核「石榴」暗号实测），本轮为省额度未重跑多轮 |
| A2 | 思考链 | ✅实测 | 真模型流含 `assistant_reasoning_delta`（autoRun#6 事件序列在案） |
| A3 | 模型选择 | ❌ | `/v1/runtime/info` 回显经 servedModel 钳制为真实服务模型（probe-health 断言过）；但**多模型选择与 auto/pro/flash 切换未实现**——runtime 单服务模型设计（opencode.json 全局钉 glm-5.3-flash；improvement-log 2026-11-15 servedModel 条），清单 A3 预期的切换面不存在且无具名后置记录 |
| A4 | 会话管理 | ❌部分 | 列表/改名/删除 ✅（probe-threads）；**fork/goal/todos/compact/resume-thread = 501 stub（http-server.ts:336-346）且清单 A4 行无具名后置注记**——improvement-log 声称已记决策 #9，账实不符（具名，见 §1） |
| A5 | 中断/转向 | ✅实测 | probe-threads：interrupt(discard)→turn_aborted+非 user 条目删除、steer→turn_steered、409 语义全过；真内核 steer 端到端在案（评审轮「转向成功」+usage=2），本轮未重跑真内核 steer（省额度） |
| A6 | 审批流 | ✅具名 | 白名单模式在位：probe-approvals 全过（501 具名 stub/capabilities 如实/清单注记在位）；每请求 tool.ids() 全关+法律白名单正则+静态拒 bash/edit/write/apply_patch（SPEC §5/§6、improvement-log 评审 #2） |
| A7 | 用户输入追问 | ✅具名 | 决策 #9 不进本次构建；user-inputs(+旧拼写) 501 具名 stub（autoRun#4/#7 验证） |
| A8 | 子代理委派 | ❌ | delegation 工具与 child 事件未接线；SPEC §3:75 具名"child 字段暂不实现"，但清单 A8 行无具名记录，映射面未施工 |
| A9 | 计划模式 | ❌ | plan mode/create_plan/guiPlan/.juscitesdd 持久化均未实现（无 MCP 工具层），清单无具名记录 |
| A10 | 用量统计 | ✅实测 | 真模型流含 `usage` 事件（autoRun#6）；/v1/usage 聚合查询形状+计数验证（autoRun#7） |
| A11 | 事件流重放 | ✅实测 | probe-sse 全项 PASS 含重启水位回归、心跳持久化占号 |
| A12 | 崩溃恢复 | ✅实测 | probe-crash-recovery（本轮新增）确定性 PASS：遗留 running turn→boot 清扫 aborted→线程解锁（§1 僵尸 turn 缺陷的回归守卫） |

### B. 工具系统

| # | 项 | 判定 | 证据与备注 |
|---|---|---|---|
| B1 | 内置工具 18 个 | ✅具名 | 清单 B1 具名后置（MCP server 属下一施工步）；现状 fail-closed 白名单模式在位（probe-approvals+清单注记） |
| B2 | 工具审批门 | ❌部分 | policy 门=白名单模式在位（随 A6 具名降级族）；**PreToolUse/PostToolUse hooks 语义未映射**，无具名记录 |
| B3 | GUI 本地工具 | ❌ | goal/todo/create_plan 工具未接线（goal/todos 端点 501 族），清单无具名记录 |
| B4 | 工具目录变更 | ❌ | tool_catalog_changed 事件与 toolCatalogFingerprint 零实现（SPEC §3 P1 kind 未发），无具名记录 |
| B5 | MCP 工具 | ✅具名 | 清单 B5 具名后置（与 B1 同批）；opencode.json mcp 段空 `{}` 为既定现状 |
| B6 | 工具结果流式 | ❌部分 | 工具部件状态迁移有 item_updated（评审 #8 在案）；**onUpdate→tool_result 部分输出未实现**；本轮短对话未触发工具调用，工具事件流未观测 |

### C. 知识与记忆

| # | 项 | 判定 | 证据与备注 |
|---|---|---|---|
| C1 | 记忆 | ✅具名 | 决策 #9 后置；/v1/memory 五路由 501 具名 stub + capabilities.memory 如实 unavailable（autoRun#4/#7） |
| C2 | 知识库 | ✅具名 | 同 C1；knowledge 全路由 501 具名 stub；F2 的启动 ERROR 为其直接后果（见 §1） |
| C3 | 知识检索引用 | ✅具名 | 清单具名"随 C2"；同族 stub 在位 |
| C4 | 附件 | ✅具名 | 决策 #9 后置；attachments 六路由 501 具名 stub；**turn 带附件→501 拒绝不静默丢**（http-server.ts:255-262，autoRun#7 验证） |

### D. 技能系统

| # | 项 | 判定 | 证据与备注 |
|---|---|---|---|
| D1 | 技能库 | ✅抽查 | 资产树实测：`resources/skills` 顶级 93 目录、顶级 SKILL.md 91 个——与清单口径逐字吻合（递归含深层子库共 1600 个 SKILL.md）；经 API/注入的"可用"依赖 D2/D3（未施工面） |
| D2 | 技能管理 | ✅具名 | 决策 #9 后置；/v1/skills+refresh+install 501 具名 stub（autoRun#7） |
| D3 | 技能注入 | ❌ | SkillManifest/triggers/allowedTools/上限 3/24KB 预算全部未实现（无 MCP 工具层），清单无具名记录 |

### E. IM 通道（决策 7：第一版只测启动不报错）

| # | 项 | 判定 | 证据与备注 |
|---|---|---|---|
| E1 | 钉钉 | ✅启动级 | 打包态启动日志 0 ERROR/0 FATAL（autoRun#11）；通道标记在 asar（DWClient×10/dingtalk×52）。**局限**：无凭据时通道不初始化（零通道日志、零连接尝试），真实收发=人工项 |
| E2 | 企微 | ✅启动级 | 同上（wecom×40/replyStream×9）；WSClient 真连=人工项 |
| E3 | QQ | ✅启动级 | 同上（asar 含 qq 通道标记）；markdown 降级逻辑未触发 |
| E4 | 飞书/Lark | ✅启动级 | 同上（feishu×10537/lark×72/Lark×157——fork 版 SDK 在位）；websocket 真连=人工项 |
| E5 | 微信助手 | ✅启动级 | 同上（ilink×41/18790×4）；实测 18790 端口**未监听**=桥按需懒启动（无凭据不拉起）；QR 登录/语音=人工项 |
| E6 | IM webhook | ✅启动级 | asar 含 claw/webhook 标记（claw×2255/webhook×81）；`/claw/im` 端到端未测（无凭据无入口流量）——人工项 |
| E7 | IM 联动 | ✅启动级 | interrupt(discard) 换线程的 runtime 侧语义已由 probe-threads 实测；IM 侧联动（404 重建/文本建 Schedule 任务）需真实 IM 流量=人工项 |

### F. 调度与自动化

| # | 项 | 判定 | 证据与备注 |
|---|---|---|---|
| F1 | Schedule 任务 | ✅抽查 | asar 内 `/out/main/claw-schedule-mcp-node-entry.cjs`（554B，asar 头解析在位）；`schedule:status` IPC 标记×2；启动 0 schedule 相关 ERROR；真实任务执行=人工项 |
| F2 | 学习迭代 | ❌ | 依赖 /v1/knowledge/*（C2 具名后置）→ 打包态启动日志实测 `[ERROR] [learning-iteration] Learning iteration failed: no route /v1/knowledge/tree`（与 field-test §4 既有记录一致）；F2 自身无具名后置记录，启动可见 ERROR 属偏离 |

### G. 文档/办公

| # | 项 | 判定 | 证据与备注 |
|---|---|---|---|
| G1 | 文档解析流水线 | ❌ | **缺陷具名**：`ocr_agent.py pipeline` 于 Step 5/5 保存步 `NameError: name 'json' is not defined`——`document/pipeline.py` 未 import json，`json.dumps` 两处（:152/:187）；intake(类型判定)→parse→LDIR→semantic 四步实测正常输出。属资源树（换核零影响面）固有缺陷，非本次换核引入；修复=补 1 行 import + 按 HANDOFF §4 重建哈希基线 |
| G2 | OCR | ✅冒烟 | `ocr_agent.py auto` 最小用例：txt 直读 success（engine=direct_read, confidence 1.0，结构化 JSON）；`engines` 列出 paddleocr/tesseract 已注册；PNG 用例在两引擎不可用时**结构化降级不崩溃**（success:false + 引擎逐一跳过日志）。局限：本机无 OCR 引擎二进制，真实识别执行未测（机器级缺失，非产品缺陷） |
| G3 | 办公运行时 | ✅实测 | 内嵌 CPython **3.11.16**（--version 实测）；docx/openpyxl/pptx/lxml/PIL/reportlab 六库 import 全过 |
| G4 | 文书导出 | ✅抽查 | asar 标记 export-markdown×3、officecli 全链在位（asar 头解析 `/juscite/node_modules/@officecli/officecli/vendor/officecli.exe` 33MB）；GUI 导出未实测（人工项） |
| G5 | 模板系统 | ✅抽查 | asar 标记 templates:list×2；模板 CRUD/learn/generate 未实测 |
| G6 | 写作辅助 | ✅抽查 | asar 标记 inline-completion×10；补全/富文本复制未实测 |
| G7 | 字体 | ✅实测 | `resources/office-fonts/NotoSerifSC-{Regular,Bold}.ttf` 文件在位实测 |

### H. 文件工作区

| # | 项 | 判定 | 证据与备注 |
|---|---|---|---|
| H1 | 工作区管理 | ✅抽查 | asar 标记 workspace-changed×5；pick/watch GUI 流未实测 |
| H2 | 文件操作 | ✅抽查 | 壳 IPC 在位（基线结构对账+启动正常）；逐项操作未实测 |
| H3 | Git 集成 | ✅抽查 | branches/switch/create-and-switch 标记在位；`/v1/workspace/status` = 501 具名 stub（清单注记"status 端点 ◆"，autoRun#7 验证） |
| H4 | 文件系统 MCP | ✅抽查 | asar 内 `/out/main/filesystem-mcp-node-entry.cjs`（16,790B，asar 头解析在位） |

### I. 数据合规

| # | 项 | 判定 | 证据与备注 |
|---|---|---|---|
| I1 | 合规任务 | ✅具名 | /data-compliance/* 全路由 501 具名 stub（SPEC §2 P2，autoRun#7 四方法验证）；进度推送未实现随 stub |
| I2 | 合规 Web 界面 | ✅抽查 | asar 内 `vendor/data-compliance-review-codex/data-compliance-web/` 74 文件（app.py 48KB/compliance_worker/config 等，asar 头解析在位）；Web 起服未实测 |

### J. 知识源登录

| # | 项 | 判定 | 证据与备注 |
|---|---|---|---|
| J1 | ima | ✅抽查 | asar 标记 auth-status×6；`resources/scripts/ima-mcp-server.py` 文件在位；**真实扫码登录/凭据刷新=人工项（需真实账号）** |
| J2 | pkulaw | ✅抽查 | open-console×10/auto-claim×8 标记在位；**真实凭据 claim=人工项** |
| J3 | 其他源 | ✅抽查 | yuandian/wk/tyc/qcc open-console 家族标记在位；真实跳转=人工项 |

### K. 模型与凭据

| # | 项 | 判定 | 证据与备注 |
|---|---|---|---|
| K1 | 上游模型列表 | ❌ | 壳 IPC 标记 upstream:models×4 在位；runtime 侧**未暴露上游模型列表端点**（路由面无此路由，SPEC 亦未列），端到端不通且无具名记录。**〔勘误 SE-02，2026-11-20，业主「同意1-15」批1-05 落地〕**：「端到端不通」表述与消费端事实不符——模型列表是壳→上游直连（fetchModelsForEndpoint→upstreamOpenAiModelsUrl 直连外部 /v1/models），runtime 从不在链路上；改记为「runtime 面无此能力（设计如此）」，不构成端到端阻断（勘误台账=docs/bug-hunt/00-ledger.md §四） |
| K2 | 模型凭据 | ✅实测 | 打包态实测：env 闸门放行→runtime 拉起→delegate=opencode（autoRun#11）；解析优先级代码在案（serve-entry.ts:93-118：JUSCITE_API_KEY > DEEPSEEK_API_KEY > OPENCODE_PROVIDER_API_KEY > .env + 全等哨兵）；双通道（env/设置页）真对话由 field-test §2⑤ 实测在案；probe-turn-delegate 走 .env 通道本轮 PASS |
| K3 | 账号模式 | ❌人工项 | `--auth-mode` 参数接受（serve-entry.ts:38）但无 chatgpt 登录流程；需真实 ChatGPT 账号验证；清单自带"[推断]是否保留待定"标记，**待业主裁定后定测试范围** |

### L. 运维

| # | 项 | 判定 | 证据与备注 |
|---|---|---|---|
| L1 | GUI 更新 | ✅抽查 | gui:update-state 标记×5；`app-update.yml` 占位域实测在案（HANDOFF §3 已知项）；真更新流未测（无更新服务） |
| L2 | 错误上报 | ✅实测 | `error-report.config.json` 实测：token 空串（上报禁用），env 注入口径见 HANDOFF |
| L3 | 日志 | ✅实测 | 打包态实测日志 `logs/juscite-2026-11-15.log`，[INFO]/[LIFECYCLE]/[STDOUT]/[STDERR]/[WARN]/[ERROR] 结构化行在案 |
| L4 | 通知 | ✅抽查 | notification:turn-complete 标记×3；系统通知弹窗未实测 |
| L5 | runtime 生命周期 | ❌部分 | 端口 fallback ✅实测（8899 被 dummy 占住→壳 fallback→runtime 上 8900→health 200）；401→auth_required 语义 ✅（probe-health）；**watchdog 复活 ❌**：杀 runtime 子进程后 153s 零重启尝试、零 watchdog 日志、/health 不恢复（壳存活，日志仅 `exited with code 1`）——与清单"15s×3 失败重启"预期不符，具名（§1-1）。**〔勘误 SE-03，2026-11-20，业主「同意1-15」批1-05 落地〕**：0.2.0 壳 watchdog 只杀不拉（重启由 ensureRuntime 惰性触发）=按需拉起设计，清单「15s×3 失败重启」预期过强；0.4.0 重建栈复活链由主进程 SSE 重连循环承担并打包态实测（probe-l5-watchdog 20 checks，2026-11-15 `5843c55`）+错误码族/端口 fallback×50 回归探针补位（probe-l5-errorcodes 12 checks，2026-11-20 票#13 件3），E-1 业主裁定项身份维持（勘误台账=docs/bug-hunt/00-ledger.md §四） |

### M. 全局红线

| # | 项 | 判定 | 证据与备注 |
|---|---|---|---|
| M1 | UI 不变 | ✅ | 打包态三轮启动行为正常（进程 5 个/窗口/日志结构）；壳侧字节不变以 r2 时点对账（VERIFICATION §2）为据；**第三版重打包树（§0）壳侧逐字节对账未做**——建议补对账后再出产物 |
| M2 | 数据全新 | ✅实测 | 全新临时 data-dir→新 schema 四表实测（probe-crash-recovery 断言 threads/turns/items/events）；store 零迁移代码（db.ts 仅 CREATE TABLE IF NOT EXISTS；SPEC §7 拍板不做兼容层）；field-test §2① 旧数据隔离与还原在案；本轮 %APPDATA%4576 文+~/.juscite5 文挪存→原样还原逐数对账 OK |
| M3 | 零旧名 | ✅实测 | brand-scan exit 0（autoRun#9：2,576 文件+asar 字节级；4 处法律语料 DOC-REVIEW 属既有豁免）；本报告经同口径自扫（§7） |
| M4 | 内核真实 | ✅实测 | probe-turn-delegate 真模型 PASS：banner `delegate=opencode`、真回复非 stub、opencode 二进制哈希基线在 packaging/hashes（field-test §2⑤ sidecar 实收配置取证在案） |

## 4. 具名异常清单（汇总）

| # | 异常 | 层 | 证据 | 建议责任面 |
|---|---|---|---|---|
| E-1 | L5 watchdog 复活未发生（153s 零动作） | 壳行为 vs 清单预期 | ft2-step4 实测+日志 `exited with code 1` 后静默 | 业主裁定：基线壳 watchdog 语义考古（是否仅探活存活进程/是否离线告警不重启），再决定 runtime 侧补齐或清单勘误 |
| E-2 | G1 pipeline 保存步 NameError（缺 import json） | 资源树 | document/pipeline.py:152,187+traceback（本轮实测复现） | 资源树修复（1 行）+重建哈希基线 |
| E-3 | 仓内 dist ≠ 交付正本；verify.ps1 8/99 FAIL | 产物链 | §0 表全量哈希取证 | 业主裁定第三版树地位：入档（重建基线+补 VERIFICATION）或重出 r3 |
| E-4 | 清单统计行 54 vs 表体 58+4 | 清单 | 本轮 grep 计数（26✔/16◆/17◉） | 清单统计行勘误 |
| E-5 | A4 无具名后置注记（fork/goal/todos/compact/resume-thread=501）vs improvement-log 声称已记 | 清单/实现 | http-server.ts:336-346+清单 A4 行 | 补清单注记或补施工 |
| E-6 | F2 启动 ERROR（no route /v1/knowledge/tree） | 依赖面 | 打包态日志实测（launch#2）；field-test §4 既有 | 随 C2 施工收敛；或壳侧降噪（属壳 bundle，不可改） |
| E-7 | 无具名记录的未施工面：A3 切换/A8/A9/B2 hooks/B3/B4/B6 部分/D3/K1 | runtime | 各行备注 | 业主决策：进下一施工步清单并具名，或勘误清单 |

## 5. 人工项登记（需真人/真实凭据/真实流量，本轮不假装测过）

1. IM 五通道真实收发（含 markdown 回复/流式/文件回传/降级路径）——需真实机器人凭据。
2. 微信助手 QR 扫码登录、语音收发、iLink 桥真实会话（18790 懒启动未观测到监听）。
3. ima 扫码登录/refresh、pkulaw open-console 真实 claim-token/auto-claim、yuandian/wk/tyc/qcc 真实跳转。
4. K3 账号模式：需真实 ChatGPT 账号 + 业主对"是否保留"的裁定（清单自带待定标记）。
5. G4-G6 GUI 侧导出/模板/补全的实际交互、H1/H2 工作区 GUI 流、L1 真实更新服务、L4 系统通知弹窗。
6. F1 真实 Schedule 任务执行、E6 /claw/im 真实 webhook 入口流量。
7. I2 合规 Web 起服与浏览器流。
8. G2 真实 OCR 识别（需安装 paddleocr/tesseract 之一；本机两引擎二进制均缺）。

## 6. 口径与局限

- 决策 7：IM 五通道本版只测启动不报错——实测启动日志 0 ERROR/0 FATAL；**通道在无凭据时不做任何初始化动作（零通道日志、零连接），故"启动不报错"是弱断言**，真实通道行为全部顺延人工项。
- 真模型额度：本轮 1 轮短对话（回复"收到"）；多轮上下文与真内核 steer 引 improvement-log 2026-11-15 评审轮实测（未重跑，省额度）。
- 探针 stub 级项使用临时数据目录自清理；打包态测试全程数据隔离（挪存→还原→逐数对账）；KEY 零落盘（泄漏 grep=0）。
- runtime/dist 与 app-dir 树为评审修复后未入档构建（§0），探针结论对该树成立；r2 交付版的对应行为以 field-test 记录为据。

## 7. 复跑指引

```
# cwd = 仓库根（D:\Codex\1.法律工作区\juscite工作区\juscite）
node probes/probe-health.mjs
node probes/probe-threads.mjs
node probes/probe-sse.mjs
node probes/probe-approvals.mjs
node probes/probe-deferred-stubs.mjs      # 新增
node probes/probe-crash-recovery.mjs      # 新增（A12）
node probes/probe-turn-delegate.mjs       # 真模型，1 轮额度
node probes/check-import-boundary.mjs
node tools/brand-scan.mjs --dir packaging/out/app-dir
powershell -NoProfile -ExecutionPolicy Bypass -File tools\verify.ps1   # 当前 8/99 FAIL，见 §0
```

打包态拉起脚本（机内 ASCII 目录）：`D:\juscite-ft\probe-ft\ft2-step1-isolate.ps1`（数据隔离）→ `ft2-step2-launch.ps1`（拉起断言）→ `ft2-step3-imscan.ps1`（IM 启动日志扫描）→ `ft2-step4-watchdog.ps1`（L5 复活，当前 FAIL）→ `ft2-portfallback2.ps1`（端口 fallback）→ `ft2-step5-cleanup.ps1`（杀进程/KEY 泄漏 grep/还原对账）。KEY 经 env 注入（值不进任何脚本与记录）。
