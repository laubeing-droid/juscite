# 来源登记（SOURCE.md）

- 来源仓库：new-litigation-visualization（新诉讼可视化 New Litigation Visualization）
- 来源路径：plugins/viz-viz/skills/viz-litigation-visual-redraw
- 版本：3.1.0（见原仓库 CITATION.cff）
- 作者：viz
- 许可：AGPL-3.0-only（原仓库自 v3.0.0 起只适用 AGPL-3.0；v2.5.0 及以前为 MIT）
- 搬入方式：Juscite 全量吸收施工包 PREP-02（2026-12-09）整目录原样搬入，未改动任何原文件；本文件为新增的来源登记，不含来源内容。

## P09-W01 修改说明（2026-12-14）

Juscite 在 3.1.0 的 AGPL-3.0-only 原件上继续修改，保留作者署名及 LICENSE.txt。scripts/render_points_tall.py 保留日期精度、清理临时文件并拒绝缺失的精确日期。scripts/paper.py 拒绝静默截题。scripts/render_vcolumns.py 与时间轴大师同步单侧泳道和固定纵向工作台入口。scripts/_cli_errors.py 提示修复安装并保留缺失包名。

## P01-W56 · 2026-12-14

适配 scripts/source_check.py 的逐页文字与未知输入判定，沿用退出码 3 等待明确选择。
