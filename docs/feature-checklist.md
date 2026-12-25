# Juscite 功能清单（换核验收基线，v1）

> 依据：考古报告 01（juscite-Kun版 IPC 全集 + 端点面 + IM 专题）。
> 用法：换核完成后**逐项打勾**，任何一项行为异常 → 具名记录，不静默降级。
> 实现层图例：[壳]=壳 bundle（换核零影响自动保留）；[runtime]=内层运行时（换核对象，新 runtime 必须实现）；[资源]=resources-extras 随包资产（零影响）；
> 换核影响图例：✔自动保留 / ◆需新 runtime 实现 / ◉委托 opencode 后映射实现。
> 注意：✗ = 不适用于本清单（opencode 系独有功能如许可验证/案件工作台不在 Kun版 功能面，不列入）。
> **[壳]/[资源] 行 ✔ 的证据锚（2026-12-04同步）**：历史组装与交付对账见`docs/internal/VERIFICATION.md` §2/§7及§48。原TestRun分支与专用守卫已按业主裁决删除，历史锚不代表本轮已重验；本轮成品启动与安装升级须在已核实的独立环境另验。[runtime]行✔须具名探针，机检见`probes/probe-b9-consistency.mjs`。

## A. AI 对话内核（换核主战场，[runtime]）

| # | 功能项 | 子项/验收要点 | 影响 |
|---|---|---|---|
| A1 | 对话主链路 | 新建会话→发消息→流式回复→end_turn；多轮上下文连续 | ◉ |
| A2 | 思考链 | assistant_reasoning_delta 流式展示 | ◉ |
| A3 | 模型选择 | 设置页选模型；/model 命令切 [auto\|pro\|flash]；模型信息回显（/v1/runtime/info）。**B7-1 施工完成（2026-11-16，`00ab71c`）**：多 provider 配置+/model 映射+回显一致（FIX-15 两面一致守卫延续）；原取证探针 20 checks 记账轮复核绿。**2026-12-08 证据更新**（原取证探针 #165 换核后已不可运行，归档 `probes/_archive/oneoff-20261208/`）：现役守卫＝probe-regress-servedmodel（建／单查／列表三处 servedModel 钳制，两面一致）、probe-a1-model-face（模型目录族：残留值钳制、现行值透传、目录只含现行型号）、probe-bug-bh15（FIX-15 回归守卫） | ✔ |
| A4 | 会话管理 | 列表/改名/删除/分叉（fork）/goal/todos/compact 压缩/会话恢复 resume-thread | ✔（五端点 2026-11-15 B2-1 `0406e9c`：thread-ops.ts + goal/todo/create_plan 三工具入 MCP 面；probe-b2-a4-threadops 65 checks 记账轮复核绿） |
| A5 | 中断/转向 | interrupt（含 discard）→turn_aborted；steer→turn_steered 下一循环生效 | ◉ |
| A6 | 审批流 | approval_requested 事件→壳审批卡片→POST /v1/approvals/{id} 裁决→tool_result(approved)。**具名降级（2026-11-15）：映射降级：白名单模式**——1.19.5 无稳定交互式 permission（原产品 arch03 §1.5 同样不监听 permission 事件）；已施工：每请求 tool.ids() 枚举全关+法律白名单正则放行（pkulaw-/yuandian/qcc-legal-）+ opencode.json 静态拒 bash/edit/write/apply_patch。**2026-11-15 B2-2 `714b71f` 升级完整版**：approval-gate.ts delegate 层拦截→卡片→裁决→放行/拒绝续跑，/v1/approvals/{id} 501 stub 摘除（probe-approvals 改版真裁决面）；原取证探针 46 checks 记账轮复核绿。**2026-12-08 证据更新**（原取证探针 #165 换核后已不可运行，归档 `probes/_archive/oneoff-20261208/`）：现役守卫＝probe-approvals（裁决端点真面：未知 id 404、坏请求体 400）、probe-s3-serialized-tools（on-request 恰挂起一次、审批绑定回合、拒绝即 isError 不执行）、probe-b2-dsh-plugin-host（裁决经 approval_resolved 事件）、probe-52-approval-finalize-converge（审批收尾不悬挂） | ✔（白名单映射降级仍为底层防线，历史注记保留） |
| A7 | 用户输入追问 | user_input_requested/questions[]→壳表单→POST /v1/user-inputs/{id}。**具名后置（决策 #9）：不进本次构建**，端点 501 具名 stub。**2026-11-15 B2-3 `544ebe4` 后置解除**：user-input-gate.ts questions[]→表单→回填→继续全链，501 stub 摘除（probe-approvals 增 user-inputs 真面）；原取证探针 40 checks 记账轮复核绿。**2026-12-08 证据更新**（原取证探针 #165 换核后已不可运行，归档 `probes/_archive/oneoff-20261208/`）：现役守卫＝probe-approvals（user-inputs 端点真面）、probe-b2-dsh-plugin-host（工具执行→追问挂起，user_input_requested 带 inputId／questions）、probe-s3-serialized-tools（user_input 直驱 A7 gate：绑定回合、cancelled=isError） | ✔（历史后置注记保留） |
| A8 | 子代理委派 | delegation 工具→child 事件（childThread/childTurn）→子会话可见。**B7-2 施工完成（2026-11-16，`cefb918`）**：原取证探针 27 checks（A/B/C/D/E 五档同型纪律）记账轮复核绿。**2026-12-08 证据更新**（原取证探针 #165 换核后已不可运行，归档 `probes/_archive/oneoff-20261208/`）：现役守卫＝probe-s3-serialized-tools（召集子任务：并发额度预留、同键去重、父取消收尾子回合）、probe-b2-a4-threadops（delegate_task 入册）、probe-faces-b6-a8-c1-c4（§B「child 事件→子会话可见」：子会话进列表且可读、父线程里程碑帧带 child 载荷、子用量记到父线程、delegate_task 工具往返与额度门；2026-12-08 补位） | ✔ |
| A9 | 计划模式 | plan mode、create_plan 工具、guiPlan、.juscitesdd/plan 持久化。**B7-3 施工完成（2026-11-16，`a909943`）**：原取证探针 33 checks 记账轮复核绿。**2026-12-08 证据更新**（原取证探针 #165 换核后已不可运行，归档 `probes/_archive/oneoff-20261208/`）：现役守卫＝probe-b2-a4-threadops（create_plan 结构化输出、计划落盘逐字一致、二次不撞名、agent 线程 Plan mode 门、plan-source 路径校验）、probe-r1b-contract-full（guiPlan 透传校验） | ✔ |
| A10 | 用量统计 | usage 事件累计；/v1/usage 查询（token/成本/缓存命中）。**2026-11-15 已施工最小实现**：每轮 usage 事件（message.info tokens/cost 映射，SPEC §11）+ /v1/usage 聚合查询（按线程/总计） | ◆ |
| A11 | 事件流重放 | 断线后 since_seq/Last-Event-ID 重放不丢事件；15s heartbeat；壳侧批量合并 delta 正常 | ◆ |
| A12 | 崩溃恢复 | runtime 重启后遗留 running turn 收敛 aborted；会话历史完整可读 | ◆ |

