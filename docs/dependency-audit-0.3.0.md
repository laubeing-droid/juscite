# B10 依赖审计报告（juscite 0.3.0 施工批 · dependency-audit-0.3.0）

- 工单：ROADMAP.md:28 B10「安全与许可审计」后半段（①npm audit + ②node_modules 许可证扫描）；字体 OFL/vendor 声明核对与许可证面全表见 `docs/license-audit-0.3.0.md`（本单姊妹篇）
- 审计人：B10施工-许可审计（施工代理，只改工单改动面）
- 日期：2026-11-17（审计快照日；全部命令当日实跑，代理 127.0.0.1:10808，npm 11.20.0）
- 原始证据（probe-b10-licenses.mjs 断言对象）：`probes/repromats/b10-licenses/`
  - `npm-audit-runtime.json`（runtime 全量）/ `npm-audit-repack.json` / `npm-audit-tools.json`（打包工具链）
  - `npm-audit-shipped-snapshot.json` + `shipped-snapshot-synthetic-lock.json`（**分发树实装版本**的合成 lock audit，207 包，见 §3）
  - `npm-audit-shell-manifest.json`（壳 manifest 若今日全新安装的假想视图，守门参考，非实装口径，见 §3.3）
  - `license-inventory.json`（许可证扫描全量输出，tools/license-scan.mjs 生成）
- 红线遵守：四参照目录只读零写入；壳 `packaging/out` 只读取证零改动；KEY（runtime/.env）未读未录；不 git commit

---

## §1 npm audit：runtime 与 packaging/repack（工单①）

### 1.1 runtime（`runtime/package.json` + `package-lock.json`）

```
命令（cwd=runtime）：HTTPS_PROXY=http://127.0.0.1:10808 npm audit --json
结果：found 0 vulnerabilities
  metadata.vulnerabilities = {info:0, low:0, moderate:0, high:0, critical:0, total:0}
  metadata.dependencies    = {prod:132, dev:4, optional:0, peer:0, peerOptional:0, total:135}
命令（同日）：HTTPS_PROXY=… npm audit --omit=dev --json
结果：prod-only 亦 total:0（prod deps:132）——生产依赖面零已知漏洞
```

- 直接依赖三家全为关键依赖且许可证宽松：`@modelcontextprotocol/sdk@1.32.2`（MIT）/ `@opencode-ai/sdk@1.19.5`（MIT）/ `better-sqlite3@12.11.1`（MIT）；dev 面 `typescript@5.9.3`（Apache-2.0）/ `zod@4.6.7`（MIT，经 SDK 传递）/ `@types/*`。
- lockfile 与 package.json 同步（audit 无 out-of-sync 报错即证）。
- **结论：无高危项，零处理需求。**

### 1.2 packaging/repack（`packaging/repack/package.json` + `package-lock.json`）

```
命令（cwd=packaging/repack）：HTTPS_PROXY=… npm audit --json
结果：total:0；metadata.dependencies = {prod:1, dev:0, total:0}
```

- `packaging/repack/package-lock.json` 为**空 lock**（仅根包条目，声明依赖数 0，tools/license-scan.mjs scanLock 实测 declared:0）——electron-builder 重打包走工作区固定工具区 `.tools/`（仓外，见 1.3），repack 工作面本身零依赖，审计面自洽为空。

### 1.3 打包工具链（工作区 `.tools/`，仓外固定工具区 = packaging 侧真实依赖面）

```
命令（cwd=.tools）：HTTPS_PROXY=… npm audit --json
结果：total:6 —— {info:0, low:0, moderate:6, high:0, critical:0}
  deps: {prod:266, dev:0, optional:22, peer:23, total:305}
```

| 包 | 级别 | 受影响区间 | 传导链 | 修复提示（npm） |
|---|---|---|---|---|
| minimatch | moderate | 7.0.0–11.0.0 | 根因通告：`globparts amplification` CPU DoS（[GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249)） | 降级 electron-builder → 25.1.0（semver-major） |
| @electron/universal | moderate | 1.5.0 / 2.0.0–3.0.3 | 经 minimatch 9.0.9（嵌套副本实装 9.0.9，在区间） | 同上 |
| app-builder-lib | moderate | ≥24.13.4-alpha.0 | 经 minimatch 10.2.6 + 上两行 | 同上 |
| dmg-builder / electron-builder / electron-builder-squirrel-windows | moderate | 见 audit JSON | 经 app-builder-lib | 同上 |

