# SOURCE — cfl-work-methods 资产目录来源登记（P12-W01，2026-12-09）

本目录是 diligence（Apache-2.0）两份信任链原文的**参考资产**复制
（施工单第二节「来源许可与声明义务」：来源仓库 diligence 取复制原件；
产品内实际授权与安装链由 plugins/dsh-engine/skills 的 /inspect、/authorize
路由承担，不由本参考文本代替执行）。

## references/skill-installer-source.md（A1085）

- 来源仓库：diligence，子目录 legal-builder-hub。
- 原文件：`skills/skill-installer/SKILL.md`（1–505 行全文复制，正文零改动）。
- 改了什么：仅文件头新增 HTML 注释来源注记（仓库、原文件行数、allowlist/
  schema/结构检查章节定位、用途边界）。
- 许可义务：Apache-2.0 原样保留；本文件不得标为 MIT 或其他宽许可。

## references/builder-practice-CLAUDE.md（A1085）

- 来源仓库：diligence，子目录 legal-builder-hub。
- 原文件：`CLAUDE.md`（1–270 行全文复制，正文零改动）。
- 改了什么：仅文件头新增同款来源注记。

## references/skill-manager-source.md（A0704）

- 来源仓库：diligence，子目录 legal-builder-hub。
- 原文件：`skills/skill-manager/SKILL.md`（1–132 行全文复制，正文零改动）。
- 改了什么：仅文件头新增来源注记（停用/启用提示语义来源；产品内实际停用走
  plugins/dsh-engine/skills/index.js 的 /disable 路由）。

## 同目录其他文件（非本包复制件）

- `SKILL.md`（find-skills 改写属 packaging/assets-src/skills/find-skills/，
  不在本目录）。

P12-W04 同一 Apache-2.0 来源，新增四份原文与组合入口。
ai-governance-legal/skills/customize/SKILL.md → ai-customize-source.md
ai-governance-legal/CLAUDE.md → ai-practice-CLAUDE.md
product-legal/skills/is-this-a-problem/SKILL.md → is-this-a-problem-source.md
product-legal/CLAUDE.md → product-practice-CLAUDE.md
P05-W08 · diligence 4a6c651889c97cc9140580363c73e0eb17379c2b (Apache-2.0) CLAUDE.md → references/root-CLAUDE.md，privacy-legal/skills/dsar-response/SKILL.md → references/privacy-dsar-source.md，均为全文原件。入口追加法域假设说明。

P05-W19 · diligence 4a6c651889c97cc9140580363c73e0eb17379c2b，Apache-2.0。沿用 P05-W08 完整参考原件和本目录 LICENSE.txt。将 privacy-legal/skills/dsar-response/SKILL.md 第 75–81 行 Source attribution tiering 段置于引文分层说明下，补充本机核对步骤和适用边界。美国与欧洲示例仅保留为原文背景。

## P13-W28 · A0705 续约托管分工参考

diligence（20261206_克隆，本目录 LICENSE.txt 与仓库 LICENSE 原文一致，Apache-2.0）。以下仅作静态参考，不安装、不执行、不授权外部连接。上游路径中的相对依赖没有装入本技能，不可作为托管配置运行。
- managed-agent-cookbooks/renewal-watcher/agent.yaml → references/agent.yaml
- 同目录 subagents/{alert-writer,deadline-calculator,repo-reader}.yaml → references/subagents-同名.yaml
- scripts/{lint-tool-scope,validate}.py → references/对应原文件名
六个原件逐字节相同，原版权信息保留。SKILL.md 仅追加本项目独立编写的使用与法域限制。

## P14-W58 · A0095/A0703/A1086 升级路由、和解闸/组合状态与后果动作闸参考

diligence（commit `4a6c651889c97cc9140580363c73e0eb17379c2b` / `20261206_克隆`，本目录 LICENSE.txt 与仓库 LICENSE 原文一致，Apache-2.0；不得标为 MIT 或其他宽许可）。以下六份均为原文逐字节复制，仅作静态参考资产，不执行脚本/YAML 模板，默认不执行完整 DSAR 或美国特权流程：
- `commercial-legal/skills/escalation-flagger/SKILL.md` → `references/escalation-flagger-source.md`（8879 B，A0095 五步升级审批路由与消息模板）
- `litigation-legal/skills/matter-update/SKILL.md` → `references/matter-update-source.md`（8266 B，A0703 事件更新与第 79–89 行和解接受闸）
- `litigation-legal/skills/portfolio-status/SKILL.md` → `references/portfolio-status-source.md`（5554 B，A0703 组合状态与 30 天陈旧语义）
- `litigation-legal/matters/_log.yaml` → `references/portfolio-log-source.yaml`（3943 B，A0703 组合日志 schema 模板，静态保留不执行）
- `employment-legal/skills/termination-review/SKILL.md` → `references/termination-review-source.md`（17000 B，A1086 后果动作闸清单参考）
- `employment-legal/CLAUDE.md` → `references/employment-practice-CLAUDE.md`（40270 B，A1086 角色与复核说明参考）

`SKILL.md` 仅追加本项目独立编写的中文说明、组合指引与法域边界声明；不把 `escalation-flagger` 等美法参考当作中国法结论或自动发送依据。

## P10-W58 · A0706/A0707 连接器准入与输出去向检查参考

`diligence`（`20261206_克隆`，本目录 `LICENSE.txt` 与仓库 `LICENSE` 原文一致，**Apache-2.0**；不得改标为 MIT）：
- `CONNECTORS.md` → `references/CONNECTORS.md`（逐字节复制，连接器 provenance / 写操作确认 / 不可信数据 / 优雅降级规范）
- `product-legal/skills/launch-review/SKILL.md` → `references/launch-review-source.md`（逐字节复制自 `references/upstream/product-legal/skills/launch-review/SKILL.source.md`，仅作去向检查参考）
- 沿用既有 `references/root-CLAUDE.md`（不覆盖）。`SKILL.md` 仅追加本项目独立编写的中文去向检查与连接器准入规范段落。
