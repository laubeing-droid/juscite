# Juscite 0.2.0 分发产物独立实测记录（field test）

日期：2026-11-14 · 实测人：实测员（独立会话） · 依据：docs/construction-playbook.md §4.5 + docs/archaeology/02 §3 启动检查口径
环境：Windows 10（10.0.26200）x64 · PowerShell 5.1（复杂断言全部走 `-File` 脚本，脚本机内保留于 `D:\juscite-ft\`，纯 ASCII）

## 0. 产物与哈希（最终交付版，经两轮回炉）

| 产物 | 大小 | SHA-256（实测） |
|---|---|---|
| `packaging/out/dist/Juscite-Setup-0.2.0-x64.exe` | 398,959,057 B | `a9544e433570b6bc5a5e5473a6ff9b01c779003c56b4257947189587b6eb9a5e` |
| `packaging/out/dist/Juscite-0.2.0-win-x64.zip` | 525,974,231 B | `c7f95e0e43290ed5750700beb84b04b3a010d0648c237a91766302425e15f8b6` |

首版产物（8c38305d… / 67c77aa8…）因下述缺陷回炉，完整留档于 `packaging/out/dist/pre-rework-20261114/`。
zip 正本另有仓外安全副本 `D:\juscite-ft\Juscite-0.2.0-win-x64-r2.zip`（同哈希；原因见 §6 事故 3）。

## 1. 结论速览

- 安装（NSIS 静默）、启动（进程/窗口/userData/日志）、无 KEY 拦截（missing_model_auth）、runtime /health、opencode sidecar、便携 zip 冒烟：**全部 PASS**。
- 真对话 **双通道 PASS**（裸 env `DEEPSEEK_API_KEY` 通道 + 设置页 `agents.juscite.apiKey` 通道），真模型回复经 SSE 流式返回，sidecar 实收配置核对通过（智谱端点 + glm-5.3-flash）。
- 过程中查出**两处产品级缺陷**（env 名双重失配、壳遗留默认值污染），均升级业主获批后回炉修复重测，闭环。
- 智谱额度消耗：真模型对话 6 轮 + 2 次 max_tokens=1 直连探活，在 10-20 轮预算内。

## 2. 测试步骤实录（以最终版产物为准）

### ① 数据隔离

- 测前 `Get-Process Juscite,opencode` = 0；无同名进程误杀风险。
- 本机存在旧 `%APPDATA%\Juscite`（2026-10 开发期数据，4,576 文件）与 `~/.juscite`——测前整体挪存、测后原位还原，核验 4,576 文件零丢失。首次启动曾在备份前误写入旧目录（事故与足迹见 §6 事故 1）。
- 每阶段结束杀进程并核验：进程 0、8899 监听 0。

### ② NSIS 静默安装

`Start-Process -FilePath <Setup.exe> -ArgumentList '/S', ('/D=D:\JusciteFT022') -Wait`（`/D=` 末位、无引号、纯 ASCII 路径）→ **ExitCode 0**，`Juscite.exe` 与卸载器就位；per-user 无 UAC。三轮安装（首版/回炉一/回炉二）均一次通过。

### ③ 启动 15s 断言（arch02 §3 口径）

| 断言 | 结果 | 证据 |
|---|---|---|
| 进程名与数量 | **PASS** | 无 KEY：4×`Juscite.exe`（主+gpu-process+renderer+utility，CommandLine 分类）；带 KEY 闸门放行：5 个（另含 runtime 子进程 `…serve-entry.js --host 127.0.0.1 --port 8899 --data-dir C:\Users\being\.juscite\juscite`） |
| 窗口标题 | **PASS** | EnumWindows 主进程可见窗口 `Chrome_WidgetWin_1` title=`Juscite`（安装版/便携版各实测；截屏不作验收） |
| userData 初始化 | **PASS** | 净室首启新建：`logs/`、`device-id.json`(77B)、`gui-update-schedule.json`(49B) |
| 日志前缀 | **PASS** | `logs\juscite-2026-11-14.log`，`[LIFECYCLE]/[STDERR]/[STDOUT]` 结构化行 |

### ④ KEY 缺失 → missing_model_auth（决策4）

**PASS（首版产物日志级直接断言）**：不带 KEY 启动，日志原文：

```
[WARN] [runtime-ensure] Juscite runtime ensure failed. — detail: {
  "durationMs": 3090,
  "message": "{\"code\":\"missing_model_auth\",\"message\":\"Configure a model API key or sign in to ChatGPT before the GUI starts Juscite.\"}"
}
```

同时进程级印证：runtime 子进程不拉起、8899..8948 无监听。回炉后产物复核：无 KEY 时同样不拉 runtime、无监听、4 进程（壳主进程/渲染端字节与首版相同——回炉仅改 unpacked 的 runtime `serve-entry.js`，壳行为由构造保证；本轮 GUI 自动探测未再自触发，渲染端行为波动已如实记录）。

### ⑤ 真对话 + /health + opencode sidecar（最终版产物，双通道）

**通道一（裸 env，用户级注入 `DEEPSEEK_API_KEY`，从 `runtime/.env` 静默读入进程 env，零打印零落盘）**：
- 壳闸门放行 → 拉起 runtime：`[STDERR] [juscite runtime] delegate=opencode` → `JUSCITE_READY {"service":"juscite","mode":"serve","port":8899}`；
- **/health PASS**：`GET 127.0.0.1:8899/health` → 200 `{"status":"ok","service":"juscite","mode":"serve"}`（端口取自壳日志，未需 fallback 扫描之外的端口）；
- **真对话 PASS**：发 `只回复两个字：收到` → SSE 事件序列 `thread_created → turn_started → item_created → assistant_reasoning_delta → item_updated → assistant_text_delta → item_completed → turn_completed`，真模型回复 `"收到"`；
- **sidecar PASS**：`opencode.exe count: 1`，`D:\JusciteFT022\resources\app\bin\opencode.exe serve --hostname 127.0.0.1 --port 54325`（首条消息懒启动，父进程即 runtime 子进程）；
- **sidecar 实收配置 PASS**（业主口径：以实收文件为准）：`~/.juscite/juscite/opencode/opencode.json` = baseURL `https://open.bigmodel.cn/api/coding/paas/v4`、model `glm-coding-plan/glm-5.3-flash`、apiKey 与 .env 逐字节相等。

