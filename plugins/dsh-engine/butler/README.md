# 待办事项与提醒中心

`@juscite/dsh-butler` 把日常待办、业务提醒和只读巡检放在同一处，帮助你从提醒返回真正需要处理的案件、庭期或来件。

待办完成、通知已读和业务事实是不同状态。例如，将庭期提醒标为已读不会把开庭标为已完成；巡检发现材料缺口，也不会自动补写案件材料。

## 从正常界面开始

在 Juscite 应用菜单打开 **待办事项** 或 **提醒中心**：

1. 在待办事项中登记标题、处理日期及关联案件，按需调整、完成、恢复或取消。
2. 从提醒详情打开原始业务记录，核对后再处理；提醒已读状态只影响提醒展示。
3. 使用巡检入口查看期限临近、材料缺口和法源关注项。先检查来源是否可用，再解释结果。

安装、模型设置与访问保护见[用户指南](../../../docs/user-guide.md)。页面实现见 [butler-client.js](client/butler-client.js)。

## 能力与数据归属

| 能力 | 输入与结果 |
|---|---|
| 待办 | 人工登记，或由已有业务来源派生；保存真实任务、来源引用、日期及状态 |
| 提醒聚合 | 从待办、期限、庭期、来件、案源、邮件和费用来源读取事实，生成可回到原记录的提醒 |
| 每日巡检 | 读取案件、准入材料、日程及法源关注项，保存巡检结果和通知记录 |
| 定时与补跑 | 按设置的本地时间检查；保存已运行日期，避免同日重复巡检 |

业务源不可用、需要登录或信息不完整时，结果保留具名状态，不把它们当作“没有事项”。从来源派生待办会核对来源身份；人工改题、改期、状态覆盖不应被后续来源同步静默抹去。

任务与提醒由本包保存；案件、庭期、期限和费用仍由各自业务包保存。巡检不修改这些源事实。具体实现分别在 [tasks.js](tasks.js)、[notifications.js](notifications.js) 和 [index.js](index.js)。

## 开发集成

同源 API 前缀为 `/api/juscite-butler`；通过宿主现有插件 API 桥访问，登录与访问保护沿用 Juscite。

| 接口 | 用途 |
|---|---|
| `GET /state`、`GET /settings`、`POST /settings` | 状态与巡检设置 |
| `POST /patrol` | 人工触发一次巡检 |
| `GET /notifications`、`POST /notifications/refresh` | 读取或重新核对提醒来源 |
| `POST /notifications/read` | 更改通知已读状态 |
| `GET/POST /tasks` | 任务列表与新增 |
| `GET /tasks/board`、`GET /tasks/item` | 正常待办页的列表及详情 |
| `POST /tasks/update`、`/tasks/due`、`/tasks/complete`、`/tasks/delete` | 编辑、日期与既有任务状态操作 |
| `POST /tasks/derive`、`/tasks/derive-state` | 按真实来源引用派生任务、同步来源状态 |
| `GET /tasks/calendar`、`GET /tasks/dashboard` | 日历与首页所需的只读汇总 |

派生请求中的 `origin`、案件及任务标识必须来自真实业务记录。接口的精确字段、分页与错误码以 [tasks.js](tasks.js) 和 [提醒路由](index.js) 的注册函数为准。

模型工具包括 `butler_state`、`butler_patrol_now`、`butler_notifications`；工具返回的巡检结果不是修改源业务的授权。

## 配置与存储

插件行配置用于部署装配；正常用户优先使用页面设置。

| 配置 | 作用 |
|---|---|
| `dailyTime`、`enabled` | 本地巡检时间与启停 |
| `deadlineWindowDays` | 巡检的日期窗口 |
| `evidenceStageExclude` | 材料缺口巡检排除的阶段 |
| `lawWatch` | 具名法源标识及关注说明 |
| `baseUrl` | 提供方回环地址；正常桌面由宿主注入实际地址 |
| `tasksDbPath` | 既有任务数据库的部署覆盖点 |

巡检设置已有持久值时优先使用持久值。任务库定位顺序为 `tasksDbPath`、`JUSCITE_TASKS_BOARD_DB`、`JUSCITE_DATA_DIR/modules/juscite.tasks.board.db`；未取得有效位置会具名失败，不另开一份空任务库。巡检记录使用宿主提供的存储域。

## 使用边界与验证

- 通知、到期和巡检结果都需要核对来源；不表示法律期限、送达或法律效力已被认证。
- 巡检是读取与提示，不自动发邮件、提交材料、结案或完成律师任务。
- 系统通知是否呈现受宿主和系统设置影响；应用内来源与已读记录仍应独立核对。

维护者可从仓库根阅读或运行[巡检探针](../../../probes/probe-114-butler-patrol.mjs)、[来源聚合探针](../../../probes/probe-163-notifications.mjs)和[提醒界面探针](../../../probes/probe-135-notifications-ui.mjs)。探针验证实现行为，不替代真实业务材料与外部服务验收。