## B. 工具系统（[runtime]，工具执行走 opencode 生态）

| # | 功能项 | 子项 | 影响 |
|---|---|---|---|
| B1 | 内置工具 18 个 | 7 通用（read/bash/edit/write/grep/find/ls，内核自执行）+ **11 个法律特有（权威清单，审计 named-caliber-1.md §B1 口径，总包代裁 2026-11-15——『第12个』无档案可证，正本=`runtime/src/server/tool-allowlist.ts:41-53` LEGAL_TOOL_NAMES）**：data_compliance / search_skills / load_skill / refresh_skills / install_skill / document_skill_execute / request_document_preferences / resolve_legal_document_template / request_office_fallback / fact_verification_finalize / compress_context。**具名后置（2026-11-15）已解除——B3 批次施工完成（2026-11-16，`9354e0a`..`0db06dd`）**：11 工具 MCP local server 真实现+具名放行表（EXACT-NAME，前缀正则弃用——一个都没匹配上真实工具名的教训在 audit §B1）；记账轮原取证探针四件（MCP 地基／技能／文书／合规，18/21/31/35 checks）全绿。**2026-12-08 证据更新**：其中 MCP 地基、文书、合规三件 #165 换核后已不可运行，归档 `probes/_archive/oneoff-20261208/`；现役守卫＝probe-b3-tools-skills（技能四工具承接门）、probe-bug-bh06（具名放行清单放行法律名与 GUI 名、前缀猜测恒拒）、probe-s3-serialized-tools（入口归属与请求级目录）、probe-b2-a4-threadops（工具目录在册） | ✔ |
| B2 | 工具审批门 | policy 门（auto/never/...）+ PreToolUse/PostToolUse hooks 语义保留 | ◉ |
| B3 | GUI 本地工具 | goal/todo/create_plan 工具 | ✔（B2-1 施工在位：`runtime/src/server/gui-tools.ts` 六工具（get/create/update_goal + todo_list/todo_write + create_plan）入 MCP 面；probe-b2-a4-threadops A4_SIX/MCP 档断言，记账轮复核绿——2026-11-16 B9 账实互查与 A4 行注记对齐翻转） |
| B4 | 工具目录变更 | tool_catalog_changed 事件、toolCatalogFingerprint。**B7-4 施工完成（2026-11-16，`b068c42`）**：probe-b7-catalog 18 checks 记账轮复核绿 | ✔ |
| B5 | MCP 工具 | runtime 侧 MCP providers 注册（250ms 异步）；pkulaw 法律调研 prompt 联动（命中同步等待 30s）。**具名后置（2026-11-15）已解除——B3-5 施工完成（2026-11-16，`0db06dd`）**：官方 @modelcontextprotocol/sdk 三 transport（stdio/sse/streamable-http）+ 250ms 异步注册（unref 不阻塞）+ pkulaw 兜底鉴权（9 endpoint 白名单，token 不进诊断/输出）+ BM25 检索（auto 阈值 24/topK 5-10/minScore 0.15）；外部源工具名 catalog 结算时具名注册（EXTERNAL_TOOL_NAMES，永不猜测）；原取证探针（B3-5）44 checks 记账轮全绿。**批3-01 已激活（2026-11-20，issue #3）**：officecli 直连注入落地（opencode.json mcp 段 presence-gated，技术储备原型 :6472 形状；npm 依赖随打包轮）+ 一方 24 工具名 EXACT 注册面（firstparty-tools.ts，17 已承载面一次接上模型可调嘴）+ 法规/研究域 8 项执行面（law-library 新 6 路由：条文全文/沿革/研究记录读写 refine）；原取证探针（批3-01）56 checks 全绿。**2026-12-08 证据更新**（两件原取证探针 #165 换核后已不可运行，归档 `probes/_archive/oneoff-20261208/`）：现役守卫＝probe-c3-mcp-center（MCP 中心落地门：插件矩阵、pkulaw 导入与凭据）、probe-b7-10-mcp-lazy（pkulaw 懒连接：冷启动不建连、按需建连后 ready）、probe-mcp-sdk-lazy-loading（真 SDK transport 的 sse／streamable-http 列举与调用）、probe-b2-a4-threadops（一方工具入册）、probe-71-law-batch-limit 与 probe-b7-06-conflict-kernel（一方工具行为） | ✔ |
| B6 | 工具结果流式 | onUpdate → tool_result 部分输出。**B6-2 施工完成（2026-11-16，`564f0b2`）**：tool-stream.ts 累积快照+partial:true+工具侧 ≥100ms 节流（技术储备原型语义锚点只读审读），载体 data_compliance 终态形状不回归；原取证探针 18 checks 记账轮复核绿。**2026-12-08 证据更新**：原取证探针 #165 换核后已不可运行，归档 `probes/_archive/oneoff-20261208/`；路由在册快照＝probe-host-route-table；行为面＝probe-faces-b6-a8-c1-c4（§A，2026-12-08 补位：部分帧落同一条 tool_result 并按序经流式面发出、终帧收敛、关联与缺字段拒绝、每帧过输出上限、回合结束后迟到帧拒绝、每调用 2000 帧上限、执行端流式助手往返）；实现仍在 `runtime/src/server/tool-stream.ts` | ✔ |

