# B10 许可审计报告（juscite 0.3.0 施工批 · license-audit-0.3.0）

- 工单：ROADMAP.md:28 B10「安全与许可审计」后半段（③字体 OFL/vendor 声明核对 + ②node_modules 许可证审计的声明面）
- 审计人：B10施工-许可审计（施工代理，只改工单改动面）
- 日期：2026-11-17（全部核对当日实跑）
- 姊妹篇：CVE/许可证扫描方法与全表见 `docs/dependency-audit-0.3.0.md`；原始证据 `probes/repromats/b10-licenses/`（probe-b10-licenses.mjs 断言对象）
- 审计对象：分发资源树 `packaging/out/app-dir/resources/**`（壳 out/ **只读取证，零改动**，含 app.asar 只读直读）+ `vendor/**` + `.tools`（仓外工具区）
- 红线遵守：四参照目录只读零写入；KEY 未读未录；不 git commit；「禁动第三方开源许可声明」（construction-playbook §六）——本单只核对，不动任何声明文件

---

## §1 字体清单与 OFL 声明核对（工单③主体）

### 1.1 分发资源树内全部字体（五处，实文件枚举，无遗漏——asar 内字体经归档头全量枚举交叉验证）

| # | 位置 | 字体 | 许可证 | 声明在位 |
|---|---|---|---|---|
| 1 | `resources/office-fonts/`（asis 资源，非 asar 内） | NotoSerifSC-Regular.ttf / NotoSerifSC-Bold.ttf | SIL OFL 1.1 | **OFL.txt 在位**（SIL OFL 1.1 全文 + Google 版权行）+ **fonts.json 来源链在位**（source=google/fonts OFL/notoserifsc 变量字体 URL + sourceSha256 + fontToolsVersion 4.63.0 + 两枚实例化字体 SHA256） |
| 2 | `app.asar`/`app.asar.unpacked` 两面的 `juscite/node_modules/pdfjs-dist/standard_fonts/` | LiberationSans-{Regular,Italic,Bold,BoldItalic}.ttf ×4 | SIL OFL 1.1（Liberation 族上游许可） | pdfjs-dist `LICENSE`（Apache-2.0）在位（asar 内与解包面双在位，实读核验）；字体级 OFL 文本随 Liberation 上游，npm 包不随发（具名缺口 L-1） |
| 3 | 同上 standard_fonts/ | Foxit 族 .pfb ×10（Dingbats/Fixed×4/Serif×4/Symbol） | pdf.js 项目随包再分发形态（Mozilla pdf.js standard_fonts 集合，其许可声明在 pdf.js 仓） | 同上（Apache-2.0 项目 LICENSE 在位；per-font 声明在 pdf.js 仓，npm 包不随发——具名缺口 L-1） |
| 4 | `app.asar` 内 `/out/renderer/pdfjs/standard_fonts/`（壳渲染端副本 ×14） | 同 #2/#3 同族 | 同上 | 同上 |
| 5 | `app.asar` 内 `node_modules/katex/dist/fonts/` | KaTeX 字体 ×61（AMS/Caligraphic/Fraktur/Greek/Math/Main/Mono/SansScript/Script/Size/Terminal ×ttf/woff/woff2） | SIL OFL 1.1（KaTeX fonts 目录上游口径；代码本体 MIT） | `node_modules/katex/LICENSE`（MIT）asar 内在位实读核验；字体 OFL 文本随 KaTeX 仓 fonts/ 目录，npm 包不随发（具名缺口 L-1） |
| 6 | `office-runtime/python/Lib/site-packages/reportlab/fonts/` | Vera.ttf / VeraBd.ttf / VeraIt.ttf / VeraBI.ttf + hb-test.ttf | Bitstream Vera 许可（允许随软件再分发）+ harfbuzz 测试字体 | reportlab 自身 `reportlab-4.5.1.dist-info/licenses/LICENSE`（BSD 三条款全文）在位；字体级许可随 reportlab 上游树（具名缺口 L-1） |

### 1.2 Noto 字体来源链实测（fonts.json 声明 vs 实文件）

```
命令：node 实算两枚 .ttf 的 SHA-256 与 fonts.json 逐字比对
NotoSerifSC-Regular.ttf e7a24cbd…d3daf9 == fonts.json 声明  MATCH
NotoSerifSC-Bold.ttf    f2bc9cae…3997814 == fonts.json 声明  MATCH
```

声明链完整：上游来源 URL（google/fonts OFL/notoserifsc 变量字体）+ 上游哈希 + 实例化工具版本 + 实例化产物哈希，且实文件与声明逐字一致。OFL.txt 实读标题 = 「SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007」（探针按该标题行断言）。**OFL 合规要点核对**：OFL 1.1 允许随软件捆绑/再分发（不得单独售卖字体本体、衍生须留 OFL、保留字不得用于衍生名）——本产品为捆绑形态，合规。

### 1.3 具名缺口 L-1（留档，不阻塞）

npm 生态惯例：包内二进制资源（pdfjs standard_fonts、katex fonts、reportlab fonts）的 per-font 许可文本留在各自上游仓库，npm tarball 不随发。三处均满足「随包可再分发 + 项目级 LICENSE 在位」，字体本体许可与项目许可（Apache-2.0/MIT/BSD）的许可族均允许捆绑。**移交**：重打包批如需把 per-font 声明文件补进资源树（如 office-fonts 同款 OFL.txt 形式），须与「Kun 基线 diff ⊆ 唯一变更点」纪律联动评审——非必须。

## §2 Electron/Python/Tcl vendor 声明核对

