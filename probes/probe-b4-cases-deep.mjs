#!/usr/bin/env node
/**
 * probe-b4-cases-deep — #124 案件域搬迁批1b（主-5 小木作搬迁；登记单规则 4）：
 * cases 域 B4 后续 8 通道承接门（import 家族/default-folder/autofill·analyze·
 * recognize-contract 数据面/ai-requests 台账 + 审计随迁）。承接面 = cases DSH
 * 插件 /api/juscite-cases/*（原 runtime 8 通道随模块退役；审计改插件域
 * audit_events 账 + GET /audit-events 合并只读面）。
 *
 * 断言（原 chNN 编号沿用，语义逐位保持）：
 *   1. build       HEAD 源码临时 tsc 构建成功；
 *   2. mount       真宿主 mountPackage 单包挂载 → cases 包恰 491 条 exact 路由（唯一，含 P07-W02 新增逐路逐法）；
 *   3. ch13        GET /import/default-folder → base == 案件文件区根（插件侧同路径）；
 *   4. ch14        scan：白名单/深层/点项/超限排除+重名 _N 展开+20MB 具名 warning
 *                  +100 上限截断+路径闸五档 400 且零落库；
 *   5. ch11        import：title=目录名+stage=导入+5 文件复制字节等同+重名展开+
 *                  parseStatus=deferred+审计 case.importFolder（subject+files=5）+
 *                  二传同案 alreadyCommitted（P01-W50 幂等契约）+ 相同五件独立目录新案独立+空目录 400 零建案；
 *   6. ch16        create：owner 落档+skipDirs 四子目录不回吞+审计 case.create
 *                  via=createFromFolder+仅脚手架目录 import:null 不抛（files=0）；
 *   7. ch12        autofill → 具名 501+台账落 case_ai_requests（bridge_missing/
 *                  ai_bridge_not_wired）+案件不存在 404 零落账；
 *   8. ch15        analyze → 具名 501+targetPath 落账+坏路径 400 零落账；
 *   9. ch17        recognize-contract（P07-W02 已接真数据面）：缺宿主具名 503 dependency_unavailable+requestId
 *                  +targetPath 合同路径落账（failed/dependency_unavailable）+路径闸五档 400 零落账
 *                  （绝对/不存在/白名单外/超 20MB）；另两路 501 保留；
 *  10. ledger      GET /ai-requests → kinds 三通道（#17 bridgeWired:true，另两路 false）+bridgePending
 *                  具名+台账行数=三通道落账（#17 failed，另两路 bridge_missing）+kind 过滤+非法 kind 400；
 *  11. dispose     disposeAll 后 G2 柜台清空；
 *  12. spawn       stub runtime HTTP 全链：等 dsh plugins ready phase=final → default-folder 200/import 200/
 *                  autofill 501/ai-requests 200/recognize-contract 真实宿主回包 200（离线兜底标注）/
 *                  DB 落旧路径/旧 runtime 路由 404。
 *
 * 口径：纯进程内真宿主 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-b4-cases-deep.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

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

const CASES_MODULE_NAME = 'juscite.cases.registry';
const CASES_PLUGIN = 'juscite.bridge.juscite-cases';
const API = '/api/juscite-cases';
const PLUGIN_API = '/v1/dsh/plugin-api/api/juscite-cases';

// mountPackage 单包挂载（宿主 stage() 自带拷贝+junction；仓内包目录直挂=不牵全池 staging）
const PLUGIN_DIR = join(REPO_ROOT, 'plugins', 'dsh-engine', 'cases');

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b4-cases-'));
const caseRoot = join(dataDir, 'modules', CASES_MODULE_NAME, 'cases');
process.env.JUSCITE_DATA_DIR = dataDir;

console.log('== 2) mount: plugin registry face (single-package mountPackage) ==');
const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { DshPluginHost } = await imp('host/dsh/host.js');

const store = openStore(dataDir);
const bus = new EventBus(store);
const gate = new ApprovalGate(store, bus, { timeoutMs: 120_000 });
const userInputGate = new UserInputGate();
const host = new DshPluginHost({
  dataDir, store, bus, gate, userInputGate,
  approvalPolicy: 'auto',
  registerToolNames: () => {}, registerToolPolicies: () => {},
});
await host.mountPackage(PLUGIN_DIR);

const routeOf = (path) => host.connectionFetchRoutesList().find((r) => r.path === path);
const call = async (method, pathWithQuery, body) => {
  const path = pathWithQuery.split('?')[0];
  const route = routeOf(path);
  if (!route) return { __status: 'no-route' };
  const res = await route.fetch(new Request(`http://127.0.0.1${pathWithQuery}`, {
    method,
    ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}),
  }));
  return { ...(await res.json().catch(() => null)), __status: res.status };
};
const casesCount = async () => (await call('GET', `${API}/cases?limit=500`))?.count ?? -1;
const aiCount = async () => (await call('GET', `${API}/ai-requests`))?.count ?? -1;
const auditOf = async (kind) => (await call('GET', `${API}/audit-events?kind=${encodeURIComponent(kind)}&limit=100`))?.events ?? [];

{
  const routes = host.connectionFetchRoutesList().filter((r) => r.pluginId === CASES_PLUGIN);
  const lines = routes.map((r) => r.path);
  const expectMethods = {
    [`${API}/recognize-contract`]: 'POST',
    [`${API}/recognize-contract/apply`]: 'POST',
    [`${API}/recognize-contract/cancel`]: 'POST',
    [`${API}/contract-terms`]: 'GET,HEAD',
    [`${API}/case-analysis/fact-candidates`]: 'GET,HEAD,POST',
    [`${API}/case-analysis/blockers`]: 'GET,HEAD',
    [`${API}/extraction/health`]: 'GET,HEAD',
    [`${API}/extraction/overrides`]: 'POST',
  };
  const methodOk = Object.entries(expectMethods).every(([path, methods]) => {
    const hit = routes.filter((r) => r.path === path);
    return hit.length === 1 && hit[0].methods.join(',') === methods;
  });
  check('mount/count', 'cases 包挂载恰 822 条 exact 路由（唯一，含 P07-W02 新增逐路逐法：recognize-contract/apply/cancel、contract-terms、fact-candidates、blockers、extraction/health）',
    lines.length === 822 && new Set(lines).size === 822 && methodOk,
    JSON.stringify({ len: lines.length, unique: new Set(lines).size, methodOk }));
}

console.log('== 3) #13 cases:defaultFolder ==');
{
  const df = await call('GET', `${API}/import/default-folder`, undefined);
  check('ch13/default-folder', '#13 GET /import/default-folder → {base} == 承接面案件文件区根（路径=runtime 旧路径不变）',
    df?.base === caseRoot, JSON.stringify({ base: df?.base, want: caseRoot }));
}

console.log('== 4) #14 cases:scanImportFolder ==');
const srcDir = join(dataDir, 'import-src');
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

  const scan = await call('POST', `${API}/import/scan`, { folderPath: srcDir });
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
  const trunc = await call('POST', `${API}/import/scan`, { folderPath: truncDir });
  check('ch14/scan-truncate', '#14 100 文件上限截断 → count==100 + 具名 warning',
    trunc?.count === 100 && (trunc?.warnings ?? []).some((w) => w.includes('100')), JSON.stringify({ count: trunc?.count, warnings: trunc?.warnings }));

  const casesBefore = await casesCount();
  const noPath = await call('POST', `${API}/import/scan`, {});
  const relPath = await call('POST', `${API}/import/scan`, { folderPath: 'relative/path' });
  const driveRoot = await call('POST', `${API}/import/scan`, { folderPath: 'C:\\' });
  const missing = await call('POST', `${API}/import/scan`, { folderPath: join(dataDir, 'no-such-dir') });
  const aFile = await call('POST', `${API}/import/scan`, { folderPath: join(srcDir, 'a.txt') });
  const casesAfter = await casesCount();
  check('ch14/scan-negative', '#14 路径闸：缺失/相对/盘符根/不存在/文件路径 → 各自 validation_error(400) 且零落库（resolveImportSource 语义）',
    noPath?.code === 'validation_error' && noPath?.__status === 400
      && relPath?.code === 'validation_error' && String(relPath?.message).includes('绝对路径')
      && driveRoot?.code === 'validation_error' && String(driveRoot?.message).includes('盘符根')
      && missing?.code === 'validation_error' && String(missing?.message).includes('不存在')
      && aFile?.code === 'validation_error'
      && casesAfter === casesBefore,
    JSON.stringify({ noPath: noPath?.code, relPath: relPath?.message, driveRoot: driveRoot?.message, missing: missing?.code, aFile: aFile?.code, cases: casesAfter }));
}

console.log('== 5) #11 cases:importFromFolder ==');
let importedCaseId = null;
{
  const imported = await call('POST', `${API}/import`, { folderPath: srcDir });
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
  const importAudit = await auditOf('case.importFolder');
  check('ch11/import-audit', '#11 审计随迁插件域账（audit-events）→ kind=case.importFolder + subject=caseId + payload.files=5',
    importAudit.length === 1 && importAudit[0]?.kind === 'case.importFolder' && importAudit[0]?.subject === importedCaseId && importAudit[0]?.payload?.files === 5,
    JSON.stringify(importAudit));

  // P01-W50 幂等契约：带原票重放才是 alreadyCommitted 重放（不带票是续扫，不冒充旧票）。
  const countAfterFirst = await casesCount();
  const second = await call('POST', `${API}/import`, { folderPath: srcDir, planToken: imported?.previousToken });
  check('ch11/import-second', '#11 同目录带原票二传 → 同案 alreadyCommitted=true（P01-W50 幂等契约，不重复建案）',
    typeof second?.caseId === 'string' && second.caseId === importedCaseId && second.alreadyCommitted === true
      && (await casesCount()) === countAfterFirst,
    JSON.stringify({ first: importedCaseId, second, cases: await casesCount() }));

  // 相同五件放进独立合成目录 → 新案独立（caseId 不同 + 新案 evidence 目录独立 5 文件）。
  const srcDirCopy = join(dataDir, 'import-src-copy');
  mkdirSync(join(srcDirCopy, 'sub'), { recursive: true });
  writeFileSync(join(srcDirCopy, 'a.txt'), '起诉状正文甲');
  writeFileSync(join(srcDirCopy, 'b.pdf'), '%PDF-1.4 fake');
  writeFileSync(join(srcDirCopy, 'dup.txt'), '根目录重名');
  writeFileSync(join(srcDirCopy, 'sub', 'c.txt'), '子目录一层');
  writeFileSync(join(srcDirCopy, 'sub', 'dup.txt'), '子目录重名');
  const secondIndependent = await call('POST', `${API}/import`, { folderPath: srcDirCopy });
  check('ch11/import-second-independent', '#11 相同五件放独立合成目录 → 新案独立（caseId 不同 + 新案 evidence 目录独立 5 文件）',
    typeof secondIndependent?.caseId === 'string' && secondIndependent.caseId !== importedCaseId
      && secondIndependent.files?.length === 5 && existsSync(join(caseRoot, secondIndependent.caseId, 'evidence', 'a.txt'))
      && existsSync(join(caseRoot, secondIndependent.caseId, 'evidence', 'dup_2.txt')),
    JSON.stringify({ first: importedCaseId, second: secondIndependent?.caseId, files: secondIndependent?.files?.length }));

  const emptyDir = join(dataDir, 'empty-src');
  mkdirSync(emptyDir, { recursive: true });
  const before = await casesCount();
  const empty = await call('POST', `${API}/import`, { folderPath: emptyDir });
  check('ch11/import-empty-400', '#11 空目录 → validation_error(400)（技术储备原型 importCaseFromFolder 同款抛错）且零建案',
    empty?.code === 'validation_error' && String(empty?.message).includes('未找到可解析') && (await casesCount()) === before,
    JSON.stringify({ code: empty?.code, msg: empty?.message, cases: await casesCount() }));
}

console.log('== 6) #16 cases:createFromFolder ==');
{
  const wsDir = join(dataDir, 'ws-src');
  mkdirSync(join(wsDir, 'documents'), { recursive: true });
  mkdirSync(join(wsDir, 'notes'), { recursive: true });
  writeFileSync(join(wsDir, 'real.txt'), '真材料');
  writeFileSync(join(wsDir, 'documents', 'scaffold.txt'), '脚手架不回吞');

  const created = await call('POST', `${API}/import/create`, { folderPath: wsDir, owner: '律师乙' });
  const wsCaseId = created?.case?.id ?? null;
  check('ch16/create-basic', '#16 POST /import/create → {ok, case, import}：title=目录名 + owner 落档 + stage=intake + 真材料落位',
    created?.ok === true && created?.case?.title === basename(wsDir) && created?.case?.owner === '律师乙' && created?.case?.stage === 'intake'
      && created?.import?.files?.length === 1 && created?.import?.files?.[0]?.name === 'real.txt',
    JSON.stringify(created).slice(0, 300));
  check('ch16/create-skipdirs', '#16 扫描 skipDirs=四子目录（documents/notes 脚手架不回吞——技术储备原型 importFolderMaterials 同款）',
    existsSync(join(caseRoot, wsCaseId, 'evidence', 'real.txt')) && !existsSync(join(caseRoot, wsCaseId, 'evidence', 'scaffold.txt')),
    join(caseRoot, wsCaseId, 'evidence'));
  const createAudit = await auditOf('case.create');
  check('ch16/create-audit', '#16 审计 kind=case.create + via=createFromFolder（插件域 audit-events 账）',
    createAudit.length === 1 && createAudit[0]?.kind === 'case.create' && createAudit[0]?.subject === wsCaseId && createAudit[0]?.payload?.via === 'createFromFolder',
    JSON.stringify(createAudit));
  const countAfterCreate = await casesCount();
  const retryCreate = await call('POST', `${API}/import/create`, { folderPath: wsDir, planToken: created?.previousToken });
  check('ch16/create-retransmit', '#16 /import/create 带原票重放 → 同案 alreadyCommitted=true（P01-W50 幂等契约，不重复建案）',
    retryCreate?.alreadyCommitted === true && retryCreate?.case?.id === wsCaseId && (await casesCount()) === countAfterCreate,
    JSON.stringify({ status: retryCreate?.__status, alreadyCommitted: retryCreate?.alreadyCommitted, caseId: retryCreate?.case?.id }));
  const forgedCase = await call('POST', `${API}/import/create`, { folderPath: wsDir, caseId: 'case_forged', expectedRevision: 1 });
  const forgedPrev = await call('POST', `${API}/import/create`, { folderPath: wsDir, previousToken: 'forged-token' });
  check('ch16/create-forged', '#16 伪案件/伪前序 → 409 conflict 拒绝（不绕原身份与版本/前序校验）且零新增案',
    forgedCase?.__status === 409 && forgedCase?.code === 'conflict'
      && forgedPrev?.__status === 409 && forgedPrev?.code === 'conflict'
      && (await casesCount()) === countAfterCreate,
    JSON.stringify({ forgedCase: forgedCase?.code, forgedPrev: forgedPrev?.code, statuses: [forgedCase?.__status, forgedPrev?.__status], cases: await casesCount() }));

  const scaffoldOnly = join(dataDir, 'scaffold-src');
  mkdirSync(join(scaffoldOnly, 'documents'), { recursive: true });
  mkdirSync(join(scaffoldOnly, 'notes'), { recursive: true });
  writeFileSync(join(scaffoldOnly, 'documents', 'x.txt'), '只在脚手架目录里');
  const emptyish = await call('POST', `${API}/import/create`, { folderPath: scaffoldOnly });
  const scaffoldAudit = await auditOf('case.create');
  const scaffoldRow = scaffoldAudit.find((e) => e.subject === emptyish?.case?.id);
  check('ch16/create-empty-null', '#16 空（仅脚手架名目录）→ ok:true + import:null 不抛（技术储备原型 importFolderMaterials 空返 void 0 同款——与 #11 的差异照搬）',
    emptyish?.ok === true && emptyish?.import === null && typeof emptyish?.case?.id === 'string' && scaffoldRow?.payload?.files === 0,
    JSON.stringify(emptyish).slice(0, 200));
}

console.log('== 7) #12 cases:autoFill (data plane) ==');
{
  const before = await aiCount();
  const res = await call('POST', `${API}/autofill`, { caseId: importedCaseId });
  check('ch12/autofill-501', '#12 POST /autofill → 具名 501 not_implemented（执行面 = B5 M07 脱敏 + 批6a M12 桥；不冒充已接桥）+ requestId 回执',
    res?.code === 'not_implemented' && res?.__status === 501 && String(res?.message).includes('bridge_missing') && String(res?.message).includes('M12')
      && typeof res?.requestId === 'string',
    JSON.stringify({ code: res?.code, status: res?.__status, msg: res?.message, requestId: res?.requestId }));

  const rows = (await call('GET', `${API}/ai-requests?kind=autoFill`))?.requests ?? [];
  const row = rows.find((r) => r.id === res?.requestId);
  check('ch12/autofill-ledger', '#12 请求持久化：case_ai_requests 行 kind=autoFill + case_id 具名 + 状态机 pending→bridge_missing + error_code=ai_bridge_not_wired',
    row?.kind === 'autoFill' && row?.caseId === importedCaseId && row?.status === 'bridge_missing' && row?.errorCode === 'ai_bridge_not_wired' && row?.result === null,
    JSON.stringify(row));

  const nf = await call('POST', `${API}/autofill`, { caseId: 'case_missing' });
  check('ch12/autofill-404-no-row', '#12 案件不存在 → not_found(404) 且零落账（well-formed 先行校验）',
    nf?.code === 'not_found' && nf?.__status === 404 && (await aiCount()) === before + 1,
    JSON.stringify({ code: nf?.code, ledger: await aiCount() }));
}

console.log('== 8) #15 cases:analyzeImportFolder (data plane) ==');
{
  const before = await aiCount();
  const res = await call('POST', `${API}/import/analyze`, { folderPath: srcDir });
  check('ch15/analyze-501', '#15 POST /import/analyze → 具名 501 not_implemented + requestId（数据面：targetPath 落账）',
    res?.code === 'not_implemented' && res?.__status === 501 && typeof res?.requestId === 'string',
    JSON.stringify({ code: res?.code, status: res?.__status, requestId: res?.requestId }));
  const rows = (await call('GET', `${API}/ai-requests?kind=analyzeImportFolder`))?.requests ?? [];
  const row = rows.find((r) => r.id === res?.requestId);
  check('ch15/analyze-ledger', '#15 请求持久化：kind=analyzeImportFolder + targetPath=归一源目录 + bridge_missing',
    row?.kind === 'analyzeImportFolder' && row?.targetPath === srcDir && row?.status === 'bridge_missing' && row?.caseId === null,
    JSON.stringify(row));

  const bad = await call('POST', `${API}/import/analyze`, { folderPath: join(dataDir, 'no-such-dir') });
  check('ch15/analyze-negative', '#15 坏路径 → validation_error(400) 且零落账',
    bad?.code === 'validation_error' && (await aiCount()) === before + 1,
    JSON.stringify({ code: bad?.code, ledger: await aiCount() }));
}

console.log('== 9) #17 cases:recognizeContract (from-path data plane) ==');
{
  const before = await aiCount();
  const contractPath = join(srcDir, 'a.txt');
  const res = await call('POST', `${API}/recognize-contract`, { filePath: contractPath });
  check('ch17/recognize-missing-host', '#17 POST /recognize-contract（from-path；文件框 dialog 属壳侧 host.file-dialog）→ 缺宿主具名 503 dependency_unavailable + requestId',
    res?.code === 'dependency_unavailable' && res?.__status === 503 && typeof res?.requestId === 'string',
    JSON.stringify({ code: res?.code, status: res?.__status, requestId: res?.requestId }));
  const rows = (await call('GET', `${API}/ai-requests?kind=recognizeContract`))?.requests ?? [];
  const row = rows.find((r) => r.id === res?.requestId);
  check('ch17/recognize-ledger', '#17 请求持久化：kind=recognizeContract + targetPath 合同路径 + 缺宿主 failed/dependency_unavailable',
    row?.kind === 'recognizeContract' && row?.targetPath === contractPath && row?.status === 'failed' && row?.errorCode === 'dependency_unavailable',
    JSON.stringify(row));

  const noFile = await call('POST', `${API}/recognize-contract`, {});
  const rel = await call('POST', `${API}/recognize-contract`, { filePath: 'rel.txt' });
  const missing = await call('POST', `${API}/recognize-contract`, { filePath: join(dataDir, 'no-such.pdf') });
  const badExt = await call('POST', `${API}/recognize-contract`, { filePath: join(srcDir, 'image.png') });
  const bigDir = join(dataDir, 'big-contract');
  mkdirSync(bigDir, { recursive: true });
  const bigPath = join(bigDir, 'big.txt');
  writeFileSync(bigPath, Buffer.alloc(20 * 1024 * 1024 + 1, 66));
  const tooBig = await call('POST', `${API}/recognize-contract`, { filePath: bigPath });
  check('ch17/recognize-negative', '#17 路径闸：缺失/相对/不存在/扩展名白名单外/超 20MB → 各自 400 且零落账（resolveContractSource 语义）',
    noFile?.code === 'validation_error' && rel?.code === 'validation_error' && String(rel?.message).includes('绝对路径')
      && missing?.code === 'validation_error' && String(missing?.message).includes('不存在')
      && badExt?.code === 'validation_error' && String(badExt?.message).includes('格式')
      && tooBig?.code === 'validation_error' && String(tooBig?.message).includes('20MB')
      && (await aiCount()) === before + 1,
    JSON.stringify({ noFile: noFile?.code, rel: rel?.message, missing: missing?.code, badExt: badExt?.message, tooBig: tooBig?.message, ledger: await aiCount() }));
}

console.log('== 10) ai-requests ledger face ==');
{
  const ledger = await call('GET', `${API}/ai-requests`, undefined);
  const kinds = ledger?.kinds ?? [];
  check('ledger/kinds', 'GET /ai-requests → kinds 三通道可列出（#12/#15 bridgeWired:false；#17 P07-W02 实接 bridgeWired:true）',
    kinds.length === 3 && kinds.map((k) => k.kind).join(',') === 'autoFill,analyzeImportFolder,recognizeContract'
      && kinds.every((k) => typeof k.route === 'string' && k.route.startsWith('POST '))
      && kinds.find((k) => k.kind === 'recognizeContract')?.bridgeWired === true
      && kinds.find((k) => k.kind === 'autoFill')?.bridgeWired === false
      && kinds.find((k) => k.kind === 'analyzeImportFolder')?.bridgeWired === false,
    JSON.stringify(kinds));
  check('ledger/pending-note', 'bridgePending 具名 B5 M07 + 批6a M12（另两路顺延去向可审计）',
    String(ledger?.bridgePending ?? '').includes('B5 M07') && String(ledger?.bridgePending ?? '').includes('M12'),
    JSON.stringify({ bridgePending: ledger?.bridgePending }));
  check('ledger/rows', '台账逐行可查：count == 三通道落账总数（autoFill 1 bridge_missing + analyze 1 bridge_missing + recognize 1 failed）',
    ledger?.count === 3 && ledger?.requests?.filter((r) => r.kind !== 'recognizeContract').every((r) => r.status === 'bridge_missing')
      && ledger?.requests?.filter((r) => r.kind === 'recognizeContract').every((r) => r.status === 'failed'),
    JSON.stringify({ count: ledger?.count, rows: ledger?.requests?.map((r) => [r.kind, r.status]) }));
  const filtered = await call('GET', `${API}/ai-requests?kind=autoFill`, undefined);
  check('ledger/kind-filter', 'kind 过滤 → 只余 autoFill 行', filtered?.count === 1 && filtered?.requests?.every((r) => r.kind === 'autoFill'), JSON.stringify({ count: filtered?.count }));
  const badK = await call('GET', `${API}/ai-requests?kind=nope`, undefined);
  check('ledger/kind-bad', '非法 kind 过滤 → validation_error(400)', badK?.code === 'validation_error' && badK?.__status === 400, JSON.stringify({ code: badK?.code }));
}

console.log('== 11) dispose ==');
{
  host.disposeAll();
  const left = host.connectionFetchRoutesList().length;
  check('dispose/restore', 'disposeAll 后 G2 柜台清空（只移除自己不残留）', left === 0, `left=${left}`);
}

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
    const ready = await waitReady(rt, 90000);
    if (ready) {
      const deadline = Date.now() + 240000;
      while (!rt.dead && !rt.stderr.includes('dsh plugins ready: phase=final') && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    if (check('spawn/ready', 'stub runtime 起服就绪并完成插件装配（JUSCITE_READY + dsh plugins ready: phase=final）',
      Boolean(ready) && rt.stderr.includes('dsh plugins ready: phase=final'), rt.stderr.slice(-300))) {
      const df = await req(rt, `${PLUGIN_API}/import/default-folder`);
      check('spawn/default-folder-200', 'HTTP GET /import/default-folder → 200 {base == 真实装配态承接面文件区根}',
        df.status === 200 && df.json?.base === join(dir, 'modules', CASES_MODULE_NAME, 'cases'), `${df.status} ${JSON.stringify(df.json)}`);

      const spawnSrc = join(dir, 'spawn-src');
      mkdirSync(spawnSrc, { recursive: true });
      writeFileSync(join(spawnSrc, 'm.txt'), 'spawn 材料庚');
      const imp2 = await req(rt, `${PLUGIN_API}/import`, { method: 'POST', body: { folderPath: spawnSrc } });
      check('spawn/import-200', 'HTTP POST /import（真实装配态）→ 200 {caseId, files, parseStatus=deferred}',
        imp2.status === 200 && typeof imp2.json?.caseId === 'string' && imp2.json?.files?.[0]?.parseStatus === 'deferred', `${imp2.status} ${JSON.stringify(imp2.json).slice(0, 220)}`);

      const af = await req(rt, `${PLUGIN_API}/autofill`, { method: 'POST', body: { caseId: imp2.json?.caseId } });
      check('spawn/autofill-501', 'HTTP POST /autofill → 501 not_implemented（真实装配态具名拒绝）',
        af.status === 501 && af.json?.code === 'not_implemented', `${af.status} ${JSON.stringify(af.json).slice(0, 220)}`);

      const ledger = await req(rt, `${PLUGIN_API}/ai-requests`);
      check('spawn/ai-requests-200', 'HTTP GET /ai-requests → 200 台账含 autoFill 行（bridge_missing 落库）',
        ledger.status === 200 && ledger.json?.count >= 1 && ledger.json?.requests?.[0]?.status === 'bridge_missing', `${ledger.status} ${JSON.stringify(ledger.json).slice(0, 220)}`);

      const contractPath = join(dir, 'spawn-contract.txt');
      writeFileSync(contractPath, '甲方：合成甲公司\n乙方：合成乙公司\n签订日期：2026年3月5日\n合同价款：人民币5万元（大写：伍万元整）\n合同事项：合成设备采购');
      const rc = await req(rt, `${PLUGIN_API}/recognize-contract`, { method: 'POST', body: { filePath: contractPath } });
      check('spawn/recognize-contract-200', 'HTTP POST /recognize-contract（真实装配态+可用 workspace 宿主，无模型走离线兜底并注明）→ 200 {ok,draft.fields,pending,recognition.used=offline,degraded:true}',
        rc.status === 200 && rc.json?.ok === true && rc.json?.recognition?.used === 'offline' && rc.json?.degraded === true
          && Array.isArray(rc.json?.draft?.fields) && rc.json.draft.fields.length === 5
          && rc.json.draft.fields.find((f) => f.field === 'signed_on')?.value === '2026-03-05',
        `${rc.status} ${JSON.stringify(rc.json ?? null).slice(0, 400)}`);

      const dbFile = join(rt.dataDir, 'modules', `${CASES_MODULE_NAME}.db`);
      check('spawn/db-landing', '真实装配态承接面 DB 落 <dataDir>/modules/juscite.cases.registry.db（旧路径不变，零数据迁移）', existsSync(dbFile), dbFile);

      const retired = await req(rt, '/v1/juscite.cases.registry/import/default-folder');
      check('spawn/retired-404', '旧 runtime 路由行 → 404（退役实证）', retired.status === 404, `${retired.status}`);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}

process.exit(finish('probe-b4-cases-deep'));
