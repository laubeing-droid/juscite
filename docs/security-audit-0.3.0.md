# B10 安全审计报告（juscite 0.3.0 施工批）

- 工单：ROADMAP.md:28 B10「安全与许可审计」（本单执行其中 ①本机攻击面 ②路径穿越 ③提示注入面 + ④修复与探针固化；「依赖 CVE + npm audit + 许可证审计 + 字体 OFL/vendor 声明核对」不在本单四项内，见 §6 移交）
- 审计人：B10施工-安全审计（施工代理，只改工单改动面）
- 日期：2026-11-17
- 对象：runtime 现状（本批修复后工作树）× HEAD 修复前代码（`git show HEAD:` 取证，工作树未回退）
- 探针底座口径：`C:/Users/being/AppData/Local/hermes/node/node.exe`（v22.23.5，better-sqlite3 ABI 匹配，同 .tmp-bughunt/b8-gate-runner.mjs 的 NODE22；PATH 上的 node v26.13.1 与 better-sqlite3 的 NODE_MODULE_VERSION 127 不兼容，spawn serve-entry 必挂——环境事实，非本批缺陷）
- 红线遵守：四参照目录只读零写入；壳 packaging/out 零改动（只读取证）；KEY（runtime/.env）未读未录；不 git commit；全量口径无 501/stub/降级新增

---

## §1 本机攻击面（8899）：修复前取证、实测、加固

### 1.1 修复前代码取证（HEAD，`git show`）

