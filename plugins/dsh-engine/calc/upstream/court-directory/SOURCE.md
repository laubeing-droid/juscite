# P02-W55 · 分级催告与内部账单

行为参照 [court-directoryorg/court-directory-org](https://github.com/court-directoryorg/court-directory-org/tree/06446b7b07cea9877f6c50fa1a7ef568b849c4d1)，许可 AGPL-3.0。LICENSE.txt 逐字保留上游根目录 LICENSE。未引入 Java 程序、界面资源或运行时依赖。外部分发及网络服务前复核该许可与对应源码提供义务。

服务端路径以 court-directory-server/court-directory-server-ejb/src/main/java/com/jdimension/court-directory 为根。

- A0529 参照 services/DunningStagePlanner.java 第 705、775、823 行和 services/ClaimLedgerService.java 第 1853、1875、1884 行的阶段计算、发出与费用计划。calc/dunning.js 用本地日期和整数分独立实现，剔除截止日后发出事件，冻结发出版本。费用、起息、签收分开复核，未接正式债权台账时余额与法律效果未知。
- A0530 参照 server/utils/InvoiceNumberGenerator.java 第 683、729–850 行及 services/InvoiceService.java 第 786、862、898、946、1162 行。calc/invoices.js 用 SQLite 事务、池授权和唯一约束取号，以整数分和有理数量冻结明细。日期和序号标记只作内部编号，原税票按文件与文本另存。查询先按可见范围筛选后分页，汇总与导出沿用该条件。
- 客户端路径 court-directory-client/src/main/java/com/jdimension/court-directory/client/configuration 下 DunningStageDialog.java 第 1037 行、InvoicePoolsSetupDialog.java 第 1233 行、InvoicePositionTemplatesSetupDialog.java 第 1031 行，参照配置项与预览行为，在现有 calc/client/calc-client-source.js 上使用宿主 React 独立实现。
