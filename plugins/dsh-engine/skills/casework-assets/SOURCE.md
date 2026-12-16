# SOURCE — casework-assets 来源登记（P12-W05，2026-12-16）

本目录是 juscite-agentor-ref-261206-v3.0.6 仓库
`runtime/app/resources/product-skills/legal/lawyer-casework` 下 23 个
lawd-* 民诉办案技能目录的**整树复制**（A1305 主项；plaintiff 副本不双装，
原库 26 个目录中 3 个 plaintiff 变体未复制，26 纠为 23）。

- 来源仓库：juscite-agentor-ref-261206-v3.0.6（施工单第二节来源许可表定 MIT；
  来源仓库树内无 LICENSE 文件，许可以业主掌握为准）。
- 原文件：23 个 `lawd-*/` 目录整树（SKILL.md + scripts/ + references/），
  除下列一处加注外零改动。
- 复制时间：2026-12-16（施工包 P12-W05）。
- 许可义务：MIT 条款照记；本目录内容不得标成其他宽许可之外的许可；
  对外发布前的许可适用由业主掌握。

## 逐处改动（仅 1 处）

- `lawd-regulation-retrieval/SKILL.md`：三段式探测的供应商标识静态名单段
  尾部追加一条引用注记：「静态名单不全，仅限正式展示用；运行时权威引文
  检索按三段式探测实际可用连接器执行，不受此名单限制，不改权威引文行为」。
  （施工单照做清单第 2 步明写的唯一适配点。）

## 23 个目录（发现 ID = 目录名， SkillsCatalog legacy 分支 id=slug(folderName)）

lawd-analysis-report、lawd-case-manager、lawd-case-retrieval、
lawd-casework-hub、lawd-civil-appeal-petition-generator、lawd-civil-complaint、
lawd-civil-evidence-enhanced、lawd-civlit-enforcement-application、
lawd-civlit-judge-simulation、lawd-civlit-pleading-brief、lawd-civlit-preparation、
lawd-company-info、lawd-complaint-analyzer、lawd-cross-examination-opinion-generator、
lawd-defense-statement-draft、lawd-evidence-list-generator、
lawd-evidence-timeline-generator、lawd-intake-checklist、
lawd-lawyer-quotation-generator、lawd-legal-citation-verifier、
lawd-litigation-risk、lawd-onboarding-interview、lawd-regulation-retrieval

## 默认启停

23 件全部**默认关闭**（skills/index.js apply() 首挂时写入 activation
disabled 集，用户在技能目录面显式 activation 启用；已在 activation 文件的
既有选择不受影响）。验真只读工具面见 `../casework-citation.mjs` 与
`plugins/dsh-engine/PROVENANCE.md` 的 P12-W05 节。
