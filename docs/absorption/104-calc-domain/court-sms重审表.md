# #125 增件·court-sms 系候选重审（解除隔离后逐条判定表）

> 票面：laubeing-droid/juscite#125（业主 2026-11-25 确认杨卫薪授权，解除隔离；#104 C3 随源降级件重读）。
> 源件：`yuanli court-sms\` = `legal-cn-distill-skills\4.归档区\20260925\external_pull_20260911_20260917\yuanli-20260917\court-sms\`（蒸馏区既有源只读，零运行，纯静态读码）。
> 候选记录源：`route3-2049-skills-final-v1\workbench\all_records.jsonl` 全量复扫（2026-11-25，含 `court-sms` 字样的记录逐条开）。
> 判定口径：只判「吸收/拒收」+一行理由；吸收类须给归宿；法域/通道/已有三拦沿用 #104 分类表口径；零代码搬运、零入册改动（拒收不等于删记录，记录仍在 workbench）。

## §〇 源件与许可对账（重读实证）

- `SKILL.md` frontmatter（`SKILL.md:1-8`）：`name: court-sms`、`author: 杨卫薪律师（微信ywxlaw）`、`version: "1.5.0"`、`license: MIT`、`homepage: cat-xierluo/legal-skills`——**许可实证=MIT**（`LICENSE.txt` Copyright (c) 2026 杨卫薪律师），非 CC-BY-NC。
- **上游声明**：`references/ATTRIBUTION.md` 自述「使用 AI 参考」法穿 FachuanHybridSystem（`Lawyer-ray/FachuanHybridSystem`，PolyForm Noncommercial 1.0.0）的**设计思路与解析规则、无代码复用**（具名 5 个上游模块：sms_parser_service/case_matcher/document_renamer/zxfw_scraper/sfdw_scraper）；CHANGELOG 1.5.0 条目（`CHANGELOG.md:29-31`）同口径引用。**许可链注记**：court-sms 本体 MIT，但其解析规则自述承袭自 PolyForm-NC 项目——任何条若转吸收，须连此上游声明一并具名披露，由业主按 PolyForm-NC 传染面裁量（本表按「未复制代码、仅思路」的自述记账，未独立核验法穿仓源码）。
- 件面：SKILL.md 566 行（短信→解析→匹配案件→下载→归档→上诉期计算→汇报→PDF 后处理）；references 4 件（sms-patterns.json 252 行/archive-format.md 86 行/report-format.md 122 行/ATTRIBUTION.md 52 行）+ CHANGELOG 165 行 + config 1 件。**全包零 py**——court-sms 是纯「散文+配置规则库」技能，无代码。

## §一 候选记录对账（防漏防重）

#104 C3 记「227 候选中 8 条的 citations 指向 court-sms」；本次 `all_records.jsonl` 全量复扫含 `court-sms` 字样记录 **9 条**，其中 citations 路径指向 court-sms 技能文件的 5 条、指向 workflow-orchestrator（其文件名/引文含 court-sms）的 2 条、cites litigation-hub-tencent（引文含 court-sms 字样）的 2 条。与「8 条」的计数口径差 **UNKNOWN**（原扫描判定式未留痕）；本表 9 条全量判定覆盖防漏。9 条中 calculation_candidate 仅 1 条（`r3-c741df1b`），与「227 候选中 8 条」的口径差同记 UNKNOWN。

## §二 逐条判定表

| # | record_id（workbench 行号） | asset_type | 持有态 | 引文落点 | 判定 | 理由（一行） |
|---|---|---|---|---|---|---|
| 1 | `r3-c741df1b…`（:4463） | **calculation_candidate**（唯一） | 活跃（无 hold） | court-sms/SKILL.md+report-format.md+archive-format.md（上诉期限表与计算公式） | **拒收** | 数值面已有不重复：民事判决 15 日/裁定 10 日=册八对照列已有（#113 formula_lookup+JC deadline_rules_cn.v1）；刑事 10/5 日、行政 15 日=法源内容未核验（「竞品转述」档），册八「零新增」口径维持；「送达日期来源优先级 dt_cjsj>received_at>待确认展示」做法已由《期限日历做法对照.md》§一记同型（fail-closed 待确认），不重复吸收 |
| 2 | `r3-61c08e4c…`（:2193） | engineering_pattern | 活跃 | court-sms/SKILL.md+CHANGELOG.md（三级回退下载/降级铁律） | **拒收** | 域外归属：文书站点抓取工程面属域1/域2（非本计算域），且涉法院送达平台外访通道，主仓无对应施工票，只记账不立项 |
| 3 | `r3-a7bebcda…`（:3760） | method | **RETIRED**+SOURCE_SUPPORT_REVIEW_PENDING | court-sms/config/user-preferences.example.json（PDF 合并/重命名/书签/A4 标准化偏好） | **拒收** | 双重理由：记录已 RETIRED（workbench 持有态在案）+域外归属（PDF 后处理面属域1 文书管线票；producer=minimax-M3，非 court-sms 系核心producer） |
| 4 | `r3-b335f860…`（:4033） | reference | 活跃 | court-sms/references/sms-patterns.json（五平台 pattern/案号正则/当事人提取/标题映射/appeal_calculation/后处理触发） | **拒收** | 域外归属：短信/链接解析规则库属域1 文书解析（主仓 LegalTech 约束第 1 条确定性解析已有自有链，不重复吸收）；五平台 API 端点=外部平台接口事实，通道面另议非计算域 |
| 5 | `r3-f95e326c…`（:5536） | tool_capability | 活跃 | court-sms/SKILL.md+report-format.md+archive-format.md+CHANGELOG.md（全流水线能力面） | **拒收** | 域外归属：送达短信处理全流程=域1/域2 能力面（解析→下载→归档→汇报），无计算域归宿；其归档 JSON 四态（success/failed/manual/skipped）不失败登记做法与主仓 fail-fast 同构=同型确认，零立项 |
| 6 | `r3-6effebc1…`（:2484） | rule_candidate | **RETIRED**+SOURCE_SUPPORT_REVIEW_PENDING | litigation-hub-tencent/references/deadline-rules.json（引文含 court-sms 字样） | **拒收** | 已有不重复吸收：内容=litigation-hub 12 条期限规则库，册八对照列已有（JC v1+#113 覆盖）；编排面取强已转记《期限日历做法对照.md》§五 N-L1（reminders 分级阵列候选）——数值本体不随行 |
| 7 | `r3-e44ba41b…`（:5088） | rule_candidate | 活跃 | 同上（与 #6 同体重复捕获，body 逐字同、record_id 不同） | **拒收** | 同 #6 + 去重记账：与 `r3-6effebc1` 为同一规则的重复捕获（两 record_id 同 body），并入 #6 判定 |
| 8 | `r3-834bb499…`（:2918） | workflow | 活跃 | workflow-orchestrator/references/flow-03-court-sms.md（court-sms 六步委托流程+衔接询问） | **拒收** | 域外归属：编排/工作流面属 DSH 宿主机制域（非计算域）；且引文落点=workflow-orchestrator 件非 court-sms 本体，随源降级依据本就薄弱 |
| 9 | `r3-a6bf72e9…`（:3736） | workflow | 活跃 | workflow-orchestrator/SKILL.md（路由表一行含「流程三（court-sms）」） | **拒收** | 域外归属：单一入口编排引擎路由表，court-sms 仅一行路由引用；非 court-sms 本体候选，编排面归宿=DSH 域 |

**汇总**：9/9 拒收，零吸收——理由分布=已有不重复吸收 3 条（#1/#6/#7）、域外归属记账 6 条（#2/#3/#4/#5/#8/#9，其中 #3 另有 RETIRED 态、#4/#5 为 court-sms 本体衍生但无计算域归宿）。

## §三 结论与残项

1. **册面零改动**：court-sms 系无一条入 JC 分册清单（原册八「零新增」维持；见 README 分类表 #9 注记与分册清单 §对照列后的对账注记）。
2. **唯一计算域候选（#1）的残余价值**=对拍样例线索：其上诉期限表与「送达日期来源优先级」如未来 JC 侧需「送达时点口径」对拍样例，可作素材（法源核验另走，不随本票）——登记不立项。
3. **许可链残项（UNKNOWN/待核）**：ATTRIBUTION 自述参考法穿（PolyForm-NC）「未复制代码」未独立核验；如未来任何 court-sms 系做法转吸收，先核法穿仓对应模块源码并业主裁量 PolyForm-NC 传染面。
4. **计数口径差（UNKNOWN）**：#104 C3「8 条」vs 本次全量复扫 9 条（且其中 calculation_candidate 仅 1 条）——原扫描判定式未留痕无法复算；本表以全量覆盖兜底，两口径并列在案。
