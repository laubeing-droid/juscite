# @juscite/dsh-legal — CSV 导出公式注入守卫（批7-05，主仓 issue #23）

Juscite × DSH 插件池第 5 包：CSV/表格导出公式注入 sanitizer（tabularExportGuard）
的模型工具面。**插件化整合口径**（业主 2026-11-21 器官移植禁令更正评论）：
能力经 DSH 宿主挂载承接，runtime `src/` 零改动。

## 工具（1 个，带 execute——过宿主挂载期硬校验 wire/translate.ts:202）

| 工具 | 面 | 语义 |
|---|---|---|
| `csv_export_guard` | 批量守卫 | entries=[{value, ref?}] → 逐条 {lead, action, guarded}，与输入一一对应零丢弃；命中注入起始形=前置 `'` 转义，其余原样放行 |

守卫口径（源件头注随迁）：

- 任一行首（去零宽/前导空白后；全角 ＝＋－＠ 折半角）落入 `= + - @ \t \r`
  闭集 → CSV 前置 `'`（Excel 惯用转义）。
- **自产纯数字金额不拦**：`-1200.00` / `+300` / `-1,200.50`（十进制串，金额
  不落浮点）——不是注入向量，原样放行。
- 换行后的新起始符同防（表格软件会折叠或另起一行）。
- 除前置 `'` 外零改写——交付值逐字保留是台账口径。

## 出处与许可（PROVENANCE.md 为正本）

- 能力核心 `tabular-export-guard.mjs`：zcode 冻结仓（自有仓）
  `packages/juscite-legal/src/kernel/tabularExportGuard.ts` @ main
  `f532448ca6ea241093094673fee4aeb503b86332` 的 **TS→ESM 转写**（仅剥离类型
  标注，逻辑/注释逐行同源；源件为 .ts 宿主 node22 不能 import，非逐字节
  拷贝情形，如实记账）。源件 SHA-256（CRLF 原样字节）
  `ed04b7ac207124d02766250c3eecbabeb6764494c0718e79e2c3a8e8b17e8128`。
  行为等值性=验收探针 probe-b7-05-export-guard.mjs 以 zcode
  tests/adversarial/s01-csv-formula-injection.mjs 全部 16 场景 + 源仓 vitest
  合同测试 20 负例 payload 逐条对表实证。
- 票面来源更正记账：票文/派单称「engine juscite-legal 包」——engine fork
  检出（.tmp-dsh-study/juscite-engine）`packages/` 实证无 juscite-legal 包；
  juscite-legal 实在 **zcode 冻结仓**（salvage-zcode.md 漏项 #14 同证，业主
  圈定出处即该文档）。zcode 冻结资产 = 工作区 AGENTS.md DSH 铁律 2 明列
  「非插件形态资产」→ 走移植路线装既有插件池（#22 flow 包先例同款；
  零新造注册面/装载器/审批路径/插件格式——plugins.json 行+defineTool
  全部既有机制）。
- 宿主半 `index.js` / 装配件（package.json / cordis.patch.yml / README）：
  本仓新写（Juscite Host half，形态样板 = 池内既有四包
  workspace/skills/docs/flow）。
- 机制出处：源件头注自带声明——竞品情报《2026-11-01 官方开源与兄弟逆向波》
  A 报告 §④ 条 6/7 机制学习（零文本搬运，文案自写）；OWASP CSV Injection
  口径收口。零第三方代码复制，无新增披露面（THIRD-PARTY-NOTICES 零改动）。

## 冗余面不挂载即治理

同包 `src/kernel/` 其余 18 件（bridgeHttpBase / caseGraphModel /
caseTimelineModel / configWriteModel / conflictModel / deliveryChainModel /
diligenceBoardModel / diligenceChronicleModel / diligenceLedgerModel /
diligenceListModel / diligenceSchemaModel / ediscUiModel / flowStudioModel /
layeredMemoryModel / learningModel / researchModel / skillActivationModel /
subscriptionUiModel）与 `src/panels/` 全部渲染面（client 半）+ `test/`
**不进池**（PROVENANCE.md 具名清单）。无 HTTP 面（inject 仅 tools）、无
client 半端、无 vendor 依赖。

## 落点列与消费接线

票面落点列 = #15 导出面（富文本/表格导出）内嵌守卫件。插件化口径下本票
交付 = 守卫能力经宿主挂载落位 + 逐能力验收（对抗 s01 全场景对表）+
#15 交付探针联动零回归（probe-b6-g6-rich-copy.mjs 复跑）；导出面消费接线
（renderer 经工具通道调用守卫）属后续票（#22 document_anchor 消费接线
先例同款）。
