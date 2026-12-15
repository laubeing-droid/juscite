# upstream/element-templates/ — 来源登记（P02-W51 A0411 / C017）

| 文件 | 来源 | 原路径 / 素材 | 改动 |
|---|---|---|---|
| `elemental-types.json` | 方案目录 `A0411-62模板逐项映射.json`（62 键映射主账；element-templates `element-templatesHybridSystem` 后端转换链语义登记，MIT，见 `LICENSE.txt`；`backend/apps/documents/services/generation/authorization_material_generation_service.py` 仅作命名/转换链语义参考，未复制其源码） | 映射 JSON `rows` + `root_corrections` + `naming` | 按 62 个 `mbid` 生成只读资产：`mbid/name/title/source_kind/original/tagged/schema/fields_file/fields/required/layout/template_kind/xml_body_range`；绑定附录 DOCX 相对路径（`originals|tagged|schemas/…`）与字段 schema（13 份预制 schema、49 份由原章/表/布局推导并在 `schema_derived: true` 标明）。根修正表 `root_corrections` 原样保留（技术合同答辩以 4151–4198 为准）。 |
| `elemental-naming.js` | C017 / A0411 卷宗命名语义（element-templates转换链；doc-heuristics命名思路参考） | 新写纯函数（无外部复制） | `elementalName(mbid, docTitle, now, options)`：传统前缀 `序号-` 才 +1 并加「要素式」前缀，保留半角/全角括号与 `Vn_YYYYMMDD`；无 `V` 日期时以注入时钟按 `Asia/Shanghai` 补日期；非规范散件 `stem-要素式.docx` 不编造序号；已有「要素式」前缀不重复；`existingNames` 同名加（2）（3）不覆盖；`elementalOutputFilename` 为别名。 |
| `LICENSE.txt` | element-templatesHybridSystem 仓库根 `LICENSE`（MIT） | — | 原样复制。 |

许可义务：element-templates原件按 MIT 保持（不标更宽）；卷宗命名纯适配为本包新写；来源同步登记 `plugins/dsh-engine/PROVENANCE.md`「P02-W51」节。法院/社区/自定义底稿等模板字节的来源与许可另见 `packaging/assets-src/skills/legal_document_formatting/templates/element-based/SOURCE.md`。
