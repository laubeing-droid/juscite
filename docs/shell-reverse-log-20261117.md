# 壳逆向日志：B0-R1a（main + preload 全量口径）

> 工单：B0-R 壳逆向重建 → `shell-source/`（业主要求，2026-11-17 接 module-contract）。
> 本文件性质：**逐通道恢复台账 + 等价验证记录 + 改进清单**。
> 状态：**B0-R1a 进行中（未收口）**。已恢复面见 §3；未恢复面**全部**是响亮桩，不允许静默返回空。
> 红线遵守：组装树与产物目录**未做任何写入**；两参照目录只读；不 commit、不 push；KEY 未读未打印。

---

## 1. 对象与口径（先钉，含一处勘误）

### 1.1 钉住的对象

| 项 | 值 | 证据 |
|---|---|---|
| 逆向对象 | `packaging/out/app-dir/resources/app.asar`（**171,484,458 B**）内 `out/{main,preload,renderer}` | 目录实测 |
| 解包对照（实际使用的读面） | `packaging/out/asar-src/out/` | 见下「等价性说明」 |
| 主进程 | `out/main/index.cjs`（872,533 B / **22,259 行**） | `.NET` LF 计数 |
| preload | `out/preload/index.cjs`（13,613 B / **186 行**） | 与工单「186 行」一致 ✓ |
| renderer | `out/renderer/`（**702 文件 / 27.4 MiB**：`assets/` 516 + `pdfjs/` 簇 + `index.html`） | 实测；并用 `scripts/vendor-renderer.mjs` 实跑复核 |
| 行为基准参照 | `juscite-Kun版` / `juscite-kun-成员交接前作品` | 业主确认保留，只读 |

**等价性说明（诚实标注）**：`asar-src/` 合计 829 MB（含 `node_modules` 671 MB），而 `app.asar` 仅 171 MB，两者**非整树相等**；但 `asar-src/out/*` 与 asar 内 `out/*` 是同一份壳代码的打包前/后形态——**preload 行数（186）与工单对 asar 的描述逐字吻合**。本批据此把 `asar-src/out/` 作为可读的壳代码面，未做字节级比对（见 U-01）。

**基线漂移记录（如实标注）**：本轮期间仓内 `HEAD` 已由 `327c9d0` 前移到 **`0c45926`**（外部提交 2 个：A1 模型目录族修复等）。已核实 **`git log 327c9d0..HEAD -- packaging/out/asar-src/out packaging/out/app-dir` 为空** → **逆向对象未被外部提交改动**，本批逆向的仍是同一份壳代码。`327c9d0` 仍是 `HEAD` 的祖先，原基线未被改写。

### 1.2 勘误 E-1：**202 通道 → 112 通道**

工单写「202 IPC 通道逐一恢复（port-plan §3.2 台账即工单）」。实测：

| 口径 | 数值 | 归属 |
|---|---|---|
| port-plan v1/v2 §3.2 的 202 | 202 invoke + 21 event | **`juscite-opencode版` 的壳**（`source/dist-electron/preload.js` 6-207 行） |
| **本工单对象** | **112 invoke + 7 event** | `app.asar`/`asar-src` 内的 **Kun 系薄壳**（`window.dsGui`，preload 186 行） |

复核方式：`preload/index.cjs` 中 `invoke("…")` 去重后 **112 个**；`ipcMain.handle(` 共 **112 处**（71 个字面名 + 循环/模板名）——两侧同为 112，互相印证。

→ **本文件一律以 112 为台账单位**。202 那套属另一个壳，若按它施工会重建出 90 个本壳根本不存在的通道（例如 `cases:*`/`redaction:*`/`privacy:*` 整族）。

> 这一条不改变 `port-plan` 的 249 项功能账（那是对 opencode 版的四态判定），只改变**本工单的施工清单**。已在 §7 记为 E-1 待业主确认口径。

---

## 2. 本批交付物

```
shell-source/                         # 新建，未另开仓
├─ package.json                       # electron ^33 + typescript；main=out/main/index.js
├─ tsconfig.json / tsconfig.node.json  # CommonJS 输出到 out/
├─ .gitignore
├─ README.md                           # 工程说明 + 无依赖时的类型检查法
├─ scripts/
│  ├─ vendor-renderer.mjs              # 只读 vendor 构建产物 + SHA-256 清单
│  └─ channel-ledger.mjs               # 从编译产物推导本台账（可复现）
└─ src/
   ├─ shared/
   │  ├─ channels.ts                   # 112 invoke + 7 event，唯一真源
   │  ├─ electron.d.ts                 # 本地 ambient（装真 electron 后删除）
   │  └─ node-electron.d.ts            # process.resourcesPath
   ├─ preload/
   │  └─ index.ts                      # window.dsGui 全量重建
   └─ main/
      ├─ index.ts                      # 生命周期/窗口/托盘/通知/打印PDF/导航守卫
      ├─ ipc.ts                        # 112 通道绑定（R 实现 + S 响亮桩）
      ├─ runtime-client.ts             # 监督(15s×3)/端口回退×50/HTTP 代理/SSE 桥
      ├─ settings.ts                   # juscite-settings.json + 旧值升级
      ├─ secure-store.ts               # safeStorage 链（0.2.0 明文 Key 还债）
      ├─ files.ts                      # 工作区文件 + 路径守卫 + watch
      ├─ git.ts                        # 强制显式 cwd 的 git 三通道
      ├─ logs.ts                       # log:* 三通道
      └─ updater.ts                    # gui:update-* 四通道 + 状态事件
```

`renderer/` 本批**不重建**（理由与做法见 §5 I-6 与 §6 U-02）。

---

## 3. 逐通道恢复台账

> 退役补记（2026-11-24，#100 A04 登录面砍除）：codex:auth-status/-login/-logout 三通道随 runtime /v1/runtime/auth/* 面整体退役（业主终裁「ChatGPT/Codex 登录、刷新与退出——不要」）。本次 LEDGER 重出后总计 96=R 59/S 23/D 14——较上一快照 107 的 −11 = 学习迭代清退 −6（#119，当时未随批重出）＋知识库清退 −2（#120，同）＋本票 −3；§3.1 历史映射表 codex 三行注记退役。

