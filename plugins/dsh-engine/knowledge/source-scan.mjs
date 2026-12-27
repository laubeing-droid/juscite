import { createHash } from 'node:crypto';
import { watch } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { extractOriginal } from './ks/source-index.mjs';
import { call, caseAccess, fail } from './qa/groups.js';

const hash = (data) => createHash('sha256').update(data).digest('hex');
const excluded = (p) => p.split(/[\\/]/).some((n) => /^([.~]|AGENTS\.md$|case\.yaml$|node_modules$|\$RECYCLE.BIN$|System Volume Information$)/i.test(n));

async function rootOf(caseId, hook) {
  const row = await call('cases/workbench/workspace-root?id=' + encodeURIComponent(caseId), undefined, hook);
  if (row.caseId !== caseId || !row.root || await realpath(row.root) !== row.root) fail('case_root_unavailable', 409);
  return row.root;
}

async function snapshot(root, path, signal) {
  signal.throwIfAborted();
  const file = join(root, path);
  const stat = await lstat(file);
  if (!stat.isFile() || stat.nlink > 1 || await realpath(file) !== file) fail('unsafe_file', 409);
  if (stat.size > 20 * 1024 * 1024) fail('scan_file_limit', 413);
  const handle = await open(file, 'r');
  try {
    const now = await handle.stat();
    if (now.ino !== stat.ino || now.dev !== stat.dev || now.nlink > 1 || now.size !== stat.size) fail('file_changed', 409);
    const bytes = await handle.readFile({ signal });
    const after = await handle.stat();
    if (now.mtimeMs !== after.mtimeMs || now.size !== bytes.length || await realpath(file) !== file) fail('file_changed', 409);
    return { bytes, revision: hash(bytes), stamp: after.mtimeMs };
  } finally { await handle.close(); }
}

async function walkTree(readDirectory, root, dir, depth, signal, queue, issues) {
  if (depth > 32) { issues.push({ path: dir, code: 'scan_depth' }); return; }
  const base = join(root, dir);
  let entries;
  try {
    if (await realpath(base) !== base) fail('unsafe_directory', 403);
    entries = await readDirectory(base, { withFileTypes: true });
  } catch (error) { issues.push({ path: dir, code: error.code }); return; }
  for (const entry of entries) {
    signal.throwIfAborted();
    const p = join(dir, entry.name);
    if (excluded(p)) continue;
    if (entry.isSymbolicLink()) issues.push({ path: p, code: 'unsafe_link' });
    else if (entry.isDirectory()) await walkTree(readDirectory, root, p, depth + 1, signal, queue, issues);
    else if (entry.isFile()) queue.push(p);
  }
}

async function indexChangedFile(env, { id, root, path, revision, signal, valid, issues }) {
  const key = 'scan-' + hash(JSON.stringify([id, root, path]));
  let state = 'ready';
  let reason = null;
  let stamp;
  try {
    const snap = await snapshot(root, path, signal);
    if (snap.revision !== revision) fail('file_changed', 409);
    stamp = snap.stamp;
    let parsed;
    if (/(?:交付报告|生成报告|法律意见书|deliverable)/i.test(path)) state = 'disabled';
    else if (/\.(mp4|mkv|mov|avi|mp3|wav)$/i.test(path)) { state = 'disabled'; reason = 'video_selection_required'; }
    else {
      parsed = await extractOriginal(path, snap.bytes, signal);
      if (parsed.quality === 'unsupported') state = 'unsupported';
      if (parsed.quality === 'needsOCR') { state = 'failed'; reason = 'needsOCR'; }
      if (parsed.quality === 'empty') reason = 'empty';
    }
    if (state === 'ready') {
      const chunks = parsed.chunks.map((c) => ({ content: c.content, metadata: { headingPath: c.section, charStart: c.start } }));
      const positions = parsed.chunks.map((c, i) => ({
        chunkIndex: i, locatorType: c.page ? 'page' : 'paragraph', pageNumber: c.page, sheetName: c.sheet,
        cellRange: c.cell, paragraphIndex: c.paragraph ?? i, anchorText: c.content.slice(0, 100),
      }));
      await env.materials.commitIndex(
        { documentId: key, sourceDocumentId: key, caseId: id, title: basename(path), chunks, positions, sourceRevision: revision },
        { signal, readRevision: async () => { await valid(); return (await snapshot(root, path, signal)).revision; } },
      );
    }
  } catch (error) {
    signal.throwIfAborted();
    if (['material_revision_conflict', 'file_changed', 'ENOENT', 'EPERM', 'EACCES', 'unsafe_file'].includes(error.code)) {
      issues.push({ path, code: error.code });
      return;
    }
    state = 'failed';
    reason = error.code || (/encrypted|password/i.test(error.message) ? 'encrypted' : 'parse_failed');
  }
  await valid();
  env.db.prepare('INSERT OR REPLACE INTO scan_file VALUES(?,?,?,?,?,?,?,?)').run(key, id, root, path, revision, stamp ?? 0, state, reason);
}

