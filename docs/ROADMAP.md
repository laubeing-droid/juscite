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

---

# 第二期路线图（2026-11-17 归拢版，0.3.0 收官后）

> **2026-11-17 业主裁定**：0.3.0 免终裁验收，直接平推（验收点②关闭）；第二期路线图（原 ROADMAP-NEXT-20261117.md，已并入本节并删除原文件）。
> 原则：一条线一个责任人一个完成态；每线带 DoD；业主裁定已标 🔒（不许翻案除非业主开口）。

## 二期现态快照（2026-11-18 更新）

| 项 | 现态 |
|---|---|
| 交付物 | **第三期收口+壳源入包轮（现行，VERIFICATION §15）**：exe `7ae753a0…`(524,540,269 B) / zip `f0998f73…`(645,915,281 B) / asar `8ca4634f…`(170,815,789 B)，基线 189 项/92 文件，装机 D:\JusciteVision030 已刷（12,593 文件，**R3 Key 密文迁移+C5 v0.3 数据根实战生效**）；§9-§14 各轮作历史 |
| 门禁 | 全绿：双 tsc（发射编译守卫 §12 首战生效一次到位）+ probe-host-route-table 28（127 条=99 core+C2 2+C3 26）+ probe-c2 26 + probe-c3 八探针 179 + probe-b2-a4 66 + probe-a1 15 + probe-d1-stack-lock 5 + probe-b9-consistency 113 + probe-b9-verify + 对表 4 |
| 装机视觉 | 各收口轮全绿在档（A2 四连绿/换装/C2 两轮/C3 首批一轮 8/8/续批当日轮见 §13） |
| 远端 | GitHub origin/master = **65ab4a7**（2026-11-19 业主批准 push：二十三笔落远端；**本地 HEAD = `b5b21b5` 领先 1 笔**——六件批复落账补全，push 纪律照旧） |
| 0.3.0 状态 | 🔒 **业主裁定免终裁（2026-11-17），验收点②关闭，直接平推**；验收问题台账（ISSUES-01~08）转线 A/B 修复，不再设正式终裁闸 |
| 挂起的裁决 | ~~BH-23~~ ✅ 回炉收口（证伪归档：回环内核缓冲吸收 MB 级流量、真实网络层背压才触发 FIX-18；probe-stress-slowconsumer 10 checks 转守卫）；B11 等业主三资源（继续挂起 🔒） |
| 并行体 | **DSH 线已收口（2026-11-18 业主令：全部施工收回总包）**——交付全入库（壳修复批次 `e5b789f`/module-contract/port-plan v2），收口知会已送达并注入其上下文，无待办；后续施工一律总包子代理 |

## 二期输入台账（02:51 以来全部线索）

### 两个候选缺陷（§8 安装验证补录，随 327c9d0 入库）

| # | 缺陷 | 现状 | 去向 |
|---|---|---|---|
| CD-1 | **终版 NSIS 安装包静默装机两次静默失败**（exit 无产出、目录空）；兜底口径 = 便携 zip 解压 | 已入账 VERIFICATION §8 | → 线 B0-R5：壳逆向完成后重打包复验（疑与 eb/NSIS 配置或环境相关，逆向期一并查根因） |
| CD-2 | **V3/V4 复测挂载竞态**（探针 attach 时回合已结束） | ✅ 线 A2 收口（2026-11-18）：探针轮询化+strict 消歧义；深挖另定案 vendor 高频切换丢卡竞态（产品正常使用不复现，探针侧已修） | 已销账 |

### Kun 两目录去留（1.6G + 5.3G）

- 🔒 **已裁定：保留不删**——全量逆向（线 B0-R1）的参照与行为金标准。8 个门禁探针硬引用（b2-p1-events/b5-f2-learn/b6-stream/b7-catalog/b5-c2-knowledge/b7-k3-auth/g1-pipeline/bh14）+ 唯一副本不可恢复。删除选项关闭。

### 业主验收问题台账（acceptance-issues-0.3.0.md，持续记录）

