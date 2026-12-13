---
name: lawyer-grounded-citations
id: lawyer-grounded-citations
name_en: lawyer-grounded-citations
description: "Ground answers and documents in cited, verifiable sources."
version: 1.1.0
author: Hermes Agent + Teknium
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [Research, Citations, Grounding, Sources, Web, Reports]
    category: research
    related_skills: [research-paper-writing, arxiv, ocr-and-documents]
---

限定本次所选范围。检索 search_skills/load_skill，文书 docx_read/docx_edit，台账用现表格导出。外部服务仅作参考，无连接不代签、不外发。确定事实逐项挂来源，冲突并列来源，缺失具名待核，不编造编号或胜率。测试案卷标 synthetic。

# 来源声明和逐字核对

保持每个稳定来源 ID 对应一个序号，句末标 [n]，末尾列 Sources（编号、标题、原始 URL、版本、页码），重复引用复用编号。只从选定材料或实际检索结果取编号，禁止编造。
逐项把来源稳定 ID/revision/逐字 quote 交 verifySelectedQuotes 回读。未取得 page 正文不用搜索摘要充引文。同句多次出现须进一步定位，拒绝猜测。引文不存在、版本变化、原文不可读分别列缺口。unverified 只计来源声明覆盖，不作法源核验通过。提交前逐项检查正文、序号、来源列表、原文和结论是否相符。
