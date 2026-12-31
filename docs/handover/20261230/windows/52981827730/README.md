# Windows x64 0.9.0 参考构建与 ws 安全更新

[主线首次尝试 52980741455](https://github.com/laubeing-droid/juscite/actions/runs/52980741455/job/164039009608) 在打包前被依赖检查阻断，出现第 3 个高危包。参考件和安装件未生成。通过[历史日志回查](https://github.com/laubeing-droid/juscite/actions/runs/52982402106/job/164044524521)确认原始失败包含 ws，打包中断的 B10 记录也被正确拒绝。[上次完整 B10 扫描](../52731313211/)的已知发现仍可在日常推送中作为警告展示。

## 依赖处置

只更改 runtime 锁中的 ws 8.23.1 至 8.23.4。@google/genai 3.6.1 和 openai 7.59.0 均声明兼容 ^8.21.0。按 npm 公告修复 [保留缓冲区](https://github.com/advisories/GHSA-rx28-c24h-x234)、[帧解析](https://github.com/advisories/GHSA-w7p6-25gg-jppr)、[解压](https://github.com/advisories/GHSA-8862-65x6-997w)和[事件循环](https://github.com/advisories/GHSA-25qv-j4h4-x525)问题。新增依赖为零。新旧 npm 原包均为 MIT。

原 cve-deps.mjs 在隔离目录先复现 after=3，替换后 after=2。保留原有 adm-zip、sharp 两条风险记录，未增加豁免。此检查只覆盖打包脚本枚举的顶层依赖。npm audit --omit=dev 还报告了嵌套 protobufjs 及相关传递链，不能据此声称依赖零风险。两个实际 SDK 在 Linux 上连接本地 TLS 服务完成双向收发、压缩与正常断开，[原始回执](ws-smoke.txt)仅代表隔离测试。

## 独立参考与核对

[参考作业 164042634781](https://github.com/laubeing-droid/juscite/actions/runs/52981827730/job/164042634781) 使用 2b9695b46c92e67c55c7f2e318a6c60a8ff952dd。此作业独立于随后主线的两次构建。原始 reference 附件 ID 为 18337167085，ZIP 摘要为 0525516405f482aa788b863d85925bf76ecaae2ac4f637561938da75fb336fcc。云端本机无法直接下载签名存储中的附件，使用作业原始注解 [reference.json](reference.json) 和 [members.txt](members.txt) 核证整份清单。

相对[上一个独立参考](../52729021482/)共 72,039 件，缺失 0，新增 0。两份锁的 npm SRI 与各自 19 件原包文件逐件核对，其中 8 件改变。另有 Windows npm 安装锁按 win32-x64 平台独立重建并与实际摘要核对，以及本次 Windows ASAR 容器的实际摘要。精确的十项变更见 [delta.tsv](delta.tsv)。[复核程序](replay.py) 验证全量清单 SHA-256 与独立作业一致，任何其他变化都会导致失败。原冻结历史、先前参考和失败记录均保留。

在有 Git 历史的仓库根目录，用 npm 官方两个 ws tarball 复验，不需要待测安装包。

```sh
curl -fsSLO https://registry.npmjs.org/ws/-/ws-8.23.1.tgz
curl -fsSLO https://registry.npmjs.org/ws/-/ws-8.23.4.tgz
python3 docs/handover/20261230/windows/52981827730/replay.py ws-8.23.1.tgz ws-8.23.4.tgz
python3 tools/test_windows_baseline.py -v
pwsh -NoProfile -File .github/scripts/test-b10-verdict.ps1
```
