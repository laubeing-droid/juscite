#!/usr/bin/env node
/**
 * probe-50-audit-hash-encoding — PIT #50（RV-03）票面验收：审计链哈希编码
 * 单射化（v2 JSON 数组封装），旧链（v1 管道拼接）保持可核验、新旧编码混存
 * 一条链（v2 行 prev_hash 锚 v1 行尾），改 kind/subject 不改 hash 必然断链。
 *
 * 票面判定（复现锚）：
 *   ①原 chainHash = `${prev}|${kind}|${subject ?? ''}|${ts}|${payload}` 非单射：
 *     kind="task|created"/subject="case-1" 与 kind="task"/subject=
 *     "created|case-1" 哈希输入逐字节相同；改已存行字段不动 hash/prev_hash
 *     → verify 仍 {ok:true}；
 *   ②处置要求：带版本的无歧义编码（固定数组 JSON 或长度前缀）再哈希；旧链
 *     不能无说明重写成新格式，需保持旧链可核验并单独锚定新格式迁移起点。
 *
 * 修法（runtime/src/modules/audit-ledger.ts）：audit_events.hash_version 列
 * （CREATE 自带+既有库 ALTER 守卫迁移，旧行 NULL=v1 只读不复写）；append 一律
 * v2=sha256(JSON.stringify([V2_PREIMAGE_TAG, prev, kind, subject, ts, payload]))
 * （JSON.stringify 单射，subject null/'' 亦可分）；verify/exportMirror 逐行
 * chainHashFor 版本分派；exportMirror 逐环标注 hashEncoding=外部复算须知编码。
 * 链覆盖字段 v1/v2 一致（prev/kind/subject/ts/payload；thread_id 不入链原口径）。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 AuditLedgerStore 直驱（temp
 * 合成 DB；绕过面直改 DB 用 better-sqlite3 与 probe-c3-audit 同款姿态）。
 * 合成材料零凭据零网络，不触生产库。
 *
 * 运行：node probes/probe-50-audit-hash-encoding.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const { check, finish } = (() => {
  const results = [];
  const check = (id, desc, ok, detail) => {
    results.push({ id, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
    return ok;
  };
  const finish = (label) => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0 ? `\n${label}: ALL PASS (${results.length} checks)` : `\n${label}: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish };
})();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RUNTIME = join(REPO_ROOT, 'runtime');
const RT_TSC = join(RUNTIME, 'node_modules', 'typescript', 'bin', 'tsc');
const RT_BUILD = join(RUNTIME, `.probe-dist-50-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-50-audit-hash-encoding'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { AuditLedgerStore } = await import(pathToFileURL(join(RT_BUILD, 'modules', 'audit-ledger.js')).href);
check('boot/import', '真编译产物 audit-ledger.js 导入成功（AuditLedgerStore）', typeof AuditLedgerStore === 'function');

const requireRt = createRequire(join(RUNTIME, 'package.json'));
const Database = requireRt('better-sqlite3');
const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const GENESIS = '0'.repeat(64); // 链头（实现面同名常量，票面口径）
/** v1 编码复算（票面原缺陷公式，探针侧独立实现=不 import 私函数） */
const v1Hash = (prev, kind, subject, ts, payload) => sha256(`${prev}|${kind}|${subject ?? ''}|${ts}|${payload}`);
/** v2 编码复算（探针侧独立实现，对表实现面） */
const v2Hash = (prev, kind, subject, ts, payload) =>
  sha256(JSON.stringify(['juscite.audit-ledger.v2', prev, kind, subject, ts, payload]));

const SYNTH = mkdtempSync(join(tmpdir(), 'juscite-probe-50-'));
process.on('exit', () => { try { rmSync(SYNTH, { recursive: true, force: true }); } catch { /* best effort */ } });
const dbPathOf = (name) => join(SYNTH, name);