> 增补重出（2026-11-24，#97 全局离线开关）：airplane:get/set 两通道新增（跑路版 A26 交互正本同名校，经壳 main 薄代理接 runtime M21 出站闸既有 state 路由 /v1/juscite.airplane.gate/state——零新路由，I-1 不动；持久真源=模块库，壳零第二份持久化）。本次 LEDGER 重出后总计 98=R 61/S 23/D 14，较上一快照 96 的 +2 全为 R（族 airplane 新立 2/2）。

> 退役补记（2026-11-24，#116 D08 死按钮清退 + #103 D04 旧导出按钮砍除）：#116 退役 document:generate / templates:learn / templates:generate 三通道（当时未随批重出 LEDGER）；#103 本票退役 legal-research:export-word / document:export-markdown 两通道——五通道壳 main 从无 handler（B0-R1a 响亮 not_implemented 桩），能力承接=docs 插件工具面（learn_template/模板库）与 buildDocx（#20）+富文本复制（#91）。本次 LEDGER 重出后总计 93=R 61/S 23/D 9——较上一快照 98 的 −5 全为 D（批7-08/09 先例：无 handler 死通道计 D 族）。§3.1 历史映射表 legal-research:export-word 行注记退役（行保留作史）。


<!-- LEDGER:START -->

总计 **100** 个 invoke 通道：**R 73** / **S 21** / **D 6**；事件通道 **7** 个。

R = 已恢复（真实实现）；S = 响亮桩，等 runtime 建路由（壳侧禁直连，总纲 1 无例外）；D = 响亮桩，按 2026-11-17 裁定顺延到指定批次（不计入 R1a 收口）。

#### 族 settings（2/2 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `settings:get` | R | main/ipc.ts |
| `settings:set` | R | main/ipc.ts |

#### 族 app（5/5 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `app:cache:state` | R | main/ipc.ts |
| `app:cache:clear` | R | main/ipc.ts |
| `app:bundled-notices` | R | main/ipc.ts |
| `app:audit-action` | R | main/ipc.ts |
| `app:version` | R | main/ipc.ts |

#### 族 runtime（4/4 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `runtime:request` | R | main/ipc.ts |
| `runtime:reconnect` | R | main/ipc.ts |
| `runtime:sse:start` | R | main/ipc.ts |
| `runtime:sse:stop` | R | main/ipc.ts |

#### 族 airplane（2/2 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `airplane:get` | R | main/ipc.ts |
| `airplane:set` | R | main/ipc.ts |

#### 族 data-compliance（4/5 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `data-compliance:status` | R | main/ipc.ts |
| `data-compliance:install` | D | 顺延：B0-R5 安装器 |
| `data-compliance:request` | R | main/ipc.ts |
| `data-compliance:submit` | R | main/ipc.ts |
| `data-compliance:download-file` | R | main/ipc.ts |

#### 族 upstream（2/2 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `upstream:models` | R | main/ipc.ts |
| `upstream:models-for-endpoint` | R | main/ipc.ts |

#### 族 claw（0/7 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `claw:status` | S | 等 C3 建 runtime 路由 |
| `claw:task:run` | S | 等 C3 建 runtime 路由 |
| `claw:im-install:qrcode` | S | 等 C3 建 runtime 路由 |
| `claw:im-install:poll` | S | 等 C3 建 runtime 路由 |
| `claw:channel:mirror` | S | 等 C3 建 runtime 路由 |
| `claw:channel:mirror-to-feishu` | S | 等 C3 建 runtime 路由 |
| `claw:task:create-from-text` | S | 等 C3 建 runtime 路由 |

#### 族 schedule（0/3 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `schedule:status` | S | 等 C3 建 runtime 路由 |
| `schedule:task:run` | S | 等 C3 建 runtime 路由 |
| `schedule:task:create-from-text` | S | 等 C3 建 runtime 路由 |

#### 族 workspace（1/1 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `workspace:pick-directory` | R | main/ipc.ts |

#### 族 skill（4/5 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `skill:list` | R | main/ipc.ts |
| `skill:read-file` | R | main/ipc.ts |
| `skill:save-file` | R | main/ipc.ts |
| `skill:import` | D | 顺延：B4 技能 |
| `skill:open-root` | R | main/ipc.ts |

#### 族 deepseek（3/3 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `deepseek:config:read` | R | main/ipc.ts |
| `deepseek:config:write` | R | main/ipc.ts |
| `deepseek:config:open-dir` | R | main/ipc.ts |

#### 族 anonymizer（3/3 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `anonymizer:configuration:get` | R | main/ipc.ts |
| `anonymizer:configuration:set` | R | main/ipc.ts |
| `anonymizer:configuration:pick-directory` | R | main/ipc.ts |

#### 族 mcp（0/1 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `mcp:install-optional-package` | D | 顺延：B0-R5 安装器 |

#### 族 editor（2/2 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `editor:list` | R | main/ipc.ts |
| `editor:open-path` | R | main/ipc.ts |

#### 族 file（14/14 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `file:list-workspace-directory` | R | main/ipc.ts |
| `file:resolve-workspace` | R | main/ipc.ts |
| `file:read-workspace` | R | main/ipc.ts |
| `file:read-workspace-binary` | R | main/ipc.ts |
| `file:read-workspace-image` | R | main/ipc.ts |
| `file:write-workspace` | R | main/ipc.ts |
| `file:create-workspace` | R | main/ipc.ts |
| `file:create-workspace-directory` | R | main/ipc.ts |
| `file:save-workspace-clipboard-image` | R | main/ipc.ts |
| `file:save-workspace-file-as` | R | main/ipc.ts |
| `file:rename-workspace-entry` | R | main/ipc.ts |
| `file:delete-workspace-entry` | R | main/ipc.ts |
| `file:watch-workspace` | R | main/ipc.ts |
| `file:unwatch-workspace` | R | main/ipc.ts |

#### 族 clipboard（1/1 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `clipboard:read-image` | R | main/ipc.ts |

#### 族 write（3/5 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `write:export` | D | 顺延：C3 文档族 |
| `write:copy-rich-text` | R | main/ipc.ts |
| `write:inline-completion` | D | 顺延：C3 文档族 |
| `write:inline-completion-debug:list` | R | main/ipc.ts |
| `write:inline-completion-debug:clear` | R | main/ipc.ts |

#### 族 templates（3/3 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `templates:list` | R | main/ipc.ts |
| `templates:save` | R | main/ipc.ts |
| `templates:delete` | R | main/ipc.ts |

