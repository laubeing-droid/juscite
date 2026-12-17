# upstream/doc-bridge/apps/buddy/service/src/web — doc-bridge 搜索原件与许可

来源仓库：doc-bridge（`<local>/1.法律工作区\竞品情报工作区\产品\juscite线\1-关注\doc-bridge\20261206_克隆\doc-bridge`，
提交 af35c33d57f2d559584040d1ab7b68596a7ed8c4，package.json 0.7.0）。许可：AGPL-3.0（仓根 LICENSE 全文原样存
本目录 `LICENSE.txt`，原目录无单独 LICENSE/NOTICE）。不得把本目录文件或由它们改成的文件标成 MIT 或其他宽许可。

## P13-W06（A1120 / A1121）逐字复制原件

- `NativeWebSearch.ts` ← `apps/buddy/service/src/web/NativeWebSearch.ts`（逐字节复制；executed 标记与错误码不改）。
- `webSearchBackends.ts` ← `apps/buddy/service/src/web/webSearchBackends.ts`（逐字节复制）。
- `deepseekNativeSearch.ts` ← `apps/buddy/service/src/web/deepseekNativeSearch.ts`（逐字节复制）。
- `piNativeSearch.ts` ← `apps/buddy/service/src/web/piNativeSearch.ts`（逐字节复制）。

适配落点不在本目录改原件：实际可执行实现由 `plugins/dsh-engine/workspace/web-search.js`（public 后端解析/native
结果校验/workspace_web_search 工具注册）与 `plugins/dsh-engine/workspace/web-network.mjs`（resolvedAddressFetch
解析地址 pinning + 重定向逐跳复查 + 本机 HTTP CONNECT 代理）另行实现并接线。AGPL-3.0 强著佐权：对外分发或联网
提供服务须以同一许可公开相应源码或另获授权。

## P07-W13（K0114）运行面移植（不复制本目录原件，适配实现另落 web-search.mjs）

本包不改本目录任何原件（AGPL-3.0 原件仍保持 P13-W06 逐字节状态）：`plugins/dsh-engine/workspace/web-search.mjs`
把四件原件的后端/collector 逻辑机械转 JS（NativeSearchResultCollector、DeepSeekSearchCollector、nativeWebSearch、
buildNativeSearchRequest、piNativeSearch、deepSeekSearchPayload、publicWebSearch/tavilySearch），改四处边界：
fetch→本机出站面、模型调用→现 Models、凭据→现插件 config/keychain、搜索记录→owner 的 source-aware 记录
（search_executed 字段）。该派生文件沿用 AGPL-3.0 来源义务，不得标 MIT 或其他宽许可；public HTML 解析/空态/
限流等原语复用同包 `web-search.js`，不重复实现第二套。
