# 来源登记（SOURCE.md）

- 来源仓库：new-litigation-visualization（新诉讼可视化 New Litigation Visualization）
- 来源路径：plugins/viz-viz/skills/viz-fact-chronology-master
- 版本：3.1.0（见原仓库 CITATION.cff）
- 作者：viz
- 许可：AGPL-3.0-only（原仓库自 v3.0.0 起只适用 AGPL-3.0；v2.5.0 及以前为 MIT）
- 搬入方式：Juscite 全量吸收施工包 PREP-02（2026-12-09）整目录原样搬入，未改动任何原文件；本文件为新增的来源登记，不含来源内容。

- 2026-12-14 P11-W53 修改 scripts/build_page.py 与 scripts/check_base.py。先解析真实目录，仅同盘比较公共路径，保留技能目录写入保护，兼容跨盘输出。沿用上列 AGPL-3.0-only 许可。

- 2026-12-16 P13-W182 修改四文件：web/src/features.js 与 assets/template.html——删除 window.claude 下载桥一行，saveFile 在 iframe 内改经 postMessage（type=viz-fact-board-save）把导出内容交给宿主保存，iframe 外行为不变；scripts/make.py——算式核对由浮点 eval 改为 ast 解析 + decimal.Decimal 十进制精确计算（新增 calc()，文件头注明来源与改动）；SKILL.md——运行命令改 viz_run 工具写法、产物落运行目录、补 FID 与「案件看板」页签说明。沿用上列 AGPL-3.0-only 许可。