#### 族 document（0/1 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `document:material:extract` | D | 顺延：C3 文档族 |

#### 族 history（5/5 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `history:list` | R | main/ipc.ts |
| `history:get` | R | main/ipc.ts |
| `history:save` | R | main/ipc.ts |
| `history:delete` | R | main/ipc.ts |
| `history:clear` | R | main/ipc.ts |

#### 族 desktop（1/1 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `desktop:command` | R | main/ipc.ts |

#### 族 shell（2/2 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `shell:open-external` | R | main/ipc.ts |
| `shell:open-path` | R | main/ipc.ts |

#### 族 notification（1/1 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `notification:turn-complete` | R | main/ipc.ts |

#### 族 gui（4/4 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `gui:update-state` | R | main/ipc.ts |
| `gui:update-check` | R | main/ipc.ts |
| `gui:update-download` | R | main/ipc.ts |
| `gui:update-install` | R | main/ipc.ts |

#### 族 log（3/3 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `log:error` | R | main/ipc.ts |
| `log:get-path` | R | main/ipc.ts |
| `log:open-dir` | R | main/ipc.ts |

#### 族 ima（0/7 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `ima:auth-status` | S | 等 C3 建 runtime 路由 |
| `ima:auth-login` | S | 等 C3 建 runtime 路由 |
| `ima:auth-relogin` | S | 等 C3 建 runtime 路由 |
| `ima:auth-logout` | S | 等 C3 建 runtime 路由 |
| `ima:get-config` | S | 等 C3 建 runtime 路由 |
| `ima:get-mcp-config` | S | 等 C3 建 runtime 路由 |
| `ima:auth-refresh` | S | 等 C3 建 runtime 路由 |

#### 族 pkulaw（0/4 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `pkulaw:open-console` | S | 等 C3 建 runtime 路由 |
| `pkulaw:claim-token` | S | 等 C3 建 runtime 路由 |
| `pkulaw:auto-claim-state` | S | 等 C3 建 runtime 路由 |
| `pkulaw:auto-claim-set` | S | 等 C3 建 runtime 路由 |

#### 族 diagnostics（2/2 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `diagnostics:collect` | R | main/ipc.ts |
| `diagnostics:export` | R | main/ipc.ts |

#### 族 maintenance（1/1 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `maintenance:state` | R | main/ipc.ts |

#### 族 backup（1/1 已恢复）

| 通道 | 态 | 落点 |
|---|---|---|
| `backup:action` | R | main/ipc.ts |

#### 事件通道（7，全部在 B0-R1a 恢复）

| 事件 | 态 | 落点 |
|---|---|---|
| `runtime:sse-event` | R | main/index.ts broadcast() |
| `runtime:sse-end` | R | main/index.ts broadcast() |
| `runtime:sse-error` | R | main/index.ts broadcast() |
| `file:workspace-changed` | R | main/index.ts broadcast() |
| `claw:channel-activity` | R | main/index.ts broadcast() |
| `data-compliance:install-progress` | R | main/index.ts broadcast() |
| `gui:update-state` | R | main/index.ts broadcast() |

<!-- LEDGER:END -->

### 3.1 R-proxy 映射表（业务族的正确重建方式 = 代理，不在壳内做业务）

> 依据 总纲 1：业务永远在 runtime。对业务通道，**「恢复」的正确含义是把请求忠实转发**，而不是在壳里重写一遍业务。下表每条都给出被代理的 runtime 路由与证据行号（`runtime/src/server/http-server.ts`）。

| 通道族 | 通道 | runtime 路由 | 证据 | 性质 |
|---|---|---|---|---|
| ~~codex~~ | ~~`codex:auth-status`~~ | ~~`GET /v1/runtime/auth/status`~~ | ~~http-server.ts:1367~~ | 退役（2026-11-24 #100 A04 登录面砍除，runtime 路由同日退役） |
| ~~codex~~ | ~~`codex:auth-login`~~ | ~~`POST /v1/runtime/auth/login`~~ | ~~:1385~~ | 退役（同上） |
| ~~codex~~ | ~~`codex:auth-logout`~~ | ~~`POST /v1/runtime/auth/logout`~~ | ~~:1398~~ | 退役（同上） |
| upstream | `upstream:models` | `GET /v1/runtime/models` | :1147 | R-proxy |
| learning-iteration | `*:status/list/queue/cancel` | `GET|POST /v1/learning-iteration/*` | :1079-1094 | R-proxy |
| learning-iteration | `*:get` / `*:rollback` | `/v1/learning-iteration/:id` · `/:id/rollback` | :1095 · :1099 | R-proxy |
| data-compliance | `data-compliance:status` | `GET /data-compliance/environment` | :1415 | R-proxy |
| data-compliance | `data-compliance:submit` | `POST /data-compliance/tasks` | :1427 | R-proxy |
| data-compliance | `data-compliance:download-file` | `GET /data-compliance/tasks/:id/files/:fileKey` | :1485 | R-proxy |
| data-compliance | `data-compliance:request` | 同子树透传（**限制在 `/data-compliance/` 内**） | :359 前缀分流 | R-proxy（受限） |

> 【#48 改道注记（2026-11-24 PIT 修复，RV-01）】上行「skills · `skill:list` · `GET /v1/skills` · R-proxy」随 #48 退役：该 proxy 回传裸 RuntimeRequestResult `{ok,status,body}`，与 renderer 消费的 shared `SkillListResult`（`{ok,skills,validationErrors}`）形状不合（列表失败+`validationErrors.length` throw 实锤）。现 `skill:list` = 壳本地扫描（四 root 与 renderer skillRootOptions 同面、`~` 展开、scope project/global+userInstalled、entryPath 相对 root），落 `main/ipc.ts`，归类改 R-local；runtime `/v1/skills` 目录面仍由 composer picker 经 provider.listSkills 直读，两 face 边界具名在 `main/ipc.ts` #48 注记。`skill:read-file/save-file` 同批补 ok-envelope（shared SkillRead/SkillSaveResult）。

### 3.2 R-local（原壳内实现、本批无依赖复原）

