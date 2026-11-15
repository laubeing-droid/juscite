# Juscite 后续施工路线图（ROADMAP）

> 业主裁定（2026-11-15）：**14 项欠账 + 全部具名后置族，全量修复，不做部分修，不按使用场景裁剪**。
> 本路线图 = 后续施工的唯一排期依据。新会话接手时：读本文件 + `docs/fix-queue.md`（B1.5 施工工单）+ `docs/bug-hunt-report-0.2.0.md`（缺陷台账）。
> 完成定义（每项通用 DoD）：专项探针/实测过 → 全量双门（tsc + probe-health）→ 重打 asar+NSIS+zip → 装机复测 → 功能清单该行注记清除 → 本地 commit（不 push）。
> **2026-11-15 深夜更新**：B0 深挖专项已收口（23 缺陷 / 22 单工单 / 36 探针，HEAD=665851e）；git 历史因推送事故整树重建——**旧 commit 哈希全部失效**（引用一律改读文件内容或当前 HEAD；旧历史备份 = 工作区根 `juscite-history-backup-20261115.bundle`）。

## 总目标

0.2.0（三验收点已放行）→ **0.3.0：功能清单 62 行全绿（零 ❌、零具名口径依赖）+ fix-queue 22 单清零（复现探针全部翻转）+ BH-23 挂账裁定归档**。

## 批次总览