| # | 问题 | 分组 | 修在哪 |
|---|---|---|---|
| ISSUES-01 | 材料脱敏 Python 依赖装不上（壳内 pip 链，tuna/aliyun 镜像全败；壳读 JUSCITE_PIP_INDEX_URL） | 功能 | ✅ B0-R6 已修（2026-11-18：core/heavy 拆分 + paddle 转 best-effort + core 预置 wheel 离线兜底 + 镜像链可达性探测与 JUSCITE_PIP_INDEX_URL 覆盖；链落点=重建栈 runtime data-compliance.ts；probe-b0r6 18 checks 绿；**待重打装机复验**）|
| ISSUES-02 | 图标是 OpenAI 标（exe 未设图标 + K3 登录窗 favicon），要换我方黑白 | 品牌 | ✅ B0-R2 已修（2026-11-18：logo 资产替换+exe/NSIS 图标；**待业主装机复验**）|
| ISSUES-03 | 「juscite」小写（设置窗标题/侧栏底部/更新菜单）→ 统一 Juscite | 品牌 | ✅ B0-R2 已修（61 处统一；**待业主装机复验**）|
| ISSUES-04 | 模型归属显示 DeepSeek ≠ 智谱地址；上古模型列表（glm-4.5/4.6/4.7/5/5.1…）；默认模型 gpt-5-6-sol 残留。**业主反复说过多次，高优先** | 模型目录族 | ✅ 线 A1 已修（`0c45926`：供应商身份钳制+现行集目录+缺省回填）；可见列表=壳直连上游 /models，runtime 不可过滤→B0-R（壳侧）收尾 |
| ISSUES-05 | ChatGPT 账号登录成功但对话仍走智谱端点报「模型不存在」（登录↔路由断链，K3 首次实测） | 模型目录族 | ✅ **已修（2026-11-19 深水区轨道A批1）**：auth-mode=chatgpt 回合路由接管 codex app-server 执行器（delegate=codex 新执行面，智谱 slug 永不上车；内核取证=oauth 路由在 npm 外挂插件不可离线用，通道定案按原版 createModelClient 同构）；壳侧 authMode/codexBinaryPath 传递打通生产可达；chatgptRouting 面翻转 available:true；probe-iss05-route 19 checks ALL PASS（含真账号回合实测 completed 零 1211 标记，业主 prolite 登录态）；五门禁全绿（tsc×2 / b7-k3-auth 33 / route-table 28 / b2-a4 66）；**待重打装机复验** |
| ISSUES-06 | composer 模型选择器塞满过期/臆造型号（glm-5.3-flashx/flashx-legal），选中 glm-4.5 | 模型目录族 | ✅ 线 A1 同根已修（钳制现行集）；composer 可见列表同 ISSUES-04 尾巴→B0-R |
| ISSUES-07 | 每次启动「等待智能体连接/反应」等待态；业主要求提速或 0.1s 消解 | 体验 | ✅ B0-R4 已修（2026-11-18：runtime 提前到 module-init 拉起 + 窗框先出渲染后挂——vendor 等待态在启动链路结构性不可渲染且 CD-4 闩死不可能触发；dev 壳实测窗框 325ms/composer 1922ms；probe-b0r4 11 checks 绿；**待重打装机复验**）|
| ISSUES-08 | 打开文件弹「打开文件使用」选择器（Antigravity 默认），要求系统默认直开 | 体验 | ✅ B0-R4 已修（2026-11-18：定性=vendor 自绘编辑器菜单（本体 I-6 只读）；主进程侧 editor:list 按 vendor 契约重写 + defaultEditorId 钉死 system（第三方 IDE 永不默认）+ 双开缺陷修复；probe-b0r4 11 checks 绿；**待重打装机复验**；菜单本体消除需 vendor 改造另行裁定）|

### DSH 并行施工线（2026-11-17 全天）

