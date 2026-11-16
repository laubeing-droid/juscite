# Juscite 0.2.0 人工项测试指引

日期：2026-11-15 · 配套：docs/feature-test-report-0.2.0.md §5（人工项登记）· 凭据 schema 事实源：docs/archaeology/01（§8 壳 IM 通道专题、§1 IPC 面）
适用对象：0.2.0 安装版/便携版分发产物的真人测试。

## 0. 使用说明

- 本指引只覆盖**必须真人/真实凭据/真实流量**的项；自动化已覆盖项见 docs/feature-test-report-0.2.0.md（勿重复）。
- 每项按固定四段执行：**前置条件 → 步骤 → 预期 → 证据留存**。结果一律记录 PASS/FAIL + 时间 + 证据文件名；FAIL 必须附现象截图与日志片段，不静默、不口头。
- 凭据 schema 摘录自考古报告 §8，字段名以此为准；设置页有入口的优先用设置页，没有的按 §2 直接编辑 settings 文件。

## 1. 通用前置

| # | 内容 |
|---|---|
| P1 | 已安装 0.2.0（NSIS 静默装 `/S` 或便携 zip 解压），启动后进程 5 个（含 runtime 子进程）、`GET http://127.0.0.1:8899/health` 返回 `{"status":"ok","service":"juscite","mode":"serve"}`；无 KEY 时壳报 missing_model_auth 不拉 runtime，先配 KEY（HANDOFF §2 双通道：设置页 `agents.juscite.apiKey` 或用户级 env） |
| P2 | 模型对话链路已通：GUI 里发"只回复两个字：收到"能得到真回复（IM 通道的回复质量取决于这条主链路） |
| P3 | 日志位置：`%APPDATA%\Juscite\logs\juscite-<日期>.log`；每轮通道测试后导出当日日志留证 |
| P4 | settings 文件：`%APPDATA%\Juscite\juscite-settings.json`。IM 凭据挂载点 = `claw.channels[]`（条目含 `id/provider/enabled/…凭据字段`，字段集见各通道节）；webhook 服务 = `claw.im.{enabled,port,path,secret,model,workspaceRoot}`（asar 实测键名）。改完**重启应用**生效 |
| P5 | 测试数据一律合成（建一个"IM 测试群/测试会话"），不用真实案件材料 |

**凭据安全红线（每个通道项都隐含）**：
1. 只配置**测试者本人**的凭据/token；凭据只写在本机 settings 文件，不进任何文档、截图、工单、聊天记录、Git。
2. 截图前遮挡二维码、头像、群名、token/secret 全部字样。
3. 若发现历史遗留的、非本人持有的凭据（含任何"兜底 token"）：**不使用、不迁移、不找回、不转发，直接作废**——不存在任何"恢复路径"，也不要向任何人询问或转述。

---

## M1. 钉钉机器人真实收发（覆盖清单 E1）

**前置条件**
- 钉钉开放平台**本人**企业内部应用（机器人），已启用 Stream 模式回调（DWClient TOPIC_ROBOT）；持有 clientId/clientSecret。
- 按 P4 写入 settings：
  ```json
  "claw": { "channels": [ { "id": "dingtalk-main", "provider": "dingtalk",
    "enabled": true, "clientId": "<本人 Client ID>", "clientSecret": "<本人 Client Secret>" } ] }
  ```
- 建一个测试群，把机器人拉进群。

**步骤**
1. 重启应用；`netstat -ano | findstr 8899` 确认 runtime 在位；看日志无 dingtalk 相关 ERROR。
2. 钉钉测试群 @机器人 发：`只回复两个字：收到`。
3. 发 `/help`；再发 `/new`；再发 `/model pro` 后发一条普通消息；`/model flash` 重复一次。
4. 发一条会触发长回复的问题（如"用 200 字说明诉讼时效中断"）。
5. 连发两条消息（第二条在第一条回复完成前发出）。

**预期**
- 步骤 2 收到 markdown 格式回复"收到"；步骤 3 `/help` 回命令表、`/new` 开新会话、`/model` 切档被接受；步骤 4 流式或整段 markdown 回复内容正确；步骤 5 触发"上一 turn 在跑→interrupt(discard) 换新线程"联动（E7），第二条的问题得到回答、第一条被丢弃。

**证据留存**
- 群聊截图（遮挡群名/头像/人名）；当日日志导出；`GET http://127.0.0.1:8899/v1/threads`（带 Authorization）返回里能看到 IM 建的线程与标题。

## M2. 企微机器人真实收发（覆盖 E2）

**前置条件**
- 企微智能机器人**本人**凭据 botId/secret（@wecom/aibot-node-sdk WSClient）。
- settings：`claw.channels[]` 加 `{ "id": "wecom-main", "provider": "wecom", "enabled": true, "botId": "<本人 botId>", "secret": "<本人 secret>" }`。

