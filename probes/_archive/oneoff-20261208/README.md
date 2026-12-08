# 一次性取证探针归档（2026-12-08）

这里的文件原在 `probes/` 顶层，2026-12-08 按「探针存量清理」挪进来。**只挪未删，内容一字未改。**
它们在 `probes/manifest.json` 里本来就登记为「一次性＝手动取证档，不在常跑门禁集」。

## 挪进来的（37 个）

**换核后跑不起来（25 个）**——头注自述（2026-11-30 #165 S6）：换核后实跑全红，红点都是旧委托模块找不到、旧启动横幅、旧协议断言，零产品缺陷；等价回归由 probe-b2-a4-threadops、probe-approvals 承接。

- `probe-101-quote-annotation.mjs`
- `probe-b2-a6-approval.mjs`
- `probe-b2-a7-questions.mjs`
- `probe-b2-guardrails11.mjs`
- `probe-b2-p1-events.mjs`
- `probe-b3-mcp.mjs`
- `probe-b3-tools-compliance.mjs`
- `probe-b3-tools-firstparty.mjs`
- `probe-b4-d3-toolface.mjs`
- `probe-b5-c1-memory.mjs`
- `probe-b5-c3-citation.mjs`
- `probe-b6-c4-attachments.mjs`
- `probe-b6-stream.mjs`
- `probe-b7-delegation.mjs`
- `probe-b7-models.mjs`
- `probe-b7-plan.mjs`
- `probe-bug-bh03.mjs`
- `probe-bug-bh09.mjs`
- `probe-iss05-route.mjs`
- `probe-m21-outbound-gate.mjs`
- `probe-regress-part-echo.mjs`
- `probe-regress-session-reuse.mjs`
- `probe-regress-steer-queue.mjs`
- `probe-regress-tools.mjs`
- `probe-turn-delegate.mjs`

**等价回归已承接（3 个）**——头注自述：等价回归面已由 probe-s2-pi-delegate、probe-s3-serialized-tools、probe-b2-dsh-plugin-host、probe-122-bundled-mount 承接。

- `probe-122-model-outlet.mjs`
- `probe-b3-pkulaw.mjs`
- `probe-b3-tools-doc.mjs`

**迁移驱动（1 个）**——批 5 孤儿语料迁移的一次性驱动（真语料导入知识库），用完即档。

- `probe-b13-migrate-real.mjs`

**不安全旧启动（1 个）**——头注标 OLD_UNSAFE_NOT_RUN：走 Electron 35 旧启动链，2026-12-04 已退役不再运行。

- `probe-b2-03-keychain-bridge.mjs`

**视觉取证（7 个）**——vis / vision 前缀的历史轮次取证与复测驱动（2026-11-15），要附着真实桌面应用才能跑。

- `vis030-dump-modal.mjs`
- `vis030-fix11-realkernel.mjs`
- `vis030-fix11-retest.mjs`
- `vis030-phaseC.mjs`
- `vis030-probe-live.mjs`
- `vis030-retest.mjs`
- `vision-retest.mjs`

## 其中 11 件原是功能清单 ✔ 行的证据文件

`docs/feature-checklist.md` 的 A3／A6／A7／A8／A9／B1／B5／B6／C1／C4／K1 十一行，原来点名下面「原证据」一栏的文件当证据。
门禁 `probe-b9-consistency.mjs` 的 I1 只查被点名的文件在不在 `probes/` 顶层，不查能不能跑。
2026-12-08 已把这十一行的证据改指现役守卫，并逐行注明现役守卫没有接住的面：

