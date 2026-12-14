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
