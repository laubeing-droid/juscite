# 选区工具五件输出契约（docx_clause_fix）

本契约约束五件选区工具（rewrite / explain / plain / risk / compliance）的模型输出形状，
与文书侧结构结果卡渲染一一对应。分析时的选区快照（documentId、revision、选区文本、
选区锚）由客户端冻结并随请求携带；工具输出只允许描述"分析时选区"的内容，不得把后续
换选区的内容混入。

## 分析时选区约束（所有工具共用）

- 每次分析必须绑定一个选区快照：`{ documentId, revision, text, anchor }`。
- 分析产出只属于该快照。用户切换选区或文书升版后：
  - 结果卡保留但标记"选区/版本已变化"，**应用（写入）一律拒绝**，提示冲突后要求重新分析；
  - 不得把新选区的文字当作旧结果的目标写入原件。
- 选区读取失败（编辑器不可达/无选区态无法确认）时不得沿用旧快照：五件按钮隐藏或
  显示引导态，不携带旧文本发起新分析。
- 分析回合可中断：中断（用户取消或快照失配）后不得落任何写入。

## 五件输出契约

### 1. rewrite（改写）

```json
{
  "before": "<分析时选区原文，逐字照录>",
  "after": "<改写后文本>",
  "reason": "<一句话改写理由，说明改了什么、为什么>",
  "mode": "rewrite | simplify | formalize",
  "tone": "protective | balanced | permissive",
  "changesSummary": "<可选：要点列表，说明主要调整>"
}
```

- `before` 必须与请求携带的选区文本一致（以请求为准，模型不得凭记忆改写原文）。
- 应用（写入）走 docx_edit，以 `before→after` 写为独立原生修订（可拒绝恢复）；
  应用前必须重新核验选区快照与版本，冲突即拒绝写入。
- 改写不得引入请求之外的义务/期限变化；法律效果等强的取舍写进 `reason`。

### 2. explain（解释）

```json
{
  "text": "<对条款的通俗解释，2-6 句>",
  "comment": "<可落为精确批注的短句版本>",
  "keyObligations": ["<义务要点，可空>"],
  "risks": ["<风险要点，可空>"],
  "applicableActs": ["<适用的法条/法规，无来源依据则留空>"]
}
```

- `applicableActs` 只列请求上下文中给出或明确可查的依据；没有依据时留空数组，
  不得凭记忆补法条号。
- 「落批注」按钮由文书侧渲染；未接入批注回复接口前只展示不落批注。

### 3. plain（通俗化）

```json
{
  "text": "<白话版本，保持义务强度与期限，不删例外>"
}
```

- 只输出白话文本。简化不得弱化义务、删掉例外或期限；无法保持时在文本末尾以
  "（注意：…）"点明，不静默。

### 4. risk（法律风险）

```json
{
  "level": "green | yellow | orange | red",
  "findings": [
    { "name": "<风险名>", "description": "<说明>", "severity": "<严重度，建议非概率>", "mitigation": "<应对方案，可空>" }
  ],
  "summary": "<总评，可空>"
}
```

- 严重度/可能性字段是**建议性判断，不是统计概率**，输出措辞不得声称"概率/成功率"。
- 未点写入时不得对原件做任何修改（本工具无写入路径）。

### 5. compliance（合规检查）

```json
{
  "status": "compliant | partially_compliant | non_compliant | not_applicable | unknown",
  "items": [
    { "name": "<检查项>", "status": "compliant | partially_compliant | non_compliant | not_applicable | unknown", "reference": "<依据（用户提供或明确可查）>", "finding": "<结论说明>", "fix": "<整改建议，可空>" }
  ],
  "summary": "<总评，可空>"
}
```

- **中国法语境**：不使用任何美国法规默认清单（CCPA/GDPR 等仅作为显式指定的可选
  profile，用户点名才用，不得默认映射中国法）。
- 依据缺失的检查项一律 `unknown`，不得显示为 compliant；未提供法律版本/要求清单时
  在 `summary` 明说缺什么，不给"已合法"结论。

## 请求携带字段（客户端→模型）

- 通用：选区快照（见上）、工具名、文书标题。
- rewrite 额外：`mode`、`tone`、`instruction`（用户补充要求，可空）。
- compliance 额外：`profile`（用户指定的法规/标准清单，可空）。
- 风险/合规/解释/通俗化请求中明确声明"仅分析，不写原件"；改写请求声明"分析结果
  由用户显式应用，应用走 docx_edit 原生修订"。
