# 合同起草参考方法：三观四步法（contract-method 方法资产）

> 来源：`contract-method src-tauri/src/contract_draft/generate.rs`（PolyForm-Noncommercial-1.0.0，20261206 克隆；见本目录 SOURCE.md 与 `plugins/dsh-engine/PROVENANCE.md` 的 P02-W04 节）。本文件由原始三 prompt（plan / draft / revise）与 `db/contract_drafts.rs`、`db/contract_preferences.rs` 的版本/偏好元数据整理为方法资产；法域与措辞适用性须由律师核对，不声称已由程序强制法律正确。
> 程序入口：`plugins/dsh-engine/docs/drafting.js`（`planContract` / `collectFacts` / `generateContract` / `reviseDraft` / 偏好与历史路由）。

## 四步循环

1. **三观分析判类型**：先不写正文，从主体观（各方法律地位与利益诉求）、行为观（交易法律性质）、客体观（标的物或权利特征）判定合同类型，并写清交易本质一句话。
2. **结构大纲 + 引导式采集 + 关键追问**：按「三点一线法」拟结构骨架（合同首部 / 交易结构条款 / 配套条款）；按「当事人 → 标的 → 核心条款 → 附属条款」列出必填/建议信息；影响合同走向的不确定点单独列为澄清问题，用户在补充回答后再生成草案。用户未答之处保留 `____` 与待核实，不编造。
3. **三点一线生成草案**：首部（标题、主体、鉴于）→ 交易结构（定义、标的、价款与支付、履行、权利义义、陈述保证）→ 配套条款（违约、变更解除、争议解决、不可抗力、保密、通知、其他）→ 签署与附件。立场化（甲方/乙方/中立）贯穿条款设计与 `key_clauses` 理由；不得写入违法无效或违反强制性规定内容。缺项用 `____` 占位并列 `assumptions` / `missing_info`，程序会检查 `____` 与 `missing_info` 不一致时具名失败。
4. **多轮修订**：只按本轮 `feedback` 改动，未要求改的条款保持稳定、编号一致；输出 `change_summary` 逐条说明；版本写沿 docs canonical `documents/doc_versions` CAS，两窗口基同 revision 仅一项成功、另一项 409 保输入；`basedOn`/`purpose`/`summary` 持久可回看；终稿必须由用户显式确认且版本属于该文档，后续修订撤终稿标记。

## 原三 prompt（整理）

### plan（步骤 1–3）

- 立场块：我方代表立场（甲方/乙方/中立平衡）+ 用户提示的合同类型（仅供参考，以三观分析为准）+ 已知当事人（不自行编造主体信息）。
- 要求：只输出一个 JSON（不要 markdown 代码块），不输出合同正文，只做类型判定 + 结构骨架 + 采集清单；不臆造法律依据，不确定标「待核实」。
- 字段：`contract_type`、`transaction_essence`、`structure_outline[]`、`required_info[{field, why, example, required}]`、`clarifying_questions[]`、`notes`。

### draft（步骤 4）

- 立场块 + 三点一线法结构（首部 / 交易结构 / 配套条款 / 签署与附件）。
- 要求：完整可用合同全文；立场化但不得违法无效；若随附「我已确认的起草偏好」（仅本次所选合同类型精确适用），在不违反强制性规定前提下取舍条款，并在 `key_clauses[].rationale` 注明「据用户偏好」，偏好不得降低违法/无效风险；未提供的主体/金额/日期/地址一律 `____` 并在 `assumptions`/`missing_info` 列出；口语准确映射法律术语；按合同类型差异化风险提示。
- 字段：`contract_type`、`contract_name`、`draft_md`、`key_clauses[{clause, rationale}]`、`risks[]`、`assumptions[]`、`missing_info[]`。

### revise（多轮修订）

- 立场块 + 只按本轮修订要求改动、保持结构与编号一致、缺项 `____` 占位不编造、偏好不降低强制性规定风险。
- 字段：`draft_md`、`change_summary`（逐条说明改了什么/为何改/是否影响对方利益）、`key_clauses[{clause, rationale}]`、`risks[]`。

## 版本与偏好元数据（原 crate → 现 host 映射）

- 原 `contract_drafts` / `contract_draft_versions` 的多写无事务版本操作，按本包固定决定改为同事务 CAS：正文只存现 docs canonical `documents`/`doc_versions`；版本元数据（`document_id`、`revision`、`version_no`、`source`、`based_on_version`、`purpose`、`change_summary`、`is_final`）存同库 `doc_contract_drafts` / `doc_contract_draft_versions`，不建第二份 `draft_md` 正文库。原大量 `#[serde(default)]` 全空 JSON 不再算生成完成（`draft_md` 或 plan 必要字段为空即具名失败）。
- 原 `contract_preferences`（`contract_type`、`topic`、`preference`、`source`）映射同库 `doc_contract_preferences`；仅按所选合同类型**精确相等**注入，不做 substring 模糊匹配，避免「租赁」偏好误入「融资租赁」；删除偏好不改旧成品。
- 已知值来源可回看：采集回答存入 `doc_contract_plans.answers_json`（`field`/`value`/`source=lawyer_answer`），并随版本 `meta_json` 记录 `known_values` 与 `applied_preferences`。

## 边界（如实声明）

- 模型输出结构化成功不等于法律正确；程序不评价条款法律效果，须律师核。
- 原 `generate.rs` 的 `extract_json_object` 去 `<think>` / fence / 首尾 `{}` 行为保留于宿主解析；解析失败具名 `invalid_model_json` 并保留诊断（含 threadId/turnId 与原始片段摘要）。
- 忽略长度的 80k 截断（原 Gen 端上下文）未搬；长材料超限应按来源范围分批，本实现不擅自截断后伪称完整。