**具名论证（留档不处理）**：
1. **纯构建时面**：`.tools/node_modules` 永不进入任何分发产物（asar/app-dir 内容 = Kun 基底 + runtime 树，construction-playbook §4.3/§4.4），漏洞仅在重打包时的 glob 展开路径可达，触发前提=恶意构造的深 brace 模式文件名入 glob——NSIS 重打包输入为自家树，无攻击者可控输入通道。
2. **级别=moderate 且无 RCE/注入语义**（纯 CPU 放大 DoS）。
3. **npm 给出的唯一修复路径 = electron-builder 26.18.0 → 25.1.0 大版本降级**：降级重风险高于收益（NSIS 重打包链与 B8/B9 已实跑基线绑定），不取。实装 minimatch 副本具名：root `11.0.8`（>11.0.0 不在区间）、`@electron/universal` 下 `9.0.9`、`app-builder-lib` 下 `10.2.6`（在区间）、`3.1.5×3`/`5.1.9`（<7.0.0 不在区间）。
4. **移交**：electron-builder 上游发修复版（依赖 minimatch >11.0.0 或 backport）后按批次升级 `.tools`；跟踪项不设 deadline（构建时面）。

### 1.4 工单面之外的自加审计（本单全额完成「依赖 CVE」目标所需）

**分发树实装版本 audit（asar 内 207 包合成 lock）与壳 manifest 假想视图**——见 §3。此两面是 B10 行「依赖 CVE」的真正交付物：npm audit 只看仓内 lock，不看已打进 asar 的 Kun 基底树；不补上这块，B10 的 CVE 目标只覆盖了自家 runtime 一角。

---

## §2 node_modules 许可证扫描（工单②）

### 2.1 工具与判定语义

- 工具：`tools/license-scan.mjs`（本单新增，纯 node 无第三方依赖）。逐包读 `package.json` 的 `license` 字段（`licenses` 数组/`SEE LICENSE IN` 回退找 LICENSE 类/COPYING 类文件具名）；Python 面读 `*.dist-info/METADATA` 的 `License-Expression`/`License` + License 分类器；asar 面零落盘直读归档内 `package.json`（offset 直读，对壳 out/ 只读）。
- 白名单（permissive 传入许可）：MIT、ISC、Apache-2.0、BSD-2/3/4-Clause、BSD（弃用 SPDX，按文件核实文本）、CC0-1.0、Unlicense、0BSD、WTFPL、Zlib、Python-2.0、HPND、MIT-CMU、BlueOak-1.0.0、X11、Libpng、bzip2-1.0.6、curl、ICU、Unicode-3.0/DFS-2016、OFL-1.0/1.1、Artistic-2.0、PostgreSQL、NCSA、PSF-1.0/2.0、NBPL-1.0。
- 表达式求值：`OR` 任一析取支白即白（取最宽可用支，如 jszip `MIT OR GPL-3.0-or-later` 取 MIT 支）；`AND` 全部合取支白才白（如 pako `MIT AND Zlib`）。
- 输出清单：`probes/repromats/b10-licenses/license-inventory.json`（全量逐包）+ 本节直方图表。

### 2.2 七面扫描结果（2026-11-17 全绿：逐面白名单外/缺声明 = 0）