**步骤**
1. 重启应用，日志确认无 wecom ERROR、WS 建连成功行。
2. 企微侧发 `只回复两个字：收到`；观察回复是否**流式**（replyStream 特性，界面文字逐步出现）。
3. 发 `/help`、`/new` 各一次。

**预期**
- 收到正确回复且呈流式效果；命令表/新会话正常。

**证据留存**
- 聊天截图（流式过程拍两帧）；日志导出；runtime 线程记录核对同 M1。

## M3. QQ 机器人真实收发与降级（覆盖 E3）

**前置条件**
- QQ 开放平台**本人**机器人 appid/appSecret，已开通 GROUP_AND_C2C + WEBSOCKET。
- settings：`claw.channels[]` 加 `{ "id": "qq-main", "provider": "qq", "enabled": true, "appId": "<本人 appId>", "appSecret": "<本人 appSecret>" }`（markdownTemplateId/markdownTemplateKey 可选，先**不填**以测降级）。

**步骤**
1. 重启应用，日志确认无 qq ERROR。
2. 不填 markdownTemplateId：群里发 `只回复两个字：收到` → 观察降级路径。
3. 若持有模板 id/key：填入后重启，重复步骤 2 → 观察markdown 模板路径。

**预期**
- 步骤 2：markdown 模板被拒后**自动降级纯文本**回复，内容正确、无报错横幅；步骤 3：走 markdown 模板回复。

**证据留存**
- 两种形态各一张聊天截图；日志中降级决策行；线程记录核对。

## M4. 飞书/Lark 真实收发与文件回传（覆盖 E4）

**前置条件**
- 飞书开放平台**本人**应用 appId/appSecret，事件订阅选**长连接**模式（fork 版 SDK websocket），机器人可用；domain 按租户填（feishu.cn 或 larksuite.com）。
- settings：`claw.channels[]` 加 `{ "id": "feishu-main", "provider": "feishu", "enabled": true, "appId": "<本人 appId>", "appSecret": "<本人 appSecret>", "domain": "<租户域名>" }`。

**步骤**
1. 重启应用，日志确认无 feishu ERROR、WS 建连。
2. 群里发 `只回复两个字：收到`（markdown 回复）。
3. 发任务类消息：`把这段话整理成三行要点并生成文档：…`，等待文件回传。
4. 主动制造一次失败（如临时断网 10 秒后发消息）观察降级。

**预期**
- 步骤 2 markdown 回复正确；步骤 3 文件回传成功且 ≤50MB；步骤 4 失败后降级文本提示、应用不崩、恢复网络后可继续。

**证据留存**
- 聊天截图 + 收到文件的属性截图（大小/可打开）；日志导出；断网降级的截图。

## M5. 微信助手扫码登录与真实收发（覆盖 E5）

**前置条件**
- 测试者本人微信（个人号，扫码即授权 iLink 机器人桥）；应用为本机安装版。
- 微信通道无凭据文件：登录态由壳内 iLink 桥（`127.0.0.1:18790`，占用则 +1 顺延试 20 个）扫码建立，状态落 `<userData>\weixin-bridge\…\accounts\*.json`。

**步骤**
1. 启动应用；进入设置页微信助手/IM 安装入口（IPC `claw:im-install:qrcode` 起步），界面出现二维码。
2. `netstat -ano | findstr 18790` 确认桥端口监听（若 18790 被占，按顺延端口核对）。
3. 手机微信扫码 → 手机上确认登录。
4. 回到应用等待确认完成；核对状态目录出现账号 json 文件。
5. 用另一台手机/小号微信给该号发 `只回复两个字：收到`；等 long-poll（≤35s）收信后的回复。
6. 发一条**语音**消息，观察转写/文本回退行为。

**预期**
- 二维码出现→扫码→confirmed→账号文件生成；文本收发闭环（回复内容正确）；语音消息按产品行为回退为文本提示或转写，不崩。

**证据留存**
- 扫码过程截图（二维码打码）；状态目录文件名列表（**不贴文件内容**，内含登录态）；收发截图；日志导出（18790 端口行）。

## M6. IM webhook 入口真实流量（覆盖 E6）

**前置条件**
- settings 配 `claw.im.enabled=true`、`claw.im.port=8787`、`claw.im.path="/claw/im"`、`claw.im.secret="<自定随机串>"`（P4），重启应用。
- `curl` 可用。

