# @juscite/dsh-butler（#114 butler 管家插件建包；吸收 #99）

「主动巡检/提醒/通知」功能点的**整合壳**（插件整合矩阵 v3 域 8；#99 业主四问
已答：每日定时/只读零动作/应用内+桌面通知/期限+证据缺口+法条变更三规则起步）。

## 三巡检规则（只读零动作）

| 规则 | 读面（经提供方标准接口，全 GET） | 判定 | 通知 kind |
|---|---|---|---|
| 期限临近 | `…/schedule`（M09 日程事件） | 事件日 ∈ [今日, 今日+deadlineWindowDays] → 临期；< 今日 → 过期未销 | `deadline` / `deadline_overdue` |
| 证据缺口 | `…/cases` × `…/manifest?caseId=` | 在案案件准入 manifest 缺省（404）= 缺口候选 | `evidence_gap` |
| 法条变更 | `…/law?wjbs=&as_of=`（law-library L06 效力面） | 关注清单行基线 status_code：03/04/05→变更、02→尚未施行、未命中/闭集外→UNKNOWN | `law_change` / `law_not_yet` / `law_unknown` |

诚实边界（不代判不冒充）：
- 证据缺口的「材料清单 vs **已登记**逐份比对」——已登记侧 = M05 evidence
  registry pending（cases detail 域 `pendingModules` 具名），本包只做「manifest
  在案性」判定，不冒充逐份核查通过。
- 法条变更取 **基线效力状态**（lccc SXX 闭集）；时点窗口/signs_current 不冒充
  时点比对。自动从案件文书抽取引用法条=引用引擎域（残项）；v1 用设置面
  `lawWatch`（`{wjbs, label?, caseRef?}`）显式关注清单。
- 日程事件无 caseId 维度（data-provider 注记同源）；schedule-links 案件关联账
  富化=残项。阶段为自由文本，本包不代判「在办」——`evidenceStageExclude`
  设置供终局阶段排除（缺省空=全扫描）。
- 某规则读面失败 = 该规则具名 `patrol_error` 通知（fail-closed 不静默），其余
  规则继续。

## 数据通道（#94 第六节工程裁定）

插件读主程序数据 = **提供方插件经标准接口**，不在 runtime 开专用数据后门。
本包=消费方，只读 `GET /v1/dsh/plugin-api/api/juscite-data-provider/*`
（#122 步3 分派行；地址/凭据=同一 env 注入面 `JUSCITE_RUNTIME_URL`/
`JUSCITE_RUNTIME_TOKEN`，缺省=具名 503 不冒充空数据）。
manifest/law 两读面为 #114 随本票对 data-provider 的**追加读面**（同
loopbackRead 既有模式，只读 GET/HEAD；跨票记账见 PROVENANCE.md）。
票面原文「M09/schedule-links/cases/law-library 经 ctx hub 柜台」按
2026-11-24 裁定改走本通道（hub 无业务数据柜台，AUDIT-CONSISTENCY-20261123 H3）。

## 定时自持（插件内 scheduler，不新造宿主注册面）

- `setInterval` 60s（unref）+ 挂载后 3s 宽限首查；`dailyTime`（HH:MM 本地）
  到点 + `lastRunDate`（meta 表持久化，重启不重跑）≠ 今日 → 当日巡检一次；
  日间启动错过时点 = 首个到点 tick 补跑。
- 启动序宽限：提供方地址未注入（serve-entry 在 listen 回调才注入端口，晚于
  挂载）= 调度面暂跳并具名 `lastSchedulerError`，下个 tick 重试——boot 瞬态
  不冒充「巡检失败」刷通知；**手动巡检无宽限**，读面失败=具名 patrol_error。
- 设置面：`GET/POST /api/juscite-butler/settings`（闭键：`dailyTime`/`enabled`/
  `deadlineWindowDays`/`evidenceStageExclude`/`lawWatch`；清单行 config 可作
  首启种子，已存设置优先）。

## 通知面（应用内+桌面）

- 通知落本包域存储 outbox（G5 storageDomain，
  `<dataDir>/dsh-plugins/storages/butler_state.json`），行含
  `{kind,title,body,ref,channels:{inApp:true,desktop:true},createdAt}`；
  title/body 对齐 host.notification capability 消费面主键（schedule-board
  ReminderDecision.notification 同款）。同日同发现幂等去重（reminder_dispatch
  去重账同款）；outbox 有界 200（删最旧）。
- 读面：`GET /api/juscite-butler/notifications` + `butler_notifications` 工具；
  触发面：`POST /api/juscite-butler/patrol` + `butler_patrol_now` 工具（同一
  巡检核）；观测面：`GET /api/juscite-butler/state`。
- **壳侧接线=残项具名**：壳轮询（renderer→plugin-api→`notification:` IPC）
  属 U04 既有链的壳侧动作，本包零壳改动、不冒充已送达（channels 标记即
  消费面契约）。

## 只读纪律（#99「只读零动作」）

- 业务面全 GET 零写：provider 读面 GET/HEAD-only；上游写路由零桥接。
- inject 无 `approval`（不过审批闸）；events 不订阅不发射。
- 本包唯一写 = 自身域存储（outbox/settings/runs/meta）——管家自身账本，
  非业务数据。

## 工具面（2，ctx.tools.register → EXACT-NAME → 审批门既有链）

| 工具 | 策略 | 说明 |
|---|---|---|
| `butler_patrol_now` | on-request | 手动「立即巡检」：三规则当场跑一遍，返回报告+本次新落通知。 |
| `butler_notifications` | auto | 通知面读出（新→旧，limit 1..500 缺省 50）。 |

## 形态

- 四件套：`index.js` + `package.json` + `cordis.patch.yml` + `README.md`；
  模块 id `juscite.bridge.juscite-butler`（patch 行 id `juscite-butler`）。
- 来源=**本仓新写**（#114 施工票；非上游拷贝，SHA 随 git 提交自证）——
  见 `plugins/dsh-engine/PROVENANCE.md` butler 节。
- 探针：`probes/probe-114-butler-patrol.mjs`（挂载/三通知全到/零写面/
  定时设置面/工具面出口五段）。
