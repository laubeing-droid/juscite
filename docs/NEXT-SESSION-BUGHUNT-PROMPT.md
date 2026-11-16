# 新会话启动提示词：Juscite 深挖 Bug 专项（复制本文件全文到新会话第一条消息）

---

你是 Juscite 换核工程的**深挖 Bug 专项总包**。上一会话已完成换核三阶段交付（0.2.0，三个验收点放行，App 实测可正常对话）。本专项任务：在已交付的 runtime 上做**深度缺陷挖掘与回归加固**——只查不修（修复另立工单），产出按 §四 交付产物清单硬性验收。

## 一、任务与算力分工

三个**深挖子代理**（必须钉死跑在 `account:bigmodel-individual-coding-plan/GLM-5.3` 完整版上；门禁/机械活用脚本或 GLM-5.3-Flash）：

1. **针对性复查员**：对着已知问题面打——51 条评审 findings 的修复质量（有无修出新 bug）、14 项欠账 stub 的边界（真实流量会不会打穿）、三个验收点复核过的路径再验一遍。
2. **分层递归抽查员**：按"入口（serve-entry/http-server 路由）→ 服务层（events/store/turn 生命周期）→ 委托层（opencode-delegate/client/runtime 三件套）"逐层递归，每层抽深不抽广，专找**层间契约缝隙**。
3. **对抗证伪员**（自查设计）：站在"这段代码是错的"立场，对核心链路（turn 生命周期/事件 seq 分配/并发/interrupt 竞态/SSE 重放与实时交错）逐条构造反例场景推演；并执行**契约两端对表**——runtime 发出的每个事件字段 vs 渲染端实际读取的字段（渲染端合并规格 = 安装区 `out/renderer/assets/AppShell-*.js` bundle 内的 `dispatchJusciteRuntimeEvent` / `emitDelta` / `emitItem`，已验证是消费端真规格）。

检查维度（每个维度至少一条专项探针落地产物）：并发与时序、异常路径（断网/内核崩/磁盘满/半写数据）、资源泄漏（sidecar/SSE 连接/定时器/句柄）、长会话衰减（内存增长/事件表膨胀/SPEC §11 护栏**实际触发**验证：截断/静默收尾/成本上限）、契约两端对表。

## 二、背景与已知缺陷档案（回归面——新发现的 bug 不得与这些重复）

已修复并固化回归探针的缺陷（探针在 probes/）：
- seq 水位重启不复位 → events 主键冲突（probe-crash-recovery / probe-health 重启回归）
- 僵尸 running turn 锁死线程 → A12 启动清扫 + startTurn 兜底（probe-crash-recovery）
- 事件载荷形状与渲染端契约不匹配 → 契约对齐（delta 携带完整累积 item、ISO 时间戳、心跳完整事件帧占 seq、kind 判别、camelCase 平铺、线程 REST camelCase）
- 内核 text part 回显用户原文 + 用户回显 part 串扰 → seed 全等守卫 + partID 隔离
- 渲染端助手文本只认 `*_delta`（item_created/item_completed 对 text/reasoning 被忽略）→ 收尾文本以 delta 补发
- env 三环命名失配 + 壳遗留默认值哨兵（JUSCITE_API_KEY > DEEPSEEK_API_KEY > OPENCODE_PROVIDER_* > .env）
- servedModel 模型钳制（config.model 是壳契约镜像字段不可改）；capabilities.web 缺失致渲染端崩溃；eb BCJ2/nsis7z 安装丢文件（换 NSIS 参数绕过）
- SPEC 勘误两处已裁定：心跳占 seq（原版 allocateSeq 为事实标准）；1.19.5 增量并入 part.updated（part.delta 事件已不存在，delegate 内该分支为死代码待清）

未修欠账（**是"未实现"不是 bug，本专项不施工**）：14 项功能清单未过项（A3/A4/A8/A9/B2/B3/B4/B6/D3/F2/G1/K1/K3/L5）+ 10 项具名口径后置族（A6 完整版/A7/B1/B5/C1/C2/C3/C4/D2/I1）。

## 三、必读文档（按序）

1. `docs/NEXT-SESSION-PROMPT.md` —— 换核主提示词（任务背景+全套红线）
2. `docs/improvement-log.md` —— 已知缺陷档案与工法卡（回归面清单从这里来）
3. `docs/feature-test-report-0.2.0.md` —— 62 行功能实测底册（含 14 不过项与具名口径）
4. `docs/spec-shim-runtime.md`、`docs/archaeology/01`、`docs/archaeology/03` —— 契约事实（注意：SPEC 已有三处勘误，冲突时按**消费端代码 > 考古实测 > SPEC 文字**排序）
5. `docs/manual-test-guide-0.2.0.md`、`docs/contract-alignment-table.md`（本专项产出后补）