- B10-1（`23247eb`）/B10-2（`0f46177`）/B10 记账（`2530616`）三提交已入库；**安全与许可审计实际已完成**（业主此前"先交包 B10 缓办"被 DSH 提前完成，成果有效）。
- 环境事件两次：node26 `npm ci` 翻转仓内 better-sqlite3 ABI → 总包按 DSH 自己的红线恢复 node22 ABI-127；总包误杀 DSH 进程一次（教训：多智能体期杀进程按命令行匹配）。
- 工具链口径 🔒：交付树原生模块保持 node22/Electron ABI；探针一律 hermes node22 直跑。

### opencode 版移植线（对话 → 设计 → 裁定）

- DSH 对话沉淀：移植分析 45 项 → 三方案 → 技术债台账 → 组员跑路前作品 400M 之谜 → **数据目录撞车风险**（0.1.0 与主仓同写 %APPDATA%\Juscite）。
- 🔒 **业主总纲**：单管家 runtime + 注册制模块化 + 单一协议面；否混合单体（骑墙）；要么像 DSH 自身的注册机制全模块化，要么一条协议走到底，严禁为帮一个功能再造另一个协议。
- 🔒 **映射原则补充**：业务模块适配法律开发区自有仓公开面（jc/5.0、codices lccc 唯一镜像、harness service.py、anonymizer 公开入口、cases 向量化仓）——一个仓库一个真源，一个模块一张脸，绝不重造。
- DSH 交活：`port-plan-modular-20261117.md` 1256 行 = **249 项**（业务域 183/桌面 27/工具 39；202 invoke 通道逐行可加总）；三条发现（主仓壳已更接近目标架构 / **0.2.0 壳 safeStorage 倒退明文存 Key** / opencode 版无 Python→G1-G3 保留）；ModuleHost 设计（99 路由相对顺序不变为放行门）、六能力统一 capability 注册（2 条新路由，零新增 SSE kind）、M2 隔离三层（v0.3 根 + owner.json + 旧数据只探测不打开）。
- 🔒 **B0 三闸裁定**：①壳**全量逆向**为源码 → 主仓 `shell-source/`（不另开仓），验收=行为等价+允许改进（对答案工具=契约对表 233 行+八项视觉+探针）；②0.3.0 UI 维持 Kun 壳，新页面增量；③B0-R 壳逆向为前置批次，完成后「壳 bundle 不改」红线自然消解。
- B0 回执已送达 DSH 并确认（v2 更新中）。**口径注记：主会话在跑 DSH 这条线，总包不重复驱动（贴送为业主指令的一次性动作）。**

### 仍在途的更早遗留

| 项 | 状态 |
|---|---|
| ~~BH-23~~（SSE 慢消费者内存增长） | ✅ 回炉收口归档（2026-11-18，🔒 业主裁定回炉后深压测证伪：回环内核缓冲吸收 MB 级流量，真实网络层背压才触发 FIX-18；probe-stress-slowconsumer 10 checks 转守卫） |
| B11 多机环境实测 | 流外，等业主三资源（非开发 Windows 机 / OCR 引擎二进制 / 五大机器人+北大法宝真凭据） |
| DSH 技术债三笔 | stack-lock.json 版本表（半天）/ 审计底册迁出 .tmp-bughunt（16 处代码注释引用 490 文件，半天）/ gate.ps1（打包链+探针索引+接口对表，2-3 天） |
| 62 行功能账 | ✔47 / ◆7 / ◉4（◉4=A1/A2/A5/B2 业主待圈）；27 行建在"壳内业务"旧地基上——线 C 重锚时按新总纲复核 |
| push 纪律 | 无业主明示+圈定+审计不 push（"真全量"为一次性知情拍板） |

### ISSUES-05 接线批施工方案（2026-11-19 业主令「要做」·新会话开工，工时 1~2 天）

**缺口**：ChatGPT 账号登录成功（K3 登录态 `~/.codex/auth.json` 在位，probe-b7-k3-auth 实测通过）但对话路由仍走智谱 provider，报「模型不存在」（400 1211）。

**修复方向**：`auth-mode='chatgpt'`（codex 账号模式）时，回合路由接管到内核 codex 执行器，不走智谱 provider。

