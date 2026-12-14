# 来源登记（SOURCE.md）

- 来源仓库：new-litigation-visualization（新诉讼可视化 New Litigation Visualization）
- 来源路径：plugins/viz-viz/skills/viz-legal-chart-master
- 版本：3.1.0（见原仓库 CITATION.cff）
- 作者：viz
- 许可：AGPL-3.0-only（原仓库自 v3.0.0 起只适用 AGPL-3.0；v2.5.0 及以前为 MIT）
- 搬入方式：Juscite 全量吸收施工包 PREP-02（2026-12-09）整目录原样搬入，未改动任何原文件；本文件为新增的来源登记，不含来源内容。

## 2026-12-14 P09-W50 修改声明

- 本次在 PREP-02 搬入的 3.1.0 上适配。原作者及 AGPL-3.0-only 许可保持，见本目录 LICENSE.txt。若对外分发或联网提供服务，应遵守同许可相应源码提供义务，或先取得单独授权。
- scripts/make.py 将输出限定于运行工作目录，新增目录调用的 --report 选项，将真实 guards.parse、check、warnings、notes 及逐件 trace 写入任务报告。自检缺 openpyxl 提示修复安装，保留依赖名和返回码。
- scripts/_cli_errors.py 保留缺失依赖名称，提示修复安装。scripts/charts.py 仅修正 _span_ticks 的零宽度零值区间，改用 nice_ticks(1) 提供非退化的轴刻度，原始坐标和值不变。

## P12-W24 · 2026-12-14

在上述 3.1.0 原件 scripts/find.py 上增精确 ID、中文检索与同领域同意图候选，新增 library/capabilities.json，为 recipes.txt、index.json 的 204 个非 ready 场景逐一指定 43 种画法的处置。chord 只有分类行，没有可归属的原场景，不虚填 ID。原索引未重写。修改与派生沿用本目录 LICENSE.txt。