**步骤**
1. 正确 secret：`curl -i -X POST http://127.0.0.1:8787/claw/im -H "content-type: application/json" -H "x-juscite-secret: <claw.im.secret 的值>" -d "{\"provider\":\"webhook\",\"chatId\":\"t1\",\"messageId\":\"m1\",\"senderId\":\"u1\",\"senderName\":\"tester\",\"text\":\"只回复两个字：收到\"}"`（secret 校验经 `x-juscite-secret` 头，asar 实测；如被拒，对照设置页 Secret 与请求头逐一核对）。
2. 错误 secret 重发一次。
3. 缺 secret 头重发一次。

**预期**
- 步骤 1 接受并回复（响应体/轮询取回 reply 均算通过）；步骤 2/3 被拒（401/403 类），不建线程。

**证据留存**
- 三条 curl 的完整请求/响应存文本（secret 值用 `<已配置>` 占位）；runtime 线程记录。

## M7. IM 联动行为（覆盖 E7；随 M1–M6 一并验证）

在任一已通通道里核对三点：①连发两条→旧 turn 被打断换新线程（配合日志 `turn_aborted`）；②制造线程 404（改 channel 绑定的会话后发消息）→自动重建；③发含"提醒/定时"字样的消息（如"下午 3 点提醒我喝水"）→文本建 Schedule 任务（`claw:task:create-from-text` 路径），任务列表可见。
**证据**：聊天截图 + 当日日志 + Schedule 任务列表截图。

## M8. ima 知识源登录（覆盖 J1；需本人腾讯 ima 账号）

**前置**：应用运行；设置页 ima 卡片入口（IPC `ima:auth-status/login/relogin/logout/refresh`）。
**步骤**：①先点"登录状态"确认为未登录；②点登录→出二维码→手机 ima App 扫码确认；③再查登录状态；④查 MCP 配置注入（`ima:get-mcp-config` 对应的设置页项）是否生成本机 MCP 配置；⑤登出→状态回未登录→重新登录一次。
**预期**：状态翻转正确；MCP 配置文件生成且指向本机 ima-mcp-server.py；登出后通道不可用提示明确。
**证据**：状态截图（遮账号名）；MCP 配置文件路径截图（**不贴内容**，含凭据）；日志导出。

## M9. pkulaw（法宝）凭据配置（覆盖 J2）

**前置**：测试者**本人**的北大法宝账号（无账号先自行注册/购买，**严禁使用他人账号或任何历史遗留兜底 token**）。
**步骤**：①设置页 pkulaw 卡片"打开控制台"（IPC `pkulaw:open-console`）→浏览器/内嵌窗口打开法宝控制台；②在控制台**本人登录**；③回应用点"获取凭据"（`pkulaw:claim-token`）；④查 auto-claim 状态（`pkulaw:auto-claim-state`）；⑤开一条法律调研对话（如"检索民间借贷利率上限相关规定"）验证带凭据的检索链路。
**预期**：claim 成功后状态为已配置；调研回复引用法宝来源；token 只落本机。
**证据**：状态截图（token 打码）；调研回复截图；日志导出。**若拿到失效/他人 token 报错：不重试不分享，直接作废并换本人凭据。**

## M10. 其他知识源 open-console（覆盖 J3：yuandian/wk/tyc/qcc）

**前置**：各源本人账号（无则只测"打开控制台"动作）。
**步骤**：每源依次：设置页点对应源"打开控制台"→浏览器打开对应官网→（有账号的）登录→回应用确认连接状态→（有账号的）跑一条检索对话。
**预期**：控制台能打开（`yuandian/wk/tyc/qcc:open-console` 四个动作各一次）；有账号的源登录后检索链路可用。
**证据**：四源打开截图 + 检索结果截图；日志导出。

## M11. 账号模式（清单 K3；**待业主裁定**）

清单自带"[推断]是否保留待定"标记。若裁定保留且需测：准备本人 ChatGPT 账号，按壳"账号模式登录"入口走登录流，预期 `auth_mode=chatgpt` 下对话经账号通道。**未裁定前不执行**；裁定结论回填 feature-checklist K3 行。

## M12. 文书导出 GUI 实操（覆盖 G4）

**前置**：主链路通（P2）；建一个含一段判决书摘录的测试会话。
**步骤**：①编辑器里选中文本→导出 Word（`write:export`）；②会话回复上点导出 Markdown（`document:export-markdown`）；③用带表格的回复导出（`legal-research:export-word`）；④富文本复制（`copy-rich-text`）粘贴到 Word/写字板。
**预期**：四条导出产物可打开、格式（标题/表格/字体 NotoSerifSC）正确。
**证据**：导出文件留存 + 打开效果截图（文件放测试目录，不入 Git）。

## M13. 模板系统 GUI 实操（覆盖 G5）

**步骤**：templates:list 查看列表→save 新建一个测试模板→save-source 保存源→generate 用模板生成一篇文书→delete 删除→learn 从一篇现有文书学习。
**预期**：列表/新建/生成/删除/学习闭环成功；删除后列表不再出现。
**证据**：各步截图 + 生成的文书文件。