| 清单行 | 原证据（已归档） | 现役守卫 | 未见现役断言的面 |
|---|---|---|---|
| A3 模型选择 | probe-b7-models | probe-regress-servedmodel、probe-a1-model-face、probe-bug-bh15 | 未发现 |
| A6 审批流 | probe-b2-a6-approval | probe-approvals、probe-s3-serialized-tools、probe-b2-dsh-plugin-host、probe-52-approval-finalize-converge | 未发现 |
| A7 用户输入追问 | probe-b2-a7-questions | probe-approvals、probe-b2-dsh-plugin-host、probe-s3-serialized-tools | 未发现 |
| A8 子代理委派 | probe-b7-delegation | probe-s3-serialized-tools、probe-b2-a4-threadops、probe-faces-b6-a8-c1-c4（§B） | 原缺「child 事件→子会话可见」，已由新守卫接住 |
| A9 计划模式 | probe-b7-plan | probe-b2-a4-threadops、probe-r1b-contract-full | 未发现 |
| B1 内置工具 | probe-b3-mcp、probe-b3-tools-doc、probe-b3-tools-compliance（同行的技能探针现役） | probe-b3-tools-skills、probe-bug-bh06、probe-s3-serialized-tools、probe-b2-a4-threadops | 未发现 |
| B5 MCP 工具 | probe-b3-pkulaw、probe-b3-tools-firstparty | probe-c3-mcp-center、probe-b7-10-mcp-lazy、probe-mcp-sdk-lazy-loading、probe-b2-a4-threadops、probe-71-law-batch-limit、probe-b7-06-conflict-kernel | 未发现 |
| B6 工具结果流式 | probe-b6-stream | probe-host-route-table（路由在册）、probe-faces-b6-a8-c1-c4（§A 行为面） | 原缺工具结果部分输出的行为面，已由新守卫接住（实现仍在 `runtime/src/server/tool-stream.ts`） |
| C1 记忆 | probe-b5-c1-memory | probe-deferred-stubs、probe-host-route-table、probe-b2-a4-threadops、probe-faces-b6-a8-c1-c4（§C） | 原缺增删改与 Scope／Category 行为，已由新守卫接住 |
| C4 附件 | probe-b6-c4-attachments | probe-bug-bh21、probe-b10-security、probe-60-attachment-hardcap-converge、probe-deferred-stubs、probe-faces-b6-a8-c1-c4（§D） | 原缺图片尺寸、textFallback、内容读取，已由新守卫接住 |
| K1 上游模型列表 | probe-b7-models | probe-a1-model-face、probe-136-native-ipc | 未发现 |

「未见现役断言」是 2026-12-08 按关键词检索现役探针源码得出的，没有逐支通读，也没有逐条比对原取证探针的 18~56 条断言。
其中四个面（A8 子会话可见、B6 工具结果部分输出、C1 增删改与 Scope／Category、C4 图片尺寸／textFallback／内容读取）同日由新写的 `probes/probe-faces-b6-a8-c1-c4.mjs` 接住：一支探针四段共 60 项断言，按现行实现重写，不是把原取证探针搬回来（原探针起停的是旧后端）。跑法：`node probes/probe-faces-b6-a8-c1-c4.mjs`，全绿 exit 0。
它没接的原断言：起停旧后端子进程的面（stdio MCP 进程、spawned runtime 的 env 开关）、审批卡片与工具执行的联门（现役 probe-approvals／probe-s3-serialized-tools 在守）、内核侧 prompt 实参与 file parts（要真 Pi 委托）。影响列的标记（✔）与统计行没有改。

## 没挪的一次性探针（仍在 `probes/` 顶层）

- `probe-regress-event-shape.mjs`：契约对表把它记为回归守卫，probe-r1b-contract-full 到 probes/ 顶层名录里找（另一本账，这次没动）
- `probe-73-audit-count-not-verify.mjs`：头注记 2026-12-06 已修复接回当前装配，#73 独有的审计计数回归；2026-12-08 清理时实跑 16 项全过，不是死件

## 要再跑怎么办

把这些文件**挪回 `probes/` 顶层**再跑。它们靠 `./rig.mjs`、`./vis030-lib.mjs` 和 `../runtime/…` 这些相对路径找东西，
放在本目录下路径不对，原样运行会报找不到模块。挪回后重跑 `node probes/gen-probe-manifest.mjs` 刷新清单。

## 还写着旧路径的地方（没有改）

历史文档按写作时点保留原文：`docs/defect-probe-map.md`（顶部已加一条去向说明）、`docs/archive-0.2.0/`、
`docs/bug-hunt/`、`docs/security-audit-0.3.0.md`、`docs/dependency-audit-0.3.0.md`、`docs/module-contract-20261117.md`、
`plugins/dsh-engine/PROVENANCE.md`。产品源码与现役探针里约 30 处说明性注释仍提到旧文件名，例如
`runtime/src/knowledge/citation-engine.ts`、`runtime/src/modules/airplane-gate.ts`、`runtime/src/tools/juscite-gui-tools.ts`、
`probes/probe-deferred-stubs.mjs`、`probes/probe-b2-a4-threadops.mjs`；都不影响运行，改产品源码须另行开工。
`docs/issue-audit-20261206.md` 是在用的证据索引，链接目标已改指到本目录。

## 撤销

`git revert` 引入本目录的那次提交（`git log -- probes/_archive` 可查）。
