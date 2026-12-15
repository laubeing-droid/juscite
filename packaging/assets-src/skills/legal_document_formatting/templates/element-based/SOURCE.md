# templates/element-based/ — 要素式模板库来源与许可（P02-W51 A0411 / A0119）

本目录按 `A0411-62模板逐项映射.json` 逐 mbid 绑定 62 类要素式文书原件/标注副本/schema/字段配置。文件只做复制与按 XML 顶层正文区间裁切（法院合集 22 章），不改写正文引擎；原件只读，标注副本另存 `tagged/`。

## 目录结构

- `originals/<name>.docx`：62 键绑定的原件（共享底稿按映射复用同一文件名：`mediation-apply.docx`、`mediation-reply.docx`、`arbitration-apply.docx`；法院 22 章按映射 `xml_body_range` 从法院合集转换件裁切，保留样式/编号/页眉脚关系引用与节属性）。
- `tagged/<name>.docx`：标注副本。三份自定义通用底稿用预制标注件（`自定义通用底稿/tagged/` 原样复制）；其余为原件字节副本（不冒称已改正文）。
- `schemas/<mbid>.json`：13 份预制字段 schema 原样复制（9 份调解/仲裁 + 证据清单 + 3 份地方官方）；其余 49 份由原件 `original_sections` 或布局（`source_layout`）推导，`x-derived-from` 标明来源，字段 `required=false`，不冒称官方字段表。
- `fields/<mbid>.json` 与根 `fields.json`：每份 mbid 的字段配置（字段列表/必填/来源类型/原件与 schema 相对路径）。
- `LICENSE.txt`：本目录混合来源的许可清单（无单一许可）。

## 来源与许可

| 类别 | 数量 | 来源 | 许可/声明 |
|---|---|---|---|
| `court_blank_chapter` | 22 | 公开法院示范文本合辑（`法院67类原始合集-实为DOC.doc`，来源 URL 记于 `补读源码/要素式官方模板/来源.json`；经 LibreOffice 转 DOCX 后裁章） | 公开法院示范文本；合辑未附许可文件，按业主 2026-12-08 取材照搬，不标宽许可 |
| `original_community_docx` | 27 | `element-complaint-filler` skill 包（skillhub 下载包，见 `来源.json`；社区整理原件 `社区原件/assets/*.docx`） | 来源包未附单列许可文件；只做原字节复制，不标宽许可 |
| `necessary_custom_content` | 3 底稿 / 9 键 | 本包按 `自定义通用底稿/manifest.json` 预制：`mediation-apply.docx`、`mediation-reply.docx`、`arbitration-apply.docx`（授权声明：自定义通用草稿，不冒称全国/地方统一官表） | 本项目自制底稿（随项目 assets-src 分发，沿用仓库内现有资产约定） |
| `official_local_docx` | 3 | `API补齐` 预制地方官方件（`0003/0004/0012-*.docx`） | 地方公开示范件，原字节复制，不改写 |
| `original_element-templates_docx`（证据清单） | 1 | element-templatesHybridSystem `backend/apps/documents/docx_templates/2-案件材料/4-通用材料/2-证据清单/2-证据清单.docx`（MIT，见 `plugins/dsh-engine/docs/upstream/element-templates/LICENSE.txt`） | MIT，保留原件字节与声明 |

特殊来源：
- `originals/` 中仅 `mjjdqsz.docx`（民间借贷起诉状）另有 case-ref `private_lending_element.docx` 专用 Word 模板（PolyForm-Noncommercial-1.0.0），复制在 `plugins/dsh-engine/docs/upstream/case-ref/private_lending_element.docx`（15 parts/19 tokens），来源与许可见该目录 `SOURCE.md`；本目录 `originals/mjjdqsz.docx` 为 A0411 映射的社区原件，两者不混用。
- 许可义务：本目录复制件保持各自来源声明，不标 MIT 或其他宽许可；完整来源同步登记于 `plugins/dsh-engine/PROVENANCE.md`「P02-W51」节与 `plugins/dsh-engine/docs/upstream/*/SOURCE.md`。
- 说明：本目录标注副本中三份自定义通用底稿为原 `tagged/` 件；其余 53 份未另制标注改写，`tagged/` 为原件字节副本，后续如需逐字段标注须另做，不在本包冒称已标注。
