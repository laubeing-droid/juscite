#!/usr/bin/env node
/**
 * probe-c3-redaction — C3 续批 M06 脱敏（juscite.redaction.anonymizer）落地门。
 * 设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M06 + §5.7 **强适配**
 * legal-cn-anonymizer 公开入口（deidentify=CLI scrub；检测/替换引擎不重写）。
 *
 * 断言：
 *   1. build        HEAD 临时 tsc 构建；
 *   2. mount        core 99 + C2 2 + redaction 17（C3 3 + B5 批4 14，2026-11-19）
 *                   = 118；17 条逐位追加（I-1，本探针只钉前 3 条位次）；
 *                   前 99 sha == 基线；
 *   3. failclosed   无 packageRoot 装配 → capability unavailable + 面 503
 *                   （模块照常启动，fail-closed）；
 *   4. scrub        POST jobs（合成文本，含结构化 PII）→ done；sanitizedText
 *                   含假名 token 且不含原值；map/report 句柄落 vault（anonymizer
 *                   进程直写）；DB 与台账不含原文（字节级扫描）；
 *   5. ledger       GET jobs 无 sanitizedText 字段；GET jobs/:id 含产物；
 *                   非法 policy/空 text → validation_error；
 *   6. dispose      disposeModule 后路由表还原 101；
 *   7. spawn        stub runtime HTTP 全链（JUSCITE_ANONYMIZER_ROOT 聚合）：
 *                   POST jobs → 200 done，句柄文件在位。
 *
 * 用法：node probes/probe-c3-redaction.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

// 本机公开面锚（2026-11-18 实测）：anonymizer 仓根 + Python 启动器
const ANONYMIZER_ROOT = process.env.JUSCITE_PROBE_ANONYMIZER_ROOT ?? ''; // 业主裁定 2026-11-18：外部仓实测默认关闭（显式设 JUSCITE_PROBE_ANONYMIZER_ROOT 才碰仓）
const EXTERNAL_LIVE = ANONYMIZER_ROOT.length > 0;
if (!EXTERNAL_LIVE) console.log('[skip] 外部仓实测段（4-5/7）关闭：不设 JUSCITE_PROBE_ANONYMIZER_ROOT 就不碰业主仓');
const PY_LAUNCHER = process.platform === 'win32' ? 'py -3' : 'python3';
// 合成材料探针邮箱（issue #10 修正：原声明在第 4 段 if 块内，第 7 段第二 if 块
// 引用即 ReferenceError——真仓段 7 自诞生即不可达；提升到模块顶层）
const SECRET_EMAIL = 'bingqi-claimer@example.invalid';

const BASELINE_SHA256 = 'e02f1384323ab1a82d041a69c257f6044afa364aaa2fbc246e52314897c4788a';
const BASELINE_LINES = [
  'GET /v1/runtime/info', 'GET /v1/threads', 'POST /v1/threads', 'GET /v1/threads/:id', 'PATCH /v1/threads/:id',
  'DELETE /v1/threads/:id', 'POST /v1/threads/:id/turns', 'GET /v1/threads/:id/turns/:turnId',
  'POST /v1/threads/:id/turns/:turnId/interrupt', 'POST /v1/threads/:id/turns/:turnId/steer', 'GET /v1/usage',
  'GET /v1/workspace/status', 'POST /v1/threads/:id/fork', 'GET /v1/threads/:id/goal', 'POST /v1/threads/:id/goal',
  'DELETE /v1/threads/:id/goal', 'GET /v1/threads/:id/todos', 'POST /v1/threads/:id/todos',
  'DELETE /v1/threads/:id/todos', 'POST /v1/threads/:id/compact', 'POST /v1/sessions/:id/resume-thread',
  'GET /v1/runtime/gui-tool-context', 'POST /v1/runtime/office-fallback/mark', 'POST /v1/runtime/office-fallback/consume',
  'GET /v1/runtime/office-fallback/status', 'POST /v1/runtime/approvals/ask', 'POST /v1/runtime/tool-updates',
  'POST /v1/approvals/:id', 'POST /v1/user-inputs/:id', 'POST /v1/user-input/:id', 'POST /v1/runtime/user-inputs/ask',
  'GET /v1/attachments', 'POST /v1/attachments', 'POST /v1/attachments/from-file', 'GET /v1/attachments/diagnostics',
  'GET /v1/attachments/:id', 'GET /v1/attachments/:id/content', 'GET /v1/memory', 'POST /v1/memory',
  'GET /v1/memory/diagnostics', 'PATCH /v1/memory/:id', 'DELETE /v1/memory/:id', 'POST /v1/knowledge/sync',
  'GET /v1/knowledge/search', 'GET /v1/knowledge/agent-sources', 'GET /v1/knowledge/retrieve',
  'GET /v1/knowledge/diagnostics', 'GET /v1/knowledge/tree', 'POST /v1/knowledge/folder',
  'GET /v1/knowledge/file/extract-text', 'GET /v1/knowledge/file/absolute-path', 'POST /v1/knowledge/file',
  'GET /v1/knowledge/file', 'DELETE /v1/knowledge/file', 'POST /v1/knowledge/move', 'POST /v1/knowledge/classify',
  'GET /v1/knowledge/:action', 'POST /v1/knowledge/:action', 'DELETE /v1/knowledge/:action',
  'GET /v1/knowledge/:action/:sub', 'POST /v1/knowledge/:action/:sub', 'DELETE /v1/knowledge/:action/:sub',
  'GET /v1/skills', 'POST /v1/skills/refresh', 'POST /v1/skills/install', 'GET /v1/skills/:id',
  'GET /v1/learning-iteration/status', 'GET /v1/learning-iteration/list', 'POST /v1/learning-iteration/queue',
  'POST /v1/learning-iteration/cancel', 'GET /v1/learning-iteration/:id', 'POST /v1/learning-iteration/:id/rollback',
  'GET /v1/runtime/tools', 'GET /v1/runtime/models', 'GET /v1/runtime/mcp/catalog', 'POST /v1/runtime/mcp/call',
  'POST /v1/runtime/mcp/refresh', 'GET /v1/runtime/tool-catalog', 'POST /v1/runtime/tool-catalog/changed',
  'POST /v1/runtime/delegation/child-run', 'GET /v1/runtime/delegation/diagnostics', 'GET /v1/runtime/auth/status',
  'POST /v1/runtime/auth/login', 'POST /v1/runtime/auth/cancel', 'POST /v1/runtime/auth/logout',
  'POST /v1/model/generate', 'GET /v1/threads/:id/review', 'POST /v1/threads/:id/review',
  'DELETE /v1/threads/:id/review', 'GET /data-compliance/environment', 'POST /data-compliance/tasks',
  'GET /data-compliance/tasks', 'GET /data-compliance/tasks/:id', 'DELETE /data-compliance/tasks/:id',
  'GET /data-compliance/tasks/:id/progress', 'GET /data-compliance/tasks/:id/files/:fileKey',
  'GET /data-compliance/tasks/:id/input', 'GET /v1/runtime/data-compliance/tasks/:id', 'POST /v1/runtime/compress-context',
];
if (BASELINE_LINES.length !== 99) { console.error('FATAL: baseline must be 99'); process.exit(1); }
const shaOf = (ls) => createHash('sha256').update(ls.join('\n'), 'utf8').digest('hex');

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-c3-redaction-${process.pid}`);
const builtOk = (() => {
  if (!existsSync(TSC)) return false;
  const r = spawnSync(process.execPath, [TSC, '-p', join(RT, 'tsconfig.json'), '--outDir', BUILD], {
    cwd: RT, encoding: 'utf8', timeout: 300000,
  });
  if (r.status !== 0) { console.error(r.stderr?.slice(0, 1500)); return false; }
  return true;
})();
if (!check('build/fresh', 'HEAD 源码临时 tsc 构建成功（exit 0）', builtOk, TSC)) {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-c3-redaction'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { REDACTION_MODULE_NAME, mountRedactionAnonymizerModule } = await imp('modules/redaction-anonymizer.js');

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-redaction-'));
const redactionDb = join(dataDir, 'modules', `${REDACTION_MODULE_NAME}.db`);
const vaultDir = join(dataDir, 'modules', 'juscite.vault');
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});

const call = async (method, path, body) => {
  const resolved = router.resolve(method, path.split('?')[0]);
  if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
  try {
    return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
  } catch (err) {
    return { thrown: true, ...err };
  }
};

// ---------------------------------------------------------------------------
// 3) fail-closed：无 packageRoot
// ---------------------------------------------------------------------------
console.log('== 3) fail-closed without packageRoot ==');
{
  const bare = mountRedactionAnonymizerModule(router, { dbPath: join(dataDir, 'modules', 'redaction-bare.db'), vaultDir });
  const denied = await call('POST', '/v1/juscite.redaction.anonymizer/jobs', { text: 'x' });
  check('failclosed/503', '无 packageRoot → 面 503 capability_unavailable（模块照常启动，fail-closed）',
    denied?.code === 'capability_unavailable' && denied?.status === 503, JSON.stringify({ code: denied?.code, status: denied?.status }));
  bare.host.disposeModule(REDACTION_MODULE_NAME);
}

// ---------------------------------------------------------------------------
// 2) mount（配齐 packageRoot）
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
const REDACTION_ROUTES = [
  'POST /v1/juscite.redaction.anonymizer/jobs',
  'GET /v1/juscite.redaction.anonymizer/jobs',
  'GET /v1/juscite.redaction.anonymizer/jobs/:id',
];
const mounted = mountRedactionAnonymizerModule(router, {
  dbPath: redactionDb, vaultDir, packageRoot: ANONYMIZER_ROOT, pythonLauncher: PY_LAUNCHER,
});
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 118（core 99 + C2 2 + redaction 17：C3 3 + B5 批4 14）', lines.length === 118, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  check('mount/tail-pos', 'redaction 3 条逐位追加在 C2 之后：[101..103]', REDACTION_ROUTES.every((want, i) => lines[101 + i] === want),
    JSON.stringify(lines.slice(101, 104)));
}

// ---------------------------------------------------------------------------
// 4) scrub：合成材料全链（仅结构化 PII——regex 离线层口径）
// ---------------------------------------------------------------------------
if (EXTERNAL_LIVE) {
console.log('== 4) scrub via public CLI ==');
let jobA = null;
{
  const text = `委托代理合同归档：联系人邮箱 ${SECRET_EMAIL}，请按卷宗编号存放。`;
  const job = await call('POST', '/v1/juscite.redaction.anonymizer/jobs', { text });
  jobA = job;
  check('scrub/done', 'POST jobs → status=done（regex 离线层；台账摘要返回句柄）', job?.status === 'done' && typeof job?.mapHandle === 'string', JSON.stringify(job).slice(0, 220));
  const jobDetail = await call('GET', `/v1/juscite.redaction.anonymizer/jobs/${job?.id}`, undefined);
  check('scrub/tokenized', 'GET jobs/:id 产物：sanitizedText 含假名 token（EMAIL_）且不含原值', typeof jobDetail?.sanitizedText === 'string' && /EMAIL_\d+/.test(jobDetail.sanitizedText) && !jobDetail.sanitizedText.includes(SECRET_EMAIL), JSON.stringify(jobDetail?.sanitizedText ?? null).slice(0, 160));
  check('scrub/map-handle', 'mapHandle = <jobId>.map.json 且 vault 内文件在位（anonymizer 进程直写）',
    job?.mapHandle === `${job?.id}.map.json` && existsSync(join(vaultDir, job?.mapHandle ?? 'nope')), `${job?.mapHandle}`);
  check('scrub/report-handle', 'reportHandle = <jobId>.report.md 且 vault 内文件在位',
    job?.reportHandle === `${job?.id}.report.md` && existsSync(join(vaultDir, job?.reportHandle ?? 'nope')), `${job?.reportHandle}`);
  const dbBytes = readFileSync(redactionDb);
  check('scrub/no-original-in-db', '原文零落仓（模块 DB 字节级扫描无原值）', !dbBytes.includes(Buffer.from(SECRET_EMAIL, 'utf8')), 'scan ok');
  const mapBytes = readFileSync(join(vaultDir, job?.mapHandle ?? 'nope'));
  check('scrub/map-holds-surface', '身份映射留 anonymizer 侧（map 文件含 surface——本仓代码零读取，仅进程内回填用）',
    mapBytes.includes(Buffer.from(SECRET_EMAIL, 'utf8')), 'map side ok');

  const badPolicy = await call('POST', '/v1/juscite.redaction.anonymizer/jobs', { text: 'x', policy: 'nuclear' });
  const emptyText = await call('POST', '/v1/juscite.redaction.anonymizer/jobs', { text: '' });
  const noText = await call('POST', '/v1/juscite.redaction.anonymizer/jobs', {});
  check('scrub/bad-inputs', '非法 policy / 空 text / 缺 text → validation_error',
    badPolicy?.code === 'validation_error' && emptyText?.code === 'validation_error' && noText?.code === 'validation_error',
    JSON.stringify({ badPolicy: badPolicy?.code, emptyText: emptyText?.code, noText: noText?.code }));
}

// ---------------------------------------------------------------------------
// 5) ledger
// ---------------------------------------------------------------------------
console.log('== 5) ledger ==');
{
  const list = await call('GET', '/v1/juscite.redaction.anonymizer/jobs', undefined);
  check('ledger/list-no-text', 'GET jobs 台账不含 sanitizedText 字段（句柄与状态即可）',
    Array.isArray(list?.jobs) && list.jobs.length >= 1 && list.jobs.every((j) => !('sanitizedText' in j)), JSON.stringify(list).slice(0, 200));
  const one = await call('GET', `/v1/juscite.redaction.anonymizer/jobs/${jobA?.id}`, undefined);
  check('ledger/detail', 'GET jobs/:id 含产物与句柄', one?.id === jobA?.id && typeof one?.sanitizedText === 'string' && one?.mapHandle === jobA?.mapHandle, JSON.stringify(one).slice(0, 200));
  const missing = await call('GET', '/v1/juscite.redaction.anonymizer/jobs/job_nope', undefined);
  check('ledger/notfound', 'unknown job → not_found(404)', missing?.code === 'not_found' && missing?.status === 404, JSON.stringify({ code: missing?.code }));
}

// ---------------------------------------------------------------------------
// 6) dispose
// ---------------------------------------------------------------------------
}
console.log('== 6) dispose ==');
{
  mounted.host.disposeModule(REDACTION_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule 后路由表还原 101（C2 保留，只移除自己）',
    lines.length === 101 && lines[99] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `len=${lines.length}`);
  check('dispose/status', '模块状态 = disposed', mounted.host.statusesList().find((s) => s.id === REDACTION_MODULE_NAME)?.status === 'disposed');
}

// ---------------------------------------------------------------------------
// 7) spawn：stub runtime HTTP 全链
// ---------------------------------------------------------------------------
if (EXTERNAL_LIVE) {
console.log('== 7) spawn: HTTP full chain (HEAD build serve-entry) ==');
const spawnHeadRt = ({ port, extraEnv = {} }) => {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-red-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', String(port), '--data-dir', dir], {
    env: {
      ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub',
      JUSCITE_ANONYMIZER_ROOT: ANONYMIZER_ROOT, JUSCITE_PYTHON_LAUNCHER: PY_LAUNCHER, ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: `http://127.0.0.1:${port}`, token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  return rt;
};
{
  const rt = spawnHeadRt({ port: 18994 });
  try {
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), rt.stderr.slice(-200))) {
      const post = await req(rt, '/v1/juscite.redaction.anonymizer/jobs', { method: 'POST', body: { text: `举证材料联系邮箱 ${SECRET_EMAIL}（合成探针材料）。` } });
      check('spawn/scrub-200', 'HTTP POST jobs → 200 done（env 聚合 JUSCITE_ANONYMIZER_ROOT 生效）',
        post.status === 200 && post.json?.status === 'done' && typeof post.json?.mapHandle === 'string', `${post.status} ${JSON.stringify(post.json).slice(0, 200)}`);
      const detail = await req(rt, `/v1/juscite.redaction.anonymizer/jobs/${post.json?.id}`);
      check('spawn/scrub-tokenized', 'HTTP GET jobs/:id 产物含 EMAIL_ 假名、不含原值',
        detail.status === 200 && /EMAIL_\d+/.test(String(detail.json?.sanitizedText)) && !String(detail.json?.sanitizedText).includes(SECRET_EMAIL),
        `${detail.status} ${JSON.stringify(detail.json?.sanitizedText).slice(0, 160)}`);
      const list = await req(rt, '/v1/juscite.redaction.anonymizer/jobs');
      check('spawn/list-200', 'HTTP GET jobs 台账可见', list.status === 200 && Array.isArray(list.json?.jobs) && list.json.jobs.length >= 1, `${list.status}`);
      const mapOnDisk = existsSync(join(rt.dataDir, 'modules', 'juscite.vault', String(post.json?.mapHandle)));
      check('spawn/map-landing', '真实装配态 map 落 <dataDir>/modules/juscite.vault/', mapOnDisk, String(post.json?.mapHandle));
      const dbBytes = readFileSync(join(rt.dataDir, 'modules', 'juscite.redaction.anonymizer.db'));
      check('spawn/no-original-in-db', '真实装配态原文零落仓（DB 字节级扫描无原值）', !dbBytes.includes(Buffer.from(SECRET_EMAIL, 'utf8')), 'scan ok');
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
}
process.exit(finish('probe-c3-redaction'));
