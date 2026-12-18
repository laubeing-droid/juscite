## P08-W51 · 执行与财务来源

独立实现，原件仅用于辨明业务行为和验收输入。没有搬入三方源码、冻结利率表、UI、模板或第三方二进制。沿用本仓整数分算法、现有利率核验、打包与文档版本接口。以下授权只描述对照来源，未将原仓代码按本插件许可再授权。

- A0805、K0411 对照 https://github.com/leo123-tto/case-board 的 231b281ae50d01828acc7bc07cee4f50664584f9，src/modules/tools/lib/interestCalc.ts。PolyForm Noncommercial License 1.0.0。Required Notice: Copyright © 2026 江苏case-ref(无锡)律师事务所 · case-ref (https://lawtools.top)。本地 interest-calc.js 按日期分段，逐次改变清偿后本金，迟延加倍部分单列。未复制利率数据。
- A0526、A0531、A0564 对照 https://github.com/court-directoryorg/court-directory-org 的 06446b7b07cea9877f6c50fa1a7ef568b849c4d1，ArchiveFilePanel、TimesheetService、ClaimInterestCalculator 与 PaymentSplitCalculator。仓根 LICENSE 为 AGPL v3。财务聚合、工时与分配在 calc 自有 SQLite 事务内实现。
- A0398、A0560 对照 https://github.com/Lawyer-ray/element-templatesHybridSystem 的 4c0ded904c5c63a15c5820ac5e2c9df8c522a596，backend/apps/cases/models/case.py、execution_request_service、execution_request_interest、contracts 付款及发票业务。Copyright (c) 2026 HuangSong。该版本 LICENSE 后附使用限制，冲突时限制优先，不能按普通 MIT 分发。仅对照案号、候选字段、收付及关联状态。
- 外部工程经验参考 https://github.com/tigerbeetle/tigerbeetle/blob/main/docs/reference/transfer.md 的转账标识与更正思路。本包没有引入该项目代码或数据库。

法律适用、计费合法性、税票真实性与款项实际支付均为 UNKNOWN。付款与票据记录只作内部登记，不发起付款、扣费、开票或外发。