| 面 | 声明文件 | 状态 |
|---|---|---|
| Electron 运行时（app-dir 顶） | `LICENSE.electron.txt` + `LICENSES.chromium.html` | **在位**（Kun 基底继承，baseline-app-dir 同构对照一致） |
| 嵌入式 Python 3.11（office-runtime/python/） | `python/LICENSE.txt`（PSF 历史全文，实测含 PSF 字样 18 处） | **在位** |
| Tcl/Tk 8.6（office-runtime/python/tcl/） | `tcl/tk8.6/license.terms`（+demos 同款） | **在位** |
| Python 三方栈 12 包 | 各 `*.dist-info/METADATA` License 字段（dependency-audit §2.2 面 7） | **全部在位**（reportlab 的 LICENSE 全文在其 dist-info/licenses/ 内） |

## §3 vendor 树核对

| 项 | 事实 | 结论 |
|---|---|---|
| opencode 内核 | `vendor/opencode/`（opencode-windows-x64@1.19.5 tarball + package/bin/opencode.exe）；分发挂载 `resources/app/bin/opencode.exe`；**SHA-256 实算 `d7b47338…698a3fa` 与 `packaging/hashes/opencode.exe.sha256` 基线逐字一致**（三账：vendor tarball ↔ 哈希基线 ↔ 分发树） | 身份链闭合。**具名缺口 L-2**：tarball package.json 无 license 字段、无 LICENSE 文件。上游 opencode（anomalyco/opencode，原 sst/opencode）为 **MIT**（上游核实 2026-11-17）；仓内同项目 `@opencode-ai/sdk@1.19.5` license=MIT 为旁证。MIT 允许再分发，合规但声明缺位 |
| @officecli/officecli | `@officecli/officecli@1.0.143` license=**Apache-2.0**（含 vendor/officecli.exe 二进制） | 声明在位（package.json 字段），合规 |
| data-compliance-review-codex | `app.asar.unpacked/vendor/data-compliance-review-codex/`（data-compliance-web Flask 服务 + projects kit） | 自家资产（第一方），无第三方许可含义；其 Python 依赖族=office-runtime 同栈（§2 已扫） |
| 声明核对规则 | 「禁动第三方开源许可声明」（construction-playbook §六） | 本单零改动，全部只读 |

**具名缺口 L-2 处置**：重打包批在资源树补 `opencode` 声明文件（建议形态：`resources/app/bin/opencode.LICENSE`（MIT 全文 + 上游版本/哈希行），或 vendor tarball 补 LICENSE 后重走哈希基线）。MIT 合规性不受缺位影响（再分发权已成立），缺的是声明完备性——留档移交，不阻塞。

## §4 node_modules 许可证面（摘要，全表在姊妹篇）

- 七面扫描（runtime 自有树 131 / repack 空 lock / asar 合并 224 / 解包 juscite 188 / 原生解包 9 / .tools 245 / site-packages 12）**全部 100% permissive，零 copyleft 实装，零缺声明包**——直方图与特殊表达式（jszip 双许可取 MIT 支、duck BSD 三条款文本核实、pako MIT AND Zlib、reportlab BSD 全文在位）逐项见 `docs/dependency-audit-0.3.0.md` §2。
- 白名单与表达式求值固化在 `tools/license-scan.mjs`；探针 `probes/probe-b10-licenses.mjs` 每次全量复扫并断言（新依赖引入 GPL/AGPL 类或缺失声明 → 探针红）。

## §5 工具注册口径核对（红线项）

本单未新增任何模型可调工具（审计探针与扫描器均为开发时脚本），工具注册面 / 审批门 policy 字段 / delegate 白名单具名放行表零改动；既有链路（tools/mcp-server.ts 注册 → server/approval-gate.ts 审批门 → server/tool-allowlist.ts 具名放行表）不在本单改动面。同口径先例：B10-1 安全审计单 §4。

## §6 实测底账（本轮全部实跑）

| 核对 | 命令/方法 | 结果 |
|---|---|---|
| 分发树字体全量枚举 | `asar list app.asar`（25268 项）字体扩展名全量过滤 + 文件树 find 双口径 | 五处字体面，无遗漏（§1.1） |
| Noto 哈希链 | 实算 SHA-256 对比 fonts.json | 双 MATCH |
| OFL.txt 内容 | 实读 | SIL OFL 1.1 全文在位 |
| pdfjs-dist LICENSE | asar 内 offset 直读 + 解包面实读 | Apache-2.0 双在位 |
| katex LICENSE | asar 内 offset 直读 | MIT 在位（Khan Academy 版权行实读） |
| Electron/Chromium 声明 | app-dir 顶实读 | 双在位 |
| Python PSF / Tcl | LICENSE.txt 实读 + license.terms find | 双在位 |
| opencode.exe 身份链 | SHA-256 实算 | 与 packaging/hashes 基线逐字一致 |
| 上游 opencode 许可 | 网络核实（上游仓 opencode.ai / GitHub anomalyco/opencode） | MIT |
| 七面许可证扫描 | `node tools/license-scan.mjs …`（全参） | 全绿（姊妹篇 §2.2） |
| 回归守卫 | `node probes/probe-b10-licenses.mjs` | PASS（全部断言，exit 0） |

## §7 移交与残余

1. **L-2 opencode 声明文件补位**（重打包批，联动哈希基线）。
2. **L-1 per-font 声明文件**（可选，同批评审）。
3. 分发树依赖 CVE 面（15 advisories 与打包批处置建议）见姊妹篇 §3/§6——与 L-1/L-2 同属「重打包批唯一变更点」评审范围。
