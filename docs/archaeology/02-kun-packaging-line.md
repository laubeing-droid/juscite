# 考古报告 02：juscite-kun-组员跑路前作品 换皮产线（2026-11-14，只读考古）

> 来源现场：`D:\Codex\1.法律工作区\juscite工作区\juscite-kun-组员跑路前作品`。原产线在原品牌（legalwork）→ Juscite 换皮时运行；本报告供 electron-builder 新产线借鉴。允许旧名作历史事实引用。

**原产线总管线**（文件 mtime 重建，2026-11-14 上午）：

```
10:14 scan-brands.cjs → brand_scan.log          （换皮前摸底）
10:16 scan-zh.cjs                               （中文品牌候选扫描，无留档）
10:19 rebrand.cjs → rebrand_changes.log         （文本替换 + 目录/文件改名 + 4 特判文件）
10:23 resize.ps1 → make-ico.cjs → juscite.ico → rcedit 写 Juscite.exe 图标/版本资源
10:30~10:31 mm-test.cjs / mm-test2.cjs / mini-test/（asar --unpack glob 预演）
10:32:53 asar pack → build/out.asar（171,503,766 B）
10:33~10:35 cmp-unpacked.ps1 / cmp2.ps1 / cmp3.ps1（新旧 unpacked 对账）
10:37:43 打便携 zip → dist/Juscite-0.1.0-win-x64.zip
10:40 final-scan.cjs → gen-hashes.cjs（3799 哈希基线）
10:42 verify（FAIL→修复 UTF-8 编码→PASS）
10:43/10:44 PHASE-B-HANDOFF.md / VERIFICATION.md
```

**关键结论**：整条产线**完全没用 electron-builder**（零 electron-builder/NSIS 痕迹）：asar 用 `@electron/asar@4.3.2` 手工 pack，exe 资源用 `rcedit@5.0.2` 手工改，分发只有便携 zip。换皮为纯机械替换，换皮后 **0 处代码改动**（逐文件哈希闭合验证）。

---

## 1. build/ 产线脚本

### scan-brands.cjs（换皮前摸底）
输入源码树（硬编码路径）；输出 `scan_reports/brand_scan.log`。扫描 `legalwork`（忽略大小写）、`sunyifeisb-art`、`ghp_` token 三类；只扫文本扩展；node_modules 只汇总。

### scan-zh.cjs
中文品牌候选扫描（`['法律工作台','律师工作台','律见','律引','律智','法务通','律工','律务']`），仅 console 输出，无留档。

### rebrand.cjs（换皮主脚本）
- **替换映射表**（有序、字面、大小写敏感）：
  ```
  sunyifeisb-art -> laubeing-droid
  LegalWork      -> Juscite
  Legalwork      -> Juscite
  LEGALWORK      -> JUSCITE
  legalwork      -> juscite
  ```
- 范围：仅文本扩展；**跳过一切 node_modules 目录**（后唯一残留的根源）
- 4 个特判文件：①`app-update.yml` 整文件重写（generic + 占位域）；②`error-report.config.json`（repo + token 置空）；③主 `package.json`（version=0.1.0、productName=Juscite）；④`out/renderer/index.html` title 首字母大写
- 改名：`legalwork/` → `juscite/`（源码树 + unpacked）；全树文件名四种大小写形式改名

### final-scan.cjs（终扫）
模式 `['legalwork','Legalwork','LegalWork','LEGALWORK','sunyifeisb-art','ghp_']`；同时跳过 node_modules 和 office-runtime；无留档输出。

### gen-hashes.cjs（3799 哈希基线）
输出 `tools/integrity-hashes.txt`（`sha256  相对路径`，排序）。覆盖：`out/`、`juscite/`、`resources-extras/` 全树 + package.json + dev-hot-entry.cjs。排除：node_modules、office-runtime、office-fonts、__pycache__；.woff/.woff2/.ttf/.exe/.dll/.pyc/.zip/.pak。

### 图标链
`resize.ps1`（System.Drawing 缩 16/24/32/48/64/128/256 七档）→ `make-ico.cjs`（**纯 Node Buffer 手工拼 ICO**：6 字节头 + 7 个 16 字节目录项 + PNG 数据块直塞，PNG 压缩式 ICO，13,843 B）→ rcedit 写 exe。

### cmp*.ps1（换皮对账）
对比新旧 unpacked 文件清单；路径前缀归一化后比；隔离"只在新集"文件（pdf-parse 40 条目 unpack 化）。

