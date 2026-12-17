# SOURCE.md — packaging/assets-src/skills/case-node-review

## 来源

- 目标来源：agentor-ref `case_system/core.py` 的 CaseAIOrchestrator / CourtAIPredictor
  段（六检查节点 / 证据缺口结构）。来源仓库：juscite-agentor-ref-261206-v3.0.6
  （无许可文件＝未授予复制权）。
- 实况：截至本包施工（2026-12-17），材料集内不存在 `case_system/core.py`
  （U0181 记录卡原验收原文即记「未读」；全库检索 CourtAIPredictor/CaseAIOrchestrator
  均无命中）。本技能按记录卡 U0181 的结构描述编写：六检查节点＋证据缺口提示、
  「来源/律师判断/缺证」三栏；**未取概率打分、未写 confidence、prepared 骨架标
  「未分析」**（A0279/U0181 验收：证据复制 10 次不改变任何支持度输出；「民法典」
  出现不自动判法律适用成立）。
- 本文件为按记录卡结构的新写适配（非逐字复制）；若后续拿到 core.py 原件，须按
  原件复核节点名与结构并回改本技能，同时补 LICENSE.txt（原仓库无许可文件）。