## C. 知识与记忆（[runtime]）

| # | 功能项 | 子项 | 影响 |
|---|---|---|---|
| C1 | 记忆 | /v1/memory CRUD + diagnostics；Scope/Category。**具名后置（决策 #9）已解除——B5-2 施工完成（2026-11-16，`95e15af`）**：FileMemoryStore（memory/ 模块族 store/policy/injector）+ server/memory.ts CRUD+diagnostics 真实现；原取证探针 29 checks 记账轮复核绿。**2026-12-08 证据更新**（原取证探针 #165 换核后已不可运行，归档 `probes/_archive/oneoff-20261208/`）：现役守卫＝probe-deferred-stubs（列表与诊断两面为真实现、不再是桩）、probe-host-route-table（五条路由在册）、probe-b2-a4-threadops（记忆四工具入册）、probe-faces-b6-a8-c1-c4（§C 增删改与 Scope／Category：建查改删全链、过滤与分页、捕获策略、同内容合并、软删与永久删除、关闭态、召回排序与注入、记忆四工具往返；2026-12-08 补位） | ✔ |
| C2 | 知识库 | sync/search/agent-sources/retrieve/diagnostics/tree；folder/file 管理；L1-L5 分层。**B5-1 施工完成（2026-11-16，`67c5090`）**后于 2026-11-24 整体清退 | 🗑 退役（知识库清退，2026-11-24，业主「knowledge 也要砍」，#120）：FileKnowledgeStore＋server/knowledge.ts＋14 条 /v1/knowledge/* 实路由＋6 条 501 桩＋capabilities.knowledge 键＋12 个存库模型工具＋citation_verify 工具（核验对象=库索引）＋retrieval-limit/knowledge-tool-output＋壳知识库页/文书知识面板/来源对话链/两条 IPC 通道整体移除；承接=记忆仓（业主 2026-11-24 钉：知识库以后与记忆仓 TencentDB-Agent-Memory 整合回归，不等于手册仓 legal-cn-manuals-repo）；留存=text-extractor（附件链 A15 在用）、legal-external-search/writing-style（工具面幸存 2 件）、citation-engine/citation-verifier（F70/C3 资产，探针保活，#106 引文核验底料）；probe-b5-c2-knowledge 随退役删除 |
| C3 | 知识检索引用 | GB/T 7714 citation 字段、LegalSearchResult(sourceType/authority)。**具名后置已解除——随 B5-1/B5-2 施工完成（2026-11-16）**：citation-engine（211 行）+ citation-verifier（308 行）；probe-b5-c3-citation 2026-11-24 随知识库清退裁为幸存面 7 checks（引擎/核验器/权威面/工具面幸存者/条文抽取）复核绿；检索侧 citation 字段随 C2 清退 | ◆ |
| C4 | 附件 | base64 / from-file 上传、图片尺寸、textFallback、诊断、内容读取。**具名后置（决策 #9）已解除——B6-1 施工完成（2026-11-16，`79e416c`）**：attachments/ 模块族 5 件+端点族转真（幂等同 id+scope 合并、魔数解析图片尺寸、threadId scope 跨线程 403、MIME 与内容不符 400 attachment_validation_failed）+进内核链+MCP 工具面；决策 #9 的 501 具名降级退役（bh21 守卫第二轮翻转：真实 id 200+落账、bogus id/畸形 400 具名拒绝，**静默丢=永久红线**）；原取证探针 33 checks 记账轮复核绿。**2026-12-08 证据更新**（原取证探针 #165 换核后已不可运行，归档 `probes/_archive/oneoff-20261208/`）：现役守卫＝probe-bug-bh21（attachmentIds 真 id 200、伪造 id 400）、probe-b10-security（from-file 越界 400 attachment_validation_failed、工作区内文件 201）、probe-60-attachment-hardcap-converge（附件解析并入回合硬上限）、probe-deferred-stubs（诊断真面）、probe-faces-b6-a8-c1-c4（§D 图片尺寸、textFallback、内容读取：上传与宽高解析、替代文本记录与预算、内容读取与归属校验、回合解析与继承、内联上传通道、文档地图、附件三工具往返、关闭态；2026-12-08 补位） | ✔ |

## D. 技能系统（[runtime]+[资源]）

