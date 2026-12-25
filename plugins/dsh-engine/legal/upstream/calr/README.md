# 律师授权的公开法规 JSON

CALR 0a29dcb63e4a5999b526cb529e31de95b702527b 的许可未确认。此目录仅存接线说明与来源登记，未安装任何真实法规。使用者应核实材料使用和处理权限，再选择公开法规 JSON 并显式确认。禁止导入涉及私密案件的材料。

一部法规或法规数组均可。示例纯属合成。

```json
{"country":"TH","countryName":"泰国","id":"demo","title":{"en":"Demo"},"language":"th","coverage":"full","effectiveDate":"2020-01-01","versionDate":"2020-01-01","validThrough":"2021-01-01","source":{"url":"https://example.invalid/demo"},"articles":[{"no":"๔","dupIndex":1,"text":{"th":"ข้อความ","zh":"机器译文"}}]}
```

原文使用 text.orig、text_orig、original 或明确语种字段，译文使用 text.zh、text_zh 或 translation。分款使用 paragraphs 数组，按 no 定位，original 必须能在本条原文中回查。相同条号需显式区分 dupIndex。覆盖标记 catalog 表示仅目录。时点没有足够依据时保留缺口。

原文索引按来源、法域、法规 ID、版本和语种更新，重导后旧报告仍保留技术储备原型本信息，禁止用新原文替代。核验的主张须能唯一定位于给定案件和底稿版本，以分号、换行或句号拆分要件。AI 译文及多数票不构成法律真实性、现行性证明。