**通道二（设置页：userData `juscite-settings.json` 写 `agents.juscite.apiKey`，启动环境零 KEY 变量）**：
- 同样全链路 PASS：delegate=opencode、health 200、真回复 `"收到"`（SSE 完整）、sidecar 进程在位、实收配置与通道一相同（智谱端点 + glm-5.3-flash + 正确 KEY）。

### ⑥ 杀进程清理

每阶段 `Stop-Process` 后核验进程 0、监听 0；最终清理后同样为 0。

### ⑦ 便携 zip 冒烟（独立目录）

最终版 zip 解压 `D:\JusciteFTzip2` → 裸 env 通道启动 → **PASS**：5×`Juscite.exe`（含 zip 树内 runtime 子进程）、/health 8899 → 200 正确就绪体、`delegate=opencode`。首版 zip 亦做过同口径冒烟（含窗口标题断言）。

### ⑧ 数据还原与核验

- 测间数据删除，原 `%APPDATA%\Juscite` Move 回：**4,576 文件与挪存时一致**；`~/.juscite` 还原（原内容 `mcp.json`+`write_workspace/welcome.md` 在位；另有实测探针残留 `juscite/juscite.db` 3 文件，见披露）。
- **KEY 零落盘**：以 .env KEY 值对 userData、`~/.juscite`、组装树、脚本目录全量 grep（值不回显）→ 0 命中（`runtime/.env` 本体除外）。
- 安装版经卸载器 `/S /_?=…` 静默卸载：exit 0、安装目录消失、开始菜单/桌面快捷方式清除；zip 解压树删除。机内仅留 `D:\juscite-ft\`（脚本+zip 正本副本，无 KEY）。

## 3. 查出的缺陷与修复（均升级获批后执行）

### 缺陷 A（首版，大缺陷）：KEY 通道 env 名双重失配，真对话恒 stub

- 事实一（壳闸门）：`hasConfiguredModelAuth = isJusciteModelAuthConfigured(settings) || process.env.DEEPSEEK_API_KEY`（app.asar 内）——env 通道只认旧产品名 `DEEPSEEK_API_KEY`，`JUSCITE_API_KEY` 不解锁闸门。
- 事实二（壳→runtime）：壳传子进程 `JUSCITE_API_KEY/JUSCITE_BASE_URL/JUSCITE_MODEL`，而 runtime 只读 `OPENCODE_PROVIDER_API_KEY/BASE_URL`（serve-entry.ts）→ 设置页通道同样断链，delegate 恒 stub。
- 首版实测复现：仅注入 `JUSCITE_API_KEY` → 仍 missing_model_auth；诊断 env（DEEPSEEK_API_KEY+OPENCODE_*）下全栈通（真回复"收到"）——证明打包栈本身健康、缺陷纯在 env 契约。
- **修复（业主批准口径）**：serve-entry pick() 统一解析：key = `JUSCITE_API_KEY` > `DEEPSEEK_API_KEY` > `OPENCODE_PROVIDER_API_KEY` > .env；baseURL/model 增加智谱默认兜底。

### 缺陷 B（回炉一重测发现，按边界条款升级）：壳遗留默认值污染 baseURL/model

- 现象：修复后裸 env 通道真对话 401。取证：sidecar 实收 `opencode.json` = baseURL `https://api.deepseek.com` + model `deepseek-flash` + 正确智谱 KEY——智谱 KEY 被发往 DeepSeek 端点。
- 根因：壳渲染端每次启动把内置遗留默认值经 `JUSCITE_BASE_URL/JUSCITE_MODEL` 传入（userData 全树 grep 无此串，非用户设置、非持久化）。同刻 probe-turn-delegate（OPENCODE_* 通道）真回复仍绿，对照锁定。
- **修复（业主批准哨兵方案）**：pick() 对两个全等串跳过——`JUSCITE_BASE_URL === 'https://api.deepseek.com'`、`JUSCITE_MODEL === 'deepseek-flash'` 视为未设置；不做模糊匹配。副作用：真实 DeepSeek 用户需在设置页显式填非默认串（如 `https://api.deepseek.com/v1`），已写入 HANDOFF。

