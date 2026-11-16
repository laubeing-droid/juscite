# 考古报告 05：legalwork 上游仓安全审计（2026-11-14，只读）

> 审计对象：github.com/sunyifeisb-art/legalwork（公开仓，main @ c3b0dc6，2026-09-16，
> 6522 文件 / 浅历史 100 commits）。目的：接手前排查恶意暗坑与翻车经验。
> 方法：全量确定性扫描（域名/凭据/eval/时间逻辑/破坏性操作/base64 混淆/CI 注入）
> + 可疑点人工复核 + 源码 vs 交付产物抽核。允许旧名作事实引用。

## 结论

**未发现恶意后门、时间炸弹、数据外传通道、混淆代码。** 代码质量与工程纪律总体良好
（项目级 CLAUDE.md 含"禁止删文件"最高约束、CI 干净、凭据扫描零命中）。
但有 **7 项非恶意但必须处置的发现**（§2）与一批值得吸收的翻车经验（§3）。

## 1. 已排查并排除的恶意类别

| 类别 | 方法 | 结果 |
|---|---|---|
| 数据外传域名 | 全量 URL 枚举 | 仅业务域（gov.cn 法规抓取/npm/微信/OpenXML 命名空间/localhost）；`smartcity.team` 58 处 = 合规知识库法规来源引用 JSON，非外传 |
| eval/new Function | 精确模式 | 零命中（初报为 `retrieval` 子串误报） |
| 硬编码凭据 | ghp_/sk-/AKIA/github_pat_ | 零命中 |
| 时间炸弹 | 日期条件逻辑 | 全部在测试夹具（固定日期断言），生产代码无 |
| 破坏性 rm -rf | 全量扫描 | 全部为构建清理/更新器安装回滚/venv 重建等正常场景 |
| base64 混淆大块 | 300+ 字符连续串 | 零命中 |
| CI 注入 | 5 个 workflow 逐个审 | 干净；唯一外部下载是升级冒烟测试下载旧安装包（env 指定，合理） |
| CLAUDE.md 指令注入 | 通读 | 正常项目指南；含"禁止未经批准删除文件"最高约束 |
| `.nezha/` | 通读 config | AI 编码工具会话目录**误提交**（config + 会话截图 PNG ~1.7MB），垃圾文件无风险 |
| `.legalwork-patches/` | 清单 | 仅 run-output.txt（补丁应用输出） |

## 2. 发现清单（非恶意但必须处置）

### 2.1 北大法宝兜底凭据公开泄露（高）
`legalwork/src/adapters/tool/pkulaw-fallback.auth` 随**公开仓**提交；解码算法硬编码于
`pkulaw-fallback-auth.ts`（key = SHA256("legalwork:pkulaw-fallback:v1"+salt)，XOR）。
已解出：36 位 UUID 形状 token（前缀 `2413d0bd-d140-31…`）= **原作者的北大法宝 API 凭据，
任何人 clone 即可解出使用**。
处置：新 Juscite **不继承此文件与相关代码路径**（`resolveBundledPkulawToken` /
`createPkulawConnectionCandidates`），用户自行配置法宝 token（`pkulaw:auto-claim`
自动领积分功能保留，属壳层）。实现本身是干净的：端点白名单硬编码 9 个
`apim-gateway.pkulaw.com` 官方 URL，凭据绝不发往第三方。

### 2.2 权属事实：单人作品（谈判关键）
commit 作者分布：**向阳 ×149**、github-actions[bot] ×33、huziyang/Ziyang Hu ×2。
Kun 与 legalwork 均为单人主导作品 → 无"合作开发共有"抗辩空间；权属谈判只有
授权（书面）或 clean-room 两条路。联系通道：Kun LICENSE 注明
zhongxingyuemail@gmail.com（企业内部免费授权通道）。

### 2.3 更新通道 = 未来远程代码投递通道（中）
`gui-updater.ts` 具备完整安装/回滚/删除能力（rm -rf 安装目录）；当前 URL 为占位域
（未激活）→ 现阶段安全。**换核后配置真实更新服务器时**：必须 HTTPS + 代码签名 +
URL 白名单，否则等于给分发版留了一个远程改码通道。

### 2.4 pkulaw 自动领积分（中）
`pkulaw:claim-token/auto-claim`（每日自动领取第三方平台积分）——自动化第三方账号
操作，有 ToS/封号风险；属壳层功能（保留与否用户定），非新 runtime 范围。

### 2.5 抓取 gov.cn 的合规边界（低）
`legal-external-search` 实时抓取国家法律法规数据库（www.gov.cn 等，域名扫描中占比
最高）——业务功能；注意抓取频率与robots 礼貌，商业产品建议优先官方数据源/MCP。

### 2.6 依赖中的 URL 直装（低）
`legacy-doc-to-text`（GitHub tarball）与 `xlsx`（sheetjs CDN tgz）为非 registry 依赖
——供应链锁定弱；新工程若复用同功能需 pin commit + 哈希。

### 2.7 `.nezha/` 与 `attachments/` 垃圾文件（低）
AI 工具会话目录误提交（含 ~1.7MB 截图 PNG）；新仓不得模仿。

## 3. 翻车经验（improvement-backlog，173 个真实 thread 实证）→ 已固化进 SPEC §11

| 经验 | 数字证据 | 新 runtime 护栏 |
|---|---|---|
| history 无限膨胀 | 单任务 485 万 token / ¥4.26，单请求 4.3万→12.7万 token | 委托 opencode（自带压缩）；usage 事件必发可观测 |
| tool_result 无上限 | office view html 几十 KB 进 history | MCP 暴露工具输出截断（head 4000 + tail 1000） |
| search_skills 1.7MB 灌爆 | 单次技能目录 1,722,471 字节进上下文 | 目录类 >100KB 降级计数摘要 |
| plan 模式死循环 | 2 线程 1068 万 token 空转失败 | 学习迭代链路 mode=agent；tool_storm 熔断与单线程超时收尾 |
| 来源路由失效 | 调研线程绕过法宝主源，37 次 curl gov.cn + 17 次 Playwright | 工具白名单硬失败：未配置来源→标注"不可核验"，禁 raw-curl gov.cn |
| 模型流静默卡死 | turn 永久 running | delegate 静默超时收尾（150s 量级） |
| 扫描件放弃太早 | agent 宣布"无法提取"，OCR 实际可用 | OCR 降级路径（资源层已带 ocr_agent.py） |
| turn 无限 running | PPT 大 batch 超时挂起 | 硬性 turn 超时（实现于 delegate/turn 层） |
| 模型流静默 150s | v0.3.11 修复 | SPEC §5 静默超时条目 |

## 4. 源码 vs 交付产物一致性

- 产物关键串抽核一致（PLAN_MODE_INSTRUCTION / pipeline_stage / tool_storm_suppressed
  在 Kun版 dist/loop/agent-loop.js 命中）；dist 模块清单与 GitHub src/loop 对应；
- 结合报告 02 的换皮 0 代码改动闭合验证：**交付产物 = 公开源码换皮，无"产物里藏
  源码外代码"的证据**。
- 上游 main（0.3.34）与 Kun版 产物同版本基线（2026-09-15/16）。

## 5. 复核边界（notCovered）

- 93 目录/1600 个 SKILL.md 仅模式扫描（5 个文件命中为"数据泄露通知"法规文本的
  关键词误报，抽验前未逐个通读）；
- commit 历史仅浅 100 条（完整历史含 200+ 提交未逐条 diff 审）；
- node_modules 依赖树未做许可证与已知漏洞审计；
- `landing/` 官网与 `evals/` 未深审（不在分发链路）。
