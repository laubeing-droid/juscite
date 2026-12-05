# 案件与客户作业

`@juscite/dsh-cases` 保存案件、案源、咨询、非诉项目、当事人及办案通信，把材料、工作节点和业务来源联系起来。

同一来件、客户或寄送记录如果在不同页面各建一份，后续很难判断哪份是原记录。本包保留真实标识和来源关联；待办、期限、庭期与费用由各自拥有者保存，案件页读取并链接到它们。

## 从正常界面开始

从 Juscite 应用菜单选择所需入口：

| 入口 | 从什么开始 | 保存或查看什么 |
|---|---|---|
| **案件** | 新建案件或打开已有案件 | 主档、流程节点、参与人、材料关联、任务和日程链接 |
| **案源空间** | 登记咨询线索及来源 | 跟进记录、下一跟进日、状态与转案关联 |
| **法律咨询** | 登记咨询事实与处理记录 | 咨询记录、关闭状态及费用同步结果 |
| **非诉与顾问** | 建立项目及服务记录 | 项目、服务过程与合同审查 |
| **当事人** | 新建或选择真实客户 | 档案、案件身份关联及冲突检索与处置记录 |
| **邮件** | 配置已有邮箱账户 | 草稿、收发作业、邮件线程和附件 |
| **快递寄收** | 登记运单及关联案件 | 寄收记录、人工轨迹、附件及跟进待办 |

例如，先保存案件草稿，再核对参与人和冲突提示，补充流程节点；从节点打开已关联任务或日程，完成后回到原记录核对。智能录入的入口在[工作台包](../workspace/README.md)，人审来件和最终案件仍保存在本包。

通用操作、访问保护与备份见[用户指南](../../../docs/user-guide.md)。页面路由和表单以 [cases-client.js](client/cases-client.js) 及其同目录页面文件为准。

## 案件、来源与人工确认

- 主档区分草稿、在办、结案与归档。真实收案沿现有冲突核查流程；保存草稿不等于已完成核查。
- 案源与来件转换复用已有建案入口并保存最终 `case_id`。重复转换返回既有关联；跨包任务同步未完成时保留待同步状态，不另建平行任务。
- 工作节点可以改名、调整顺序、完成或恢复。节点的 `dueDate` 是工作清单日期，不自动等于法定期限；期限与庭期需到各自页面核对。
- 收案日、结案日和其他未知日期保持未登记，不用记录创建时间补成业务事实。
- 标的额、代理费、咨询费及实际收付各有含义，不能互相当作已收款。来源费用的入账结果需检查回执。

首页汇总是对当前登记数据的实时读取，不是历史状态快照。趋势按明确登记的业务日期计算；缺日期、来源或分类的信息会单列。法院和我方角色筛选按已登记值精确匹配。

主要实现为 [registry.js](registry.js)、[workbench.js](workbench.js)、[leads.js](leads.js) 和 [intake.js](intake.js)。

## 合同、当事人和通信的边界

**合同审查**沿正常模型会话处理分段材料，保留逐段意见和原文位置。失败可保留已取得部分，取消后不应继续接纳迟到结果。意见必须由人工选择后才进入 Word 修订导出；定位无效或跨段替换会明确拒绝。模型意见不是已经审定的法律结论。实现见 [contract-reviews.js](contract-reviews.js) 与[文书包](../docs/README.md)。

**当事人与冲突**使用稳定客户标识关联案件，检索结果与专业处置记录分开。名字命中只提供核查线索，不能直接判定利益冲突；手工结论保留复核说明和版本。实现见 [contacts.js](contacts.js)。

**邮件**先保存本地草稿，用户明确确认后才发送。SMTP 接纳、部分接纳、失败和结果不明会分别记录；接纳不表示已送达或已阅读。IMAP 同步的账户、UID 与协议认证也不等于发件人的法律身份认证。密码经现有本机凭据桥处理，实际网络经过已有外发控制。实现见 [mail.js](mail.js)、[mail-transport.js](mail-transport.js) 和 [mail-worker.py](mail-worker.py)。