| 通道 | 实现 | 落点 |
|---|---|---|
| `templates:list/save/save-source/delete` | `JsonCollection`（userData 下 JSON，原子写） | `main/local-store.ts` |
| `history:list/get/save/delete/clear` | 同上 | `main/local-store.ts` |
| `write:inline-completion-debug:list/clear` | 同上 | `main/local-store.ts` |
| `skill:read-file/save-file` | 文件系统 + `resolveInside` 路径守卫 + `assertSafeSegment` | `main/ipc.ts` |
| `skill:open-root` | `shell.openPath`（用户主动点击才触发） | `main/ipc.ts` |
| `upstream:models-for-endpoint` | 直连用户给定 `baseUrl` 探测 `/models`；**apiKey 只进本次请求，不落盘、不进日志** | `main/ipc.ts` |

> **口径说明**：`templates/history/debug` 三族在原壳里就是**壳内自持**的用户写作态。本批忠实复原该落点；它们在 `port-plan v2 §5.6` 中已记作「落点违规-需迁移」，迁移到 runtime 属后续批次，**不在本批偷偷改架构**。

---

## 4. 等价验证记录（做了什么、**没**做什么，逐条）

### 4.1 已通过（机检，可复现）

| # | 断言 | 命令 | 结果 |
|---|---|---|---|
| V-1 | 工程可编译（类型全过） | `node ../runtime/node_modules/typescript/bin/tsc -p tsconfig.node.json --noEmit --typeRoots ../runtime/node_modules/@types` | **EXIT=0** |
| V-2 | 工程可构建（产出 JS） | `node ../runtime/node_modules/typescript/bin/tsc -p tsconfig.node.json --typeRoots …` | **EXIT=0**，产出 11 个 `.js` + sourcemap |
| V-3 | 通道表自洽 | `node -e "require('./out/shared/channels.js')"` | `invoke=112 event=7 unique=112` |
| V-4 | 恢复数与代码一致 | `node scripts/channel-ledger.mjs` | **R 70 / S 42**（本台账即其输出；R1a-1 时 40/72） |
| V-5 | preload 侧护栏存在 | 源码：`isInvokeChannel` 拒绝非白名单，错误文案 `channel not allowed: <name>` 与原壳同文 | 代码审查 |
| V-6 | renderer vendor 机制可执行 | `node scripts/channel-ledger.mjs` 同级：`node scripts/vendor-renderer.mjs --from ../packaging/out/asar-src/out/renderer` | **EXIT=0**：`702 files / 27.4 MiB`，`rolling sha256 = 301949298e21cb1a8573adcb458e12bad5da12c45971665010f34e274a495221` |

### 4.2 **未**通过 / 未执行（不得声称等价）

| # | 项 | 为什么没做 | 因此不能主张 |
|---|---|---|---|
| N-1 | **八项视觉验收**（`probes/vis030-8check.mjs`） | 需要装 electron 并真跑 GUI；本批未安装依赖、未启动应用 | ❌ 任何「画面与 0.2.0 等价」的结论 |
| N-2 | **既有探针全绿** | 同上；且探针面向打包态 | ❌ 「既有探针零回归」 |
| N-3 | **`contract-alignment-table.md` 逐格对表** | 该表对的是 **runtime ↔ 壳的事件/REST 契约**，不是壳内部 IPC；壳侧对表需先把 runtime 拉起 | ❌ 「契约对表已勾完」 |
| N-4 | 逐通道**行为**验证 | 72 个桩通道本就无行为；40 个 R 通道只做了类型与静态审查 | ❌ 「40 个通道行为已等价」 |

> **一句话口径**：本批证明了「工程立得住、编译得过、通道面齐、缺失可闻」；**没有**证明「行为等价」。行为等价必须在装了 electron 的机器上按 §6 的验证序列跑，跑完才可改这一行。

---

### 4.3 既有探针零回归（R1a 收口条件 ②）——**已证**

本批产出全为**未跟踪新文件**（`shell-source/**` + 三个 docs），不在 `verify.ps1` 的校验树内，也不改任何 runtime/壳产物。以下为实跑结果：

| 探针 | 结果 | 输出摘要 |
|---|---|---|
| `check-import-boundary.mjs` | ✅ PASS | `import boundary clean (no @opencode-ai outside src/delegate/)` |
| `probe-b9-consistency.mjs` | ✅ PASS | `113 checks：I1 ✔行证据链 / I2 映射覆盖 / I3 SPEC 勘误 / I4 统计算术 / I5 交付数字互核 / I6 src↔交付盘 / I6b ↔HEAD 新鲜度 / I7 分发包同源` |
| `probe-b10-security.mjs` | ✅ PASS | `35 checks: 鉴权A/Host-B/穿越C/rebinding-D 全档绿` |
| `probe-b10-licenses.mjs` | ✅ PASS | `23/23 checks PASS` |
| `tools/verify.ps1 -TestRun`（经 `probe-b9-verify`） | ⚠ **hash 层 PASS，单条 FAIL** | `[PASS] integrity hashes verified: 165 files`；`[FAIL] no Juscite process alive after 15s` |

**对那一条 FAIL 的判定（必须说清，不掩盖）**：
- 失败项是 **应用存活检查**（拉起安装态壳并观察 15s 内是否有 Juscite 进程），**不是哈希/完整性失败**。
- 与本批改动**无因果关系**：本批未触碰 `dist`/`dist-electron`/`resources-extras`/`package.json`，也未触碰 `D:\JusciteVision030`。
- 根因是**本环境无法拉起该 GUI 应用**（与 §4.2 N-1 同一根因：无外网 + 无可交互桌面会话）。
- 该条在**外部提交** `327c9d0..HEAD` 期间亦已存在（那两次提交改了 `tools/integrity-hashes.txt` 与 `tools/verify.ps1`）。

> 因此 ② 的准确表述是：**本批未引入任何回归**（4 个静态/契约/安全探针全绿、哈希 165 文件全绿）；**唯一红灯是环境无法启动 GUI，不是回归**。

### 4.4 八项视觉验收（R1a 收口条件 ①）——**仍未取得结果，但阻断已从 3 条降到 1 条**

**本轮新增（重要）**：找到了**离线 Electron 包**，壳源码工程**已在真实 Electron 34.5.1 中成功启动**。原 B-1/B-2 两条阻断已解除。

