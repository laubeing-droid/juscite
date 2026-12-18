# upstream/legal-reasoning — legal-reasoning 法律意见书组稿原件（P03-W14）来源登记

| 来源仓库 | 许可 | 取材方式 | 落点 |
|---|---|---|---|
| legal-reasoning（20261206_克隆 `<local>/1.法律工作区\竞品情报工作区\产品\juscite线\2-观察\legal-reasoning\20261206_克隆\legal-reasoning`） | 无许可文件（未授予复制权；照搬须自有授权或另获授权） | 复制原件后适配 | `legal_opinion.py` |

## 明细

- 原件：`backend/app/services/legal_opinion.py`（182 行，仅标准库；无 FastAPI/数据库/模型调用）。
  复制时逐字节照搬，`cmp` 实测 IDENTICAL；随后按施工单 A1220 做适配：
  - 追加 `generate_legal_report(case_context=, confirmed_inputs=, template=)`（纯 JSON 输入输出）：
    对应原 `backend/app/main.py:2046` `generate_legal_report` 的已核输入筛选语义——未显式确认
    （`confirmed=true` 或 status 属白名单）的条目、缺已确认法源的争点、缺已确认分析的争点
    均不纳入正文，改为在 `gaps` 与正文附录「缺口清单」明示；`legal_verified` 恒为 `false`，
    不把标题齐全说成法律已核。
  - 去掉 PostgreSQL/FastAPI/多模型网关依赖后，原组稿函数族（`normalize_legal_text`、
    `_formal_items`、`_formal_analyses`、`build_formal_legal_opinion`、`inspect_legal_opinion`）
    保持原样未改。
- 许可义务：来源仓库无许可文件＝未授予复制权——对外分发前须自有授权或另获授权；本目录
  不得标成 MIT 或其他宽许可（`plugins/dsh-engine/PROVENANCE.md` 本包节同记）。按集中令，
  改过的原文件不加文件头来源声明。
- 消费面：`plugins/dsh-engine/cases/analysis-worker.py` 的 `render-opinion` 命令；由
  `plugins/dsh-engine/cases/case-analysis.js` 的 `createCaseAnalysisService().renderOpinion`
  经受管 Python 调用，结果落 docs 文书。

- P02-W58（R006）追加：同文件追加阅卷组稿/排版检查 `detect_review_pending_checks` /
  `build_case_review_draft` / `inspect_case_review_draft`（事实/主张/争议/待核分列；缺日期、
  冲突金额、无原文法条一律留待核），并给 `generate_legal_report` 的 quality 增标注
  `score_kind='formatting_only'` + `legal_source_issues`（原质量分仅排版分，不吞法源缺口）。
  消费面：`plugins/dsh-engine/cases/analysis-worker.py` 的 `render-opinion` / `review-draft`；
  由 `plugins/dsh-engine/cases/case-analysis.js` 的 `composeReviewDraft`/`persistDraft` 经
  受管 Python 与 docs `case-review/draft` 落现 docs 唯一正文库。原件 182 行未改。

- P04-W06 追加：`legal_reasoning/`（`__init__.py`、`errors.py`、`schemas.py`、`validator.py`、
  `frameworks/__init__.py`、`frameworks/base.py`、`frameworks/contract_breach_v1.py`）逐字节
  复制自 `补读源码/legal-reasoning纯算法原件/original/services/legal_reasoning`（legal-reasoning
  `backend/app/services/legal_reasoning` 原件；无许可文件 NONE，不设 LICENSE.txt）。
  仅按施工单做列明适配：`schemas.py` 的 `ReasoningInputFact.id` / `ReasoningFactReference.fact_id` /
  `AnalysisFactLinkContext.fact_id` int→稳定字符串 FID，`content_hash`/`fact_content_hash`
  64 位哈希约束改为 `fact_revision` 引用（1..120 字）；`validator.py` 对应签名集合同样
  改为 `set[str]` / `dict[str, ReasoningFactReference]` 并比较 `fact_revision`；原校验算法不变。
  `errors.py`/`frameworks/base.py`/`frameworks/contract_breach_v1.py` 与原件逐字节一致；
  不实例化默认 fake provider，不复制 SQLAlchemy/FastAPI models。消费面：
  `plugins/dsh-engine/cases/analysis-worker.py` 的 JSONL `validate` / `filter_claims` op；
  `filter_candidate_by_claims` 按 `claim_integration.py` 逐段转写在同一 worker 内（不引入
  SkillRuntime/第二模型）。随包离线 pydantic 闭包与四 wheel 登记见
  `packaging/assets-src/office-runtime/addons/legal-reasoning/SOURCE.md`。
