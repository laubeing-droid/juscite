# 交付总账 · 深水区八批施工终验（批8，2026-11-19）

> **性质与口径**：本文档为深水区三轨八批 + 统一收口批的**终验总账**（批8·终验员产出）。
> §二门禁清单全部来自**本会话真实执行**的门禁输出（hermes node22 = `<home>//AppData/Local/hermes/node/node.exe`，逐条日志存 `.tmp-bughunt/final-gate-*.log`）；八批结果一览中非本会话复跑的证据（如打包链、装机视觉、批3b 静态断言）标注「批内实测在案」并给指针，不冒充为本会话重跑。工作树为 HEAD `9187527` 后的未提交施工面，提交/push 由专职代理按业主已批口径执行，本会话零 commit。

---

## 一、八批结果一览（三轨并行 + 统一收口）

| # | 批次 | 轨道 | 范围与结果 | 证据指针 |
|---|---|---|---|---|
| 1 | 批1 · ISSUES-05 接线 | A（runtime） | auth-mode=chatgpt 回合路由接管 codex app-server 执行器（CodexDelegate + serve-entry 分支 + 壳侧 authMode 传递）；真账号回合实测通过（prolite 登录态、gpt-6.2 族 10 型、turn completed 零智谱 400 1211 标记）——**done** | improvement-log 2026-11-19「ISSUES-05 接线批」条；probe-iss05-route 16 checks（本会话终跑） |
| 2 | 批2 · B4 后续 7 通道 | A | M01 案件主档 #11-#17 全量落位（目录导入 4 通道照原版语义 + 内核 3 通道数据面、执行面具名 501 不冒充）；路由表 209→217 I-1 追加表尾——**done** | probe-b4-cases-deep 40 + probe-c3-cases 39 + probe-c3-support 20（本会话终跑） |
| 3a | 批3a · 渲染层源码接管 | B（前端源码） | upstream-doc-tools 渲染层按映射表归一化并入 `shell-source/src/renderer`（440 新文件、1865 处替换、12 文件名改 juscite、upstream-doc-tools/openClaw 残留=0）；产物 706 文件替换至 asar-src 并重建 vendored 快照——**done** | `.tmp-bughunt/b0r7-retrofit-report.md`（批内实测在案） |
| 3b | 批3b · 三改造 + 0.4.0 落位 | B | 打开方式菜单本体消除 / 密文分支显式在位 / 芯片竞态两处源码级根治 + 版本 0.4.0 三处落位；产物 707 文件双树哈希一致——**done** | 批内：静态断言 21/21 + dev 冒烟 8/8 + 双树滚动 sha256 `8837726e…` 一致（report §98-103）；dev 冒烟 8/8 本会话终跑复现（probe-b0r7-smoke） |
| 4a | 批4a · M06 脱敏重资产 14 通道 | A | #62/63/66-76/78 全量落位（模块路由 3→17，I-1 追加 redaction 段尾 [121..134]，表 217→231）；进程治理面 + 文本评审介质，OCR 二进制本体/视觉缩略/规则作用域具名不冒充——**done** | probe-m06-redaction 74 + probe-c3-redaction 7（本会话终跑） |
| 4b | 批4b · M07 规则/密文投递 12 通道 | A | #79-84/#87-92 全量落位 privacy-vault（4→16 路由，[139..150]，表 231→243）；密文域走 host.keychain 两段式注入，缺省 503 fail-closed，「读 DB 无明文」字节级断言——**done** | probe-b4b-privacy-vault 66 + probe-c3-privacy 23（本会话终跑） |
| 5 | 批5 · M14 三方插件族 13 通道 | A | 新建 `juscite.mcp.center`（[243..255]）；远程槽位只做登记/配置/启停面零外部连通，凭据域 keychain 两段式 503 fail-closed，legacy=pkulaw.token EXACT，#147 全量清单语义并 GET /center（ER-C4-k 消解）——**done** | probe-c3-mcp-center 78 + probe-c3-jc 7 + probe-host-route-table 28（本会话终跑） |
| 6a | 批6a · M08 残余 4 + M10 残余 4 | A | #94/#95/#97/#98 + #108/#110/#111/#112 落位（law-library [107..111] + tasks-board [115..117]，表 256→264）；M12 ai-continuations 评估已决「不桥接、具名顺延」三依据在案，执行面维持 501——**done** | probe-m08-search-facets 33 + probe-m10-tasks-residual 32（本会话终跑） |
| 6b | 批6b · M21 离线闸出站穷举 | A | 出站点 O1-O8 全清单（正本=airplane-gate.ts 头注）逐点过闸：O4 mcp/provider 四触点 + O5 juscite-gui 执行器接线；闸关=全出站具名拒绝 policy_blocked 到 domain——**done** | probe-m21-outbound-gate 27 + probe-c3-airplane 23（本会话终跑） |
| 7 | 批7 · wheel 许可证核对 | C（随包合规） | 50/50 wheel 逐一解 zip 只读核对：**46 可随包（全宽松许可）/ 0 需替换 / 4 需业主裁定**（pymupdf=AGPL-3.0/Artifex 商业双许可·头号风险；odfpy 三挂 classifier 且 wheel 内无许可文本；pymupdf4llm / pymupdf_layout 零声明空壳随 pymupdf 联动）——**done** | `.tmp-bughunt/wheel-licenses.md`（批内实测在案；全程未安装未执行 wheel 内代码） |
| 8 | 统一收口批（三轨汇合） | — | 0.4.0 口径重打三产物（gate.ps1 完整链两跑、终跑 exit 0；identity scan 抓 channel 旧品牌 token ×2 已归零重打）+ 装机刷新（12,595 文件）+ 装机视觉两轮 8/8 + 账本四件套（VERIFICATION §16 / HANDOFF / 191 哈希基线 / manifest 125）+ b9-consistency 114 与 b9-verify PASS——**done** | docs/VERIFICATION.md §16（现行交付正本）；本会话 b9-consistency/b9-verify 终跑复现 |

