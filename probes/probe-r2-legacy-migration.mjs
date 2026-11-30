#!/usr/bin/env node
/**
 * probe-r2-legacy-migration.mjs — #165 SR2 升级迁移序修复探针（批E 终验冻结项②）。
 *
 * 缺陷（终验收官 2026-11-30，证据 final-accept/logs/upgrade-defect.txt）：
 *   openStore 先 `db.exec(SCHEMA)` 后跑 ALTER 迁移循环，而 SCHEMA 内
 *   `CREATE INDEX IF NOT EXISTS idx_turns_request ON turns(thread_id, client_request_id)`
 *   引用的 client_request_id 列在 pre-S4.1 库（0.2.0 时代 turns：id, thread_id,
 *   status, error, mode, gui_plan, created_at, updated_at，无该列）须先经 ALTER
 *   幂等补列才存在——升级用户打开即炸 SqliteError: no such column: client_request_id。
 *   修复=索引创建移出 SCHEMA、置于 ALTER 循环之后（runtime/src/store/db.ts）。
 *
 * 本探针回归守卫（合成材料，零真 key/零真案号/零出网）：
 *   §A 合成 pre-S4.1（0.2.0 时代）库 fixture——schema 形态逐列逐索引对表终验证据
 *      （upgrade-defect.txt 的 turns_columns/indexes 清单），seed 合成存量数据；
 *   §B dist 源序守卫：idx_turns_request 建点必须位于 client_request_id ALTER 之后；
 *   §C openStore(旧库) 全程零炸（缺陷原本必炸点）；
 *   §D 迁移后新列/索引就位（client_request_id/model 列 + idx_turns_request 定义 +
 *      旧索引保全）；
 *   §E 存量数据保全（store 公开 API 逐面读旧数据：threads/turns/items/events/
 *       memories/attachments/opencode_session 只读映射）；
 *   §F 新列功能面（createTurn 带 client_request_id + findTurnByClientRequest 幂等
 *       + claimQueuedTurn 原子领取——走新索引查询路径）；
 *   §G 重开幂等（二次 openStore 零炸、存量数据不变）。
 */
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url)); // probes/ -> repo root
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const require = createRequire(import.meta.url);
const Database = require(join(REPO_ROOT, 'runtime', 'node_modules', 'better-sqlite3'));

let passed = 0;
let failed = 0;
const failures = [];
function check(id, what, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`PASS [${id}] ${what}${detail ? ` :: ${detail}` : ''}`);
  } else {
    failed += 1;
    failures.push(id);
    console.log(`FAIL [${id}] ${what}${detail ? ` :: ${detail}` : ''}`);
  }
}