### 回炉流程（两轮相同，全走）

tsc 重编 → 双探针（probe-health + probe-turn-delegate 均绿）→ 组装树只换 `juscite/dist/cli/serve-entry.js`（新旧 dist 树 diff 恰 1 文件）→ asar 同 glob 重打（unpacked 4,127 文件精确对账、体积同量级、SHA 变化）→ 1b 门禁（brand-scan exit 0 / asar package.json 0.2.0 / opencode.exe 哈希 = 基线 d7b47338… / app-dir 12,376 文件）→ NSIS + zip 重出 → 哈希真实重算（§0 表）→ 独立目录重装重测（§2）。

## 4. 其他观察（不计通过项）

- `[learning-iteration] no route /v1/knowledge/tree` 启动 ERROR 一次：P1 端点不在本次范围（既定决策），已知取舍。
- 首版便携实例启动约 75s 后一条渲染端未捕获错误（Workbench `reading 'fetch'`，AppErrorBoundary 兜住，窗口与 runtime 持续存活）；与换核变更面无交集，记录备查。
- 安装版日志 `[render-process-gone]` 为实测强制杀进程所致（时点与 kill 重合），非产品崩溃。
- KEY 相关错误文本会回传上游 API 的掩码形式（如 `****XXXX`）——本次实测记录不引用任何掩码片段。

## 5. 额度消耗

智谱真模型对话：首版 1 + 诊断 probe 2 + 最终版双通道 2 = 5 轮完整对话；另 max_tokens=1 直连探活 2 次。合计在工程预算（10-20 轮）内。

## 6. 实测过程事故留档（工法复盘用）

1. **bash 内联 PowerShell 的 `$env:` 被 bash 展开为空** → 首次备份检查误判"无旧数据"，首次启动写入旧 userData 15 文件（`device-id.json`、`gui-update-schedule.json`、`.updaterId`、`Preferences`、1 条日志与缓存类 9 文件；缓存为纯新增，前四项若原有内容已被覆盖不可恢复）。处置：全部挪存原位还原+足迹逐文件披露。教训：跨 bash/PS 变量一律落 `.ps1` 文件，不内联。
2. **~/.juscite 探针残留**：env 映射单点验证探针以默认 dataDir 起过一次 runtime，残留 `juscite.db` 3 文件；原内容（mcp.json/welcome.md）完好。已如实披露。
3. **工作区内新建 zip 会被本机 ZCode/Codex artifact-tool 守护进程（`@oai/artifact-tool host-daemon`）卷走**（500MB zip 两次创建成功后秒消失；小文件/exe 不受影响）。处置：zip 在仓外 `D:\juscite-ft` 生成留正本，回填 dist 后立即算哈希并保留仓外副本。交割建议：大文件产物哈希要在创建后立刻计算并保留仓外副本。
4. 卸载脚本目录参数写死一轮翻车（020 vs 022）——参数化后真卸载器清干净；首轮失败留下的开始菜单/桌面快捷方式随正式卸载一并清除。

## 7. 复跑指引

机内 `D:\juscite-ft\`：`ft-install.ps1`（静默装）、`ft-phase.ps1`（启动+进程/端口/userData/日志断言）、`ft-chat.mjs`（一轮真对话断言，port 参数）、`ft-map-check.mjs`（env 映射优先级无额度验证）、`ft-sidecar.ps1`/`ft-title.ps1`/`ft-isolate.ps1`（kill/aside/restore）/`ft-uninstall2.ps1`/`ft-final-verify.ps1`。KEY 一律运行时从 `runtime/.env` 读入进程 env，不进脚本、不进记录。
