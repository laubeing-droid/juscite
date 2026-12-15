# P06-W08 / A1162

[leo123-tto/case-board](https://github.com/leo123-tto/case-board/tree/231b281ae50d01828acc7bc07cee4f50664584f9) 的 src-tauri/src/llm/global_extract.rs 字段定义和 src-tauri/src/ingest/global_pipeline.rs 语料选择与单回合行为。PolyForm-Noncommercial-1.0.0，上游 LICENSE 和 NOTICE 原文见 LICENSE.txt、NOTICE。原许可限制商业使用。

只核字段与行为。未复制 Rust 或上游提示词。在既有 cases/extraction.js 差量服务上独立实现逐候选定位、未读比例、重抽版本检查、会话绑定与停止。角色和当事人不推断我方，日期和金额按带出处的字符串核对。

## P07-W02 / A1169

同一仓库同一提交（case-ref 231b281ae50d01828acc7bc07cee4f50664584f9，PolyForm-Noncommercial-1.0.0；上游 LICENSE/NOTICE 原文见同目录 LICENSE.txt、NOTICE）的 src/lib/userOverrides.ts 双层覆盖纯函数族 → plugins/dsh-engine/cases/client/extraction-overrides.js。复制后适配三处反例：固定 name|role/date/amount 可变行键改为稳定实体 ID、parseFloat 前缀与浮点金额改为 centsTextOf/BigInt 整数分（5万元=5000000分，不默读5）、坏 JSON 由兜底空对象改为具名 OverridesCorruptError 并保留原差量。原文件未复制留存，未标宽许可。