| 缺陷 | HEAD 事实 | 位置 |
|---|---|---|
| 无鉴权弱默认 | `const insecure = cli.insecure === true \|\| token === ''`——未配置 token 即整服无鉴权，无需任何显式旗标 | serve-entry.ts（HEAD :82） |
| Bearer 弱比较 | `bearerToken(headers) === expected` 普通字符串比较（时序侧信道，loopback 上为低危但属免费加固面） | http-server.ts（HEAD :202） |
| DNS rebinding 零防护 | `handle()` 不校验 Host 头——浏览器页面把域名 rebind 到 127.0.0.1 后，带 `Host: evil.com:8899` 的 fetch 全功能可用（含 /health 与全部 /v1/*），SOP 因"页面 origin 即该域名"而失效；无鉴权默认叠加时即为"网页可打穿本机全 API" | http-server.ts（HEAD :239-246，无任何 Host 检查） |
| --insecure 可覆盖已配 token | `insecure` 为 true 时 `isAuthorized` 第一行放行——env/旗标一开，已配置的 token 也被绕过（spec §1 原文即此语义，本批保留该语义但要求显式旗标，见 1.3 残余） | serve-entry.ts（HEAD :82）+ http-server.ts isAuthorized |

### 1.2 修复内容（工作树）

1. **Bearer 强默认**（runtime/src/cli/serve-entry.ts:84-93）：`insecure` 只由显式 `--insecure` 触发；token 缺省时生成一次性随机 token（双 randomUUID 拼接，32+ 字符）并强制 Bearer。stderr 打一行无密告示（`ephemeral per-boot Bearer token is enforced`，token 本身不落任何日志/stdout）。壳兼容性取证：壳 main（packaging/out/asar-src/out/main/index.cjs:436-438,2558）在自身 settings token 为空时**本就主动追加 `--insecure`**、配置了 token 时传 `JUSCITE_RUNTIME_TOKEN` env 且不追加旗标——runtime 侧去掉 `|| token === ''` 隐式分支后壳行为不变。仓内全部 32 个 spawn serve-entry 的探针/底座（probes/rig.mjs:92、probe-health.mjs:40、repromats/layers/lib-spawn.mjs:29 等）均显式传 token，零受影响。
2. **timing-safe Bearer 比较**（runtime/src/server/http-server.ts:197-210）：`timingSafeEqual` + 长度前置比较；401 语义（`bearer token required`，壳据此报 runtime_auth_required）不变。
3. **DNS rebinding 防护 = Host 头白名单**（runtime/src/server/http-server.ts:244-256,294-297）：`handle()` 顶、在 /health 与 SSE 与鉴权路由之前统一校验 `Host`——白名单 = `{127.0.0.1, localhost, ::1, 0.0.0.0}` ∪ `config.host` ∪ `JUSCITE_ALLOW_HOSTS`（逗号分隔，LAN 部署的显式逃生门）；Host 缺失同样拒绝（实测为 Node HTTP 解析器先行 400，见探针 B6 注记）；命中失败 → `403 {code:'forbidden', message:'host header not allowed (dns rebinding guard)'}`。壳/渲染器/MCP 执行器（juscite-gui）/探针全部按 127.0.0.1|localhost 寻址，零受影响。

### 1.3 实测（probes/probe-b10-security.mjs 档A/B/D，35 断言中 13 档）

```
命令：node probes/probe-b10-security.mjs（经 NODE22 运行）
A1 裸启动（无 token 无 --insecure）：stderr 含 ephemeral 告示 ✓；/health 200 ✓；
   /v1/threads 与 /v1/runtime/info 无 Bearer → 401 "bearer token required" ✓（弱默认已死）
A2 token 模式：无 Bearer 401 / 错 Bearer 401 / 对 Bearer 200 ✓
A3 显式 --insecure：无 Bearer 200 ✓（壳路径保留）
B1-B3 伪造 Host: evil.com / attacker.example:8899 打 /v1/threads、/health、SSE → 全部 403 forbidden ✓
B4/B5 localhost / 127.0.0.1 Host → 200 ✓；B6 无 Host 头 → 400（解析器级拒绝）✓
D1/D2 对 --insecure 服务器伪造 Host 打 /v1/runtime/info、/v1/threads → 403 ✓
   （修复前此形态 = 200 打穿：代码取证 1.1 第三行）
```

### 1.4 残余风险（如实记账）

- **同用户本机进程**：在显式 `--insecure` 下仍可全功能打 API。这是设计选择而非遗漏——同用户进程本可直接读 dataDir（同等权限），token 只对**不同信任级别**的通道有意义；默认姿态已从"无 token 即裸奔"翻转为"无 token 即强制一次性 Bearer"。
- **`--insecure` 仍覆盖已配 token**（spec §1 语义保留）：旗标是显式的，误开的面收敛为"配置错误"而非"默认弱点"；如需收紧须先改 spec §1（壳契约），移交业主。
- **Host 白名单对 LAN 绑定**：`JUSCITE_HOST=0.0.0.0` 且客户端用 LAN IP Host 访问时会被 403，须以 `JUSCITE_ALLOW_HOSTS` 显式放行——fail-closed，已在代码注释与本报告双记录。

---

## §2 路径穿越（附件/知识库/合规）：全量接线 + 逃逸实测

### 2.1 判定口径与接线总表（修复后）

统一判定 = 共享守卫 `resolveUnderRoot`/`resolveUnderAnyRoot`（runtime/src/server/path-guard.ts:20,35）：词法 normalize 后与根做 `relative`，产物以 `..` 开头或为绝对路径即逃逸；NUL 字节显式拒（:23）。win32 盘符切换/UNC/`..` 链/大小写差异由同一条 containment 统一拒绝，不枚举攻击向量。逐端点：

| 端点族 | 路径入口 | 守卫接线（修复后） | 修复前 |
|---|---|---|---|
| 附件 POST /v1/attachments/from-file（含 turns 内联 attachments 通道） | body.sourcePath | server/attachments.ts:87-101 guardedSourcePath：受管根 = 附件库根 ∪ 线程 workspace ∪ workspace 参数，逐根 resolveUnderRoot | 已在位（无改动） |
| 附件读面 /:id、/:id/content、下载 | id 寻址 + scope 校验 | store.resolveContent（id 索引，非路径面） | 已在位 |
| 知识库 file/tree/folder/move/delete/classify/extract-text/absolute-path | body.path / query.path | knowledge/knowledge-store.ts:151-166 resolveManaged：containment 判定改由 resolveUnderRoot 决定（本批统一），保留自家错误文案（HTTP 面 mapKnowledgePathError 按文案映射 400）+ symlink 拒绝（:165-176） | HEAD 版就地 startsWith 前缀判定（大小写敏感、语义同型）；`git show HEAD:` :146-157 |
| 合规 POST /data-compliance/tasks | body.file[].filePath、body.files[]、body.outputDir | server/data-compliance.ts:518-534：受管根 = dataDir ∪ body.workspace（新字段），resolveUnderAnyRoot 逐载荷守卫，先于环境检查（fail-fast）；越界 → 400 `{error:"输入文件/输出目录路径越界：…"}` | **打穿**：HEAD :532,:548 `await cp(file.filePath, …)` 无任何守卫 = 任意文件拷入原语；:570 output_dir 直通 Python worker = 任意目录写出面 |
| 合规下载/输入面 /tasks/:id/files/:fileKey、/input、结果 JSON | taskId + result 映射 | data-compliance.ts isValidTaskId（^[a-f0-9]{10}$）+ isInsideDir（本批改由 resolveUnderRoot 判定，:203-209） | 已在位（isInsideDir 同型 containment） |
| MCP create_plan 计划写入 | plan_relative_path | tools/mcp-server.ts:558-560 resolveUnderRoot（workspace 根） | 已在位 |
| 知识库 POST /v1/knowledge/sync {roots} | 调用方显式扫描根 | **不收口（设计保留）**：这是"扫描哪些根"的功能参数而非逃逸路径；模型通道（tools/mcp-server.ts:877-881 knowledgeSync）不传 roots（恒默认根），HTTP 通道在 Bearer+Host 加固后属本机受信通道（同权可直接读盘）。残余记账见 §6 | 同左 |

模型通道配套（runtime/src/tools/data-compliance-tool.ts:144）：executor 随请求声明线程 workspace（`workspace: ctx.workspace`），使运行时守卫能以 workspace ∪ dataDir 收口 file_path/output_dir——修复前模型可传任意绝对路径（resolveToolPath 对绝对路径原样放行，data-compliance-tool.ts:40-44 HEAD 同型）。

### 2.2 逃逸实测（probe-b10-security.mjs 档C，19 档断言）

```
命令：node probes/probe-b10-security.mjs
knowledge（受管根 <dataDir>/knowledge/files）：
  C1 ../../escape-b10.md → 400 "Path … escapes managed root" ✓
  C2 a/../../../ 多级 ..链 → 400 ✓
  C3 绝对路径（temp decoy）→ 400 ✓（盘外绝对路径写入拒绝）
  C4 D:\b10-escape-d.txt 盘符切换 → 400 ✓
  C5 \\localhost\c$\Windows\… UNC → 400 ✓
  C6 路径含 NUL → 400 ✓
  C7 根内相对路径 write+read back 内容一致 → 200/200 ✓（合法流不受伤）
attachments from-file（受管根：附件库 ∪ workspace）：
  C8 绝对路径外逃逸 → 400 attachment_validation_failed "escapes the managed roots" ✓
  C9 ..\..\ 链 → 400 ✓；C10 UNC → 400 ✓；C11 NUL → 400 ✓
  C12 workspace 内真实文件 → 201 {attachment} ✓
compliance（受管根：dataDir ∪ workspace）：
  C13 filePath 绝对路径外逃逸 → 400 {error:"输入文件路径越界…path escapes the managed root…"} ✓
  C14 盘符切换 → 400 越界 ✓；C15 UNC → 400 越界 ✓；C16 NUL → 400 越界 ✓
  C17 outputDir 越界 → 400 "输出目录路径越界…" ✓
  C18 workspace 内输入 → 守卫通过（本机资源树缺位时 400 环境文案，不含「越界」）✓
  C19 decoy 文件全程未被触碰（DECOY-UNTOUCHED）✓
```

修复前对照取证（`git show HEAD:runtime/src/server/data-compliance.ts`）：:532/:548 的 `cp(file.filePath,…)` 与 :570 的 output_dir 直通即 §2.1 表"打穿"两行——即修复前 C13-C17 各载荷会以 201 建单并把盘外文件拷入任务目录（读原语）/盘外目录写出（写原语）。

---

## §3 提示注入面：外部文档指挥模型的防线盘点

外部文档（附件原文、知识库 chunk、网页/工具输出、记忆条目、技能说明）进入模型上下文的每条通道与其后的"模型动作闸门"：

### 3.1 模型可动用的动作面（工具白名单 + 审批门）

| 防线 | 事实 | 位置 |
|---|---|---|
| 具名白名单（deny-by-default） | allow 决策 = 精确名单（11 法律工具 + GUI 组 + 知识/记忆/学习/附件/codex-auth 组 + 代理检索组）；**kernel 内建工具（bash/edit/write/apply_patch/webfetch 等）在任何审批策略下均不在白名单 = 永不可调**——外部文档无法指挥模型执行 shell/任意写 | server/tool-allowlist.ts:9-27,132（"kernel face: the EMPTY set"）+ opencode-delegate 每请求 restrictedTools 映射 |
| B2 审批门（approval-gate） | asking 策略（on-request/suggest/untrusted）下 MCP 工具执行先问门：`auto` 免停、`on-request` 全停、`never` 具名永不执行；人裁决卡片经 SSE 重放 | server/approval-gate.ts:148-170（ASKING_APPROVAL_POLICIES/policy 语义）+ http-server.ts /v1/runtime/approvals/ask + /v1/approvals/:id |
| 持久化类工具加停 | install_skill / memory update-delete 类策略 on-request——注入文档诱导"装恶意技能/改记忆"须过人工卡片 | tools/mcp-server.ts:1009（memory update/delete on-request）+ install_skill on-request（B3 批口径） |
| 写入面收口 | 模型唯一通用写通道 = 知识库 write_file（受管根，§2）与 create_plan（workspace 根，§2）；本批后合规 file_path/output_dir 亦收口（§2.1）——注入诱导"把 X 盘/家目录文件弄进上下文"的路径面被同一守卫拒绝 | §2 全表 |

### 3.2 注入通道及其护栏（提示词约束）

| 注入通道 | 进入方式 | 护栏 |
|---|---|---|
| 技能注入（D3） | 触发词命中 → catalog instructions 进 kernel prompt | 仅显式 trigger 命中（无泛关键词注入）；token 预算超限按优先级截断并 ANNOTATE（tools/skill-injection.ts:14-30）；技能入驻靠 install_skill（人工审批卡片） |
| 记忆注入（C1） | 每轮 retrieve ≤ maxInjectedRecords（8）→ `Relevant long-term memories for this turn:` 块 | 写入面：秘密内容 400 拒、automatic 低置信/敏感标识 409 confirmation_required（server/memory.ts 族，原版策略照抄）；更新/删除 on-request 过门 |
| 知识检索（C2） | 模型经 knowledge 检索工具**主动调用**（无自动预注入——delegate 侧预注入通道仅 skill/memory/attachment/plan 四族，opencode-delegate.ts:104-158）；检索结果以工具输出回灌 | chunk 源 = 受管根（写面收口 → 注入内容受"谁能写知识库"约束 = 本机受信通道 + 人工 install 卡片）；输出经 §11 工具输出护栏 |
| 法律调研工作流指引 | 命中调研 prompt → 系统级指引（首选源/换源/web 兜底标注"未经权威数据库核实"） | mcp/research-workflow.ts:14-16,33+——确定性正则触发，非模型自评 |
| 工具输出回灌 | MCP 结果流式帧 | §11 输出护栏（>8000 截断、>100KB 计数摘要，tools/output-guard.ts 族）+ 审批门在前 |

### 3.3 残余注入风险（fail-closed 记账）

1. **知识库内容即信任边界**：本机受信调用者（有 Bearer 的进程）可直接写知识库 → 其文本会注入后续轮次。纵深仅剩"写通道收口 + install 卡片"；对"同用户恶意进程"无解（同 §1.4 同权原理）。知识写 API 若未来暴露给渲染器低权通道，需加人工确认门——移交业主裁定。
2. **install_skill 卡片只显示路径不显示内容**：注入链"模型把 SKILL.md 写进知识库 → 绝对路径面拿到路径 → 诱导 install_skill(该路径)"在门上只暴露路径给人；人不看目录内容即放行则链通。缓解建议（后批）：卡片带 instructions 摘要预览。移交业主。
3. **外部 MCP server 的工具描述自带注入面**（工具 description 进模型上下文）：B5 外部源接入时 description 来自第三方——现无 server 可接（fail-closed 白名单空转），接入批须把"第三方 description 可信度"写进 SPEC。

## §4 B10 工具注册口径核对（红线项）

本批**未新增任何模型可调工具**（探针为普通 node 脚本，非 MCP 工具），故工具注册面/审批门 policy 字段/白名单具名放行表均无改动；现有 36+ 工具族的注册-审批-白名单链路经 probe-b3-tools-compliance（G1 审批门共同路径）与 probe-approvals 复验在位（§5）。

## §5 实测底账（本轮全部实跑，命令与结果）

| 探针 | 命令（cwd=仓根） | 结果 |
|---|---|---|
| **probe-b10-security**（新增固化，35 档） | `node probes/probe-b10-security.mjs` | PASS 35/35（鉴权A 7 + HostB 6 + 穿越C 19 + rebindingD 2 + 姿态A3 1）。**门禁 node（v26.13.1，better-sqlite3 ABI 不符）与 NODE22 v22.23.5 双口径均 PASS**——探针自身 spawn-only 可跑任意 node，serve-entry 子进程按 ABI 探测自解析（先试当前 execPath 真构造内存库，败则回退 hermes node22，同 b8-gate-runner.mjs:6 NODE22 口径；JUSCITE_PROBE_NODE 可显式覆盖） |
| probe-health | `node probes/probe-health.mjs`（NODE22） | PASS（ready/health/401/list/info/turn/SSE） |
| probe-b5-c2-knowledge | `node probes/probe-b5-c2-knowledge.mjs`（双口径） | ALL PASS 38 checks（含逃逸载荷 400 断言；rig 底座 ABI 自解析后 node26/NODE22 均绿） |
| probe-b6-c4-attachments | `node probes/probe-b6-c4-attachments.mjs`（双口径） | ALL PASS 33 checks（含 from-file 逃逸断言） |
| probe-b3-tools-compliance | `node probes/probe-b3-tools-compliance.mjs`（NODE22） | ALL PASS 35 checks（含真实合规任务全程 + 审批门共同路径） |
| probe-b2-guardrails11 | `node probes/probe-b2-guardrails11.mjs`（双口径） | ALL PASS 20 checks（S7-3 三族逃逸具名拒绝）。注：该探针进程内 openStore 直连 better-sqlite3——rig.mjs 新增 ensureAbiCompatibleNode() 顶部自重执行后 node26 门禁下亦绿（re-exec 到 hermes node22，tests 无重复输出） |
| probe-approvals | `node probes/probe-approvals.mjs`（NODE22） | PASS |
| probe-deferred-stubs | `node probes/probe-deferred-stubs.mjs`（NODE22） | PASS |
| probe-regress-http-face | `node probes/probe-regress-http-face.mjs`（双口径） | ALL PASS 4 checks（JUSCITE_HOST=127.0.0.3 绑定 + Host 白名单兼容 config.host）。注：rig.mjs spawnRt 换用 runtimeNode() 解析的 node 后，node26 门禁下亦绿 |
| 编译 | `node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` | exit 0（两次：改后+终态） |

改动面（本单）：runtime/src/{cli/serve-entry.ts, server/http-server.ts, server/path-guard.ts, server/data-compliance.ts, knowledge/knowledge-store.ts, tools/data-compliance-tool.ts} + probes/probe-b10-security.mjs（新）+ 本报告。工作树上其余未提交改动（gui-tools/opencode-delegate/probe-b9 等）属并行工单，未触碰。

## §6 移交与未执行项

1. **依赖 CVE（npm audit）+ node_modules 许可证审计 + 字体 OFL/vendor 声明核对**：B10 行的后半段，不在本单 ①②③④ 内，未执行——需独立工单（涉 vendor 树遍历与网络审计通道）。
2. §1.4/§3.3 残余风险三项（--insecure 覆盖已配 token 的 spec 语义、知识库写信任边界、install 卡片内容预览）需业主裁定是否立后续工单。
3. 壳（packaging/out）为只读取证对象；壳侧若要在设置页展示"本次 boot 为 ephemeral token 模式"的标识，属壳工单。
