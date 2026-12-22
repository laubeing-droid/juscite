# P01-W16 esign 上游签署准备原件

- 来源仓库：`esign`（`2-观察/esign/20261206_克隆/esign`）
- 许可：**AGPL-3.0**（根目录 `LICENSE` 已逐字节复制为同目录 `LICENSE.txt`；不得标为 MIT 或其他宽许可）。
- 随附文件：
  - `PdfTools.jsx`：来自 `apps/esign/src/components/pdf/PdfTools.jsx`（原样保留）
  - `PageReorderModal.jsx`：来自 `apps/esign/src/components/pdf/PageReorderModal.jsx`（原样保留）
  - `DownloadPdfZip.jsx`：来自 `apps/esign/src/primitives/DownloadPdfZip.jsx`（原样保留）
  - `pdf-widgets.js`：从 `apps/esign/src/constant/Utils.js`（`handleRemoveWidgets` / `reorderPdfPages` / `deletePdfPage`）摘取适配的纯函数与重入安全弹层状态机、批量下载组包规划器（错误显式上抛，不吞异常）。
- 未随附 `Utils.js` 全量（168 KB 含无关 Parse/UI/i18n 依赖）。
