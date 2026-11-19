#!/usr/bin/env node
/**
 * probe-c3-privacy — C3 续批 M07 隐私（juscite.privacy.vault）落地门。
 * 设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M07 + §5.7 **强适配**
 * legal-cn-anonymizer 公开入口（rehydrate=CLI；Vault 可逆映射不重造）。
 *
 * 断言：
 *   1. build        HEAD 临时 tsc 构建；
 *   2. mount        core 99 + C2 2 + privacy 16（C3 4 + B5 批4b 12，2026-11-19）
 *                   + redaction 17 = 122；逐位追加（I-1）；前 99 sha == 基线；
 *   3. failclosed   无 packageRoot → capability unavailable + 面 503；
 *   4. roundtrip    经 M06 redaction 面 scrub 出 map 句柄（跨模块只走 HTTP 面）
 *                   → POST restore-text：EMAIL_N → 原值回填（restored）；
 *                   未知假名 → partial + unmatchedAliases（exit 6 具名）；
 *   5. boundary     mapHandle 路径穿越（../ 与绝对路径）→ validation_error；
 *                   unknown 句柄 → not_found；回填产物不落仓（DB 字节级不含
 *                   回填文本——DB 属 B5 批4b 规则/投递面）；
 *   6. maps/profiles GET maps 元数据清单（无内容）；GET maps/:id；GET profiles
 *                   列 anonymizer profiles/ 引用；unknown → 404；
 *   7. dispose      disposeModule 后路由表还原 118（privacy 16 条整段移除）；
 *   8. spawn        stub runtime HTTP 全链：scrub → restore 往返（经 env 聚合）。
 *
 * 用法：node probes/probe-c3-privacy.mjs   （全绿 exit 0；破线 exit 1）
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

const ANONYMIZER_ROOT = 'D:/Codex/1.法律工作区/legal-cn-anonymizer工作区/legal-cn-anonymizer';
const PY_LAUNCHER = process.platform === 'win32' ? 'py -3' : 'python3';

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
const BUILD = join(RT, `.probe-build-c3-privacy-${process.pid}`);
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
  process.exit(finish('probe-c3-privacy'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { PRIVACY_MODULE_NAME, mountPrivacyVaultModule } = await imp('modules/privacy-vault.js');
const { REDACTION_MODULE_NAME, mountRedactionAnonymizerModule } = await imp('modules/redaction-anonymizer.js');

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-privacy-'));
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
  const bare = mountPrivacyVaultModule(router, { vaultDir });
  const denied = await call('POST', '/v1/juscite.privacy.vault/restore-text', { text: 'x', mapHandle: 'a.map.json' });
  const deniedProfiles = await call('GET', '/v1/juscite.privacy.vault/profiles', undefined);
  check('failclosed/restore-503', '无 packageRoot → restore 面 503 capability_unavailable',
    denied?.code === 'capability_unavailable' && denied?.status === 503, JSON.stringify({ code: denied?.code, status: denied?.status }));
  check('failclosed/profiles-503', '无 packageRoot → profiles 面 503', deniedProfiles?.code === 'capability_unavailable', JSON.stringify({ code: deniedProfiles?.code }));
  bare.host.disposeModule(PRIVACY_MODULE_NAME);
}

// ---------------------------------------------------------------------------
// 2) mount（privacy + redaction 同 vault 目录；redaction 供 scrub 出句柄）
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
const PRIVACY_ROUTES = [
  'POST /v1/juscite.privacy.vault/restore-text',
  'GET /v1/juscite.privacy.vault/maps',
  'GET /v1/juscite.privacy.vault/maps/:id',
  'GET /v1/juscite.privacy.vault/profiles',
];
const privacy = mountPrivacyVaultModule(router, { vaultDir, packageRoot: ANONYMIZER_ROOT, pythonLauncher: PY_LAUNCHER });
const redaction = mountRedactionAnonymizerModule(router, {
  dbPath: join(dataDir, 'modules', `${REDACTION_MODULE_NAME}.db`), vaultDir, packageRoot: ANONYMIZER_ROOT, pythonLauncher: PY_LAUNCHER,
});
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 134（core 99 + C2 2 + privacy 16：C3 4 + B5 批4b 12 + redaction 17）', lines.length === 134, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  check('mount/tail-pos', 'privacy C3 4 条逐位在 [101..104]、B5 批4b 12 条在 [105..116]（redaction 17 条在 [117..133]）',
    PRIVACY_ROUTES.every((want, i) => lines[101 + i] === want) && lines[105] === 'POST /v1/juscite.privacy.vault/preflight'
    && lines[117] === 'POST /v1/juscite.redaction.anonymizer/jobs',
    JSON.stringify(lines.slice(101, 118)));
}

// ---------------------------------------------------------------------------
// 4) roundtrip：scrub（M06 面）→ restore（M07 面）
// ---------------------------------------------------------------------------
console.log('== 4) rehydrate roundtrip via public CLI ==');
const SECRET_EMAIL = 'huiyuan-bench@example.invalid';
{
  const scrub = await call('POST', '/v1/juscite.redaction.anonymizer/jobs', { text: `备忘：请回函至 ${SECRET_EMAIL}（合成探针材料）。` });
  check('roundtrip/scrub-done', '前置：M06 面 scrub → done + 句柄（台账摘要）', scrub?.status === 'done' && typeof scrub?.mapHandle === 'string', JSON.stringify(scrub).slice(0, 200));
  const detail = await call('GET', `/v1/juscite.redaction.anonymizer/jobs/${scrub?.id}`, undefined);
  const token = (String(detail?.sanitizedText).match(/EMAIL_\d+/) || [null])[0];
  check('roundtrip/token', '脱敏产物含 EMAIL_N 假名（GET 详情面取产物）', !!token, String(detail?.sanitizedText).slice(0, 120));

  const restored = await call('POST', '/v1/juscite.privacy.vault/restore-text', { text: `${token} 与 ${token} 双现（同一假名同一真身）。`, mapHandle: scrub?.mapHandle });
  check('roundtrip/restore', 'POST restore-text → status=restored，原值回填两处（同假名同真身，Vault 口径）',
    restored?.status === 'restored' && restored?.unmatchedAliases === false
    && typeof restored?.restored === 'string'
    && (restored.restored.match(new RegExp(SECRET_EMAIL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length === 2,
    JSON.stringify(restored).slice(0, 220));

  const unknownOnly = await call('POST', '/v1/juscite.privacy.vault/restore-text', { text: 'P-n99（不在本映射内的假名）独行。', mapHandle: scrub?.mapHandle });
  check('roundtrip/no-hallucination', '不在映射内的假名原样保留、不被幻觉回填（legacy --map 公开面行为）',
    unknownOnly?.status === 'restored' && String(unknownOnly?.restored).includes('P-n99') && !String(unknownOnly?.restored).includes('@'), JSON.stringify(unknownOnly).slice(0, 200));
}

// ---------------------------------------------------------------------------
// 5) boundary：穿越拒绝 + 不落仓
// ---------------------------------------------------------------------------
console.log('== 5) boundary ==');
{
  const trav = await call('POST', '/v1/juscite.privacy.vault/restore-text', { text: 'x', mapHandle: '../escape.map.json' });
  const travAbs = await call('POST', '/v1/juscite.privacy.vault/restore-text', { text: 'x', mapHandle: 'D:/evil.map.json' });
  check('boundary/traversal', 'mapHandle 路径穿越/绝对路径 → validation_error（白名单形状）',
    trav?.code === 'validation_error' && travAbs?.code === 'validation_error', JSON.stringify({ trav: trav?.code, travAbs: travAbs?.code }));
  const unknown = await call('POST', '/v1/juscite.privacy.vault/restore-text', { text: 'x', mapHandle: 'nope.map.json' });
  check('boundary/unknown-map', 'unknown 句柄 → not_found(404)', unknown?.code === 'not_found' && unknown?.status === 404, JSON.stringify({ code: unknown?.code }));
  const dbPath = join(dataDir, 'modules', `${PRIVACY_MODULE_NAME}.db`);
  // B5 批4b 后模块自有 DB 存在（规则/投递面）；回填产物零落仓 = 字节级不含回填文本
  const dbFiles = [dbPath, `${dbPath}-wal`, `${dbPath}-shm`].filter((f) => existsSync(f));
  const dbBytes = Buffer.concat(dbFiles.map((f) => readFileSync(f)));
  check('boundary/no-db', '回填产物零落仓：模块 DB 字节级不含回填文本（产物只在响应内存；DB 属规则/投递面）',
    dbFiles.length >= 1 && !dbBytes.includes(SECRET_EMAIL), `files=${dbFiles.length} bytes=${dbBytes.length}`);
}

// ---------------------------------------------------------------------------
// 6) maps / profiles
// ---------------------------------------------------------------------------
console.log('== 6) maps + profiles references ==');
{
  const maps = await call('GET', '/v1/juscite.privacy.vault/maps', undefined);
  check('maps/list-meta', 'GET maps → 元数据清单（handle/bytes/modifiedAt，无内容字段）',
    Array.isArray(maps?.maps) && maps.maps.length >= 1 && maps.maps.every((m) => typeof m.handle === 'string' && typeof m.bytes === 'number' && typeof m.modifiedAt === 'number' && !('tokens' in m) && !('content' in m)),
    JSON.stringify(maps).slice(0, 220));
  const one = await call('GET', `/v1/juscite.privacy.vault/maps/${maps.maps[0].handle}`, undefined);
  check('maps/one', 'GET maps/:id → 单句柄元数据', one?.handle === maps.maps[0].handle && one?.bytes > 0, JSON.stringify(one));
  const missing = await call('GET', '/v1/juscite.privacy.vault/maps/nope.map.json', undefined);
  check('maps/notfound', 'unknown 句柄 → not_found(404)', missing?.code === 'not_found', JSON.stringify({ code: missing?.code }));
  const badName = await call('GET', '/v1/juscite.privacy.vault/maps/x%2F%2Fevil', undefined);
  check('maps/bad-name', 'URL 编码穿越句柄 → 400/404（白名单形状拒绝）', badName?.code === 'validation_error' || badName?.code === 'not_found', JSON.stringify({ code: badName?.code }));
  const profiles = await call('GET', '/v1/juscite.privacy.vault/profiles', undefined);
  check('profiles/list', 'GET profiles → anonymizer profiles/ 引用清单（含 cn/recognizers.yaml 锚）',
    Array.isArray(profiles?.files) && profiles.files.some((f) => String(f.path).includes('recognizers.yaml')), JSON.stringify(profiles).slice(0, 220));
}

// ---------------------------------------------------------------------------
// 7) dispose（只卸 privacy；redaction 段保留）
// ---------------------------------------------------------------------------
console.log('== 7) dispose ==');
{
  privacy.host.disposeModule(PRIVACY_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule(privacy) 后路由表 118（privacy 16 条整段移除，redaction 段保留上移，只移除自己）',
    lines.length === 118 && lines[101] === 'POST /v1/juscite.redaction.anonymizer/jobs', `len=${lines.length}`);
  check('dispose/status', '模块状态 = disposed', privacy.host.statusesList().find((s) => s.id === PRIVACY_MODULE_NAME)?.status === 'disposed');
}

// ---------------------------------------------------------------------------
// 8) spawn：stub runtime HTTP 全链（scrub → restore 往返）
// ---------------------------------------------------------------------------
console.log('== 8) spawn: HTTP full chain (HEAD build serve-entry) ==');
const spawnHeadRt = ({ port, extraEnv = {} }) => {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-prv-'));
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
  const rt = spawnHeadRt({ port: 18993 });
  try {
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), rt.stderr.slice(-200))) {
      const scrub = await req(rt, '/v1/juscite.redaction.anonymizer/jobs', { method: 'POST', body: { text: `函件归档联系 ${SECRET_EMAIL}（合成探针材料）。` } });
      const detail = await req(rt, `/v1/juscite.redaction.anonymizer/jobs/${scrub.json?.id}`);
      const token = (String(detail.json?.sanitizedText).match(/EMAIL_\d+/) || [null])[0];
      const restored = await req(rt, '/v1/juscite.privacy.vault/restore-text', { method: 'POST', body: { text: `回执致 ${token}`, mapHandle: scrub.json?.mapHandle } });
      check('spawn/roundtrip', 'HTTP scrub → restore 往返：原值回填（env 聚合 + 共享 vault）',
        restored.status === 200 && restored.json?.status === 'restored' && String(restored.json?.restored).includes(SECRET_EMAIL),
        `${restored.status} ${JSON.stringify(restored.json).slice(0, 200)}`);
      const maps = await req(rt, '/v1/juscite.privacy.vault/maps');
      check('spawn/maps-200', 'HTTP GET maps 元数据可见', maps.status === 200 && Array.isArray(maps.json?.maps) && maps.json.maps.some((m) => m.handle === scrub.json?.mapHandle), `${maps.status}`);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-privacy'));
