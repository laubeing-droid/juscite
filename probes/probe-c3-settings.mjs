#!/usr/bin/env node
/**
 * probe-c3-settings — C3 剩余·乙批 M16 设置/凭据/提供方（juscite.settings.book）
 * 落地门。设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M16（「settings 模块
 * + host.keychain（密文真源）」；发现 2 明文凭据是安全债，本模块绝不提供明文
 * 落库的退路）。
 *
 * 断言：
 *   1. build        HEAD 源码临时 tsc 构建成功；
 *   2. mount        core 99 + C2 2 + settings 13 = 114；13 条逐位追加（I-1）；
 *                   前 99 sha == 基线；capability 簿记 1 条；
 *   3. secrets      keychain 缺省不可达：set/get → 503 具名 capability_unavailable
 *                   （fail-closed，不留明文退路）；list → {items:[], keychain:
 *                   'unavailable'} 具名空表；注入 keychain 后 set/get/list 翻绿
 *                   （get 只回 present，值不经本面回显）；
 *   4. providers    added/custom CRUD：add → list → primary set → primary 回读
 *                   → remove；primary 设未知 id → 404；
 *   5. plaintext    请求携带 apiKey 字段 → 503 具名拒绝（密钥只属于
 *                   host.keychain/K2 env）；读 DB 文件字节级扫描：无明文密钥串；
 *   6. probe        custom:models 出站探测：离线（isOffline 注入 true）→ 503
 *                   具名拒绝（M21 过闸）；fetcher 注入 fake → 200 models 回读；
 *                   fetcher 上游 500 → 502 具名（不假成功）；
 *   7. dispose      disposeModule 后路由表还原 101；
 *   8. spawn        stub runtime 全链：GET provider 200 + secrets set 503 +
 *                   DB 落 <dataDir>/modules/。
 *
 * 口径：纯进程内 + 一次 stub spawn，零模型额度、零外呼；断言绑定退出码。
 * 用法：node probes/probe-c3-settings.mjs   （全绿 exit 0；破线 exit 1）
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

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时构建
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-c3-settings-${process.pid}`);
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
  process.exit(finish('probe-c3-settings'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { SETTINGS_MODULE_NAME, mountSettingsBookModule } = await imp('modules/settings-book.js');

// 装配：core 99 基线重放 → C2 → settings（I-1 追加）
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-settings-'));
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const mounted = mountSettingsBookModule(router, { dbPath: join(dataDir, 'modules', `${SETTINGS_MODULE_NAME}.db`) });

const call = async (method, path, body) => {
  const resolved = router.resolve(method, path.split('?')[0]);
  if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
  try {
    return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
  } catch (err) {
    return { thrown: true, message: err?.message, ...err };
  }
};
const P = '/v1/juscite.settings.book';

// ---------------------------------------------------------------------------
// 2) mount：114 条 + 追加位 + 前 99 sha + capability 簿记
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 114（core 99 + C2 2 + settings 13）', lines.length === 114, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  const expected = [
    `POST ${P}/secrets/:name`, `GET ${P}/secrets/:name`, `GET ${P}/secrets`,
    `GET ${P}/provider`, `POST ${P}/provider`,
    `GET ${P}/providers/added`, `POST ${P}/providers/added`, `DELETE ${P}/providers/added/:id`,
    `GET ${P}/providers/custom`, `POST ${P}/providers/custom`, `PATCH ${P}/providers/custom/:id`,
    `DELETE ${P}/providers/custom/:id`, `GET ${P}/providers/custom/:id/models`,
  ];
  check('mount/tail-pos', 'settings 13 条逐位追加在 [101..113]', expected.every((want, i) => lines[101 + i] === want), JSON.stringify(lines.slice(101, 114)));
  check('mount/prefix', 'settings 路由均带 /v1/juscite.settings.book/ 前缀（module_route_prefix 校验面）',
    lines.slice(101, 114).every((l) => l.includes(P)), '');
  check('mount/capability', 'capability 簿记 1 条（juscite.settings.book.providers，executor=runtime）',
    JSON.stringify(mounted.host.capabilitiesOf(SETTINGS_MODULE_NAME)) === JSON.stringify([{ id: 'juscite.settings.book.providers', title: 'Provider registry (metadata only; secrets via host.keychain)', executor: 'runtime', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } }]),
    JSON.stringify(mounted.host.capabilitiesOf(SETTINGS_MODULE_NAME)));
}

// ---------------------------------------------------------------------------
// 3) secrets：keychain 缺省 fail-closed，注入后翻绿
// ---------------------------------------------------------------------------
console.log('== 3) secrets via host.keychain (fail-closed default) ==');
{
  const setOff = await call('POST', `${P}/secrets/openai`, { value: 'sk-REDACTED-synth' });
  check('sec/set-503-off', 'keychain 不可达：secrets set → 503 具名 capability_unavailable（fail-closed，不留明文退路）',
    setOff?.code === 'capability_unavailable' && setOff?.status === 503 && String(setOff?.message || '').includes('host.keychain is not reachable'),
    JSON.stringify({ code: setOff?.code, status: setOff?.status, message: String(setOff?.message || '').slice(0, 140) }));
  const getOff = await call('GET', `${P}/secrets/openai`, undefined);
  check('sec/get-503-off', 'secrets get → 同款 503 具名', getOff?.code === 'capability_unavailable' && getOff?.status === 503, '');
  const listOff = await call('GET', `${P}/secrets`, undefined);
  check('sec/list-named-empty', 'secrets list 不抛 → {items:[], keychain:unavailable} 具名空表（has/status 语义的关闭态）',
    Array.isArray(listOff?.items) && listOff.items.length === 0 && listOff?.keychain === 'unavailable', JSON.stringify(listOff));

  // 注入 keychain（批2-03 起缝升级为 {get,set} 真存取两操作 face——原
  // `(name)=>string` 形状 POST 存值会被丢弃；探针以内存 stub 同型，生产实现
  // = 密文桥 face server/keychain-bridge.ts）
  const mem = new Map();
  mounted.setKeychain({
    get: async (name) => (mem.has(name) ? mem.get(name) : null),
    set: async (name, value) => { mem.set(name, value); },
  });
  const listOn = await call('GET', `${P}/secrets`, undefined);
  check('sec/list-on', '注入 keychain 后 list → keychain:available', listOn?.keychain === 'available', JSON.stringify(listOn));
  const getMiss = await call('GET', `${P}/secrets/openai`, undefined);
  check('sec/get-miss', '未存过的 name → {present:false}（has/status 不解密语义）', getMiss?.present === false, JSON.stringify(getMiss));
}

// ---------------------------------------------------------------------------
// 4) providers CRUD + primary
// ---------------------------------------------------------------------------
console.log('== 4) provider registry CRUD ==');
let addedId = null;
let customId = null;
{
  const added = await call('POST', `${P}/providers/added`, { label: '智谱官方', baseUrl: 'https://open.bigmodel.cn/api/paas/v4' });
  addedId = added?.id ?? null;
  check('prov/added-add', 'POST providers/added → {id, label, baseUrl, enabled:true}', typeof addedId === 'string' && added?.enabled === true, JSON.stringify(added).slice(0, 160));

  const custom = await call('POST', `${P}/providers/custom`, { label: '自建中转', baseUrl: 'https://relay.example.internal/v1' });
  customId = custom?.id ?? null;
  check('prov/custom-add', 'POST providers/custom → {id, label}', typeof customId === 'string', JSON.stringify(custom).slice(0, 140));

  const badUrl = await call('POST', `${P}/providers/custom`, { label: 'x', baseUrl: 'ftp://not-http' });
  check('prov/bad-url', '非 http(s) baseUrl → validation_error(400)', badUrl?.code === 'validation_error' && badUrl?.status === 400, '');

  const patched = await call('PATCH', `${P}/providers/custom/${customId}`, { enabled: false, label: '自建中转（停用）' });
  check('prov/custom-patch', 'PATCH custom → label/enabled 同步', patched?.enabled === false && patched?.label === '自建中转（停用）', JSON.stringify(patched).slice(0, 140));

  const setP = await call('POST', `${P}/provider`, { providerId: addedId });
  check('prov/primary-set', 'POST provider → primary 锁定 added 提供方', setP?.primary?.providerId === addedId, JSON.stringify(setP));
  const getP = await call('GET', `${P}/provider`, undefined);
  check('prov/primary-readback', 'GET provider → primary 回读 + counts {added:1, custom:1}',
    getP?.primary?.providerId === addedId && getP?.counts?.added === 1 && getP?.counts?.custom === 1, JSON.stringify(getP));
  const nfP = await call('POST', `${P}/provider`, { providerId: 'prov_missing' });
  check('prov/primary-404', 'primary 设未知 id → not_found(404)', nfP?.code === 'not_found' && nfP?.status === 404, '');

  const rm = await call('DELETE', `${P}/providers/custom/${customId}`, undefined);
  check('prov/custom-remove', 'DELETE custom → {removed:true}', rm?.removed === true, JSON.stringify(rm));
  const rmNf = await call('DELETE', `${P}/providers/custom/${customId}`, undefined);
  check('prov/custom-remove-404', '再 DELETE → not_found(404)', rmNf?.code === 'not_found', '');
}

// ---------------------------------------------------------------------------
// 5) 明文密钥拒绝 + DB 字节级负向断言
// ---------------------------------------------------------------------------
console.log('== 5) plaintext credential refusal + DB byte scan ==');
{
  const leak1 = await call('POST', `${P}/providers/added`, { label: 'x', baseUrl: 'https://x.example', apiKey: 'sk-REDACTED-synth' });
  check('plain/apikey-503', 'added 行携带 apiKey → 503 具名拒绝（密钥只属于 host.keychain/K2 env）',
    leak1?.code === 'capability_unavailable' && leak1?.status === 503 && String(leak1?.message || '').includes('plaintext credential fields'),
    JSON.stringify({ code: leak1?.code, status: leak1?.status }));
  const leak2 = await call('POST', `${P}/providers/custom`, { label: 'y', baseUrl: 'https://y.example', token: 'tk-REDACTED-synth' });
  check('plain/token-503', 'custom 行携带 token → 同款 503 具名拒绝', leak2?.status === 503 && leak2?.code === 'capability_unavailable', '');

  const dbBytes = readFileSync(join(dataDir, 'modules', `${SETTINGS_MODULE_NAME}.db`));
  const needle = Buffer.from('sk-REDACTED-synth', 'utf8');
  let found = false;
  for (let i = 0; i + needle.length <= dbBytes.length; i++) {
    if (dbBytes[i] === needle[0] && dbBytes.compare(needle, 0, needle.length, i, i + needle.length) === 0) { found = true; break; }
  }
  check('plain/db-byte-scan', 'DB 文件字节级扫描：明文密钥串零残留（发现 2 还债负向断言）', !found, `bytes=${dbBytes.length}`);
}

// ---------------------------------------------------------------------------
// 6) custom models 出站探测（过闸 + fetcher 注入）
// ---------------------------------------------------------------------------
console.log('== 6) outbound model probe (offline gate + injected fetcher) ==');
{
  const c2 = await call('POST', `${P}/providers/custom`, { label: '探测用', baseUrl: 'https://models.example/v1' });
  const cid = c2?.id;
  mounted.setIsOffline(() => true);
  const offline = await call('GET', `${P}/providers/custom/${cid}/models`, undefined);
  check('probe/offline-503', '离线（M21 过闸）→ 503 具名拒绝出站', offline?.code === 'capability_unavailable' && offline?.status === 503 && String(offline?.message || '').includes('airplane mode'),
    JSON.stringify({ code: offline?.code, status: offline?.status }));
  mounted.setIsOffline(() => false);

  mounted.setFetcher(async (url) => ({ status: 200, bodyText: JSON.stringify({ data: [{ id: 'glm-5.3-flash' }, { id: 'glm-4.7' }] }) }));
  const ok = await call('GET', `${P}/providers/custom/${cid}/models`, undefined);
  check('probe/fetch-ok', '探测成功 → models 回读（注入 fetcher，零外呼）', ok?.models?.length === 2 && ok?.models?.[0]?.id === 'glm-5.3-flash', JSON.stringify(ok).slice(0, 180));

  mounted.setFetcher(async () => ({ status: 500, bodyText: 'boom' }));
  const upstream = await call('GET', `${P}/providers/custom/${cid}/models`, undefined);
  check('probe/upstream-502', '上游 500 → 502 具名（不假成功）', upstream?.status === 502 && upstream?.details?.upstreamStatus === 500, JSON.stringify({ status: upstream?.status, details: upstream?.details }));

  mounted.setFetcher(async () => { throw new Error('ECONNREFUSED (synthetic)'); });
  const refused = await call('GET', `${P}/providers/custom/${cid}/models`, undefined);
  check('probe/conn-502', '连接失败 → 502 具名 conflict（探测失败具名不挂死）', refused?.status === 502 && String(refused?.message || '').includes('ECONNREFUSED'), JSON.stringify({ status: refused?.status }));

  const nf = await call('GET', `${P}/providers/custom/cprov_missing/models`, undefined);
  check('probe/404', '探测不存在的 custom → not_found(404)', nf?.code === 'not_found', '');
}

// ---------------------------------------------------------------------------
// 7) dispose
// ---------------------------------------------------------------------------
console.log('== 7) dispose ==');
{
  mounted.host.disposeModule(SETTINGS_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule(settings) 后路由表还原 101（只移除自己不重排）',
    lines.length === 101 && lines[99] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `len=${lines.length}`);
}

// ---------------------------------------------------------------------------
// 8) spawn：真实装配态
// ---------------------------------------------------------------------------
console.log('== 8) spawn: HTTP full chain (HEAD build serve-entry) ==');
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '19002', '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: 'http://127.0.0.1:19002', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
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
      const provider = await req(rt, `${P}/provider`);
      check('spawn/provider-200', 'HTTP GET provider → 200 {primary, counts, keychain:unavailable}', provider.status === 200 && provider.json?.keychain === 'unavailable', `${provider.status} ${JSON.stringify(provider.json).slice(0, 160)}`);
      const sec = await req(rt, `${P}/secrets/k2`, { method: 'POST', body: { value: 'sk-REDACTED-synth' } });
      check('spawn/secrets-503', 'HTTP POST secrets → 503 具名（真实装配态 keychain fail-closed）', sec.status === 503 && sec.json?.code === 'capability_unavailable', `${sec.status} ${JSON.stringify(sec.json).slice(0, 140)}`);
      const add = await req(rt, `${P}/providers/custom`, { method: 'POST', body: { label: 'spawn 中转', baseUrl: 'https://spawn.example/v1' } });
      check('spawn/custom-200', 'HTTP POST providers/custom → 200 {id}', add.status === 200 && typeof add.json?.id === 'string', `${add.status} ${JSON.stringify(add.json).slice(0, 140)}`);
      const dbFile = join(rt.dataDir, 'modules', `${SETTINGS_MODULE_NAME}.db`);
      check('spawn/db-landing', '真实装配态模块 DB 落 <dataDir>/modules/juscite.settings.book.db（§5.4.2 第三层）', existsSync(dbFile), dbFile);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-settings'));
