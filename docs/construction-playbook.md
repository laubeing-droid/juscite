# 施工手册（Playbook）——只换 runtime，其他保持一致

> 方法论来源：REA 全量源码导出任务书 V2（实战踩坑纪律），适配到本工程场景。
> 本工程与 REA 场景的关键差异：**品牌层已由原交付完成**（Kun版 exe/资源已是 Juscite，
> rcedit 已做过），**唯一变更点 = asar 内 `juscite/dist`（runtime 内核替换）**。
> 因此本手册比 REA V2 更窄：不做品牌替换产线，只做 runtime 替换 + 组装一致 + 分发重建。

## 〇、唯一变更点原则（最高约束）

- **改**：`resources/app.asar` 内 `juscite/dist/**`（新 runtime 编译产物）+ 新增的
  opencode 内核挂载文件 + delegate 依赖
- **不改**：`out/**`（壳+渲染端产物）、`package.json`、`dev-hot-entry.cjs`、
  `resources-extras/**`、`vendor/**`、`node_modules/**`、Electron 运行时、exe/图标/
  版本资源（已是 Juscite）、分发形态（NSIS + 便携 zip）、目录布局
- 每次出成品：与 Kun版 基线 diff，**变更文件集必须 ⊆ 唯一变更点集合**，零逻辑漂移
- 壳侧 IPC/白名单/握手语义是硬约束（arch01 §1）：新 runtime 适配壳，不是壳适配新 runtime

## 一、工具链预检（固定工具区，不随工作区清理）

固定工具区 = 工作区 `.tools/`（与交付树分离）：
- node ≥22（满足 @electron/asar engines）
- `@electron/asar`：npm 装入固定目录，**node.exe 直跑 bin/asar.mjs**（不 npx；Node ≥22.9 spawn .cmd 会 EINVAL，直跑 js 入口或 shell:true）
- rcedit：备用（Kun版 exe 已改好，仅当需要重新 rcedit 时）
- 7-Zip；PowerShell 5.1（系统自带，注意 BOM 纪律）
- 品牌资产包 = 工作区 `juscite-trademark-2026-11-06-wordmark-oneline/`（本工程通常不触碰）
- opencode 内核 v1.19.5（npm pack opencode-windows-x64 解包）+ SHA-256 基线

预检清单（全 YES 才开工）：7z 可用 / node 版本达标 / asar.js 直跑 --version OK /
品牌资产在位 / 磁盘剩余 ≥ 原包 4 倍 / opencode.exe 哈希比对通过

## 二、信息确认（缺一不开工）

Kun版 基线包路径（及自算 SHA-256）| asar 内 runtime 版本指纹 | opencode 内核版本+哈希 |
新 runtime 版本号（纯 semver）| 输出目录（**先查已有内容防覆盖**）| 数据目录策略
（%APPDATA% 旧数据不迁移已拍板，测试时备份还原）| 分发形态（NSIS + zip，对齐原形态）

## 三、工作原则（沿用 REA V2 全部）

1. 不改变任何代码逻辑——**本工程的表述：除 runtime 外零改动；runtime 自身按
   docs/spec-shim-runtime.md 全新实现，对壳行为完全兼容**
2. 第三方豁免三分类（扫描排除口径）：node_modules（所有层级）/ 嵌入式运行时发行版
   （office-runtime/python/）/ 字体与纯二进制
3. 缓存产物清除：`__pycache__/`、`.pyc` 一律删（源文件在，运行时自动重建）
4. **敏感凭据扫描**（与品牌词同级必扫）：`ghp_/github_pat_/AKIA/sk-/xoxb-/PRIVATE KEY`；
   活凭据摘除（置空/占位），机制保留，**核对消费代码对空值的容错**
5. 中文词扫描命中**必须人工看上下文**（"法律工作"含"律工"类子串误报）

## 四、执行流程（runtime 替换版）

### 4.1 基线
- 从 `juscite-Kun版` 取 app-dir 基底（或从便携 zip 解包，以 7z 退出码判定完成，
  严禁"看到关键文件就当完成"）
- 基线快照 `robocopy`（防 cp -r 嵌套），两侧文件清单 diff 必须为空；**快照是唯一回滚锚**
- 解包 asar：`@electron/asar extract`（自动恢复 unpacked 真实体）

