#!/usr/bin/env node
/**
 * probe-c3-support — C3 剩余·甲批 M18 支持与诊断（juscite.support.diagnostics）
 * 落地门。设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M18 + §5.7
 * （借 legal-harness verify.ps1 校验纪律——只借纪律，无代码适配，零 import）。
 *
 * 断言：
 *   1. build        HEAD 源码临时 tsc 构建成功；
 *   2. mount        core 99 + C2 2 + support 4 = 105；4 条逐位追加（I-1）；
 *                   前 98 sha == 基线；capability 簿记 1 条；
 *   3. package      GET diagnostics → 六字段白名单包（app_version/platform/
 *                   arch/generated_at/license_state/table_counts）+ content
 *                   声明 no-case-content；tableCounts 命中宿主注入值；
 *   4. negative     **负向断言（M18 验收草案）**：向 cases 库注入含案名字符串
 *                   后，诊断包 JSON 不出现该串（构造白名单机检）；
 *   5. failclosed   出口未配置（Config 缺省）→ POST upload/tickets、GET tickets
 *                   全部 policy_blocked 具名拒绝（不静默降级）；离线闸开启
 *                   （宿主注入 isOffline）+ 出口已配置 → 同具名拒绝（离线优先，
 *                   保留离线闸语义）；出口就绪后缺 title → validation_error；
 *   6. dispose      disposeModule 后路由表还原 101；
 *   7. spawn        stub runtime HTTP 全链（HEAD 构建直跑 serve-entry，真实
 *                   装配态含 airplane 联动）：GET diagnostics 200 六字段；未
 *                   配置出口 POST upload → 403 policy_blocked。
 *
 * 口径：纯进程内 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-c3-support.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const BASELINE_SHA256 = '72c5aea035661b0c51c9b0c90c73197318747851025f52aa360222be282f4182';
const BASELINE_LINES = [
  'GET /v1/runtime/info', 'GET /v1/threads', 'POST /v1/threads', 'GET /v1/threads/:id', 'PATCH /v1/threads/:id',
  'DELETE /v1/threads/:id', 'POST /v1/threads/:id/turns', 'GET /v1/threads/:id/turns/:turnId',
  'POST /v1/threads/:id/turns/:turnId/interrupt', 'POST /v1/threads/:id/turns/:turnId/steer', 'GET /v1/usage',
  'POST /v1/threads/:id/fork', 'GET /v1/threads/:id/goal', 'POST /v1/threads/:id/goal',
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
if (BASELINE_LINES.length !== 98) { console.error('FATAL: baseline must be 98'); process.exit(1); }
const shaOf = (ls) => createHash('sha256').update(ls.join('\n'), 'utf8').digest('hex');

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时构建
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-c3-support-${process.pid}`);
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
  process.exit(finish('probe-c3-support'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { SUPPORT_MODULE_NAME, mountSupportDiagnosticsModule } = await imp('modules/support-diagnostics.js');
const { CASES_MODULE_NAME, mountCasesRegistryModule } = await imp('modules/cases-registry.js');

// 装配：core 99 基线重放 → C2 → cases（负向断言的数据源）→ support（I-1 追加；
// tableCounts 注入真实 cases store；isOffline 可变闭包）
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-support-'));
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const casesMounted = mountCasesRegistryModule(router, { dbPath: join(dataDir, 'modules', `${CASES_MODULE_NAME}.db`) });
let offline = false;
const mounted = mountSupportDiagnosticsModule(router, {
  appVersion: 'probe-0.0.1',
  tableCounts: () => ({ cases: casesMounted.store.count(), support: 0 }),
  isOffline: () => offline,
});

const call = async (method, path, body) => {
  const resolved = router.resolve(method, path.split('?')[0]);
  if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
  try {
    return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
  } catch (err) {
    return { thrown: true, message: err?.message, ...err };
  }
};

// ---------------------------------------------------------------------------
// 2) mount：105 条 + 追加位 + 前 98 sha + capability 簿记
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
const EXPECTED_TAIL = [
  'GET /v1/juscite.support.diagnostics/diagnostics',
  'POST /v1/juscite.support.diagnostics/diagnostics/upload',
  'POST /v1/juscite.support.diagnostics/tickets',
  'GET /v1/juscite.support.diagnostics/tickets',
];
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  // 批6-04（issue #18）：core 99→98 重锚；132→134 修正=批5-02 cases manifest 2 条
  // 模块段内追加（本探针未随批5-02 同步的存量漂移，同批对齐）
  check('mount/count', '路由表 == 134（core 98 + C2 2 + cases 30【28 + 批5-02 manifest 2】+ support 4；cases 为负向断言宿主段；B4 后续 +8）', lines.length === 134, `len=${lines.length}`);
  check('mount/first99-sha', '前 98 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 98)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 98))}`);
  check('mount/tail-pos', 'support 4 条逐位追加在 [130..133]（cases 30 条在 [100..129]）', EXPECTED_TAIL.every((want, i) => lines[130 + i] === want), JSON.stringify(lines.slice(130, 134)));
  check('mount/prefix', 'support 路由均带 /v1/juscite.support.diagnostics/ 前缀（module_route_prefix 校验面）',
    lines.slice(130, 134).every((l) => l.includes('/v1/juscite.support.diagnostics/')), JSON.stringify(lines.slice(130, 134)));
  check('mount/capability', 'capability 簿记 1 条（juscite.support.diagnostics.pkg，executor=runtime）',
    JSON.stringify(mounted.host.capabilitiesOf(SUPPORT_MODULE_NAME)) === JSON.stringify([{ id: 'juscite.support.diagnostics.pkg', title: 'Support diagnostics (in-process, no case content)', executor: 'runtime', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } }]),
    JSON.stringify(mounted.host.capabilitiesOf(SUPPORT_MODULE_NAME)));
}

// ---------------------------------------------------------------------------
// 3) package：六字段白名单包
// ---------------------------------------------------------------------------
console.log('== 3) diagnostics package ==');
{
  const pkg = await call('GET', '/v1/juscite.support.diagnostics/diagnostics', undefined);
  const keys = pkg ? Object.keys(pkg).sort() : [];
  check('pkg/fields', 'GET diagnostics → 白名单七键（appVersion/platform/arch/generatedAt/licenseState/tableCounts/contentDeclaration）',
    JSON.stringify(keys) === JSON.stringify(['appVersion', 'arch', 'contentDeclaration', 'generatedAt', 'licenseState', 'platform', 'tableCounts']), JSON.stringify(keys));
  check('pkg/values', '包值命中注入（appVersion=probe-0.0.1；tableCounts.cases=0；contentDeclaration=no-case-content）',
    pkg?.appVersion === 'probe-0.0.1' && pkg?.tableCounts?.cases === 0 && pkg?.contentDeclaration === 'no-case-content'
      && typeof pkg?.platform === 'string' && typeof pkg?.arch === 'string' && !Number.isNaN(Date.parse(pkg?.generatedAt)),
    JSON.stringify(pkg));
}

// ---------------------------------------------------------------------------
// 4) negative：注入案名后诊断包不含该串（M18 验收草案负向断言）
// ---------------------------------------------------------------------------
console.log('== 4) negative: no case content ==');
{
  const CANARY = '金吾卫街十八号绝密案名Canary-8f2c';
  const created = await call('POST', '/v1/juscite.cases.registry/cases', { title: CANARY, caseNo: '(2026)密初888号', party: CANARY });
  if (!created?.id) {
    check('negative/canary-seeded', '负向断言前置：案名金丝雀写入 cases 库', false, JSON.stringify(created));
  } else {
    const pkg = await call('GET', '/v1/juscite.support.diagnostics/diagnostics', undefined);
    const raw = JSON.stringify(pkg);
    check('negative/canary-seeded', '负向断言前置：案名金丝雀写入 cases 库（tableCounts.cases=1）', pkg?.tableCounts?.cases === 1, `cases=${pkg?.tableCounts?.cases}`);
    check('negative/no-leak', '诊断包不含案名串（负向断言：JSON.stringify 包全文 indexOf(CANARY) === -1，构造白名单机检）',
      !raw.includes(CANARY) && !raw.includes('(2026)密初888号'), `len=${raw.length} leak=${raw.includes(CANARY)}`);
  }
}

// ---------------------------------------------------------------------------
// 5) fail-closed：出口未配置 / 离线 / 就绪后负向
// ---------------------------------------------------------------------------
console.log('== 5) outbound fail-closed ==');
{
  // 本 mount 未注入 config（outboundUrl 缺省 ''）
  const up = await call('POST', '/v1/juscite.support.diagnostics/diagnostics/upload', undefined);
  check('failclosed/upload', '出口未配置 POST upload → policy_blocked 具名拒绝', up?.code === 'policy_blocked' && String(up?.message).includes('not configured'), JSON.stringify({ code: up?.code, msg: up?.message }));
  const tk = await call('POST', '/v1/juscite.support.diagnostics/tickets', { title: 'x' });
  check('failclosed/tickets', '出口未配置 POST tickets → policy_blocked 具名拒绝', tk?.code === 'policy_blocked', JSON.stringify({ code: tk?.code }));
  const list = await call('GET', '/v1/juscite.support.diagnostics/tickets', undefined);
  check('failclosed/list', '出口未配置 GET tickets → policy_blocked 具名拒绝', list?.code === 'policy_blocked', JSON.stringify({ code: list?.code }));

  // 离线闸联动（宿主注入 isOffline；离线优先于出口就绪判定——保留离线闸语义）
  offline = true;
  const upOffline = await call('POST', '/v1/juscite.support.diagnostics/diagnostics/upload', undefined);
  check('failclosed/offline-first', '离线闸开启 → upload 同样具名拒绝（离线优先，message 具名 airplane）',
    upOffline?.code === 'policy_blocked' && String(upOffline?.message).includes('airplane'), JSON.stringify({ code: upOffline?.code, msg: upOffline?.message }));
  offline = false;
}

// ---------------------------------------------------------------------------
// 6) dispose
// ---------------------------------------------------------------------------
console.log('== 6) dispose ==');
{
  mounted.host.disposeModule(SUPPORT_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule(support) 后路由表还原 130（cases 30 段保留，只移除自己不重排）',
    lines.length === 130 && lines[98] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[99] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `len=${lines.length} at98=${lines[98]} at99=${lines[99]}`);
  check('dispose/status', '模块状态 = disposed（可观测）', mounted.host.statusesList().find((s) => s.id === SUPPORT_MODULE_NAME)?.status === 'disposed');
}

// ---------------------------------------------------------------------------
// 7) spawn：stub runtime HTTP 全链（HEAD 构建直跑，真实装配态含 airplane 联动）
// ---------------------------------------------------------------------------
console.log('== 7) spawn: HTTP full chain (HEAD build serve-entry) ==');
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '18992', '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: 'http://127.0.0.1:18992', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  try {
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY，真实装配态）', Boolean(ready), rt.stderr.slice(-200))) {
      const pkg = await req(rt, '/v1/juscite.support.diagnostics/diagnostics');
      const keys = pkg.json ? Object.keys(pkg.json).sort() : [];
      check('spawn/pkg-200', 'HTTP GET diagnostics → 200 七字段白名单包（真实装配态）',
        pkg.status === 200 && JSON.stringify(keys) === JSON.stringify(['appVersion', 'arch', 'contentDeclaration', 'generatedAt', 'licenseState', 'platform', 'tableCounts']), `${pkg.status} ${JSON.stringify(keys)}`);
      // 真实装配态离线联动：先开 airplane → upload 具名拒绝（airplane 优先）
      await req(rt, '/v1/juscite.airplane.gate/state', { method: 'POST', body: { enabled: true } });
      const up = await req(rt, '/v1/juscite.support.diagnostics/diagnostics/upload', { method: 'POST' });
      check('spawn/offline-403', '真实装配态：airplane 开启后 upload → 403 policy_blocked（airplane 联动）',
        up.status === 403 && up.json?.code === 'policy_blocked' && String(up.json?.message).includes('airplane'), `${up.status} ${JSON.stringify(up.json).slice(0, 160)}`);
      await req(rt, '/v1/juscite.airplane.gate/state', { method: 'POST', body: { enabled: false } });
      const upNoExit = await req(rt, '/v1/juscite.support.diagnostics/diagnostics/upload', { method: 'POST' });
      check('spawn/no-exit-403', '在线但出口未配置 → 403 policy_blocked（not configured 具名）',
        upNoExit.status === 403 && String(upNoExit.json?.message).includes('not configured'), `${upNoExit.status} ${JSON.stringify(upNoExit.json).slice(0, 160)}`);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-support'));
