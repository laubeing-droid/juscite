# SOURCE — legal_research/references/doc-bridge 资产来源登记（P02-W06，2026-12-09）

- 来源仓库：`doc-bridge`（本地取证副本：
  `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/doc-bridge/20261206_克隆/doc-bridge`，只读）。
- 许可：仓库根 LICENSE 实为 **AGPL-3.0**（GNU Affero General Public License v3，
  2026-12-09 实读原文），NOTICE 明示 AGPL-3.0-only。P02-W06 施工单第二节许可表
  写「MIT」与实读不符——按记录卡「动工前核实际许可证、NOTICE」义务以实读为准，
  本登记照实记 AGPL-3.0；**不得把这些文件标成 MIT 或其他宽许可**。对外分发或
  联网提供服务须按 AGPL-3.0 公开相应源码或另获作者授权（施工单第二节来源声明）。
- 复制件（逐字节等值，`cmp` 实测 2026-12-09）：
  - `similar-cases-report-docx.md` ← 原路径
    `plugins/legal-research/legal-research/references/similar-cases-report-docx.md`
  - `similar-cases-report-example.md` ← 原路径
    `plugins/legal-research/legal-research/references/similar-cases-report-example.md`
  - `LICENSE.txt` ← 仓库根 `LICENSE` 全文（原 references/ 目录无 LICENSE 原件，
    按施工单许可证义务第 1 条复制仓库根 LICENSE 为 LICENSE.txt）；
    `NOTICE` ← 仓库根 `NOTICE` 原样（doc-bridge=Lexora 修改版声明）。
- 改了什么：两件 md **原文照搬、零改动**（复制后实读确认原文无「强制重复询问」
  段落；「未明确要求不出也不主动询问」的使用纪律落在本包
  `legal_document_formatting/scripts/docx_worker.py` 的 doc-bridge-report profile 说明与
  调用方（未请求 DOCX 不主动制造产物），不落在本目录文本）。
- 用途：类案检索报告 DOCX 公文版式 reference（A0400）；版式数值由
  `docx_worker.py` PROFILES `doc-bridge-report` 档 1:1 落地（页边距 3.7/3.5/2.8/2.6cm、
  标题方正小标宋简体二号 22pt 居中、一级黑体三号 16pt 顶格、二级楷体_GB2312
  三号缩进 2 字、正文仿宋_GB2312 三号固定行距 28pt、原文摘引楷体缩进、表格
  0.5 磅细线、页码「— 1 —」宋体四号）。