| # | 功能项 | 子项 | 影响 |
|---|---|---|---|
| D1 | 技能库 | 93 目录/91 SKILL.md 全量可用（类案检索/合同审查/证据链/法律解释 8 法/文书生成/合规/脱敏/商标/英美法 24 子库） | ✔（真实树 envelope skills≥91 + capabilities.skills discoveredSkills≥91 断言在 probe-b4-d2-skills B1/D1 档（D2 同源探针），记账轮复核绿——2026-11-16 B9 账实互查翻转） |
| D2 | 技能管理 | /v1/skills 列表 + refresh/install；壳 skill:list/read-file/save-file/import/open-root、skillhub。**具名后置（决策 #9）已解除——B4-1 施工完成（2026-11-16，`2e2655f`）**：runtime/src/server/skills.ts 列表（envelope 逐字段+skills≥91）/详情/refresh/install 真实现，501 stub 摘除；与 juscite-gui MCP 技能四工具**同源**（同一 sharedSkillCatalog）；probe-b4-d2-skills 18 checks 记账轮复核绿 | ✔（壳侧 IPC 面原样） |
| D3 | 技能注入 | SkillManifest（triggers/allowedTools/priority）、活动技能上限 3、注入预算 24KB。**B4-2 施工完成（2026-11-16，`e04eb56`）**：skill-injection.ts 触发匹配四档（explicit>command>pattern>fileType，priority 计分）+ 上限 3 + 预算 24KB（超限按优先级截断、标注块随注入文本走：点名被截技能+load_skill 找回指引）+ diagnostics.lastInjection 全链可观测；supplemental 只认显式点名/legacy 零自动激活（技术储备原型默认闭位照抄）；probe-b4-d3-inject 24 checks 记账轮复核绿 | ✔ |

## E. IM 通道（[壳]，功能零削减承诺项）

| # | 功能项 | 子项 | 影响 |
|---|---|---|---|
| E1 | 钉钉机器人 | DWClient 回调、markdown 回复、/help /new /model 命令 | 🗑 退役（批6-04 #18，2026-11-21，业主圈定 #7 评论 7046232837）：壳内 S 桩不接管（ipc 零 handler 实证），vendored DWClient 不接管；场景需要装生态插件（钉钉双向桥 ≥10） |
| E2 | 企微机器人 | WSClient、流式回复 replyStream | 🗑 退役（批6-04 #18，业主圈定）：壳内 S 桩不接管（ipc 零 handler 实证）；场景需要装生态插件（dsh-message-gateway 等） |
| E3 | QQ 机器人 | markdown 模板→纯文本降级 | 🗑 退役（批6-04 #18，业主圈定）：壳内 S 桩不接管（ipc 零 handler 实证）；场景需要装生态插件（市场 ≥10） |
| E4 | 飞书/Lark | fork 版 SDK websocket、文件回传 ≤50MB、失败降级 | 🗑 退役（批6-04 #18，业主圈定）：壳内 S 桩不接管（ipc 零 handler 实证）；场景需要装生态插件（市场 ≥8） |
| E5 | 微信助手 | iLink bridge(18790)、QR 登录、long-poll 收信、文本/语音 | 🗑 退役（批6-04 #18，业主二次改判 #7 评论 7046307247「M15 直接砍」）：runtime M15 juscite.weixin.link 模块+5 路由+probe-c3-weixin 33 checks 已删，vendored iLink bridge 不接管；复建保障=git 历史+跑路版三处在档；微信场景第一步仍试装生态 iLink 插件（≥4 同协议） |
| E6 | IM webhook | /claw/im POST + secret 双重头、多通道格式提取 | 🗑 退役（批6-04 #18，业主圈定）：vendored /claw/im 不接管（壳内零实现实证）；市场有 27 平台统一网关 |
| E7 | IM 联动 | 上一 turn 在跑→interrupt(discard) 换新线程；turn 404 自动重建；文本建 Schedule 任务 | 🗑 退役（批6-04 #18，业主圈定）：vendored 联动逻辑不接管（壳内零实现实证）；市场覆盖大半，interrupt 换线程语义若高频需要随自写插件补 |

## F. 调度与自动化（[壳]+[runtime]）

