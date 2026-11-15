#!/usr/bin/env node
/**
 * FALSIFY R4 — SSE 重放与实时交错（spawned runtime + stub，零额度）。
 *   A. turn 进行中接入订阅（since_seq=0）：重放批与实时流交错后 seq 严格递增、无重复无丢失
 *   B. 双订阅者并发（一个先连、一个中途连）：两者各自流内 seq 严格递增；先连者是后连者的前缀
 *   C. since_seq(query) 优先于 Last-Event-ID(header)：两者同给时按 query 重放
 *   D. 仅 Last-Event-ID：从该 seq 之后重放
 *   E. 心跳：订阅保持 ~16.5s 至少收 1 帧 id/event:heartbeat 的完整帧，且落库（重放可见）
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const PORT = Number(process.argv.includes('--port') ? process.argv[process.argv.indexOf('--port') + 1] : '18862');
const TOKEN = 'probe-token-123';
const entry = join(REPO, 'runtime/dist/cli/serve-entry.js');
if (!existsSync(entry)) { console.error('FAIL: runtime/dist 未编译'); process.exit(1); }

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-falsify-r4-'));
const child = spawn(process.execPath, [entry, '--host', '127.0.0.1', '--port', String(PORT), '--data-dir', dataDir, '--model', 'probe-model'], {
  env: { ...process.env, JUSCITE_DELEGATE: 'stub', JUSCITE_RUNTIME_TOKEN: TOKEN },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let stderr = '';
child.stderr.on('data', (d) => (stderr += String(d)));
const base = `http://127.0.0.1:${PORT}`;
const api = async (path, init) => {
  const res = await fetch(base + path, { ...init, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  return { status: res.status, body: await res.json().catch(() => null) };
};

let ready = false;
child.stdout.on('data', (d) => { if (String(d).includes('JUSCITE_READY ')) ready = true; });
for (let i = 0; i < 100 && !ready; i++) await new Promise((r) => setTimeout(r, 100));
if (!ready) { console.error('FAIL: runtime 未就绪', stderr.slice(-500)); child.kill('SIGKILL'); process.exit(1); }

const results = [];
const check = (id, desc, ok, detail) => { results.push({ id, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail ? ` :: ${detail}` : ''}`); };

/** 订阅器：collect frames until predicate or timeout */
async function subscribe(threadId, { sinceQuery, lastEventId } = {}, until, timeoutMs = 15_000) {
  const ctrl = new AbortController();
  const qs = sinceQuery !== undefined ? `?since_seq=${sinceQuery}` : '';
  const res = await fetch(`${base}/v1/threads/${threadId}/events${qs}`, {
    headers: { authorization: `Bearer ${TOKEN}`, ...(lastEventId !== undefined ? { 'last-event-id': String(lastEventId) } : {}) },
    signal: ctrl.signal,
  });
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const frames = [];
  const t0 = Date.now();
  try {
    for (;;) {
      if (until(frames)) break;
      if (Date.now() - t0 > timeoutMs) break;
      const { done, value } = await Promise.race([
        reader.read(),
        new Promise((r) => setTimeout(r, 200)).then(() => ({ done: false, value: undefined, tick: true })),
      ]);
      if (done) break;
      if (value) {
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const f = buf.slice(0, idx); buf = buf.slice(idx + 2);
          const idm = /^id: (.+)$/m.exec(f); const km = /^event: (.+)$/m.exec(f); const dm = /^data: (.+)$/m.exec(f);
          if (idm && km && dm) frames.push({ id: Number(idm[1]), kind: km[1], data: JSON.parse(dm[1]) });
        }
        if (until(frames)) break;
      }
    }
  } catch { /* aborted */ }
  ctrl.abort();
  return frames;
}
const seqsOf = (frames) => frames.map((f) => f.id);
const strictlyIncreasing = (a) => a.every((s, i) => i === 0 || s > a[i - 1]);