## M14. 写作辅助 GUI 实操（覆盖 G6）

**步骤**：①编辑器输入半句话观察 inline-completion 补全建议（`write:inline-completion`）并采纳一次；②选中富文本复制（剪贴板）；③history:list/save/delete 校验历史记录增删。
**预期**：补全建议出现且可采纳；历史记录操作闭环。
**证据**：补全过程截图；历史面板截图。

## M15. 工作区与文件操作 GUI 实操（覆盖 H1/H2/H3）

**前置**：准备一个含几个 docx/png/txt 的合成测试目录（非案件材料）。
**步骤**：①pick-directory 选该目录→watch 生效（改文件看 `file:workspace-changed` 推送，界面刷新）；②新建目录/重命名/删除各一次；③剪贴板图像粘贴保存（`save-workspace-clipboard-image`）；④二进制/图片预览打开；⑤git 分支切换（`git:branches/create-and-switch-branch`，在测试目录初始化过 git 的前提下）。
**预期**：全部操作界面即时反映、无报错横幅。
**证据**：操作前后对比截图；日志导出。

## M16. GUI 更新链路（覆盖 L1；需真实更新服务）

**前置**：`resources/app-update.yml` 的占位域已替换为**业主提供的真实更新服务地址**（当前为占位，见 HANDOFF §3）；服务端放一个高于 0.2.0 的测试版本。
**步骤**：①设置页检查更新（`gui:update-state/check`）→②下载→③安装→④重启核对版本。
**预期**：检查到新版本、下载进度、安装重启后版本号更新。
**证据**：各阶段截图 + 更新后版本页截图。**占位域未替换前本项标 BLOCKED，不执行。**

## M17. 系统通知（覆盖 L4）

**步骤**：发一条会话消息后**最小化应用**，等 turn 完成。
**预期**：收到系统通知"回合完成"（`notification:turn-complete`）；点击通知聚焦窗口。
**证据**：通知弹出截图；系统通知中心截图。

## M18. Schedule 真实任务执行（覆盖 F1）

**前置**：P2 通过；Schedule MCP 入口已在位（asar 实测 `claw-schedule-mcp-node-entry.cjs`）。
**步骤**：①对话里发"5 分钟后提醒我交接测试"→任务创建；②到点观察提醒触达（回 IM 通道或系统通知，以实际产品路径为准）；③`schedule:status` 查看任务状态流转（创建→触发→完成）。
**预期**：任务按文本创建、按时触发、状态闭环。
**证据**：任务列表截图 + 触达截图 + 日志。

## M19. 合规 Web 界面起服（覆盖 I2）

**前置**：vendor 合规树随包在位（asar 实测 74 文件）；按其 README/Procfile 起服方式执行（app.py 入口）。
**步骤**：起服→浏览器打开本地端口→走一遍最小合规审查流（上传合成样例文档→提交→看进度→下载结果文件）。
**预期**：页面可用、任务闭环；不依赖 runtime 侧 /data-compliance 端点（当前为具名 stub，见 feature-test-report I1）。
**证据**：页面截图 + 结果文件；起服命令行留档。**注意：合规审查用合成文档，真实案件材料禁止入此流水线。**

## M20. 真实 OCR 识别（覆盖 G2 完整路径）

**前置**：安装任一真实引擎——`pip install paddleocr`（及其依赖）或安装 tesseract 并入 PATH；用 `resources/office-runtime/python/python.exe ocr_agent.py engines` 确认 available 非空。
**步骤**：①准备一张含清晰中文文字的合成 PNG/PDF（如 300dpi 渲染的一段法条文本）；②`ocr_agent.py auto <文件>`；③`ocr_agent.py scan`、`batch`（目录）、`pipeline` 各跑一次。
**预期**：识别文本与原文本一致（可容忍少量字符误差）、返回 confidence/blocks 结构化字段；pipeline 因 G1 缺陷（document/pipeline.py 缺 import json）会在保存步报 NameError——**已知缺陷**，记录实际报错即可，不阻断 scan/batch/auto 的判定。
**证据**：原图与识别结果对照文本；engines 输出留档；pipeline 的报错截图（缺陷复现佐证）。

---

## 结果回填

- 每项测完把 PASS/FAIL + 证据文件名回填到本文档对应节末尾，或在 docs/feature-test-report-0.2.0.md §5 对应行追加"已测"标记与链接。
- FAIL 的项按 improvement-log 工法立条（症状/事实/归因/处置），升级业主，不静默降级。
- 本文档零凭据零 KEY：任何一次实操中发现凭据即将暴露（截图/日志/复述），立即作废该凭据并重新签发本人凭据。
