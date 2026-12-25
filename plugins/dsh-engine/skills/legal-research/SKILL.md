---
name: legal-research
description: 中国大陆法律检索。用户需要查找或核对法条、案例，检索明确法律问题的答案，结合具体案情开展实务研究，或制作法律检索报告时使用。整取自 ResearchCore legal-research（MIT），本机版为渠道映射与交付纪律适配；原方法与模板原件在 upstream/persona-presets/。
license: MIT
来源: 本产品自写技能（业主自有）
---

# 法律检索（本机版）

流程不划分场景，不预设检索轮数、案例数量或报告篇幅。简单的法条或案号定位直接完成，不必走完全部步骤。原方法细节（命题分解、关键词组织、材料核验、法律分析、模板样式）按需读取 [upstream/persona-presets/SKILL.md](upstream/persona-presets/SKILL.md) 与其 references；本机版只改写渠道映射、停止条件、记录纪律、交付纪律与委派五节，冲突时以本件为准。

## 一、渠道映射表（原工具名 → 本机真实目录）

开工前先读本机渠道状态（A0395 就绪门）：`GET /v1/juscite.mcp.center/readiness`（providers 各带 status）。**未启用的渠道写「未启用，不计入已检索」**，不得冒称已检索。

| 原件（ResearchCore） | 本机真实目录 | 状态口径 |
| --- | --- | --- |
| `lexora_tool_search`（工具探测） | MCP 中心就绪面 `GET /v1/juscite.mcp.center/readiness`（providers 列表即当前可用渠道探测结果） | 就绪面不可用时如实说明「渠道状态未知」，不视为已检索 |
| 北大法宝 MCP（案例检索） | `legal.case.search`（provider：pkulaw 北大法宝） | readiness 中该 provider 非 ready → 未启用，不计入已检索 |
| 北大法宝 MCP（案号溯源/引用核验） | `legal.citation.verify`、`legal.doc.annotate`（provider：pkulaw） | 同上 |
| 元典（法规/案例/企业） | provider：yuandian（元典开放平台 API Key） | 同上 |
| 法规检索 | `legal.statute.search`（Juscite 本地法规库，本地始终可用） | 本地库覆盖有限，返回不等于权威原文；权威原文仍走已启用外部渠道 |
| 威科先行 / 企查查 / 天眼查 | 法源控制台 profile：wk / qcc / tyc（壳端打开，AI 不直连） | 未配置即未启用 |

检索纪律沿用原件：数据库按调用计费，先精确后宽泛；同一内容已取得不重复调用；搜索摘要只作线索，读取并核验正文后才可作为依据；不编造法条、案例或来源，未检得不等于不存在。

## 二、停止条件

- 连续两轮检索没有新增对命题有实质作用的材料时，不继续同一路径：换路径，或停止并说明现状，必要时询问用户是否继续。
- 搜索摘要只作线索，未读取核验的正文不作确定结论依据；关键条文必读正文。
- 存在重要**相反依据**必查必报，不隐瞒；结论保条件，相反材料不删。
- 法律条件例外：结论涉及生效、修订、废止、过渡期等时效条件时，标注核验时点与规则来源，不以「通常如此」带过。

## 三、记录纪律

- 原文与概括**分列**：权威原文逐字引用并标出处；自己的归纳另起标注，不混排。
- 需要出报告或用户要求留存时，检索记录与报告写在**同一个 docs 文档**（现 docs 面创建，同一文档 ID），从报告任一结论可回溯到同文档内的检索记录与原文出处；不另建日志数据库。
- 无新增实质材料时，报告仍须可见：检索范围、运行时间、空结果说明三样齐全，不用空表冒充成功。

## 四、交付纪律

- 用户明确要完整 DOCX（Word 文档）时，**直接在现 docs 面编辑并保存**交付，不再走模板问答；不强加模板追问，不自动立案、不外发、不代递交。
- 交付形式选择沿用原件第 5 步（原文/简答/综合意见/类案报告报告样式），模板只规定内容要求，按任务取舍栏目。
- 渠道失败显示失败（原文「未能验证/未启用」），不当空的成功；未核验内容不混入引用依据。

## 五、委派

预计需要多轮搜索、阅读大量正文，或存在可独立研究的命题时，按 [references/researcher.md](references/researcher.md) 委派只读子代理：命题确立、统筹和最终结论由主代理负责；两个以上命题可并行委派，中途取消单个子任务不影响主任务与已存材料。

## 基本底线（沿原件）

- 不编造法条、案例或来源；未检得不等于不存在。
- 区分来源原文、分析推断与不确定事项，不隐瞒重要的相反依据。
- 引用提供可追溯出处；工具不可用或核验未完成时如实说明。


---

## 六、方法索引（P13-W170 / U0197）

> 以下指向随包原件 `upstream/research-docs/`（ResearchCore `docs/` 192 件，**AGPL-3.0**，原件未改写；工具名以上方渠道映射表为准）：

- 总索引：[upstream/research-docs/README.md](upstream/research-docs/README.md)
- 架构总览：[upstream/research-docs/architecture/overview.md](upstream/research-docs/architecture/overview.md)
- 文档插件契约：[upstream/research-docs/specs/feature-033-document-plugin-contract.md](upstream/research-docs/specs/feature-033-document-plugin-contract.md)
- 聊天动作契约：[upstream/research-docs/specs/feature-047-plugin-chat-actions.md](upstream/research-docs/specs/feature-047-plugin-chat-actions.md)
- 输入框提交契约：[upstream/research-docs/specs/feature-049-plugin-composer-submit.md](upstream/research-docs/specs/feature-049-plugin-composer-submit.md)
- 集成工作流：[upstream/research-docs/upstream/WORKFLOW.md](upstream/research-docs/upstream/WORKFLOW.md)

## 七、渠道状态补齐

每类来源按当前真实配置显示四态之一：**已就绪（本地法规库）** / **已就绪（用户镜像）** / **已就绪（已配置检索 provider）** / **未配置（缺项说明，不计入已检索）**。未配置渠道须明示缺项名称，禁止伪称已检索。

## 八、停止条件补充（命中即停）

除连续两轮无新增实质材料外，同时满足以下任一判据即停止检索并出报告：
1. **命中即停**：目标法源范围穷尽、现行时效核验完成、且全部引用均已可回读核验；
2. **超限停**：达到当前任务预算上限（轮次/耗时/并行数），须披露未检索范围与缺口，不得以部分命中冒充全部覆盖。

## 九、报告引用

每条结论须标注 `[来源 N]`，且对应引用必须能经现 `knowledge` / 法源读面或原文档 ID 回读到原文页码/条款；无法回读的引用标「待核」，不混入已证实依据。

## 十、子任务声明

子任务一律为**只读**运行（见 [references/researcher.md](references/researcher.md)）：与主任务共用同一材料 ID 快照，只回传结构化结果，**禁止任何写入、外发或提权动作**。

## 十一、文档纪律

当历史文档/报告宣称（X）与当前真实源码实现（Y）矛盾时，**必须两说并存并按当前实现（Y）下结论**；不得拿历史 `PASS` 章替代本轮验证，原案例、模型与数据版本均须可回查。
