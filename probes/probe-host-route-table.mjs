#!/usr/bin/env node
/**
 * probe-host-route-table — C1 路由快照门（docs/module-contract-20261117.md §5 不变量
 * I-1；验收规格 = port-plan-modular-20261117.md §5.1.4 的 C1-a 适配版）。
 *
 * 断言（对照 v2 §5.1.4 七条，本批为 B1 迁核前的适配态）：
 *   1. build     HEAD 源码临时 tsc 构建成功（量测对象永远是 HEAD，不是陈旧 dist；
 *                构建目录在 runtime/ 内以解析 node_modules，跑完即删）；
 *   2. count     路由表总长 == 209 = core 99 + C2 六能力模块 2 条 + C3 首批
 *                业务模块 11 条 + C3 续批 15 条 + C3 剩余·甲批 36 条 + C3
 *                剩余·乙批 46 条追加（createHttpServer 装配实录；模块路由经
 *                ModuleHost startSync 挂载，I-1 追加在 core 之后）；
 *   3. sha       前 99 条 `METHOD path` 有序行 sha256 == 基线常量
 *                BASELINE_SHA256（导出前快照，2026-11-18 实算自 HEAD ef8325a）；
 *   4. list      前 99 条与基线 BASELINE_LINES 逐条一致（漂移时报出第一条分歧）；
 *   4b. append   追加段逐位在表尾：第 100 位 = POST 声明面
 *                /v1/juscite.host.capabilities/capabilities、第 101 位 = POST
 *                裁决面 /v1/juscite.host.capabilities/calls/:callId（C2 批次）；
 *                第 102-112 位 = C3 首批 11 条（audit 3 → law-library 3 →
 *                tasks 3 → onboarding 2，2026-11-18 实录自 HEAD）；
 *                第 113-127 位 = C3 续批 15 条（schedule 6 → redaction 3 →
 *                privacy 4 → mcp.jc 2，2026-11-18 实录自 HEAD 92a2ac0 后）；
 *                第 128-163 位 = C3 剩余·甲批 36 条（airplane 3 → clients 5 →
 *                cases 20 → support 4 → skills.custombin 4，2026-11-18 实录）；
 *                第 164-209 位 = C3 剩余·乙批 46 条（evidence 7 → documents 20 →
 *                chats 1 → weixin 5 → settings 13，2026-11-18 实录）。
 *   5. caps      stub runtime 起服 → /v1/runtime/info.capabilities：键集 == 11 基线键，
 *                10 个确定性键 deep-equal 基线（knowledge.rootDir 归一后）；
 *                skills 形状校验（configuredRoots/discoveredSkills 机器相关 + 目录
 *                加载竞态，深比对必假红——对 v2「12 键 deep-equal」的显式适配，且
 *                实测键数为 11 非契约 §8.2 所记 12）；
 *   6. shadow    同 method 同段数的遮蔽对扫描 == 0（重复模式 / 前置 :param 吞并
 *                后置字面量，first-match-wins 不可达），v2 §5.1.4 #5；
 *   7. module    空载模块（零注册）注册+start 过门禁：快照前 99 sha 不变、总长仍 99；
 *   8. module    追加示范模块（1 路由 + 1 工具 + 1 能力 + 1 事件声明 + inject store +
 *                Config default 回填）：路由落在第 100 位（core 之后追加，I-1），
 *                前 99 sha 不变，resolve 命中新路由，四面簿记可见；
 *   9. negative  前缀规则：无 /v1/<moduleId>/ 前缀的路由 → module_route_prefix，
 *                模块 failed 回滚、路由表还原 99；Config 缺 required → module_config_invalid；
 *   10. negative 声明未知服务键 → register 即 module_unknown_service；
 *               声明未接线服务（knowledge 无供给）→ start 前置预检 capability_unavailable
 *               （在任何 apply 之前整体启动失败，§2.2）；
 *   11. dispose  disposeAll 逆序退役（返回退役序 == 注册逆序），路由移除后快照
 *               仍为基线 99 条（只移除自己、不重排，I-1），四面簿记清空。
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
// 基线常量（导出前快照；实算命令与口径见文件头 #3/#4）
// ---------------------------------------------------------------------------
const BASELINE_SHA256 = 'e02f1384323ab1a82d041a69c257f6044afa364aaa2fbc246e52314897c4788a';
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
  'GET /v1/workspace/status',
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
  'POST /v1/knowledge/sync',
  'GET /v1/knowledge/search',
  'GET /v1/knowledge/agent-sources',
  'GET /v1/knowledge/retrieve',
  'GET /v1/knowledge/diagnostics',
  'GET /v1/knowledge/tree',
  'POST /v1/knowledge/folder',
  'GET /v1/knowledge/file/extract-text',
  'GET /v1/knowledge/file/absolute-path',
  'POST /v1/knowledge/file',
  'GET /v1/knowledge/file',
  'DELETE /v1/knowledge/file',
  'POST /v1/knowledge/move',
  'POST /v1/knowledge/classify',
  'GET /v1/knowledge/:action',
  'POST /v1/knowledge/:action',
  'DELETE /v1/knowledge/:action',
  'GET /v1/knowledge/:action/:sub',
  'POST /v1/knowledge/:action/:sub',
  'DELETE /v1/knowledge/:action/:sub',
  'GET /v1/skills',
  'POST /v1/skills/refresh',
  'POST /v1/skills/install',
  'GET /v1/skills/:id',
  'GET /v1/learning-iteration/status',
  'GET /v1/learning-iteration/list',
  'POST /v1/learning-iteration/queue',
  'POST /v1/learning-iteration/cancel',
  'GET /v1/learning-iteration/:id',
  'POST /v1/learning-iteration/:id/rollback',
  'GET /v1/runtime/tools',
  'GET /v1/runtime/models',
  'GET /v1/runtime/mcp/catalog',
  'POST /v1/runtime/mcp/call',
  'POST /v1/runtime/mcp/refresh',
  'GET /v1/runtime/tool-catalog',
  'POST /v1/runtime/tool-catalog/changed',
  'POST /v1/runtime/delegation/child-run',
  'GET /v1/runtime/delegation/diagnostics',
  'GET /v1/runtime/auth/status',
  'POST /v1/runtime/auth/login',
  'POST /v1/runtime/auth/cancel',
  'POST /v1/runtime/auth/logout',
  'POST /v1/model/generate',
  'GET /v1/threads/:id/review',
  'POST /v1/threads/:id/review',
  'DELETE /v1/threads/:id/review',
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
if (BASELINE_LINES.length !== 99) {
  console.error(`FATAL: BASELINE_LINES must hold 99 routes, got ${BASELINE_LINES.length}`);
  process.exit(1);
}
const shaOf = (lines) => createHash('sha256').update(lines.join('\n'), 'utf8').digest('hex');

// capabilities 基线（stub spawn，2026-11-18 实算；knowledge.rootDir 为 run 相关临时
// 目录，比对前归一；skills 为加载竞态 + 机器相关计数，只验形状——见文件头 #5）
const BASELINE_CAP_KEYS = ['web', 'chat', 'tools', 'mcp', 'skills', 'attachments', 'memory', 'knowledge', 'delegation', 'auth', 'review'];
const BASELINE_CAPS = {
  web: { fetch: { available: false }, search: { available: false } },
  chat: { status: 'available', enabled: true },
  tools: { status: 'available', enabled: true },
  mcp: { status: 'unavailable', enabled: false, available: false, reason: 'no MCP server configured (stub delegate - no opencode kernel)', configuredServers: 0, connectedServers: 0, toolCount: 0, search: { enabled: false, mode: 'auto', active: false, indexedToolCount: 0, advertisedToolCount: 0 } },
  attachments: { status: 'available', enabled: true, available: true, maxImageBytes: 5242880, maxImageDimension: 4096, allowedMimeTypes: ['*/*'], textFallbackMaxBase64Bytes: 524288, textFallbackMaxImageDimension: 1280, textFallbackPreferredMimeType: 'image/webp' },
  memory: { status: 'available', enabled: true, available: true, scopes: ['user', 'workspace', 'project'], maxInjectedRecords: 8 },
  knowledge: { status: 'available', enabled: true, available: true, rootDir: '<dataDir>/knowledge', sourceRoots: 1 },
  delegation: { status: 'available', enabled: true, available: true, maxParallel: 2, maxChildRuns: 8 },
  auth: { status: 'disabled', enabled: false, authMode: 'api_key' },
  review: { status: 'unavailable', enabled: false },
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
check('core/count', `路由表总长 == 209（core 99 + C2 追加 2 + C3 首批追加 11 + C3 续批追加 15 + C3 剩余·甲批追加 36 + C3 剩余·乙批追加 46，实录 ${recorded.length}）`, recorded.length === 209);
const coreLines = lines.slice(0, 99);
check('core/sha', `前 99 条有序行 sha256 == 基线 ${BASELINE_SHA256.slice(0, 12)}…`, shaOf(coreLines) === BASELINE_SHA256, `actual=${shaOf(coreLines)}`);
{
  let firstDiff = -1;
  for (let i = 0; i < Math.max(coreLines.length, BASELINE_LINES.length); i++) {
    if (coreLines[i] !== BASELINE_LINES[i]) { firstDiff = i; break; }
  }
  check('core/list', '前 99 条与基线逐条一致（I-1 逐位不变）', firstDiff === -1 && coreLines.length === BASELINE_LINES.length,
    firstDiff >= 0 ? `第 ${firstDiff + 1} 条分歧: got=${JSON.stringify(coreLines[firstDiff])} want=${JSON.stringify(BASELINE_LINES[firstDiff])}` : '');
}
// C2 + C3 追加段（新路由只能追加在 core 之后，I-1）：逐位钉在表尾
const C3_APPEND_TAIL = [
  'POST /v1/juscite.audit.ledger/entries',
  'GET /v1/juscite.audit.ledger/entries',
  'GET /v1/juscite.audit.ledger/verify',
  'GET /v1/juscite.law.library/mirror',
  'GET /v1/juscite.law.library/documents',
  'GET /v1/juscite.law.library/documents/:id',
  'POST /v1/juscite.tasks.board/tasks',
  'GET /v1/juscite.tasks.board/tasks',
  'POST /v1/juscite.tasks.board/tasks/:id/complete',
  'GET /v1/juscite.onboarding.checklist/state',
  'POST /v1/juscite.onboarding.checklist/steps/:stepId/complete',
];
const C3B_APPEND_TAIL = [
  'POST /v1/juscite.schedule.board/events',
  'GET /v1/juscite.schedule.board/events',
  'PATCH /v1/juscite.schedule.board/events/:id',
  'DELETE /v1/juscite.schedule.board/events/:id',
  'POST /v1/juscite.schedule.board/events/:id/remind',
  'GET /v1/juscite.schedule.board/deadline',
  'POST /v1/juscite.redaction.anonymizer/jobs',
  'GET /v1/juscite.redaction.anonymizer/jobs',
  'GET /v1/juscite.redaction.anonymizer/jobs/:id',
  'POST /v1/juscite.privacy.vault/restore-text',
  'GET /v1/juscite.privacy.vault/maps',
  'GET /v1/juscite.privacy.vault/maps/:id',
  'GET /v1/juscite.privacy.vault/profiles',
  'GET /v1/juscite.mcp.jc/registry',
  'POST /v1/juscite.mcp.jc/tools/:name/invoke',
];
const C3C_APPEND_TAIL = [
  // airplane 3（M21 离线闸）
  'GET /v1/juscite.airplane.gate/state',
  'POST /v1/juscite.airplane.gate/state',
  'POST /v1/juscite.airplane.gate/outbound-check',
  // clients 5（M03 客户档案）
  'POST /v1/juscite.clients.book/clients',
  'GET /v1/juscite.clients.book/clients',
  'PATCH /v1/juscite.clients.book/clients/:id',
  'DELETE /v1/juscite.clients.book/clients/:id',
  'GET /v1/juscite.clients.book/clients/:id/cases',
  // cases 20（M01 案件主档 + M02 子资源；search 字面量在 :id 之前）
  'POST /v1/juscite.cases.registry/cases',
  'GET /v1/juscite.cases.registry/cases',
  'GET /v1/juscite.cases.registry/cases/search',
  'GET /v1/juscite.cases.registry/cases/:id',
  'PATCH /v1/juscite.cases.registry/cases/:id',
  'DELETE /v1/juscite.cases.registry/cases/:id',
  'GET /v1/juscite.cases.registry/cases/:id/detail',
  'PATCH /v1/juscite.cases.registry/cases/:id/summary',
  'PATCH /v1/juscite.cases.registry/cases/:id/strategies',
  'PATCH /v1/juscite.cases.registry/cases/:id/risk',
  'POST /v1/juscite.cases.registry/cases/:id/parties',
  'GET /v1/juscite.cases.registry/cases/:id/parties',
  'DELETE /v1/juscite.cases.registry/cases/:id/parties/:partyId',
  'POST /v1/juscite.cases.registry/cases/:id/stages',
  'POST /v1/juscite.cases.registry/cases/:id/stages/:stageId/complete',
  'PATCH /v1/juscite.cases.registry/cases/:id/stages/:stageId/date',
  'POST /v1/juscite.cases.registry/cases/:id/notes',
  'POST /v1/juscite.cases.registry/conflicts',
  'GET /v1/juscite.cases.registry/conflicts',
  'POST /v1/juscite.cases.registry/conflicts/:id/resolve',
  // support 4（M18 支持与诊断）
  'GET /v1/juscite.support.diagnostics/diagnostics',
  'POST /v1/juscite.support.diagnostics/diagnostics/upload',
  'POST /v1/juscite.support.diagnostics/tickets',
  'GET /v1/juscite.support.diagnostics/tickets',
  // skills.custombin 4（M13 差异点：自定义技能 + 回收站）
  'POST /v1/juscite.skills.custombin/skills',
  'GET /v1/juscite.skills.custombin/skills',
  'DELETE /v1/juscite.skills.custombin/skills/:id',
  'POST /v1/juscite.skills.custombin/skills/:id/restore',
];
const C3D_APPEND_TAIL = [
  // evidence 7（M05 证据与文件工作区；search 字面量在 :id/tag 之前不适用——
  // 本段字面量 search 落在 :id/text 与 :id/tag 之间，装配序实录）
  'POST /v1/juscite.evidence.board/evidence',
  'GET /v1/juscite.evidence.board/evidence',
  'POST /v1/juscite.evidence.board/evidence/:id/text',
  'POST /v1/juscite.evidence.board/evidence/:id/extract',
  'GET /v1/juscite.evidence.board/evidence/search',
  'POST /v1/juscite.evidence.board/evidence/:id/tag',
  'DELETE /v1/juscite.evidence.board/evidence/:id',
  // documents 20（M04 文书与证据目录；search/trash 字面量在 :id 之前）
  'POST /v1/juscite.documents.shelf/documents',
  'GET /v1/juscite.documents.shelf/documents',
  'GET /v1/juscite.documents.shelf/documents/search',
  'GET /v1/juscite.documents.shelf/documents/trash',
  'GET /v1/juscite.documents.shelf/documents/:id',
  'PATCH /v1/juscite.documents.shelf/documents/:id',
  'POST /v1/juscite.documents.shelf/documents/:id/content',
  'DELETE /v1/juscite.documents.shelf/documents/:id',
  'POST /v1/juscite.documents.shelf/documents/:id/restore',
  'POST /v1/juscite.documents.shelf/documents/:id/purge',
  'GET /v1/juscite.documents.shelf/documents/:id/versions',
  'POST /v1/juscite.documents.shelf/documents/:id/versions',
  'POST /v1/juscite.documents.shelf/documents/:id/versions/:versionId/rollback',
  'GET /v1/juscite.documents.shelf/documents/:id/ai-turns',
  'POST /v1/juscite.documents.shelf/documents/:id/ai-turns',
  'POST /v1/juscite.documents.shelf/documents/:id/ai-turns/:turnId/apply',
  'DELETE /v1/juscite.documents.shelf/documents/:id/ai-turns/:turnId',
  'POST /v1/juscite.documents.shelf/evidence-catalogs',
  'GET /v1/juscite.documents.shelf/evidence-catalogs',
  'GET /v1/juscite.documents.shelf/evidence-catalogs/:id',
  // chats 1（M11 append 具名拒绝面，M4 红线；setCase = core PATCH threads 薄适配）
  'POST /v1/juscite.chats.bridge/append',
  // weixin 5（M15 状态机；iLink transport 缺省 fail-closed）
  'GET /v1/juscite.weixin.link/link/status',
  'POST /v1/juscite.weixin.link/link/login/start',
  'POST /v1/juscite.weixin.link/link/login/verify',
  'POST /v1/juscite.weixin.link/link/disconnect',
  'POST /v1/juscite.weixin.link/link/poll',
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
  '追加段逐位在表尾：[99]=C2 声明面、[100]=C2 裁决面、[101..111]=C3 首批 11 条（audit3→law3→tasks3→onboarding2）、[112..126]=C3 续批 15 条（schedule6→redaction3→privacy4→jc2）、[127..162]=C3 剩余·甲批 36 条（airplane3→clients5→cases20→support4→skills.custombin4）、[163..208]=C3 剩余·乙批 46 条（evidence7→documents20→chats1→weixin5→settings13）',
  lines[99] === 'POST /v1/juscite.host.capabilities/capabilities'
    && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId'
    && C3_APPEND_TAIL.every((want, i) => lines[101 + i] === want)
    && C3B_APPEND_TAIL.every((want, i) => lines[112 + i] === want)
    && C3C_APPEND_TAIL.every((want, i) => lines[127 + i] === want)
    && C3D_APPEND_TAIL.every((want, i) => lines[163 + i] === want),
  `at99=${JSON.stringify(lines[99])} at100=${JSON.stringify(lines[100])} c3Tail=${JSON.stringify(lines.slice(101, 112))} c3bTail=${JSON.stringify(lines.slice(112, 127))} c3cTail=${JSON.stringify(lines.slice(127, 163))} c3dTail=${JSON.stringify(lines.slice(163, 209))}`);