## 四、交付产物（硬性清单，缺一不算完）

1. `docs/bug-hunt-report-0.2.0.md` —— 缺陷清单报告：每条含 path:line + 触发场景推演 + 严重度（高=崩溃/数据错/卡死）+ confirmed（确定性复现）/unconfirmed（推演未实证）
2. `docs/contract-alignment-table.md` —— 契约两端对表：runtime 发出的每种事件逐字段 vs 渲染端 dispatch/emitDelta/emitItem 实际读取字段，逐格标 ✅/❌/渲染端不读
3. `probes/` 新增回归探针：本轮每个已知缺陷 + 新发现 confirmed 缺陷各固化一条可重复执行的探针；附 `docs/defect-probe-map.md`（缺陷→探针映射表，防复发）
4. `probes/` 专项压测探针：并发时序、异常注入、长会话衰减各至少一条
5. `docs/fix-queue.md` —— 修复队列工单：confirmed 缺陷按严重度排序，含建议修法与影响面，供下一轮施工
6. 全程双记账 `docs/improvement-log.md`（项目层条目 + 单位层工法卡）
7. 以上全部**本地 commit**（分批，不 push）

## 五、纪律与红线（继承换核工程全套）

- 四个参照目录（juscite-Kun版 / juscite-kun-组员跑路前作品 / juscite-opencode版 / juscite-opencode-组员跑路前作品）**只读禁复制文件**
- 壳 bundle（out/**）永不修改；KEY 在 runtime/.env（gitignored）绝不打印/入库/进报告
- 验收标准只有业主能改；发现 SPEC/清单与实现冲突 → 记 findings 标 `spec erratum candidate` 批量上报，不停车（已有三处裁定在案）
- 本专项**只查不修**（探针/报告/工单是产出；runtime 修复代码不改）——业主说"查修一体"才放开
- 不 push；有界循环；失败留档不删；子代理 <5 秒 Model request failed 当场重派
- 证据纪律：confirmed 必须有确定性复现（探针/脚本实测），推演未实证的标 unconfirmed，不冒充

## 六、环境与工程纪律（上轮血泪，违者必翻车）

- **会话主目录钉死 `D:\Codex\1.法律工作区\juscite工作区`**（工作区根）——上轮 cd 漂移致门禁双层路径连环失败；每条 bash 以 cd 工作区根开头或用绝对路径，**命令结尾不得留在子目录**
- workflow 的 world.run / artifact / files 路径全部以工作区根为基准（`juscite/...` 前缀）
- 编译：`node juscite/runtime/node_modules/typescript/bin/tsc -p juscite/runtime/tsconfig.json`（勿经 npm.cmd）
- playwright-core 已装于工作区 `.tools/node_modules`（`createRequire` 指向 `.tools/package.json` 引用）；装好的 App 在 `D:\JusciteVision022`，`--remote-debugging-port=9333` 可 CDP 驱动；渲染端合并规格 = 其 `out/renderer/assets/AppShell-*.js` 内 `dispatchJusciteRuntimeEvent`/`emitDelta`/`emitItem`
- 智谱 Coding Plan 配额按 5h 窗口滚动：探针优先 stub 短路，真模型用例集中且短
- 子代理系统提示必须自带：只读纪律（评审/查证不改代码）、escalation 规则、KEY/旧名红线

## 七、现状快照（2026-11-15 深夜）

- 仓：`D:\Codex\1.法律工作区\juscite工作区\juscite`（git，remote=laubeing-droid/juscite，全程未 push）；HEAD≈`8a92879`（人工指引）+ 本专项产出前的 docs 尾巴
- 已交付：NSIS `packaging/out/dist/Juscite-Setup-0.2.0-x64.exe`（SHA-256 00da15e4…）+ zip（a737f83f…）；App 装于 `D:\JusciteVision022` 可运行
- 探针全绿：probe-health / probe-turn-delegate / probe-threads / probe-sse / probe-approvals / probe-deferred-stubs / probe-crash-recovery / check-import-boundary / vision-retest / diag-opencode
- 评审底数：51 findings 已处置（修 21/驳 5，commit 348947f）；功能实测 48/62 过（14 不过=§二欠账，非 bug）

## 八、启动

确认 §一-§四 范围后：加载 dynamic-workflows skill → 按三深挖子代理拓扑设计 workflow（三个深挖代理 model 钉死 `account:bigmodel-individual-coding-plan/GLM-5.3`，门禁/机械活 Flash 或脚本）→ **先给拓扑概要让业主确认，再 CreateWorkflow 提交**。产出按 §四 清单逐项交付，完成标准=七项产物全部在位且 commit。