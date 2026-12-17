# 来源登记（SOURCE.md）

- 来源仓库：new-litigation-visualization（新诉讼可视化 New Litigation Visualization）
- 来源路径：plugins/viz-viz/skills/viz-chronicle-master
- 版本：3.1.0（见原仓库 CITATION.cff）
- 作者：viz
- 许可：AGPL-3.0-only（原仓库自 v3.0.0 起只适用 AGPL-3.0；v2.5.0 及以前为 MIT）
- 搬入方式：Juscite 全量吸收施工包 PREP-02（2026-12-09）整目录原样搬入，未改动任何原文件；本文件为新增的来源登记，不含来源内容。

## P09-W05（2026-12-18）简表薄改登记（AGPL-3.0-only，原权利声明未改；按集中令改过的原文件不加文件头）

- `scripts/build_brief.py`：按 P09-W05 A0414 改 `Row._brief`——删除旧 HARD_MAX 半截与逗号/顿号伪完整分支，改为只取完整原文句（第一句超行整句保留；未取部分含「但/不予/驳回…」等方向词则整段上，避免节录截反结论）；新增 `split_tall_rows`（超单页容量按句读续页）、`footer_index`（页脚来源索引与读图转写限制，不写内部痕迹词）；`build()` 输出 `简表核对清单.json`（遗漏清单/未核图转录/来源/页脚，随同次导出可观察）。布局/分页/分组/字体逻辑未改。
- `scripts/export_brief.py`：按 A0792 改 `export`——逐格式真实状态隔离（缺 cairosvg 只 PDF/PNG 报 `cairosvg_missing`，SVG 可用；`pick_font` 失败或单页转换异常不中止其他页/格式）；返回真实字体替换清单（`fonts.substitutions`，SVG 源保留逻辑族名栈）；单页不误报缺 pypdf，多页缺 pypdf 按页分开；新增可选 `--formats=` / `--json=` CLI（旧 CLI 兼容）。
- `scripts/pipeline.py`：step 6 按请求格式实际结果隔离（只请求简表时不跑 Word/Excel 成套自检；未请求简表时不跑简表自检）。
- `tests/brief_checks.py`：T1 判据同步新契约（超过 MAX_CONTENT 行的正文只允许完整原句续页，不半截），其余判据不变。
- 不变：脚本互相 import 与整目录结构；`LICENSE.txt`/原权利声明原样保留；本目录未新增外部文件。