// ---------------------------------------------------------------------------
// 5) capabilities 基线（stub spawn 起服 + /v1/runtime/info）
// ---------------------------------------------------------------------------
console.log('== 5) capabilities baseline (stub spawn) ==');
{
  const rt = spawnRt({ port: 18996 });
  try {
    const ready = await waitReady(rt, 15000);
    if (check('caps/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), rt.stderr.slice(-200))) {
      const info = await req(rt, '/v1/runtime/info');
      const caps = info.json?.capabilities ?? {};
      const keys = Object.keys(caps).sort();
      check('caps/keys', `capabilities 键集 == 11 基线键（实测 ${keys.length}）`,
        JSON.stringify(keys) === JSON.stringify([...BASELINE_CAP_KEYS].sort()), keys.join(','));
      // knowledge.rootDir 归一（临时 dataDir run 相关）：前缀替换为 <dataDir> 标记
      const normalized = JSON.parse(JSON.stringify(caps));
      if (normalized.knowledge && typeof normalized.knowledge.rootDir === 'string') {
        normalized.knowledge.rootDir = normalized.knowledge.rootDir.startsWith(rt.dataDir)
          ? '<dataDir>/' + normalized.knowledge.rootDir.slice(rt.dataDir.length).replace(/^[\\/]/, '')
          : `<unexpected:${normalized.knowledge.rootDir}>`;
      }
      const deterministic = ['web', 'chat', 'tools', 'mcp', 'attachments', 'memory', 'knowledge', 'delegation', 'auth', 'review'];
      const diffs = [];
      for (const key of deterministic) {
        if (JSON.stringify(normalized[key]) !== JSON.stringify(BASELINE_CAPS[key])) {
          diffs.push(`${key}: got=${JSON.stringify(normalized[key])?.slice(0, 160)} want=${JSON.stringify(BASELINE_CAPS[key])?.slice(0, 160)}`);
        }
      }
      check('caps/deep', '10 个确定性键 deep-equal 基线（knowledge.rootDir 归一后）', diffs.length === 0, diffs.join(' | ').slice(0, 400));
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
check('shadow/none', '全表（core 99 + C2 追加段）遮蔽对 == 0（重复模式 / 前置 param 吞并后置字面量）', pairs.length === 0, JSON.stringify(pairs).slice(0, 300));

// ---------------------------------------------------------------------------
// 7-11) ModuleHost 装配示范：空载过门 + 追加 + 负向 + 逆序 dispose
// ---------------------------------------------------------------------------
console.log('== 7-11) ModuleHost assembly ==');
{
  const { Router } = await imp('server/router.js');
  const { ServiceRegistry, ModuleHost, ModuleHostError } = await imp('host/registry.js');

  const router = new Router();
  // core 99 条按基线序重放（装配宿主的真实动作 = 先 core 后模块）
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
  check('module/append-position', '模块路由追加在第 100 位（core 之后，I-1）',
    linesAfterStart.length === 100 && linesAfterStart[99] === 'GET /v1/juscite.support.probe/ping', `len=${linesAfterStart.length} at100=${linesAfterStart[99]}`);
  check('module/first99-sha', '追加后前 99 条 sha 仍 == 基线（I-1 逐位不变）', shaOf(linesAfterStart.slice(0, 99)) === BASELINE_SHA256);
  check('module/config-default', 'Config default 回填进 apply 第二参（校验器真实运行）', captured.config?.greeting === 'hello', JSON.stringify(captured.config));
  check('module/inject-store', 'inject 声明的 store 注入 = 宿主供给实现', captured.storeSeen === fakeStore);
  const resolved = router.resolve('GET', '/v1/juscite.support.probe/ping');
  const handlerOut = resolved && resolved !== 'method_mismatch' ? await resolved.handler({}, { params: {}, query: new URLSearchParams() }, undefined, undefined) : null;
  check('module/route-resolves', '模块路由 resolve 命中且 handler 可调用', Boolean(resolved) && resolved !== 'method_mismatch' && handlerOut?.ok === true, JSON.stringify(handlerOut));
  check('module/four-faces', '四面簿记可见（1 路由 + 1 工具 + 1 能力 + 1 事件声明）',
    host.toolsOf('juscite.support.probe').length === 1
    && host.capabilitiesOf('juscite.support.probe').length === 1
    && host.eventsOf('juscite.support.probe').length === 1
    && snapAfterStart.length === 100);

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
  // 此时示范模块的 ping 路由（第 100 位）仍在位——坏前缀模块不得增删任何条目
  check('module/prefix-negative', '越前缀路由 → module_route_prefix，模块 failed 回滚、路由表长度不变（无新增）',
    report2.failed.length === 1 && report2.failed[0].error.includes('module_route_prefix') && snapAfterBad.length === 100,
    JSON.stringify(report2.failed));
  check('module/prefix-first99-sha', '负向模块回滚后前 99 sha 仍 == 基线（回滚不重排）', shaOf(snapAfterBad.slice(0, 99).map((e) => `${e.method} ${e.path}`)) === BASELINE_SHA256);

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
  check('module/unknown-service', "inject ['nonexistent'] → register 即 module_unknown_service", unknownErr instanceof ModuleHostError && unknownErr.code === 'module_unknown_service', String(unknownErr));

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
  check('module/dispose-removes', 'dispose 后路由表还原为基线 99 条（只移除自己）', linesAfterDispose.length === 99 && linesAfterDispose[99] === undefined);
  check('module/dispose-first99-sha', 'dispose 后前 99 sha 仍 == 基线（不重排，I-1）', shaOf(linesAfterDispose.slice(0, 99)) === BASELINE_SHA256);
  check('module/dispose-bookkeeping', 'dispose 后四面簿记清空', host.toolsOf('juscite.support.probe').length === 0 && host.capabilitiesOf('juscite.support.probe').length === 0 && host.eventsOf('juscite.support.probe').length === 0);
  const statusesById = Object.fromEntries(host.statusesList().map((s) => [s.id, s.status]));
  check('module/statuses', '退役后状态 = disposed×2（started 全链可观测）', statusesById['juscite.support.probe'] === 'disposed' && statusesById['juscite.support.selftest'] === 'disposed', JSON.stringify(statusesById));
}

// 清理临时构建目录
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
console.log(`[cleanup] build dir removed: ${!existsSync(BUILD)}`);

process.exit(finish('probe-host-route-table'));