**已知事实（调研+考古已实证）**：
- 主仓内核 opencode 1.19.5 自带 codex 登录与执行代码（probe-b7-k3-auth 系列在案；K3 登录实测成功）
- opencode 上游官方 providers 文档明载 ChatGPT/Codex 账号认证为**原生能力**（opencode.ai/docs/providers）
- A1 已交 chatgptRouting 诚实面（runtime 侧具名不静默，grep chatgptRouting 定位）
- 壳设置 `authMode` 字段与 `--auth-mode` CLI 参数在位（serve-entry.ts:66）

**施工步骤**：
1. **内核取证**：1.19.5 内核的 codex/ChatGPT 路由机制——auth.json 消费点、chatgpt 模式下的模型目录来源、provider 路由判定（grep 内核 dist 与 opencode 上游文档）
2. **接线**：`auth-mode='chatgpt'` 时 provider/delegate 配置切到 codex 通道（serve-entry 装配段/delegate 层最小接线；不动 I-1~I-4；A1 钳制口径对 chatgpt 模式的适配）
3. **模型目录**：chatgpt 模式的可见模型集（codex 后端模型名）——与 A1 现行集口径并存（auth-mode 分支）
4. **探针**：扩展 probe-b7-k3-auth 或新增 probe-iss05-route.mjs——chatgpt 模式回合路由断言（走 codex 后端、不走智谱、真回合一次）

**验收**：真账号回合实测一次（业主 ChatGPT 账号登录态在位；少量订阅额度属正常；token 失效则具名阻塞待业主重登）+ 八项视觉不回归 + 全套门禁。

**红线**：同常规（KEY 纪律 / I-1~I-4 / 不 commit / hermes node22 / 外部仓默认不碰）。

**工时**：1~2 天（内核取证半天+接线半天+探针与实测半天+机动）。

## 外部自有仓接触圈定（2026-11-19 业主令「你分析下，以后肯定是要引入的」·总包分析稿）

| 仓 | 圈定建议 | 接触层 | 依据 |
|---|---|---|---|
| legal-cn-core-codices（lccc 镜像） | **已圈（只读数据）** | 只读 CSV/校验和 | M08 法规库数据源，业主钦定唯一镜像入口 |
| legal-cn-anonymizer | **具备接入能力，待技术论证后启用**（2026-11-19 业主判断：脱敏器还需技术论证） | 已适配：`py -3 -m legal_anonymizer scrub/rehydrate`（模块+探针在档，断开态） | M06/M07 核心已搬；**启用动作=设 JUSCITE_ANONYMIZER_ROOT 半小时**；待论证点：格式覆盖面/稳定性/性能边界（论证清单可另开） |
| juris-calculus | **具备接入能力，待 jc 定型后启用**（2026-11-19 业主判断：jc 以后可能大改） | 已适配：MCP stdio 公开面（模块+探针在档，断开态）；接口变动期锚 manifest sha256 fail-closed 具名拒绝 | M14 核心已搬；**启用动作=设 JUSCITE_JC_ROOT 半小时**；jc 大改定型后启用，期间零维护成本（断开态不追踪其变更） |
| legal-harness | 不圈（已完成） | 已「借口径零 import」完工（tasks.board） | 无运行接触需求 |
| legal-cn-cases | 不圈（已完成） | M09 判定读过两个源文件后已新写，无后续需求 | — |
| legal-cn-manuals / persona / patrol | **永不圈** | 三级私域分发红线（安装包不带其内容） | 工作区章程 |

> 圈定语义 = 允许「只读 + 运行其公开入口」，仍禁 import 内部实现、禁写入、禁复制数据面（既有红线不变）。圈定后 redaction.anonymizer / privacy.vault / mcp.jc 三模块的探针 env 开关转为默认启用。

## 二期四条线

### 线 A —— 0.3.0 验收修复批｜验收点②已免，立即开工

