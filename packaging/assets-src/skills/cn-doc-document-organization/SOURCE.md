# SOURCE — cn-doc-document-organization 资产目录来源登记

## scripts/（P01-W15 复制后适配，2026-12-19）

- 来源仓库：`juscite-cn-doc-261205-v0.3.17`（本地取证副本：
  `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/cn-doc/juscite-cn-doc-261205-v0.3.17`，只读）。
- 许可：**无许可文件（未授予复制权，NONE）**——原仓库根与被复制目录均无 LICENSE/NOTICE/AUTHOR
  原件可迁（实查：仓库根仅 00-交付说明.md、00-施工记录.md、FINDINGS-侦察报告.md、
  INVENTORY-哈希清单.tsv、carved、payload_decompressed.bin、pristine-tree-snapshot、source），
  故本目录不设 LICENSE.txt（无许可文本可复制），**不标任何宽许可**；照搬须自有授权或另获授权，
  对外发布前授权归业主（施工单第二节：NONE）。
- 原文件（`source/{%USERPROFILE}/.legalclaw/skills/document-organization/scripts/` 整目录复制）：
  - `organize_document.py`（原 794 行）、`pdf_to_images.py`、`ppt_to_images.py`、
    `split_long_image.py`、`video_to_image.py`、`requirements.txt`（原样保留，不改）。
- 取材方式：照搬后按施工单第三节局部修正（原文件不加文件头来源声明，集中登记于本文件）。
- 改了什么：
  1. 来源 ID：原 `_source_id(path)` 路径哈希 → 当前资源 ID+revision（`sourceFid`+`revision`；
     缺省 `src-<sha1(相对路径)[:12]>` + 文件 sha256；可用 `--sources-meta` 传入当前资源 ID/revision）；
     转换目录、records、`manifest.sources`、`pageMapping` 均逐源带 `sourceFid`/`revision` 回链；
     `conversion.json` 按 revision+输出文件存在判定 resume；
  2. 页/帧二元序排序：records 保留原文件 `page_index`（每张转换图对应原页/帧序）与
     `long_segment_index`（长图分段序），按 `(source_relative, page_index, long_segment_index)` 排序，
     不再沿每张图重置的 page_index 交错（2 页各切 2 段 → 严格 p1s1,p1s2,p2s1,p2s2）；
  3. `_build_docx`：图片嵌入失败占位同时写回 `manifest.errors`（`image_embed_failed`）并置 `partial`；
     总表 6 列（组序/组名/图片数/材料页/物理页/备注）——目录页码解释为材料编页（1..image_count 连续）
     并给实际物理页映射（`summaryPages`/`summaryRowPages`/`pageMapping`/每页 `physical_page`）；
     表头 `tblHeader` 跨页重复、行 `cantSplit`、固定 `tblGrid` 列宽；图高上限 23.6cm 保证
     「组名+首图」同页（LibreOffice 实测一页一图）；
  4. 分类拒完成：缺失 required 分类 / 未知 source 写 `manifest.errors`（`classification_incomplete`/
     `classification_unknown`）并置 `partial`、不产最终 DOCX；`--prepare-only` 遇错同样 `partial`；
     律师可对子目录/文件名/内容项改组（classification JSON 全源可覆盖）；
  5. 同名不同目录：转换目的目录含相对父目录 + `sourceFid-revision`，互不覆盖；`_scan` 排除规则修正
     （产物父目录若为源根祖先，只排除产物文件本身，支持输入与产物同在 exportsDir 下）；
  6. 缺后端具名 partial、不新装 PowerPoint：`ppt_to_images.py` 原 COM 后端保持（缺 pywin32 时
     success=false 具名）；`pdf_to_images.py` 依次尝试随包 pymupdf(fitz，py311 站台) 与现 Office runtime
     自带 pypdfium2，缺两者具名失败；`video_to_image.py` 补原缺失的 `_image_complete` 并在有 py311
     站台时导入 cv2/numpy，缺后端具名失败；`organize_document.py` 增加同目录 `sys.path` 导入与随包站台
     路径探测（不改业务）；
  7. `organize_document.py main()` 输出改单行 JSON（经 skill_runner/document_skill_execute 同 worker
     通道回传）；新增可选 `--sources-meta`、`--manifest`；`.document_work` 与输出约定保持。
- 依赖：原 `requirements.txt`（pymupdf/Pillow/python-docx/opencv-python/pywin32）原样保留；运行时不新增安装
  （随包 Office runtime 已有 Pillow/python-docx/pypdfium2；py311 站台按需提供 pymupdf/opencv；PowerPoint COM
  仅用户已有 Office 可选）。按 P13-W08 软前置采用「基本脚本直接吃用户选定本地原件」路线，未接 workspace
  已转页缓存复用。

插件侧同包登记见 `plugins/dsh-engine/PROVENANCE.md`「docs 包 P01-W15」节。