| 批次 | 主题 | 范围 | 依赖 | 体量 | 产出版本 |
|---|---|---|---|---|---|
| **B0** ✅ | 深挖 Bug 专项 | **已完成（2026-11-15，只查不修红线守住，runtime 零改动）**：台账 23 缺陷（22 confirmed / 高严重度 2 / 交叉确认 3）→ `docs/bug-hunt-report-0.2.0.md`；22 单修复工单 → `docs/fix-queue.md`（A-E 分组）；契约两端对表 + 缺陷探针映射 + 新探针 36 个（回归 9 / 复现 23 / 压测 3），四批 commit 入库 | — | 已耗 | 已交付（HEAD=665851e） |
| **B0.5** | 具名口径审计 | 3a 测试 48 个"过"中的 10 项具名口径逐项定性（降级程度/是否接近没有），产出定性清单并入后续批次范围（B0 契约对表可复用作底） | B0 ✅ | S | 审计清单 |
| **B1** | 稳定性与速赢 | L5 内核自愈（watchdog 15s×3 复活实测；**与 FIX-09（sidecar 重启后客户端打死端口不自愈）同属自愈链，建议同批合修**——watchdog 复活 runtime 而客户端不重连=白复活）；G1 文档流水线（pipeline.py 补 import json + 五步全链实测；**≡ FIX-14 同项，勿双修**）；H3 /v1/workspace/status 实现 | 无 | S+M | 0.3.0-rc1 |
| **B1.5** | 深挖修复施工 | **按 `docs/fix-queue.md` 22 单施工**（A-E 分组同面合修，严重度序：FIX-01 IM 轮询契约 / FIX-02 delta 增量语义两高单先打）；修复语义 = `probe-bug-*` 修后第一信号 exit 2 NOT-REPRODUCED → 同一提交翻转断言成回归守卫；FIX-02 须联动翻转 `probe-regress-event-shape.mjs` 旧"全文"断言 + 装机视觉复测；BH-23 不在队列（挂账待业主裁定，建议=判不成立、关账不删档） | B0 ✅ | L（22 单） | 0.3.0-rc2 |
| **B2** | 会话与交互面 | A4 五端点真实实现（fork/goal/todos/compact/resume-thread，连带 B3 goal/todo/create_plan 三工具）；A6 审批交互完整版（delegate 层审批拦截→壳卡片→裁决→放行/拒绝）；A7 用户输入追问（questions[]→表单→裁决→继续）；**SPEC §3 P1 剩余事件族**：pipeline_stage、tool_call_ready、tool_result_upload_wait、tool_storm_suppressed；**SPEC §11 护栏盘点与补全**：七项护栏（工具输出截断/检索限流/静默 150s 收尾/单 turn 硬上限 30min/usage 必发/白名单硬失败/路径校验）逐项盘点实现面，缺的补齐 + 全部触发实测（150s 静默收尾数值已随 B0 压测补测；**usage 面 = FIX-11 事件形状失配**——渲染端读 `event.usage.{promptTokens…}` 子对象、我方发平铺，按工单修完 UI 用量才可见） | B1.5 | L+ | 0.3.0-rc3 |
| **B3** | 法律工具主干 | B1 的 11 个法律特有工具 MCP local server（data_compliance/search_skills/load_skill/refresh_skills/install_skill/document_skill_execute/request_document_preferences/resolve_legal_document_template/request_office_fallback/fact_verification_finalize/compress_context——**权威清单口径 2026-11-15/16 订正：原"12 个/等"系笔误层遗留，『第12个』无档案可证（总包代裁），正本=tool-allowlist.ts LEGAL_TOOL_NAMES，审计 named-caliber-1.md §B1）+ B5 MCP providers 注册（250ms 异步）+ pkulaw 调研 prompt 联动（同步等待 30s）——已施工 2026-11-16（`9354e0a`..`0db06dd` 五件），记账轮五探针全绿 | B2（审批门先在，工具执行受门控） | **XL** | 0.3.0-rc4 |
| **B4** | 技能体系 | D2 技能管理（/v1/skills + refresh + install）+ D3 技能注入（SkillManifest triggers/allowedTools/priority、活动上限 3、注入预算 24KB、93 技能全链路）——D2/D3 依赖 B3 的 load_skill 等工具 | B3 | L | 0.3.0-rc5 |
| **B5** | 知识库 | C2 知识库全量（sync/search/agent-sources/retrieve/diagnostics/tree、L1-L5 分层、folder/file 管理）+ C3 引用规范（GB/T 7714）+ C1 记忆（FileMemoryStore 照抄）+ F2 学习迭代六命令（用真 C2，替换最小端点） | 无硬依赖（可与 B3/B4 并行） | **XL** | 0.3.0-rc6 |
| **B6** | 附件与流式 | C4 附件全量（上传/from-file/图片尺寸/textFallback/诊断/内容读取 + turn 带附件真实进内核；**含 FIX-20：attachmentIds 静默吞改具名拒绝**）+ B6 工具结果流式（onUpdate → tool_result 部分输出实时渲染） | B2（事件面） | M+M | 0.3.0-rc7 |
| **B7** | 模型面与收尾 | A3+K1 模型选择与上游模型列表（多模型 provider 配置 + /model 命令 auto\|pro\|flash 映射 + runtime/info 回显；**含 FIX-15：servedModel 列表/单查两面一致**）；A8 子代理委派（delegation 工具 + child 事件 + 子会话可见）；A9 计划模式（plan mode/create_plan/guiPlan/.juscitesdd 持久化）；B4 工具目录变更（tool_catalog_changed + toolCatalogFingerprint）；K3 Codex 账号模式（chatgpt 登录流程全实现——**真账号实测需业主提供账号**，否则标注"代码就绪、账号实测待业主"） | B2/B3 | L | **0.3.0 正式** |
| **B8** | 终验 | 全量回归（62 行清单零 ❌ 零具名口径依赖 + 深挖探针全绿：复现 23 条全部翻转 NOT-REPRODUCED 并转回归守卫、回归 9+压测 3 绿）+ 14+10 项清单注记全部清除 + 重打分发 + 交付文档刷新 | 全部 | M | 0.3.0 |
| **B9** | 交付完整性与账实审计 | verify.ps1 8/99 FAIL 修复 + 哈希基线重建（含 G1 资源树变更重生成）；账实同步四方互查（SPEC/功能清单/交付说明/改进记录）；tools/verify.ps1 -TestRun 全绿 | B1/B8 | M | — |
| **B10** | 安全与许可审计 | 本机攻击面（8899 无鉴权模式被本机进程/网页打的风险、Bearer 弱默认、DNS rebinding）；路径穿越（附件/知识库/合规）；提示注入面（外部文档指挥模型）；依赖 CVE（npm audit）+ node_modules 许可证审计 + 字体 OFL/vendor 声明核对 | B3（工具面就位后） | L | 报告+修复工单 |
| **B11** | 环境兼容实测 | 多机分发实测（不同 Windows 版本）；无网启动；杀软干扰；旧数据共存隔离（%APPDATA% 边界）；冷启动耗时画像；G2 OCR 引擎二进制装机后真实识别回归 | B8 | M | 0.3.0 终验报告 |

## 业主配合项（非施工，需业主提供资源）

| 项 | 需要什么 |
|---|---|
| IM 真实收发（M1–M10） | 五通道真实凭据（钉钉/企微/QQ/飞书/微信扫码）——FIX-01 修后轮询契约才通，实测排在 B1.5 之后 |
| K3 真账号实测 | Codex/OpenAI 账号 |
| G2 真实识别回归 | OCR 引擎二进制装机（paddleocr/tesseract） |
| B11 多机实测 | 至少一台非开发 Windows 机器 |

## 条目级 DoD 摘要（批次内每项额外满足）

