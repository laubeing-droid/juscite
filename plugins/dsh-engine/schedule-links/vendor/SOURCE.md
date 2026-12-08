# vendor/@deepseek-ai/dsh-util-time 来源登记（P08-W01，许可证义务第 4 条落点）

- 来源：本机 DSH 原件 `方案目录/本机DSH原件/extracted/dsh/node_modules/@deepseek-ai/dsh-util-time/`
  （deepseek-harness 仓库 packages/util/time；npm 同版本 0.2.2-rc.5 已核对存在，2026-12-09 实查）
- 版本：0.2.2-rc.5（本包 package.json `dsh.vendored` 登记 pin；不走 dependencies 声明——
  宿主 stage 对 dependencies 逐条校验 runtime/node_modules 闭包，runtime/package.json 不在
  P08-W01 点名文件清单内不可改，声明即挂载必炸 bridge_bad_manifest；施工单括号内 fallback
  「本机原包随包 / vendor 完整 package 保 LICENSE」即本落点）
- 完整 package 复制（lib + src + LICENSE(MIT) + README），scheduled-jobs.js 相对引入
  `./vendor/@deepseek-ai/dsh-util-time/lib/index.js`（仅用 `Cron`）
- 许可：MIT（LICENSE 随包保留；不得改标其他许可）
- 传递闭包（该 vendor 包自身 node_modules 内随包，从已装探针目录复制、版本与 pin 一致）：
  - @js-temporal/polyfill 0.5.1（ISC）
  - rrule 2.8.1（BSD-3-Clause）
  - jsbi 4.3.2（Apache-2.0）
  - tslib 2.9.1（0BSD）
- 隔离验证：`probes/probe-scheduled-jobs.mjs`（13 项断言）与既有
  `方案目录/.work/schedule-cron-probe/probe.mjs`（7 项 Cron 隔离断言）均基于同一原件副本。
