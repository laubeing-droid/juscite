# 多空间（工作区）与访问权限：WeKnora 实测记录 + 官方口径

> 取证路径：`docs/RBAC说明.md`、`docs/共享空间说明.md`。用 GitHub API 取 raw 时**中文文件名要 URL 编码**，
> 例如 `https://api.github.com/repos/Tencent/WeKnora/contents/docs/RBAC%E8%AF%B4%E6%98%8E.md`
> （`raw.githubusercontent.com` 在本机被限速，`api.github.com` + `Accept: application/vnd.github.raw` 可用）。
> 下文标「实测」的条目都是在真实实例（`http://192.168.73.128`）上跑出来的。

## 一、空间是什么

空间 = tenant / workspace，是**隔离单位**：知识库、模型配置、成员、API Key、存储配额、审计日志都以空间为单位。

实测当前实例：

| 项 | 值 |
|---|---|
| 空间 ID / 名称 | `10000` / `laws's Workspace`（看 UI：设置 → 空间 → 空间信息） |
| 存储配额 / 已用 / 使用率 | 10 GB / 5.99 MB / 0.06%（59 份卷宗 + 61 条 FAQ 的全部开销） |
| 空间 ID 的可见处 | FAQ 导入任务 ID 前缀：`faq_import_10000_…` |
| 知识库归属 | 每个 KB 属于一个空间；实测 3 个 KB 全在 10000 |
| 创建时间 | UI 空间信息页可查（本实例 2026/09/16） |

UI 的「设置」左栏按组摆放：**账户**（常规设置 / 用户信息 / 我的记忆 / 沙箱密钥）、
**空间**（空间信息 / 成员管理 / 消息管理 / 长期记忆）、**模型**（模型管理 / Ollama / WeKnora Cloud）、
**发布集成**（IM 集成 / 网页嵌入 / API 集成 / Chrome 插件 / Claw Skill）、**数据与扩展**（向量数据库引擎）。
模型管理与 API 集成就在这里——「embedding 模型」「API Key」的来源。

## 二、建空间（实测）

```bash
curl -X POST "$BASE/tenants" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"2026-002_某客户买卖合同","description":"该客户全部案件"}'
# → {"data":{"id":10007,"name":"权限演示空间","status":"active",
#            "storage_quota":10737418240,"storage_used":0,"retriever_engines":{...}}}
```

- 只有 `name` 必填（空 body 报 `createTenantRequest.Name` required，是探测端点是否存在的安全手法）；
- 返回独立 `storage_quota`（`10737418240` = 10 GB）；新空间配额独立，不占用原空间；
- **创建者自动成为该空间 Owner** —— 实测紧接着 `GET /tenants/10007/members` 返回自己 `role=owner, status=active`。

## 三、切换空间：所有跨空间访问的前置动作（实测）

```
带 10000 的 token 访问 /tenants/10007/members
→ 403 {"code":1002,"message":"Access denied: URL workspace does not match the active workspace"}
```

```bash
curl -X POST "$BASE/auth/switch-tenant" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"tenant_id":10007}'
# → {"success":true,"message":"Workspace switched","token":"<新 JWT>","user":{...}}
```

- **换发新 token**，之后所有请求作用于该空间；
- 隔离效果实测：空间 10000 可见 **3 个**知识库 → 切到 10007 可见 **0 个**；
- 演示/脚本切换完**要切回**并把新 token 写回统一位置，否则后续脚本全 403；
- UI 等价动作 = 右上角**工作区切换器**（左侧显示当前空间角色徽章 / 设置入口 / 退出）。

## 四、成员与角色

| 接口 | 说明 |
|---|---|
| `GET /tenants` | 列出你有成员身份的空间 |
| `GET /tenants/{id}/members` | 返回**嵌套结构** `{"data":{"members":[…],"page":1,"page_size":20,"total":1}}`；成员字段 `user_id / email / username / role / status / joined_at` |
| `POST /tenants/{id}/members` | 邀请成员，必填 `email` + `role`（空 body 报 `addMemberRequest.Email`、`addMemberRequest.Role` required）；对方在「待接受的邀请」中确认 |

