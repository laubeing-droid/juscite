#!/usr/bin/env node
/**
 * probe-c3-onboarding — C3 首批 M20 引导（juscite.onboarding.checklist）落地门。
 * 设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M20 + §5.7（无自有仓覆盖，
 * 新写）+ 契约 §1.3（清单属行为变体 → Config.steps 表达，不写死分支）。
 *
 * 断言：
 *   1. build        HEAD 临时 tsc 构建；
 *   2. mount        core 99 + C2 2 + onboarding 2 = 103；2 条逐位追加（I-1）；
 *                   前 99 sha == 基线；
 *   3. state        GET state → 默认 3 步全未完成、completed=false；
 *   4. complete     POST steps/:id/complete → done；幂等再 complete → 200 同形
 *                   （doneAt 不变，引导语义非审批）；不在清单 → not_found(404)；
 *   5. converge     全部完成后 GET state → completed=true；
 *   6. config       Config.steps=['a','b'] → 清单变体生效；steps=[] → 模块
 *                   start failed（module_config_invalid，非法清单不静默回落）；
 *   7. landing      数据落模块自有 DB；dispose 后路由表还原 101；
 *   8. spawn        stub runtime HTTP 全链（HEAD 构建直跑 serve-entry——C3 的
 *                   dist 尚未入包）：state→complete→幂等→404。
 *
 * 用法：node probes/probe-c3-onboarding.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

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
const BUILD = join(RT, `.probe-build-c3-onb-${process.pid}`);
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
  process.exit(finish('probe-c3-onboarding'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { ONBOARDING_MODULE_NAME, mountOnboardingChecklistModule } = await imp('modules/onboarding-checklist.js');

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-onb-'));
const onbDb = join(dataDir, 'modules', `${ONBOARDING_MODULE_NAME}.db`);
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const mounted = mountOnboardingChecklistModule(router, { dbPath: onbDb });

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
// 2) mount
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 103（core 99 + C2 2 + onboarding 2）', lines.length === 103, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  check('mount/tail-pos', 'onboarding 2 条逐位追加在 C2 之后：[101]=GET state、[102]=POST steps/:stepId/complete',
    lines[101] === 'GET /v1/juscite.onboarding.checklist/state' && lines[102] === 'POST /v1/juscite.onboarding.checklist/steps/:stepId/complete',
    JSON.stringify(lines.slice(101, 103)));
  check('mount/capability', 'capability 簿记 1 条（juscite.onboarding.checklist.state）',
    mounted.host.capabilitiesOf(ONBOARDING_MODULE_NAME)[0]?.id === 'juscite.onboarding.checklist.state',
    JSON.stringify(mounted.host.capabilitiesOf(ONBOARDING_MODULE_NAME)));
}

// ---------------------------------------------------------------------------
// 3-5) state / complete / 幂等 / 404 / 收敛
// ---------------------------------------------------------------------------
console.log('== 3-5) state + complete semantics ==');
let doneAt1 = null;
{
  const s0 = await call('GET', '/v1/juscite.onboarding.checklist/state', undefined);
  check('state/default', '默认清单 3 步（workspace/first-case/law-library）全未完成、completed=false',
    s0?.completed === false && JSON.stringify(s0.steps?.map((s) => s.stepId)) === JSON.stringify(['workspace', 'first-case', 'law-library'])
    && s0.steps.every((s) => s.done === false && s.doneAt === null), JSON.stringify(s0));

  const c1 = await call('POST', '/v1/juscite.onboarding.checklist/steps/workspace/complete', undefined);
  doneAt1 = c1?.doneAt ?? null;
  check('complete/ok', 'POST steps/workspace/complete → done + doneAt 时间戳', c1?.stepId === 'workspace' && c1.done === true && typeof doneAt1 === 'number', JSON.stringify(c1));
  const c2 = await call('POST', '/v1/juscite.onboarding.checklist/steps/workspace/complete', undefined);
  check('complete/idempotent', '重复 complete → 200 同形（doneAt 不变，幂等回执，引导语义非审批）',
    c2?.done === true && c2.doneAt === doneAt1 && c2.stepId === 'workspace', JSON.stringify({ c2, doneAt1 }));
  const c404 = await call('POST', '/v1/juscite.onboarding.checklist/steps/not-in-list/complete', undefined);
  check('complete/404', '不在清单的 stepId → not_found(404)（fail-closed，不静默造新步骤）', c404?.code === 'not_found' && c404?.status === 404, JSON.stringify({ code: c404?.code, status: c404?.status }));

  await call('POST', '/v1/juscite.onboarding.checklist/steps/first-case/complete', undefined);
  await call('POST', '/v1/juscite.onboarding.checklist/steps/law-library/complete', undefined);
  const s1 = await call('GET', '/v1/juscite.onboarding.checklist/state', undefined);
  check('state/converge', '全部完成后 GET state → completed=true', s1?.completed === true && s1.steps.every((s) => s.done === true), JSON.stringify(s1).slice(0, 200));
}

// ---------------------------------------------------------------------------
// 6) Config 变体：清单可换（契约 §1.3 行为变体走 Config）
// ---------------------------------------------------------------------------
console.log('== 6) Config.steps variant ==');
{
  const r2 = new Router();
  const { ServiceRegistry, ModuleHost } = await imp('host/registry.js');
  const services = new ServiceRegistry();
  const host2 = new ModuleHost({ services, router: r2 });
  const { createOnboardingChecklistModule } = await imp('modules/onboarding-checklist.js');
  const handle2 = createOnboardingChecklistModule({ dbPath: join(dataDir, 'modules', 'variant.db') });
  host2.register(handle2.module);
  const rep = await host2.start({ [ONBOARDING_MODULE_NAME]: { steps: ['import', 'review'] } });
  const resolved = r2.resolve('GET', '/v1/juscite.onboarding.checklist/state');
  const state = resolved && resolved !== 'method_mismatch' ? await resolved.handler({}, { params: {}, query: new URLSearchParams() }, undefined, undefined) : null;
  check('config/variant', "Config.steps=['import','review'] → 清单变体生效（2 步、completed=false）",
    rep.failed.length === 0 && state?.completed === false && JSON.stringify(state.steps?.map((s) => s.stepId)) === JSON.stringify(['import', 'review']),
    JSON.stringify(state));

  const host3 = new ModuleHost({ services: new ServiceRegistry(), router: new Router() });
  const { createOnboardingChecklistModule: create3 } = await imp('modules/onboarding-checklist.js');
  const handle3 = create3({ dbPath: join(dataDir, 'modules', 'bad.db') });
  host3.register(handle3.module);
  const rep3 = await host3.start({ [ONBOARDING_MODULE_NAME]: { steps: [] } });
  const err3 = rep3.failed.find((f) => f.id === ONBOARDING_MODULE_NAME)?.error ?? null;
  check('config/bad-steps', 'Config.steps=[] → 模块 start failed（module_config_invalid，非法清单不静默回落默认）',
    typeof err3 === 'string' && err3.includes('module_config_invalid'), String(err3).slice(0, 160));
}

// ---------------------------------------------------------------------------
// 7) landing + dispose
// ---------------------------------------------------------------------------
console.log('== 7) landing + dispose ==');
{
  check('landing/db-file', '模块自有 DB 文件存在（<dataDir>/modules/juscite.onboarding.checklist.db）', existsSync(onbDb), onbDb);
  const rows = mounted.store.state();
  check('landing/rows', 'store.state() 3 行且 3 步 done（行真实落库）', rows.length === 3 && rows.every((s) => s.done), JSON.stringify(rows));
  mounted.host.disposeModule(ONBOARDING_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule 后路由表还原 101（C2 保留，只移除自己）',
    lines.length === 101 && lines[99] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId', `len=${lines.length}`);
}

// ---------------------------------------------------------------------------
// 8) spawn：stub runtime HTTP 全链
// ---------------------------------------------------------------------------
console.log('== 8) spawn: HTTP full chain (HEAD build serve-entry) ==');
const spawnHeadRt = ({ port, extraEnv = {} }) => {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', String(port), '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub', ...extraEnv },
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
  const rt = spawnHeadRt({ port: 19001 });
  try {
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), rt.stderr.slice(-200))) {
      const s0 = await req(rt, '/v1/juscite.onboarding.checklist/state');
      check('spawn/state-200', 'HTTP GET state → 200 默认 3 步未完成', s0.status === 200 && s0.json?.completed === false && s0.json?.steps?.length === 3, `${s0.status} ${JSON.stringify(s0.json).slice(0, 160)}`);
      const c1 = await req(rt, '/v1/juscite.onboarding.checklist/steps/workspace/complete', { method: 'POST', body: {} });
      check('spawn/complete-200', 'HTTP complete workspace → 200 done', c1.status === 200 && c1.json?.done === true, `${c1.status} ${JSON.stringify(c1.json)}`);
      const c2 = await req(rt, '/v1/juscite.onboarding.checklist/steps/workspace/complete', { method: 'POST', body: {} });
      check('spawn/idempotent-200', 'HTTP 重复 complete → 200 幂等同形', c2.status === 200 && c2.json?.doneAt === c1.json?.doneAt, `${c2.status} ${JSON.stringify(c2.json)}`);
      const c404 = await req(rt, '/v1/juscite.onboarding.checklist/steps/ghost/complete', { method: 'POST', body: {} });
      check('spawn/404', 'HTTP 不在清单 step → 404 not_found', c404.status === 404 && c404.json?.code === 'not_found', `${c404.status} ${JSON.stringify(c404.json)}`);
      const dbFile = join(rt.dataDir, 'modules', 'juscite.onboarding.checklist.db');
      check('spawn/db-landing', '真实装配态模块 DB 落 <dataDir>/modules/juscite.onboarding.checklist.db', existsSync(dbFile), dbFile);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-onboarding'));
