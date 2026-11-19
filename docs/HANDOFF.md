# HANDOFF — Juscite 0.4.0 交付说明

日期：2026-11-14 · **2026-11-19 统一收口更新（0.4.0 口径，现行交付见 VERIFICATION §16）** · 产物：NSIS 安装包 + 便携 zip（详见 `docs/VERIFICATION.md`）

## 1. 产物与形态

| 形态 | 文件 | 说明 |
|---|---|---|
| 安装包 | `packaging/out/dist/Juscite-Setup-0.4.0-x64.exe` | NSIS、per-user（无 UAC）、非 oneClick、可改安装目录；静默安装 `/S`（经 `Start-Process -ArgumentList '/S' -Wait` 调用） |
| 便携版 | `packaging/out/dist/Juscite-0.4.0-win-x64.zip` | 扁平布局，解压即用，与安装版目录结构 1:1 |

组装源树 `packaging/out/app-dir/`（gitignored 暂存，两产物由此重打包生成，可随时重建分发件）。

## 2. 运行形态要点

- 内核挂载：`resources/app/bin/opencode.exe`（211,564,424 B，SHA-256 `d7b473388cb62555970e400ce54cdfb6d6573608beea6f8fdf382cd1a698a3fa`，与 `packaging/hashes/opencode.exe.sha256` 基线一致）。运行时按可执行文件所在目录解析该路径，亦可用环境变量覆盖。
- 运行时数据根：`~/.juscite/`（默认会话与索引数据）；内核全部状态被收进应用私有目录，不写用户 HOME 散落文件。
- 用户设置目录：`%APPDATA%\Juscite`。**与同品牌其他客户端共用该目录**，多客户端并存时注意数据子目录隔离。
- 首次启动即初始化 `logs/`、`device-id.json` 等；本版本不做旧数据迁移（全新起点）。
- **模型 KEY 配置（0.2.0 实测口径，双通道均已实测可用）**：
  1. 设置页：`%APPDATA%\Juscite\juscite-settings.json` 的 `agents.juscite.apiKey`（GUI 设置项的落点）；
  2. 裸 env：启动前设用户级 `DEEPSEEK_API_KEY`（壳闸门唯一认可的 env 名，历史遗留）。
  runtime 侧解析优先级：key = `JUSCITE_API_KEY` > `DEEPSEEK_API_KEY` > `OPENCODE_PROVIDER_API_KEY`（诊断用）> `runtime/.env`（仅开发态）；未配 KEY 时壳报 `missing_model_auth` 拦截，不拉起 runtime。
- **真实 DeepSeek 用户注意**：壳设置页的 baseURL 默认串 `https://api.deepseek.com` 与模型名 `deepseek-flash` 会被 runtime 视为"未配置"（遗留默认值哨兵，实测口径），需显式填非默认串（如 `https://api.deepseek.com/v1`）才会生效。

## 3. 配置占位（上线前需处理）

- `resources/app-update.yml`：更新源为占位域名，启用自动更新前须替换为真实更新服务地址。
- `resources/error-report.config.json`：错误上报 repo/token 为空（上报禁用）。如需启用，经环境变量注入，不要将凭据写入随包文件。

## 4. 校验与回归