**快递寄收**保留登记或导入来源。生成跟进待办需要明确处理日，并关联已有案件工作节点；签收不会自动完成律师待办。本包不执行真实寄件，也不把人工轨迹冒充承运商核验结果。实现见 [couriers.js](couriers.js)。

## 开发集成

同源 API 前缀为 `/api/juscite-cases`。以下是能力分组，完整方法和字段以对应注册函数为准，`*` 不表示接受任意子路径。

| 接口组 | 主要输入、输出与实现 |
|---|---|
| `/workbench/meta`、`/workbench/cases`、`/workbench/case`、`/workbench/save` | 正常案件页主档与元数据；见 [workbench.js](workbench.js) |
| `/workbench/node*`、`/workbench/links`、`/workbench/closure-fee` | 工作节点及真实跨包关联 |
| `/cases*`、`/clients*`、`/parties/*`、`/stages/*`、`/notes/*`、`/conflicts*` | 既有案件、客户、参与人和冲突合同；见 [registry.js](registry.js) |
| `/leads*`、`/consultations*` | 线索跟进、转换和咨询；见 [leads.js](leads.js)、[consultations.js](consultations.js) |
| `/nonlit*`、`/nonlit/reviews/*` | 非诉项目、服务及审查作业；见 [nonlit.js](nonlit.js) |
| `/clients/profiles`、`/clients/profile`、`/clients/link` | 客户档案与身份关联；见 [contacts.js](contacts.js) |
| `/mail/*`、`/couriers*` | 邮件账户、草稿、作业、寄收记录与导入导出 |
| `/intake*` | 来件保存、状态及人工确认转换；见 [intake.js](intake.js) |
| `/evidence*`、`/manifest` | 证据材料、文件区与案件准入材料；见 [index.js](index.js) |
| `/dashboard-summary`、`/notification-sources` | 首页及提醒的来源投影 |

写入接口按其合同携带当前 `expectedRevision` 或版本号；返回冲突后应重新读取并让用户核对，不用旧表单覆盖。来件首次转换需要 `confirm_review:true`，金额未知不能当作零，待办“已关联”也不表示任务已完成。

模型工具 `case_risk` 读取本包保留的可解释风险实现；它不等于全部上游工具均已挂载，也不代替正常案件主档及人工核查。来源保留情况见 [PROVENANCE](../PROVENANCE.md)。

## 配置与存储

正常桌面由宿主提供运行数据根。开发装配的 `config.dataDir` 或 `JUSCITE_DATA_DIR` 决定既有模块数据位置：案件主库 `modules/juscite.cases.registry.db`、客户库 `modules/juscite.clients.book.db` 及案件文件区。

部署覆盖点为 `JUSCITE_CASES_REGISTRY_DB`、`JUSCITE_CASES_REGISTRY_ROOT`、`JUSCITE_CLIENTS_BOOK_DB`；证据面另有 `JUSCITE_EVIDENCE_DB` 等既有覆盖点。精确优先级以 [resolveRegistryPaths](registry.js) 和 [证据存储入口](index.js) 为准。缺数据根会具名失败，不静默创建第二份案件主档。保留的风险工具另沿 `config.dataDir`、`JUSCITE_CASES_DIR` 或 `DSH_HOME` 下风险库定位；正常案件主档的保存不应被当作风险库已自动同步的证据。

案源、咨询、项目、来件和通信复用本包的案件来源及已有库；任务、日历与费用的事实仍归其业务拥有者。备份应使用正常工作台入口，不复制某一个数据库文件就声称完整恢复所有材料和凭据。

## 维护与验证

正常案件链见[工作台探针](../../../probes/probe-167-case-workbench.mjs)与[案件界面探针](../../../probes/probe-167-case-ui.mjs)；通信与来源链分别见[邮件探针](../../../probes/probe-173-mail.mjs)、[快递探针](../../../probes/probe-174-couriers.mjs)和[人审来件探针](../../../probes/probe-142-intake.mjs)。

这些入口用合成材料验证实现。它们不证明真实邮箱的外部送达、真实寄件、案件事实真实性或所有法律判断正确。
