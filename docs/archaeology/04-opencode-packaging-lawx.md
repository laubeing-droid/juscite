# 考古报告 04：juscite-opencode版 产线现场与 LawX 原版（2026-11-14，只读考古）

> 来源现场：`D:\Codex\1.法律工作区\juscite工作区\juscite-opencode版`。LawX（lvjian-client v0.4.2）→ Juscite v0.1.0 换皮工程的一次性现场归档。允许旧名作历史事实引用。

**总体结论**：非源码仓库，是换皮工程的取证包。产线核心 = **手工 asar 重建 + 手工 rcedit，electron-builder 只当 NSIS 打包器（signAndEditExecutable:false）**；本现场只有 NSIS 目标，无便携 zip 先例。

**时间线**（2026-11-14 mtime）：09:01 原版快照与扫描 → 09:07 rebrand → 09:11-09:12 ICO → 09:10-09:13 组装 app-dir（rcedit）→ 09:14-09:16 electron-builder 出包 → 09:17 dist 落位 → 09:24-09:43 安装/卸载/残留验证 → 09:44-09:45 文档定稿。原版 LawX 制品时间戳 2025-10-24。

---

## 1. 顶层结构

| 条目 | 性质 |
|---|---|
| VERIFICATION.md | Juscite V0.1.0 验证记录 |
| verify.ps1 | 残留扫描+哈希+运行检查（-FullInstall/-RegenerateHashes）；注意其期望的源码树布局在本归档不存在（哈希校验在此位置跑会全报缺失）[推断：归档未保持相对布局] |
| integrity-hashes.txt | 48 个关键文件 SHA-256 基线 |
| assets/ | 仅 juscite-trademark-pack/（77 文件：16 SVG 母版 + CNIPA JPG + PNG + MANIFEST） |
| build/ | 换皮+打包全过程脚本与中间产物 |
| dist/ | 仅 Juscite-Setup-0.1.0-x64.exe（309,211,631 B，NSIS） |
| installer-extract/ | 原版 LawX 安装包 7z 解包 |
| internal-archive-orig-brand/ | 原品牌证据归档 |
| runtime/ | 原版 LawX 安装后运行时树（LawX.exe 188,797,440 B） |

---

## 2. build/ 产线脚本

### rebrand.mjs（品牌替换总控，90 行）
1. MAP 顺序字面替换：`lawyerai.xingpanyun.com → ops.juscite.example.com`（占位域先行）、`LawX→Juscite`、`lawx→juscite`、`LAWX→JUSCITE`、`lvjian→juscite`、`LVJIAN→JUSCITE`；白名单 .js/.md/.json/.yml/.html/.css/.svg/.map/.txt，跳过 node_modules 和 bin
2. 日志 → rebrand_changes.log
3. package.json version → 0.1.0
4. 幂等重命名 10 个 agent 提示词 `lawx-*`/`lvjian*` → `juscite-*`
5. 从商标母版 `13-wordmark-oneline-bw.svg` 生成 360x100 字标覆盖 dist/juscite-wordmark.svg
6. `juscite-final-appicon.png` 覆盖 dist/app-icon.png

### make-ico.mjs（手工 ICO 装配器，31 行）
7 尺寸 PNG 手写二进制头拼 PNG-in-ICO（Vista+），零第三方图标库——**新产线可直接借鉴替代 png-to-ico**。

### 验证/调试脚本（.ps1，硬编码原产线路径）
probe.ps1（redaction-ocr.exe 品牌残留探测）、scan-debug/2/3.ps1（全树扫描→UTF-8 解码→逐字节 ASCII 暴力搜索三连）、test-install.ps1（启动检查）、uninstall.ps1（静默卸载+残留校验）、screenshot*.ps1（Win32 抓窗口截图）

