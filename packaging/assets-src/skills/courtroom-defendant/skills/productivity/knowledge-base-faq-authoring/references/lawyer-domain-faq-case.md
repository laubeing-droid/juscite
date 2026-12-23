# Case: professional-domain FAQ (legal) — "Case Orchestrator"

Worked example of the **domain re-orientation pass** (see the parent skill's
"Domain / audience re-orientation" section). Same subject as
`hermes-self-faq-case.md`, re-cut for one profession.

## What the user asked

> 「我需要在 FAQ 中强调他是给律师用的智能体工具，要结合律师行业的特点和律师工作中的
> 痛点来设置问答，当然也要突出 Agent 的能力。」

Signal to recognise: the doc is **not wrong**, it is **audience-agnostic**. The user
is not asking for edits to answers — they are asking for a different organising axis
(profession pain points) instead of the feature axis (identity / capabilities / config).

## Before → after

| | General version | Domain version |
|---|---|---|
| Organising axis | Feature catalogue of the system | The profession's daily pain points |
| Outline | 10 sections: 基本认知 → 能力 → 使用 → 技能 → 记忆 → 安全 → 运维 → 边界 → 故障 → 术语 | 11 sections: 定位 → 痛点映射 → 诉讼场景 → 非诉场景 → Agent 能力 → 保密合规 → 上手 → 运维 → 边界 → 故障 → 术语 |
| Pairs | 33 | 54 |
| New chapters | — | 律师痛点与能力映射、诉讼与争议解决场景、非诉与顾问场景、保密合规与职业责任 |
| Red lines | one line in 限制 | its own chapter (Q34–Q41) |
| Deliverable | `.md` + `.jsonl` | `.md` + `.jsonl` + `.json` + `.csv` (see below) |

The rewrite was done as a **new file alongside** the old one
(`Case-Orchestrator-律师场景FAQ.md` next to `Case-Orchestrator-FAQ.md`), not by overwriting —
the general version is still useful as the "what is this thing" doc. Tell the user
both exist and offer to prune.

## The chapter that carries the value: pain-point → capability mapping

Its own section, opening with one wide table. Left column = the profession's real
complaint, right column = what the agent concretely does. Rows used for legal work
(reuse the *shape*, regenerate the rows for other professions):

| 律师的真实痛点 | 它具体怎么做 |
|---|---|
| 卷宗、证据材料堆积如山（PDF/扫描件/照片/表格混杂） | 批量 OCR、拆分合并 PDF、按规则重命名、按当事人分文件夹 |
| 证据目录、卷宗目录手工编制耗时 | 自动生成带序号/页码/文件名的清单表，律师只补"证明目的" |
| 合同逐条审查、反复核对 | 提取关键条款、与模板/旧版比对差异 |
| 多份合同要素要录台账 | 批量提取当事人/金额/期限/违约金/管辖，输出 Excel |
| 文书格式不一、称谓口径混乱 | 按模板批量套格式、统一称谓；生成初稿 |
| 类案法规检索费时 | 联网检索并整理成带来源链接的表格 |
| 期限多、怕漏 | 定时任务做**辅助**提醒（明示不可替代期限登记制度） |
| 尽调材料清点 | 按清单比对目录，标出缺项/重名 |
| 客户汇报、进展表反复复制粘贴 | 生成进展表、周报初稿 |
| 会议内容要整理成待办 | 纪要转"事项—负责人—期限"清单 |
| 重复劳动占用高价值时间 | 固定流程固化为可复用技能 |
| 资料页被拦 | 抓取回退方案（仅限公开页面） |

Then a section ranking **which tasks are actually worth automating** (batch file work
= big win; judgement-heavy drafting = an editable first draft, not savings).

## Every pain-point answer must cut the same line: machine labour vs professional judgement

State both halves explicitly, in the same answer:

- 「它能做」: OCR / 批量重命名 / 建表 / 套模板 / 检索整理
- 「它不能做」: 判断诉请是否恰当 / 评估证据证明力 / 决定是否签约 / 定风险清单口径
- 「律师要补的部分」: 证明目的、关联性、策略取舍

Attribution pattern that worked: **the lawyer sets the standard, the agent executes at
scale, the lawyer reviews and signs.** Never write an answer that implies the agent
decides anything of professional consequence.

## The compliance chapter (mandatory for legal, medical, financial)

Order that worked, Q34–Q41:

1. **Is it safe to hand over case files** — separate *processing happens locally* from
   *inference goes to the model vendor's API*. Both true; state both.
2. **Where the data goes** — table: local files / sessions+memory / inference payload /
   search queries. Then the local-deployment option.
3. **De-identification checklist** — names → 甲方/张某, ID + passport + credit codes →
   placeholders, phone/address/bank → placeholders, case numbers + judge names →
   placeholders, trade secrets → 要素X. Plus "work on a de-identified copy" habit.
4. **Isolation** — profiles per client/team; explicitly "don't store case facts in memory,
   memory is for working conventions".
5. **Who is responsible for the output** — the licensed professional, not the tool;
   nothing goes out without review and signature.
6. **Fabrication risk** — say plainly that it can invent article numbers, case citations
   and holdings; give the five counter-measures (cite sources, verify originals,
   label verified vs inferred, lawyer judges, three-stage drafting pipeline).
7. **Red lines list** — no un-de-identified material to a cloud model; no faking/
   altering evidence or documents; no illegal collection or bypassing access controls
   or paywalls; no fabricated legal opinions/cases; no harassment; no circumventing
   professional rules; no unauthorised connection to firm or client systems.
8. **Dangerous-action confirmation** + "read-only mode" option.

Close the chapter with the pipeline line: **AI 起草 + 人工核验 + 律师定稿**.

## Honesty lines that must appear verbatim in the doc

- 它不是法规/案例数据库的替代品，不能访问未授权的商业数据库（登录态、订阅、付费内容不可绕过）；如需对接属二次开发。
- 它不是法律意见来源，无执业资格，不能出庭、不能签发意见。
- 检索到的条号/案号/裁判要点必须回原文逐条核验；对外引用以原文为准，不得引用摘要。
- 期限提醒只是辅助，不替代所内期限登记与复核制度（识别可能漏读、错过日期）。
- 定时任务依赖电脑开机与网络。
- OCR/日期/金额识别会出错：先试跑（5–10 份）再全量，跑完抽样复核。
- 会话历史可能含案件内容，离职交接与设备共享时按所内规定清理。

## Deliverable folder after this pass

```
<docs>/<Subject>-FAQ/
├── <Subject>-FAQ.md                  # general version (kept)
├── <Subject>-FAQ.jsonl / .json / .csv
├── <Subject>-律师场景FAQ.md          # domain version
├── <Subject>-律师场景FAQ.jsonl / .json / .csv
└── md2kb.py                          # converter copy: one command to regenerate all 3 formats
```

Report a **format table** in the reply (which file, which format, when to use it) and
the regeneration command, e.g.
`python md2kb.py "Case-Orchestrator-律师场景FAQ.md"`.

## Follow-up that arrived, and the lesson

The user's next message was 「你给我的 jsonl 文件，是让我改成 .json 吗」 — i.e. the
format distinction was never explained. Ship all three formats up front and explain
them in the delivery message (see the parent skill's Phase 5/6).