| # | 功能项 | 子项 | 影响 |
|---|---|---|---|
| F1 | Schedule 任务 | claw:task:run/task:create-from-text、schedule:status；Schedule MCP stdio server（claw-schedule-mcp-node-entry） | 🗑 退役（批6-04 #18，业主标「8。」按总包建议记账，可推翻重圈）：claw:task:*/schedule:* 全 S 桩（ipc 零 handler 实证），vendored claw-schedule-mcp 不接管；走生态 cron 插件或 DSH 本体 jobs。M09 日程模块不受影响（留） |
| F2 | 学习迭代 | learning-iteration:status/list/get/queue/cancel/rollback。**B5-3 施工完成（2026-11-16，`e5e1b61`）**：learning-iteration.ts（2322 行，技术储备原型壳 LearningIterationRuntime 只读审读后改写为 runtime 进程内服务）六命令全通、走真 C2 通道（MemoryRecord origin='learning-iteration'+sourceIterationId）；probe-b5-f2-learn 25 checks 记账轮复核绿（无启动错误；该探针已随 2026-11-24 退役删除） | 🗑 退役（学习迭代清退，2026-11-24，业主「直接砍了」）：runtime LearningIterationRuntime（learning-iteration.ts）＋六条 /v1/learning-iteration/* 路由＋六个 learning_iteration_* 工具＋壳页面/侧栏入口/设置卡片/六条 IPC 通道/设置项整体移除；承接面=记忆库（TencentDB-Agent-Memory）；memory/contracts.ts 来源标签 'learning-iteration' 保留（存量记忆记录兼容） |

## G. 文档/办公（[壳]+[资源]）

| # | 功能项 | 子项 | 影响 |
|---|---|---|---|
| G1 | 文档解析流水线 | document/ intake→ocr→parser→semantic→ldir（Python） | ✔（五步全链运行时证据补齐 2026-11-15 `5843c55`：probe-g1-pipeline 双资源树 8 checks 复核绿，含保存步四产物+逐字节保真；尾帧 print 缺陷新候选另档——见 improvement-log 稳定性三件条） |
| G2 | OCR | ocr_agent.py scan/batch/pipeline/auto 多引擎（壳 spawn `python ocr_agent.py auto`） | ✔ |
| G3 | 办公运行时 | 内嵌 CPython 3.11.16（docx/openpyxl/pptx/lxml/PIL/reportlab）+ 启动自检 + pip 镜像修复 | ✔ |
| G4 | 文书导出 | write:export、document:export-markdown/generate、legal-research:export-word、html-to-docx | 🗑 死桩不复活（批6-04 #18，业主圈定）：壳侧导出通道 D 桩维持不接管；生成=officecli（#3 已接模型嘴）+壳「另存为」原语另账；市场 Office 插件不装（与 officecli 重叠） |
| G5 | 模板系统 | templates:list/save/save-source/delete/learn/generate | ✔（模板渲染/文书生成管线复活为交付件 批7-02 #20，插件化口径=业主 2026-11-21 器官移植禁令更正：engine docs 包（@juscite/dsh-docs，1739 行域）整包驻留 plugins/dsh-engine/docs 经 DSH 宿主挂载承接（PROVENANCE.md 具名 origin/main @ eae34cfb+池内 14 文件 SHA-256 对表等值实证），模板 CRUD+{{var}} 单遍渲染+missing 缺失变量跟踪+文书库（版本链/回收站）+buildDocx 手写 ZIP/OOXML 三部件 .docx 导出；probe-b7-02-docs-mount 39 checks 含真宿主 mountFromManifest 全链+Word/WPS COM 真开+缺字段如实报不静默；挂载经 JUSCITE_PLUGINS_MANIFEST env 缝，缺省清单缺失=面休眠产品默认面零变化；壳侧 templates:learn/generate 死面仍不接（27 行圈定候选池待令），与 #15 富文本复制互补（搬一段 vs 整篇 .docx）；HTTP 服务接线= #21 具名残项） |
| G6 | 写作辅助 | write:inline-completion、copy-rich-text、history | ✔（copy-rich-text 复活为交付件 批6-01 #15：主进程 clipboard 原语接通（ipc put write:copy-rich-text，text/html+text/plain 双写）+文书写作文书预览卡「复制为富文本」按钮（renderer renderWriteRichText 语义 HTML 零内联字体，服从目标 Word 模板）+probe-b6-g6-rich-copy 24 checks 含 WPS/Word COM 真粘贴双过（标题 1 样式映射+表格+粗体）；真文书+律所模板试贴=业主实测项；write:inline-completion 仍 D 桩；CSV/表格导出守卫能力挂载=批7-05 #23（zcode tabularExportGuard TS→ESM 转写装池 @juscite/dsh-legal 经宿主挂载为 csv_export_guard 工具，probe-b7-05-export-guard 17 checks 含对抗 s01 零穿透；导出面消费接线属后续票）） |
| G7 | 字体 | office-fonts NotoSerifSC（OFL） | ✔ |

## H. 文件工作区（[壳]）

| # | 功能项 | 子项 | 影响 |
|---|---|---|---|
| H1 | 工作区管理 | pick/create/watch/unwatch + workspace-changed 推送 | ✔ |
| H2 | 文件操作 | 读写/二进制/图片/剪贴板图像/重命名/删除/目录创建 | ✔ |
| H3 | Git 集成 | branches/switch/create-and-switch、/v1/workspace/status | 🗑 退役（批6-04 #18，业主新裁 #7 评论 7046232837，2026-11-21）：壳 git:* 3 通道（git.ts 78 行+ipc/preload/白名单+GitBranchPicker 死组件+dev-mock）与 runtime /v1/workspace/status git 服务（workspace.ts 59 行+probe-h3-status 137 行）整体退役，route-table core 99→98；改稿留痕需求走文档历史形态（G6 族），不走 git |
| H4 | 文件系统 MCP | filesystem-mcp-node-entry.cjs（白名单目录） | ✔ |

## I. 数据合规（[壳]+[runtime]+[资源]）

| # | 功能项 | 子项 | 影响 |
|---|---|---|---|
| I1 | 合规任务 | data-compliance:status/install/request/submit/download-file + 进度推送；COMPLIANCEAI_PYTHON 流水线 | ◆ |
| I2 | 合规 Web 界面 | vendor/data-compliance-review-codex/data-compliance-web（JUSCITE_COMPLIANCE_WEB_ROOT） | ✔ |

## J. 知识源登录（[壳]）

| # | 功能项 | 子项 | 影响 |
|---|---|---|---|
| J1 | ima | auth-status/login/relogin/logout/refresh、MCP config 注入 | 🗑 退役（批6-04 #18，业主圈定）：壳内 7 通道 S 桩不接管记账（ipc 零 handler 实证，本批零删）；需要时试装 cc1104666/dsh-ima（扫码登录+relay） |
| J2 | pkulaw | open-console/claim-token/auto-claim | ✔ |
| J3 | 其他源 | yuandian/wk/tyc/qcc:open-console | 🗑 壳侧死桩退役（批6-04 #18，业主圈定，2026-11-21）：四 open-console 死桩通道（无 handler 实证）+preload 方法+白名单行+市场视图四按钮已删；能力走官方 MCP（mcp-center 已预置 qcc/pkulaw/yuandian，tyc 由 #17 补录，wk 业主不要）。pkulaw 4 通道属 J2 另账 |

## K. 模型与凭据（[壳]+[runtime]）

| # | 功能项 | 子项 | 影响 |
|---|---|---|---|
| K1 | 上游模型列表 | upstream:models/for-endpoint、providers:live。**B7-1 施工完成（2026-11-16，`00ab71c`，与 A3 同批）**：原取证探针 20 checks 记账轮复核绿。**2026-12-08 证据更新**（原取证探针 #165 换核后已不可运行，归档 `probes/_archive/oneoff-20261208/`）：现役守卫＝probe-a1-model-face（模型目录只含现行型号、/v1/runtime/models 干净面）、probe-136-native-ipc（上游模型列表通道 upstream:models-for-endpoint） | ✔ |
| K2 | 模型凭据 | JUSCITE_API_KEY、DEEPSEEK_API_KEY、KIMI_API_KEY、deepseek:config 读写 | ◆ |
| K3 | Codex 账号模式 | ~~codex:auth-login → auth_mode=chatgpt~~。B7-5 施工完成（2026-11-16，`111aeca`）后于 2026-11-24 终裁砍除。🗑 退役（#100 A04 登录面砍除，2026-11-24，业主终裁「ChatGPT/Codex 登录、刷新与退出——不要」）：auth/codex-account.ts（CodexAuthManager 整删；resolveCodexBinaryPath 迁 delegate）＋/v1/runtime/auth/* 四路由＋capabilities.auth 键＋codex_auth_* 工具三件（mcp-server/gui-tools/tool-allowlist 对表）＋壳登录 UI（首配向导/设置模型段）＋codex:auth-* 三 IPC 通道＋authMode 设置族＋26 词条＋probe-b7-k3-auth 探针退役；承接=无（纯砍除）；**不动**=A03 模型/提供方选择、ISSUES-05 codex 回合执行器（delegate=codex 走业主本机 Codex 应用自有登录）、--auth-mode runtime 开关、codexBinaryPath 通道；DoD2 旧凭据=启动清理 <dataDir>/codex-auth＋authMode 载荷丢弃 | 🗑 退役 |

## L. 运维（[壳]）

| # | 功能项 | 子项 | 影响 |
|---|---|---|---|
| L1 | GUI 更新 | gui:update-state/check/download/install | ✔ |
| L2 | 错误上报→白名单诊断包 | **批6-02（2026-11-21，issue #16）改造替代；批9-02（2026-11-21，issue #92）质检返工升级**：旧 error-report（opencode 时代 GitHub 自动上报，githubRepo=juscite-reports/token 空）作废移除（assets-src 正本+gen-assets-manifest 盘点根+assets.sha256 基线+分发面残件，不救不配 token）；新面=「导出诊断包」三步交互（设置→general：点导出→清单页看包含什么→选位置存 ZIP），只收白名单（应用版本/系统类型/功能名/失败步骤/错误码/最近 30 条错误记录），**#92 摘要固定化**：summary=固定模板「功能名 在 失败步骤 失败（错误码）」由已清理结构化字段派生，原始报错文本零进入 ring（record 签名不收 summary；feature/step/code 仍 sink 收口即清理：案号/密钥/路径样式替换，复用 secret-redaction；旧 ring 原始文本条目=ring 纯内存态不落盘不跨进程，随旧进程消亡零迁移面），**#92 预览=保存同源**：buildDiagnosticExport 一次 collect 同时喂 ZIP 与返回 summary，清单页渲染包内实际条目（data-diag-entry 全文）保存后同源刷新，所见即所得，diagnostics:collect/export 两通道（R），断网可用零外部上报；probe-b6-02-diagnostics **26 checks 全绿**（#92 升级：负向矩阵=夹带案号/密钥/客户姓名/文书片段 14 marker 双面零泄漏入包+固定模板断言+同源字节级断言纯段+真通道 DOM↔ZIP 逐条比对+迁移清除断言+ZIP Windows 原生 Expand-Archive 可开+闭集键对表 diagnostics-contract） | ✔ |
| L3 | 日志 | log:error/get-path/open-dir、juscite- 前缀 | ✔ |
| L4 | 通知 | notification:turn-complete | ✔ |
| L5 | runtime 生命周期 | 壳 watchdog（15s×3 失败重启）、runtime_offline/unhealthy/auth_required/config_mismatch 错误码、端口 fallback×50 | ✔（两件补位全绿：①自愈链打包态实测 2026-11-15 `5843c55` probe-l5-watchdog 20 checks——击杀@48s 落 [30,55]s 窗、复活 51s、FIX-09 sidecar 自愈联动；②错误码族+端口 fallback×50 回归实测 2026-11-20 `批1-05 票#13 件3` probe-l5-errorcodes 12 checks——真类 start() 循环 50 次尝试上界实证、runtime_offline/unhealthy 行为级触发、watchdog 3 连败阈值、auth_required 共享解析器双形状保留；config_mismatch 现态=重建壳 main 无发射点（vendored 壳时代行为，探针 C2 如实注记），按需拉起口径见 SE-03 勘误） |

## M. 全局红线（每项验收都隐含）

| # | 项 | 标准 |
|---|---|---|
| M1 | UI 不变 | 窗口/布局/交互与换核前一致（壳产物原样） |
| M2 | 数据全新 | %APPDATA% 旧数据不迁移不读取；新存储全新 schema |
| M3 | 零旧名 | 新代码/打包/品牌物料零出现原产品名 |
| M4 | 内核真实 | 会话确实经 opencode（v1.19.5）而非直连模型 API |

---

## 统计

- 合计 **62 行**（A-L 功能 58 行 + M 全局红线 4 行）：现行 **✔ 33 / ◆ 6 / ◉ 4 / 🗑 15**——2026-11-24 #100 A04 登录面砍除（业主终裁「登录、刷新与退出——不要」）K3 转 🗑（前值 ✔34/◆6/◉4/🗑14）；2026-11-24 知识库清退（业主「knowledge 也要砍」，#120）C2 转 🗑、C3 转 ◆（前值 ✔36/◆5/◉4/🗑13）；同日学习迭代清退（业主「直接砍了」）F2 转 🗑（前值 ✔37/◆5/◉4/🗑12）；2026-11-21 批6-04（#18）砍池 12 行圈注退役（E1-E7/F1/G4/H3/J1/J3，业主圈定正本=#7 评论 7046232837+7046307247；本表范围节未列的 H4/J2 两砍池行不在批6-04，留待后续票），probe-b9-consistency 机检计数（◆=A10/A11/A12/I1/K2，◉=A1/A2/A5/B2；F1 转 🗑）；前值 ✔48/◆6/◉4=2026-11-20 批1-05 重算（L5 补位探针落位翻 ✔，票#13 件3）
- 口径史：v1 基线（换核前）为 54 行 = ✔17/◆14/◉23；各行翻转以行内注记 + improvement-log 批次条目为凭，统计行以机检计数为准、不再手写
- 报告支撑：docs/archaeology/01（IPC 与端点全表）、03（opencode 对接与升级核对表）；探针映射权威正本 = docs/defect-probe-map.md
- **B9 批次记账（2026-11-16，记账员）**：两提交 `95f0574`（verify.ps1 交付自检 99/99 全绿修复：哈希基线重建+产物锚点重锚）与 `2cde967`（账实四方互查机检探针，94→113 checks）已入 improvement-log 批次条目。记账轮独立复跑：`probes/probe-b9-verify.mjs` → [PASS] ALL CHECKS PASSED（verify.ps1 -TestRun 全绿）、`probes/probe-b9-consistency.mjs` → 113 checks 全绿、tsc TSC_OK。本行不改动上方统计三元组与任何表格行（I4 机检口径保持）。交付口径现行正本 = VERIFICATION §7（r2 现态）
- **大排期施工轮增补（2026-11-24/25，台账收口员；run.id=`dwfrun-f5f65c51-66cf-496e-b382-c573a51547c2`）**：本轮施工的功能面变化逐行记账如下——**状态列（✔/◆/◉/🗑）零翻转**（统计三元组 ✔33/◆6/◉4/🗑15 与总行 62 不变，I4 机检口径保持）；正典=FEATURE-MODULE-REGISTRY 修订记录七～十八：
  - **B1（内置工具 18 个·11 法律特有清单）**：技能域搬迁（2026-11-25，commit `49470fc6` 本地未推）后 runtime `tool-allowlist.ts` LEGAL_TOOL_NAMES 8→4（search_skills/load_skill/refresh_skills/install_skill 四工具随技能过渡件退役，改由 @juscite/dsh-skills 插件经 ctx.tools.register→EXACT-NAME 出线[池工具 65]；gui-tools KNOWLEDGE_TOOL_NAMES 幸存 2 名）；权威清单指针不变（正本仍是 tool-allowlist.ts 现值）。
  - **C2（知识库）**：runtime 清退面（本表已 🗑）不复活；知识库以 DSH 插件形态回归完整交付（#121 批2-7，commits `f4c65d1e`/`31cb7453`/`fb8b4df0`/`12b6b9d1`/`5bd82e0f`/`c5cf08f7` 本地未推）——甲栏验收叙事=壳侧栏「知识库」页上传→蒸馏→检索→就库问答带[来源 N]→跳原文；承载面=P:dsh-knowledge 插件（KS sidecar 托管 TencentDB-Agent-Memory），登记单 A13 行=正典。
  - **C4（附件）**：主-5 附件域判定收口（2026-11-25，commit `d6774ae6` 本地未推）=内核附件链既有面为承接面，不搬迁不开插件（6 条 /v1/attachments/* core 路由行不退役）；PIT #60 修复守卫 probe-60-attachment-hardcap-converge 16/16 在档。
  - **D1/D2/D3（技能库/管理/注入）**：技能域搬迁（`49470fc6`，本地未推）后承接面=@juscite/dsh-skills 插件（catalog.js 三服务语义逐函数移植+13 条 G2 exact 路由 /api/juscite-skills-catalog/*+四模型工具 EXACT-NAME 出线）；runtime 侧 /v1/skills HTTP 面与四过渡件退役（route-table 182→174），留只读投影缝 skills-bridge.ts+install-preview.ts 预览缝（PIT #49 口径）；功能行为零变化=四件承接门探针重写 ×2 全绿（b4-d2 25/b3-tools-skills 23/b4-d3-inject 27/c3-skills-custombin 17）；壳 skill:list IPC 仍 shell-local（PIT #48 独立面）。
  - **F1（Schedule 任务）**：行内注记「M09 日程模块不受影响（留）」随日程待办域搬迁（2026-11-25，commit `4c4821d5` 本地未推）更新——M09 日程板已迁 P:schedule-links 插件承接面（board.js 5 条 exact，存储零数据迁移）、M10 待办已迁 P:butler 包 tasks.js（6 条 exact+审计随迁插件域）；F1 本行的退役裁定（壳 claw:task:*/schedule:* S 桩）不变。
  - **G5（模板系统）**：文书域搬迁（2026-11-25，commit `68ea3109` 本地未推）后文书库主档/版本/证据目录版本（D10-D12）+历史/存证/深检（D09/D14/D13）随 shelf 面落 docs 插件（shelf.js 19 条 exact，存储零数据迁移）；行内「壳侧 templates:learn/generate 死面仍不接（27 行圈定候选池待令）」随 #116（`8802f8fa`，本地未推）清退落定=三死通道整体退役、learn_template=docs 插件三工具 EXACT-NAME 在役。
  - **A4（会话管理·新增面注记，不改影响列）**：#98 侧边会话（`eb6eb958`+`7cc03b3d`）=PATCH /v1/threads/:id 增可选 relation 闭集字段（零新路由）；#101 会话引用批注（`5161f3a7`+`0798545f`）=StartTurnRequest.quoted 走既有 POST turns body（零新路由）；两件壳原生已施工（本地 commit 未推），甲栏叙事见登记单域 6/域 7。
  - **K3**：已于本轮内（#100 `07e7fa0c`+`d33fed36`，2026-11-24）转 🗑 并同步统计行——见行内注记与统计行前值链。
