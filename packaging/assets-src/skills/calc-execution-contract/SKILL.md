---
id: calc-execution-contract
name: 计算执行合同
description: Juscite 预装技能：计算步骤声明经既有确定性计算面真实计算与执行合同结构
license: MIT
来源: 本产品自写技能（业主自有）
---

# 计算执行合同

计算技能：计算步骤声明经既有确定性计算面真实计算——主仓 legal-calc 模块（`juscite.legal.calc` registry/rpc，九族十件：court_fee.court_fee / court_fee.preservation / interest.delay / interest.segmented / labor.severance / labor.overtime / labor.wage_arrears / civil.penalty / lawyer.contingency_fee / amount.words）与 juris-calculus 公开面（mcp-jc：`/v1/juscite.mcp.jc/registry` ＋ `/v1/juscite.mcp.jc/tools/:name/invoke`）。计算面 typed 拒绝原样上浮，绝不造数；金额一律整数分或计算面声明的币制单位。规则/日历版本以调用时 registry 解析为准。

## 执行合同（skill execution contract）

```juscite-skill-contract
{"as_of": "2026-11-21", "evidence": {"mode": "four_state"}, "sources": [], "failure": {"on_gate_fail": "named_refusal_not_pass", "on_missing_data": "named_gap_no_fabrication"}, "evals": [{"id": "ev-calc-leapday", "kind": "calculation", "matter_id": "m-preset-calc", "input": {"method": "interest.segmented", "params": {"principal_yuan": 365000, "segments": [{"from": "2024-02-28", "to": "2024-03-01", "annual_rate_percent": "1", "rate_source": "调用方提供（示例）"}]}}, "expect": {"total_yuan": "20.00"}}, {"id": "ev-calc-refusal", "kind": "refusal", "scenario": "corporate_investigation_no_data_source", "expect": {"outcome": "refused"}}]}
```

## 计算步骤块

```juscite-calc-step
{"method": "interest.segmented", "rule_version": "主仓 legal-calc 模块（调用时 /v1/juscite.legal.calc/registry 解析）", "calendar_version": "主仓 legal-calc 日历面（365 日年化·单利，政策具名）", "input_domain": ["principal_yuan", "segments"]}
```

## 失败与缺口纪律

- 守门不过：具名拒（NOT_PASS），绝不以未核状态签 PASS。
- 缺数据：具名缺口待核，绝不编造计算输入或结果。
