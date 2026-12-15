# upstream/upstream-doc-tools 来源登记（P02-W04 D011）

- 来源仓库：upstream-doc-tools（PolyForm-Noncommercial-1.0.0；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/upstream-doc-tools/20261206_克隆/upstream-doc-tools/`）。
- 许可：PolyForm-Noncommercial-1.0.0（`LICENSE.txt` 为 upstream-doc-tools 仓根 LICENSE 全文复制）；不标 MIT/宽许可。
- 本目录文件：`inline-completion.js`——原 `apps/desktop-upstream-doc-tools/src/main/services/write-inline-completion-service.ts` 的纯 prompt 闭包（原文件 46-51、119-374 段）与 action 解析闭包（382-522 段）去类型转 JS；不搬 535 行后的直接 HTTP/API key/调试正文数组/第二 retrieval 服务。
- 按 D011 修正点：空响应不落到 edit 空 replacement（不删原段）；EDIT action 缺 editTarget 抛具名 `edit_target_missing`；JSON fallback 不吞该错转普通插入。`resolveMode`/`formatRecentEditAge`/marker 常量随闭包保留。
- 宿主薄接见 `plugins/dsh-engine/docs/inline-completion.js`（12s 同值超时、现 Pi 请求/取消、关闭开关零请求、同 scope 旧建议不覆盖）。