| # | 面 | 包数 | 直方图（license 字段值 × 包数） |
|---|---|---|---|
| 1 | `runtime/node_modules`（本仓 dev+prod 树） | 131 | MIT×112、ISC×10、Apache-2.0×3、BSD-3-Clause×3、BSD-2-Clause×1、(MIT OR WTFPL)×1、(BSD-2-Clause OR MIT OR Apache-2.0)×1 |
| 2 | `packaging/repack`（lock） | 声明 0 | 空 lock（见 §1.2） |
| 3 | 分发树 `app.asar` 内（壳根 node_modules + juscite face 合计，只读直读） | 224 | MIT×172、Apache-2.0×15、ISC×16、BSD-3-Clause×8、BSD-2-Clause×8、BSD×1、(MIT OR WTFPL)×1、(MIT OR GPL-3.0-or-later)×1、(MIT AND Zlib)×1、(BSD-2-Clause OR MIT OR Apache-2.0)×1 |
| 4 | 分发树 `app.asar.unpacked/juscite/node_modules` | 188 | MIT×145、Apache-2.0×15、ISC×12、BSD-3-Clause×6、BSD-2-Clause×5、BSD×1、(MIT OR WTFPL)×1、(MIT OR GPL-3.0-or-later)×1、(MIT AND Zlib)×1、(BSD-2-Clause OR MIT OR Apache-2.0)×1 |
| 5 | 分发树 `app.asar.unpacked/node_modules`（原生解包面） | 9 | MIT×5、Apache-2.0×3、(MIT OR GPL-3.0-or-later)×1 |
| 6 | `.tools/node_modules`（构建工具链） | 245 | MIT×184、ISC×22、BlueOak-1.0.0×11、BSD-3-Clause×9、Apache-2.0×8、BSD-2-Clause×5、Python-2.0×1、WTFPL×1、(WTFPL OR ISC)×1、0BSD×1、(MIT OR CC0-1.0)×1、(WTFPL OR MIT)×1 |
| 7 | `office-runtime/python/Lib/site-packages`（分发内 Python 三方栈，METADATA 口径） | 12 | MIT×7、BSD-3-Clause×1（lxml）、MIT-CMU×1（pillow）、BSD 文本×1（reportlab，dist-info/licenses/LICENSE 全文在位）、PSF-2.0×1（typing_extensions）、BSD-2-Clause×1（xlsxwriter） |

特殊表达式逐个具名（白名单判定依据）：
- `jszip@3.10.1 (MIT OR GPL-3.0-or-later)`：双许可取 MIT 支；GPL 支仅在直接以 GPL 分发 jszip 时触发，本产品走 MIT 支。
- `duck@0.1.12 "BSD"`（弃用 SPDX）：LICENSE 文件实读为三条款文本（Copyright 2013 Michael Williamson，保留版权声明+免责+不背书三条款）→ BSD-3-Clause 实质。
- `pako@1.0.11 (MIT AND Zlib)`：MIT 与 Zlib 双许可并存，均宽松。
- `reportlab@4.5.1`：METADATA License 字段为 BSD 文本串（非 SPDX），`reportlab-4.5.1.dist-info/licenses/LICENSE` 全文在位（BSD 三条款，Copyright ReportLab Inc.）→ BSD-3-Clause 实质。
- BlueOak-1.0.0×11（.tools，isaacs 系包）：OSI 已批准的退休许可（作者显式弃权状态），宽松传入许可。

**结论：全部七面 100% permissive，无 copyleft（GPL/AGPL/LGPL/MPL/SSPL/Elastic 类）实装，无 UNLICENSED/UNKNOWN，无缺失声明包。** 运行时面（面 1）与分发明面（面 3/4/5）零交叉污染。

### 2.3 关键依赖具名表（license-audit 探针断言对象）

| 依赖 | 版本（实装树） | license | 面 |
|---|---|---|---|
| @modelcontextprotocol/sdk | 1.32.2 | MIT | 1（runtime 自有树） |
| @opencode-ai/sdk | 1.19.5 | MIT | 1 |
| better-sqlite3 | 12.11.1 | MIT | 1 |
| typescript | 5.9.3 | Apache-2.0 | 1（dev） |
| zod | 4.6.7 | MIT | 1 |
| zod-to-json-schema | 3.25.2 | ISC | 1 |
| @officecli/officecli | 1.0.143 | Apache-2.0 | 4 |
| pdfjs-dist | 5.4.296 | Apache-2.0 | 4 |
| jszip | 3.10.1 | (MIT OR GPL-3.0-or-later) | 4 |
| mammoth | 1.12.0 | BSD-2-Clause | 4 |
| xlsx | 0.18.5 | Apache-2.0 | 4 |
| @opencode-ai/sdk（vendor/opencode tarball） | 1.19.5 | 无字段/无文件（具名缺口，见 license-audit §3） | vendor |

---

## §3 分发树 CVE audit（asar 实装快照）——工单①的完整覆盖

### 3.1 方法

