# SOURCE — upstream/doc-worker/main/services/documentFormat（P02-W06，2026-12-09）

- 来源仓库：`juscite-doc-worker-261205-v1.3.7`（本地取证副本：
  `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/doc-worker/juscite-doc-worker-261205-v1.3.7`，只读）。
- 许可：**无许可文件（未授予复制权，NONE）**——仓库根与被复制目录均无
  LICENSE/NOTICE/AUTHOR 原件可迁（2026-12-09 实查仓库根仅 00-交付说明.md、
  00-施工记录.md、FINDINGS-侦察报告.md、INVENTORY-哈希清单.tsv、
  pristine-tree-snapshot、source、凭据登记-内部.txt），故本目录不设 LICENSE.txt
  （无许可文本可复制），**不标任何宽许可**；对外发布前的授权掌握归业主
  （P02-W06 施工单第二节：NONE＝照搬须自有授权或另获授权）。
- 复制口径：完整复制原相对路径 `out-tests/main/services/documentFormat/` 下
  **九个 .shared.js 纯核模块＋各自原 node:test 测试**（18 件，`cmp` 逐字节等值
  2026-12-09 实测）；不搬 Electron/Drizzle 组合根（documentFormatService.js /
  docConversion / pdfExportService / pdfFontVerification / signatureBlock 等
  main 进程组合根文件不复制）：
  docxAudit / docxFontDefaults / docxNormalize / docxPackage / docxPseudoClean /
  docxRender / docxZeroChange / formatProfiles / referenceProfile（.shared.js +
  .shared.test.js 各九件）。
- 外部依赖面（原样保引，不在本目录改）：`adm-zip`、`@xmldom/xmldom`（九模块
  本体）；测试另用 `mammoth`、`docx`、`node:test`。运行这些测试需在 docs 插件
  可解析到上述依赖的环境。
- 改了什么：18 件**原文照搬、零改动**。格式检查/归一的对外接线（Python worker
  子命令 format-audit / format-normalize）在
  `packaging/assets-src/skills/legal_document_formatting/scripts/docx_worker.py`
  按等价规则就近移植实现（P02-W06 施工单第三节「Python 侧调用走共享 pure worker
  或移植等价规则，按同函数就近实现」），不在本目录包组合根。
- 零改动断言原件：`docxZeroChange.shared.js` `assertTextZeroChange(originalText,
  copyText, applied)`（原件 :39）——流式差异对齐，副本与原件任意差异点必须由
  清单项 before 就地解释；探针零改动断言直接 import 本件原件执行。