- **B1.5 通用（22 单）**：修后 `probe-bug-bhNN` 打出 exit 2 NOT-REPRODUCED → **同一提交**内断言翻转成回归守卫；高严重度 2 单加装机复测
- **FIX-01**：GET /v1/threads/:id 补 `turns[]` + `latestSeq`（形状对齐原版 hydrate 语义），IM 轮询探针 3 秒死限内收敛
- **FIX-02**：delta 改真增量；`probe-regress-event-shape.mjs:53-67` 旧"全文"断言同提交联动翻转；装机视觉复测回复无重复膨胀（真模型短对话）
- **L5**：杀 runtime 子进程 → ≤60s 内 watchdog 自动复活 + /health 恢复（探针实测）；端口 fallback×50 与错误码族回归
- **G1**：`ocr_agent.py pipeline` 五步全通过（含保存步）；资源树哈希基线按 HANDOFF §4 重建
- **A4**：fork 产出新线程（历史可读）/ goal+todos 状态机 / compact 真实压缩并出 compaction 事件 / resume-thread 重挂历史——各配探针
- **A6**：真实工具调用触发审批卡片 → 裁决放行/拒绝两条路径实测；白名单模式保留为"未配置审批时"的兜底
- **A7**：模型追问 → questions[] 壳表单 → 裁决回填 → 对话继续
- **B1/B5**：11 个法律特有工具经 MCP 可被内核调用（逐工具最小用例；清单口径订正见 B3 行——权威正本 tool-allowlist.ts LEGAL_TOOL_NAMES）；pkulaw prompt 命中 → 30s 同步等待实测（B3 五件已施工，probe-b3-mcp/tools-skills/tools-doc/tools-compliance/pkulaw 五探针记账轮全绿 2026-11-16）
- **D2/D3**：技能列表 API → 激活（≤3 个、≤24KB 预算）→ 注入对话生效（技能内容可观测）→ refresh/install 实测
- **C2/C3**：建库 → sync → 检索（top-N+引用字段 GB/T 7714）→ retrieve 注入对话全链实测
- **C4**：base64/from-file 上传 → 图片尺寸/textFallback → 诊断 → turn 携带附件内核真实读取
- **C1**：记忆 CRUD + diagnostics + 跨会话召回实测
- **F2**：六命令全通（status/list/get/queue/cancel/rollback），无启动 ERROR
- **A3/K1**：模型列表端到端 → /model 切换生效（sidecar 实收模型变更）→ runtime/info 回显一致
- **A8**：委派工具触发 child 事件（childThread/childTurn）→ 子会话在 UI 可见
- **A9**：create_plan → guiPlan 渲染 → .juscitesdd/plan 落盘实测
- **B4/B6**：工具目录变更事件+指纹；工具执行中 tool_result 部分输出在 UI 实时增长
- **K3**：auth-mode=chatgpt 全流程代码就绪；真账号实测标注"待业主"

## 全局纪律（继承换核工程）

- 四参照目录只读禁复制文件；壳 bundle 永不改；KEY 不入库不打日志不进报告；**push 纪律（2026-11-15 推送事故后业主裁定）：常态无 remote；未经业主明示 + 逐次圈定可出域目录 + push 前内容出域审计（内部文档/逆向考古永不推），永不 push**
- 深挖类任务（评审/对抗证伪）子代理钉 `account:bigmodel-individual-coding-plan/GLM-5.3`；机械活 Flash/脚本
- SPEC/清单与实现冲突 → 按"消费端代码 > 考古实测 > SPEC 文字"记 findings 标 `spec erratum candidate` 上报，不停车
- 每批次结束：progress 记录 + 清单注记清除 + commit；发现新缺陷 → 固化回归探针 + defect-probe-map 登记
- 会话主目录钉死工作区根（cd 漂移 = 上轮连环翻车根因）；workflow 路径全部 `juscite/...` 前缀（基准=工作区根）
- git 历史已重建（2026-11-15 推送事故撤回）：**旧 commit 哈希全部失效**，引用一律改读文件内容或当前 HEAD；旧历史备份 = 工作区根 `juscite-history-backup-20261115.bundle`（库外不上网）

## 与深挖专项的关系（B0 已收口，2026-11-15）

- **已交付**：`docs/bug-hunt-report-0.2.0.md`（台账 23）/ `docs/fix-queue.md`（22 单 A-E 分组）/ `docs/contract-alignment-table.md`（233 行逐字段对表）/ `docs/defect-probe-map.md` + 探针 36 个（回归 9 / 复现 23 / 压测 3），四批 commit 入库至 HEAD=665851e，runtime 零改动
- fix-queue 在 B1.5 插队施工——bug 修复优先于欠账（稳定性 > 功能面）；与 B1/B2/B6/B7 的同面项（FIX-14≡G1、FIX-09∈L5 自愈链、FIX-11∈§11 usage 面、FIX-20∈C4、FIX-15∈A3）已在批次行内标注，勿双修
- contract-alignment-table 与全部深挖探针 = 后续所有批次的门禁资产；动事件/契约面之前先过对表；新发现缺陷一律固化回归探针 + defect-probe-map 登记
