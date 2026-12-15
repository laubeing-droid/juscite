# upstream/case-ref/ — 来源登记（P02-W51 A0119）

| 文件 | 来源（20261206 克隆） | 原路径 | 改动 |
|---|---|---|---|
| `element-catalog.json` | case-ref（PolyForm-Noncommercial-1.0.0，见 `LICENSE.txt` 与 `NOTICE.txt`） | `case-board/src-tauri/src/element_convert.rs` 的 `common_fields`/`refined_cause_fields`/`special_fields`/`definition`/`catalog`（原 94–618 行） | 机械转写为 JSON：62 类 `id/mbid/name/category/quality_level/template_version/fields`（含 `required`）；`quality_markers` 记录 12 精校（refined）与 50 待复核（review_required）；每类附 `required_keys` 与无值时的 `missing_required` 标签列表、`layout`（仅 `complaint_private_lending` 为 `dedicated_word_template`，其余为 `generic_element_table`）。Rust 模型/OOXML 引擎不搬。 |
| `private_lending_element.docx` | case-ref 同上 | `case-board/src-tauri/resources/templates/private_lending_element.docx` | 逐字节复制（39,651 字节；15 parts / 1 table / 19 个 `{{TOKEN}}`），原件结构不改。 |
| `LICENSE.txt` | case-ref 仓库根 `LICENSE` | — | 原样复制（PolyForm Noncommercial License 1.0.0，含 Required Notice）。 |
| `NOTICE.txt` | case-ref 仓库根 `NOTICE` | — | 原样复制。 |

许可义务：本目录复制件与由其转写的文件保持 PolyForm-Noncommercial-1.0.0 / Required Notice，不标 MIT 或宽许可；来源同步登记于 `plugins/dsh-engine/PROVENANCE.md`「P02-W51」节。