npm audit 只覆盖仓内 lockfile；已打进 `app.asar` 的依赖树（壳根 node_modules 471 包 + 旧 juscite face 187 包，Kun 基底遗产）没有 lockfile（壳 out/ 永不改，不能在原位生成）。本单做法：**用 tools/license-scan.mjs 的 asar 直读能力枚举实装包的 name+version（207 条），在仓外 scratch 合成 lockfileVersion 3 lock（`shipped-snapshot-synthetic-lock.json`，仅 name+version，零 resolved），对它跑真实 `npm audit`**——审计对象=分发树里实际存在的版本组合，非假想重装。

### 3.2 结果（`npm-audit-shipped-snapshot.json`）

```
total:15 = {critical:1, high:11, moderate:3, low:0, info:0}；deps: prod 208 / total 207
```

| 包 | 实装版本 | 级别 | 代表通告（全清单见 audit JSON） | fixAvailable |
|---|---|---|---|---|
| proxy-addr | 2.0.7 | **critical** | GHSA-jqcg-44mw-7w3h：IPv4-mapped IPv6 trust subnet IP 欺骗 | true（升 2.0.8+） |
| @modelcontextprotocol/sdk | 1.29.0 | high ×6 | GHSA-6qxp/22jm/46jr/rvq5/f897/6prh（OAuth 凭据外送/任务会话越界/内存耗尽/bearer 跨服务/请求体限制/客户端跨源重放头体） | true（1.31.0+ 已修，本仓 runtime 树实装 1.32.2） |
| @xmldom/xmldom | 0.8.13 | high | ×10（well-formed 绕过注入族 + ReDoS 族） | true |
| axios | 1.16.1 | high | ×21（原型污染/ReDoS/NO_PROXY 绕过/头注入族） | true |
| body-parser | 2.2.2 | high | GHSA-v422/27r3（limit 静默失效 DoS、压缩尾字节 DoS） | true |
| fast-uri | 3.1.2 | high | ×11（host confusion/SSRF/scheme 注入族） | true |
| ip-address | 10.2.0 | high | ×8（SSRF/信任边界绕过族） | true |
| nanoid | 3.3.12 | high | GHSA-28wg/2v37（非安全生成器死循环） | true |
| postcss | 8.5.15 | high | GHSA-fxqj/r28c | true |
| source-map-js | 1.2.1 | high | GHSA-68fv-2mgg-jv7q | true |
| xlsx | 0.18.5 | high | GHSA-4r6h/5pgg（原型污染/ReDoS；**fix:false**，SheetJS 官方发版渠道不发布补丁） | **false** |
| zod | 4.4.3 | high | GHSA-mrhx-c7xc-m3w5（超大受约束集合校验内存耗尽） | true（4.6.6+，本仓 runtime 树实装 4.6.7） |
| @hono/node-server / hono / qs | 1.19.14 / 4.12.27 / 6.15.2 | moderate | GHSA-frvp 族 / GHSA-8j4g 族 / GHSA-x5fp 族 | true |

### 3.3 暴露面校准（具名，防虚警也防漏报）

**执行环境事实**（实读取证）：分发树里新 runtime dist 已落位（`app.asar.unpacked/juscite/dist` 含 path-guard.js resolveUnderRoot、serve-entry.js ephemeral-token 告示等 B10-1 加固产物实读命中），但**新 runtime 的自有依赖树（runtime/node_modules，全为已修补版本）没有随包**——模块解析落在 Kun 基底两棵旧树上（`app.asar.unpacked/juscite/node_modules` 187 包优先 → `app.asar` 根 node_modules 471 包兜底）。实测解析漂移具名：zod 4.4.3（自有树 4.6.7）、@modelcontextprotocol/sdk 1.29.0（自有 1.32.2）、better-sqlite3 12.10.0（自有 12.11.1）。

逐家族 live/latent 判定：
- **live**：axios 1.16.1（壳 IM 通道链依赖，网络面）；@modelcontextprotocol/sdk 1.29.0（新 runtime MCP 客户端经 provider.ts:23-25 使用 client 面；其 server 面 express/hono 依赖仅 SDK server 子路径加载——**新 runtime 只 import client 子路径**，故 express/proxy-addr/qs/body-parser/hono/@hono/node-server 家族对新 runtime = latent，对壳面待壳批核）；zod 4.4.3（SDK 内部 schema 校验 live；高危语义=超大集合校验内存耗尽，输入方=本机受信调用方，Bearer+Host 白名单已收口）。
- **latent（树内死重）**：xlsx 0.18.5（新 runtime 用自家 reader 替代，`runtime/src/knowledge/text-extractor.ts:7-8` 具名「replaces the optional xlsx package」）；@xmldom/xmldom、nanoid、postcss、source-map-js、fast-uri、ip-address、body-parser、proxy-addr（旧 runtime HTTP 栈遗留，dist 已整体换新，无 import 面）。