| 批 | 内容 | DoD |
|---|---|---|
| **A1 ✅** | 模型目录族三修（ISSUES-04/05/06 同根）：**已完成（2026-11-17，`0c45926`）**——供应商身份钳制（baseURL→现行集，残留缺省模型钳 glm-5.3-flash+具名注记）+ chatgptRouting 诚实面（内核无 ChatGPT 后端 provider，二进制取证）+ probe-a1-model-face 15 checks；产物重出三账同步。**勘误入档**：设置页/composer 可见列表=壳直连上游 /models（runtime 不可过滤→B0-R）；ChatGPT 订阅真路由=内核能力缺失→业主裁定项（内核升级 or M4 变更） | ~~原 DoD~~ 实际 DoD：缺省模型永不残留值（钳制）+ 残留 id 选择钳 primary（BH-15 口径）+ chatgpt 状态不静默 + 机检探针固化 ✓；可见列表过滤转 B0-R |
| **A2 ✅** | CD-2 探针竞态小修 + 视觉复测探针轮询化 + A2 回填（config.model 恒真值，壳残缺设置不再 warmup 报错）——**已完成（2026-11-18，`2dc103a`）**：V3 四连绿收官（8/8/7/8-V6 单挂/8/8），探针补记 ask 响应+settings 备份防护；V3 根因=vendor 渲染层高频切换丢卡（正常使用不复现），探针放大器（waitThreadForPrompt 弱匹配误接残留 thread）已修 | V3/V4 连续三轮全过 ✓（实际四连绿） |
| **A3 ✅** | B10 收尾确认 + **BH-23 回炉**（🔒 业主裁定 2026-11-17）——**已完成（2026-11-18，`bd4bfd5`）**：回炉结论=证伪归档（回环零读被内核缓冲吸收，真实网络层背压才触发 FIX-18 掐线；三层防线定性），probe-stress-slowconsumer 10 checks 转回归守卫 | verify.ps1/b10 探针绿 ✓；BH-23 复现转 FIX 或守卫归档 ✓（守卫归档） |
| A4 | 0.3.0 收官注记：问题台账转二期批次跟踪（免终裁已裁，本批=记账收尾） | 台账每条挂上修线，无无主项（✅ 台账已入库 `8bf294d`，随批复持续更新） |

### 线 B —— 壳逆向 B0-R（0.4.0 主体）｜✅ **全清（2026-11-19）**：R1a①+R1b+R2+R3+R4+R5 销账+R6 全部完成；壳源重建 main 已正式接管装机版（四连修后八项视觉 8/8 终过）

#### 线 B 增补批次（2026-11-19 业主批复）
| 批 | 内容 | 状态 |
|---|---|---|
| **B0-R7 前端源码接管（业主裁定入库：破 I-6 批准 vendor 改造）** | upstream-doc-tools-0.3.34 源码（核验报告 `.tmp-bughunt/upstream-doc-tools-verify/`，同源性铁证 516 文件对账）归一化并入 shell-source 为可读前端源码树；三项源码级改造：①「打开方式」菜单本体消除（WorkbenchTopBar.tsx:277-324）②首配向导判定加固（isJusciteModelAuthConfigured 防密文形态）③vendor 芯片竞态根治（FloatingComposer/runtimeConnection 链）；重建渲染层替换 vendored 产物 | **⏸ 停在起步（业主令开新会话，零残留）**——核验报告与映射表全档在，随时原样重派 |

