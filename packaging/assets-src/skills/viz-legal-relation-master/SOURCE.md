# 来源登记（SOURCE.md）

- 来源仓库：new-litigation-visualization（新诉讼可视化 New Litigation Visualization）
- 来源路径：plugins/viz-viz/skills/viz-legal-relation-master
- 版本：3.1.0（见原仓库 CITATION.cff）
- 作者：viz
- 许可：AGPL-3.0-only（原仓库自 v3.0.0 起只适用 AGPL-3.0；v2.5.0 及以前为 MIT）
- 搬入方式：Juscite 全量吸收施工包 PREP-02（2026-12-09）整目录原样搬入，未改动任何原文件；本文件为新增的来源登记，不含来源内容。

## P09-W02 · 2026-12-14

以上整目录原样搬入说明指 PREP-02 时点。本次在原 AGPL-3.0-only 许可下改编，原 LICENSE.txt 保持逐字。来源均为viz new-litigation-visualization 3.1.0 中 plugins/viz-viz/skills/viz-legal-relation-master/scripts 下的同名文件。

- make.py 保留原 CLI，收敛文件名前缀，增加固定 --workbench 分支。
- route_guard.py 在原判据前拒绝空解析、非法属性和不支持的变换，排除 defs 中的箭头模板。仅对有明确单点标记的单一主体豁免有边要求。
- guard_lib.py 隐窗、UTF-8、隔离子进程，未齐 G1–G22 或退出异常时不得通过。
- relation_workbench.py 为同许可新增编排，调用原 small_lookup、lookup、make、repair、guard_lib，校验端口，记录初检、修复和复检。单节点走原表 1: 的唯一格推定。未重建三个索引，未引入外部程序。

## P09-W53 · 2026-12-21

以上整目录原样搬入说明仍指 PREP-02 时点；本包在原 AGPL-3.0-only 许可下再改编，原 LICENSE.txt 保持逐字。

- scripts/ask.py 唯一改动：问题清单（round1/round2/ask/trim）在原文字输出后追加一行 `ASK_JSON {…}` 机读输出，各轮选项带 stable id（`style-N`、`node:<id>`/`edge:<i>`、`trim-node:<id>`/`trim-edge:<i>`、`fmt-<key>`）与 no 双轨，供 viz 客户端表单回填；问法、措辞、退出码与 choice 输出全部照旧。
- scripts/delivery.py 唯一改动：guard 未过时 summary 输出在「判据：未通过 — …」后追加一行 `draft: true`；通过时不写本行。brief 随 summary 同步。
- 其余原件（make.py、relation_workbench.py、export_guard.py、exports.py、verify.py、styles.py 等）本包零改动；布局缓存、E1–E6 导出物回读判据、Office 双撤/drawio 单撤、指纹/trace/出处索引均沿原件行为。