**处置（红线内已尽力，余项移交）**：
1. 本仓可控面已零漏洞（§1.1 runtime 树 0，含全部上表家族的修补版）。
2. 分发树修正 = 打包批动作（runtime 自有 node_modules 显式落位 juscite face + 裁剪旧树遗留），受「Kun 基线 diff ⊆ 唯一变更点」纪律与哈希基线重建联动（construction-playbook §一/§4.3；B9 记账联动），**不在本单红线内执行**。
3. xlsx fix:false 一项：分发树该包为 latent（自家 reader 替代），且其上游补丁仅经 SheetJS CDN 分发——移交打包批在落位 runtime 树时直接裁剪该包（不是升级）。
4. 壳 manifest 假想视图（`npm-audit-shell-manifest.json`：34 advisories / 7 high）= **若今日全新安装** manifest 区间会拉到的版本，非实装口径，仅作重打包批的守门参考（重打包时以实装树合成 lock 复审归零为目标）。

---

## §4 工具注册口径核对（红线项）

本单**未新增任何模型可调工具**（license-scan.mjs 与 probe-b10-licenses.mjs 均为开发时脚本，非 MCP 工具），工具注册面/审批门 policy 字段/delegate 白名单具名放行表零改动。既有 36+ 工具族的「注册（tools/mcp-server.ts）→ 审批门（server/approval-gate.ts）→ 白名单（server/tool-allowlist.ts 具名放行表）」链路不在本单改动面（B10-1 安全审计单 §4 同口径，其 probe-b3-tools-compliance/probe-approvals 复验在位）。

## §5 实测底账（本轮全部实跑）

| 动作 | 命令（cwd=仓根，代理已注） | 结果 |
|---|---|---|
| runtime audit | `cd runtime && HTTPS_PROXY=http://127.0.0.1:10808 npm audit --json` | total 0（135 deps） |
| runtime prod-only | `npm audit --omit=dev --json` | total 0（prod 132） |
| repack audit | `cd packaging/repack && npm audit --json` | total 0（0 deps） |
| .tools audit | `cd ..\..\.tools && npm audit --json` | 6 moderate（GHSA-g3hv-75wg-m249 链） |
| 许可证扫描 | `node tools/license-scan.mjs --json probes/repromats/b10-licenses/license-inventory.json --asar packaging/out/app-dir/resources/app.asar --shipped packaging/out/app-dir/resources/app.asar.unpacked --tools ..\..\.tools\node_modules --site packaging/out/app-dir/resources/office-runtime/python/Lib/site-packages` | 七面全绿（§2.2 表） |
| 分发树快照 audit | 合成 lock（asar 直读 207 包）→ `npm audit --json`（scratch） | 15 advisories（§3.2 表） |
| 字体/vendor 核对 | 见 license-audit-0.3.0.md §1-§3 | Noto hash 双 MATCH 等全绿 |
| 回归探针 | `node probes/probe-b10-licenses.mjs`（新增固化）+ `node probes/probe-b10-security.mjs` | 见本单 probe 与 B10-1 报告 |

## §6 移交与残余

1. **打包批工单建议**：runtime 自有 node_modules 落位 juscite face + 旧树遗留裁剪（消 15 advisories 主体 + 解解析漂移），联动哈希基线重建；xlsx 直接裁剪。
2. `.tools` electron-builder 升级跟踪（§1.3-4）。
3. opencode.exe 分发包缺 LICENSE 文件（MIT 上游核实， redistribution 合规但声明缺位）——重打包批补声明文件（见 license-audit-0.3.0.md §3）。
4. 壳 face（express 等根树包的实际消费方）未逐一追到 bundled renderer 内部——壳批若动 IM 通道时按 §3.3 校准表复核。