| 批 | 内容 | DoD |
|---|---|---|
| **B0-R1a ✅**（B0-R1 第一件收口） | 壳逆向第一收口件三条件全达成（2026-11-18）：②探针零回归 ✓ ③S≤23 ✓ ①八项视觉 ✓（装机 8/8 + dev 壳 8/8×2，V3/V4/V8 三轮全过）。**两件残件收口**：审批策略透传（runtime-client.ts spawn 面 `--approval-policy`，默认 auto 行为不变）+ V8 picker 根因=dev 壳误接内核 /v1/runtime/models（用户目录≠内核注册表）——补 settings provider 目录面（ipc.ts upstream:models，与打包版逐函数对齐，**vendor 零改动 I-6 合规**） | 契约对表 262 行逐条对上 + 八项视觉全过 + 既有探针绿（R1a① 三件已达成；整体 DoD 待 R1b） |
| **B0-R1b ✅** | 壳逆向整体收尾——**已完成（2026-11-18，收回总包施工后首批交付）**：契约对表 262 行全覆盖机检（probe-r1b-contract-full **65 checks**：①runtime 命中 99 ②壳侧 vendored 命中 13 ③N/A 150 逐行具名；9 簇 erratum=文档落后态全部「现实现已修」）；页面族挂接既有八项视觉证据。**B0-R1 整体 DoD 四条件全达成（能 build+对表 262 对上+八项视觉+探针绿）=壳逆向行为等价验收整体收口** | 对表全覆盖机检绿 ✓ + 行为等价终验 ✓ |
| **B0-R2 ✅** | 品牌面一次性换装——**已完成（2026-11-18）**：①logo 资产原文件名替换（OpenAI 式六结花→黑白主标 1024px PNG，JS 引用零改动）②exe rcedit 多尺寸 icon.ico（256..16，原默认 Electron 图标）③NSIS 安装/卸载器图标；**ISSUES-03：61 处用户可见文案统一「Juscite」**（内部标识符零触碰）；新三产物 §10（`079aeac8…`/`cfd9ee2c…`/`8ff4ecef…`）；brand-scan exit 0；账本四件套+静默装机 exit 0+装机三轮视觉对账 | 装机后任务栏/标题/设置页全部我方标识 ✓；brand-scan 绿 ✓ |
| **B0-R3 ✅** | 钥匙串还债——**已完成（2026-11-18）**：settings 四处 apiKey 字段（agents.juscite/provider/provider.providers[]/write.inlineCompletion）持久化路径全量 `enc:` + safeStorage 密文落盘（Windows=DPAPI），内存明文保 renderer/IPC 面不变；首启读到明文自动加密改写（迁移一次性、不丢 key）；safeStorage 不可用回退明文+具名日志（`JUSCITE_KEYCHAIN_OFF=1` 可强制该分支供探针）；`JUSCITE_USER_DATA_DIR` 探针缝（合成 profile 零接触业主装机）。落点 `shell-source/src/main/settings.ts`；probe-b0r3-keychain **16 checks**（字节级非明文/解密回读/二次启动/迁移具名/回退具名/set 重加密）绿 | Key 加密落盘 ✓ 探针断言非明文 ✓ |
| **B0-R4 ✅** | 体验两修——**已完成（2026-11-18）**：**ISSUES-08**=editor:list 按 vendor 契约重写（{editors,defaultEditorId}）+ defaultEditorId 钉死 `'system'`（第三方 IDE 永不默认）+ editor:open-path 双开缺陷修复（选定编辑器后不再无条件 openPath）+ 启动失败具名回退系统直开；**ISSUES-07**=runtime 提前 module-init 拉起 + 窗框先出渲染后挂（vendor 等待态结构性不可渲染，CD-4 闩死不可能）+ 数据面自检 fire-and-forget。落点 `shell-source/src/main/{ipc.ts,index.ts}`；probe-b0r4-startup-editor **11 checks** 绿（窗框 325ms/composer 1922ms；vendor 菜单实测默认勾选=System default） | 打开文件无选择器直开 ✓；启动无可感知等待（0.1s 口径按构造达成）✓ |
| **B0-R5 ✅（销账）** | NSIS 静默装机（CD-1）——**销账（2026-11-19）**：壳源接管后静默装机累计多轮成功（12,593/12,588/12,593 文件各轮）；双机项随 B11（业主资源） | 双轮静默装机成功 ✓；双机项随 B11 |
| **B0-R6 ✅** | 脱敏依赖链（ISSUES-01）——**已完成（2026-11-18）**：链落点=重建栈 runtime data-compliance.ts（壳 vendor 仅渲染文案，非 vendor-blocked）。①core/heavy 拆分：paddlepaddle/paddleocr 转 best-effort 第二阶段（自有 marker+预算 `JUSCITE_PIP_HEAVY_BUDGET_MS`，失败具名不阻塞页面可用，OCR 走 worker 本地文本兜底）②core 预置 wheel 离线兜底：`packaging/pip-wheels/` 49 wheel（121MB，实测全量 core 断网 --no-index 装机成功），位解析 env→webRoot/pip-wheels（重打批随产品资源带入）③镜像策略：JUSCITE_PIP_INDEX_URL 覆盖居首（trusted-host）→用户 pip 配置→tuna/aliyun/pypi 逐个可达性探测再尝试④失败文案对齐 0.2.0 横幅语义。probe-b0r6-pip-chain **18 checks** 绿（离线收敛/在线链/诚实失败/重型拆分/候选序） | 脱敏页环境安装成功且断网可用 ✓（探针口径；装机复验待重打批）|