- **大排期施工轮（2026-11-25，终局收口补记；本条=账面级汇总，不逐票重写）**：上条增补块内各 commit「本地未推」状态全部了结——92 条已推送（业主授权，`d67e32f..5b4a8e19`，origin/master=5b4a8e19 ahead=0；run dwfrun-f5f65c51 全程 138 步零失败），推送前末笔收尾修复 `5b4a8e19`=dist 重建随包（runtime 路由行 **246→162 终态**、退役模块文件 dist 清除）+三产物重锚 exe `141436e7…`/zip `2f84c81cba…`/asar `5f235947…`+integrity-hashes 全树重算 7,828 项+verify.ps1 SS3 两锚+**全量 b9 114/114 绿（VERIFICATION §37；其后 #122 Electron 35.7.5 升级轮 §38 现行=GATES_FULL 114/114 复验）**。**插件池终态 12 包**（workspace/skills/docs/flow/legal/schedule-links/cases/data-provider/knowledge/butler/calc/viz；池工具 65/池 G2 141）。**退役面汇总**：学习迭代 6 路由+知识库 14+2 路由（#119/#120）+T08 三 501 桩+D04 两死通道（#103）+A04 auth 四路由（#100）+案件域 43+文书域 21+技能域 8+日程待办 12（主-5 五域）——runtime /v1/* core 面与 /api/juscite-* 插件面经既有 /v1/dsh/plugin-api/* 分派行并存（I-1 表 28/28 零漂移机检守卫）。**新探针族**：probes/manifest 144→**202**（守卫 179：probe-122 族/池态族/b11-b14 知识插件族/PIT 修复域 probe-48-#90 编号族 30+件/搬迁承接门 c3 族重写），收口实跑 gen-probe-manifest exit 0 逐字节零漂移。**状态列（✔/◆/◉/🗑）零翻转**（✔33/◆6/◉4/🗑15/总行 62 保持，I4 机检口径不变）。**关票 65 票**（21+44，详 SESSION-OUTCOMES §七）；登记单=修订记录十九（甲栏状态列翻新+插件池现态+V02 撞号⚠注记）。

