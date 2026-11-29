#!/usr/bin/env node
/**
 * probe-host-route-table — C1 路由快照门（docs/module-contract-20261117.md §5 不变量
 * I-1；验收规格 = port-plan-modular-20261117.md §5.1.4 的 C1-a 适配版）。
 *
 * 断言（对照 v2 §5.1.4 七条，本批为 B1 迁核前的适配态）：
 *   1. build     HEAD 源码临时 tsc 构建成功（量测对象永远是 HEAD，不是陈旧 dist；
 *                构建目录在 runtime/ 内以解析 node_modules，跑完即删）；
 *   2. count     路由表总长 == 278（批6-04 #18 退役减行 6 条后，2026-11-21：
 *                H3 workspace/status 1 条 core 行移除 + E5 weixin 5 条模块段行
 *                移除——退役=表行移除需台账注记（I-1 纪律，issue #7 评论
 *                7046232837/7046307247 业主圈定），历史位次注记为各批当时编号
 *                制不回改）= core 98 + C2 六能力模块 2 条 + C3 首批
 *                业务模块 11 条 + C3 续批 15 条 + B5 批4 M06 14 条（追加在
 *                redaction 模块段尾，2026-11-19）+ B5 批4b M07 12 条（追加在
 *                privacy 模块段尾，2026-11-19）+ C3 剩余·甲批 44 条（含 B4
 *                后续 cases +8，2026-11-19）+ C3 剩余·乙批 46 条追加 +
 *                B5 批5 M14 13 条（追加在 mcp.center 模块段尾，2026-11-19）+
 *                批6 M08 残余 5 条（追加在 law-library 模块段尾，2026-11-19）+
 *                批6 M10 残余 3 条（追加在 tasks-board 模块段尾，2026-11-19）+
 *                批3-01 #3④ law 执行面 6 条（追加在 law-library 模块段尾，
 *                2026-11-20：articles/history/research-records 四通道）+
 *                批3-01 evidence 全文读面 1 条（追加在 evidence 模块段尾，
 *                2026-11-20：evidence/:id/text GET）+ 批5-01 M08 效力判定 2 条
 *                （追加在 law-library 模块段尾，2026-11-21：effectivity/
 *                citation-gate GET）+ 批5-01 期限/费用两新模块段 6 条（追加在
 *                mcp.center 模块段尾之后，2026-11-21：deadline.law 4+
 *                legal.calc 2）+ 批4-01 DSH client 半端出线 1 条（追加在真表尾，
 *                2026-11-21：/v1/dsh/client-bundles GET）
 *                （createHttpServer 装配实录；模块路由经 ModuleHost startSync
 *                挂载，I-1 追加在 core 之后）；
 *   3. sha       前 98 条 `METHOD path` 有序行 sha256 == 基线常量
 *                BASELINE_SHA256（批6-04 退役减行后重锚，2026-11-21 实算自
 *                HEAD 构建实录；原 99 条基线见 git 历史）；
 *   4. list      前 98 条与基线 BASELINE_LINES 逐条一致（漂移时报出第一条分歧）；
 *   4b. append   追加段逐位在表尾：第 100 位 = POST 声明面
 *                /v1/juscite.host.capabilities/capabilities、第 101 位 = POST
 *                裁决面 /v1/juscite.host.capabilities/calls/:callId（C2 批次）；
 *                第 102-104 位 = C3 首批 audit 3；
 *                第 105-107 位 = C3 首批 law-library 3（2026-11-18 实录自 HEAD）；
 *                第 108-112 位 = 批6 M08 残余 5 条（追加在 law-library 模块段尾：
 *                facets GET、search GET、update GET、update/check POST、
 *                update/install POST——2026-11-19）；
 *                第 113-115 位 = C3 首批 tasks 3（2026-11-18 实录自 HEAD）；
 *                第 116-118 位 = 批6 M10 残余 3 条（追加在 tasks-board 模块段尾：
 *                :id PATCH、:id/due POST、:id DELETE；#108 caseList 走既有
 *                GET tasks?caseId= 零新行——2026-11-19）；
 *                第 119-120 位 = C3 首批 onboarding 2；
 *                第 121-129 位 = C3 续批前段 9 条（schedule 6 → redaction 3，
 *                2026-11-18 实录自 HEAD 92a2ac0 后）；
 *                第 130-143 位 = B5 批4 M06 14 条（追加在 redaction 模块段尾：
 *                sources pick/list、startSource、document:start、cancel、
 *                finalize、confirm、return-to-review、review get/page/
 *                thumbnail/save/decision、derivatives export——2026-11-19）；
 *                第 144-147 位 = C3 续批后段·privacy 4 条；
 *                第 148-159 位 = B5 批4b M07 12 条（追加在 privacy 模块段尾：
 *                preflight、preflight/unlock、pending POST/GET、pending resume/
 *                discard、rules GET/POST/toggle/DELETE、rules export/import
 *                ——2026-11-19）；
 *                第 160-161 位 = mcp.jc 2 条；
 *                第 162-205 位 = C3 剩余·甲批 44 条（airplane 3 → clients 5 →
 *                cases 28（M01/M02 20 + B4 后续 8：import/scan、import/
 *                default-folder、import、import/create、cases/:id/autofill、
 *                import/analyze、recognize-contract、ai-requests——2026-11-19
 *                I-1 追加在 cases 模块段尾）→ support 4 → skills.custombin 4）；
 *                第 206-251 位 = C3 剩余·乙批 46 条（evidence 7 → documents 20 →
 *                chats 1 → weixin 5 → settings 13，2026-11-18 实录）；
 *                第 252-264 位 = B5 批5 M14 13 条（追加在 mcp.center 模块段尾：
 *                center GET/health/readiness、plugins install/import-legacy/
 *                uninstall/configure/toggle、custom list/add/update/remove/
 *                toggle——2026-11-19）；
 *                第 265-270 位 = 批3-01 #3④ law 执行面 6 条（追加在 law-library
 *                模块段尾：documents/:id/articles、documents/:id/history、
 *                research-records POST / GET /:id / PATCH /:id / POST /:id/refine
 *                ——2026-11-20）；第 271 位 = 批3-01 evidence 全文读面 1 条
 *                （追加在 evidence 模块段尾：evidence/:id/text GET——2026-11-20）；
 *                第 272 位 = 批4-01 DSH client 半端出线 1 条（追加在真表尾：
 *                /v1/dsh/client-bundles GET——2026-11-21）。
 *                批5-01 追加后全表位次 +2/+6 重排（2026-11-21 实录，位次=0 起
 *                数组下标，与断言代码一致）：批5-01 M08 效力判定 2 条=[118..119]
 *                （law-library 模块段尾：effectivity/citation-gate GET），批5-01
 *                期限/费用两新模块段 6 条=[273..278]（deadline.law presets/
 *                calendar/evaluate/period + legal.calc registry/rpc），DSH
 *                client 半端=[283]（仍真表尾，总长 284）。上文历史段落所记
 *                位次为各批当时的编号制，不再回改。
 *                批6-04 退役后全表位次 -1/-6 重排（2026-11-21 实录自 HEAD
 *                构建，位次=0 起数组下标）：H3 GET /v1/workspace/status 原
 *                core 第 12 条（=[11]）移除 → core 98，core 之后各段整体前移
 *                1；E5 weixin 5 条（原 [246..250]，chats 与 settings 之间）
 *                移除 → 其后各段整体前移 5。现位次：chats 1=[244]、settings
 *                13=[245..257]、M14 13=[258..270]、期限/费用 6=[271..276]、
 *                DSH client 半端=[277]（仍真表尾，总长 278）。
 *                批7-08 台账注记（2026-11-21，issue #26「路由表段尾追加台账
 *                注记」DoD；只追加不改行）：schedule-links 包经 DSH 宿主插件
 *                池挂载承接（plugins/dsh-engine/schedule-links，业主器官移植
 *                禁令插件化口径），其 9 条 HTTP 面
 *                （/api/juscite-schedule-links/*：state/tasks/link/unlink/
 *                reminders/reminders/upcoming/reminders/create/reminders/
 *                done/reminders/delete）落 **G2 柜台路由表**（#21 批7-03
 *                connection.fetch.register，全池 44=9+8+18+0+0+9），非本表
 *                （I-1 模块表）行——模块表零变化（总长仍 278），零新模块段；
 *                真实 HTTP 服务接线=#21 具名残项（serve-entry 另账）。
 *                批7-09 台账注记（2026-11-21，issue #27「路由表段尾追加台账
 *                注记」DoD；只追加不改行）：cases 包经 DSH 宿主插件池挂载
 *                承接（plugins/dsh-engine/cases=@juscite/dsh-cases 作用域
 *                挂载面：upstream/ 整包逐字节驻留+宿主半新写，业主器官移植
 *                禁令插件化口径），其 1 条 HTTP 面
 *                （/api/juscite-cases/cases/risk，caseRisk 风险体检同源读面；
 *                上游 27 条路由面其余 26 条=主仓 M01/M02/M03/M05/M10 等价物
 *                冗余面不挂载）落 **G2 柜台路由表**（#21 批7-03
 *                connection.fetch.register，全池 45=9+8+18+0+0+9+1），非本表
 *                （I-1 模块表）行——模块表零变化（总长仍 278），零新模块段；
 *                真实 HTTP 服务接线=#21 具名残项（serve-entry 另账）。
 *                学习迭代清退台账注记（2026-11-24，业主「直接砍了」；退役=表行
 *                移除需台账注记，I-1 纪律）：F2 学习迭代六命令 6 条 core 行
 *                （GET status、GET list、POST queue、POST cancel、GET :id、
 *                POST :id/rollback，/v1/learning-iteration/*）随 runtime
 *                LearningIterationRuntime 与壳界面/通道/设置项整体退役移除
 *                ——core 98→92，core 之后各段整体前移 6，总长 278→272；core
 *                sha 基线重锚 72c5aea0…→d7e9149f…。现位次（0 起数组下标）：
 *                C2 2=[92..93]、C3 首批 audit 3=[94..96]、批5-02 audit export
 *                1=[97]、law 3=[98..100]、批6 M08 残余 5=[101..105]、批3-01
 *                law 执行面 6=[106..111]、批5-01 效力判定 2=[112..113]、
 *                期限/费用 6=[265..270]、DSH client 半端=[271]（仍真表尾，
 *                总长 272）。上文历史段落所记位次为各批当时的编号制，不回改。
 *                知识库清退台账注记（2026-11-24，业主「knowledge 也要砍」；退役=表
 *                行移除需台账注记，I-1 纪律）：C2 知识库 20 条 core 行（14 条
 *                /v1/knowledge/* 实路由 + 6 条未知 action 501 桩）随
 *                FileKnowledgeStore、server/knowledge.ts、server/retrieval-limit.ts、
 *                tools/knowledge-tool-output.ts 与壳知识库页整体退役移除——core
 *                92→72，core 之后各段整体前移 20，总长 272→252；core sha 基线
 *                重锚 d7e9149f…→（本次实算值见 BASELINE_SHA256）。现位次（0 起
 *                数组下标）：C2 2=[72..73]、C3 首批 audit 3=[74..76]、批5-02
 *                audit export 1=[77]、law 3=[78..80]、批6 M08 残余 5=[81..85]、
 *                批3-01 law 执行面 6=[86..91]、批5-01 效力判定 2=[92..93]、
 *                期限/费用 6=[245..250]、DSH client 半端=[251]（仍真表尾，总长
 *                252）。capabilities knowledge 键同撤（键集 11→10）。
 *                #122 步3 分派行追加台账注记（2026-11-24，主仓 issue #122 验收②
 *                「路由真实 HTTP 分派可访问」；I-1 纪律=只追加不改行）：DSH 插件
 *                路由真实 HTTP 分派 1 条（* /v1/dsh/plugin-api/*，method `*` +
 *                末段 `*` catch-all=Router 追加段通配两条纯增量支持，既有行零
 *                触碰）追加在真表尾（client-bundles 之后）——#21「真实 HTTP
 *                分派=serve-entry 接线残项」具名接通：体内 G2 requestRejection
 *                Host 栅栏（counter.ts 既有，loopback 放行/rebinding 名 403）→
 *                G2 connection exact 表（counter.resolve 既有；方法闭集外 405）→
 *                G1 webServer 表（webServerResolve 既有；resource 只 GET/HEAD）→
 *                未命中=具名 404。池内 45 条 G2 路由（批7-08/批7-09 注记原在）
 *                经此行真实可达（probe-122-bundled-mount 扩展段实跑命中断言）；
 *                模型出口并段（/v1/runtime/mcp/catalog 响应体并段 + mcp/call
 *                juscite-dsh 分支）零新路由行不涉本表。总长 252→253（步2 时点
 *                票面所记 278→279 的基线已被同日学习迭代/知识库两清退轮前移至
 *                252，本注记按现盘实录）。
 *                A04 登录面砍除台账注记（2026-11-24，业主终裁「ChatGPT/Codex
 *                登录、刷新与退出——不要」，#100；退役=表行移除需台账注记，
 *                I-1 纪律）：K3 四条 core 行（GET /v1/runtime/auth/status、
 *                POST login、POST cancel、POST logout，原在第 66-69 位）随
 *                CodexAuthManager 整体退役移除——core 72→68，core 之后各段
 *                整体前移 4，总长 253→249；core sha 基线重锚 23dd882f…→
 *                17eb1c9f…（本次实算值见 BASELINE_SHA256）。现位次（0 起数组
 *                下标）：C2 2=[68..69]、C3 首批 audit 3=[70..72]、批5-02
 *                audit export 1=[73]、law 3=[74..76]、批6 M08 残余 5=[77..81]、
 *                批3-01 law 执行面 6=[82..87]、批5-01 效力判定 2=[88..89]、
 *                期限/费用 6=[241..246]、DSH client 半端=[247]、#122 分派行=
 *                [248]（仍真表尾，总长 249）。capabilities auth 键同撤
 *                （键集 10→9）。壳侧三通道（codex:auth-* IPC/登录 UI/
 *                codex_auth_* 工具三件）同日退役。
 *                知识库插件回归零漂移台账注记（2026-11-24，#121 批7 收口；断言=
 *                零漂移：插件不进路由表）：知识库以 P:dsh-knowledge 插件形态
 *                回归（#120 清退的承接面），对本表零新增行——模型工具面走
 *                ctx.tools.register→EXACT-NAME 既有链（非本表）；壳 client 半
 *                经既有表尾行 /v1/dsh/client-bundles=[247]（2026-11-21 已在表）
 *                装载；client 后端通道走既有 #122 步3 分派行 /v1/dsh/plugin-api/*
 *                =[248]（已在表）；KS 管理面=插件自托管子进程回环端口（不经
 *                runtime 路由）。#2 count==249 与 #3/#4 core sha/逐位基线即
 *                零漂移机检兜底——插件面任何路由表回归（旧 14 条 /v1/knowledge/*
 *                不复活）都会在此破线。
 *                T08 模型直调 review 退役台账注记（2026-11-24，业主终裁「review
 *                职能已由独立评审代理承担」，#103；退役=表行移除需台账注记，
 *                I-1 纪律）：三条 core 行（GET /v1/threads/:id/review、POST 同、
 *                DELETE 同，spec §2 P2 501 调试桩，原在第 66-68 位）随桩族整体
 *                退役移除——core 68→65，core 之后各段整体前移 3，总长 249→246；
 *                core sha 基线重锚 17eb1c9f…→edf487eb…（本次实算值见
 *                BASELINE_SHA256）。现位次（0 起数组下标）：C2 2=[65..66]、
 *                C3 首批 audit 3=[67..69]、批5-02 audit export 1=[70]、law 3=
 *                [71..73]、批6 M08 残余 5=[74..78]、批3-01 law 执行面 6=[79..84]、
 *                批5-01 效力判定 2=[85..86]、tasks 3=[87..89]、批6 M10 残余 3=
 *                [90..92]、onboarding 2=[93..94]、C3 续批前段 9=[95..103]、
 *                B5 M06 14=[104..117]、privacy 4=[118..121]、M07 12=[122..133]、
 *                mcp.jc 2=[134..135]、甲批前段 36=[136..171]、cases manifest 2=
 *                [172..173]、甲批尾段 8=[174..181]、
 *                【#124 案件域搬迁批1a/1b（2026-11-25）：evidence 8 条段（原
 *                [182..189]）与 clients 5 + cases 38 段（原甲批 [141..173]）随
 *                模块退役整体撤除，承接=cases DSH 插件 /api/juscite-cases/*（不
 *                进本表）；后继段整体前移】→ C3C 只剩 airplane 3=[136..138]、
 *                甲批尾段 8=[139..146]、documents 20=[147..166]、delivery-check=
 *                [167]、chats 1=[168]、settings 13=[169..181]、M14 13=[182..194]、
 *                期限/费用 6=[195..200]、DSH client 半端=[201]、#122 分派行=[202]
 *                （仍真表尾，总长 203）。capabilities review 键同撤（键集 9→8）。壳侧
 *   5. caps      stub runtime 起服 → /v1/runtime/info.capabilities：键集 == 8 基线键
 *                （knowledge/auth/review 键分别随知识库清退、A04 登录面砍除与
 *                T08 review 桩退役移除），
 *                7 个确定性键 deep-equal 基线；
 *                skills 形状校验（configuredRoots/discoveredSkills 机器相关 + 目录
 *                加载竞态，深比对必假红——对 v2「12 键 deep-equal」的显式适配，且
 *                实测键数为 11 非契约 §8.2 所记 12）；
 *   6. shadow    同 method 同段数的遮蔽对扫描 == 0（重复模式 / 前置 :param 吞并
 *                后置字面量，first-match-wins 不可达），v2 §5.1.4 #5；
 *   7. module    空载模块（零注册）注册+start 过门禁：快照前 98 sha 不变、总长仍 98；
 *   8. module    追加示范模块（1 路由 + 1 工具 + 1 能力 + 1 事件声明 + inject store +
 *                Config default 回填）：路由落在第 99 位（core 之后追加，I-1），
 *                前 98 sha 不变，resolve 命中新路由，四面簿记可见；
 *   9. negative  前缀规则：无 /v1/<moduleId>/ 前缀的路由 → module_route_prefix，
 *                模块 failed 回滚、路由表还原 98；Config 缺 required → module_config_invalid；
 *   10. negative 声明未知服务键 → register 即 module_unknown_service；
 *               声明未接线服务（knowledge 无供给）→ start 前置预检 capability_unavailable
 *               （在任何 apply 之前整体启动失败，§2.2）；
 *   11. dispose  disposeAll 逆序退役（返回退役序 == 注册逆序），路由移除后快照
 *               仍为基线 98 条（只移除自己、不重排，I-1），四面簿记清空。
 *
 * 口径：纯进程内 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs makeChecks）。
 * 用法：node probes/probe-host-route-table.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnRt, waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

// http-server → store/db.js 传递加载 better-sqlite3：ABI 不兼容即重 exec（必须在
// 任何检查/状态之前 —— rig.mjs 既有口径）
ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

// ---------------------------------------------------------------------------
// 基线常量（T08 模型直调 review 退役后重锚，2026-11-24 实算自 HEAD 构建实录：
// core 68→65，总长 249→246——原 68 条基线 17eb1c9f… 见 git 历史；A04 登录面
// 砍除 72→68 与知识库清退 92→72 与学习迭代清退 98→92 与批6-04 的 99→98 重锚
// 2026-11-24/21 亦见 git 历史。实算命令与口径见文件头 #3/#4）
// ---------------------------------------------------------------------------
const BASELINE_SHA256 = 'c28342b7aaaa994b9be0cfb608de0bab2a33875b5afe99e7849c7393cc5d504d';
const BASELINE_LINES = [
  'GET /v1/runtime/info',
  'GET /v1/threads',
  'POST /v1/threads',
  'GET /v1/threads/:id',
  'PATCH /v1/threads/:id',
  'DELETE /v1/threads/:id',
  'POST /v1/threads/:id/turns',
  'GET /v1/threads/:id/turns/:turnId',
  'POST /v1/threads/:id/turns/:turnId/interrupt',
  'POST /v1/threads/:id/turns/:turnId/steer',
  'GET /v1/usage',
  // 【批6-04（issue #18）退役注记：GET /v1/workspace/status 原在第 12 位，随
  // H3 Git 集成砍（issue #7 评论 7046232837）于 2026-11-21 移除，core 99→98。】
  'POST /v1/threads/:id/fork',
  'GET /v1/threads/:id/goal',
  'POST /v1/threads/:id/goal',
  'DELETE /v1/threads/:id/goal',
  'GET /v1/threads/:id/todos',
  'POST /v1/threads/:id/todos',
  'DELETE /v1/threads/:id/todos',
  'POST /v1/threads/:id/compact',
  'POST /v1/sessions/:id/resume-thread',
  'GET /v1/runtime/gui-tool-context',
  'POST /v1/runtime/office-fallback/mark',
  'POST /v1/runtime/office-fallback/consume',
  'GET /v1/runtime/office-fallback/status',
  'POST /v1/runtime/approvals/ask',
  'POST /v1/runtime/tool-updates',
  'POST /v1/approvals/:id',
  'POST /v1/user-inputs/:id',
  'POST /v1/user-input/:id',
  'POST /v1/runtime/user-inputs/ask',
  // 【附件域判定注记（2026-11-25，主-5 小木作搬迁）：A15 附件 6 条 core 行
  // （GET /v1/attachments 501 桩 + POST 上传双面 + diagnostics + :id 双读面）
  // 判定=内核附件链既有面，不随主-5 搬迁退役、不开插件——登记单域 6 A15 行
  // 落家=内核附件链 + 矩阵 v3「A12-A15 存量功能点不迁插件」（唯一划出更正=
  // A13）；代码实证=attachments 族为内核 agent-loop resolveAttachments/
  // contracts/attachments.js 逐字段移植，消费面=内核回合拼装（TurnManager
  // resolver→两委托 prompt/file parts）+壳 composer 上传+firstparty 三工具
  // 回环本面；承接门=probe-b6-c4-attachments+probe-60-attachment-hardcap。】
  'GET /v1/attachments',
  'POST /v1/attachments',
  'POST /v1/attachments/from-file',
  'GET /v1/attachments/diagnostics',
  'GET /v1/attachments/:id',
  'GET /v1/attachments/:id/content',
  'GET /v1/memory',
  'POST /v1/memory',
  'GET /v1/memory/diagnostics',
  'PATCH /v1/memory/:id',
  'DELETE /v1/memory/:id',
  // 【知识库清退注记（2026-11-24，业主「knowledge 也要砍」）：C2 知识库 20 条
  // core 行（/v1/knowledge/* 14 实路由 + 6 条未知 action 501 桩）随
  // FileKnowledgeStore 整体退役移除，core 92→72；承接=记忆仓（业主 2026-11-24
  // 钉：知识库以后与记忆仓 TencentDB-Agent-Memory 整合回归，不等于手册仓）。
  // 引证核验引擎 citation-verifier（批7-07 F70）留存作 #106 底料。
  // 承接已落地=#121 P:dsh-knowledge 插件（回归施工中）——插件零路由表回归：
  // 工具/client-bundles/plugin-api 三条既有链出线，旧 /v1/knowledge/* 不复活
  // （注记见文件头；#2/#3/#4 断言=零漂移机检兜底，批7 收口 2026-11-24）。】
  // 【技能域搬迁退役注记（2026-11-25，主-5 小木作搬迁）：D2 技能管理 4 条 core
  // 行（GET /v1/skills、POST /v1/skills/refresh、POST /v1/skills/install、
  // GET /v1/skills/:id，原在第 46-49 位）随过渡件 server/skills.ts 整体退役
  // 移除，core 65→61；承接=skills DSH 插件 /api/juscite-skills-catalog/
  // {list,refresh,install,detail}（G2 exact 路由，响应 JSON 逐字段保持 runtime
  // 版）。复建保障=git 历史。】
  // 【学习迭代清退注记（2026-11-24，业主「直接砍了」）：F2 学习迭代六命令 6 条
  // core 行（/v1/learning-iteration/* status/list/queue/cancel/:id/rollback）
  // 随 runtime LearningIterationRuntime 整体退役移除，core 98→92；承接面=记忆库
  // （TencentDB-Agent-Memory）。】
  'GET /v1/runtime/tools',
  'GET /v1/runtime/models',
  'GET /v1/runtime/mcp/catalog',
  'POST /v1/runtime/mcp/call',
  'POST /v1/runtime/mcp/refresh',
  'GET /v1/runtime/tool-catalog',
  'POST /v1/runtime/tool-catalog/changed',
  'POST /v1/runtime/delegation/child-run',
  'GET /v1/runtime/delegation/diagnostics',
  // 【A04 登录面砍除注记（2026-11-24，业主终裁「ChatGPT/Codex 登录、刷新与
  // 退出——不要」，#100）：K3 四条 core 行（GET /v1/runtime/auth/status、
  // POST /v1/runtime/auth/login、POST /v1/runtime/auth/cancel、
  // POST /v1/runtime/auth/logout，原在第 66-69 位）随 CodexAuthManager 整体
  // 退役移除，core 72→68；三通道（壳 UI/壳 IPC/工具三件）同步退役，承接=无
  // （纯砍除；ISSUES-05 codex 回合执行器与 --auth-mode 开关不属登录面）。】
  'POST /v1/model/generate',
  // 【T08 模型直调 review 退役注记（2026-11-24，业主终裁「review 职能已由独立
  // 评审代理承担」，#103）：三条 core 行（GET/POST/DELETE /v1/threads/:id/review，
  // spec §2 P2 501 调试桩，原在第 66-68 位）随桩族整体退役移除，core 68→65；
  // 承接=无（review 职能=独立评审代理；壳侧 /review 命令链同批清退=通道清理；
  // capabilities.review 键同撤，键集 9→8）。POST /v1/model/generate 桩非本票
  // 范围原样保留。】
  'GET /data-compliance/environment',
  'POST /data-compliance/tasks',
  'GET /data-compliance/tasks',
  'GET /data-compliance/tasks/:id',
  'DELETE /data-compliance/tasks/:id',
  'GET /data-compliance/tasks/:id/progress',
  'GET /data-compliance/tasks/:id/files/:fileKey',
  'GET /data-compliance/tasks/:id/input',
  'GET /v1/runtime/data-compliance/tasks/:id',
  'POST /v1/runtime/compress-context',
];
if (BASELINE_LINES.length !== 61) {
  console.error(`FATAL: BASELINE_LINES must hold 61 routes, got ${BASELINE_LINES.length}`);
  process.exit(1);
}
const shaOf = (lines) => createHash('sha256').update(lines.join('\n'), 'utf8').digest('hex');

// capabilities 基线（stub spawn，2026-11-18 实算；skills 为加载竞态 + 机器相关
// 计数，只验形状——见文件头 #5。knowledge 键随知识库清退移除，2026-11-24；
// auth 键随 A04 登录面砍除移除，同日 #100；review 键随 T08 review 桩退役移除，
// 同日 #103；mcp reason 文案随 #165 S2 换核重锚——stub 面改显式探针缝口径，
// 字段集与数值零变化，旧文案见 git 历史）
const BASELINE_CAP_KEYS = ['web', 'chat', 'tools', 'mcp', 'skills', 'attachments', 'memory', 'delegation'];
const BASELINE_CAPS = {
  web: { fetch: { available: false }, search: { available: false } },
  chat: { status: 'available', enabled: true },
  tools: { status: 'available', enabled: true },
  mcp: { status: 'unavailable', enabled: false, available: false, reason: 'no tool face (stub delegate - JUSCITE_DELEGATE=stub explicit probe seam)', configuredServers: 0, connectedServers: 0, toolCount: 0, search: { enabled: false, mode: 'auto', active: false, indexedToolCount: 0, advertisedToolCount: 0 } },
  attachments: { status: 'available', enabled: true, available: true, maxImageBytes: 5242880, maxImageDimension: 4096, allowedMimeTypes: ['*/*'], textFallbackMaxBase64Bytes: 524288, textFallbackMaxImageDimension: 1280, textFallbackPreferredMimeType: 'image/webp' },
  memory: { status: 'available', enabled: true, available: true, scopes: ['user', 'workspace', 'project'], maxInjectedRecords: 8 },
  delegation: { status: 'available', enabled: true, available: true, maxParallel: 2, maxChildRuns: 8 },
};

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url)); // probes/ -> repo root
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时构建（量测对象 = HEAD；构建目录在 runtime/ 内以解析 node_modules）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-route-table-${process.pid}`);
const builtOk = (() => {
  if (!existsSync(TSC)) return false;
  const r = spawnSync(process.execPath, [TSC, '-p', join(RT, 'tsconfig.json'), '--outDir', BUILD], {
    cwd: RT, encoding: 'utf8', timeout: 300000,
  });
  if (r.status !== 0) {
    console.error(r.stderr?.slice(0, 1500));
    return false;
  }
  return true;
})();
if (!check('build/fresh', 'HEAD 源码临时 tsc 构建成功（exit 0）', builtOk, TSC)) {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-host-route-table'));
}

const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);

// 临时构建目录随进程终止必清（正常退出 / process.exit / uncaught exception /
// unhandled rejection 都会触发 'exit'；SIGKILL 除外——留下的是一次性构建产物）
process.on('exit', () => {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
});

// ---------------------------------------------------------------------------
// 2-4) core 路由表实录 + sha 快照比对（Router.add 拦截 → createHttpServer(stubCtx)）
// ---------------------------------------------------------------------------
console.log('== 2-4) core route table + sha snapshot ==');
let recorded = [];
{
  const { Router } = await imp('server/router.js');
  const { createHttpServer } = await imp('server/http-server.js');
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-rt-table-ctx-'));
  const stubCtx = {
    config: { host: '127.0.0.1', port: 0, dataDir, insecure: true, token: '', startedAt: new Date() },
    servedModel: 'route-table-probe-model',
    store: {}, bus: {}, turns: {}, gate: {}, userInputGate: {},
  };
  const origAdd = Router.prototype.add;
  Router.prototype.add = function (method, path, handler) {
    recorded.push({ method: String(method).toUpperCase(), path: String(path) });
    return origAdd.call(this, method, path, handler);
  };
  let server = null;
  try {
    server = createHttpServer(stubCtx);
  } finally {
    Router.prototype.add = origAdd;
    try { server?.close(); } catch {}
    try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
  }
}
const lines = recorded.map((e) => `${e.method} ${e.path}`);
check('core/count', `路由表总长 == 162（日程待办域搬迁：tasks 6 条【C3 首批 3+批6 残余 3，M10 juscite.tasks.board】+schedule 6 条【M09 juscite.schedule.board】模块路由随主-5 小木作搬迁退役，承接=butler DSH 插件 /api/juscite-butler/tasks*【7 条 exact：tasks 双面+complete/update/due/delete+audit-events 审计账读出口】与 schedule-links DSH 插件 board 承接面【5 条 exact：events 双面+update+delete+remind+deadline】，2026-11-25）；此前技能域搬迁：D2 技能管理 4 条 core 行随 server/skills.ts 退役 + skills.custombin 4 条模块路由随 M13 过渡件退役，承接=skills DSH 插件 /api/juscite-skills-catalog/*【G2 exact 动词路由】，2026-11-25）；此前文书域搬迁：documents 21 条模块路由退役【M04 juscite.documents.shelf 20 + 批5-02 delivery-check 1】随主-5 小木作搬迁撤除，承接=docs DSH 插件 /api/juscite-docs/shelf/*，2026-11-25）；此前 #124 案件域搬迁批1b：clients 5 + cases 38【28+批5-02 manifest 2】条模块路由退役（M03/M01/M02 过渡件随主-5 小木作搬迁撤除，承接=cases DSH 插件 /api/juscite-cases/*，2026-11-25）；此前批1a evidence 8 条退役（2026-11-25）；此前 T08 review 三桩路由退役 3 条 core 行（#103，2026-11-24）；此前 A04 登录面砍除 4 条 core 行（#100）+ #122 步3 分派行 + 知识库/学习迭代/批6-04 各批退役，2026-11-21/24） = core 61 + C2 追加 2 + C3 首批追加 5（audit 3 + 批5-02 export 1 + onboarding 2；tasks 6 条已随搬迁退役）+ C3 续批追加 3（redaction 3；schedule 6 条已随搬迁退役）+ B5 批4 M06 追加 14 + B5 批4b M07 追加 12 + C3 剩余·甲批前段 3（airplane；clients/cases 33 条已随 #124 批1b 退役）+ C3 剩余·甲批尾段 4（support4；skills.custombin4 已随技能域搬迁退役）+ B5 批5 M14 13 + 批6 M08 5 + 批3-01 law 6 + 批5-01 效力判定 2 + 批5-01 期限/费用 6 + 批4-01 client 半端 1 + #122 步3 分派行 1，实录 ${recorded.length}）`, recorded.length === 162);
const coreLines = lines.slice(0, 61);
check('core/sha', `前 61 条有序行 sha256 == 基线 ${BASELINE_SHA256.slice(0, 12)}…（技能域搬迁 D2 四条 core 行退役后重锚，2026-11-25；此前 T08 review 三桩退役重锚 #103）`, shaOf(coreLines) === BASELINE_SHA256, `actual=${shaOf(coreLines)}`);
{
  let firstDiff = -1;
  for (let i = 0; i < Math.max(coreLines.length, BASELINE_LINES.length); i++) {
    if (coreLines[i] !== BASELINE_LINES[i]) { firstDiff = i; break; }
  }
  check('core/list', '前 61 条与基线逐条一致（I-1 逐位不变；workspace/status、learning-iteration、knowledge、codex auth、thread review 与 D2 技能面退役行已注记移除）', firstDiff === -1 && coreLines.length === BASELINE_LINES.length,
    firstDiff >= 0 ? `第 ${firstDiff + 1} 条分歧: got=${JSON.stringify(coreLines[firstDiff])} want=${JSON.stringify(BASELINE_LINES[firstDiff])}` : '');
}
// C2 + C3 追加段（新路由只能追加在 core 之后，I-1）：逐位钉在表尾
const C3_APPEND_TAIL = [
  'POST /v1/juscite.audit.ledger/entries',
  'GET /v1/juscite.audit.ledger/entries',
  'GET /v1/juscite.audit.ledger/verify',
];
const C3_LAW_APPEND_TAIL = [
  'GET /v1/juscite.law.library/mirror',
  'GET /v1/juscite.law.library/documents',
  'GET /v1/juscite.law.library/documents/:id',
];
// 批6（2026-11-19）：M08 残余 5 条（#94 facets/#95 search/#97-98 update 三面）
// I-1 追加在 law-library 模块段尾。
const B6_LAW_APPEND_TAIL = [
  'GET /v1/juscite.law.library/facets',
  'GET /v1/juscite.law.library/search',
  'GET /v1/juscite.law.library/update',
  'POST /v1/juscite.law.library/update/check',
  'POST /v1/juscite.law.library/update/install',
];
// 【日程待办域搬迁退役注记（2026-11-25）：tasks 6 条段（C3 首批 3[POST tasks、
// GET tasks、POST :id/complete] + 批6 M10 残余 3[:id PATCH、:id/due POST、:id
// DELETE；#108 caseList 走既有 GET tasks?caseId= 零新行]，原 [83..88] 位段）随
// M10 juscite.tasks.board 过渡件整体退役——承接=butler DSH 插件 tasks.js
// /api/juscite-butler/tasks*（G2 exact 动词路由，不进 runtime 路由表=本表零行；
// 库文件路径不变=零数据迁移；审计随迁插件域 audit_events 账）。复建保障=git
// 历史；票据=日程待办域搬迁（主-5 小木作搬迁序列）。】
const C3_TASKS_APPEND_TAIL = [];
const C3_ONBOARDING_APPEND_TAIL = [
  'GET /v1/juscite.onboarding.checklist/state',
  'POST /v1/juscite.onboarding.checklist/steps/:stepId/complete',
];
const C3B_APPEND_TAIL = [
  // 【日程待办域搬迁退役注记（2026-11-25）：schedule 6 条段（M09
  // juscite.schedule.board：events POST/GET + :id PATCH/DELETE + :id/remind +
  // deadline，原 [91..96] 位段）随过渡件整体退役——承接=schedule-links DSH
  // 插件 board.js /api/juscite-schedule-links/events*（双面合一条）+
  // /events/update + /events/delete + /events/remind + /deadline（G2 exact
  // 动词路由，不进 runtime 路由表=本表零行；库文件路径不变=零数据迁移；提醒
  // 去重账与 interval 定时器[缺省 off]随迁包内）。复建保障=git 历史。】
  'POST /v1/juscite.redaction.anonymizer/jobs',
  'GET /v1/juscite.redaction.anonymizer/jobs',
  'GET /v1/juscite.redaction.anonymizer/jobs/:id',
];
const B5_M06_APPEND_TAIL = [
  // B5 批4 M06 14 条（追加在 redaction 模块段尾，2026-11-19；#62/#63/#66/#67/
  // #68/#69/#70/#76/#71/#72/#73/#74/#75/#78 依链序）
  'POST /v1/juscite.redaction.anonymizer/sources',
  'GET /v1/juscite.redaction.anonymizer/sources',
  'POST /v1/juscite.redaction.anonymizer/sources/:id/jobs',
  'POST /v1/juscite.redaction.anonymizer/documents/:id/jobs',
  'POST /v1/juscite.redaction.anonymizer/jobs/:id/cancel',
  'POST /v1/juscite.redaction.anonymizer/jobs/:id/finalize',
  'POST /v1/juscite.redaction.anonymizer/jobs/:id/confirm',
  'POST /v1/juscite.redaction.anonymizer/jobs/:id/return-to-review',
  'GET /v1/juscite.redaction.anonymizer/jobs/:id/review',
  'GET /v1/juscite.redaction.anonymizer/jobs/:id/review/page',
  'GET /v1/juscite.redaction.anonymizer/jobs/:id/review/thumbnail',
  'POST /v1/juscite.redaction.anonymizer/jobs/:id/review/save',
  'POST /v1/juscite.redaction.anonymizer/jobs/:id/review/decision',
  'POST /v1/juscite.redaction.anonymizer/derivatives/:id/export',
];
const C3B2_APPEND_TAIL = [
  // C3 续批后段·privacy 4 条（位次不变；表位 [135..138]）
  'POST /v1/juscite.privacy.vault/restore-text',
  'GET /v1/juscite.privacy.vault/maps',
  'GET /v1/juscite.privacy.vault/maps/:id',
  'GET /v1/juscite.privacy.vault/profiles',
];
const B5_B4B_APPEND_TAIL = [
  // B5 批4b M07 12 条（追加在 privacy 模块段尾，2026-11-19；#79/#80/#81/#82/
  // #83/#84/#87/#88/#89/#90/#91/#92 依链序）
  'POST /v1/juscite.privacy.vault/preflight',
  'POST /v1/juscite.privacy.vault/preflight/unlock',
  'POST /v1/juscite.privacy.vault/pending',
  'GET /v1/juscite.privacy.vault/pending',
  'POST /v1/juscite.privacy.vault/pending/:id/resume',
  'DELETE /v1/juscite.privacy.vault/pending/:id',
  'GET /v1/juscite.privacy.vault/rules',
  'POST /v1/juscite.privacy.vault/rules',
  'POST /v1/juscite.privacy.vault/rules/:id/toggle',
  'DELETE /v1/juscite.privacy.vault/rules/:id',
  'POST /v1/juscite.privacy.vault/rules/export',
  'POST /v1/juscite.privacy.vault/rules/import',
];
const JC_APPEND_TAIL = [
  'GET /v1/juscite.mcp.jc/registry',
  'POST /v1/juscite.mcp.jc/tools/:name/invoke',
];
const C3C_APPEND_TAIL = [
  // airplane 3（M21 离线闸）
  'GET /v1/juscite.airplane.gate/state',
  'POST /v1/juscite.airplane.gate/state',
  'POST /v1/juscite.airplane.gate/outbound-check',
  // 【#124 案件域搬迁批1b（2026-11-25）退役注记：clients 5（M03
  // juscite.clients.book）与 cases 28（M01/M02 juscite.cases.registry：CRUD/
  // detail/三域/parties/stages/notes/conflicts + B4 后续 8）原 [141..173] 位段
  // 随模块搬迁整体撤除——承接面=cases DSH 插件 /api/juscite-cases/*（G2 exact
  // 动词路由，不进 runtime 路由表=本表零行）。复建保障=git 历史；票据 #124。】
];// 批5-02（2026-11-21）issue #9 W5：cases 模块段尾（ai-requests 之后）manifest
// 准入子资源 2 条（模块段内追加 → support/skills 段整体后移）。
// 【#124 批1b 退役注记：原批5-02 cases manifest 2 条（原 [172..173] 位段）随
// cases 模块搬迁整体撤除；manifest 承接=插件 /api/juscite-cases/manifest。】
const C3C_REST_TAIL = [
  // support 4（M18 支持与诊断）
  'GET /v1/juscite.support.diagnostics/diagnostics',
  'POST /v1/juscite.support.diagnostics/diagnostics/upload',
  'POST /v1/juscite.support.diagnostics/tickets',
  'GET /v1/juscite.support.diagnostics/tickets',
  // 【技能域搬迁退役注记（2026-11-25）：skills.custombin 4 条段（M13 差异点：
  // 自定义技能+回收站）随 M13 过渡件整体退役——承接=skills DSH 插件
  // /api/juscite-skills-catalog/custombin/*（G2 动词路由形状；磁盘目录
  // <dataDir>/skills/custom 与 /skills/.trash 不变=零数据迁移）。复建保障=git
  // 历史。】
];
const C3D_APPEND_TAIL = [
  // 【#124 案件域搬迁批1a（2026-11-25）退役注记：evidence 8 条（M05
  // juscite.evidence.board：登记/列表/全文写/提取/检索/标记/删除+批3-01 全文
  // 读面；原 [182..189] 位段）随主-5 小木作搬迁整体撤除——模块退役，承接面
  // =cases DSH 插件 /api/juscite-cases/evidence*（G2 exact 动词路由，不进
  // runtime 路由表=本表零行）。复建保障=git 历史；票据 #124。】
  // （历史形态：evidence 7 条 M05 + 批3-01 全文读面 1 条 = 8 条，原断言数组
  // B3_C3D_EVIDENCE8 同批撤除，行清单见 git 历史。）
];
// B5 批5 M14 13（2026-11-19 I-1 追加在 mcp.center 模块段尾；#139+#147 center
// 全量清单 + #140 health + #141 readiness + #142-146 plugins 五通道 +
// #134-138 custom 五通道；import-legacy 字面量段先于 :id 注册，遮蔽守卫）
const B5_M14_APPEND_TAIL = [
  'GET /v1/juscite.mcp.center/center',
  'GET /v1/juscite.mcp.center/health',
  'GET /v1/juscite.mcp.center/readiness',
  'POST /v1/juscite.mcp.center/plugins',
  'POST /v1/juscite.mcp.center/plugins/import-legacy',
  'POST /v1/juscite.mcp.center/plugins/:id/uninstall',
  'POST /v1/juscite.mcp.center/plugins/:id/configure',
  'POST /v1/juscite.mcp.center/plugins/:id/toggle',
  'GET /v1/juscite.mcp.center/custom',
  'POST /v1/juscite.mcp.center/custom',
  'PATCH /v1/juscite.mcp.center/custom/:id',
  'DELETE /v1/juscite.mcp.center/custom/:id',
  'POST /v1/juscite.mcp.center/custom/:id/toggle',
];
// 批3-01（2026-11-20）#3④ 法规/研究域执行面 6 条（I-1 追加在 law-library 模块
// 段尾）：条文全文（articles）+ 沿革（history）+ 研究记录四通道（create/read/
// patch/refine）。工具名注册面（tools/firstparty-tools.ts 24 EXACT 名）零新
// 路由——执行器走既有 face；本段只钉本批新 face。
const B3_LAW_TOOLS_APPEND_TAIL = [
  'GET /v1/juscite.law.library/documents/:id/articles',
  'GET /v1/juscite.law.library/documents/:id/history',
  'POST /v1/juscite.law.library/research-records',
  'GET /v1/juscite.law.library/research-records/:id',
  'PATCH /v1/juscite.law.library/research-records/:id',
  'POST /v1/juscite.law.library/research-records/:id/refine',
];
// 批5-01（2026-11-21）issue #8：M08 效力判定 face 2 条（I-1 追加在 law-library
// 模块段尾——时点效力核对 effectivity + F69 引证闸 citation-gate；M08 #94 具名
// 缺省补位；triage-zcode.md A3 / absorb-lccc.md §五第三期 7 钦定路径）。
const B5A_LAW_EFFECTIVITY_APPEND_TAIL = [
  'GET /v1/juscite.law.library/effectivity',
  'GET /v1/juscite.law.library/citation-gate',
];
// 批4-01（2026-11-21）issue #4 项 1：L2 壳 slots 的 DSH 插件 client 半端出线 1 条
// （I-1 追加在真表尾：core 99 + 全部模块装配段之后——createHttpServer
// return createServer 之前注册，不插任何既有段）。
const B4_CLIENT_BUNDLES_APPEND_TAIL = [
  'GET /v1/dsh/client-bundles',
];
// #122 步3（2026-11-24）验收②：DSH 插件路由真实 HTTP 分派 1 条（I-1 追加在
// 真表尾：client-bundles 之后——serve-entry 接线残项 #21 具名接通；G1/G2 柜台
// 表登记后的真实分派面。method `*` + 末段 `*` catch-all=Router 追加段通配两条
// 纯增量支持；体内 G2 Host 栅栏→G2 connection exact 表→G1 webServer 表→具名
// 404；probe-122-bundled-mount 扩展段做真实命中断言）。
const B122_PLUGIN_API_APPEND_TAIL = [
  '* /v1/dsh/plugin-api/*',
];
// 批5-01（2026-11-21）issue #8：zcode 三件吸收两个新模块段 6 条（I-1 新模块段，
// 追加在 mcp.center 模块段尾之后、真表尾 client-bundles 之前——http-server
// mountDeadlineLawModule → mountLegalCalcModule 装配序实录）。期限规则引擎
// （M09 具名缺口补位：14 JC 槽位+S 前缀补位，冻结态具名拒算；起算事件字段化
// schema=第二层引擎输入）+ 费用利息计算器族（主仓零等价物，BigInt 整数分）。
const B5A_APPEND_TAIL = [
  'GET /v1/juscite.deadline.law/presets',
  'GET /v1/juscite.deadline.law/calendar',
  'POST /v1/juscite.deadline.law/evaluate',
  'POST /v1/juscite.deadline.law/period',
  'GET /v1/juscite.legal.calc/registry',
  'POST /v1/juscite.legal.calc/rpc',
];
// 批5-02（2026-11-21）issue #9 W1：audit 模块段尾（verify 之后）markdown 可
// 验证镜像导出 1 条（模块段内追加 → law 起全部后继段整体后移）。
const B502_AUDIT_EXPORT_APPEND_TAIL = [
  'GET /v1/juscite.audit.ledger/export',
];
// 【#124 案件域搬迁批1a（2026-11-25）退役注记：原批3-01 read_case_material
// 执行面补件 GET /evidence/:id/text 与其所在 evidence 8 条段（B3_C3D_EVIDENCE8
// 数组，原 [182..189] 位段）随模块搬迁整体撤除；read_case_material 工具执行面
// 重锚 cases DSH 插件 GET /api/juscite-cases/evidence/text?evidenceId=（工具
// 名/参数/响应形状零变）。批3-01 段位历史注记（2026-11-20 实录）：模块路由按
// 「模块段内追加」落位（批6 M08/M10 同款先例）；law 6 条插在 law 模块段尾
// [112..117]；evidence 读面插在 evidence 子块尾（DELETE :id 之后），C3D 乙批
// 46→47——段位随 #124 退役整体 −8。】
// 【文书域搬迁退役注记（2026-11-25）：documents 20 条段（M04
// juscite.documents.shelf：CRUD/search/trash 三态/版本三通道/AI 轮次四通道/
// 证据目录三通道）+ 批5-02 delivery-check 1 条（documents 模块段尾，2026-11-21）
// 随主-5 小木作搬迁整段退役——承接=docs DSH 插件 /api/juscite-docs/shelf/*
// （G2 动词路由形状），复建保障=git 历史。】
const B3_C3D_REST = [];
const B3_C3D_REST2 = [
  // chats 1（M11 append 具名拒绝面，M4 红线；setCase = core PATCH threads 薄适配）
  'POST /v1/juscite.chats.bridge/append',
  // 【批6-04（issue #18）退役注记：weixin 5（M15 juscite.weixin.link 状态机，
  // 原在 chats 与 settings 之间 [246..250]）随 E5 圈定砍（issue #7 评论
  // 7046307247，2026-11-21）移除，其段位由 settings 段接替；复建保障=git
  // 历史+跑路版三处在档，微信场景走生态 iLink 插件承接。】
  // settings 13（M16 providers 元数据 + secrets keychain fail-closed）
  'POST /v1/juscite.settings.book/secrets/:name',
  'GET /v1/juscite.settings.book/secrets/:name',
  'GET /v1/juscite.settings.book/secrets',
  'GET /v1/juscite.settings.book/provider',
  'POST /v1/juscite.settings.book/provider',
  'GET /v1/juscite.settings.book/providers/added',
  'POST /v1/juscite.settings.book/providers/added',
  'DELETE /v1/juscite.settings.book/providers/added/:id',
  'GET /v1/juscite.settings.book/providers/custom',
  'POST /v1/juscite.settings.book/providers/custom',
  'PATCH /v1/juscite.settings.book/providers/custom/:id',
  'DELETE /v1/juscite.settings.book/providers/custom/:id',
  'GET /v1/juscite.settings.book/providers/custom/:id/models',
];
check('core/append-tail',
  '追加段逐位在表位（日程待办域搬迁：tasks 6 条段[C3 首批 3+批6 残余 3，原 [83..88]]与 schedule 6 条段[M09，原 [91..96]]随 M10/M09 两过渡件退役（2026-11-25）——tasks 段撤除后 onboarding 起前移 6、schedule 段撤除后 redaction 起再前移 6；此前技能域搬迁：core 段 D2 四行退役（2026-11-25）+ skills.custombin 4 条段退役后，C2 起各段整体前移 4、chats 段起再前移 4；此前文书域搬迁：documents 21 条段退役（2026-11-25）后 chats 段起前移 21；#124 案件域搬迁批1a：evidence 8 条段退役（2026-11-25）；历史平移注记：T08 review 三桩退役（−3，#103）、A04 登录面砍除（−4）、批6-04 退役减行、学习迭代清退（−6）、知识库清退（−20），2026-11-21/24/25）：core 61 起各段位次：[61]=C2 声明面、[62]=C2 裁决面、[63..65]=C3 首批 audit 3、[66]=批5-02 audit export 1（audit 模块段尾，2026-11-21）、[67..69]=law 3、[70..74]=批6 M08 残余 5（law 模块段尾）、[75..80]=批3-01 #3④ law 执行面 6 条（law 模块段内追加，2026-11-20）、[81..82]=批5-01 M08 效力判定 2 条（law 模块段尾，2026-11-21）、【[原 83..88] tasks 6 条段已随日程待办域搬迁退役（2026-11-25），承接=butler DSH 插件 /api/juscite-butler/tasks*】、[83..84]=onboarding 2、【[原 91..96] schedule 6 条段已随日程待办域搬迁退役（2026-11-25），承接=schedule-links DSH 插件 board 承接面】、[85..87]=C3 续批 redaction 3、[88..101]=B5 批4 M06 14 条（redaction 模块段尾）、[102..105]=C3 续批后段 privacy 4 条、[106..117]=B5 批4b M07 12 条（privacy 模块段尾）、[118..119]=mcp.jc 2 条、[120..122]=C3 剩余·甲批前段 3（airplane；clients/cases 33 条已随 #124 批1b 退役）、[123..126]=C3 剩余·甲批尾段 support 4（skills.custombin 4 条已随技能域搬迁退役，2026-11-25，承接=skills DSH 插件 /api/juscite-skills-catalog/custombin/*）、【[原 182..189] evidence 8 条段已随 #124 退役（2026-11-25），承接=cases DSH 插件 /api/juscite-cases/evidence*】【[原 182..202] documents 20 + 批5-02 delivery-check 1 已随文书域搬迁退役（2026-11-25），承接=docs DSH 插件 /api/juscite-docs/shelf/*】、[127]=chats1（E5 weixin5 已退役）→[128..140]=settings13、[141..153]=B5 批5 M14 13 条（mcp.center 模块段尾）、[154..159]=批5-01 期限/费用两新模块段 6 条（mcp.center 段尾后追加，2026-11-21）、[160]=批4-01 DSH client 半端出线 1 条（真表尾，2026-11-21）、[161]=#122 步3 DSH 插件路由分派行 1 条（真表尾，2026-11-24）',
  lines[61] === 'POST /v1/juscite.host.capabilities/capabilities'
    && lines[62] === 'POST /v1/juscite.host.capabilities/calls/:callId'
    && C3_APPEND_TAIL.every((want, i) => lines[63 + i] === want)
    && B502_AUDIT_EXPORT_APPEND_TAIL.every((want, i) => lines[66 + i] === want)
    && C3_LAW_APPEND_TAIL.every((want, i) => lines[67 + i] === want)
    && B6_LAW_APPEND_TAIL.every((want, i) => lines[70 + i] === want)
    && B3_LAW_TOOLS_APPEND_TAIL.every((want, i) => lines[75 + i] === want)
    && B5A_LAW_EFFECTIVITY_APPEND_TAIL.every((want, i) => lines[81 + i] === want)
    && C3_TASKS_APPEND_TAIL.length === 0
    && C3_ONBOARDING_APPEND_TAIL.every((want, i) => lines[83 + i] === want)
    && C3B_APPEND_TAIL.every((want, i) => lines[85 + i] === want)
    && B5_M06_APPEND_TAIL.every((want, i) => lines[88 + i] === want)
    && C3B2_APPEND_TAIL.every((want, i) => lines[102 + i] === want)
    && B5_B4B_APPEND_TAIL.every((want, i) => lines[106 + i] === want)
    && JC_APPEND_TAIL.every((want, i) => lines[118 + i] === want)
    && C3C_APPEND_TAIL.every((want, i) => lines[120 + i] === want)
    && C3C_REST_TAIL.every((want, i) => lines[123 + i] === want)
    && B3_C3D_REST.every((want, i) => lines[127 + i] === want)
    && B3_C3D_REST2.every((want, i) => lines[127 + i] === want)
    && B5_M14_APPEND_TAIL.every((want, i) => lines[141 + i] === want)
    && B5A_APPEND_TAIL.every((want, i) => lines[154 + i] === want)
    && B4_CLIENT_BUNDLES_APPEND_TAIL.every((want, i) => lines[160 + i] === want)
    && B122_PLUGIN_API_APPEND_TAIL.every((want, i) => lines[161 + i] === want),
  `at61=${JSON.stringify(lines[61])} at62=${JSON.stringify(lines[62])} auditExport=${JSON.stringify(lines.slice(66, 67))} lawTail=${JSON.stringify(lines.slice(67, 70))} b6lawTail=${JSON.stringify(lines.slice(70, 75))} b3lawTail=${JSON.stringify(lines.slice(75, 81))} b5aLawTail=${JSON.stringify(lines.slice(81, 83))} onboardTail=${JSON.stringify(lines.slice(83, 85))} c3bTail=${JSON.stringify(lines.slice(85, 88))} b5m06Tail=${JSON.stringify(lines.slice(88, 102))} c3b2Tail=${JSON.stringify(lines.slice(102, 106))} b5b4bTail=${JSON.stringify(lines.slice(106, 118))} jcTail=${JSON.stringify(lines.slice(118, 120))} c3cTail=${JSON.stringify(lines.slice(120, 123))} c3cRestTail=${JSON.stringify(lines.slice(123, 127))} c3dRestHead=${JSON.stringify(lines.slice(127, 129))} b5m14Tail=${JSON.stringify(lines.slice(141, 154))} b5aTail=${JSON.stringify(lines.slice(154, 160))} b4Tail=${JSON.stringify(lines.slice(160, 161))} b122Tail=${JSON.stringify(lines.slice(161, 162))}`);

// ---------------------------------------------------------------------------
// 5) capabilities 基线（stub spawn 起服 + /v1/runtime/info）
// ---------------------------------------------------------------------------
console.log('== 5) capabilities baseline (stub spawn) ==');
{
  // 2026-11-20 编排层门禁第 1 轮 caps/ready 失败归因（25 checks = 28-3，caps/ready
  // 失败即跳过 caps/keys+deep+skills-shape 三查——全探针唯一条件块 :539）：固定
  // 端口 18996（原 probe-b5-c2-knowledge c2-face 端口；该探针随知识库清退退役）
  // 并发/僵尸态碰撞 → serve-entry EADDRINUSE 硬退（serve-entry.ts :636 口径
  // 「busy port must fail loudly」）→ stub 瞬时死。根治 = --port 0（OS 临时
  // 端口，EADDRINUSE 物理不可能），readyLine 回带实际绑定端口（serve-entry
  // address().port），rt.base 就绪后重指；就绪窗口 15s→30s（门禁五件套并发
  // 跑时冷启动负载余量）。
  // 2026-11-24 #98 门禁轮同类归因（同签名 1 FAILED of 25 复发）：DSH 插件池长到
  // 9 包（批7-08/09+#122 步2 起），stub 冷启动就绪实测 10.5s（idle，89 笔柜台
  // 登记）——门禁轮负载（同轮 b2-a4 93s vs 常态 18s ≈5x）下 30s 窗口超时。
  // 就绪窗口 30s→90s=家族既有口径（b2-a4 :94 与 probe-98 :215 同 90s）；挂死
  // stub 免疫（rt.dead 即刻返回，不虚耗窗口），断言面零弱化。
  // 2026-11-25 #109 门禁轮第二次复发（同签名）：Temp 泄漏堆积 17,911 目录致
  // 小文件 I/O 崩塌 15-30x（stage() 拷 knowledge 包 7,574 文件永不达 READY；
  // 已清+rig.mjs 退出兜底钩根治泄漏面 7af47784，清理后 idle 拷贝 10.3s 复位）；
  // 第三轮同签名在干净环境仍现（本探针 103s=b2-a4 92s=两处 90s 预算整段耗尽，
  // stderr 证 boot 健康只是慢）——门禁轮与并行施工/其他票门禁共机互扰是常态，
  // 实测劣化因子 5~75x（tsc 3s→224s 带内）。预算 90s→300s=覆盖 150s 级实劣
  // 再留 2x；绿路径零成本（就绪即返/rt.dead 即返），坏 boot 最多 5 分钟红，
  // 步级 timeout 900s 带内。
  const rt = spawnRt({ port: 0 });
  try {
    const ready = await waitReady(rt, 300000);
    if (ready) {
      try {
        const bound = JSON.parse(ready);
        if (Number.isFinite(bound?.port) && bound.port > 0) rt.base = `http://127.0.0.1:${bound.port}`;
      } catch { /* readyLine 非 JSON 时保持请求端口 base（caps/ready 仍按就绪行判定） */ }
    }
    if (check('caps/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), ready ? rt.base : `dead=${rt.dead} stderr=${rt.stderr.slice(-200)}`)) {
      const info = await req(rt, '/v1/runtime/info');
      const caps = info.json?.capabilities ?? {};
      const keys = Object.keys(caps).sort();
      check('caps/keys', `capabilities 键集 == 8 基线键（knowledge 键随知识库清退移除、auth 键随 A04 登录面砍除移除 #100、review 键随 T08 review 桩退役移除 #103，实测 ${keys.length}）`,
        JSON.stringify(keys) === JSON.stringify([...BASELINE_CAP_KEYS].sort()), keys.join(','));
      const normalized = JSON.parse(JSON.stringify(caps));
      const deterministic = ['web', 'chat', 'tools', 'mcp', 'attachments', 'memory', 'delegation'];
      const diffs = [];
      for (const key of deterministic) {
        if (JSON.stringify(normalized[key]) !== JSON.stringify(BASELINE_CAPS[key])) {
          diffs.push(`${key}: got=${JSON.stringify(normalized[key])?.slice(0, 160)} want=${JSON.stringify(BASELINE_CAPS[key])?.slice(0, 160)}`);
        }
      }
      check('caps/deep', '7 个确定性键 deep-equal 基线（knowledge/auth/review 键分别随知识库清退、A04 登录面砍除与 T08 review 桩退役移除）', diffs.length === 0, diffs.join(' | ').slice(0, 400));
      const s = caps.skills ?? {};
      check('caps/skills-shape', 'skills 键机器相关（目录加载竞态），只验形状：status∈枚举/enabled:boolean/计数:number',
        ['available', 'unavailable', 'disabled'].includes(s.status) && typeof s.enabled === 'boolean'
        && typeof s.available === 'boolean' && Number.isFinite(s.configuredRoots) && Number.isFinite(s.discoveredSkills),
        JSON.stringify(s).slice(0, 200));
    }
  } finally {
    cleanupRt(rt);
  }
}