### 线 C —— 移植线（0.4.x → 0.5.0）｜✅ **C1~C5 全部完成（2026-11-19）**：21 模块注册齐、路由表 209 条、249 项台账对账完（✅149+➖18+未搬 82 全具名批次=后续 B4/B5/B6/B7 深水区排期）；~~DSH port-plan v2 定稿~~ ✅ + ~~C1 契约设计~~ ✅ 设计交付且**地基已入库**（`e5b789f`）

| 批 | 内容 | DoD |
|---|---|---|
| **C1 ✅** | ModuleHost 地基：RuntimeModule 契约（**Cordis 对齐四件套 name/Config/inject/apply**，设计见 `module-contract-20261117.md` §1-§2：18 窄 ServiceKey+声明→注入→逆序 dispose；**乙案=形状模仿**，切甲案触发条件已写死）+拓扑注册+路由快照门——**已完成（2026-11-18，`e5b789f`）**：runtime/src/host/{module,registry,config-validate}.ts + probe-host-route-table 27 checks（快照 sha256+空载模块示范+negative 两例+dispose 五档），四条零破坏不变量内建 | 快照门机检固化 ✓；空载模块注册示范过门禁 ✓ |
| **C2 ✅** | 六能力 capability 注册落地——**已完成（2026-11-18）**：模块 `juscite.host.capabilities`（CapabilityDecl 全员 executor:'host'，I-4 同一注册面）+ `host-call-gate.ts` 宿主调用门（审批门 parking 范式第三实例=I-3，TTL 120s fail-closed）+ 2 条新路由 I-1 追加式挂表尾（声明面/裁决面，零新增 SSE kind）+ probe-c2-capabilities 26 checks（六能力触发/放行/拒绝各 6/6）；打包账随 gate.ps1 完整链首跑归零（§11 重锚 170 项/83 文件，D1-3 完整链验证同步收口）；4 条 spec erratum candidates 入档（路由前缀随 C1 形状适配等） | 六能力逐个可触发+可裁决+探针绿 ✓ |
| **C3 首批 ✅** | 业务模块分批移植第一批——**已完成（2026-11-18）**：4 模块注册（`juscite.audit.ledger` 哈希链账本/law.library **强适配 lccc 唯一镜像**（锚点快照流式读、缺省 503 fail-closed、零数据面复制）/tasks.board 借 legal-harness 编排口径零 import/onboarding.checklist Config 行为变体），11 条模块路由 I-1 追加（表长 112），四探针 80 checks 全绿（含哈希链篡改检测）；M09/M21 具名顺延（U-16 未决/放行门专属重探针） | 每模块：注册进框架 ✓ + 适配公开面 ✓ + 数据进 runtime 数据层 ✓ + 探针绿 ✓ |
| **C3 续批 ✅** | 业务模块移植第二批——**已完成（2026-11-18）**：`juscite.schedule.board`（U-16 落地=实读 legal-cn-cases 判定新写，纯日历算术不冒充法律结论）/`juscite.redaction.anonymizer`+`juscite.privacy.vault`（**强适配 anonymizer 公开 CLI**：原文零落仓字节级断言、映射直写 vault 本仓零出口）/`juscite.mcp.jc`（**强适配 JC MCP stdio**：无状态只算照抄、EXACT 名守卫），15 条路由追加（表长 127），四探针 99 checks 全绿 | 每模块：注册进框架 ✓ + 适配公开面 ✓ + 数据进 runtime 数据层 ✓ + 探针绿 ✓ |
| **C4 ✅** | 249 项台账收尾对账——**对账完成（2026-11-19）**：总 249 = **✅149 + ➖18 + 未搬 82**（未搬全部具名批次：B4 后续 7/B5 重资产 26/B6 生态 23/B7 收口 15/M17 暂缓 7/设计缺口 10/二进制 1，见 port-plan §9.3 十行具名表）；12 条 erratum 具名（§9.4）。**DoD 口径注记**：「只余 ✅/➖」未全达——82 项未搬=后续深水区批次（各批完成时逐项消账），非无主欠账 | 对账完成、未搬项全具名批次 ✓（逐项消账随 B4-B7） |
| **C5 ✅** | M2 数据隔离三层——**已完成+实战生效（2026-11-19）**：v0.3 三层根建成（owner.json schemaOwner=0.3.0 实证）、业主 Key 明文→密文迁移完成（新根明文 sk- 计数 0）、**Local Storage 迁移补项**（渲染层「首配完成」标记随迁，首配向导不再误弹）；probe-c5-isolation 37 checks | 0.1.0 旧数据零继承+机检绿 ✓ |