- **#123 脱敏域实跑轮（2026-11-26，业主 2026-11-24 令立票）**：①Python 引擎产品内实跑全绿（合成材料；probe 六支真仓段+E2E 壳模拟父进程 spawn ipc keychain 桥：流水线/来源任务/复核/取消[真引擎竞速 cancelled]/映射恢复[rehydrate 往返+不幻觉]/发送检查[preflight+unlock]/规则[三作用域 sink+create+toggle+高风险禁白名单]/加密导入导出[.lvrules 0600 往返]/V10 keychain[F7/F8 密文域全过+#51 残项代码锚核销]/V11 airplane 局部离线闸[on→503 policy_blocked→off]/I1 COMPLIANCEAI 流水线[environment→venv 离线 wheels→desensitize 任务→结果→下载→DELETE]）；②收编项=具名 blocked 降级「实跑+桥接修正」（三硬缺口：sendDshPluginResponse 整体缓冲[SSE 进度面]/ctx.emit 拒绝[pipeline_stage]/DSH_SERVICE_KEY_MAP 无 keychain 键[密文写面]——hub 协议增键/挂载票残项收口属后续票）；③空错误横幅修复（材料脱敏/合规审查两页：main 侧信封整形+renderer 分级文案+render 兜底，probe-123 12 checks+vitest 10 用例）；④登记单域 5 幻编号废除重锚（F-5a…F-5k 双锚定，修订记录二十）；⑤既存漂移归位一件（probe-b4b 位置锚化石 [88..91]/[92..103]）；⑥E2E named finding：no-llm 离线层姓名残留=引擎文档化边界（REVIEW_REQUIRED 兜底）。

