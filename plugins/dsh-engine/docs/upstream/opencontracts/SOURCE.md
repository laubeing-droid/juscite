# upstream/opencontracts/ — 来源登记（P01-W13）

来源仓库：OpenContracts（MIT，`20261206_克隆` 检出：`竞品情报工作区/产品/juscite线/2-观察/OpenContracts/20261206_克隆/OpenContracts/`）。
本目录登记 docs 插件内两份复制改编件的来源；原件本体不在本目录（改编件落
`plugins/dsh-engine/docs/annotations.js` 与 `annotations-worker.py`，文件头已注来源）。

| 改编件 | 来源 | 原路径 | 改动 |
|---|---|---|---|
| `docs/annotations.js` | OpenContracts（MIT），annotations/models.py 930 行 `class Annotation`、676 行 `StructuralAnnotationSet`、llms/tools/image_tools.py、llms/tools/core_tools/page_images.py | 同左 | 页/bbox/annotation_type 分层与「不可变解析版本共享」设计参照；不搬 content_hash/UUID 假 hash、is_public 共享即公开、duplicate 全克隆与 Django/PG 层；授权核验改走 docs.getDocument（撤权 403 不出字节）；跨事项只读投影按 attachment+revision+parser_version 引用。 |
| `docs/annotations-worker.py` | OpenContracts（MIT），opencontractserver/utils/pdf_token_extraction.py | `_render_pdf_page`/`_crop_region_from_rendered_page`/`crop_image_from_pdf`（871–1118 行） | 只取页-region pt→px 缩放与边界钳制规则；渲染由 pdf2image/poppler 换随包 pypdfium2+PIL（页 /Rotate、CropBox 由 pypdfium2 视图尺寸覆盖）；剥去 Django/PAWLS/storage 层与原 catch-all 吞错，改具名 `region_out_of_range`/`render_failed`；只渲染请求页。 |
| `LICENSE.txt` | OpenContracts 仓库根 LICENSE 全文原样复制（MIT；本包复制源为单文件，原目录无随文件 LICENSE/NOTICE）。 |

许可义务：本目录复制件与由其改成的文件按 MIT 保持来源归属（文件头声明）；
`annotations.js`/`annotations-worker.py` 的来源声明同步
`plugins/dsh-engine/PROVENANCE.md`（docs 包 P01-W13 节）。

关联登记（同包成员义务，未复制原文只取规则/字段参照）：
- A0371 来源线索 OpenContracts `config/urls.py:68`（AnnotationImagesView 路由）——
  原卡 Q4 仅来源线索；本包未复制该路由原文，授权入口形态参照 image_tools.py
  `*_with_permission` 系列。
- A0390 来源线索 OpenContracts `annotations/models.py:676`（StructuralAnnotationSet）——
  结构分层字段/解析器版本参照，存储落 docs 同库 `doc_annotations` 表（新写）。