空间 RBAC 四级角色（官方 `docs/RBAC说明.md`）：

| 角色 | 能做什么 |
|---|---|
| `viewer` | 仅读；不能发起任何变更 |
| `contributor` | 可变更**自己创建**的资源（KB / Agent）；他人资源等同 viewer |
| `admin` | 可变更空间内**任意**资源；管理成员；配置共享基础设施（模型、解析器、存储、向量库） |
| `owner` | admin 全部 + **删除空间**；每空间**至少一位**（可多位，降级只在会失去最后一位时才被拒） |

层级 `viewer < contributor < admin < owner`。UI 端是**后端守卫的镜像**：会被 403 的按钮直接隐藏。
权限不对称要点：**只有 Owner 能新增/移除成员**；成员管理页同时展示「待接受的邀请」与「空间成员」，
右上角有审计日志入口。写操作用 `editor`/`admin` 的说法出现在 API 文档里，具体以实例的成员管理页为准。

三条例外 / 自愈：

- **API Key 调用**：`X-API-Key` 合成的虚拟用户在其所属空间内**固定为 admin**（仅删空间仍需 owner）→ 脚本集成方便，Key 别外泄；
- **跨空间超管**：`User.CanAccessAllTenants=true` 且 `enable_cross_tenant_access=true` 时，用 `X-Tenant-ID` 头切换，
  等同目标空间 admin，**无需成员身份**（默认关闭）；
- **孤儿空间自愈**：空间内没有任何活跃成员时，首位通过认证的真人自动晋升 owner（防锁死）。

**资源归属模型**：KB / Agent 有 `creator_id`（老数据回填为该空间的 Owner；空串/NULL = 「空间共有，仅 admin+ 可变更」）；
子资源沿归属链回溯：`chunk → knowledge → kb → knowledge_bases.creator_id`。

## 五、准入模式（决定「谁能进来」）

`config/config.yaml`：

```yaml
tenant:
  enable_rbac: true                  # 默认 true；false = 仅记录不拦截（灰度窗口）
  enable_cross_tenant_access: false  # 跨空间超管开关
auth:
  registration_mode: self_serve      # 默认：任何人可注册，自动建空间 + Owner 成员
                                     # invite_only：禁止公开注册，新用户必须被邀请进入
audit:
  retention_days: 90                 # 审计日志保留天数；0 = 不清理
```

环境变量（优先级高于 YAML）：`WEKNORA_TENANT_ENABLE_RBAC`、`WEKNORA_AUDIT_RETENTION_DAYS`；
`registration_mode` 无专属变量，沿用历史的 `DISABLE_REGISTRATION=true`（启动时强制切成 `invite_only`，
保证后端 API 与前端注册入口一致）。启动日志会打印本次实际生效的配置与覆盖来源。

**面向律所/企业正式使用建议 `invite_only`** —— 默认模式下外部人自行注册就会建出自己的空间并成为 Owner。

## 六、共享空间（Organization）：跨空间「不用切换」的唯一路径

与空间 RBAC **正交**：共享空间不持有任何资源，只记录「某 KB / Agent 以某权限被共享到某空间」，
资源归属与 `creator_id` 不因共享而改变。

| 项 | 规则 |
|---|---|
| 共享后对方看到什么 | **在自己的「知识库列表」里看到并打开**共享给自己的 KB，对话/智能体场景可直接选用 → **不需要切换空间** |
| 共享权限 | 只读（viewer）/ 可写（editor）两档；实际能力再受成员在共享空间内的角色限制 |
| 一库多享 | 同一 KB 可共享到多个共享空间，各自独立设权限（如 A 只读、B 可写），互不影响 |
| 谁能发起 | 只有**库所属空间**的用户，且必须是目标共享空间的 `admin` / `editor` —— **只读成员连自己的库也不能共享** |
| 谁能改 / 撤 | 发起人可改（只读 ↔ 可写）可随时撤；**目标空间 admin** 也能撤该空间下任意共享（含他人发起的） |
| 共享空间内角色 | `admin`（空间设置、成员、邀请码、共享全面管理）> `editor`（可编辑空间内共享的 KB、可把自己的 KB 共享进来）> `viewer`（仅查看与检索） |
| 人数上限 / 邀请码 | 共享空间有成员人数上限与邀请码机制（含有效期、是否需审批），由空间 admin 管理 |