// ---------------------------------------------------------------------------
// 2) A 段：v2 下歧义分组不再同哈希（v1 缺陷公式对照在案）
// ---------------------------------------------------------------------------
console.log('== 2) A: injective encoding kills the ambiguity ==');
{
  const v1a = v1Hash('p', 'task|created', 'case-1', 1, '{}');
  const v1b = v1Hash('p', 'task', 'created|case-1', 1, '{}');
  check('A1-v1-defect-formula', 'v1 管道拼接缺陷对照在案：歧义分组前像哈希逐字节相同（票面锚 sameDigest=true）', v1a === v1b, `${v1a.slice(0, 12)} vs ${v1b.slice(0, 12)}`);

  const store = new AuditLedgerStore(dbPathOf('a.db'));
  const r1 = store.append({ kind: 'task|created', subject: 'case-1', payload: {} });
  const r2 = store.append({ kind: 'task', subject: 'created|case-1', payload: {} });
  check('A2-v2-different-digest', 'v2（真实现 append）：同歧义两分组 → 哈希不同（原缺陷=sameDigest）', r1.hash !== r2.hash, `${r1.hash.slice(0, 12)} vs ${r2.hash.slice(0, 12)}`);
  check('A3-v2-formula-match', '实现哈希 == 探针独立 v2 公式复算（编码形态钉：JSON 数组+域标签）',
    r1.hash === v2Hash(r1.prevHash, 'task|created', 'case-1', r1.createdAt, '{}') && r2.hash === v2Hash(r2.prevHash, 'task', 'created|case-1', r2.createdAt, '{}'));
  const dbA = new Database(dbPathOf('a.db'));
  const versions = dbA.prepare('SELECT DISTINCT hash_version FROM audit_events').all().map((r) => r.hash_version);
  check('A4-rows-marked-v2', '新增行 hash_version=2（迁移起点随行可辨）', versions.length === 1 && versions[0] === 2, JSON.stringify(versions));
  dbA.close();
  store.close();
}

// ---------------------------------------------------------------------------
// 3) B 段：改字段不改 hash → verify 必断（原缺陷=ok:true）
// ---------------------------------------------------------------------------
console.log('== 3) B: field swap without hash change breaks the chain ==');
{
  const store = new AuditLedgerStore(dbPathOf('b.db'));
  store.append({ kind: 'task', subject: 'case-1', payload: {} });
  const db = new Database(dbPathOf('b.db'));
  const victim = db.prepare('SELECT id, kind, subject FROM audit_events ORDER BY id ASC LIMIT 1').get();
  db.prepare('UPDATE audit_events SET kind = ?, subject = ? WHERE id = ?').run('task|created', 'case-1 swapped', victim.id);
  db.close();
  const v = store.verify();
  check('B1-swap-breaks-chain', '改 kind/subject 不改 hash → verify {ok:false, brokenAt:victim}（原缺陷=ok:true count:1）',
    v.ok === false && v.brokenAt === victim.id, JSON.stringify(v));
  let thrown = null;
  try { store.exportMirror(); } catch (error) { thrown = error; }
  check('B2-export-refused', '断链 → exportMirror 抛 AuditChainBrokenError（503 fail-closed 原语义）',
    Boolean(thrown) && (thrown?.name === 'AuditChainBrokenError' || /audit_chain_broken/.test(String(thrown))), String(thrown?.message ?? thrown).slice(0, 120));
  store.close();
}

