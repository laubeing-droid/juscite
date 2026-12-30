# 0.9.0 Windows x64 独立参考构建

[52729021482 的 reference 作业](https://github.com/laubeing-droid/juscite/actions/runs/52729021482/job/163193555522) 在 b29438d34f744ddcf36457d6621e8a02999587da 独立运行成功。只构建参考件，没有构建或读取待验安装包。原始应用目录包含 72,039 件。清单、两个变更件的摘要和回执见本目录。参考作业单独成功不代表 Windows Gates 验收成功。

## 来源与复验

1. 从 [52697442911](../52697442911/) 的 73,570 件完整清单起算，该清单与 52705744516 两份 Windows 对照件总摘要相同。两个参考提交的产品目录、锁及打包输入差异只有 `packaging/scripts/stage-plugins.mjs` 的暂存依赖调整。
2. [逐包对账](memory/README.md) 确认 2,587 个原件均与锁定安装逐字节相符。只从宿主不用的独立模型依赖链减少 1,531 项、365,126,083 字节。保留 Juscite 使用的宿主向量服务、知识库、SQLite 和模型调用路径。上游源码和锁未修改。暂存的 mem/package.json 把独立模型依赖移到开发组，ASAR 记录了改变的解包树。其余 72,037 项均同路径同字节，新增 0，见 [1,533 行逐件差异](changes.tsv)。
3. 云端读取 GitHub 签名下载地址返回 Forbidden。用 GitHub check-run 163193555522 的 reference 回执、两条成员摘要和上一步差异复原完整清单。未使用待验件的任何字节。解压后的文件总摘要必须等于该次 Windows 作业实际捕获的 `3ded44a43839fdf349d0c8560c3ae839232830424d86b6c4657b1ed99ea4f6f3`。在完整检出根目录运行以下命令，直接读回回执并逐字节复验。

```sh
gh api repos/laubeing-droid/juscite/check-runs/163193555522/annotations --paginate --jq '.[] | .message | select(startswith("Reference "))'
python docs/handover/20261230/windows/52729021482/replay.py
python tools/test_windows_baseline.py -v
python tools/test_windows_payload.py -v
node --test tools/license-scan.test.mjs
```

4. 后续完整 Windows 作业需通过三方对照。默认 `pwsh -File tools/verify.ps1` 验证预先固定的外部参考，拒绝同次运行、错误版本、不同平台、源码树或锁。两台新 Windows 分别构建，按本次 SHA、作业、运行号及重试序号再比所有文件。ZIP 逐成员解压校验，安装与同版覆盖后的目录逐文件校验，另测卸载器。NSIS 和 ZIP 外层摘要用于跟踪本次容器，不能证明跨构建容器字节相同。正式结果以主线对应 SHA 的 Windows Gates 为准。
5. 变更产品输入时，先独立运行 `gh workflow run win-gates.yml --ref <已审查提交所在分支> -f tier=reference`。从 reference 原始 artifact 取 payload.txt 和 receipt.json，核对来源和总摘要，使用 `python tools/delivery_audit.py <上次清单> <独立参考清单> <新差异表>` 逐件审查变动。仅经确认后追加存档，更新 tools/windows-baseline.json 的回执及各输入 Git 对象，并另跑完整验收。脚本不自动晋升，任何未知差异都应先查明。版本更新还需按原流程同步产品版本和安装包名。

## 保留的历史失败

6f7aed19 的 10,626 条旧清单原件不动，原始 Git SHA-256 为 16de1967a78fac3290bf14b01369264ae5caa0c57f95ac11f513f33dac3c649f。52692130312、52705744516 都是缺 3,705、错配 2,586、多 4,025，共 10,316 个路径事件。对本次独立参考的同范围比较为缺 3,705、错配 2,586、多 2,494，共 8,785 个路径事件，见 frozen.tsv.gz。差额恰为上述 1,531 件。历史原件与迁移原因见[历史复验](../../historical/README.md)和[既有报告](../52697442911/reconciliation.txt)。旧 ASAR 原件缺失。用 `pwsh -File tools/verify.ps1 -Historical` 可复现旧门禁，失败仍返回非零。当前作业仍验证冻结文件原始摘要，另存 current.tsv、frozen.tsv 及 counts.json。诊断导出仅写 packaging/out。

## B10 实物与授权

- [四处实扫对照](comparison.json)含 577 条记录的前后问题。只消除 pytesseract 的 Apache License 2.0 名称误报。另以安装源中 LICENSE 完整摘要核正文。ASAR 复扫纳入过去漏掉的根目录四个壳依赖。#165 S2 已退役 OfficeCLI，A4 要求原 1.0.143 许可凭据仍在，当前锁和分发树均无回装，pdfjs-dist 与锁及 Apache-2.0 一致。全树 problems 仍要求 0。C 组历史快照保持原样。
- [旧归档与源码的逐包证据](../../wip-closeout/191/b10.tsv) 中 ical.js、三个 shim、cffi、docxtpl、pytesseract 所对应路径本次均无变化。@img/sharp-win32-x64 在本次独立 Windows 清单已无文件。其 Apache-2.0 AND LGPL-3.0-or-later 表达式仍被拒绝。
- ical.js 2.2.1 的 MPL-2.0 已在 THIRD-PARTY-NOTICES 第 188 行披露。docxtpl 0.20.2 的 LGPL-2.1-only 在模板处理和访谈组件中使用。已有组件不能等效处理循环日程、时区及严格模板功能，详见 memory/README.md。Office CPython 的 cryptography 50.0.2 METADATA 第 26 行要求 cffi≥2，锁中 2.1.1 的 MIT-0 与 MIT 不同。需按每个组件明确决定分发条件或另行批准替换，当前不放行。
- 三个 @deepseek-ai 名称的兼容包在 c8d96fc8 随宿主进入仓库，schemastery 在 4739753d 修订。每个包两份各两件均有源码对应。未见独立授权，根 LICENSE 为 LicenseRef-MITNC-1.0，不能写成 MIT。需确认其适用授权、允许的分发范围与项目自有代码审查规则。本次未改许可、白名单、DSH 版本及接口。
- 负例、真实 metadata 与 ASAR 根检查见 tests-6.txt。历史 19/23 的 A2、A4、A5、A6 不因减少了具体问题自动通过。B9、Word/WPS COM、真实上一版升级、外部分发授权和签名均不能由本次参考件证明。
