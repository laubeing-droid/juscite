#!/usr/bin/env node
/**
 * probe-c3-law-library — C3 首批 M08 法规库（juscite.law.library）落地门。
 * 设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M08 + §5.7 强适配 lccc
 * （唯一镜像入口：4 组 CSV + SHA256SUMS + Markdown 正文；不自建抽取器、
 * 不导 opencode 版 legal.db、不复制数据面）。
 *
 * 本机公开入口（探针直接打真镜像）：
 *   D:/Codex/1.法律工作区/legal-cn-core-codices工作区/legal-cn-core-codices/
 *
 * 断言：
 *   1. build          HEAD 临时 tsc 构建；
 *   2. unconfigured   无 mirrorRoot 装配 → capability unavailable + 三面
 *                     capability_unavailable(503) fail-closed；
 *   3. configured     mirrorRoot=真 lccc → GET mirror 锚点快照：complete=true、
 *                     SHA256SUMS 条目 40872、self256 64hex、4 CSV bytes>0、
 *                     documents 表头首字段 WJBS（UTF-8 BOM 剥离）；
 *   4. landing        锚点落模块自有 DB（anchors.latest 命中 + 重复调用追加）；
 *   5. documents      GET documents?limit=5 → 5 行、字段含 WJBS/BT；GET
 *                     documents/:id（首行 WJBS）→ 同 id 命中；unknown → 404；
 *   6. negative       mirrorRoot 指向假目录 → 503；Config.mirrorRoot='' →
 *                     模块 start failed（module_config_invalid）；
 *   7. spawn          stub runtime（HEAD 构建直跑 serve-entry + env 聚合假镜
 *                     像根）→ HTTP 面均 503 fail-closed。
 *
 * 用法：node probes/probe-c3-law-library.mjs   （全绿 exit 0；破线 exit 1）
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

// lccc 唯一镜像入口（本机实测 2026-11-18；探针=真数据真入口）
const LCCC_ROOT = 'D:/Codex/1.法律工作区/legal-cn-core-codices工作区/legal-cn-core-codices';
const LCCC_SHA_ENTRIES = 40872; // SHA256SUMS 条目数（本机实测）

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
const BUILD = join(RT, `.probe-build-c3-law-${process.pid}`);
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
  process.exit(finish('probe-c3-law-library'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { LAW_MODULE_NAME, mountLawLibraryModule } = await imp('modules/law-library.js');

if (!check('mirror/present', 'lccc 镜像在本机可达（公开入口存在）', existsSync(join(LCCC_ROOT, 'legal_documents.csv')) && existsSync(join(LCCC_ROOT, 'SHA256SUMS')), LCCC_ROOT)) {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-c3-law-library'));
}

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-law-'));
const modulesDb = join(dataDir, 'modules', `${LAW_MODULE_NAME}.db`);

/** 装配一台「core 99 + C2 + law-library(给定 mirrorRoot)」宿主。 */
async function assemble(mirrorRoot) {
  const router = new Router();
  for (const line of BASELINE_LINES) {
    const sp = line.indexOf(' ');
    router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
  }
  mountHostCapabilitiesModule(router, {
    store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
    bus: { emit: () => ({ seq: 0 }) },
  });
  const mounted = mountLawLibraryModule(router, { dbPath: modulesDb, ...(mirrorRoot !== undefined ? { mirrorRoot } : {}) });
  const call = async (method, path, body) => {
    const resolved = router.resolve(method, path.split('?')[0]);
    if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
    try {
      return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
    } catch (err) {
      return { thrown: true, ...err };
    }
  };
  return { router, mounted, call };
}

// ---------------------------------------------------------------------------
// 2) unconfigured：无 mirrorRoot → fail-closed
// ---------------------------------------------------------------------------
console.log('== 2) unconfigured: fail-closed ==');
{
  const { mounted, call } = await assemble(undefined);
  const cap = mounted.host.capabilitiesOf(LAW_MODULE_NAME)[0];
  check('unconf/capability', '无 mirrorRoot → capability state = {status:unavailable, enabled:false}', cap?.id === 'juscite.law.library.mirror' && cap.state.status === 'unavailable' && cap.state.enabled === false, JSON.stringify(cap));
  const mirror = await call('GET', '/v1/juscite.law.library/mirror', undefined);
  const docs = await call('GET', '/v1/juscite.law.library/documents', undefined);
  check('unconf/faces-503', '三面均 capability_unavailable(503)（不猜、不落第二份数据）',
    mirror?.code === 'capability_unavailable' && mirror?.status === 503 && docs?.code === 'capability_unavailable' && docs?.status === 503,
    `mirror=${JSON.stringify({ code: mirror?.code, status: mirror?.status })} docs=${JSON.stringify({ code: docs?.code, status: docs?.status })}`);
}

