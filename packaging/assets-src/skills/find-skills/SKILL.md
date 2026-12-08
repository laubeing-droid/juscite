---
name: 查找技能
description: Helps users discover skills when they ask questions like "how do I do X", "find a skill for X", "is there a skill that can...", or express interest in extending capabilities. This skill should be used when the user is looking for functionality that might exist as an installable skill.
---

# 查找技能（本机优先）

为用户找技能时，**先本机已安装搜索、外部候选只列来源信息，安装一律走本机导入边界**。全程离线，无远程市场。

## 第 1 步：先调 search_skills 在本机已安装目录找

流程首步固定口径：**「先调 search_skills 在本机已安装目录找，再列外部候选」**。用户描述任务后，第一动作是调用 `search_skills` 在本机已安装技能目录中检索；本机没有命中，再列外部候选作参考。不要跳过本机检索直接推荐外部来源。

- 命中本机技能：用 `load_skill` 显式读取该技能全文后按其流程执行。
- 本机无命中：进入第 2 步列外部候选。

## 第 2 步：列外部候选（只作参考）

外部候选技能只作参考，安装一律走本机导入。候选条目**固定列以下四字段**，缺一个字段的候选不要列：

| 字段 | 说明 |
| --- | --- |
| 来源 | 来源仓库/出处（具名到仓库与路径，不写「网上找到的」） |
| 版本 | 版本号或提交锚，未标版本的候选注明「版本不明」 |
| 依赖 | 该技能声明需要的外部工具/运行时/权限 |
| 当前可运行性 | 在本机当前环境能否实际运行（能/不能/未知，说明判断依据） |

下载量、星数、热度**不作为律师适用性证明**；适用性只看它与当前任务、本机环境与执业边界的匹配。

## 第 3 步：安装由用户在技能页显式导入

安装动作**固定写**：由用户在技能页显式导入，走 `POST /api/juscite-skills/install`（目录包）或 `POST /api/juscite-skills/import`（ZIP 包）边界。不写任何远端拉取命令（没有 `npx`、`curl | bash`、`git clone`、`unzip` 远端包之类的指令）。

含脚本或 hooks 的包必须先在技能页检视（`POST /api/juscite-skills/inspect`）看脚本清单与风险提示，用户显式授权后才能安装。

## 常见技能类别

| 类别 | 示例检索词 |
| --- | --- |
| 合同 | contract, agreement, clause, 违约, 履行 |
| 并购 | merger, acquisition, closing, 交割 |
| 劳动 | employment, labor, 竞业, 裁员 |
| 诉讼 | litigation, dispute, arbitration, 庭审 |
| 尽调 | due diligence, diligence, 清单 |
| 合规 | compliance, 数据, 隐私, 备案 |

## 没有找到技能时

1. 明确告知本机与外部候选都没有命中。
2. 直接用现有能力帮用户完成任务。
3. 如果这类任务反复出现，建议用户用 `skill_save_custom` 把流程固化为自己的技能。

## Juscite 交付与质量检查

### 交付物

在 Juscite 中使用本 Skill 时，输出不只是搜索结果，而应包含：本机命中技能名称与加载方式、外部候选（按上述四字段）、适用场景、是否适合当前软件工作流、潜在安全/维护风险、推荐优先级。如果用户要求集成，应说明放入本机技能目录后经技能页管理（启停/隐藏/授权）。

### 质量检查

- 是否先调用了 `search_skills` 做本机检索，而不是直接列外部来源？
- 是否把用户真实任务拆成领域、动作、输入文件、期望输出？
- 是否比较了多个候选，而不是只返回第一个结果？
- 外部候选是否每个都带全四字段，且没有把下载量/星数当适用性证明？
- 是否把安装动作写成了「用户在技能页显式导入」，而没有出现任何远端拉取命令？
- 是否标注第三方 skill 的来源、维护状态、权限/脚本风险？