### 4.2 替换执行（唯一变更点）
- `juscite/dist/**` ← 新 runtime `runtime/dist/**`（编译产物）
- 新增 opencode 内核挂载：`opencode.exe` 放 `resources/app/bin/`（对齐 opencode 系产物布局 arch04 §4）；打包态 runtime 侧解析路径 = `dirname(process.execPath)/resources/app/bin/opencode.exe`
- **旧名清零清单（Kun版 基底实测 145 处，组装管线逐项执行+归零验证）**：
  | 位置 | 词 | 处置 |
  |---|---|---|
  | `out/main/index.cjs`（15）+ 渲染端 4 文件（9） | openclaw | 用户可见文案必改（"已连接过此 OpenClaw"→中性）；内部标识符字面替换需同步状态兼容，逐处记录+`node --check` 语法验证 |
  | 主 `package.json`（1） | openclaw | 删除悬空依赖条目（`openclaw-shim` 不存在） |
  | `dev-hot-entry.cjs`（1） | legacy-e | 删除外部热更分支（默认值中性化） |
  | 原runtime `attachments/attachment-store.js`（2） | legacy-e | 自然消失（被新 runtime 替换，新代码无此文件） |
  | `vendor/data-compliance-review-codex/**`（~66） | openclaw+legacy-e | 豁免（vendored 第三方树，用户不可见）——列入交付说明豁免清单 |
  | `此前工作文档/*.md`（~53） | upstream-doc-tools+legacy-c | 不进组装范围（内部档案） |
  - 归零扫描词表与拼写围栏/作者白名单见 §6.1；豁免目录必须在交付说明列明
- 主 `package.json`：version 0.1.0 → **0.2.0**（用户拍板）；author 已是 Juscite Contributors（不动）；删除悬空 openclaw 依赖后核对 dev-hot-entry 引用一致性
- 改完立即：`node --check` 全量 JS 语法 + 与基线 diff 核对（diff 文件集 ⊆ 变更点集合+清零清单）

### 4.3 asar 重打（三步验证，沿用 REA V2 §4.8）
1. extras 移出暂存，pack 后移回
2. `--unpack` glob **从原包 unpacked 清单反推**（arch02 §2 已给出 9 项 brace glob：
   juscite、vendor、node_modules/@napi-rs、@openai、better-sqlite3、bindings、
   file-uri-to-path、jszip、pdf-parse）；mini 树先实验 glob 行为
3. 产物三验（PowerShell/子进程视角，不信长驻进程 fs）：体积同量级 ±15%、unpacked
   文件数对账、关键原生模块抽验

### 4.4 分发重建
- 组装 app-dir = Kun版 基底 + 新 asar/unpacked（exe 已是 Juscite 不动）
- **NSIS：electron-builder `--prepackaged`**，`win.signAndEditExecutable:false`，
  `electronVersion` 显式给出（提取法：exe 内嵌 UA `Electron/x.y.z` 或 better-sqlite3
  metadata.json；Kun版 = 34.5.1）；eb 配置骨架参考 arch04 §2 repack（appId/productName/
  nsis oneClick:false + perMachine:false + allowToChangeInstallationDirectory）
- **zip 便携版**：7z 按 app-dir 顶层打包，结构 1:1 对齐 Kun版 zip（扁平无包装目录，
  arch02 §2 布局）
- 产物命名：`Juscite-Setup-<ver>-x64.exe` / `Juscite-<ver>-win-x64.zip`

### 4.5 实测（数据隔离硬性步骤）
- 启动前：备份既有 `%APPDATA%\Juscite`，测完还原；检测同名进程防误杀
- NSIS 静默 `/S` 必须经 PowerShell `Start-Process -ArgumentList '/S' -Wait`
- zip：解压独立目录 → 启动 → 15s → 断言（进程名+数量、窗口标题、userData 初始化、
  日志前缀、**新 runtime /health 与 opencode sidecar 进程在位**）→ 杀进程 → 清数据 → 还原
- 截屏不作为验收手段（PrintWindow 对 GPU 合成窗口全白）

### 4.6 终检与交付物
- 四层归零（对旧品牌词+凭据模式）：业务源码 / asar 内部字节级 / unpacked / 分发明文；
  排除第三方三分类与扫描器自身目录