// ---------------------------------------------------------------------------
// §A 合成 pre-S4.1（0.2.0 时代）库
// 形态真源：终验收官 drills 实库内省（.tmp-pi-swap-20261129/final-accept/
// data-upgrade/runtime/juscite.db 副本只读 introspect，2026-11-30）+ 证据
// upgrade-defect.txt turns_columns/indexes 清单。threads 已带全部既有 ALTER 列
//（opencode_session…case_id），turns 恰缺 client_request_id/model。
// ---------------------------------------------------------------------------
const LEGACY_DDL = `
CREATE TABLE threads (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '新会话',
  status TEXT NOT NULL DEFAULT 'idle',
  mode TEXT NOT NULL DEFAULT 'agent',
  workspace TEXT,
  model TEXT,
  opencode_session TEXT,
  relation TEXT,
  parent_thread_id TEXT,
  forked_from_thread_id TEXT,
  forked_from_title TEXT,
  forked_at TEXT,
  forked_from_message_count INTEGER,
  forked_from_turn_count INTEGER,
  goal TEXT,
  todos TEXT,
  case_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE turns (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id),
  status TEXT NOT NULL,
  error TEXT,
  mode TEXT,
  gui_plan TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_turns_thread ON turns(thread_id, created_at);
CREATE TABLE items (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  type TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  seq_in_turn INTEGER NOT NULL
);
CREATE INDEX idx_items_turn ON items(turn_id, seq_in_turn);
CREATE TABLE events (
  thread_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (thread_id, seq)
);
CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  meta TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE TABLE memories (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'workspace',
  category TEXT,
  payload TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

const T0 = 1700000000000; // 合成时间基（epoch ms），零真实案件信息
const T1 = 'sr2-legacy-thread-1';
const T2 = 'sr2-legacy-thread-2';

function makeLegacyDb(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const db = new Database(join(dataDir, 'juscite.db'));
  db.exec(LEGACY_DDL);
  // 合成存量：2 线程（完整形态 + side 最小形态）、3 回合（completed/failed/running
  // ——0.2.0 时代无 queued 状态）、4 items（两对 user/assistant）、2 events、
  // 1 memory、1 attachment。
  db.prepare(
    `INSERT INTO threads (id, title, status, mode, workspace, model, opencode_session, relation,
      parent_thread_id, forked_from_thread_id, forked_from_title, forked_at,
      forked_from_message_count, forked_from_turn_count, goal, todos, case_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    T1, 'SR2 合成旧库主线程', 'idle', 'agent', 'ws-synthetic', 'legacy-model-x', 'oc_legacy_session_1',
    'primary', null, null, null, null, null, null,
    JSON.stringify({ objective: '合成目标（升级保全样例）', status: 'active' }),
    JSON.stringify([{ id: 't1', what: '合成待办', status: 'todo' }]),
    'case-synthetic-001', T0, T0,
  );
  db.prepare(
    `INSERT INTO threads (id, title, status, mode, workspace, model, opencode_session, relation,
      case_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(T2, 'SR2 合成旧库侧会话', 'idle', 'agent', 'ws-synthetic', null, null, 'side', null, T0, T0);

  const turns = [
    ['sr2-legacy-turn-1', T1, 'completed', null, 'agent', null, T0, T0],
    ['sr2-legacy-turn-2', T1, 'failed', '合成历史失败（升级保全样例）', 'plan', '旧计划文本', T0 + 1, T0 + 1],
    ['sr2-legacy-turn-3', T1, 'running', null, 'agent', null, T0 + 2, T0 + 2],
  ];
  for (const t of turns) {
    db.prepare(
      `INSERT INTO turns (id, thread_id, status, error, mode, gui_plan, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(...t);
  }

  const items = [
    ['sr2-legacy-item-u1', T1, 'sr2-legacy-turn-1', 'user_message',
      JSON.stringify({ id: 'sr2-legacy-item-u1', kind: 'user_message', text: '合成旧库用户消息', threadId: T1, turnId: 'sr2-legacy-turn-1' }), 1, T0 + 1],
    ['sr2-legacy-item-a1', T1, 'sr2-legacy-turn-1', 'assistant_text',
      JSON.stringify({ id: 'sr2-legacy-item-a1', kind: 'assistant_text', text: '合成旧库助理回复', threadId: T1, turnId: 'sr2-legacy-turn-1' }), 2, T0 + 2],
    ['sr2-legacy-item-u2', T1, 'sr2-legacy-turn-2', 'user_message',
      JSON.stringify({ id: 'sr2-legacy-item-u2', kind: 'user_message', text: '合成旧库第二条用户消息', threadId: T1, turnId: 'sr2-legacy-turn-2' }), 1, T0 + 3],
    ['sr2-legacy-item-a2', T1, 'sr2-legacy-turn-2', 'assistant_text',
      JSON.stringify({ id: 'sr2-legacy-item-a2', kind: 'assistant_text', text: '合成旧库第二条助理回复', threadId: T1, turnId: 'sr2-legacy-turn-2' }), 2, T0 + 4],
  ];
  for (const it of items) {
    db.prepare(
      `INSERT INTO items (id, thread_id, turn_id, type, payload, created_at, seq_in_turn)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(it[0], it[1], it[2], it[3], it[4], it[6], it[5]);
  }

  const ev = (threadId, seq, kind, extra) =>
    JSON.stringify({ threadId, seq, kind, timestamp: new Date(T0 + seq).toISOString(), ...extra });
  db.prepare(`INSERT INTO events (thread_id, seq, kind, payload, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(T1, 1, 'turn_started', ev(T1, 1, 'turn_started', { turnId: 'sr2-legacy-turn-1' }), T0 + 1);
  db.prepare(`INSERT INTO events (thread_id, seq, kind, payload, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(T1, 2, 'turn_completed', ev(T1, 2, 'turn_completed', { turnId: 'sr2-legacy-turn-1' }), T0 + 2);

  db.prepare(`INSERT INTO memories (id, scope, category, payload, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)`)
    .run('sr2-legacy-mem-1', 'workspace', 'note', JSON.stringify({ id: 'sr2-legacy-mem-1', text: '合成记忆（升级保全样例）' }), T0, T0);
  db.prepare(`INSERT INTO attachments (id, meta, created_at) VALUES (?, ?, ?)`)
    .run('sr2-legacy-att-1', JSON.stringify({ name: '合成附件.txt' }), T0);
  db.close();
}

async function main() {
  const scratch = mkdtempSync(join(tmpdir(), 'juscite-sr2-r2-'));
  const legacyDir = join(scratch, 'runtime');
  try {
    makeLegacyDb(legacyDir);

    // ---- §A fixture 自证（对表终验证据清单） ----
    {
      const db = new Database(join(legacyDir, 'juscite.db'), { readonly: true });
      const turnsCols = db.prepare('PRAGMA table_info(turns)').all().map((c) => c.name);
      const wantTurnsCols = ['id', 'thread_id', 'status', 'error', 'mode', 'gui_plan', 'created_at', 'updated_at'];
      check('A1', 'fixture turns 列形态 == 终验证据 turns_columns（无 client_request_id/model）',
        JSON.stringify(turnsCols) === JSON.stringify(wantTurnsCols), JSON.stringify(turnsCols));
      const threadsCols = db.prepare('PRAGMA table_info(threads)').all().map((c) => c.name);
      check('A2', 'fixture threads 为 0.2.0 时代完整形态（19 列，已带 opencode_session…case_id）',
        threadsCols.length === 19 && threadsCols.includes('opencode_session') && threadsCols.includes('case_id'),
        `${threadsCols.length} 列`);
      const idxNames = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL").all().map((r) => r.name).sort();
      check('A3', 'fixture 外建索引 == {idx_items_turn, idx_turns_thread}（== 终验证据 indexes 非自动项）',
        JSON.stringify(idxNames) === JSON.stringify(['idx_items_turn', 'idx_turns_thread']), JSON.stringify(idxNames));
      const n = db.prepare('SELECT COUNT(*) c FROM turns').get().c;
      check('A4', 'fixture 存量 seed 计数（threads=2 turns=3）', n === 3, `turns=${n}`);
      db.close();
    }

    // ---- §B dist 源序守卫 ----
    {
      const src = readFileSync(join(REPO_ROOT, 'runtime', 'dist', 'store', 'db.js'), 'utf8');
      const posAlter = src.indexOf('ALTER TABLE turns ADD COLUMN client_request_id');
      const posIndex = src.indexOf('idx_turns_request ON turns(thread_id, client_request_id)');
      check('B1', 'dist 内 client_request_id ALTER 在场', posAlter > 0, `pos=${posAlter}`);
      check('B2', 'dist 内 idx_turns_request 建点在 ALTER 之后（迁移序修复在产物中）',
        posIndex > posAlter && posIndex > 0, `index@${posIndex} > alter@${posAlter}`);
    }

    // ---- §C openStore 旧库零炸（缺陷原本必炸点） ----
    const { openStore } = await imp('store/db.js');
    let store;
    let openErr = null;
    try {
      store = openStore(legacyDir);
    } catch (e) {
      openErr = e;
    }
    check('C1', 'openStore(pre-S4.1 旧库) 零炸（SqliteError: no such column 不再发生）', store && !openErr,
      openErr ? `${openErr.constructor.name}: ${openErr.message}` : 'opened');

    // ---- §D 迁移后新列/索引就位 ----
    {
      const db = new Database(join(legacyDir, 'juscite.db'), { readonly: true });
      const turnsCols = db.prepare('PRAGMA table_info(turns)').all().map((c) => c.name);
      check('D1', 'turns 新列就位：client_request_id + model',
        turnsCols.includes('client_request_id') && turnsCols.includes('model'), JSON.stringify(turnsCols));
      const idxRows = db.prepare("SELECT name, sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL").all();
      const req = idxRows.find((r) => r.name === 'idx_turns_request');
      check('D2', 'idx_turns_request 就位且定义正确',
        !!req && /idx_turns_request/.test(req.sql) && /thread_id,\s*client_request_id/.test(req.sql.replace(/\s+/g, ' ')),
        req ? req.sql.replace(/\s+/g, ' ') : 'missing');
      const names = idxRows.map((r) => r.name);
      check('D3', '旧索引保全：idx_turns_thread/idx_items_turn 仍在',
        names.includes('idx_turns_thread') && names.includes('idx_items_turn'), JSON.stringify(names.sort()));
      db.close();
    }

    // ---- §E 存量数据保全（store 公开 API 逐面） ----
    {
      const threads = store.listThreads(100);
      check('E1', 'listThreads 保全：2 条旧线程', threads.length === 2, `n=${threads.length}`);
      const t1 = store.getThread(T1);
      check('E2', '旧线程逐字段保全（goal/todos/case_id/relation/opencode_session/model）',
        !!t1 && t1.case_id === 'case-synthetic-001' && t1.relation === 'primary'
        && t1.model === 'legacy-model-x' && JSON.parse(t1.goal).objective === '合成目标（升级保全样例）'
        && JSON.parse(t1.todos).length === 1);
      const t2 = store.getThread(T2);
      check('E3', 'side 旧线程保全', !!t2 && t2.relation === 'side');
      const turns = store.listTurnsOfThread(T1);
      check('E4', '旧回合保全：3 条、状态/错误/计划逐字段（completed/failed/running）',
        turns.length === 3
        && turns.find((t) => t.id === 'sr2-legacy-turn-1')?.status === 'completed'
        && turns.find((t) => t.id === 'sr2-legacy-turn-2')?.status === 'failed'
        && turns.find((t) => t.id === 'sr2-legacy-turn-2')?.gui_plan === '旧计划文本'
        && turns.find((t) => t.id === 'sr2-legacy-turn-3')?.status === 'running');
      const items = store.listItemsOfThread(T1);
      check('E5', '旧 items 保全：4 条、kind/text 经 payload 可读',
        items.length === 4 && items.filter((i) => i.kind === 'user_message').length === 2
        && items.some((i) => i.text === '合成旧库用户消息'));
      const assistantText = store.latestAssistantText(T1);
      check('E6', 'latestAssistantText 读旧助理文本', assistantText === '合成旧库第二条助理回复', String(assistantText));
      const maxSeq = store.maxSeqOf(T1);
      const evs = store.eventsSince(T1, 0);
      check('E7', '旧 events 保全：maxSeq=2、2 条可解析（turn_started/turn_completed）',
        maxSeq === 2 && evs.length === 2 && evs[0].kind === 'turn_started' && evs[1].kind === 'turn_completed');
      const sess = store.getThreadSession(T1);
      check('E8', 'opencode_session 只读映射保全（旧库导入定位面）', sess === 'oc_legacy_session_1', String(sess));
    }

    // ---- §F 新列功能面（走新索引查询路径） ----
    let newTurnId = '';
    {
      const nt = Date.now();
      store.createThread({
        id: 'sr2-post-thread', title: 'SR2 升级后新线程', status: 'idle', mode: 'agent',
        created_at: nt, updated_at: nt,
      });
      newTurnId = 'sr2-post-turn-1';
      const rec = store.createTurn({
        id: newTurnId, thread_id: 'sr2-post-thread', status: 'queued', error: null,
        mode: null, gui_plan: null, client_request_id: 'sr2-crid-001', model: null,
        created_at: nt, updated_at: nt,
      });
      check('F1', '升级后 createTurn 带新列 client_request_id 落行成功', rec?.id === newTurnId);
      const hit = store.findTurnByClientRequest('sr2-post-thread', 'sr2-crid-001');
      check('F2', 'findTurnByClientRequest 走 (thread_id, client_request_id) 新索引查回原行',
        hit?.id === newTurnId && hit?.client_request_id === 'sr2-crid-001');
      const miss = store.findTurnByClientRequest('sr2-post-thread', 'sr2-crid-nonexist');
      check('F3', '同 thread 无匹配请求 ID 返回空（无跨线程误配）', miss === undefined);
      const claim1 = store.claimQueuedTurn(newTurnId);
      const claim2 = store.claimQueuedTurn(newTurnId);
      check('F4', 'queued→running 原子领取：首次 true、二次 false', claim1 === true && claim2 === false);
    }

    // ---- §G 重开幂等（二次 openStore） ----
    {
      let store2;
      let err2 = null;
      try {
        store2 = openStore(legacyDir);
      } catch (e) {
        err2 = e;
      }
      check('G1', '二次 openStore（已迁移库）零炸', store2 && !err2,
        err2 ? `${err2.constructor.name}: ${err2.message}` : 'opened');
      const turns1 = store.listTurnsOfThread(T1);
      const turns2 = store2.listTurnsOfThread(T1);
      check('G2', '重开后存量数据不变（T1 回合仍 3 条且 id 序一致）',
        turns1.length === 3 && JSON.stringify(turns2.map((t) => t.id)) === JSON.stringify(turns1.map((t) => t.id)));
      const threads2 = store2.listThreads(100);
      check('G3', '重开后线程总数 3（2 旧 + 1 升级后新建）', threads2.length === 3, `n=${threads2.length}`);
    }

    console.log(`\nRESULT: ${passed} passed, ${failed} failed${failures.length ? ` :: ${failures.join(',')}` : ''}`);
    process.exitCode = failed > 0 ? 1 : 0;
  } finally {
    try {
      rmSync(scratch, { recursive: true, force: true });
    } catch {
      /* scratch cleanup best-effort; fail-closed on check results above */
    }
  }
}

main().catch((e) => {
  console.error('PROBE ERROR:', e);
  process.exit(1);
});