async function retireMissingFiles(env, { id, root, missing, issues, valid }) {
  for (const file of missing) {
    try { await lstat(join(root, file.path)); issues.push({ path: file.path, code: 'file_restored' }); }
    catch (error) { if (error.code !== 'ENOENT') issues.push({ path: file.path, code: error.code }); }
  }
  await valid();
  if (issues.length || !missing.length) return;
  env.db.exec('BEGIN IMMEDIATE');
  try {
    const rmFile = env.db.prepare("UPDATE scan_file SET state='deleted' WHERE id=?");
    const rmDoc = env.db.prepare("UPDATE knowledge_documents SET status='deleted' WHERE id=? AND case_id=?");
    for (const file of missing) { rmFile.run(file.id); rmDoc.run(file.id, id); }
    env.db.exec('COMMIT');
  } catch (error) { env.db.exec('ROLLBACK'); throw error; }
}

async function runScanCycle(env, item, retry) {
  const { id, root, hook } = item;
  const { signal } = hook;
  const previous = env.files(id, root);
  const seen = new Set();
  const issues = [];
  const queue = [];
  const valid = async () => {
    signal.throwIfAborted();
    const cur = await rootOf(id, hook);
    signal.throwIfAborted();
    if (cur !== root || env.active.get(id) !== item) fail('scan_root_changed', 409);
  };
  let job;
  try {
    await valid();
    const prior = env.state(id);
    env.setState(id, root, 'running', []);
    await walkTree(env.readDirectory, root, '', 0, signal, queue, issues);
    const changes = [];
    let pos = 0;
    const old = new Map(previous.map((f) => [f.path, f]));
    await Promise.all(Array.from({ length: 3 }, async () => {
      while (pos < queue.length) {
        const p = queue[pos++];
        seen.add(p);
        try {
          const prev = old.get(p);
          const { revision } = await snapshot(root, p, signal);
          if (!prev || prev.revision !== revision || (prev.state === 'failed' && (retry === true || retry === prev.id))) changes.push({ path: p, revision });
        } catch (error) { signal.throwIfAborted(); issues.push({ path: p, code: error.code }); }
      }
    }));
    const missing = previous.filter((f) => !seen.has(f.path));
    if (changes.length || missing.length || issues.length || prior?.state === 'interrupted') {
      job = env.materials.beginMaterialJob({ caseId: id, kind: 'source_scan', steps: ['scan'] }).jobId;
      env.setState(id, root, 'running', [], job);
    }
    for (const { path, revision } of changes) {
      await valid();
      await indexChangedFile(env, { id, root, path, revision, signal, valid, issues });
    }
    await valid();
    if (!issues.length) await retireMissingFiles(env, { id, root, missing, issues, valid });
    const partial = issues.length || env.files(id, root).filter((r) => r.state === 'failed').length;
    if (job) {
      if (partial) env.materials.markJobPartial(job, { code: 'scan_incomplete', stage: 'scan' });
      else { env.materials.markStepCompleted(job, 'scan', 1); env.materials.completeMaterialJob(job); }
    }
    env.setState(id, root, partial ? 'partial' : 'complete', issues, job || (prior?.root === root ? prior.job : null));
  } catch (error) {
    if (job) env.materials.markJobFailed(job, { stage: 'scan', code: signal.aborted ? 'cancelled' : (error.code || 'scan_failed') });
    if (env.active.get(id) === item) env.setState(id, root, 'failed', [{ code: error.code || 'scan_failed' }], job);
    throw error;
  }
}

function attachWatcher(env, id, root, hook) {
  const controller = new AbortController();
  const item = { id, root, controller, hook: { headers: hook.headers, signal: controller.signal }, pending: Promise.resolve() };
  const onError = (error) => {
    if (env.active.get(id) !== item) return;
    item.controller.abort(); item.watcher?.close(); clearTimeout(item.timer); env.active.delete(id);
    env.setState(id, root, 'failed', [{ code: error.code || 'watch_failed' }], env.state(id)?.job);
  };
  item.watcher = watch(root, { recursive: true, persistent: false }, (_, file) => {
    if (controller.signal.aborted || (file && excluded(file))) return;
    const now = Date.now();
    item.first ??= now;
    clearTimeout(item.timer);
    item.timer = setTimeout(() => { item.first = null; env.enqueue(item, false).catch(onError); }, Math.max(0, Math.min(300, 2000 - now + item.first)));
  });
  item.watcher.on('error', onError);
  return item;
}

