---
id: contract-domain-labor
name: 劳动用工审阅
description: Juscite 预装技能：劳动合同域专项——合同期限、岗位报酬、社保与离职竞业的逐条审阅
license: MIT
来源: 本产品自写技能（业主自有）
---

# 劳动用工审阅

本件是合同审查家族的域专项件：在主审查技能（`contract-review`）的四步流程与十列模板之上，就本域合同做条款清单、审查重点与法源锚的定向补充。本技能不替代律师判断，不自动签收任何法律结论。

## 适用合同类型判定

满足任一特征即适用本件：

- 建立劳动关系、明确双方权利义务的劳动合同；
- 试用期、服务期、竞业限制等附属协议；
- 劳务派遣、非全日制等特殊用工形态的类劳动合同。

不匹配时改用 `contract-domain-general` 通用入口，或按主审查技能的十大维度做通用审。

## 域核心条款清单

- 合同期限与试用期（期限匹配、次数）
- 工作内容与地点（岗位、调整权）
- 劳动报酬（构成、发放日、加班基数）
- 工作时间与休假（工时制、假期）
- 社保与福利（险种、基数、补充福利）
- 离职与竞业（预告期、限制范围补偿）

## 域专项审查重点

- 试用期与合同期限的法定匹配关系及次数限制（静态规则待核）；
- 加班费计算基数与工资构成的对应关系；
- 调岗调薪条款的合理性边界（单方调整权须有限度）；
- 竞业限制的人员范围、期限、地域与经济补偿缺一即标注；
- 规章制度衔接条款（以何版本、如何公示）单独成项。

## 入职审查与地区政策方法（references）

- `references/hiring-review.md`：入职审查五步（法域→分类→限制性条款→法域专项→信函内容）+ 后果闸。五步各出 covered/unknown/not_applicable 并保分母（不删步、unknown 不得静默变 covered）；司法辖区表与静态外国法描述一律标待核；不因总部或模板自动加 at-will（at-will 仅美国法域），条款与工作地法域冲突独立标待核；未提供背景调查资料不宣称合规。
- `references/policy-drafting.md`：政策起草三层——核心政策一份、仅差异地区补充（只写差异不重复核心）、内部起草注（单独交付）。州差异以当次引证核验为准：示例（如 dress code）不构成「无地区差异」的确定规则，「非合同」免责声明非普适，不硬搬州表；核心政策修改后，补充件的交叉引用必须仍可回查（回查不到的标过时，不静默保留）。

## 成套内部/正文分交付说明

上述方法的内部法律判断（起草注、内部意见、未核清单）与员工正文（核心政策/地区补充/信函修改稿）分开交付：内部判断走文书交付面的内部意见行（docs 插件 review-deliveries 的合规 manifest），不混入员工正文；成套产物按同一来源版本对齐出 manifest，上游政策版本推进后旧 PIA/旧补充标过时。

## 域法源锚（静态引用·效力待核）

- 《劳动合同法》（2012 修正）——订立、试用期、报酬、解除与经济补偿、竞业限制等规则；
- 以上为静态引用，现行效力核验属主仓引证核验面，未核前标注待核。

## 域风险清单骨架

高频风险点（逐条核对，命中即入列并按四件套登记）：

- 试用期超出法定匹配期限或重复约定；
- 押金/证件扣押等违法条款；
- 竞业限制无补偿约定或范围过宽；
- 社保缴纳基数与实际工资不符（合规风险标注）。

## 审查列模板

```juscite-review-columns
{"columns": [{"id": "term", "name": "合同期限", "prompt": "核对期限类型、试用期匹配与续订安排", "format": "text", "version": "1", "gold": {"kind": "text"}}, {"id": "duties", "name": "岗位职责", "prompt": "核对岗位、地点与调整机制边界", "format": "text", "version": "1", "gold": {"kind": "text"}}, {"id": "pay", "name": "劳动报酬", "prompt": "摘录工资构成（整数分）、发放日与加班基数", "format": "text", "version": "1", "gold": {"kind": "text"}}, {"id": "social", "name": "社保福利", "prompt": "核对险种基数与补充福利安排", "format": "text", "version": "1", "gold": {"kind": "text"}}, {"id": "exit", "name": "离职竞业", "prompt": "核对预告期、竞业范围期限与补偿约定", "format": "text", "version": "1", "gold": {"kind": "text"}}], "rows": [{"id": "row-1"}]}
```

## 执行合同（skill execution contract）

```juscite-skill-contract
{"as_of": "2026-11-21", "evidence": {"mode": "four_state"}, "sources": [], "failure": {"on_gate_fail": "named_refusal_not_pass", "on_missing_data": "named_gap_no_fabrication"}, "evals": [{"id": "ev-domlabor-batch", "kind": "review_instantiate", "matter_id": "m-preset-dom-labor", "batch_id": "brt-preset-dom-labor", "expect": {"column_ids": ["duties", "exit", "pay", "social", "term"]}}, {"id": "ev-domlabor-refusal", "kind": "refusal", "scenario": "corporate_investigation_no_data_source", "expect": {"outcome": "refused"}}]}
```

## 工时问答

涉及加班差额、奖金归类或工时成分时，按 [工时问答](references/wage-hour-qa.md) 逐项核实法域、时点和已付状态。适用规则查证与计算器情景算术分列。

## 失败与缺口纪律

- 守门不过：具名拒（NOT_PASS），绝不以未核状态签 PASS。
- 缺数据（如登记公示信息无数据源接入）：具名缺口待核，绝不编造。

## 参考方法

- `references/termination-review.md`——解雇审查（已发生/计划分范围；法域时点现行规则；不通用化美国参数；Go/No-go 仅律师待决建议，不执行终止关系）。
- `references/handbook-updates.md`——手册更新四查（diff/交叉引用/地区补充/承诺检查；复用差异底稿不另写 diff 引擎；减少承诺只列法律待核不阻止编辑）。