### mm-test*.cjs + mini-test/（asar unpack glob 预演）
验证 minimatch 模式 `{juscite,vendor,node_modules/@napi-rs,node_modules/@openai,node_modules/better-sqlite3,node_modules/bindings,node_modules/file-uri-to-path,node_modules/jszip,node_modules/pdf-parse}`——即最终 `asar pack --unpack` 的 glob。

### 工具依赖
`@electron/asar ^4.3.2`（node ≥22.12）、`rcedit ^5.0.2`。zip 打包工具无脚本留档 [推断：7-Zip 类工具整树压缩]。

---

## 2. 便携包组装流程

```
runtime/      = 原品牌 Windows 便携版原样存档（Electron 34.5.1，exe 版本资源仍是原品牌 0.3.34）
build/out.asar  = 新 asar（手工 pack）
build/app-dir/  = 组装暂存区 = runtime 全量拷贝 + ①Juscite.exe（rcedit 改图标/版本）
                  ②resources/app.asar ← out.asar ③resources/app.asar.unpacked ← out.asar.unpacked
                  ④resources/ 其余 = 原资源换皮 + 2 特判文件
dist/Juscite-0.1.0-win-x64.zip = build/app-dir 原样压缩（12,514 文件，0 差异）
```

- **Electron 层零改动**：13 个运行时文件逐一 SHA-256 相同；唯一差异是 exe（rcedit 后 190,531,584 B）
- **zip 布局（扁平，无包装目录）**：根层 16 文件（Juscite.exe + Electron 运行时）+ locales/（56）+ resources/（12,442 = app.asar 1、app.asar.unpacked 4,266、skills 2,455、office-runtime 5,696、document 16、office-fonts 4、scripts 1、app-update.yml、error-report.config.json、ocr_agent.py、elevate.exe）
- **新 asar 内容**（22,399 条目）：out/ 709、juscite/ 3,912、node_modules/ 17,621、vendor/ 155、package.json、dev-hot-entry.cjs。新包把完整渲染端 out 全量打进 asar（self-contained）
- **unpack 差异**：唯一结构变化 = pdf-parse 40 条目 unpacked 化（去重瘦身 ~18.4 MB）
- **新 unpacked 组成**：juscite/ 3,912（含 officecli.exe 33MB、canvas .node 26MB 原生二进制）+ node_modules/ 199（@napi-rs、@openai/codex——codex.exe 358MB——better-sqlite3、bindings、file-uri-to-path、jszip、pdf-parse）+ vendor/ 155

---

## 3. VERIFICATION.md 验证流程

- **3799 哈希基线**：gen-hashes.cjs 生成 → `tools/integrity-hashes.txt`
- **校验现场**：verify.ps1 三节——①标识扫描（排除 node_modules/office-runtime，区分大小写）②3799 哈希比对 ③分发包存在性。第一次 FAIL（**中文 skills 路径被读成 GBK 乱码**，缺失 519），第二次 PASS——**教训：路径处理必须一开始就固定 UTF-8**
- **启动检查**：解压 zip → 启动 → ①进程 4 个（主+GPU+渲染+工具）名称均 `Juscite` ②窗口标题 `Juscite` ③`%APPDATA%\Juscite` 初始化 logs/、device-id.json、gui-update-schedule.json ④日志前缀 `juscite-` ⑤asar 主面板加载 + unpacked 运行时/技能/OCR/office 就位
- 回归一键化：`tools/verify.ps1 -TestRun`（自动解压→启动→检查→清理，先备份 %APPDATA% 再还原）

---

## 4. pristine 原版树 vs 换皮版差异

**方法**：pristine 文件内存中按 MAP 重写后哈希，与新产物逐一比对；"MAP 重写后仍不等"= 换皮后的额外改动。

### package.json diff
| 字段 | 原版 | 换皮版 |
|---|---|---|
| name/productName | legalwork / legalwork | juscite / Juscite |
| version | 0.3.34 | 0.1.0（主动降为全新起点） |
| author | Legalwork Contributors | Juscite Contributors |
| homepage | https://legalwork.local | https://juscite.local |
| repository.url | https://github.com/sunyifeisb-art/legalwork.git | https://github.com/laubeing-droid/juscite.git |

其余依赖、main、type、buildHints 完全一致。