### 线 D —— 横切（持续，随批执行）

| 项 | 内容 | DoD |
|---|---|---|
| **D1 ✅** | DSH 技术债三笔——**全部完成（2026-11-18）**：stack-lock.json（`ef8325a`，probe-d1-stack-lock 5 checks）→ 审计底册迁 docs/audit/（16 处引用改链，`ef8325a`）→ gate.ps1+探针 manifest+接口自动对表（`e5b789f`；完整打包链验证随 B0-R2 重打轮落实） | 三笔各自机检绿 ✓；「三账同步」成 checklist ✓（本轮 b9c 对账即按 checklist 收敛） |
| D2 | 台账纪律：acceptance-issues 随验收持续记；improvement-log 双记账不断 | 无无主缺陷 |
| D3 | B11 环境实测：等业主三资源到位即开（非开发机/OCR 引擎/真凭据） | 资源到位后排期 |
| D4 | push 纪律：逐次明示+圈定+审计 | 违例零 |

## 二期依赖与排序

```
线A 立即开工（A1 模型目录族最先——业主反复点名）〔验收点②已免〕
线B B0-R1 壳逆向（可与线A并行，零文件冲突）──► B0-R2..R6（品牌/钥匙串/体验/NSIS/脱敏）
B0-R1 完成 ──► 线C C1 ModuleHost ──► C2 六能力 ──► C3..C5 移植批次
线D D1 技术债三笔可与任意线并行（建议先 stack-lock 半天止血）
```

- DSH 分工建议：壳逆向 B0-R1 由 DSH 主刀（它有 202 通道全景图），总包守门禁与验收；移植批次双方按模块分田。

## 二期待业主清单

1. ~~ISSUES-02 图标素材~~ ✅ **已到位（2026-11-17 业主指认）**：`../juscite-trademark-2026-11-06-wordmark-oneline/`（CNIPA 注册商标包；黑白主标 = `00-masters-svg/01-mark-graphic-bw.svg`，另有 navy-gold/字标/组合变体）——B0-R2 换装素材解锁（SVG→ICO/PNG 转换 + electron-builder 图标配置随壳源重建落地）。
2. ~~BH-23 裁定~~ 🔒 **已裁定：回炉（2026-11-17 业主）**——继续挖到复现为止；执行挂线 A3（复现策略：压测探针 probe-stress-* 基础上改慢消费者触发条件与时长，复现后转 FIX 工单）。
3. **B11 三资源**（非开发机/OCR 引擎/真凭据）——业主裁定继续挂起（2026-11-17），到位才排。
