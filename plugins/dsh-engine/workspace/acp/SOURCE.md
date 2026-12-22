# P12-W82 / ACP stdio bridge (A1046)

- 主体来源：`@deepseek-ai/dsh-acp` `0.2.2-rc.5`（MIT，`Copyright (c) 2026 DeepSeek`，本目录原样保留 `LICENSE.txt`）。
- 原始文件：`src/index.ts`、`src/session.ts`、`src/content.ts`、`src/codec.ts`、`src/updates.ts`（均来自本机 DSH 提取目录 `extracted/dsh/node_modules/@deepseek-ai/dsh-acp/src/`）。
- 行为差异参照（未复制任何文件）：`hermes-acp-a58c96e`（`server.py`、`permissions.py`、`edit_approval.py`；来源仓库无许可文件＝未授予复制权，**未复制原文件**）。

## 适配说明

- `acp/content.mjs` ← `src/content.ts`（MIT）：保留 canonical RFC 4648 base64 图片校验与 MIME 白名单，图片先经 `POST /v1/attachments` 登记为 `attachmentId` 引用再随 turn 传递（不 base64 直塞 prompt）；`audio`/`resource`/未适配 MCP 挂载类型返回具名 `AcpContentError`。
- `acp/stdio.mjs` ← `src/index.ts` + `src/session.ts` + `src/codec.ts` + `src/updates.ts`（MIT）：剥离 Cordis/DSH AgentLoop 宿主调用（`agents`/`llm`/`sessionPersistence`/`sessions`），改为薄 HTTP/SSE 桥接到现 runtime：
  - `GET /v1/threads`（按 `allowedThreadIds` 白名单过滤）
  - `POST /v1/threads`（`session/new`，`sessionId === thread.id`）
  - `GET /v1/threads/:id`（`session/load` 先回放全部历史 `session/update`，再返回响应；未知 session 返回 `unknown session`，不新建）
  - `POST /v1/attachments` + `POST /v1/threads/:id/turns` + `GET /v1/threads/:id/events?since_seq=...`（SSE 事件流）
  - `POST /v1/threads/:id/turns/:turnId/interrupt`（`reason: 'user-stop'`）
  - `POST /v1/approvals/:id`（单次 `allow-once`/`reject-once`；未知 option/超时/取消/断线一律 fail-closed 拒权并区分 `timeout` 与 `user_denied`；按 session/thread 隔离未决批准，不跨线程代批）
- 外部依赖说明：`workspace/package.json` 在 `optionalDependencies` 声明 `"@agentclientprotocol/sdk": "1.4.0"`（宿主 `DshPluginHost.mountPackage` 对未进锁闭包的 `dependencies` 硬拒；离线环境未预装该包时，`stdio.mjs` 通过动态探测使用内置等价 JSON-RPC 2.0 NDJSON stdio 传输适配，`sdkLoaded: false` 仅写 `stderr` 诊断），不污染 `stdout`，不新增监听端口。
