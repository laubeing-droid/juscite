# 来源登记（P03-W07 选区工具五件）

- 来源仓库：`ms-word-addin`（Apache-2.0；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/2-观察/ms-word-addin/20261206_克隆/ms-word-addin/`，Apache-2.0 许可文本随来源目录在档）
- 来源版本：20261206_克隆（HEAD 同目录在档；主审集中令：逐件登记在 `plugins/dsh-engine/PROVENANCE.md` 本包节）
- 原路径：`src/features/tools/SelectionTools.tsx`（TOOLS 五件与交互规则）、`RewriteTool.tsx`、`ExplainTool.tsx`、`PlainEnglishTool.tsx`、`RiskTool.tsx`、`ComplianceTool.tsx`（五种结果形状与 DTO 字段）
- 目标路径：`packaging/assets-src/skills/docx_clause_fix/references/selection-tools.md`（本文件描述的契约文档）；客户端实现在 `plugins/dsh-engine/docs/client/docs-client.js`（Word.run/Office.js 换 OnlyOffice 原生 API，登记见 PROVENANCE.md）
- 改了什么：把五工具的结果 DTO 与「分析时选区」交互规则改写为本目录契约文档（模型输出与结果卡渲染对齐用）；US 默认法规清单不搬（卡已判：源美国法规保留为可选 profile，不默认映射中国法）；风险严重度/可能性标建议非统计概率；依据缺失标 unknown。
- 许可：Apache-2.0（本目录 LICENSE.txt = ms-word-addin 仓库根 LICENSE 全文）

## P02-W04 追加登记

- 新增文件：`references/counterparty-reply.md`。
- 来源：`ms-word-addin src/features/review/counter.ts`（Apache-2.0，20261206 克隆，原 `draftCounterReply` prompt 与流断保草稿行为）；原文件未复制头部声明，方法资产内注明来源与边界（原 `positionsSummary` 只含 standard+dealBreaker、无完整 fallback ladder，不声称 grounded）。
- 程序实现：`plugins/dsh-engine/docs/drafting.js` 的 `createCounterReplyService`；客户端卡 `renderCounterReplyCard` 在 `plugins/dsh-engine/docs/client/docs-client.js`。
- 许可：Apache-2.0（沿用本目录 LICENSE.txt 与根 NOTICE 记载）。