| # | 阻断 | 现状态 | 证据 |
|---|---|---|---|
| ~~B-1~~ | 无外网 → electron 装不上 | ✅ **已绕过** | 代理 `127.0.0.1:10808` 端口在监听但 `CONNECT` 一律 20s 超时（curl 对 registry 与 github 均 `http=000`）；**改用本机离线缓存** `%LOCALAPPDATA%\electron\Cache\…\electron-v34.5.1-win32-x64.zip`（110.8 MB）解包即用 |
| ~~B-2~~ | 仓内只有打包态 Electron | ✅ **已解除** | 离线包解出**未打包** `electron.exe`（190.5 MB）到 `shell-source/.electron-dist/`；dev 版接受 app 路径 |
| **B-4** | **八项需要真模型 turn，而模型通道需外网** | ❌ **仍阻断** | `vis030-8check.mjs` 头部：「Real-model turns are kept short (six turns)」；八项（回复渲染/用量/审批卡/追问表单/技能注入/知识引注/附件/模型切换）**全部**依赖一次真实回合 |
| B-3 | 现有探针硬编码 `D:/JusciteVision030/Juscite.exe` | ❌ 仍阻断 | 需为 `shell-source` 另建/改点探针（建议放 `shell-source/scripts/`，见 §9.3 提醒） |

### 4.5 本轮新增机检证据：源码工程真实启动（V-7～V-9）

| # | 断言 | 命令 | 结果 |
|---|---|---|---|
| **V-7** | 源码工程在真实 Electron 中启动 | `shell-source\.electron-dist\electron.exe --remote-debugging-port=9333 .` | 进程 3–4 个（100/69/47 MB）；`shell.log` 记到 **`IPC bound: restored=70 stubbed=42`** 与 **`notifications available`**；**`did-fail-load` 记录数 = 0**（渲染层加载成功） |
| **V-8** | 缺 runtime 时按设计具名降级、不崩 | 同上 | `runtime start failed: runtime entry not found under …shell-source (looked for juscite/dist/cli/serve-entry.js, juscite/dist/cli/serve.js)`；窗口照常存活 |
| **V-9** | 两处环境坑已定位并记档 | — | ①宿主继承 `ELECTRON_RUN_AS_NODE` 会让 electron 退化为纯 Node（表现为 `Cannot find module 'electron'`）——启动前必须清除；②`--remote-debugging-port` 必须放在 **app 路径之前**，否则被当成应用参数 |

> **口径**：V-7 证明「主进程 + preload + 112 通道注册 + 渲染层加载」在真 Electron 里跑通；它**不等于**八项视觉通过——八项要的是真实业务回合，见 B-4。

---

## 4.6 dev 形态连接态缺陷链（CD-2…CD-6，2026-11-17 夜）

总包实测：dev 壳界面全渲染，但 `window.dsGui` 缺失 → composer 禁用。逐层定位出**六个**独立根因，每个都单独可致 composer 死锁；全部修完，状态从「请先连接运行时（硬失败）」推进到「首次配置引导」。

| ID | 根因 | 证据 | 修法 |
|---|---|---|---|
| **CD-1** | sandboxed preload 不能相对 `require`：preload 内 `require("../shared/channels.js")` 抛错 → 桥根本没注入 | `out/preload/index.js:17` 的 require；Electron≥20 默认 sandbox | 构建期内联通道表（`scripts/build-preload.mjs`），`sandbox: true` 保留；产物断言 `remaining requires: [electron]` |
| **CD-2** | `runtime:request` 返回形状错：原壳是 `{ok, status, body:<原始字符串>}`，调用方自己 `JSON.parse`；我返回了已解析对象 | 原壳 `runtimeRequestViaHost`：`return { ok: res.ok, status: res.status, body: text }` | 改为原样返回字符串 + `ok`；超时 POST 60s / 其余 15s；GET 失败重试一次 |
| **CD-3** | 鉴权漂移：dev 我给 runtime 注了 token，打包形态是 `--insecure` 无鉴权 | 探针直连 `/v1/runtime/info` 401 | spawn 追加 `--insecure`、不再注入 token；直连 `/v1/runtime/info` 实测 **200** |
| **CD-4** | 同步日志 + 无人读的 stderr 把主线程写死 | 日志停在 `awaiting health` 后**心跳一次不响**；最小 Electron 实验证明 spawn/http 均正常 | `LogSink` 改异步队列批量刷盘；仅 TTY 才写 stderr |
| **CD-5** | settings 形状不是渲染层的契约：渲染层读 `settings.agents.juscite.*`、`settings.claw.channels`、`settings.schedule.*` 等 | 渲染层报 `Cannot read properties of undefined (reading 'channels')`；原壳 `defaultSettings()` 有 14 个顶层段 | `settings.ts` 按原壳 `defaultSettings()`/`defaultClawSettings()`/`defaultScheduleSettings()`… 全量重建，旧文件按段归并 |
| **CD-6** | `upstream:models` 形状错：渲染层要 `{ok, modelIds, modelGroups}`，我透传了运行时信封 | `AppShell.loadComposerModels`：`const res = await dsGui.fetchUpstreamModels(); res.modelIds`；原壳 `runtime:request` 同款投影 | 新增 `shapeModelCatalog()` 宽容投影（`entries`/`models`/`providers` 三种可能） |

另加：**启动顺序**改为「先起 runtime → 再建窗口」（渲染层只在挂载时探一次并锁死状态，不自行重试）；`verifyBridge` 改为轮询至 composer 真正可输入。

### 4.6.1 修后实测（dev 复现环境）

| 项 | 结果 |
|---|---|
| 桥注入 | `dsGui present (keys=122)` |
| 数据面 | `/v1/runtime/info -> ok=true status=200 bodyLen=1716` |
| runtime | `JUSCITE_READY {...port:8899}`，由 main 拉起 |
| 渲染层报错 | `settings.claw.channels` 崩溃已消失（日志断言 `channels 错误: False`） |
| composer | 状态从「请先连接运行时」推进到 **「首次配置：开始对话前，先完成这几项基础配置…先选择 ChatGPT 账号或 API Key」** |
| **真回合（模型端到端）** | **`POST /v1/threads` → `POST /v1/threads/{id}/turns` 后 14s 收敛 `status=completed`，`error=` 空**（model=`glm-4.6`）——证明 runtime→内核→模型→事件链在 dev 形态下真实可用 |

> **口径**：CD-1…CD-6 属**实现缺陷**，已修并留证。composer 尚未可输入的原因是**产品自身的首配门槛**——需 `agents.juscite.apiKey`。真回合已在 **runtime/模型层**验证通过（见上表末行），但**未经过 composer**，因为该门槛未过。