---

## 二、门禁终态清单（批8 本会话终跑实录，2026-11-19）

统一命令形态：`"<home>//AppData/Local/hermes/node/node.exe" <tsc|probes/probe-*.mjs>`，仓库根执行，逐条留档 `.tmp-bughunt/final-gate-<probe>.log`。

### 双 tsc

| 门禁 | 命令 | 结果 |
|---|---|---|
| runtime 发射编译 | `hermes node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` | **exit 0**（5.4s，runtime/dist 104 文件刷新） |
| shell-source typecheck | `hermes node shell-source/node_modules/typescript/bin/tsc -p tsconfig.node.json --noEmit` + `-p tsconfig.web.json --noEmit` | **exit 0 ×2** |

### 探针全家（23 条，全部 exit 0，合计 779 checks，零红）

| # | 探针 | exit | checks | 归属 |
|---|---|---|---|---|
| 1 | probe-b9-consistency | 0 | 114 | 账实四方互查（I1-I7b；本会话含 I6 交付盘 104 文件字节全等 + I6b HEAD 新鲜度 + I7 分发产物内嵌同源） |
| 2 | probe-host-route-table | 0 | 28 | C1 路由快照门（264 条=core 99+各批追加；前 99 sha 逐位不变；HEAD 临时 tsc 构建绿） |
| 3 | probe-iss05-route | 0 | 16 | 批1 ISSUES-05 路由/壳侧接线守卫（残项见 §二·残项具名①） |
| 4 | probe-b2-a4-threadops | 0 | 66 | B2-A4 回合/线程零回归 |
| 5 | probe-b7-k3-auth | 0 | 33 | B7-K3 鉴权族守卫 |
| 6 | probe-b4-cases-deep | 0 | 40 | 批2 B4 后续 7 通道逐通道断言（+M12 评估 501 消息形态） |
| 7 | probe-c3-cases | 0 | 39 | cases 模块零回归 |
| 8 | probe-m06-redaction | 0 | 74 | 批4a M06 全链/取消收敛/SSE 双面/完整性具名拒绝/短超时注入 |
| 9 | probe-c3-redaction | 0 | 7 | redaction 模块零回归 |
| 10 | probe-b4b-privacy-vault | 0 | 66 | 批4b M07 全链 + DB 字节级无明文 + fail-closed |
| 11 | probe-c3-privacy | 0 | 23 | privacy 模块零回归 |
| 12 | probe-c3-mcp-center | 0 | 78 | 批5 M14 catalog 矩阵/readiness 八态/DB 零明文/审计九类 |
| 13 | probe-c3-jc | 0 | 7 | mcp.jc 零回归 |
| 14 | probe-m08-search-facets | 0 | 33 | 批6a M08 facets/search/update 链（含 airplane 403 / spawn 503 over wire） |
| 15 | probe-m10-tasks-residual | 0 | 32 | 批6a M10 caseList/update/setDue/remove + AGENTS.md 双向同步 + 审计五类 |
| 16 | probe-m21-outbound-gate | 0 | 27 | 批6b 离线闸出站穷举（闸关全拒/闸开逐点放行） |
| 17 | probe-c3-airplane | 0 | 23 | airplane 模块零回归 |
| 18 | probe-c3-law-library | 0 | 19 | law-library 模块零回归 |
| 19 | probe-c3-tasks | 0 | 22 | tasks-board 模块零回归 |
| 20 | probe-c3-support | 0 | 20 | support 模块零回归 |
| 21 | probe-b0r7-smoke | 0 | 8/8（checks=8 pass=8 fail=0） | 批3b dev 壳冒烟（窗框/composer/菜单消除/芯片/首配不弹/零回合/进程清理） |
| 22 | probe-b9-verify | 0 | verify.ps1 -TestRun：`[FAIL] lines: 0` + integrity hashes verified present + **ALL CHECKS PASSED** | B9 交付完整性（191 哈希基线 + 两产物锚点 + 隔离启动收敛） |
| 23 | probe-d1-contract-table | 0 | 4 | 契约对表（doc §4.1 壳消费面 11 端点恰一命中；注册面 264 条超额面非失配） |

