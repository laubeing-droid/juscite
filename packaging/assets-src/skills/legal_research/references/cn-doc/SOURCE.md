# SOURCE — legal_research/references/cn-doc 资产来源登记（P05-W17，2026-12-16）

- 来源仓库：`juscite-cn-doc-261205-v0.3.17`（本地取证副本只读：
  `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/cn-doc/juscite-cn-doc-261205-v0.3.17`）。
- 许可：仓库根与 `source/` 目录均实读未见 LICENSE / NOTICE 等许可文件（未授予复制权）。
  按施工单第二节「取复制原件」及业主 2026-12-08 取材方式照搬；对外发布前由业主掌握。
  本目录 `LICENSE.txt` 如实记录无许可文件、无全文可复制，不把本目录文件标成 MIT 或其他宽许可。
- 复制件（复制后按施工单只改工具名与私有后端调用段；不加密来源文件头，登记集中在本文件与
  `plugins/dsh-engine/PROVENANCE.md` P05-W17 节）：
  - `fact_search.md` ← 原路径
    `source/{%USERPROFILE}/.legalclaw/skills/fact_search/SKILL.md`
    （原件 sha256 `f985c25b070bbad1cf96d02930ce4140e3830c9669c7680b43d4a9fe032d6a8c`，328 行整份复制）
    改了什么：私有 `factorSearchCommon` MCP 后端 `articleRetrieve/articleRank/articlePersist/articleGetByEsIds`
    未接入，不假调用；改为现真实入口 `research_run` 法条阶段（`runFactSearchStage`，底层现 mirror/WJBS
    `/api/juscite-legal/laws/search` + `/laws/documents` 确定性筛选）+ legal 组 A0299 `article-lookup`
    （未接时只用本地 mirror 并具名标注）+ research-run 返回 jobId 的 `saveDeliveryCardPage` 分页卡片；
    工具名以现 `tools/list` 为准；阶段/交付/效力/决策规则原文保留（仅替换工具名与调用示例）。
  - `case-retriever.md` ← 原路径
    `source/{%USERPROFILE}/.legalclaw/skills/case-retriever/SKILL.md`
    （原件 sha256 `fcbcf314a8e99545cc334e6fac9e4dce521cc803ea265c6f623b485d30eef535`，202 行整份复制；注：原件 22041 字节）
    改了什么：工具名改为现 MCP 工具目录（`conceptSearch/searchMilvus/countPhrase/expandTerms/evaluateCases/
    getCaseDetails/saveResults`）与 `research_run` 类案阶段（`runCaseRetrievalStage`）；原本地
    `.case-retriever/<id>/candidates|final|saved.json` 三文件改为同 research-record 的 candidates/final/saved
    三阶段视图；ShowCard 改为 research-run 返回 jobId 分页卡片；缺失通道记不可用、不用返回 len 冒总数；
    原检索策略/台账/扩量预算与不足停条件原文保留。
- 用途：`packaging/assets-src/skills/legal_research/SKILL.md` 检索章节引用的法条四步交付与类案编排
  方法资产；服务端执行逻辑见 `plugins/dsh-engine/workspace/research.js` 的 `runFactSearchStage` /
  `runCaseRetrievalStage`（本包实现，来源登记见 PROVENANCE.md P05-W17 节）。
- 未复制：原仓其它 skill 资产与 `_skillhub_meta.json`；来源卡片提到的 doc-bridge / mike 仅引用未复制
  （mike `documents.textSearch.ts` MIT 仅作覆盖度形状参考，见 PROVENANCE.md）。