访问判定顺序（官方给出，源文件 `internal/middleware/kb_access.go`）：

```
KB 属于我当前空间？ ──是──► 走空间 RBAC（角色 + creator_id 决定能否写）
        │否
        ▼
KB 通过共享空间分享给我所在的空间？ ──否──► 403 / 404
        │是
        ▼
我在该共享空间是 viewer？ ──是──► 只读 ── 否 ──► 按共享时设定的只读/可写执行
```

即：**跨空间的写操作要同时穿过「共享空间权限」与「源空间 RBAC」两道闸口**。
共享**不会**绕过源空间 RBAC：源空间里标记为「仅 admin+ 可写」的库（如 `creator_id` 为空的共有库），
即使共享时给了「可写」，外空间成员也只能读——因为没人能跨空间成为源空间的 admin。
审计也分开：空间内角色变更写 `audit_logs`（`rbac.member_*`），共享关系变更由共享空间自身的接口记录。

## 七、「查知识库要不要切空间」——标准答法

| 情形 | 结论 |
|---|---|
| 同一空间内查库 | **不用切换，一个界面**；同一次提问可**同时挂多个库**（跨库召回，`knowledge_base_ids` 是数组） |
| 换到别的空间查 | **必须切换**（UI 工作区切换器一键；API `POST /auth/switch-tenant`），界面与库列表随之变化；硬隔离 |
| 想「不切换」用别的空间的库 | 走**共享空间**把库共享过来 → 出现在自己的知识库列表里，直接选用 |

一句话：**同一空间 = 一个界面、可同时挂多个库；跨空间 = 要么切换，要么把库共享过来（共享后就不用切了）。**

配套要主动说明的两点：①「界面里看到几个库，取决于你在哪个工作区」——用户看到某个库"消失"时先问是不是切了空间；
②切换是**一键、几秒**的事，但**数据不会跟着走**（各空间知识库完全隔离）。

## 八、律所场景的切分建议

| 目标 | 做法 |
|---|---|
| 一个界面里查所有事 | ① 最省事：同一空间下建多个知识库（对话时一起挂）；② 或分空间 + 共享空间横向共享 |
| 必须严格隔离（客户冲突审查、保密分级） | 按客户/案件分空间、**不共享**；查别的案子时切换工作区（一键） |
| 折中（推荐） | **按客户/案件分空间**（隔离合规）；把**通用资产**（法律法规、类案裁判规则、办案模板）放在一个「所内公共空间」并**共享给各客户空间** → 日常在客户空间办案，通用知识自动可见，涉密资料仍互相隔离 |
| 人员分配 | 主办律师 owner/admin；协办与助理 contributor；实习生与外部顾问 viewer；脚本集成单独签发 API Key（空间内等同 admin） |
| 配额提醒 | 10 GB/空间对纯文本几乎无压力（本实例 59+61 条只占 5.99 MB），但扫描件、照片、音视频原件的体积会迅速吃掉配额 —— 原件留在文件系统/NAS，只把转录文本入库 |

## 九、踩坑速查

- 拿 A 空间的 token 访问 B 空间的资源 → `403 / code 1002 / URL workspace does not match the active workspace`。
  **这不是"权限不够"，是"没切空间"**，先 `switch-tenant` 再说。
- 切空间后忘记切回 → 后续所有脚本 403；把新 token 写回统一位置（并注意 JWT 会过期）。
- 任何接口突然全 401 → **先重新登录取 token**，再怀疑别的；不要归因成"平台坏了"。
- 建空间只需 `name`，但**不要重复建**：`GET /tenants` 先看有没有同名空间（避免演示/测试空间堆积）。
- 共享空间这一步涉及成员与邀请关系，属于**会产生真实数据**的操作——要用就先在测试空间做，并说清会留下哪些记录。
