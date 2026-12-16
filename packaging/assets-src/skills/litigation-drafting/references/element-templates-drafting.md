# 诉讼文书起草方法资产（element-templates-drafting）

来源（MIT，20261206_克隆）：element-templatesHybridSystem
`backend/apps/documents/services/generation/outputs.py`（ComplaintOutput/DefenseOutput/
PartyInfo）、`backend/apps/documents/services/generation/prompts.py`（COMPLAINT_PROMPT/
DEFENSE_PROMPT 槽位）、`backend/apps/litigation_ai/chains/litigation_draft_chain.py`
（会话链步骤/输出契约/展示格式）、`backend/apps/documents/services/generation/
litigation_context_builder.py`（上下文选择与占位键）。本资产整理其字段与槽位方法供
现 Pi 起草使用；不复制 LLMService、不复制缓存/假 embedding/未实现 refining（A1023/A1299）。

## 一、输出 schema（结构化回合契约）

起诉状（complaint/counterclaim）与答辩状共用 PartyInfo：

```json
{
  "name": "litigation-complaint-draft-v1",
  "type": "object",
  "required": ["title", "parties", "litigation_request", "facts_and_reasons"],
  "properties": {
    "title": {"type": "string"},
    "parties": {"type": "array", "items": {
      "type": "object",
      "required": ["name", "role"],
      "properties": {
        "name": {"type": "string"},
        "role": {"type": "string", "description": "原告/被告/第三人"},
        "id_number": {"type": "string"},
        "address": {"type": "string"}
      }
    }},
    "litigation_request": {"type": "string"},
    "facts_and_reasons": {"type": "string"},
    "evidence_citations": {"type": "array", "items": {
      "type": "object",
      "required": ["evidence_item_id"],
      "properties": {
        "evidence_item_id": {"type": "string", "description": "选中材料 FID（来自 [证据#FID]）"},
        "revision": {"type": "string"},
        "pages": {"type": "array", "items": {"type": "integer"}},
        "quote": {"type": "string", "description": "原文字句，必须与材料索引回读一致"},
        "used_in": {"type": "string", "description": "用于说明引用位置（哪段诉请/事实）"},
        "purpose": {"type": "string", "description": "律师主张的证明目的——不是证据内容"}
      }
    }}
  }
}
```

答辩状（defense）：

```json
{
  "name": "litigation-defense-draft-v1",
  "type": "object",
  "required": ["title", "parties", "defense_opinion", "defense_reasons"],
  "properties": {
    "title": {"type": "string"},
    "parties": {"type": "array", "$ref": "同上 PartyInfo"},
    "defense_opinion": {"type": "string", "description": "答辩意见（概括立场）"},
    "defense_reasons": {"type": "string", "description": "答辩理由（逐项）"},
    "rebuttal_to_opponent_evidence": {"type": "array", "items": {"type": "string"}},
    "evidence_citations": {"type": "array", "items": {"$ref": "同上"}}
  }
}
```

原 outputs.py 还有 ExecutionRequestOutput（强制执行申请书的执行事项与利息参数）；
本包不落强制执行场景，字段留档供后续包取用。

## 二、Prompt 槽位（原 prompts.py 语义）

起诉状用户消息槽位：`案由 {cause_of_action}`、`原告 {plaintiff}`、`被告 {defendant}`、
`诉讼请求 {litigation_request}`、`事实与理由 {facts_and_reasons}`。
答辩状：`答辩意见 {defense_opinion}`、`答辩理由 {defense_reasons}`。
系统角色：专业诉讼律师助手；只生成文书可变内容，不改写当事人身份信息、审理机构、
签名盖章等固定块（原 chain system 模板）。

原会话链（litigation_draft_chain）的消息结构：系统（角色+输出契约：只输出一个 JSON，
含 schema 全文）+ 用户（案件名称/案由 + 系统生成的当事人/审理机构/签名固定块 + 诉讼
目标 + 证据摘要）。展示格式（display）：起诉状=诉讼请求+事实与理由两段；答辩状=答辩
意见+答辩理由+质证/反驳要点。

## 三、上下文选择（原 litigation_context_builder 语义）

- 当事人取当前案件当事人档案（原告/被告按角色），无该角色时原版写「未指定」；
  现接法：未确认主体原样标缺【待核实】，不猜原告/被告（A0726）。
- 起诉状占位键：PLAINTIFF/DEFENDANT/CAUSE_OF_ACTION/DATE/COMPLAINT_PARTY/COURT/
  COMPLAINT_SIGNATURE + VARIABLE_LITIGATION_REQUEST/VARIABLE_FACTS_AND_REASONS。
- 答辩状占位键：同上加 RESPONDENT/DEFENSE_PARTY/DEFENSE_SIGNATURE +
  VARIABLE_DEFENSE_OPINION/VARIABLE_DEFENSE_REASONS。
- 多行文本段落化：原 `convert_to_paragraphs` 把换行归一后交给模板可变区。

## 四、原实现缺口与律师尺度（必须按此修正，不照抄原默认值）

1. **弃用默认立场**：原 context builder 缺输入时写 `litigation_request="请求依法判决"`、
   `defense_opinion="不同意原告的诉讼请求"`、`facts_and_reasons="事实与理由待补充"`——
   这是编造诉请/立场。现接法：未确认字段标【待核实】并列入 missing，缺事实提示缺口
   不编案情/诉请（A1023）。同案同输入可产出起诉/答辩两版 schema，由律师改立场。
2. **证据引用必须回读**：模型只能引用选择范围内材料的 FID/revision/页码；引用不在
   选择范围或回读文本不符 → 拒采纳该引用（A1299）。digest/摘要只作目录；引文回读
   workspace 材料索引（FTS/块上下文）取完整位置（page/bbox/quote）。
3. **同名不同 FID 各自定位**：证据编号用 FID 而非材料名；两个同名材料是两个证据位。
   跨案材料（case_id 不符）不能进入选择或引用（A1299）。
4. **证明目的≠证据内容**：purpose 由律师主张填写，正文引用区分「材料记载」与
   「我方目的」；当事人自述不得输出成法院已查明（K0265：材料载明仅标据材料）。
5. **模板版与全文版同链**：最终写现模板/原件版本（templateId+version 贯穿 worker
   渲染；用户模板与同案由内置模板同时存在必须用用户模板）；DOCX 只走现 Office 模板
   与 native 修订，不接受红字不算修订的替代品（U0030 核对项）。
6. **结构错误才允许修复重试**：schema 坏回复可有限修复（≤3 次、只带具名结构修复
   反馈）；网络/账号/取消按现 Pi 错误与 usage 处理，不循环同一失败请求，取消不晚写
   版本，模型不可用无伪草稿，真实 usage 只一次归本回合。
7. **未知法律依据显示未验证**：schema 解析通过不等于合法；文中法条引用未经验证须标
   待核，不作现行法结论。

## 五、事实边界（K0265 随包核对）

- 原材料/当事人陈述/裁判认定/律师判断四类分开保存（同 drafting-run 来源字段）；
- 两份矛盾材料并列引文，不擅自取舍；
- 来源已载事实无需让用户重复填表；缺失处明确待核。