### 中间产物
| 目录 | 内容 |
|---|---|
| build/app-dir/ | 换皮后完整 Electron 运行时（Juscite.exe 188,761,088 B + resources/app.asar 91,540,232 B + app/ + app.asar.unpacked + app-update.yml + ops-config.json + elevate.exe）——**electron-builder 的打包输入** |
| build/ico/ | 7 尺寸 PNG + juscite.ico |
| build/rcedit-tmp/ | rcedit ^5.0.2 一次性 npm 工程 |
| build/repack/ | **electron-builder 工程**：内嵌 build 配置（appId `com.laubeing-droid.juscite`、productName Juscite、**electronVersion 33.4.11**、win.icon ../ico/juscite.ico、**signAndEditExecutable:false**、target 仅 nsis/x64、nsis oneClick:false + perMachine:false + allowToChangeInstallationDirectory:true + artifactName "Juscite-Setup-${version}-${arch}.${ext}" + 双快捷方式）；electron-builder ^26.18.0 |
| build/.eb-cache/ | nsis-3.0.4.1、nsis-resources-3.4.1、7zip 缓存（离线复现） |

**产线分工（显式）**：`signAndEditExecutable:false` 让 eb 不碰 exe；图标/版本资源由 rcedit 在打包**前**完成。asar 确被重建（体积缩 ~523KB，21/25 个 JS 有替换）但重建命令未留档 [推断：npx @electron/asar 临时手段]——**新产线要补的第一块**。全程无签名。

---

## 3. installer-extract/（原版 LawX Setup 解包）

- `$PLUGINSDIR/app-64.7z`（300,820,290 B）——应用本体（eb NSIS 模板标配载荷）
- nsis7z.dll、StdUtils/System/UAC/WinShell/nsDialogs/nsExec.dll、modern-wizard.bmp
- `$R0/Uninstall LawX.exe`
- **安装位置**：`%LOCALAPPDATA%\Programs\Juscite`（原版 LawX），数据目录 `%APPDATA%\Juscite`，per-user 无 UAC

---

## 4. runtime/（LawX.exe 运行时树）——目录布局三轨制

```
runtime/
├─ LawX.exe（Electron 主 exe）
├─ Electron 运行时文件（dll/pak/locales 55/icudtl/v8 snapshot）
└─ resources/
   ├─ app.asar（92,063,763 B 主应用：业务代码+node_modules）
   ├─ app/（松散目录，与 asar 并存！无 package.json，仅运行时挂载资源）
   │  ├─ .opencode/agent/（10 个提示词 md）
   │  └─ bin/（opencode.exe 179,998,248 B + redaction-ocr.exe 113,685,166 B + redaction-ocr.sha256）
   ├─ app.asar.unpacked/（原生：sharp-win32-x64、better-sqlite3 electron 版、onnxruntime-node）
   ├─ app-update.yml（updates.lvjian.example.com）
   ├─ ops-config.json（{"opsApi":"https://lawyerai.xingpanyun.com"}）
   └─ elevate.exe
```
换皮后对应：`build/app-dir/`，agent md 已是 10 个 juscite-*.md，yml/json 换占位域（逐一 diff 确认）。

---

## 5. pristine-tree-snapshot/（LawX 原版 v0.4.2）

### package.json
- `name: lvjian-client`、productName: LawX、version 0.4.2、description "LawX AI 律师工作台"、main dist-electron/main.js
- dependencies：@opencode-ai/sdk **1.18.31（固定）**、@huggingface/transformers ^4.3.1、onnxruntime-node 1.23.2（精确+overrides）、better-sqlite3 12.4.1、docx 9.7.1、electron-updater ^6.8.9、react 18.3.1、mammoth/unpdf/word-extractor/iconv-lite/chardet/jszip/qrcode/driver.js/@fontsource/noto-serif-sc、legacy-doc-to-text（GitHub tar.gz）、xlsx（sheetjs CDN）
- **无 devDependencies、无 scripts、无 build 字段**——原版不带打包产线

### 顶层结构
dist/（渲染端：app-icon.png、assets/含 noto-serif-sc 字体、index.html title "LawX · AI 律师工作台"、lawx-wordmark.svg）、dist-electron/、node_modules/（148 顶层包）、resources-extras/（与 runtime/resources/app 松散部分一一对应）。无自有 LICENSE 文件。

