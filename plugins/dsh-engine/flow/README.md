# @juscite/dsh-flow — 逐字引文回验（批7-04，主仓 issue #22）

Juscite × DSH 插件池第 4 包：逐字引文回验（tabular-review 三规则 T40-T42）
的模型工具面。**插件化整合口径**（业主 2026-11-21 器官移植禁令更正评论）：
能力经 DSH 宿主挂载承接，runtime `src/` 零改动。

## 工具（2 个，全部带 execute——过宿主挂载期硬校验 wire/translate.ts:202）

| 工具 | 面 | 语义 |
|---|---|---|
| `quote_back_verify` | 批量回验 | entries=[{value, quote}] → 逐条 pass/mismatch/fabricated，与输入一一对应零丢弃 |
| `quote_back_severity_rank` | 档位查询 | severityRank 全序 pass(0)<unclear(1)<mismatch(2)<fabricated(3)；未知档位具名拒 |

三规则：

- **T40**：归一空白后子串匹配 + 中文全半角标点互认（宽窄差不再改判；
  转述/拼接引文过不了该判据）。
- **T41**：无引文之值 = 按编造处理——显式 `fabricated` 旗标，零静默丢弃。
- **T42**：已作答但证据对不上 > 如实未答（severityRank 全序）。

## 出处与许可（PROVENANCE.md 为正本）

- 能力核心 `quote-back.mjs`：zcode 冻结仓（自有仓）
  `packages/juscite-flow/src/quote-back.mjs` **逐字节拷贝**
  （main @ `f532448ca6ea241093094673fee4aeb503b86332`，
  SHA-256 `d14918080c089d4c9fb20e61b58cad9ec842b84cbccfd5b20a513cdd78305088`）。
  文件头自带机制出处声明：claude-for-legal tabular-review 机制吸收
  （Apache-2.0），表达隔离——三规则转写与全部文案自写，零逐字化用官方句段。
- 宿主半 `index.js` / 装配件（package.json / cordis.patch.yml / README）：
  本仓新写（Juscite Host half，形态样板 = 池内既有三包 workspace/skills/docs）。
- 冗余面不挂载即治理：同包 cross-verification / fact-verification /
  dry-run / dsl / engine / line-manifest / capabilities / agent-runtime /
  index 不进池。
- 回验 = 报告旗标面（呈现给复核者），不承担发布硬门——引用存在性闭环
  （M08 效力闸 / cite-verify 族）与本件分立；落点列 = #10 Part B 效力闸
  （M08）+ 研究记录链路的下游消费位，消费接线属后续票。
