# upstream/upstream-doc-tools — upstream-doc-tools 事实核验新鲜度路由纯函数原件（P05-W06 / A0724）来源登记

| 来源仓库 | 许可 | 取材方式 | 落点 |
|---|---|---|---|
| upstream-doc-tools（20261206_克隆 `<local>/1.法律工作区\竞品情报工作区\产品\juscite线\1-关注\upstream-doc-tools\20261206_克隆\upstream-doc-tools`，apps/desktop-upstream-doc-tools/upstream-doc-tools@src/loop） | PolyForm-Noncommercial-1.0.0（只许非商业使用；用于经营性产品须另获授权） | 取复制原件（TS→ESM 转写：仅剥离类型标注，逻辑/注释逐行同源——源件为 .ts，宿主 node22 不能 import） | `fact-verification.mjs`（原 `fact-verification.ts` 356 行全量转写）、`legal-research-workflow.mjs`（原 `legal-research-workflow.ts` 156 行全量转写）；`LICENSE.txt`＝来源仓库根 LICENSE 全文（原目录无 LICENSE 文件，许可证义务第 1 条） |

## 明细

- 导出面按施工单收窄：`fact-verification.mjs` 只挂 `requiresFreshWebSearch` / `requiresWebSearch` / `buildWebSearchQuery` 三导出（legal 研究任务前置新鲜度路由）；其余函数（factVerificationContract / factVerificationInstruction / factVerificationProgress / validateFactVerificationLedger / normalizedEvidenceUrls / normalizeHttpUrl 及内部 helper、`FACT_VERIFICATION_FINALIZE_TOOL_NAME` 常量）保留原文不挂导出。
- not_adopted：原 140–143 行『配置了法律主源（元典/北大法宝）时不再强制 web 交叉核验』分支＝「配置商业源即免法律核验」——不采用（regex 命中不是新鲜度证明；商业源配置不免除法律核验），原样保留备读、原注释随迁并标 not_adopted，不挂入口不删除。
- 不迁原仓 AgentLoop；`legal-research-workflow.mjs` 仅保完整源依赖备读（含全部原文导出），不在 legal 研究链挂模型提示注入入口。
- 许可义务：PolyForm-Noncommercial-1.0.0 只许非商业使用，用于经营性产品须另获授权；本目录不得标成 MIT 或其他宽许可（plugins/dsh-engine/PROVENANCE.md 本包节同记）。

## 消费面

- `plugins/dsh-engine/legal/research.js`（P05-W06 本包）：`requiresWebSearch` 作 legal_consult 网络路前置路由（只传可信用户任务文本；显式不联网/专用源优先=原文 optsOut/dedicatedSource 分支原语义）；`buildWebSearchQuery` 作网络路查询构造（240 字上限锚点提取）。
- 普通 Pi 聊天不因本 helper 存在宣称全局强制联网：采纳范围=用户启动的 legal 研究任务（legal_consult / legal_research_start）。

## P05-W62 补充取材

- 同克隆 c3b0dc6c536825f099d984b2ab13db308f9e38dc，apps/desktop-upstream-doc-tools/src/main/pkulaw-auth-manager.ts → shell-source/src/main/remote-window.ts、legal/client/pkulaw-claim.js。pkulaw-auto-claim.ts → legal/client/pkulaw-auto-claim.js、legal/source-settings.js。
- 本目录现有 LICENSE.txt 保留原始根许可全文及 Required Notice。W62 文件仅供本地非商业候选，沿同一许可边界。
