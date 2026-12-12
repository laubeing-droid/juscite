---
name: docx_clause_fix
description: 对 DOCX 文书做选区改写/解释/通俗化/风险/合规五件分析与条款修复。绑定分析时选区快照，改写走 docx_edit 写为独立原生修订，风险/合规只分析不写原件；中国法语境，依据缺失标 unknown 不给"已合法"。输入输出契约见 references/selection-tools.md。
---

# 条款修复与选区五件（docx_clause_fix）

本技能用于**选区改写/解释/通俗化/风险/合规五件**与**条款修复**两类文书工作：

1. 律师在文书中选中一段条款后，五件工具产出结构化结果（结果卡渲染，见下）。
2. 条款修复按审查/提案链定位条款原文，改写以 Word 原生修订写入（可拒绝恢复）。

## 输入输出契约（必读）

五件工具的输出形状、分析时选区约束、写入规则全部见
[references/selection-tools.md](references/selection-tools.md)。要点：

- 每次分析绑定一个选区快照（documentId/revision/text/anchor）；选区或版本变化后
  旧结果只展示、不得应用。
- rewrite 输出 `{before, after, reason, mode, tone}`；应用必须由用户显式点击，走
  docx_edit 以 `before→after` 写为独立修订。
- explain `{text, comment}`；plain `{text}`；risk `{level, findings[]}`；
  compliance `{status, items[]}`。
- 未经用户点击写入，风险/合规/解释/通俗化一律不改正件字节。
- 法律依据缺失的结论一律标 unknown，不得显示"已合法"；未提供来源的法条不补。

## 六阶段方法

条款修复按六阶段推进（来源：ms-word-addin agentic clause fix 五阶段 + approval gate，落为本方法参考；经现文书 Pi 执行）：

1. **plan（计划）**：读本原件 ID/版本、精确条款原文、客户立场与尺度、完整 playbook 快照，产出修复计划（改什么、为什么、不动什么）。
2. **draft（起草）**：按计划起草替换文本；只对目标条款起草，不重写无关内容。
3. **validate（逐字核）**：起草稿对照原文逐字核来源——引用必须在原件中逐字可定位（context 冻结），缺字段/找不到来源的回 draft 或具名失败。
4. **repair（修补）**：对 validate 暴露的缺口做必要修补（补依据、补上下文锚），修补后重走 validate。
5. **critique（独立复核）**：独立风险复核——不重起第二个模型核，只基于同回合上下文复核替换是否引入新风险。
6. **gate（批准门）**：产出待律师决定的结果卡。**approval gate 在 Host 侧**：只有用户显式确认才写；服务端五阶段是方法标签，Host 只认真实读写结果（docx_edit 返回的 changeIds/revision），不把 UI 阶段标签当六阶段均跑完。

### 输出契约（ClauseFixRequest / ClauseFixOutcome）

```json
ClauseFixRequest  { "documentId": "", "revision": 1, "clause": "逐字条款原文", "context": {"contextBefore": "", "contextAfter": ""}, "stance": "", "depth": "", "playbookSnapshot": {} }
ClauseFixOutcome  { "status": "proposed | no_change_needed | failed", "before": "逐字原文", "after": "替换文本", "reason": "依据与后果", "sourceRevision": 1, "stages": ["plan","draft","validate","repair","critique","gate"] }
```

### noChangeNeeded 必须保原文

已有条款达标、模型判 `no_change_needed` 时：`status="no_change_needed"` 且 **`after === before`（强制保原文）**，不调用 docx_edit；即使模型返回了改文，Host 也拒绝应用并保原文。真正需改的，outcome 必须带完整 `before/after/reason` 且 `sourceRevision` 与读取时版本一致；`status="proposed"` 也只是提案，按选区改写同款规则由用户显式点击后经 docx_edit 写独立修订。

### 取消与失败

- 律师中途取消：立即停止后续阶段，**不落任何文件**（已产生草稿保留为本地草稿，不写原件）。
- 阶段失败：保留已产生的 draft 与具体缺口说明，具名报告失败在哪一阶段；不冒充全部阶段完成。
