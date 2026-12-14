# 来源登记（SOURCE.md）

- 来源仓库：new-litigation-visualization（新诉讼可视化 New Litigation Visualization）
- 来源路径：plugins/viz-viz/skills/viz-timeline-master
- 版本：3.1.0（见原仓库 CITATION.cff）
- 作者：viz
- 许可：AGPL-3.0-only（原仓库自 v3.0.0 起只适用 AGPL-3.0；v2.5.0 及以前为 MIT）
- 搬入方式：Juscite 全量吸收施工包 PREP-02（2026-12-09）整目录原样搬入，未改动任何原文件；本文件为新增的来源登记，不含来源内容。


## P07-W50 变更（2026-12-14）

原件为 new-litigation-visualization 6dcbfc881999dea7455db87621843ed95cea7d68 的 plugins/viz-viz/skills/viz-timeline-master。延续 AGPL-3.0-only，保留 LICENSE.txt。本次修改 scripts/check_model_output.py 的逐句覆盖、日历与精度检查，scripts/geom.py 的此前锚点排序，scripts/pipeline.py 的同名材料版本、本人技能排序优先、期间图、成品及底稿校验、五列溯源和遗漏复核，以及 references/model-steps.md 的律师核对说明。原 trace_index.js 仍保留，当前流水线采用包内 Markdown 和 JSON，不启动外部 Node。

## P09-W01 修改说明（2026-12-14）

Juscite 在 3.1.0 的 AGPL-3.0-only 原件上继续修改，保留作者署名及 LICENSE.txt。scripts/pipeline.py 增设固定 workbench 入口，新增 scripts/workbench.py 复用原算法试排、核容量、提示遗漏并绘图。scripts/capacity.py 修正首次失败误报容量、保留模糊时间及实际泳道。scripts/omission.py 限制对齐规模。scripts/paper.py 拒绝静默截题。scripts/render_spans_v2.py 保留期间原始末日显示。scripts/render_vcolumns.py 兼容单侧泳道、接固定纵向工作台。

## P01-W56 · 2026-12-14

适配 scripts/read_doc.py、read_image.py、read_source.py、pipeline.py、validate_map.py，新增 scripts/source_pages.py。保留单一路径，逐项核对旧 DOC、原文与派生句、扫描页、编号缺口和标注。

## P12-W24 · 2026-12-14

在上述 3.1.0 原件 scripts/pipeline.py 上补判据简写解析与 selfprint-* 四模板分发，新增 scripts/selfprint.py 复用原件句子与日期判据、保留原 SHAPES，不改原 17 个命令名。修改与派生沿用本目录 LICENSE.txt。

## P09-W52 时间轴落档（2026-12-14）

基于上述 AGPL-3.0-only 原件修订 scripts/workbench.py、paginate.py、export_formats.py，新增 scripts/archive_timeline.py，按同源事项、图号和 sid 生成母版、A4 页、逐格式交付与可编辑索引。沿用相邻 viz-litigation-visual-redraw 的原生图件导出函数。原 scripts/trace_index.js 保留，由插件 trace_index.cjs 与 python-docx 适配五列索引、原文摘录及定位。tests/check_anonymised.py 只在判断占位名时剥离末尾组织形式，仍返回原匹配文本。此测试脚本只扫描合成样例，不能证明实际材料匿名化。

## P13-W178 · 2026-12-14

在上述 3.1.0 原件基础上修订 SKILL.md 的候选核验、运行入口、依赖及跨格式版面说明，补 references/front-end.md 交互轮次头注。保留 AGPL-3.0-only、作者及 LICENSE.txt。本次未改动脚本或模型步骤。