async function runScanAction(env, id, action, hook, retry) {
  try { await caseAccess(id, 'edit', hook); }
  catch (error) { if (error.status === 403 || error.status === 404) await env.stop(id, 'unauthorized'); throw error; }
  if (action === 'close') { await env.stop(id); return { state: 'closed' }; }
  let root;
  try { root = await rootOf(id, hook); }
  catch (error) { await env.stop(id, 'unavailable'); return { state: 'unavailable', watching: false, issues: [{ code: error.code || 'root_offline' }], files: [] }; }
  const existing = env.active.get(id);
  if (existing && existing.root !== root) await env.stop(id, 'root_changed');
  if (action === 'scan' || action === 'retry') {
    while (!env.active.has(id) && env.active.size >= 3) await env.stop(env.active.keys().next().value, 'evicted');
    if (env.isClosed()) fail('scanner_closed', 409);
    const item = env.active.get(id) ?? attachWatcher(env, id, root, hook);
    env.active.delete(id); env.active.set(id, item);
    const cancel = () => item.controller.abort();
    hook.signal?.addEventListener('abort', cancel, { once: true });
    try { hook.signal?.throwIfAborted(); await env.enqueue(item, retry ?? true); }
    catch (error) { if (env.active.get(id) === item) await env.stop(id, 'failed').catch((r) => { if (r !== error) throw r; }); throw error; }
    finally { hook.signal?.removeEventListener('abort', cancel); }
  }
  hook.signal?.throwIfAborted();
  const row = env.state(id);
  return {
    state: row?.root === root ? row.state : 'idle', watching: env.active.has(id),
    job: row?.root === root ? row.job : undefined, scannedAt: row?.root === root ? row.scanned_at : null,
    issues: row?.root === root ? JSON.parse(row.issues) : [], files: env.files(id, root).map(({ root: _r, ...file }) => file),
  };
}

export function createScanManager(materials, readDirectory = readdir) {
  const active = new Map();
  const db = materials.scanDatabase();
  let closed = false;
  db.exec(`CREATE TABLE IF NOT EXISTS source_scan(case_id TEXT PRIMARY KEY,root TEXT,state TEXT,issues TEXT,job TEXT);
    CREATE TABLE IF NOT EXISTS scan_file(id TEXT PRIMARY KEY,case_id TEXT,root TEXT,path TEXT,revision TEXT,stamp INTEGER,state TEXT,reason TEXT);
    UPDATE material_job_steps SET status='interrupted' WHERE job_id IN (SELECT job FROM source_scan WHERE state='running') AND status IN ('pending','running');
    UPDATE material_jobs SET status='interrupted',code='scan_interrupted' WHERE id IN (SELECT job FROM source_scan WHERE state='running') AND kind='source_scan' AND status='running';
    UPDATE source_scan SET state='interrupted' WHERE state='running';`);
  if (!db.prepare('PRAGMA table_info(source_scan)').all().some((c) => c.name === 'scanned_at')) db.exec('ALTER TABLE source_scan ADD COLUMN scanned_at INTEGER');
  const update = db.prepare(`INSERT INTO source_scan(case_id,root,state,issues,job,scanned_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(case_id) DO UPDATE SET root=excluded.root,state=excluded.state,issues=excluded.issues,job=excluded.job,
      scanned_at=CASE WHEN root=excluded.root THEN coalesce(excluded.scanned_at,scanned_at) ELSE excluded.scanned_at END`);
  const env = {
    materials, readDirectory, active, db, isClosed: () => closed,
    files: (id, root) => db.prepare("SELECT * FROM scan_file WHERE case_id=? AND root=? AND state!='deleted' ORDER BY path").all(id, root),
    state: (id) => db.prepare('SELECT * FROM source_scan WHERE case_id=?').get(id),
    setState: (id, root, status, issues, job) => update.run(id, root, status, JSON.stringify(issues), job ?? null, status === 'complete' || status === 'partial' ? Date.now() : null),
    enqueue: (item, retry) => (item.pending = item.pending.then(() => runScanCycle(env, item, retry))),
    async stop(id, reason = 'closed') {
      const item = active.get(id);
      if (!item) return;
      active.delete(id); clearTimeout(item.timer); item.controller.abort(); item.watcher?.close();
      try { await item.pending; } catch (err) { if (err.name !== 'AbortError') throw err; }
      if (!active.has(id)) env.setState(id, item.root, reason, [], env.state(id)?.job);
    },
  };
  return {
    async check(row, hook) {
      const found = db.prepare("SELECT * FROM scan_file WHERE id=? AND case_id=? AND state='ready'").get(row.id, row.caseId);
      if (!found || found.revision !== row.revision) fail('scan_stale', 409);
      try {
        await caseAccess(row.caseId, 'view', hook);
        const root = await rootOf(row.caseId, hook);
        if (root !== found.root || (await snapshot(root, found.path, hook.signal)).revision !== row.revision) fail('scan_stale', 409);
      } catch { hook.signal?.throwIfAborted(); fail('scan_unavailable', 409); }
    },
    run: (id, action, hook, retry) => runScanAction(env, id, action, hook, retry),
    close: async () => { closed = true; await Promise.all([...active.keys()].map((id) => env.stop(id))); },
  };
}