// ---------- A+B: turn 进行中双订阅 ----------
const thread = (await api('/v1/threads', { method: 'POST', body: JSON.stringify({ title: 'r4' }) })).body;
const turnStart = (await api(`/v1/threads/${thread.id}/turns`, { method: 'POST', body: JSON.stringify({ prompt: 'hello' }) })).body;
const hasTerminal = (fs) => fs.some((f) => f.kind === 'turn_completed' || f.kind === 'turn_aborted' || f.kind === 'turn_failed');
const [early, late] = await Promise.all([
  subscribe(thread.id, { sinceQuery: 0 }, hasTerminal),          // 立即连（重放 0 条 + 全实时）
  new Promise((r) => setTimeout(r, 80)).then(() => subscribe(thread.id, { sinceQuery: 0 }, hasTerminal)), // turn 中途连（重放前缀 + 余下实时）
]);
const eSeqs = seqsOf(early), lSeqs = seqsOf(late);
check('A1', '早订阅者 seq 严格递增（无乱序/重复）', strictlyIncreasing(eSeqs), `n=${eSeqs.length}`);
check('A2', '中途订阅者 seq 严格递增', strictlyIncreasing(lSeqs), `n=${lSeqs.length}`);
const prefixOk = lSeqs.length <= eSeqs.length && lSeqs.every((s, i) => eSeqs[i] === s);
check('B1', '中途订阅者事件序列 = 早订阅者的前缀（重放批与实时流无缝拼接、零丢失）', prefixOk,
  `early=${JSON.stringify(eSeqs)} late=${JSON.stringify(lSeqs)}`);
const uniq = new Set(eSeqs);
check('B2', '同流内无重复 seq', uniq.size === eSeqs.length, `frames=${eSeqs.length} uniq=${uniq.size}`);

// ---------- C/D: since_seq vs Last-Event-ID ----------
const [mixed, headerOnly] = await Promise.all([
  subscribe(thread.id, { sinceQuery: 2, lastEventId: 5 }, (fs) => fs.length >= 3, 5000),
  subscribe(thread.id, { lastEventId: 3 }, (fs) => fs.length >= 3, 5000),
]);
check('C1', 'query since_seq=2 优先于 header Last-Event-ID=5（首帧 id=3 而非 6）',
  mixed[0]?.id === 3, `first ids=${JSON.stringify(seqsOf(mixed).slice(0, 5))}`);
check('D1', '仅 Last-Event-ID=3 时从 4 起重放', headerOnly[0]?.id === 4, `first ids=${JSON.stringify(seqsOf(headerOnly).slice(0, 5))}`);

// ---------- E: 心跳帧（15s 间隔，等 16.5s） ----------
const hbFrames = await subscribe(thread.id, { sinceQuery: 0 }, (fs) => fs.some((f) => f.kind === 'heartbeat'), 17_000);
const hb = hbFrames.find((f) => f.kind === 'heartbeat');
check('E1', '16.5s 内收到完整心跳帧（id: N + event: heartbeat + data JSON）', !!hb, `kinds=${JSON.stringify([...new Set(hbFrames.map((f) => f.kind))])}`);
if (hb) {
  check('E2', '心跳帧 data 含 seq/threadId/kind=heartbeat（完整事件帧）', hb.data?.kind === 'heartbeat' && typeof hb.data?.seq === 'number' && hb.data?.threadId === thread.id, `seq=${hb.data?.seq}`);
  // 落库验证：重放从头能看到心跳
  const replay = await subscribe(thread.id, { sinceQuery: 0 }, (fs) => fs.some((f) => f.kind === 'heartbeat'), 5000);
  check('E3', '心跳已持久化（新订阅重放可见同一 seq）', replay.some((f) => f.kind === 'heartbeat' && f.id === hb.id), `hb seq=${hb.id}`);
}
// 双订阅心跳放大：第二个订阅者再等一拍 → 事件表心跳条数随订阅者数线性增长
const before = (await subscribe(thread.id, { sinceQuery: 0 }, (fs) => fs.some((f) => f.kind === 'heartbeat'), 17_000)).filter((f) => f.kind === 'heartbeat').length;
const both = await Promise.all([
  subscribe(thread.id, { sinceQuery: 0 }, (fs) => fs.filter((f) => f.kind === 'heartbeat').length >= 2, 34_000),
  subscribe(thread.id, { sinceQuery: 0 }, (fs) => fs.filter((f) => f.kind === 'heartbeat').length >= 2, 34_000),
]);
const hbInDb = both[0].filter((f) => f.kind === 'heartbeat').length;
check('E4', `双订阅者并存时 15s 内事件表新增 ≥2 条心跳（每订阅者独立占号落库）`,
  hbInDb >= 2, `replay seen heartbeats=${hbInDb} (单订阅基线=${before})`);

child.kill('SIGTERM');
await new Promise((r) => setTimeout(r, 600));
try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0 ? '\nR4 ALL-AS-PREDICTED' : `\nR4 有 ${failed.length} 条与预期不符`);
process.exit(failed.length === 0 ? 0 : 1);