### 代码差异闭合（实测）
| 区域 | 超出 MAP 的差异 |
|---|---|
| pristine out/ vs asar out/（709 文件） | **仅 1：index.html**（title 特判） |
| legalwork/dist vs juscite/dist（230） | **0** |
| unpacked 树 | **0**；唯一清单差：删除 @officecli/officecli/README.md |
| skills（2,455） | **0** |
| resources 其余（5,720） | 仅 app-update.yml、error-report.config.json 两个已知特判 |

**结论（事实级）**：换皮后没有再改过任何业务代码。

### 换皮副作用（语义级改动，重写产线时要意识到）
- `document/ocr/router.py:177`：env `LEGALWORK_PADDLEOCR_MODEL_ROOT` → `JUSCITE_PADDLEOCR_MODEL_ROOT`（外部按旧变量名注入会失效）
- `office-runtime/python/Scripts/vba_extract.py:1` shebang 被替换（暴露原项目 CI 构建 于 GitHub Actions、源码布局 apps/desktop-legalwork）
- `dev-hot-entry.cjs`：`LEGALWORK_HOT_OUT` → `JUSCITE_HOT_OUT`
- **唯一残留**：`app.asar.unpacked/juscite/node_modules/.package-lock.json` 内 1 处旧名（rebrand 跳过 node_modules 所致，从未被扫描命中）

### pristine 快照完整性警示
- 快照缺 skills/（2,455 文件）和 scripts/，真身在 `runtime/resources/`（原发行版）里——**快照不是完整镜像** [推断：归档漏拷]
- `copyright_snippets/`、`license_originals/` 为空目录

---

## 5. scan_reports 替换映射统计

- **brand_scan.log**：27,178 文本文件扫描；业务区旧品牌词 **2,851 处 / 202 文件**（大头：out/main/index.cjs 657、渲染端 index 693）；org 名 3 处；**GitHub token `ghp_…` 1 处真实泄露**（原 error-report.config.json，换皮时置空）
- **rebrand_changes.log**：总计 **2,854 处 / 202 文件**；分桶：out/ 20 文件 1,986 处；runtime 目录 54 文件 305 处；resources-extras/ 117 文件 512 处；vendor/ 9 文件 39 处
- 全部命中均为文本可读产物；二进制层改动只有 exe 版本资源（rcedit）与 asar 重打包

---

## 6. assets/、ico/、rcedit

- **assets/：空目录**（无可继承素材）
- **ico-src/juscite-final-appicon.png**：SHA-256 与商标工作区 `02-png-reference/juscite-final-appicon.png` **完全相同** → 来源即 11-06 商标定稿产物（新品牌资产，保留复用）
- **ico/**：七档 PNG + juscite.ico（可由 ico-src 一键重生成）
- **rcedit 实测写入字段**：ProductName=Juscite、FileDescription=Juscite、InternalName=Juscite、CompanyName=laubeing-droid、LegalCopyright=(c) 2026 laubeing-droid、FileVersion/ProductVersion=0.1.0

## 7. PHASE-B-HANDOFF 交付口径摘要

- 占位待替换：app-update.yml 的 `updates.juscite.example.com`、error-report repo（token 置空=上报禁用，可用 env 注入）
- 与同品牌另一客户端共用 `%APPDATA%\Juscite`，需数据子目录隔离
- 内嵌运行时数据根 `~/.juscite/`
- skills 为业务资产，改动后须重跑 `-RegenerateHashes`
- 快速上手：`verify.ps1`（标识+哈希）/ `-TestRun`（含运行检查）/ `-RegenerateHashes`

---

## 对 electron-builder 新产线的直接借鉴（事实归纳）

1. 原产线无 electron-builder/NSIS；等价物映射：`asar: true` + `asarUnpack`（对齐 9 项 glob，别忘 pdf-parse 去重教训）、`win.icon`（ico-src 一张 PNG 即可）、`extraResources`（skills/document/office-fonts/office-runtime/scripts/ocr_agent.py/app-update.yml/error-report.config.json）、`productName/productVersion/companyName/copyright`（对齐 rcedit 实测 6 字段）、`target: nsis + zip`
2. 换皮若再发生：照抄"扫描留台账 → 有序字面 MAP + 特判清单 → 哈希闭合验证"三段式；node_modules 排除策略与残留、env 变量名列入特判
3. 哈希校验脚本一开始就固定 UTF-8 路径处理
4. **旧树里的 GitHub token（`ghp_ewWc…`）是真实泄露凭据，建议立即在 GitHub 撤销**
