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

（本节由后续批次追加；当前批次只交付骨架与选区工具引用节，两节按前缀分节追加、
互不覆盖。）