- `tools/verify.ps1`：标识扫描/哈希校验/分发产物检查/`-TestRun`（内置数据隔离）；
  **脚本与哈希清单必须 UTF-8 BOM**（PS5 无 BOM 按 GBK，中文路径全毁——上轮组员实测翻车点）
- 哈希基线：关键业务文件，生成/校验双向可重复，提供 `-RegenerateHashes`
- VERIFICATION.md / HANDOFF：**全中性语言，零旧名**（本工程天然满足：唯一变更点
  是新写的 runtime，无品牌替换动作）
- 产物 SHA-256 真实计算后回填，禁占位符交付

## 五、环境纪律（逐条踩过的）

1. PowerShell 5.1：脚本/清单 UTF-8 BOM；复杂逻辑 `.ps1 -File`，不内联 -Command
2. 校验类大小写敏感：IndexOf(Ordinal)/-cmatch；Compare-Object 先确认方向
3. Git Bash → Windows 原生程序传开关（/S 等）一律经 PowerShell（MSYS 路径转换）
4. 长任务 spawn 子进程 + 退出码/文件数稳定判定，不用跨调用内存变量
5. npm 装的 js 入口 node.exe 直跑；.cmd 需 shell:true
6. npm 安装走代理 127.0.0.1:10808；electron-builder 首跑下载 NSIS 工具链进固定缓存
7. 误启动的 GUI 子进程要清干净（占句柄致 EPERM + 桌面留窗）
8. 每大步骤把关键数字（文件数/大小/哈希/退出码）落施工记录

## 六、禁止事项

不修改壳逻辑/协议/数据格式；交付物零旧名零来源过程信息；禁动第三方开源许可声明；
❗未做权利确认（用户负责线）、未备份数据、未真实计算哈希——不得宣布交付。

### 6.1 拼写围栏与作者白名单（正向校验，反向兜底）

- **唯一合法品牌形态**：`juscite` / `Juscite` / `JUSCITE`（其余大小写混合形态一律异常）
- **拼写变体围栏**（正则）：`(?i)just[i1]?ce|juiscite|juesite|jusite|jucsite|jusicite|jusctie|jusciet`——重点盯 **justice**（英文常见词，法律文本里正常出现属内容，**代码/配置/品牌位置命中即异常**；两类分开统计）
- **已知误报豁免**（库代码词族）：`coolingAdjuster`、`ADJUSTED_*`（mermaid/cytoscape 的 adjust 词族）——命中先看上下文再定性
- **旧名黑名单**（九词，区分大小写三形态）：upstream-doc-tools / channel / cn-ref / legacy-a / legacy-b / legacy-c / openclaw / legacy-e / legacy-d
- **作者白名单**：`laubeing-droid`（author/CompanyName/LegalCopyright/repository owner 统一）；作者字段枚举 `"(author|CompanyName|LegalCopyright)"` 全量校验，出现其他主体即异常
- **归零口径**：组装完成后四层扫描（业务源码/asar 字节级/unpacked/分发产物明文），豁免 = node_modules / office-runtime / office-fonts / vendored 合规引擎树 / `此前工作文档/` 与 `docs/archaeology/`（内部档案，不随交付物分发）；**豁免目录必须在交付说明里列明**

## 七、翻车速查（症状→根因→处置）

沿用 REA V2 §六全表，另加本工程专属：
| 症状 | 根因 | 处置 |
|---|---|---|
| 归零扫描"误报" justice/juste | justice 是法律文本正常词；juste 是库代码 adjust 词族（coolingAdjuster/ADJUSTED_*） | 两类分开统计：代码/配置命中即异常，文档内容人工复核；豁免表见 §6.1 |
| 壳报 runtime_auth_required 循环 | 401 body 未含 "bearer token required" 字样 | 错误体文案按 SPEC §1 精确实现 |
| IM 收不到回复 | turns 端点同步返回缺 turnId / thread 轮询字段缺 | 按 SPEC §2 P0 表核对响应形状 |
| SSE 断线后事件重复 | since_seq 重放未按 seq 过滤 live 事件 | 重放止于当前 max seq，live 从 max+1 起 |
| better-sqlite3 加载崩 | ABI 与壳 Electron 34.5.1 不匹配 | runtime 自带 node_modules 按 Electron ABI 重编/选 prebuilt |
| opencode sidecar 401 | Basic 用户名不是 opencode / 口令 env 没传 | arch03 §1.1 核对 |
