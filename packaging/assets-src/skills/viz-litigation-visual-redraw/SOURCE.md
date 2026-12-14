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

## P13-W177（2026-12-14）
scripts/doctor.py 源文件 SHA-256 为 56e05b101b2fa305c8a2b7613e5ea32401cb3301fb5167e72ff5f678b81f91a8。保留上游本机检测及安装函数原文，入口拒绝 --fix-fonts，插件只开放 --for timeline。新增内部只读报告、真实导入、随包字体抽样与可选图库单独降级，外部命令仅查路径。报告供人工核对，不证明其他字体或格式可用。许可及署名同上。

## P09-W03 · 2026-12-14

在 PREP-02 原件上调整 scripts/checkpoint.py 的四组问题及可行性过滤，render_compare.py 核列与单元格，render_tree.py 按首尾子节点中心定位，render_flow.py 分开回边与排层并隐藏子进程，render_relation.py 取消自动中心着色。render.py 共用母版几何、隔离无窗转换并去掉用户模块和浏览器自动调用。新增 scripts/redraw.py 处理工作台确认、出图和按格式重试。references/quick-map.md 补字段、逐字边界与可运行例。沿用原 Schema、导出器及许可证。