- 一键校验：`powershell -NoProfile -ExecutionPolicy Bypass -File tools\verify.ps1`（标识扫描 + 191 项关键文件哈希 + 分发产物哈希三节；基线 2026-11-19 统一收口批按 `-RegenerateHashes` 重建为 191 项——交付盘 runtime dist 已同步 HEAD 源码 104 文件（批5 mcp-center + 批6a law/tasks 追加面净增 2）；**R6 离线 wheel 组（50 件/121MB）随 gate.ps1 `wheels` 步骤入产品资源，不入哈希基线**（守卫=wheels 步骤 /MIR + probe-b0r6 断网收敛实测），src↔交付盘一致性由 probe-b9-consistency I6 固化守卫；C3 剩余甲乙批值 189 项/102 文件、B0-R 收尾批值 179 项/92 文件、C3 首批值 174 项/87 文件作历史）。
- 隔离试运行：`tools\verify.ps1 -TestRun`（自动备份并还原 `%APPDATA%\Juscite`，解压便携 zip 启动 15 秒断言进程/窗口/数据目录）。
- 视觉终验重打与收口（2026-11-17）：B8 终验四项 runtime 整改（beginTurn 轮级上下文 / mcp-face SWR / 技能目录并行加载 / knowledge_search 引用 enrich+snippet 兜底，commits dfe42e5/093d18f/50c42b4/59307e3）后重出双产物；`-RegenerateHashes` 复算 **165 项**、`verify.ps1` 全节 `ALL CHECKS PASSED`；当轮产物哈希见 `docs/VERIFICATION.md` §8（NSIS `00e800e8…` / 便携 zip `a7dc72fd…` / asar `441550b5…`，A1 修复轮 2026-11-17 重出），与当轮 `verify.ps1` §3 锚点逐字一致。装机视觉八项 **8/8 全过**（V6 引用 uiCitation+toolCitation 双 true；V4 挂载竞态由产品探针 probe-b2-a7 守卫+17:20 轮全流程证据在案），证据 `probes/screenshots/vision030-*/` 与 improvement-log 2026-11-17 条；E-3 重打包轮终验收独立复测再证 8/8（`vision030-2026-11-16T19-05-41/`，exit 0）。装机注记（E-3 轮实测）：卸旧后残留空目录会使 `/S /D=` 静默安装 exit 1 且目录空——先删残留目录再装即 exit 0（装后 12,474 文件、asar `3b399664…`、内核 `d7b47338…`、unpacked dist 78 文件逐字节全等）；旧版进程运行中安装会因 asar 被锁 error 2，仍以先卸后装为标准口径。
- **B9 批次记账注记（2026-11-16，记账员）**：上一行 `-TestRun` 由打包态守卫 `probes/probe-b9-verify.mjs` 守护，记账轮当轮独立复跑 → `[PASS] ALL CHECKS PASSED`（exit 0）；账实四方一致性由 `probes/probe-b9-consistency.mjs` 机检（113 checks 全绿，含 HANDOFF 数字与基线/VERIFICATION 互核）。上文各数字本轮零改动，明细见 improvement-log「B9 批次记账收口」条。
- A2 修复轮重打与收口（2026-11-18）：`config.model` 镜像恒真值回填（serve-entry.ts，壳设置残缺时 warmup 不再报 `config_mismatch`）随 HEAD `e5b789f`（含 C1 host 地基）重出三产物；`-RegenerateHashes` 复算 **168 项**、`verify.ps1` 全节 `ALL CHECKS PASSED`；**当轮产物哈希见 `docs/VERIFICATION.md` §9**（NSIS `098e3acc…` / 便携 zip `b9ba103b…` / asar `973a82fc…`，A2 修复轮 2026-11-18 重出），与 `verify.ps1` §3 锚点逐字一致。装机视觉 V3 审批卡诊断收官（探针放大器已修，产品侧四连绿——V3/V4 三轮全过即 A2 DoD 达成），证据 `probes/screenshots/vision030-2026-11-18T*/`；账本对账由 probe-b9-consistency I5/I7 机检（本节与 VERIFICATION §9/verify.ps1 三账逐字一致，113 checks）。
- B0-R2 图标换装轮重打与收口（2026-11-18，**现行交付**）：业主报障 ISSUES-02（OpenAI 六结花图标换我方黑白标）+ ISSUES-03（「juscite」小写统一「Juscite」）关账重打——应用图标换装为 CNIPA 锁定构图黑白主标（窗口/托盘/通知/应用内 logo 资产原名替换 + `Juscite.exe` rcedit 写多尺寸 icon.ico + NSIS 安装器 icon.ico 入 buildResources；生成器 `packaging/scripts/b0r2-make-icons.mjs`）+ 用户可见品牌文案统一「Juscite」（`packaging/scripts/b0r2-neutralize-display-copy.mjs`，内部标识符零触碰）；tsc → runtime/dist 81 文件 → asar-src 镜像 → asar 重打 → rcedit → `--prepackaged` NSIS + zip。`-RegenerateHashes` 复算 **168 项**（文件集不变，`app.asar`/`Juscite.exe` 随换装重算）、`verify.ps1` 全节 `ALL CHECKS PASSED`；**现行产物哈希见 `docs/VERIFICATION.md` §10**（NSIS `079aeac8…` / 便携 zip `cfd9ee2c…` / asar `8ff4ecef…`），与 `verify.ps1` §3 锚点逐字一致；brand-scan exit 0；probe-b9-consistency 113 checks 全绿。装机视觉八项三轮对账 **第3轮 8/8 全过**（V3 审批卡三轮全过=回归守卫；V4 挂载竞态/V8 芯片竞态各单挂一轮后复测过，§8/§9 既载同族），证据 `probes/screenshots/vision030-2026-11-18T04-*/`。同轮 dev 壳 R1a① 两件收口（审批策略 `--approval-policy` 透传 runtime-client.ts + V8 picker provider 目录面修复 ipc.ts，vendor 渲染层零改动）：**第2、3 轮连续 8/8**（V3/V4/V8 三轮全过），证据 `probes/screenshots/vision030-2026-11-18T05-*/`。§9（A2）哈希作历史。
- C3 剩余甲乙批+C5 隔离地基收口（2026-11-18，**现行交付**）：线 C 剩余两 tranche 十模块（airplane/clients/cases/support/skills.custombin + evidence/documents/chats/weixin/settings，路由表 127→209）+ C5 runtime 面（`data_owner_mismatch` 409、`threads.case_id` 幂等迁移）经 gate.ps1 全链（exit 0）重出三产物；`-RegenerateHashes` 复算 **189 项**、`verify.ps1` 全节 `ALL CHECKS PASSED`；**现行产物哈希见 `docs/VERIFICATION.md` §15**（NSIS `e1aa476b…` / 便携 zip `d6ae557e…` / asar `507aa75a…`），与 `verify.ps1` §3 锚点逐字一致；probe-b9-consistency 113 checks 全绿（I6b 102 文件 HEAD 全等）。装机刷新：卸旧 exit 0（卸载器自清残留）→ 静默 `/S /D=D:\JusciteVision030` exit 0（12,593 文件、asar 实算==现值、内核 `d7b47338…` 不变）；装机视觉两轮对账第 2 轮 **8/8**（第 1 轮 V8 芯片竞态单挂，§10/§13 既载同族）。**壳面入包勘误（如实具名）**：R3 钥匙串/R4 体验两修壳面/C5 数据根治理等壳源重建产物**未随包**（asar 字节级 `safeStorage`/`resolveDataRoot`/`owner.json` 全 0 命中，§14「壳 cjs 变更入 asar」「装机首启 R3 迁移」两条勘误，详 VERIFICATION §15）——壳侧功能现仅 dev 壳形态在案，壳入包机制待业主裁定另行批次；runtime 侧十模块已全量随包。§10/§14 哈希作历史。
- **统一收口批·0.4.0 口径重打与收口（2026-11-19，现行交付）**：深水区三轨汇合（轨道A 批1/2/4a/4b/5/6a/6b 七站 runtime 串行链 + 轨道B 批3a/3b 前端源码接管与三改造 + 轨道C 批7 wheel 许可核对）后经 `tools/gate.ps1` 完整链重出三产物，**首次 0.4.0 口径**（repack package.json version→0.4.0，产物更名 `Juscite-Setup-0.4.0-x64.exe` / `Juscite-0.4.0-win-x64.zip`，gate/verify SS3/probe-b9-consistency 四处同步）；`-RegenerateHashes` 复算 **191 项**、`verify.ps1` 全节 `ALL CHECKS PASSED`（identity scan exit 0，2,731 文件+1 asar）；**现行产物哈希见 `docs/VERIFICATION.md` §16**（NSIS `57d36815…` / 便携 zip `ca22f0c2…` / asar `894c44de…`，525,167,038 B / 646,605,144 B / 173,806,908 B），与 `verify.ps1` §3 锚点逐字一致。收口两实录：①首链绿后 identity scan 抓出 `channel` ×2（批6a delta 格式标记，正本零命中=非上游契约）→ 换 `legal-block-delta-v1` 重跑完整链 exit 0 归零；②路由表 264 条（probe-host-route-table 28 checks）+ contract 4 checks + probe-b4-cases-deep 40 checks（I2 覆盖补记）+ manifest 125 条。装机刷新：卸旧 exit 0（残留 resources/ 手动清）→ `/S /D=D:\JusciteVision030` exit 0（20 顶层项/12,595 文件，装后 asar==`894c44de…`、dist 104 文件、内核 `d7b47338…` 不变）；装机视觉两轮对账 **8/8 + 8/8**（`vision030-2026-11-19T01-50-16/`、`T01-57-33/`；探针随件两修：writeSettings 适配 C5 v0.3 数据根 + provider 四元组合并写——KEY 写旧根/混四元组两形态实证留档 `T01-36-32/`、`T01-43-26/`）。ROADMAP ISSUES-05 余项「待重打装机复验」随本批消账。具名顺延四项 + 批7 四 wheel 许可业主裁定，见 VERIFICATION §16。§10-§15 哈希作历史。
- 哈希基线：`tools/integrity-hashes.txt`（UTF-8 BOM）。**技能树（`resources/skills/`）或任何关键业务文件改动后必须 `-RegenerateHashes` 重建基线**，否则校验节将按设计失败。
- 归零扫描可单独复跑：`node tools/brand-scan.mjs --dir packaging/out/app-dir`（干净 exit 0；口径与豁免清单见 `docs/VERIFICATION.md` §3-§4）。

## 5. 权利与许可

- 应用本体与运行时为其各自上游许可覆盖；第三方组件（含微信通道组件，Tencent，MIT）保留原许可声明，未做改名或声明改动。
- 商标资产使用前完成权利确认（负责人线）。
