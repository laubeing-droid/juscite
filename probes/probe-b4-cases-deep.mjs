#!/usr/bin/env node
/**
 * probe-b4-cases-deep — B4 后续 M01 案件主档 7 通道落地门（juscite.cases.registry
 * 深水区第二站）。设计依据 = docs/internal/port-plan-modular-20261117.md §3.2 M01 #11-#17
 * + §5.3 M01 注册方式行 + §9.3 B4 后续行（台账编号引用正本）。
 *
 * 通道 → 断言（逐通道）：
 *   #13 defaultFolder       GET /import/default-folder → base == 模块案件文件区根
 *                           （壳侧 app.getPath 原语不属 runtime，语义 = caseRoot）；
 *   #14 scanImportFolder    POST /import/scan：PARSEABLE_EXTS 六类白名单、深度 2
 *                           （一层子目录）、点文件/点目录跳过、20MB 上用具名
 *                           warning、100 文件截断具名 warning、重名 _N 展开、
 *                           子目录深层不递归；folderPath 缺失/相对/盘符根/不存在
 *                           /文件路径 → 各自 400；零落库（案件数不变）；
 *   #11 importFromFolder    POST /import：目录→新案（title=目录名、stage='导入'）
 *                           + 材料复制进案件文件区 evidence/（字节等同断言）+
 *                           parseStatus 恒 'deferred'（解析执行面属 M05/M04，具名
 *                           不冒充）+ 审计 case.importFolder（宿主注入 stub 落
 *                           应回执）；空目录 → 400 且零建案；二次导入 → 新案独立；
 *   #16 createFromFolder    POST /import/create：title=目录名 + owner 落档 +
 *                           skipDirs=四子目录（工作区脚手架不回吞）+ 空目录（仅
 *                           脚手架名目录）→ ok:true + import:null 不抛（原版两
 *                           通道空目录行为差异照搬）+ 审计 case.create；
 *   #12 autoFill            POST /cases/:id/autofill：数据面（请求落
 *                           case_ai_requests + 状态机 pending→bridge_missing +
 *                           error_code=ai_bridge_not_wired）→ 具名 501
 *                           not_implemented（执行面 = B5 M07 脱敏会话 + 批6a
 *                           M12 桥，不冒充已接桥）；案件不存在 → 404 且零落账；
 *   #15 analyzeImportFolder POST /import/analyze：同数据面形态（targetPath 落
 *                           账）；坏路径 → 400 且零落账；
 *   #17 recognizeContract   POST /recognize-contract（from-path 语义；文件框
 *                           dialog 属壳侧 host.file-dialog）：filePath 缺失/
 *                           相对/不存在/扩展名白名单外/超 20MB → 各自 400 零落
 *                           账；合法 → 501 + 落账 kind=recognizeContract；
 *   数据面台账              GET /ai-requests：kinds 三通道可列出且 bridgeWired
 *                           全 false + bridgePending 具名 B5 M07/批6a M12 + 台账
 *                           逐行可查 + kind 过滤 + 非法 kind → 400。
 *
 * 另断言：mount（core 99 + C2 2 + cases 28 = 129，新 8 条逐位追加在 [121..128]，
 * I-1；前 98 sha == 基线）；dispose 还原 101；stub runtime HTTP 全链（真实装配
 * 态：default-folder/import/autofill/ai-requests 四面 200/501 实测 + 模块 DB 落
 * <dataDir>/modules/）。
 *
 * 口径：纯进程内 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-b4-cases-deep.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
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
const BUILD = join(RT, `.probe-build-b4-cases-${process.pid}`);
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
  process.exit(finish('probe-b4-cases-deep'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { CASES_MODULE_NAME, mountCasesRegistryModule } = await imp('modules/cases-registry.js');

// 装配：core 99 基线重放 → C2 → cases（I-1 追加；auditAppend 注入 stub 落账）
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b4-cases-'));
const caseRoot = join(dataDir, 'modules', CASES_MODULE_NAME, 'cases');
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const auditTrail = [];
const mounted = mountCasesRegistryModule(router, {
  dbPath: join(dataDir, 'modules', `${CASES_MODULE_NAME}.db`),
  caseRoot,
  hooks: {
    auditAppend: (input) => { auditTrail.push(input); return { seq: auditTrail.length }; },
  },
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
// 2) mount：129 条 + 新 8 条逐位追加 [121..128] + 前 98 sha
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
const B4_TAIL = [
  'POST /v1/juscite.cases.registry/import/scan',
  'GET /v1/juscite.cases.registry/import/default-folder',
  'POST /v1/juscite.cases.registry/import',
  'POST /v1/juscite.cases.registry/import/create',
  'POST /v1/juscite.cases.registry/cases/:id/autofill',
  'POST /v1/juscite.cases.registry/import/analyze',
  'POST /v1/juscite.cases.registry/recognize-contract',
  'GET /v1/juscite.cases.registry/ai-requests',
];
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  // 批6-04（issue #18）：core 99→98 退役减行重锚；129→130 修正=批5-02 cases
  // manifest 2 条模块段内追加（本探针批2 后未随批5-02 同步的存量漂移，同批对齐）
  check('mount/count', '路由表 == 130（core 98 + C2 2 + cases 30【28 + 批5-02 manifest 2】）', lines.length === 130, `len=${lines.length}`);
  check('mount/first99-sha', '前 98 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 98)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 98))}`);
  check('mount/b4-tail-pos', 'B4 后续 8 条逐位追加在 [121..128]（模块段尾 I-1；import 家族/recognize-contract/ai-requests 与 /cases/:id 单参段字面量不同位，无遮蔽对）',
    B4_TAIL.every((want, i) => lines[120 + i] === want), JSON.stringify(lines.slice(121, 129)));
}

// ---------------------------------------------------------------------------
// 3) #13 defaultFolder
// ---------------------------------------------------------------------------
console.log('== 3) #13 cases:defaultFolder ==');
{
  const df = await call('GET', '/v1/juscite.cases.registry/import/default-folder', undefined);
  check('ch13/default-folder', '#13 GET /import/default-folder → {base} == 模块案件文件区根（壳侧 app.getPath 原语不属 runtime，语义 = caseRoot）',
    df?.base === caseRoot, JSON.stringify({ base: df?.base, want: caseRoot }));
}

// ---------------------------------------------------------------------------
// 4) #14 scanImportFolder
// ---------------------------------------------------------------------------
console.log('== 4) #14 cases:scanImportFolder ==');
const srcDir = join(dataDir, 'import-src');
let scanCaseCountBefore = 0;
{
  mkdirSync(join(srcDir, 'sub'), { recursive: true });
  mkdirSync(join(srcDir, 'sub', 'sub2'), { recursive: true });
  mkdirSync(join(srcDir, '.dotdir'), { recursive: true });
  writeFileSync(join(srcDir, 'a.txt'), '起诉状正文甲');
  writeFileSync(join(srcDir, 'b.pdf'), '%PDF-1.4 fake');
  writeFileSync(join(srcDir, 'dup.txt'), '根目录重名');
  writeFileSync(join(srcDir, 'image.png'), 'not-parseable');
  writeFileSync(join(srcDir, '.hidden.txt'), 'dotfile');
  writeFileSync(join(srcDir, 'big.txt'), Buffer.alloc(20 * 1024 * 1024 + 1, 65));
  writeFileSync(join(srcDir, 'sub', 'c.txt'), '子目录一层');
  writeFileSync(join(srcDir, 'sub', 'dup.txt'), '子目录重名');
  writeFileSync(join(srcDir, 'sub', 'sub2', 'deep.txt'), '深层不递归');
  writeFileSync(join(srcDir, '.dotdir', 'd.txt'), '点目录内');

  const scan = await call('POST', '/v1/juscite.cases.registry/import/scan', { folderPath: srcDir });
  const names = scan?.names ?? [];
  check('ch14/scan-basic', '#14 POST /import/scan → ok + folderPath 归一 + 白名单命中（a.txt/b.pdf/dup.txt/sub/c.txt/sub/dup.txt）+ 深层/点项/白名单外/超限排除',
    scan?.ok === true && scan?.folderPath === srcDir && scan?.count === 5
      && ['a.txt', 'b.pdf', 'dup.txt', 'c.txt', 'dup_2.txt'].every((n) => names.includes(n))
      && !names.includes('deep.txt') && !names.includes('d.txt') && !names.includes('image.png') && !names.includes('.hidden.txt') && !names.includes('big.txt'),
    JSON.stringify(scan).slice(0, 400));
  check('ch14/scan-warnings', '#14 超限具名 warning（20MB 跳过）不抛错', (scan?.warnings ?? []).some((w) => w.includes('big.txt') && w.includes('20MB')), JSON.stringify(scan?.warnings));

  const truncDir = join(dataDir, 'trunc-src');
  mkdirSync(truncDir, { recursive: true });
  for (let i = 0; i < 101; i++) writeFileSync(join(truncDir, `f${String(i).padStart(3, '0')}.txt`), 'x');
  const trunc = await call('POST', '/v1/juscite.cases.registry/import/scan', { folderPath: truncDir });
  check('ch14/scan-truncate', '#14 100 文件上限截断 → count==100 + 具名 warning',
    trunc?.count === 100 && (trunc?.warnings ?? []).some((w) => w.includes('100')), JSON.stringify({ count: trunc?.count, warnings: trunc?.warnings }));

  scanCaseCountBefore = mounted.store.count();
  const noPath = await call('POST', '/v1/juscite.cases.registry/import/scan', {});
  const relPath = await call('POST', '/v1/juscite.cases.registry/import/scan', { folderPath: 'relative/path' });
  const driveRoot = await call('POST', '/v1/juscite.cases.registry/import/scan', { folderPath: 'C:\\' });
  const missing = await call('POST', '/v1/juscite.cases.registry/import/scan', { folderPath: join(dataDir, 'no-such-dir') });
  const aFile = await call('POST', '/v1/juscite.cases.registry/import/scan', { folderPath: join(srcDir, 'a.txt') });
  check('ch14/scan-negative', '#14 路径闸：缺失/相对/盘符根/不存在/文件路径 → 各自 validation_error(400) 且零落库（resolveImportSource 语义）',
    noPath?.code === 'validation_error' && noPath?.status === 400
      && relPath?.code === 'validation_error' && String(relPath?.message).includes('绝对路径')
      && driveRoot?.code === 'validation_error' && String(driveRoot?.message).includes('盘符根')
      && missing?.code === 'validation_error' && String(missing?.message).includes('不存在')
      && aFile?.code === 'validation_error'
      && mounted.store.count() === scanCaseCountBefore,
    JSON.stringify({ noPath: noPath?.code, relPath: relPath?.message, driveRoot: driveRoot?.message, missing: missing?.code, aFile: aFile?.code, cases: mounted.store.count() }));
}

// ---------------------------------------------------------------------------
// 5) #11 importFromFolder
// ---------------------------------------------------------------------------
console.log('== 5) #11 cases:importFromFolder ==');
let importedCaseId = null;
{
  auditTrail.length = 0;
  const imported = await call('POST', '/v1/juscite.cases.registry/import', { folderPath: srcDir });
  importedCaseId = imported?.caseId ?? null;
  const names = (imported?.files ?? []).map((f) => f.name);
  check('ch11/import-basic', '#11 POST /import → {caseId, case, files}：title=目录名 + stage=导入 + 5 文件落位',
    typeof importedCaseId === 'string' && imported?.case?.title === basename(srcDir) && imported?.case?.stage === '导入' && imported?.case?.id === importedCaseId && imported?.files?.length === 5,
    JSON.stringify(imported).slice(0, 300));
  check('ch11/import-copy', '#11 材料复制进案件文件区 evidence/ 且字节等同（a.txt 内容对读 + dup_2.txt 重名展开落盘）',
    readFileSync(join(caseRoot, importedCaseId, 'evidence', 'a.txt'), 'utf8') === '起诉状正文甲'
      && existsSync(join(caseRoot, importedCaseId, 'evidence', 'dup_2.txt'))
      && readFileSync(join(caseRoot, importedCaseId, 'evidence', 'dup_2.txt'), 'utf8') === '子目录重名',
    join(caseRoot, importedCaseId, 'evidence'));
  check('ch11/import-deferred', '#11 parseStatus 恒 deferred（解析执行面属 M05/M04 具名不冒充）+ kind 白名单映射',
    (imported?.files ?? []).every((f) => f.parseStatus === 'deferred' && ['plain', 'pdf'].includes(f.kind))
      && names.find((n) => n === 'b.pdf') !== undefined && (imported?.files ?? []).find((f) => f.name === 'b.pdf')?.kind === 'pdf',
    JSON.stringify(imported?.files));
  check('ch11/import-audit', '#11 审计联动（宿主注入 auditAppend）→ kind=case.importFolder + subject=caseId',
    auditTrail.length === 1 && auditTrail[0]?.kind === 'case.importFolder' && auditTrail[0]?.subject === importedCaseId && auditTrail[0]?.payload?.files === 5,
    JSON.stringify(auditTrail));

  const second = await call('POST', '/v1/juscite.cases.registry/import', { folderPath: srcDir });
  check('ch11/import-second', '#11 二次导入 → 新案独立（caseId 不同 + 新案 evidence 目录独立 5 文件）',
    typeof second?.caseId === 'string' && second.caseId !== importedCaseId
      && existsSync(join(caseRoot, second.caseId, 'evidence', 'a.txt')),
    JSON.stringify({ first: importedCaseId, second: second?.caseId }));

  const emptyDir = join(dataDir, 'empty-src');
  mkdirSync(emptyDir, { recursive: true });
  const before = mounted.store.count();
  const empty = await call('POST', '/v1/juscite.cases.registry/import', { folderPath: emptyDir });
  check('ch11/import-empty-400', '#11 空目录 → validation_error(400)（原版 importCaseFromFolder 同款抛错）且零建案',
    empty?.code === 'validation_error' && String(empty?.message).includes('未找到可解析') && mounted.store.count() === before,
    JSON.stringify({ code: empty?.code, msg: empty?.message, cases: mounted.store.count() }));
}

// ---------------------------------------------------------------------------
// 6) #16 createFromFolder
// ---------------------------------------------------------------------------
console.log('== 6) #16 cases:createFromFolder ==');
{
  const wsDir = join(dataDir, 'ws-src');
  mkdirSync(join(wsDir, 'documents'), { recursive: true });
  mkdirSync(join(wsDir, 'notes'), { recursive: true });
  writeFileSync(join(wsDir, 'real.txt'), '真材料');
  writeFileSync(join(wsDir, 'documents', 'scaffold.txt'), '脚手架不回吞');

  auditTrail.length = 0;
  const created = await call('POST', '/v1/juscite.cases.registry/import/create', { folderPath: wsDir, owner: '律师乙' });
  const wsCaseId = created?.case?.id ?? null;
  check('ch16/create-basic', '#16 POST /import/create → {ok, case, import}：title=目录名 + owner 落档 + stage=intake + 真材料落位',
    created?.ok === true && created?.case?.title === basename(wsDir) && created?.case?.owner === '律师乙' && created?.case?.stage === 'intake'
      && created?.import?.files?.length === 1 && created?.import?.files?.[0]?.name === 'real.txt',
    JSON.stringify(created).slice(0, 300));
  check('ch16/create-skipdirs', '#16 扫描 skipDirs=四子目录（documents/notes 脚手架不回吞——原版 importFolderMaterials 同款）',
    existsSync(join(caseRoot, wsCaseId, 'evidence', 'real.txt')) && !existsSync(join(caseRoot, wsCaseId, 'evidence', 'scaffold.txt')),
    join(caseRoot, wsCaseId, 'evidence'));
  check('ch16/create-audit', '#16 审计 kind=case.create + via=createFromFolder（原版 audit detail 语义迁移）',
    auditTrail.length === 1 && auditTrail[0]?.kind === 'case.create' && auditTrail[0]?.subject === wsCaseId && auditTrail[0]?.payload?.via === 'createFromFolder',
    JSON.stringify(auditTrail));

  auditTrail.length = 0;
  const scaffoldOnly = join(dataDir, 'scaffold-src');
  mkdirSync(join(scaffoldOnly, 'documents'), { recursive: true });
  mkdirSync(join(scaffoldOnly, 'notes'), { recursive: true });
  writeFileSync(join(scaffoldOnly, 'documents', 'x.txt'), '只在脚手架目录里');
  const emptyish = await call('POST', '/v1/juscite.cases.registry/import/create', { folderPath: scaffoldOnly });
  check('ch16/create-empty-null', '#16 空（仅脚手架名目录）→ ok:true + import:null 不抛（原版 importFolderMaterials 空返 void 0 同款——与 #11 的差异照搬）',
    emptyish?.ok === true && emptyish?.import === null && typeof emptyish?.case?.id === 'string' && auditTrail.length === 1 && auditTrail[0]?.payload?.files === 0,
    JSON.stringify(emptyish).slice(0, 200));
}

// ---------------------------------------------------------------------------
// 7) #12 autoFill（数据面 + 具名 501）
// ---------------------------------------------------------------------------
console.log('== 7) #12 cases:autoFill (data plane) ==');
{
  const before = mounted.store.listAiRequests().length;
  const res = await call('POST', `/v1/juscite.cases.registry/cases/${importedCaseId}/autofill`, undefined);
  check('ch12/autofill-501', '#12 POST /cases/:id/autofill → 具名 501 not_implemented（执行面 = B5 M07 脱敏 + 批6a M12 桥；不冒充已接桥）+ requestId 回执',
    res?.code === 'not_implemented' && res?.status === 501 && String(res?.message).includes('bridge_missing') && String(res?.message).includes('M12')
      && typeof res?.details?.requestId === 'string',
    JSON.stringify({ code: res?.code, status: res?.status, msg: res?.message, details: res?.details }));

  const row = mounted.store.getAiRequest(res?.details?.requestId);
  check('ch12/autofill-ledger', '#12 请求持久化：case_ai_requests 行 kind=autoFill + case_id 具名 + 状态机 pending→bridge_missing + error_code=ai_bridge_not_wired',
    row?.kind === 'autoFill' && row?.caseId === importedCaseId && row?.status === 'bridge_missing' && row?.errorCode === 'ai_bridge_not_wired' && row?.result === null,
    JSON.stringify(row));

  const nf = await call('POST', '/v1/juscite.cases.registry/cases/case_missing/autofill', undefined);
  check('ch12/autofill-404-no-row', '#12 案件不存在 → not_found(404) 且零落账（well-formed 先行校验）',
    nf?.code === 'not_found' && nf?.status === 404 && mounted.store.listAiRequests().length === before + 1,
    JSON.stringify({ code: nf?.code, ledger: mounted.store.listAiRequests().length }));
}

// ---------------------------------------------------------------------------
// 8) #15 analyzeImportFolder（数据面 + 具名 501）
// ---------------------------------------------------------------------------
console.log('== 8) #15 cases:analyzeImportFolder (data plane) ==');
{
  const before = mounted.store.listAiRequests().length;
  const res = await call('POST', '/v1/juscite.cases.registry/import/analyze', { folderPath: srcDir });
  check('ch15/analyze-501', '#15 POST /import/analyze → 具名 501 not_implemented + requestId（数据面：targetPath 落账）',
    res?.code === 'not_implemented' && res?.status === 501 && typeof res?.details?.requestId === 'string',
    JSON.stringify({ code: res?.code, status: res?.status, details: res?.details }));
  const row = mounted.store.getAiRequest(res?.details?.requestId);
  check('ch15/analyze-ledger', '#15 请求持久化：kind=analyzeImportFolder + targetPath=归一源目录 + bridge_missing',
    row?.kind === 'analyzeImportFolder' && row?.targetPath === srcDir && row?.status === 'bridge_missing' && row?.caseId === null,
    JSON.stringify(row));

  const bad = await call('POST', '/v1/juscite.cases.registry/import/analyze', { folderPath: join(dataDir, 'no-such-dir') });
  check('ch15/analyze-negative', '#15 坏路径 → validation_error(400) 且零落账',
    bad?.code === 'validation_error' && mounted.store.listAiRequests().length === before + 1,
    JSON.stringify({ code: bad?.code, ledger: mounted.store.listAiRequests().length }));
}

// ---------------------------------------------------------------------------
// 9) #17 recognizeContract（from-path 数据面 + 具名 501）
// ---------------------------------------------------------------------------
console.log('== 9) #17 cases:recognizeContract (from-path data plane) ==');
{
  const before = mounted.store.listAiRequests().length;
  const contractPath = join(srcDir, 'a.txt');
  const res = await call('POST', '/v1/juscite.cases.registry/recognize-contract', { filePath: contractPath });
  check('ch17/recognize-501', '#17 POST /recognize-contract（from-path；文件框 dialog 属壳侧 host.file-dialog）→ 具名 501 + requestId',
    res?.code === 'not_implemented' && res?.status === 501 && typeof res?.details?.requestId === 'string',
    JSON.stringify({ code: res?.code, status: res?.status, details: res?.details }));
  const row = mounted.store.getAiRequest(res?.details?.requestId);
  check('ch17/recognize-ledger', '#17 请求持久化：kind=recognizeContract + targetPath 合同路径 + bridge_missing',
    row?.kind === 'recognizeContract' && row?.targetPath === contractPath && row?.status === 'bridge_missing',
    JSON.stringify(row));

  const noFile = await call('POST', '/v1/juscite.cases.registry/recognize-contract', {});
  const rel = await call('POST', '/v1/juscite.cases.registry/recognize-contract', { filePath: 'rel.txt' });
  const missing = await call('POST', '/v1/juscite.cases.registry/recognize-contract', { filePath: join(dataDir, 'no-such.pdf') });
  const badExt = await call('POST', '/v1/juscite.cases.registry/recognize-contract', { filePath: join(srcDir, 'image.png') });
  const bigDir = join(dataDir, 'big-contract');
  mkdirSync(bigDir, { recursive: true });
  const bigPath = join(bigDir, 'big.txt');
  writeFileSync(bigPath, Buffer.alloc(20 * 1024 * 1024 + 1, 66));
  const tooBig = await call('POST', '/v1/juscite.cases.registry/recognize-contract', { filePath: bigPath });
  check('ch17/recognize-negative', '#17 路径闸：缺失/相对/不存在/扩展名白名单外/超 20MB → 各自 400 且零落账（resolveContractSource 语义）',
    noFile?.code === 'validation_error' && rel?.code === 'validation_error' && String(rel?.message).includes('绝对路径')
      && missing?.code === 'validation_error' && String(missing?.message).includes('不存在')
      && badExt?.code === 'validation_error' && String(badExt?.message).includes('格式')
      && tooBig?.code === 'validation_error' && String(tooBig?.message).includes('20MB')
      && mounted.store.listAiRequests().length === before + 1,
    JSON.stringify({ noFile: noFile?.code, rel: rel?.message, missing: missing?.code, badExt: badExt?.message, tooBig: tooBig?.message, ledger: mounted.store.listAiRequests().length }));
}

// ---------------------------------------------------------------------------
// 10) 数据面台账：GET /ai-requests（通道可列出 + 台账可查 + kind 过滤）
// ---------------------------------------------------------------------------
console.log('== 10) ai-requests ledger face ==');
{
  const ledger = await call('GET', '/v1/juscite.cases.registry/ai-requests', undefined);
  const kinds = ledger?.kinds ?? [];
  check('ledger/kinds', 'GET /ai-requests → kinds 三通道可列出（#12/#15/#17 路由具名）且 bridgeWired 全 false（不冒充已接桥）',
    kinds.length === 3 && kinds.map((k) => k.kind).join(',') === 'autoFill,analyzeImportFolder,recognizeContract'
      && kinds.every((k) => k.bridgeWired === false) && kinds.every((k) => typeof k.route === 'string' && k.route.startsWith('POST ')),
    JSON.stringify(kinds));
  check('ledger/pending-note', 'bridgePending 具名 B5 M07 + 批6a M12（顺延去向可审计）',
    String(ledger?.bridgePending ?? '').includes('B5 M07') && String(ledger?.bridgePending ?? '').includes('M12'),
    JSON.stringify({ bridgePending: ledger?.bridgePending }));
  check('ledger/rows', '台账逐行可查：count == 三通道落账总数（autoFill 1 + analyze 1 + recognize 1）且 status 全 bridge_missing',
    ledger?.count === 3 && (ledger?.requests ?? []).every((r) => r.status === 'bridge_missing'),
    JSON.stringify({ count: ledger?.count }));
  const filtered = await call('GET', '/v1/juscite.cases.registry/ai-requests?kind=autoFill', undefined);
  check('ledger/kind-filter', 'kind 过滤 → 只余 autoFill 行', filtered?.count === 1 && filtered?.requests?.every((r) => r.kind === 'autoFill'), JSON.stringify({ count: filtered?.count }));
  const badK = await call('GET', '/v1/juscite.cases.registry/ai-requests?kind=nope', undefined);
  check('ledger/kind-bad', '非法 kind 过滤 → validation_error(400)', badK?.code === 'validation_error' && badK?.status === 400, JSON.stringify({ code: badK?.code }));
}

// ---------------------------------------------------------------------------
// 11) dispose
// ---------------------------------------------------------------------------
console.log('== 11) dispose ==');
{
  mounted.host.disposeModule(CASES_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule(cases) 后路由表还原 101（28 条全退，只移除自己不重排）',
    lines.length === 100 && lines[98] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[99] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `len=${lines.length} at98=${lines[98]} at99=${lines[99]}`);
}

// ---------------------------------------------------------------------------
// 12) spawn：stub runtime HTTP 全链（HEAD 构建直跑，真实装配态）
// ---------------------------------------------------------------------------
console.log('== 12) spawn: HTTP full chain (HEAD build serve-entry) ==');
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-b4-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '18995', '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: 'http://127.0.0.1:18995', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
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
      const df = await req(rt, '/v1/juscite.cases.registry/import/default-folder');
      check('spawn/default-folder-200', 'HTTP GET /import/default-folder → 200 {base == 真实装配态模块文件区根}',
        df.status === 200 && df.json?.base === join(dir, 'modules', CASES_MODULE_NAME, 'cases'), `${df.status} ${JSON.stringify(df.json)}`);

      const spawnSrc = join(dir, 'spawn-src');
      mkdirSync(spawnSrc, { recursive: true });
      writeFileSync(join(spawnSrc, 'm.txt'), 'spawn 材料庚');
      const imp2 = await req(rt, '/v1/juscite.cases.registry/import', { method: 'POST', body: { folderPath: spawnSrc } });
      check('spawn/import-200', 'HTTP POST /import（真实装配态 auditAppend 已注入）→ 200 {caseId, files, parseStatus=deferred}',
        imp2.status === 200 && typeof imp2.json?.caseId === 'string' && imp2.json?.files?.[0]?.parseStatus === 'deferred', `${imp2.status} ${JSON.stringify(imp2.json).slice(0, 220)}`);

      const af = await req(rt, `/v1/juscite.cases.registry/cases/${imp2.json?.caseId}/autofill`, { method: 'POST' });
      check('spawn/autofill-501', 'HTTP POST /cases/:id/autofill → 501 not_implemented（真实装配态具名拒绝）',
        af.status === 501 && af.json?.code === 'not_implemented', `${af.status} ${JSON.stringify(af.json).slice(0, 220)}`);

      const ledger = await req(rt, '/v1/juscite.cases.registry/ai-requests');
      check('spawn/ai-requests-200', 'HTTP GET /ai-requests → 200 台账含 autoFill 行（bridge_missing 落库）',
        ledger.status === 200 && ledger.json?.count >= 1 && ledger.json?.requests?.[0]?.status === 'bridge_missing', `${ledger.status} ${JSON.stringify(ledger.json).slice(0, 220)}`);

      const dbFile = join(rt.dataDir, 'modules', `${CASES_MODULE_NAME}.db`);
      check('spawn/db-landing', '真实装配态模块 DB 落 <dataDir>/modules/juscite.cases.registry.db（case_ai_requests 表随建）', existsSync(dbFile), dbFile);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-b4-cases-deep'));