// ---------------------------------------------------------------------------
// 3-5) configured：真 lccc 镜像
// ---------------------------------------------------------------------------
console.log('== 3-5) configured: real lccc mirror ==');
{
  const { mounted, call } = await assemble(LCCC_ROOT);
  const cap = mounted.host.capabilitiesOf(LAW_MODULE_NAME)[0];
  check('conf/capability', 'mirrorRoot=真 lccc → capability state = {status:available, enabled:true}', cap?.state.status === 'available' && cap.state.enabled === true, JSON.stringify(cap));

  const snap1 = await call('GET', '/v1/juscite.law.library/mirror', undefined);
  const filesOk = Array.isArray(snap1?.files) && snap1.files.length === 5 && snap1.files.every((f) => f.present && f.bytes > 0);
  check('mirror/snapshot', 'GET mirror → complete=true、5 锚点文件（4 CSV+SHA256SUMS）present 且 bytes>0',
    snap1?.complete === true && filesOk, JSON.stringify(snap1).slice(0, 300));
  check('mirror/sha-entries', `SHA256SUMS 条目数 == ${LCCC_SHA_ENTRIES}（流式计数）`, snap1?.shaEntries === LCCC_SHA_ENTRIES, `got=${snap1?.shaEntries}`);
  check('mirror/sha-self', 'SHA256SUMS 自身 sha256 == 64hex（锚点指纹）', typeof snap1?.shaSelf256 === 'string' && /^[0-9a-f]{64}$/.test(snap1.shaSelf256), String(snap1?.shaSelf256));
  check('mirror/docs-header', 'documents CSV 表头首字段 == WJBS（UTF-8 BOM 剥离，GB/T 编码主键）', snap1?.docsHeaderFields?.[0] === 'WJBS', JSON.stringify((snap1?.docsHeaderFields ?? []).slice(0, 6)));

  const latest = mounted.anchors.latest();
  check('mirror/db-landing', '锚点快照落模块自有 DB（latest 命中 root/entries）', latest?.root === LCCC_ROOT && latest.shaEntries === LCCC_SHA_ENTRIES, JSON.stringify({ root: latest?.root, entries: latest?.shaEntries }));
  const snap2 = await call('GET', '/v1/juscite.law.library/mirror', undefined);
  const latest2 = mounted.anchors.latest();
  check('mirror/db-append', '重复调用追加新快照行（漂移可对账，不覆盖历史）', snap2?.capturedAt >= snap1.capturedAt && latest2.id > latest.id, `latest id ${latest?.id} -> ${latest2?.id}`);

  const page = await call('GET', '/v1/juscite.law.library/documents?limit=5', undefined);
  const first = page?.documents?.[0];
  check('docs/limited', 'GET documents?limit=5 → header 首字段 WJBS + 5 行且字段含 WJBS/BT（500MB 级 CSV 限量流式）',
    page?.count === 5 && page.header?.[0] === 'WJBS' && (page.documents ?? []).every((d) => typeof d.WJBS === 'string' && 'BT' in d),
    `count=${page?.count} firstId=${first?.WJBS}`);

  const one = await call('GET', `/v1/juscite.law.library/documents/${encodeURIComponent(first.WJBS)}`, undefined);
  check('docs/by-id', `GET documents/:id（${String(first.WJBS).slice(0, 18)}…）→ 同 id 命中（WJBS 主键定位）`, one?.WJBS === first.WJBS && one.BT === first.BT, `gotId=${one?.WJBS}`);
  const none = await call('GET', '/v1/juscite.law.library/documents/juscite-probe-nonexistent-id', undefined);
  check('docs/notfound', 'unknown id → not_found(404)（全镜像扫描未命中，fail-closed）', none?.code === 'not_found' && none?.status === 404, JSON.stringify({ code: none?.code, status: none?.status }));

  const badCap = await assemble('D:/juscite-c3-probe-fake-mirror');
  const fakeMirror = await badCap.call('GET', '/v1/juscite.law.library/mirror', undefined);
  check('conf/fake-root', 'mirrorRoot=假目录 → capability_unavailable(503)（存在性核验 fail-closed）', fakeMirror?.code === 'capability_unavailable' && fakeMirror?.status === 503, JSON.stringify({ code: fakeMirror?.code, status: fakeMirror?.status }));

  // Config.mirrorRoot='' → apply 内收口 module_config_invalid（模块 failed）
  const emptyRoot = await (async () => {
    const r = new Router();
    mountHostCapabilitiesModule(r, { store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] }, bus: { emit: () => ({ seq: 0 }) } });
    const { createLawLibraryModule } = await imp('modules/law-library.js');
    const { ServiceRegistry, ModuleHost } = await imp('host/registry.js');
    const services = new ServiceRegistry();
    const host = new ModuleHost({ services, router: r });
    const handle = createLawLibraryModule({ dbPath: modulesDb });
    host.register(handle.module);
    const rep = await host.start({ [LAW_MODULE_NAME]: { mirrorRoot: '' } });
    return rep.failed.find((f) => f.id === LAW_MODULE_NAME)?.error ?? null;
  })();
  check('conf/empty-root', "Config.mirrorRoot='' → 模块 start failed（module_config_invalid，apply 收口）", typeof emptyRoot === 'string' && emptyRoot.includes('module_config_invalid'), String(emptyRoot).slice(0, 160));
}

// ---------------------------------------------------------------------------
// 7) spawn：stub runtime 无镜像 env → HTTP 面 503（真实装配态 fail-closed）
// ---------------------------------------------------------------------------
console.log('== 7) spawn: HTTP unconfigured (HEAD build serve-entry) ==');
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
  const rt = spawnHeadRt({ port: 18998, extraEnv: { JUSCITE_LAW_MIRROR_ROOT: 'D:/juscite-c3-probe-fake-mirror' } });
  try {
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪（env 聚合假镜像根 → serve-entry JUSCITE_LAW_MIRROR_ROOT 通路）', Boolean(ready), rt.stderr.slice(-200))) {
      const mirror = await req(rt, '/v1/juscite.law.library/mirror');
      const docs = await req(rt, '/v1/juscite.law.library/documents');
      check('spawn/fail-closed', 'HTTP 三面（mirror/documents）→ 503 capability_unavailable（env 聚合 + 真实装配态）',
        mirror.status === 503 && mirror.json?.code === 'capability_unavailable' && docs.status === 503,
        `mirror=${mirror.status}/${mirror.json?.code} docs=${docs.status}/${docs.json?.code}`);
      const dbFile = join(rt.dataDir, 'modules', 'juscite.law.library.db');
      check('spawn/db-landing', '真实装配态模块 DB 落 <dataDir>/modules/juscite.law.library.db', existsSync(dbFile), dbFile);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-law-library'));
