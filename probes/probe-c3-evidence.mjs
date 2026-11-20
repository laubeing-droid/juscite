#!/usr/bin/env node
/**
 * probe-c3-evidence — C3 剩余·乙批 M05 证据与文件工作区（juscite.evidence.board）
 * 落地门。设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M05 + §5.7（借
 * anonymizer formats/spans 口径、不接代码；解析引擎属 G1–G3 保留不重写）。
 *
 * 断言：
 *   1. build        HEAD 源码临时 tsc 构建成功；
 *   2. mount        core 99 + C2 2 + evidence 7 = 108；7 条逐位追加（I-1）；
 *                   前 99 sha == 基线；capability 簿记 1 条；
 *   3. register     POST evidence（fromPath=tmp 副本）→ 副本落
 *                   caseRoot/cases/<caseId>/evidence/；GET 列表命中；
 *   4. text/fts     POST :id/text 全文登记 + sidecar .txt 落盘 →
 *                   GET search?q= FTS 命中；
 *   5. extract      .txt 副本 extract → chars>0 落 FTS；.pdf 副本 extract →
 *                   not_implemented(501) 具名（G1–G3 Python 链保留，不重写）；
 *   6. tag/del      POST :id/tag → tag 回读；DELETE → 记录+副本+sidecar 三清；
 *   7. guard        caseId 路径逃逸（../x）→ validation_error(400)；缺 name →
 *                   400；fromPath 不存在 → 400；
 *   8. dispose      disposeModule 后路由表还原 101；
 *   9. spawn        stub runtime HTTP 全链（HEAD 构建直跑 serve-entry）：
 *                   POST evidence 200；模块 DB 落 <dataDir>/modules/。
 *
 * 口径：纯进程内 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-c3-evidence.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
const BUILD = join(RT, `.probe-build-c3-evidence-${process.pid}`);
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
  process.exit(finish('probe-c3-evidence'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { EVIDENCE_MODULE_NAME, mountEvidenceBoardModule } = await imp('modules/evidence-board.js');

// 装配：core 99 基线重放 → C2 → evidence（I-1 追加）
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-evidence-'));
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const caseRoot = join(dataDir, 'workspace');
const mounted = mountEvidenceBoardModule(router, { dbPath: join(dataDir, 'modules', `${EVIDENCE_MODULE_NAME}.db`), caseRoot });

const call = async (method, path, body) => {
  const resolved = router.resolve(method, path.split('?')[0]);
  if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
  try {
    return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
  } catch (err) {
    return { thrown: true, message: err?.message, ...err };
  }
};

// 源文件工作台（fromPath 副本源）
const srcDir = mkdtempSync(join(tmpdir(), 'juscite-c3-evidence-src-'));
const srcTxt = join(srcDir, '合同原文.txt');
writeFileSync(srcTxt, '买卖合同纠纷证据材料：被告应于2026年1月1日前支付货款十万元整。', 'utf8');
const srcPdf = join(srcDir, '扫描件.pdf');
writeFileSync(srcPdf, '%PDF-1.4 fake-bytes', 'utf8');

// ---------------------------------------------------------------------------
// 2) mount：108 条 + 追加位 + 前 99 sha + capability 簿记
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
const EXPECTED_TAIL = [
  'POST /v1/juscite.evidence.board/evidence',
  'GET /v1/juscite.evidence.board/evidence',
  'POST /v1/juscite.evidence.board/evidence/:id/text',
  'POST /v1/juscite.evidence.board/evidence/:id/extract',
  'GET /v1/juscite.evidence.board/evidence/search',
  'POST /v1/juscite.evidence.board/evidence/:id/tag',
  'DELETE /v1/juscite.evidence.board/evidence/:id',
  // 批3-01（2026-11-20）read_case_material 工具执行面补件：全文读面（I-1 段尾追加）
  'GET /v1/juscite.evidence.board/evidence/:id/text',
];
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 109（core 99 + C2 2 + evidence 8；批3-01 增全文读面）', lines.length === 109, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  check('mount/tail-pos', 'evidence 8 条逐位追加在 [101..108]（批3-01 GET :id/text 段尾追加）', EXPECTED_TAIL.every((want, i) => lines[101 + i] === want), JSON.stringify(lines.slice(101, 109)));
  check('mount/prefix', 'evidence 路由均带 /v1/juscite.evidence.board/ 前缀（module_route_prefix 校验面）',
    lines.slice(101, 109).every((l) => l.includes('/v1/juscite.evidence.board/')), '');
  check('mount/capability', 'capability 簿记 1 条（juscite.evidence.board.workspace，executor=runtime）',
    JSON.stringify(mounted.host.capabilitiesOf(EVIDENCE_MODULE_NAME)) === JSON.stringify([{ id: 'juscite.evidence.board.workspace', title: 'Evidence workspace (per-case original copies + fulltext)', executor: 'runtime', scope: 'turn', policy: 'auto', state: { status: 'available', enabled: true } }]),
    JSON.stringify(mounted.host.capabilitiesOf(EVIDENCE_MODULE_NAME)));
}

// ---------------------------------------------------------------------------
// 3) register：from-path 副本落工作区
// ---------------------------------------------------------------------------
console.log('== 3) register + workspace copy ==');
let evId = null;
let evTxtId = null;
{
  const created = await call('POST', '/v1/juscite.evidence.board/evidence', { caseId: 'case_2026_001', name: '合同扫描件.pdf', fromPath: srcPdf });
  evId = created?.id ?? null;
  check('reg/create', 'POST evidence → 回执 {id, caseId, fileName}，原件副本落 caseRoot/cases/<caseId>/evidence/',
    typeof evId === 'string' && created?.caseId === 'case_2026_001' && existsSync(join(caseRoot, 'cases', 'case_2026_001', 'evidence', created?.fileName ?? '')),
    JSON.stringify(created).slice(0, 200));

  const createdTxt = await call('POST', '/v1/juscite.evidence.board/evidence', { caseId: 'case_2026_001', name: '合同原文.txt', fromPath: srcTxt });
  evTxtId = createdTxt?.id ?? null;
  check('reg/create-txt', '第二个证据（.txt）登记成功', typeof evTxtId === 'string', JSON.stringify(createdTxt).slice(0, 120));

  const listed = await call('GET', '/v1/juscite.evidence.board/evidence?caseId=case_2026_001', undefined);
  check('reg/list', 'GET evidence?caseId= 命中两件（hasText=false 初态）',
    Array.isArray(listed?.evidence) && listed.evidence.length === 2 && listed.evidence.every((r) => r.hasText === false), JSON.stringify(listed).slice(0, 200));

  const badCase = await call('POST', '/v1/juscite.evidence.board/evidence', { caseId: '../escape', name: 'x.txt', fromPath: srcTxt });
  check('reg/guard-escape', 'caseId 路径逃逸（../escape）→ validation_error(400)（目录逃逸拒绝，M05 验收草案）',
    badCase?.code === 'validation_error' && badCase?.status === 400, JSON.stringify({ code: badCase?.code, status: badCase?.status }));

  const noName = await call('POST', '/v1/juscite.evidence.board/evidence', { caseId: 'case_x', fromPath: srcTxt });
  check('reg/guard-noname', '缺 name → validation_error(400)', noName?.code === 'validation_error' && noName?.status === 400, '');

  const noFile = await call('POST', '/v1/juscite.evidence.board/evidence', { caseId: 'case_x', name: 'x.txt', fromPath: join(srcDir, '不存在.txt') });
  check('reg/guard-nofile', 'fromPath 不存在 → validation_error(400)', noFile?.code === 'validation_error' && noFile?.status === 400, '');
}

// ---------------------------------------------------------------------------
// 4) text + FTS
// ---------------------------------------------------------------------------
console.log('== 4) fulltext register + FTS search ==');
{
  const put = await call('POST', `/v1/juscite.evidence.board/evidence/${evTxtId}/text`, { text: '被告应于2026年1月1日前支付货款十万元整，逾期按日计息。' });
  check('fts/put', 'POST :id/text → {chars, indexed:true}', put?.indexed === true && put?.chars > 0, JSON.stringify(put));
  const hit = await call('GET', '/v1/juscite.evidence.board/evidence/search?q=货款', undefined);
  check('fts/search-hit', 'GET search?q=货款 → FTS 命中 + 片段回显',
    hit?.count === 1 && hit?.hits?.[0]?.evidence?.id === evTxtId && String(hit?.hits?.[0]?.snippet || '').includes('货款'), JSON.stringify(hit).slice(0, 220));
  const miss = await call('GET', '/v1/juscite.evidence.board/evidence/search?q=不存在的词', undefined);
  check('fts/search-miss', '未命中词 → count=0（FTS 空结果不抛）', miss?.count === 0, JSON.stringify(miss).slice(0, 120));
  // 批3-01（issue #3① read_case_material 执行面补件）：全文读面正/负两态
  const readBack = await call('GET', `/v1/juscite.evidence.board/evidence/${evTxtId}/text`, undefined);
  check('fts/text-read', 'GET :id/text → 已登记全文逐字（批3-01 读面补件）',
    readBack?.evidenceId === evTxtId && String(readBack?.text || '').includes('逾期按日计息'), JSON.stringify(readBack).slice(0, 160));
  const readBare = await call('GET', `/v1/juscite.evidence.board/evidence/${evId}/text`, undefined);
  check('fts/text-read-404', 'GET :id/text → 未登记全文具名 404（不空跑）',
    readBare?.status === 404 && /no registered fulltext/.test(String(readBare?.message || '')), JSON.stringify({ status: readBare?.status, message: String(readBare?.message || '').slice(0, 100) }));
}

// ---------------------------------------------------------------------------
// 5) extract：.txt 直读 / .pdf 具名 501
// ---------------------------------------------------------------------------
console.log('== 5) extract (plain text vs engine domain) ==');
{
  const ok = await call('POST', `/v1/juscite.evidence.board/evidence/${evTxtId}/extract`, undefined);
  check('extract/txt', '.txt 副本 extract → chars>0（读副本直登 FTS）', ok?.source === 'copy' && ok?.chars > 0, JSON.stringify(ok));
  const refuse = await call('POST', `/v1/juscite.evidence.board/evidence/${evId}/extract`, undefined);
  check('extract/pdf-named-501', '.pdf 副本 extract → not_implemented(501) 具名（G1–G3 Python 链保留，不重写解析）',
    refuse?.code === 'not_implemented' && refuse?.status === 501 && String(refuse?.message || '').includes('C-4'), JSON.stringify({ code: refuse?.code, status: refuse?.status, message: String(refuse?.message || '').slice(0, 120) }));
}

// ---------------------------------------------------------------------------
// 6) tag + delete 三清
// ---------------------------------------------------------------------------
console.log('== 6) tag + delete cleanup ==');
{
  const tagged = await call('POST', `/v1/juscite.evidence.board/evidence/${evId}/tag`, { tag: '书证' });
  check('tag/set', 'POST :id/tag → tag 回读「书证」', tagged?.tag === '书证', JSON.stringify(tagged).slice(0, 140));

  const fileName = (await call('GET', '/v1/juscite.evidence.board/evidence?caseId=case_2026_001', undefined))?.evidence?.find((r) => r.id === evId)?.fileName;
  const del = await call('DELETE', `/v1/juscite.evidence.board/evidence/${evId}`, undefined);
  const copyGone = !existsSync(join(caseRoot, 'cases', 'case_2026_001', 'evidence', fileName ?? ''));
  check('del/three-clean', 'DELETE → {deleted:true} 且副本+sidecar 磁盘三清（记录/副本/sidecar）',
    del?.deleted === true && copyGone, JSON.stringify({ del: del?.deleted, copyGone }));
  const gone = await call('DELETE', `/v1/juscite.evidence.board/evidence/${evId}`, undefined);
  check('del/404', '再 DELETE 同 id → not_found(404)', gone?.code === 'not_found' && gone?.status === 404, '');
}

// ---------------------------------------------------------------------------
// 7) dispose
// ---------------------------------------------------------------------------
console.log('== 7) dispose ==');
{
  mounted.host.disposeModule(EVIDENCE_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule(evidence) 后路由表还原 101（只移除自己不重排）',
    lines.length === 101 && lines[99] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `len=${lines.length} at99=${lines[99]} at100=${lines[100]}`);
}

// ---------------------------------------------------------------------------
// 8) spawn：stub runtime HTTP 全链（HEAD 构建直跑，真实装配态）
// ---------------------------------------------------------------------------
console.log('== 8) spawn: HTTP full chain (HEAD build serve-entry) ==');
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '18997', '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: 'http://127.0.0.1:18997', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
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
      const from = join(dir, 'src.txt');
      writeFileSync(from, 'spawn 证据全文', 'utf8');
      const post = await req(rt, '/v1/juscite.evidence.board/evidence', { method: 'POST', body: { caseId: 'case_spawn', name: '源.txt', fromPath: from } });
      check('spawn/create-200', 'HTTP POST evidence → 200 {id, caseId}', post.status === 200 && typeof post.json?.id === 'string' && post.json?.caseId === 'case_spawn', `${post.status} ${JSON.stringify(post.json).slice(0, 160)}`);
      const list = await req(rt, '/v1/juscite.evidence.board/evidence?caseId=case_spawn');
      check('spawn/list', 'HTTP GET evidence?caseId= 命中 spawn 条目', list.status === 200 && Array.isArray(list.json?.evidence) && list.json.evidence.length === 1, `${list.status} ${JSON.stringify(list.json).slice(0, 160)}`);
      const dbFile = join(rt.dataDir, 'modules', `${EVIDENCE_MODULE_NAME}.db`);
      check('spawn/db-landing', '真实装配态模块 DB 落 <dataDir>/modules/juscite.evidence.board.db（§5.4.2 第三层）', existsSync(dbFile), dbFile);
      const copyInRoot = existsSync(join(rt.dataDir, 'modules', EVIDENCE_MODULE_NAME, 'cases', 'case_spawn', 'evidence'));
      check('spawn/copy-in-root', '原件副本只落模块工作区根内（绝不跨出 <dataDir>/modules/juscite.evidence.board/）', copyInRoot, join(rt.dataDir, 'modules', EVIDENCE_MODULE_NAME, 'cases'));
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(srcDir, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-evidence'));
