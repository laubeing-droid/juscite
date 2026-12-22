# XTLaw `office-pdf` Vendor Assets (`P03-W12` / `A0099`)

- 来源仓库：`XTLaw`（`1-关注/XTLaw/20261206_克隆/XTLaw/plugins/office-pdf`）
- 许可：
  - 仓库根目录 `LICENSE`：**AGPL-3.0**（已逐字节复制为本目录 `LICENSE.txt`）
  - 插件目录 `LICENSE`：**Apache-2.0**（原样保留为 `LICENSE`）
  - 第三方附随许可原样保留：`NOTICE`、`LICENSE-OFL.txt`（Noto Sans CJK SC 子集）、`LICENSE-pdfium.txt`、`LICENSE-harfbuzzjs.txt`、`LICENSE-pdfjs.txt`、`LICENSE-fluent-icons.txt`
- **禁止重标为 MIT 或其他宽许可**。
- 复制内容：完整自含浏览器 PDF 编辑器闭包（`editor/`、`document-kit/`、`view.js`、`auto-save-toggle.js`、`office-toolbar-navigation.js`、`reveal-quote.js`、`selection-quote.js`、`pdf-overrides.css`、`extension.json`、`provenance.json`、`README.md`）。
- 适配入口：`../pdf-client.js`（`mountPdf`、`registerPdfPage`），仅适配 `onSave`/`onExport`/`createWorker`/资源基准路径至本目录与 `docs` 二进制 CAS；DOCX 视图明确只读提示「完整编辑请用文书页」。