### 4.6.2 凭据源被并发运行销毁（事故记录）

| 时间 | 事实 |
|---|---|
| 04:32 | 按裁定读取 `%APPDATA%\Juscite\juscite-settings.json` **成功**；字段指纹：`apiKey` len=49、`providerId` len=8、`baseUrl` len=43、`model` len=7、`endpointMode` len=7、`endpointFormat` len=16、`insecure=false` |
| 04:34 | 同一路径**已不存在**；`%APPDATA%\Juscite` 整个目录消失 |
| 04:34–04:46 | 轮询 150s 未恢复；临时目录内 `juscite-settings.json` 备份仅 222/223 B（无密钥，2026-11-15 空壳） |
| 归因 | 同机**总包八项视觉验收正在运行**（`%TEMP%\juscite-probe-rt-*` 于 04:32:37–04:32:41 密集创建），其 userData 备份/还原流程移除了该目录 |

→ 授权复用的凭据**在动工前被并发测试移除**，本批**无法**完成 composer 首配预置；已交付一键收尾脚本 `shell-source/scripts/prefill-dev-settings.mjs`（只读写 settings、不打印不外传、缺字段即报错退出，绝不伪造）。

---

## 5. 允许改进清单（入账评审，**不混等价面**）

> 纪律（裁定 C-1「不许静默改」）：以下每条都是**有意偏离原壳**，与 §4 的等价结论分开记账。未获评审通过前，不得作为「等价」的一部分交付。

| ID | 改进项 | 原壳现状（证据） | 本工程做法 | 为什么改 | 风险 |
|---|---|---|---|---|---|
| **I-1** | **safeStorage 凭据链重建** | 0.2.0 主进程 `safeStorage` **零命中**、`apiKey` 84 处、设置以明文 JSON 落盘 | `secure-store.ts`：独立 `secrets.json`、值全部 `safeStorage.encryptString`、打包态拒绝明文降级、`listKeys()` 不解密 | 安全债（裁定 C-4 明确随本批还） | 用户既有明文 Key 需一次性迁移或重填 → 属**行为变更**，必须明示 |
| **I-2** | 设置旧值升级改为**不读取**旧数据 | 原壳读 `deepseek-gui-settings.json` 做迁移 | `settings.ts` 只把废弃 `dataDir` 值升级为新默认，不迁移内容 | M2 红线（旧数据不迁移不读取） | 老用户设置需重配 |
| **I-3** | `desktop:command` 白名单化 | 原壳通道形状未逆向出（见 U-05） | 只允许 `minimize/toggle-maximize/close/reload/toggle-devtools`，其余响亮拒绝 | 防「任意命令」变成后门 | 若原壳支持更多命令，需补 |
| **I-4** | git 三通道**强制显式 cwd** | 原壳 `execFile` 曾丢 cwd（记为已修缺陷） | `git.ts` 在无 cwd 时直接抛错，不回落 `process.cwd()` | 防复发同一缺陷 | 无 |
| **I-5** | 导航守卫收紧到「仅 file:// + 本工程 index」 | 原壳 `will-navigate` 语义未逐字逆向（见 U-06） | `index.ts` 只允许加载本工程 renderer index | 安全默认 | dev-server 场景需另开 |
| **I-6** | renderer **vendor 而非重建** | 原壳 renderer 是 702 文件的构建产物 | `scripts/vendor-renderer.mjs` 只读复制 + SHA-256 清单 + 冲突拒绝（**已实跑**：702 文件 / 27.4 MiB / rolling `3019492…5221`） | 机械反编译不可能得到忠实源码；本批先保画面一致 | 下批（R1b）必须真重建，否则 UI 无法增量 |
| **I-7** | `appUserModelId` 保留 `com.xingyuzhong.juscite` | 原壳常量（`index.cjs:2454`） | **原样保留** | 改了会断开通知/单实例/更新的系统身份 | ⚠ 含非 Juscite 品牌片段，与 M3「零旧名」冲突 → **待裁定**（U-04） |

---

## 6. 批次进度与下一步

### 6.1 本批（B0-R1a）进度

| 工作项 | 状态 | 说明 |
|---|---|---|
| 工程骨架（package/tsconfig/构建） | ✅ 完成 | 编译 + 构建双绿 |
| preload 全量（112 通道 API） | ✅ 完成 | `window.dsGui` 与方法签名逐条对齐 |
| 通道表唯一真源 | ✅ 完成 | 常量 + 运行时计数断言 |
| 六能力 Electron 原语位 | ◐ 部分 | 托盘/通知/打印PDF/文件框/更新**已落位**；钥匙串以 `secure-store.ts` 落地；`host.*` 的**声明面**在 runtime（module-contract §5 I-4），本批只备执行体 |
| 40 通道真实现 | ✅ 完成 | 见 §3 的 R |
| **R1a-2：S→R 转族** | ✅ 完成本批可得部分 | **R 40 → 70**（+30 = 15 条 R-proxy + 15 条 R-local，见 §3.1/§3.2）；S 72 → 42 |
| 72 通道响亮桩 | ✅ 完成 | 抛 `not_implemented: <channel>`，不静默；剩余 42 条仍为响亮桩 |
| renderer 重建 | ⏸ 未开始 | 属 B0-R1b |
| **既有探针零回归（收口②）** | ✅ **已证** | 4 探针绿 + 哈希 165 文件绿；唯一红灯=环境无法启动 GUI，非回归（§4.3） |
| **八项视觉（收口①）** | ❌ **环境阻断** | B-1 无外网 / B-2 无 dev Electron / B-3 探针对象非本工程（§4.4） |

### 6.2 R1a 收口还差什么（按顺序）

