# Windows 推送检查与手动打包验收

[b10.json](b10.json) 保留了主线 `cd254542` 的 [Windows 打包作业](https://github.com/laubeing-droid/juscite/actions/runs/52731313211/job/163201296758) 原始 23 项状态及 8 条发现，来自[同一作业的日志回查](https://github.com/laubeing-droid/juscite/actions/runs/52741430280/job/163235359917)。B10 当时 19 项通过，A2、A4、A5、A6 失败。组件来源及分发边界见[实物复核](../52729021482/README.md)。

日常推送继续运行完整扫描。只有完整回执中逐项未新增的同名、同原因、同检查项问题可以作为警告。日志、汇总表和原始失败计数均保留。新增问题、扫描异常、缺少证据和产品失败仍阻断。构建输入和所有安装文件继续受独立 Windows 基线约束。

手动运行 `gh workflow run win-gates.yml --ref main -f tier=package` 或 `tier=all` 时，B10 的任何失败都会阻断验收。日常 CI 成功不代表可以对外分发。可用 `pwsh -NoProfile -File .github/scripts/test-b10-verdict.ps1` 离线复验判定逻辑。