### #128 可视化扩容（2026-12-04）

正常应用入口已实现时间线/期间图的结构表单、容量计划、来源忠实检查、已核身份泳道、实际预览、七格式下载、保存重开和取消；图件与输入接既有备份 owner。[插件合同](../plugins/dsh-engine/viz/README.md)。专项只用合成材料：新后端25/25、浏览器15/15；旧三图型五格式兼容47/47，备份资产扩展10/10。原生安装候选、真实Office桌面打开、法律事实正确性仍分别为 NOT_RUN/NOT_RUN/UNKNOWN，不作为整票或全产品验收完成。
- #137（2026-12-04）：设置「模型网关」模型/MCP/技能三面板；主卡加入硅基流动、Ollama、自定义，清单来自实际接口或具名本机保存清单，显式应用后真重连。技能P同目录持久启停；MCP同一mcp.json原生读写/提权/默认关闭/重载。当前仅合成源码联验，不替代真实Ollama断网对话、法律源引用、安装候选与逐源交互余项验收。
- #175（2026-12-04）：脱敏/合规42条R过渡路由源级退役，承接同一workspace P来源/规则/待发/复核/合规任务；S只保留原生配置、凭据与真实二进制下载。源级路由/权限/字节检查有定向证据，实际NER许可、人审签署、完整UI及安装候选仍另验。
- **2026-12-08 探针存量清理**：A3／A6／A7／A8／A9／B1／B5／B6／C1／C4／K1 十一行的证据改指现役守卫（原取证探针 #165 换核后已不可运行，37 件一次性探针归档 `probes/_archive/oneoff-20261208/`，逐行改指明细见该目录 README）；清理时查出四个面没有现役守卫（B6 工具结果部分输出、A8 子会话可见、C1 增删改全链、C4 图片尺寸／textFallback／内容读取），同日由新写的 probe-faces-b6-a8-c1-c4 接住（60 项断言，跑绿；隔离副本里 28 处弄坏全部变红），这四行已改指它；影响列标记与统计行未动。