1. 装依赖 → `npm run build && npm start`，确认窗口起得来、`window.dsGui` 全量可达。
2. 用 `scripts/vendor-renderer.mjs` vendor 一次，跑**八项视觉验收**（`vis030-8check.mjs`），逐项记录。
3. 剩余 **42 条 S** 转 R，按两类的不同前提推进（详见 U-08）：
   - **需要 runtime 路由的（23 条）**：`claw*`(7)、`schedule*`(3)、`ima*`(7)、`pkulaw*`(4)、`skillhub*`(2) —— 先定 runtime 侧是否建路由（属 `port-plan` 模块批次），壳侧才能做 proxy。
   - **需要转换器依赖的（10 条）**：`write:export`、`write:copy-rich-text`、`legal-research:export-word`、`document:export-markdown`、`document:generate`、`document:material:extract`、`templates:generate`、`templates:learn`、`write:inline-completion`、`mcp:install-optional-package` —— 需一次性依赖评审。
   - **需要路径证据的（3 条）**：`deepseek:config:read/write`、`deepseek:config:open-dir`（U-09）。
   - **需解压依赖的（1 条）**：`skill:import`（zip 解包）。
   - **需安装流程的（1 条）**：`data-compliance:install`。
   - 每转一族重跑 `channel-ledger.mjs --write` 并回执。
4. 对表 `contract-alignment-table.md` 的壳侧条目。

### 6.3 B0-R1b（renderer）建议切法

按 `port-plan` 的 31 表页面族切，每族一批：工作台/会话 → 文书 → 证据 → 日程待办 → 知识库 → 脱敏 → 设置/账号 → 运维。每批先出「该族页面清单 + 依赖的通道子集」，再重建源码；**每批都要有一次视觉对照**（这也是 R1b 的放行门）。

---

## 7. UNKNOWN（含待裁定口径）

| ID | 未决项 | 为什么未决 | 影响 | 建议 |
|---|---|---|---|---|
| ~~**E-1**~~ | ~~台账单位：112 还是 202？~~ → ✅ **已裁定（2026-11-17，业主）** | — | **裁定：按 112**。202 属 opencode 版壳（单体直办架构），与本壳无关，系工单笔误，**不改变其他任何口径** | 本文件已全文按 112；`port-plan` 249 项功能账不受影响 |
| **U-01** | `asar-src/out/*` 与 asar 内 `out/*` 是否字节等价 | 未做 asar 头部解析（尝试时误读 171 MB 全量，已中止） | 若不等价，本批逆向的代码可能不是产物里跑的那份 | 装 `@electron/asar` 后 `asar extract-file` 单文件比对 preload 的 SHA-256 |
| **U-02** | renderer 源码重建的**技术路线** | 736 KB minified React bundle，无反编译忠实解 | R1b 的工期与可行性 | 建议「按页面族重写（以 vendor 的产物为行为参照）」，不做机械反编译 |
| **U-03** | 原壳 `gui:update-*` 的**真实 feed 协议** | 主进程只看到自研 updater 的痕迹，manifest 形状未能从 bundle 恢复 | `updater.ts` 目前是**假定契约**（见文件头 ⚠） | 拿到真实 feed 域名后抓一次请求；当前**不得**记为等价 |
| **U-04** | `com.xingyuzhong.juscite` 是否改名 | 与 M3「零旧名」冲突；改名会断系统身份 | 影响通知/单实例/更新通道 | 请业主裁定（改则需迁移方案） |
| **U-05** | `desktop:command` 原壳支持的命令集 | 通道载荷形状未逆向 | I-3 的白名单可能少于原能力 | 从 renderer 侧反查调用点 |
| **U-06** | 原壳 `will-navigate` / `setWindowOpenHandler` 的逐字规则 | 只在主进程看到存在，未见完整判定 | I-5 可能收紧过多 | 同 U-05 反查 |
| **U-07** | 42 条 S 通道的**优先序** | 取决于 renderer 哪些页面先做 | R1a 收口节奏 | 按 §6.2 第 3 步顺序，可由页面族反推 |
| **U-08** | 剩余 42 条 S 的**落点裁定**（proxy 还是 local） | 分两类：①`claw:*`(7)/`schedule:*`(3)/`ima:*`(7)/`pkulaw:*`(4)/`skillhub:*`(2) —— 无已核实的 runtime 路由；②`write:export`/`document:*`/`legal-research:*`/`templates:generate/learn`(共 10) —— 需 docx/pdf 转换器依赖 | 决定它们能否在不装依赖、不猜路径的前提下转 R | ①需先定 runtime 侧是否新建路由（属 port-plan 模块批次）；②需一次性依赖评审（`html-to-docx`/`docx-preview`/`pdfjs`） |
| **U-09** | `deepseek:config:read/write` 的**配置文件路径** | 原壳读写的目标文件未从 bundle 恢复；猜错会写坏用户的 runtime 配置 | 该族 3 条按裁定顺延 C3，暂保持响亮桩 | 从 renderer 侧反查调用点，或读 Kun 版参照 |
| **U-10** | **本环境无外网**（阻断 ① 的直接原因） | 代理 `127.0.0.1:10808` 请求超时；直连 `registry.npmjs.org` DNS 解析失败 | electron 装不上 → 壳起不来 → 八项视觉零结果；真模型 turn 亦不可行 | 换有网机器 / 给离线 electron 包（§9.2 A/B） |
| **U-11** | `vis030-8check.mjs` 的**适用对象** | 头部硬编码 `D:/JusciteVision030/Juscite.exe`，那是 0.2.0 安装态；`shell-source/` 需先打包再改点 | 即使有 electron，现有探针也不会自动测到本工程 | R1a 收口时新建/改点探针（建议放 `shell-source/scripts/`，免破坏 `probe-b9-consistency` 的 I2 映射覆盖） |

---

## 8. 自检

| 项 | 结论 |
|---|---|
| 组装树/产物目录是否被写 | ❌ 未写（只读；`vendor-renderer.mjs` 只写 `shell-source/renderer-vendored/`，本批未执行） |
| 两参照目录是否被写 | ❌ 未写（只读） |
| 是否 commit / push | ❌ 均未 |
| KEY / `.env` 是否读或打印 | ❌ 未读未打印；本轮生成的 runtime token 为**进程内随机生成**，非读取任何密钥文件 |
| 产出是否只在新目录 + 一个 docs 文件 | ✅ `shell-source/**` + `docs/shell-reverse-log-20261117.md` |
| 是否声称等价 | ❌ 明确未声称（见 §4.2、§4.4 与 §1.2 E-1） |

---

## 9. R1a 收口结论（按业主 2026-11-17 三项条件逐条判定）

业主裁定：**R1a 完成 = ①八项视觉全绿 ②既有探针零回归 ③S 剩余 ≤23**。