// ---------------------------------------------------------------------------
// 6) 遮蔽对扫描（v2 §5.1.4 #5）
// ---------------------------------------------------------------------------
console.log('== 6) shadow-pair scan ==');
function shadowPairs(table) {
  const out = [];
  for (let i = 0; i < table.length; i++) {
    for (let j = i + 1; j < table.length; j++) {
      const A = table[i], B = table[j];
      if (A.method !== B.method) continue;
      const sa = A.path.split('/').filter((s) => s.length > 0);
      const sb = B.path.split('/').filter((s) => s.length > 0);
      if (sa.length !== sb.length) continue;
      const compat = sa.every((s, k) => s === sb[k] || s.startsWith(':') || sb[k].startsWith(':'));
      if (!compat) continue;
      const dup = sa.every((s, k) => s === sb[k]);
      const swallow = sa.some((s, k) => s.startsWith(':') && !sb[k].startsWith(':'));
      if (dup || swallow) out.push({ a: `${A.method} ${A.path}`, b: `${B.method} ${B.path}`, kind: dup ? 'duplicate' : 'param-first-shadow' });
    }
  }
  return out;
}
const pairs = shadowPairs(recorded);
check('shadow/none', '全表（core 61 + C2 追加段）遮蔽对 == 0（重复模式 / 前置 param 吞并后置字面量）', pairs.length === 0, JSON.stringify(pairs).slice(0, 300));

