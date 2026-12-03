# @juscite/dsh-data-provider

Juscite 案件/日程读面的**提供方插件**（#122 步6，验收⑤；来源=本仓新写，非上游拷贝——见
`plugins/dsh-engine/PROVENANCE.md` 对应节）。
#114 butler 建包随票追加 `/manifest` `/law` 两读面（同一提供方模式只读扩面，
消费方=butler 巡检三规则；跨票记账见 PROVENANCE.md #114 节）。

## 职责

把 runtime 既有读路由（hub 模块数据面）聚合为 DSH 标准同源 HTTP 读面：

| 提供方路由（只读 GET/HEAD） | 回环上游（runtime 既有读路由） |
|---|---|
| `/api/juscite-data-provider/state` | —（自描述） |
| `/api/juscite-data-provider/cases?limit=` | `GET /v1/juscite.cases.registry/cases?limit=` |
| `/api/juscite-data-provider/cases?q=` | `GET /v1/juscite.cases.registry/cases/search?q=` |
| `/api/juscite-data-provider/cases?id=` | `GET /v1/juscite.cases.registry/cases/:id` |
| `/api/juscite-data-provider/schedule?limit=` | `GET /v1/juscite.schedule.board/events?limit=` |
| `/api/juscite-data-provider/schedule?date=YYYY-MM-DD` | 上游列表 + 本地 start 日期过滤 |
| `/api/juscite-data-provider/manifest?caseId=`（#114 追加） | `GET /v1/juscite.cases.registry/cases/:id/manifest` |
| `/api/juscite-data-provider/law?wjbs=&as_of=YYYYMMDD`（#114 追加） | `GET /v1/juscite.law.library/effectivity?wjbs=&as_of=` |

## 数据源 = 回环，不开 runtime 后门

专利工作台的 `GET /patents?q=&field=&page=&pageSize=` 原样回环
`/api/juscite-patent/search`，沿当前会话与拒绝跳转的同一读面。范围只为用户明确导入的
本地著录记录，来源、分页覆盖及 `legalIdentity: UNVERIFIED` 均保留；不冒充官方全库。

插件进程内发 HTTP 到本 runtime（`127.0.0.1:<port>`），走标准 Bearer 鉴权面
（`--insecure` 态免凭据）。地址/凭据由 serve-entry 挂载前注入进程环境：

- `JUSCITE_RUNTIME_URL` — `http://127.0.0.1:<port>`（步6 具名接线；键名与
  `runtime/src/tools/runtime-face.ts` 的 stdio MCP 执行臂同名同义）
- `JUSCITE_RUNTIME_TOKEN` — spawn 环境在场即用；临时 token 态由 serve-entry 注入

回环归类依据：`runtime/src/modules/airplane-gate.ts` 头注「loopback 127.0.0.1
本机自进程，不出网，不过闸」。runtime 侧**零新增数据路由**（I-1 表保持步3
基线 253 行，唯一 #122 追加=分派行 `* /v1/dsh/plugin-api/*`）。

## 消费方契约（标准接口）

任何消费方经标准分派行调用（与 DSH client 同一面，真实 HTTP）：

```
GET http://127.0.0.1:<port>/v1/dsh/plugin-api/api/juscite-data-provider/cases?limit=50
Authorization: Bearer <token>   # --insecure 态省略
```

壳侧 IPC/渲染面的消费先例见 `shell-source/src/main/template-library.ts`（#122 步7
模板归一：壳 templates:* IPC 改道 docs 插件同源 API，同一分派行通道）。

## 诚实边界（不冒充）

- **日程无 caseId 维度**：runtime 日程事件与案件无关联字段（cases-registry 模块
  头注具名）；案件↔日程关联域 = `@juscite/dsh-schedule-links`（links/reminders
  自有库），聚合不在本件范围。
- **零存储零写面**：只读聚合；上游写路由（POST/PATCH/DELETE）不桥接。
- **上游不可达 = 具名状态码透传**：未配置回环地址 503；上游 404/400 原样透传；
  不用空数据冒充成功。
- **无模型工具**：catalog 保持步4 基线（41 条 juscite-dsh 记录）；读面面向
  插件/壳消费方，不进模型工具面（如需后续按池内 on-request 口径另开票）。