| 条件 | 判定 | 依据 |
|---|---|---|
| ① 八项视觉全绿 | ❌ **未达成（阻断 3→1）** | §4.4：B-1/B-2 已用离线 electron 解除，工程**已真跑**（§4.5 V-7）；**唯一硬阻断 B-4 = 八项需真实模型回合，模型通道需外网**。零项结果，不主张 |
| ② 既有探针零回归 | ✅ **达成** | §4.3：4 探针全绿（113/35/23 checks + import boundary）+ 哈希 165 文件 PASS；唯一 FAIL 为 GUI 启动检查，非回归 |
| ③ S 剩余 ≤23 | ✅ **达成** | 台账 **R 70 / S 23 / D 19**；D=19 为同裁定顺延项（C3 文档族 12 / B4 技能 1 / B0-R5 安装器 2 / B5 外部源 4），不计入收口 |

### 9.1 结论

> **R1a 不宣告收口。** 三项条件中 ②③ 已达成并有证据；① 的**环境阻断已从 3 条收敛为 1 条**（工程已在真 Electron 34.5.1 中跑通，见 §4.5 V-7），剩余唯一硬阻断是**真实模型回合所需的模型通道**。
> 按「不静默、不预支」纪律，本文件**不填视觉结论、不以 vendor 同源替代验收**。

### 9.2 解除 ① 所需的最小条件（已收敛为 1 硬阻断 + 1 准备项）

| 状态 | 条件 | 谁能做 |
|---|---|---|
| ✅ **已解决** | Electron 运行环境 | 已用本机离线包 `electron-v34.5.1-win32-x64.zip` 解到 `shell-source/.electron-dist/`（190.5 MB，未打包态） |
| ❌ **唯一硬阻断** | **可用模型通道**：外网可达 LLM provider（或提供本地/mock 模型端点） | 业主 / 施工方环境 |
| ⏳ **准备项（我可随时做）** | 为 `shell-source` 另建或改点八项探针（放 `shell-source/scripts/`，**勿放 `probes/`**，否则会跑红 `probe-b9-consistency` 的 I2 映射覆盖） | 我 |

### 9.3 本轮已消除的两个环境坑（写档防复发）

| 坑 | 现象 | 处置 |
|---|---|---|
| 宿主继承 `ELECTRON_RUN_AS_NODE` | electron 退化为纯 Node，任何 app 都报 `Cannot find module 'electron'`（最小 hello-world 同样失败） | 启动前 `Remove-Item Env:\ELECTRON_RUN_AS_NODE` |
| Chromium 开关位置 | `electron.exe . --remote-debugging-port=9333` → 端口不开 | 必须写成 `electron.exe --remote-debugging-port=9333 .`（开关在 app 路径**之前**）；另：本会话 CDP 的 HTTP 面不可达（TCP 通、无响应），故改用 `shell.log` + `did-fail-load` 零记录来判定渲染层加载成功 |

### 9.4 B0-R2 就绪状态（裁定 ③ 补充）

素材已核实到位（只读检查）：
`../juscite-trademark-2026-11-06-wordmark-oneline/00-masters-svg/` 下 **12 个 SVG** 齐备，含指定主标 `01-mark-graphic-bw.svg`（738 B）。
R2 开工前**不改构图**（CNIPA 注册商标锁定构图）。但 R2 按裁定「R1a 收口后接」，故 R1a 未收口期间 **R2 不启动**。

---

## 10. U-10 白名单外 11 通道建账（2026-11-20，批1-05 票#13 件6）

> 出处：`port-plan-modular-20261117.md` §7 U-10（:1329）——0.3.0 vendored 壳时代发现
> 「preload `ALLOWED` 白名单外确有注册的 11 个通道」，建议「以『未暴露面』独立建账，
> 不并入 202」。本节=该独立账，按业主「同意1-15」（53 项表 #11/#14 去重口径）落账。
> **不并入**本文件 §1.2 的 112 通道台账单位（两套口径不相干）。

### 10.1 原发现（0.3.0 vendored 壳，port-plan U-10 原文口径）

| 通道族 | 数量 | 通道 |
|---|---|---|
| `license:*` | 6 | vendored `license.js` 许可体系（与 U-11 同族：`assertAiAllowed` 空实现、纯本地验签+硬件绑定） |
| `account:plans` / `account:subscribe` / `account:checkout:refresh` | 3 | 付费/账号商业面 |
| `redaction:source:drop` | 1 | 脱敏页面域通道（脱敏域现行走 runtime `/v1` 面，M06/M07） |
| `app:version` | 1 | 版本号读取 |

### 10.2 现态核查（2026-11-20，重建壳源树=现役交付面；gate shellmain 步以重建产物 /MIR 替换 asar-src）

| 通道 | 重建壳现态 | 证据 | 处置 |
|---|---|---|---|
| `app:version` | **已收编进白名单** | `shell-source/src/shared/channels.ts:104`（ALLOWED 集内）+ `preload/index.ts:332`（getAppVersion）+ `main/ipc.ts` 处理器在位 | ✅ 消账 |
| `license:*` ×6 | **未随重建存活**（全树零命中） | `shell-source/src` grep `license:` = 0（channels.ts / preload / ipc.ts 三面） | 挂 U-11 业主裁定（原设计未纳入、列暂缓） |
| `account:*` ×3 | **未随重建存活**（全树零命中） | 同上 grep `account:` = 0 | 付费/账号商业面，业主裁定是否纳入 |
| `redaction:source:drop` ×1 | **未随重建存活**（全树零命中） | 同上 grep = 0；脱敏域通道现行走 runtime HTTP 面 | 无消费方，无需补建 |

### 10.3 白名单完整性普查（2026-11-20 实测）

- `shell-source/src/shared/channels.ts` `ALLOWED` 集合计 **118** 条字面量；
- `shell-source/src/preload/index.ts` `invoke()` 通道面去重后 **112** 条，**全部 ∈ ALLOWED**（白名单外 0 条）；
- 结论：**现役重建壳=preload 白名单外注册通道 0 个**——U-10「总数口径 ±11」的 UNKNOWN 关闭
  （vendored 壳不再交付；其 11 通道中 1 个已收编、10 个未随源码接管存活，无隐性功能面随包）。
- 后续若启用 license/account 族：按 B2 六能力 capability 化路径重建 + 通道入 `ALLOWED`
  白名单，不走白名单外注册（本账关闭前为新通道的准入基线）。
