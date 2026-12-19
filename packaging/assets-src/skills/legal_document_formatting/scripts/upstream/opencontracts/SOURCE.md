# upstream/opencontracts — 来源登记（P10-W08 / A1255）

来源仓库：OpenContracts（MIT；`20261206_克隆` 检出：`竞品情报工作区/产品/juscite线/2-观察/OpenContracts/20261206_克隆/OpenContracts/`）。
本目录 `LICENSE.txt` 为 OpenContracts 仓库根 `LICENSE` 全文原样复制（MIT，Copyright (c) 2026 John Scrudato IV）。

| 文件 | 来源 | 改动 |
|---|---|---|
| `pdf_outline.py` | `opencontractserver/pipeline/enrichers/pdf_outline_enricher.py` | 整函数复制 `_walk_outline` 与 `PdfOutlineEnricher` 的 heading/tree/token 匹配语义及默认值（0.82/500/6/0.6/4）；去 Django/BaseEnricher/ORM 与存储调用，改收 PDF 路径 + 可选 structure JSON（无 structure 或空 token 时用 pdfplumber 文本层兜底）；输出保留 OC_SECTION 字段并新增逐条 `status`/`bounds`/`confidence`；未匹配条目标 `unresolved` 且 `bounds:null`（不造坐标）。 |
| `pdf_token_matching.py` | `opencontractserver/utils/pdf_token_matching.py` | 整文件复制 `page_text_tokens`/`match_title_to_tokens`/`union_bounds`/`select_tokens_in_region`，仅把 `opencontractserver.constants.annotations`/`types.dicts` 导入改为本文件内常量与标准类型注解。 |
| `__init__.py` | 本包新建空包标记 | 使 `from upstream.opencontracts.pdf_outline import ...` 与相对导入可用。 |

许可义务：保留 MIT 许可与版权声明（本目录 `LICENSE.txt`）；改过的原文件不加文件头来源声明（主审集中令），登记同步 `plugins/dsh-engine/PROVENANCE.md` P10-W08 节。