checks 合计：114+28+16+66+33+40+39+74+7+66+23+78+7+33+32+27+23+19+22+20+8+4 = **779 checks，全绿**（另有 probe-b9-verify 的 verify.ps1 -TestRun 整节 PASS，不计 checks 数）。

### 残项具名（本会话门禁面的诚实边界）

1. **probe-iss05-route 真回合组本会话未执行**：该组按探针设计由 `JUSCITE_ISS05_REAL_TURN=1` 显式开启（默认档 16 checks 全绿含 R0 零配额前提）；真账号回合级实证 = 批1 R 组真回合实测在案 + 装机视觉两轮 8/8（api_key 模式真回合）。本会话无真账号回合复跑。
2. **打包链与装机视觉本会话未重跑**（gate.ps1 完整链 / eb / zip / 装机 8check 属收口批终跑在案，批8 范围=源码面+探针面终跑）；现行产物一致性由本会话 probe-b9-consistency 复跑背书：I6 交付盘 dist ↔ runtime/dist 104 文件逐字节全等、I6b HEAD 源码新鲜度（临时 tsc 构建 104 文件字节全等）、I7 两分发产物实算哈希 == VERIFICATION §7/§16 锚点 + zip 内嵌 asar 流式哈希同源。
3. probe-b9-verify 终跑中 verify.ps1 自身输出 1 条 `[WARN] no known userData marker found`——为告警非 FAIL，探针断言口径为零 `[FAIL]`，exit 0 全绿。

---

## 三、249 项台账终态表（port-plan §9.3 十行终核）

C4 台账（§9.3）原 82 项未搬 → 本会话八批搬入移出后终态 **28 项**，十行逐行对账完成（回写已落 port-plan §9.3 表尾批8 终验注记；标题行滞后计数 49→28 已修正）：

