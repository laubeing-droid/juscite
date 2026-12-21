# SOURCE — skills/optional/weather 资产目录来源登记（P11-W56 / A0583）

## SKILL.md（P11-W56 复制原件＋唯一补丁）

- 来源仓库：`juscite-cn-doc-261205-v0.3.17`（本地取证副本：
  `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/cn-doc/juscite-cn-doc-261205-v0.3.17`，只读）。
- 原文件：`source/{%USERPROFILE}/.legalclaw/skills/weather/SKILL.md`（33 行，2026-12-21 实读）。
- 许可：**无许可文件（未授予复制权，NONE）**——原仓库根与被复制目录均无
  LICENSE/NOTICE/AUTHOR 原件可迁（2026-12-21 实查：仓库根仅 00-交付说明.md、
  00-施工记录.md、FINDINGS-侦察报告.md、INVENTORY-哈希清单.tsv、carved、
  payload_decompressed.bin、pristine-tree-snapshot、source），故本目录不设
  LICENSE.txt（无许可文本可复制），**不标任何宽许可**；对外发布前的授权掌握
  归业主（施工单第二节「来源许可与声明义务」：NONE＝照搬须自有授权或另获授权）。
- 取材方式：施工单第二节（本包从 case-board、juscite-cn-doc 两家取复制原件——按综合
  优化办；本目录为 cn-doc 侧复制原件）。
- 改了什么（照施工单第三节 A0583 行，唯一补丁）：
  1. 工具调用名换成现真实网络工具：原 `curl` 命令行全部改为现技能
     `web-content-fetcher`（正文抓取，三级降级）与 `web-access`（完整网页访问）
     的调用写法；wttr.in / Open-Meteo 服务与 URL 参数原样保留；
  2. 加两行约束——地点按用户指定或已明确行程（未明确不取精确定位）；
     仅按需查询且注明观测/预报时间与地点，天气不作为停庭/交通/期限事实；
  3. 补一句失败语义：两源都失败如实报告，不编造天气结果（原 33 行无此句，
     与 A0583 验收「失败不编造」对齐）。

## 目录内无其他复制件

本目录只有 SKILL.md 与本登记；无代码、无脚本、无字体/二进制。
