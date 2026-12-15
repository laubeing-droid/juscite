# upstream/redline/redline/workflows/lean 来源登记（P02-W04 A0179）

- 来源仓库：redline（GPL-3.0；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/redline/20261206_克隆/redline/`）。原目录 `redline/workflows/lean/`（runner.ts/stages.ts/state.ts/requests.ts/register.ts/session-port.ts 及其相对闭包、fixtures）与 `services/ingest/src/lean-drafting.ts`、`redline/lib/durable-json.ts`、`redline/lib/provider-stop.ts`。
- 许可：GPL-3.0（`LICENSE.txt` 为 redline 仓根 LICENSE 全文复制）。改写的 JS 文件沿用同一许可边界，不标 MIT/宽许可。
- 迁移方式：按本包固定决定取原 lean 业务闭包语义，去 TS 类型转 Node ESM；原 Bun SQLite/FFI、原 matter-client、原 OpenCode HTTP 端口等拥有者叶子替换为现 Juscite docs 拥有者：
  - `runner.js` 保原协调器单写者/阶段 walk/输入 hash 跳过已完成/阶段边界 drain 答案/未答问题门控/并行 review 失败不合旧回复/pause-stop 中断迟到不采纳/provider 失败不作法律否定；阶段顺序按本包验收口径为 `intake → spine → research → plan → draft → reviews → change → apply → gate`。
  - `stages.js` 保原阶段名/问题 kind 契约/答案选项与 adopt/未知事实不写成确定陈述的确定性检查/并行 review 分支（review、review-wording、review-independent）与 finding disposition 校验。
  - `state.js` 保原 `redline.lean.state/2` 状态结构、questions schema、open items、answers、stage input hash、run 目录 `.redline/lean`；原子写改 Node fs tmp+rename。
  - `requests.js` 保单写者请求队列（唯一文件入队、arrival 顺序 drain、答案/更新/Continue 语义、stopped 拒绝）。
  - `register.js`/`gate.js`/`apply-stage.js` 保 issue register 逐原 finding 的 applied/unapplied/withheld/deferred/question/recommendation 与理由、apply 精确 before_quote 替换/重复采纳不重复正文、gate 不授代签代发权限、changed_after_check 派生（宿主 status 计算）。
  - `session-port.js` 把原 `StageSessionPort`/`engineSessionPort` 的 OpenCode HTTP 端口替换为现 Pi 回合（`/v1/threads`、`/v1/threads/:id/turns`、`/interrupt`）：toolPolicy:none/memoryPolicy:none/可选 responseSchema/queue；丢 ACK 不重发（错误具名 `provider_error`）；取消沿原 turn interrupt 且迟到结果不采纳。
  - `durable-json.js` / `events.js` / `provider-stop.js` / `prompts.js` / `plan.js` 为原闭包对应纯辅助的 Node 适配。
- 原测试/fixtures：`fixtures/` 9 份原 fixture JSON 原样复制在档；原 `*.test.ts` 依赖原 Bun/OpenCode/matter 夹具，本轮未逐份复制或运行（NOT_RUN，详见施工记录回传），现适配端行为由 `probes/absorb-P02.suite.mjs` P02-W04 段以 fake Pi transport 覆盖。
- 改过的原文件一律未加文件头来源声明（集中令）；新增 JS 文件以注释标明原文件对应与改动点。