| 行 | 终态 | 本会话终核证据 |
|---|---|---|
| ✅ B4 后续（cases 内核+目录导入 7 项） | 消账 | probe-b4-cases-deep 40 / probe-c3-cases 39 / probe-c3-support 20 终跑相符 |
| ✅ B5 批4（M06 14 项） | 消账 | probe-m06-redaction 74 / probe-c3-redaction 7 终跑相符 |
| ✅ B5 批4b（M07 12 项） | 消账 | probe-b4b-privacy-vault 66 / probe-c3-privacy 23 终跑相符 |
| ✅ 批6（M08+M10 残余 8 项） | 消账 | probe-m08-search-facets 33 / probe-m10-tasks-residual 32 / probe-c3-tasks 22 / probe-c3-law-library 19 终跑相符 |
| M12 评估（ai-continuations） | 0（不搬，已决） | 不桥接三依据在案；probe-b4-cases-deep 40 终跑相符（501 消息形态） |
| ✅ B5 批5（M14 13 项） | 消账 | probe-c3-mcp-center 78 / probe-host-route-table 28 / probe-c3-jc 7 终跑相符 |
| M17 暂缓（account 7 项 #165-171） | **具名保留** | 业主裁定暂缓 S 维持（云依赖与离线工作台定位冲突） |
| B6 工具域（10 项） | **具名保留** | 法规/研究域 8 工具名 + yuandian/qcc 插件面 2；执行面无落点 + 内核 EXACT-NAME 注册未接线 |
| 设计缺口（agent 定义 10 项） | **具名保留** | 10 个 opencode agent 定义无落点设计，批次未定 |
| B5 随包二进制（redaction-ocr.exe 1 项） | **具名保留** | 页面/OCR 域裁定不接（C-4）；anonymizer CLI 已承载文本域引擎 |
| **合计** | **28**（业务 7 + 工具 21，桌面 0） | 与 §9.1 聚合数一致 |

§9.4 erratum：**本终核无新增**（唯一文档面修正 = §9.3 标题行滞后计数，随批8 终验注记归零）。

---

## 四、剩余事项清单（全部具名、非阻塞）

**收口批五项具名顺延**（VERIFICATION §16 / improvement-log 统一收口批条同款）：
1. redaction review:decision 规则作用域跨模块回接（501 维持，批4b 具名）；
2. keychain 生产装配注入（settings/privacy/mcp 三模块同形态，M16 域）；
3. 工具域 10 项内核 EXACT 工具名接线与 opencode.json delegate 配置生成面；
4. ai-continuations 不桥接（批6a 评估已决，501 维持）；
5. 批7 四 wheel 许可需业主裁定（pymupdf / odfpy / pymupdf4llm / pymupdf_layout）。

**台账四未消行**：M17 暂缓 7 / 工具域 10 / 设计缺口 10 / 随包二进制 1（=上表 28 项）。

**ISSUES-05 真回合组**：本会话未复跑（env 门设计）；真账号回合级实证 = 批1 实测 + 装机视觉 api_key 真回合在案。

---

## 五、业主管线动作项

1. **批7 四 wheel 裁定**：pymupdf（AGPL-3.0/Artifex 商业双许可，头号风险）、odfpy（三挂 classifier、无许可文本坐实选择条款）、pymupdf4llm / pymupdf_layout（随 pymupdf 闭包联动）——裁定随包/替换/移除后再出包；报告 `.tmp-bughunt/wheel-licenses.md`。
2. **圈批决策**：工具域 10 项（含 opencode.json delegate 配置生成面）、设计缺口 10 个 agent 定义、keychain 生产装配注入、redaction 规则作用域回接——均为具名批次未定项，待业主圈定。
3. **M17（account 7 项）**：维持业主暂缓裁定或重启，待表态。
4. **提交与远端**：工作树（HEAD 9187527 后施工面）由专职代理统一提交；不自动 push、不 PR（区根红线），按业主已批口径执行。
5. **随包义务**（批7 报告 §93）：46 个可随包组件保留版权与许可声明，建议随包附第三方声明清单——属后续打包动作，不在八批范围。