### dist-electron 模块清单（21 + mcp/ 6 = 25 个 JS）
agent.js 11,441 / agentClient.js 91,555 / agents.js 1,582 / db.js 97,214 / deviceIdentity.js 10,221 / **ipc.js 7,476,935** / legalData.js 54,938 / legalSkills.js 346,809 / license.js 18,653 / **main.js 8,663,899** / navGuard.js / pathGuard.js / preload.js 6,415 / reminders.js / sanitizeHtml.js / secrets.js 11,498 / support.js / weixin.js 273,650 / workspace.js；mcp/：citations.js 5,206 / command.js / **firstPartyServer.js 231,050** / ipc.js 40,085 / plugins.js 8,812 / registry.js 4,557

### 换皮差异（组员改了什么）
- 纯文本替换即全部变更：21/25 JS 有替换；渲染端 569 处；ipc.js 154、main.js 283、weixin.js 39；**总计 1,157 处 / 36 文件**；node_modules（3,545 文件）与 bin/ 二进制完全未动
- package.json：4 处 + version 0.4.2→0.1.0（新品牌从 0 计版）
- 10 个 agent md：内容替换 + 改名
- 业务逻辑零改动（VERIFICATION 声明微信登录/许可/IPC/DB 表结构未变）
- **风险提示**：license salt 原值 `lvjian-device-v2` 含旧词根——无差别文本替换会波及 salt（验签数据跨版本不兼容）；**品牌替换 MAP 必须保持"特殊域名优先于通用词根"的顺序**

---

## 6. scan_reports/

- rebrand_changes.log：36 文件 1,157 处（main.js 283、渲染端 569、ipc.js 154、weixin.js 39）
- changed_files.txt：28 个变更/改名路径
- base/baseline_files.txt：全量 4,183 文件（3,545 在 node_modules，业务 ~638）

---

## 7. VERIFICATION.md 摘要

- Electron 33.4.11（与 repack electronVersion 一致）
- 单 NSIS 安装包，SHA-256 在案；装 %LOCALAPPDATA%\Programs\Juscite，数据 %APPDATA%\Juscite
- 验证：完整性（node --check + 哈希）→ 标识扫描 → 静默装 /S → 启动检查（4 进程、窗口标题 `Juscite · AI 律师工作台`、数据目录、10 agent md 同步）→ 静默卸载 + 残留检查
- 功能回归：MCP 注册表（pkulaw/qcc/chineselaw + 24 工具）、微信登录、自动更新（占位域）、许可验证、IPC/DB——全部"逻辑未变"
- exe 版本资源：ProductName=Juscite、CompanyName=laubeing-droid、FileDescription=Juscite AI 律师工作台...、FileVersion=0.1.0

---

## 8. integrity-hashes.txt

48 文件 SHA-256，粒度文件级全内容；覆盖 dist-electron 25 + dist 9 + resources-extras 13 + package.json；**排除 .woff/.woff2/.exe**，node_modules 不覆盖；配 -RegenerateHashes 重建。

---

## 对新产线（electron-builder NSIS + 便携 zip）的直接借鉴

1. **可照抄的 eb 配置骨架**：repack/package.json:5-30（appId/productName/electronVersion 精确锁/nsis oneClick:false + perMachine:false + allowToChangeInstallationDirectory + artifactName 模板 + 双快捷方式）——本现场验证过可出可用安装包
2. **rcedit 外置模式**：signAndEditExecutable:false + 独立 rcedit 步骤先于打包
3. **ICO 零依赖生成**：make-ico.mjs 的 PNG-in-ICO 手工装配可复用
4. **本现场没有、需从 0 补的**：便携 zip 目标（eb target zip 或手工 7z）；asar 重建步骤脚本化；代码签名；哈希基线排除项重设计
5. **风险提示**：license salt、updater cacheDir 等含旧词根的标识符会被无差别替换波及；替换 MAP 保持"特殊域名优先于通用词根"顺序