// ---------------------------------------------------------------------------
// 7-11) ModuleHost 装配示范：空载过门 + 追加 + 负向 + 逆序 dispose
// ---------------------------------------------------------------------------
console.log('== 7-11) ModuleHost assembly ==');
{
  const { Router } = await imp('server/router.js');
  const { ServiceRegistry, ModuleHost, ModuleHostError } = await imp('host/registry.js');

  const router = new Router();
  // core 98 条按基线序重放（装配宿主的真实动作 = 先 core 后模块）
  for (const line of BASELINE_LINES) {
    const sp = line.indexOf(' ');
    router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
  }
  const services = new ServiceRegistry();
  const fakeStore = { marker: 'core-store-fake' };
  services.provide('store', fakeStore);
  const host = new ModuleHost({ services, router });
  const captured = { config: null, storeSeen: null };

  // §1.4 负向（顺带钉住）：两段名 juscite.selftest 不满足 juscite.<域名>.<名> 三段
  // 命名空间——契约 §6.4 C1-a 的示例名自身违例，本门以 §1.4 规则为准（register 即抛）
  let badNameErr = null;
  try {
    host.register({ name: 'juscite.selftest', apply: () => {} });
  } catch (err) {
    badNameErr = err;
  }
  check('module/name-namespace', "name 'juscite.selftest' → register 即 module_bad_name（§1.4 三段命名空间）",
    badNameErr instanceof ModuleHostError && badNameErr.code === 'module_bad_name', String(badNameErr));

  // 7) 空载模块（零注册）——契约先行示范（§6.4 C1-a「假模块」位，名取 §1.4 合规三段）
  host.register({ name: 'juscite.support.selftest', apply: () => {} });

  // 8) 追加示范模块：1 路由 + 1 工具 + 1 能力 + 1 事件声明 + inject store + Config
  host.register({
    name: 'juscite.support.probe',
    inject: ['store'],
    Config: { type: 'object', properties: { greeting: { type: 'string', default: 'hello' } } },
    apply(ctx, config) {
      captured.config = config;
      captured.storeSeen = ctx.services.store ?? null;
      ctx.routes.register({ method: 'GET', path: '/v1/juscite.support.probe/ping', handler: async () => ({ ok: true, module: 'juscite.support.probe' }) });
      ctx.tools.register({
        name: 'juscite_selftest_ping', description: 'probe tool', inputSchema: { type: 'object' }, policy: 'on-request',
        run: async () => ({ ok: true }),
      });
      ctx.capabilities.register({ id: 'juscite.support.probe.ping', title: 'Probe ping', executor: 'runtime', scope: 'turn', policy: 'auto', state: { status: 'available', enabled: true } });
      ctx.events.register({ kind: 'thread_created', handler: () => {} });
    },
  });

  const report = await host.start({});
  const snapAfterStart = router.snapshot();
  const linesAfterStart = snapAfterStart.map((e) => `${e.method} ${e.path}`);
  check('module/empty+append-start', '空载 + 示范模块 start 无失败', report.failed.length === 0 && report.started.length === 2, JSON.stringify(report));
  check('module/append-position', '模块路由追加在第 62 位（core 61 之后，I-1）',
    linesAfterStart.length === 62 && linesAfterStart[61] === 'GET /v1/juscite.support.probe/ping', `len=${linesAfterStart.length} at62=${linesAfterStart[61]}`);
  check('module/first99-sha', '追加后前 61 条 sha 仍 == 基线（I-1 逐位不变）', shaOf(linesAfterStart.slice(0, 61)) === BASELINE_SHA256);
  check('module/config-default', 'Config default 回填进 apply 第二参（校验器真实运行）', captured.config?.greeting === 'hello', JSON.stringify(captured.config));
  check('module/inject-store', 'inject 声明的 store 注入 = 宿主供给实现', captured.storeSeen === fakeStore);
  const resolved = router.resolve('GET', '/v1/juscite.support.probe/ping');
  const handlerOut = resolved && resolved !== 'method_mismatch' ? await resolved.handler({}, { params: {}, query: new URLSearchParams() }, undefined, undefined) : null;
  check('module/route-resolves', '模块路由 resolve 命中且 handler 可调用', Boolean(resolved) && resolved !== 'method_mismatch' && handlerOut?.ok === true, JSON.stringify(handlerOut));
  check('module/four-faces', '四面簿记可见（1 路由 + 1 工具 + 1 能力 + 1 事件声明）',
    host.toolsOf('juscite.support.probe').length === 1
    && host.capabilitiesOf('juscite.support.probe').length === 1
    && host.eventsOf('juscite.support.probe').length === 1
    && snapAfterStart.length === 62);

  // 9) 负向：前缀规则（I-1）+ Config 缺 required
  const host2 = new ModuleHost({ services, router });
  host2.register({
    name: 'juscite.support.badprefix',
    apply(ctx) {
      ctx.routes.register({ method: 'GET', path: '/v1/someone-else/steal', handler: async () => ({}) });
    },
  });
  const report2 = await host2.start({});
  const snapAfterBad = router.snapshot();
  // 此时示范模块的 ping 路由（第 62 位）仍在位——坏前缀模块不得增删任何条目
  check('module/prefix-negative', '越前缀路由 → module_route_prefix，模块 failed 回滚、路由表长度不变（无新增）',
    report2.failed.length === 1 && report2.failed[0].error.includes('module_route_prefix') && snapAfterBad.length === 62,
    JSON.stringify(report2.failed));
  check('module/prefix-first99-sha', '负向模块回滚后前 61 sha 仍 == 基线（回滚不重排）', shaOf(snapAfterBad.slice(0, 61).map((e) => `${e.method} ${e.path}`)) === BASELINE_SHA256);

  const host3 = new ModuleHost({ services, router });
  host3.register({
    name: 'juscite.support.badconfig',
    Config: { type: 'object', properties: { must: { type: 'string' } }, required: ['must'] },
    apply: () => {},
  });
  const report3 = await host3.start({});
  check('module/config-negative', 'Config 缺 required → module_config_invalid，模块 failed', report3.failed.length === 1 && report3.failed[0].error.includes('module_config_invalid'), JSON.stringify(report3.failed));

  // 10) 负向：未知服务键 + 声明不可用（capability_unavailable 在任何 apply 之前）
  let unknownErr = null;
  try {
    new ModuleHost({ services, router }).register({ name: 'juscite.support.unk', inject: ['nonexistent'], apply: () => {} });
  } catch (err) {
    unknownErr = err;
  }
  // 断言用 name+code duck-typing（真实 ModuleHostError 的 name 由 registry.ts 构造器
  // 钉死，语义等价、对类身份破坏免疫）。输出面全行不得出现「module_unknown_service」
  // 字面量：门禁 runner 按缺陷签名扫描探针 stdout，该码字面量出现在 PASS 行会触发
  // 假阳性（批1-01 门禁四轮同位失败实证；第 4 轮 name/code/instanceof 三输入全真
  // 仍判 FAILED=判定与探针断言解耦）。成功 detail 不回显码值，仅失败时回显实测值。
  const okUnknown = Boolean(unknownErr) && unknownErr.name === 'ModuleHostError' && unknownErr.code === 'module_unknown_service';
  check('module/unknown-service', "inject ['nonexistent'] → register 即拒（§2.2 服务键白名单外）", okUnknown,
    okUnknown ? 'rejected per §2.2 service-key whitelist (name+code verified)' : `unexpected: name=${unknownErr ? unknownErr.name : 'none'} code=${unknownErr ? unknownErr.code : 'none'} instanceof=${unknownErr instanceof ModuleHostError}`);

  let unavailableErr = null;
  let applyRan = false;
  try {
    const host5 = new ModuleHost({ services, router });
    host5.register({ name: 'juscite.support.nodep', inject: ['knowledge'], apply: () => { applyRan = true; } });
    await host5.start({});
  } catch (err) {
    unavailableErr = err;
  }
  check('module/capability-unavailable', '声明未接线服务 → start 前置预检 capability_unavailable（任何 apply 之前整体启动失败）',
    unavailableErr instanceof ModuleHostError && unavailableErr.code === 'capability_unavailable' && applyRan === false,
    String(unavailableErr));

  // 11) 逆序 dispose（I-1：只移除自己，不重排）
  const disposeOrder = host.disposeAll();
  const snapAfterDispose = router.snapshot();
  const linesAfterDispose = snapAfterDispose.map((e) => `${e.method} ${e.path}`);
  check('module/dispose-order', 'disposeAll 退役序 == 注册逆序 [probe, selftest]', JSON.stringify(disposeOrder) === JSON.stringify(['juscite.support.probe', 'juscite.support.selftest']));
  check('module/dispose-removes', 'dispose 后路由表还原为基线 61 条（只移除自己）', linesAfterDispose.length === 61 && linesAfterDispose[61] === undefined);
  check('module/dispose-first99-sha', 'dispose 后前 61 sha 仍 == 基线（不重排，I-1）', shaOf(linesAfterDispose.slice(0, 61)) === BASELINE_SHA256);
  check('module/dispose-bookkeeping', 'dispose 后四面簿记清空', host.toolsOf('juscite.support.probe').length === 0 && host.capabilitiesOf('juscite.support.probe').length === 0 && host.eventsOf('juscite.support.probe').length === 0);
  const statusesById = Object.fromEntries(host.statusesList().map((s) => [s.id, s.status]));
  check('module/statuses', '退役后状态 = disposed×2（started 全链可观测）', statusesById['juscite.support.probe'] === 'disposed' && statusesById['juscite.support.selftest'] === 'disposed', JSON.stringify(statusesById));
}

// 清理临时构建目录
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
console.log(`[cleanup] build dir removed: ${!existsSync(BUILD)}`);

process.exit(finish('probe-host-route-table'));