// ---------------------------------------------------------------------------
// 4) C 段：混存链（v1 旧行+v2 新行）可核验=旧链可核验+迁移起点锚定
// ---------------------------------------------------------------------------
console.log('== 4) C: legacy v1 rows stay verifiable, v2 chain continues on top ==');
{
  const store = new AuditLedgerStore(dbPathOf('c.db'));
  const db = new Database(dbPathOf('c.db'));
  // 手工造 v1 旧行（hash_version=NULL，hash 按 v1 公式预计算——模拟票前存量库）
  const t1 = 1700000000000;
  const h1 = v1Hash(GENESIS, 'm19.case.created', 'case-9', t1, '{"caseNo":"synth-1"}');
  db.prepare(
    'INSERT INTO audit_events (thread_id, kind, subject, payload, prev_hash, hash, created_at, hash_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run('thr_legacy', 'm19.case.created', 'case-9', '{"caseNo":"synth-1"}', '0'.repeat(64), h1, t1, null);
  db.close();
  // 新 append（v2）自动锚 v1 行尾 → 混存一条链
  const appended = store.append({ kind: 'm19.task.created', subject: 'task-1', payload: {} });
  const v = store.verify();
  check('C1-mixed-chain-verifies', 'v1 旧行+v2 新行混存链 verify {ok:true,count:2}（旧链可核验+新格式迁移起点=第一条 v2 行锚 v1 尾）',
    v.ok === true && v.count === 2, JSON.stringify(v));
  check('C2-v2-anchored-on-v1', 'v2 行 prev_hash == 末条 v1 行 hash（链无缝续写）', appended.prevHash === h1, `${appended.prevHash.slice(0, 12)} vs ${h1.slice(0, 12)}`);

  // 反向：改 v1 旧行字段不动 hash → 也断（逐行核验不分新旧）
  const db2 = new Database(dbPathOf('c.db'));
  db2.prepare('UPDATE audit_events SET kind = ? WHERE hash_version IS NULL').run('m19.case.created|evil');
  db2.close();
  const vBroken = store.verify();
  check('C3-legacy-row-guarded', 'v1 旧行改字段不动 hash → verify ok:false（旧编码行同样入逐行核验）', vBroken.ok === false, JSON.stringify(vBroken));
  store.close();
}

// ---------------------------------------------------------------------------
// 5) D 段：schema 迁移（既有库 ALTER 补列；旧行数据原样）
// ---------------------------------------------------------------------------
console.log('== 5) D: schema migration ==');
{
  // 造「票前形态」旧库：无 hash_version 列 + 一行 v1 行
  const legacyPath = dbPathOf('legacy.db');
  const legacy = new Database(legacyPath);
  legacy.exec(`
    CREATE TABLE audit_events (
      id INTEGER PRIMARY KEY, thread_id TEXT, kind TEXT NOT NULL, subject TEXT,
      payload TEXT NOT NULL DEFAULT '{}', prev_hash TEXT NOT NULL, hash TEXT NOT NULL, created_at INTEGER NOT NULL
    );
  `);
  const t0 = 1690000000000;
  legacy.prepare('INSERT INTO audit_events (thread_id, kind, subject, payload, prev_hash, hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(null, 'legacy.kind', 'legacy-subject', '{}', '0'.repeat(64), v1Hash('0'.repeat(64), 'legacy.kind', 'legacy-subject', t0, '{}'), t0);
  legacy.close();

  const store = new AuditLedgerStore(legacyPath); // 打开即迁移
  const db = new Database(legacyPath);
  const cols = db.pragma('table_info(audit_events)').map((c) => c.name);
  const rows = db.prepare('SELECT * FROM audit_events').all();
  db.close();
  check('D1-column-added', '既有库打开 → ALTER 补 hash_version 列（CREATE IF NOT EXISTS 不够，守卫迁移在位）', cols.includes('hash_version'), JSON.stringify(cols));
  check('D2-legacy-row-intact', '旧行数据原样（kind/subject/payload/hash 不动，hash_version=NULL=v1 语义）',
    rows.length === 1 && rows[0].kind === 'legacy.kind' && rows[0].hash_version === null && rows[0].hash === v1Hash('0'.repeat(64), 'legacy.kind', 'legacy-subject', t0, '{}'), JSON.stringify(rows).slice(0, 200));
  const v = store.verify();
  check('D3-legacy-db-verifies', '迁移后旧链 verify {ok:true,count:1}（v1 复算路径）', v.ok === true && v.count === 1, JSON.stringify(v));
  const next = store.append({ kind: 'post.migration', payload: {} });
  check('D4-append-after-migration', '迁移库上新 append 正常落 v2 且链可验', typeof next.id === 'number' && store.verify().ok === true);
  store.close();

  const fresh = new AuditLedgerStore(dbPathOf('fresh.db'));
  const dbFresh = new Database(dbPathOf('fresh.db'));
  const freshCols = dbFresh.pragma('table_info(audit_events)').map((c) => c.name);
  dbFresh.close();
  check('D5-fresh-schema', '新库 CREATE TABLE 自带 hash_version 列（零 ALTER 需求）', freshCols.includes('hash_version'), JSON.stringify(freshCols));
  fresh.close();
}

// ---------------------------------------------------------------------------
// 6) E 段：exportMirror 混存链标注编码+独立可复算
// ---------------------------------------------------------------------------
console.log('== 6) E: exportMirror annotates encoding per row ==');
{
  const store = new AuditLedgerStore(dbPathOf('e.db'));
  const db = new Database(dbPathOf('e.db'));
  const t1 = 1700000000000;
  const h1 = v1Hash('0'.repeat(64), 'old.kind', 'old-subject', t1, '{}');
  db.prepare('INSERT INTO audit_events (thread_id, kind, subject, payload, prev_hash, hash, created_at, hash_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(null, 'old.kind', 'old-subject', '{}', '0'.repeat(64), h1, t1, null);
  db.close();
  store.append({ kind: 'new.kind', payload: {} });
  const mirror = store.exportMirror();
  check('E1-mirror-both-encodings', '镜像逐环标注 hashEncoding（v1(pipe-join) + v2(json-array) 在案=外部复算须知编码）',
    mirror.markdown.includes('hashEncoding: v1(pipe-join)') && mirror.markdown.includes('hashEncoding: v2(json-array)'), mirror.markdown.slice(0, 160).replace(/\n/g, ' '));
  check('E2-mirror-head', 'head=末环 hash（外部锚定面原样）', mirror.head === v2Hash(h1, 'new.kind', null, store.list({ limit: 1 })[0].createdAt, '{}'), mirror.head.slice(0, 12));
  check('E3-mirror-count', 'count=2（混存链完整出镜）', mirror.count === 2, String(mirror.count));
  store.close();
}

// ---------------------------------------------------------------------------
// 7) W 段：静态钉
// ---------------------------------------------------------------------------
console.log('== 7) W static pins ==');
{
  const src = read(join(RUNTIME, 'src', 'modules', 'audit-ledger.ts'));
  check('W1-insert-versioned', 'INSERT 携 hash_version（新增行一律标 v2）', src.includes('hash_version)') && src.includes('AUDIT_HASH_VERSION_V2'));
  check('W2-v2-injective', 'v2 编码=JSON 数组封装前像（单射面）', /JSON\.stringify\(\[V2_PREIMAGE_TAG,\s*(?:prevHash|prev),\s*kind,\s*subject,\s*(?:createdAt|ts),\s*(?:payloadJson|payload)\]\)/.test(src));
  check('W3-per-row-dispatch', 'verify/exportMirror 逐行 chainHashFor 版本分派', (src.match(/chainHashFor\(r, prev\)/g) ?? []).length === 2);
  check('W4-alter-guard', '既有库 ALTER 守卫迁移在位（table_info 检查）', src.includes("pragma('table_info(audit_events)')") && src.includes('ALTER TABLE audit_events ADD COLUMN hash_version'));
  check('W5-legacy-hash-kept', 'v1 chainHash 保留（旧行只读复算）', /(?:function chainHash\(|const chainHash = \()/.test(src) && src.includes('AUDIT_HASH_VERSION_V2'));
  check('W6-no-rewrite-legacy', '无任何 UPDATE audit_events 重写路径（旧行永不重写）', !src.includes('UPDATE audit_events'));
}

process.exit(finish('probe-50-audit-hash-encoding'));
