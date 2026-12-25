#!/usr/bin/env node
/**
 * R-01 repro: IM/Schedule 轮询契约打穿 — GET /v1/threads/:id 缺 `turns[]`。
 *
 * 壳侧事实（技术储备原型壳 out/main/index.cjs，只读审读；考古 docs/archaeology/01-kun-shell-runtime.md，参照目录已归档 _archive-legacy/juscite-Kun版/）：
 *   waitForAssistantResult(): 轮询 GET /v1/threads/:id，`detail.turns.find(t=>t.id===turnId)`
 *   → 找不到 targetTurn 就 continue，直到 deadline 抛 "Timed out waiting for agent response"。
 *   resolveReusableThread(): `detail.turns.filter(isRunning)` → 恒空 → 永不 interrupt 旧 turn。
 * 技术储备原型 runtime 事实（dist/server/routes/threads.js getThread；参照目录已归档 _archive-legacy/juscite-Kun版/）：
 *   返回 ThreadSchema.parse(hydratedThread) —— ThreadSchema 含 `turns: z.array(TurnSchema).default([])`，
 *   且 hydrate 把 session items 灌进 turn.items。
 *
 * 本探针：spawn 本仓 runtime（stub delegate，零额度），跑一轮完整 turn，
 * 然后用与壳逐语义等价的轮询循环驱动，断言：
 *   (a) 响应无 turns 字段（壳 targetTurn 恒 undefined）
 *   (b) 逐语义等价的壳轮询循环在 runtime turn 早已 completed 后仍永不收敛
 *   (c) resolveReusableThread 同因恒判"无 running turn"
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url)); // probes/ -> repo root? no: probes/repromats/recheck -> up 3
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const port = Number(process.argv[2] ?? 18751);
const TOKEN = 'recheck-token';
const entry = join(ROOT, 'runtime', 'dist', 'cli', 'serve-entry.js');
if (!existsSync(entry)) { console.error('FAIL: runtime/dist not built'); process.exit(1); }

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-recheck-im-'));
const child = spawn(process.execPath, [entry, '--host', '127.0.0.1', '--port', String(port), '--data-dir', dataDir], {
  env: { ...process.env, JUSCITE_DELEGATE: 'stub', JUSCITE_RUNTIME_TOKEN: TOKEN },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let stderr = '';
child.stderr.on('data', (d) => (stderr += String(d)));
const base = `http://127.0.0.1:${port}`;
const H = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };

const cleanup = (code) => {
  child.kill('SIGKILL');
  setTimeout(() => { try { rmSync(dataDir, { recursive: true, force: true }); } catch {} process.exit(code); }, 500);
};

// wait ready
let ready = false;
child.stdout.on('data', (d) => { if (String(d).includes('JUSCITE_READY')) ready = true; });
const t0 = Date.now();
while (!ready && Date.now() - t0 < 12000) await new Promise((r) => setTimeout(r, 200));
if (!ready) { console.error('FAIL: no READY line\n', stderr.slice(-1500)); cleanup(1); }

// thread + turn (stub completes in ~1s)
const th = await (await fetch(`${base}/v1/threads`, { method: 'POST', headers: H, body: JSON.stringify({ title: 'im-poll' }) })).json();
const turn = await (await fetch(`${base}/v1/threads/${th.id}/turns`, { method: 'POST', headers: H, body: JSON.stringify({ prompt: 'hello-im' }) })).json();
await new Promise((r) => setTimeout(r, 2500)); // let the stub turn finish

const detailRes = await fetch(`${base}/v1/threads/${th.id}`, { headers: H });
const detail = await detailRes.json();
const turnGet = await (await fetch(`${base}/v1/threads/${th.id}/turns/${turn.turnId}`, { headers: H })).json();

console.log('detail keys:', Object.keys(detail).join(','));
console.log('detail.turns =', JSON.stringify(detail.turns));
console.log('detail.items =', JSON.stringify(detail.items));
console.log('turn detail GET items count =', Array.isArray(turnGet.items) ? turnGet.items.length : 'n/a', 'status =', turnGet.status);

// (a) shape assertion
const missingTurns = !Array.isArray(detail.turns);
console.log(`[a] detail.turns missing: ${missingTurns} (shell targetTurn -> undefined forever)`);

// (b) shell-equivalent poll loop, shortened deadline 3s
const isRunningStatus = (s) => s === 'running' || s === 'queued';
let converged = false, polled = 0;
const deadline = Date.now() + 3000;
while (Date.now() < deadline) {
  polled++;
  const d = JSON.parse((await (await fetch(`${base}/v1/threads/${th.id}`, { headers: H })).text()));
  const targetTurn = Array.isArray(d.turns) ? d.turns.find((t) => t.id === turn.turnId) : undefined;
  if (!targetTurn) continue;             // verbatim shell behavior
  if (isRunningStatus(targetTurn.status)) continue;
  converged = true; break;
}
console.log(`[b] shell-equivalent poll loop converged: ${converged} (polls=${polled}; runtime turn status is actually '${turnGet.status}')`);

// (c) resolveReusableThread equivalent: running-turn detection
const runningTurns = (Array.isArray(detail.turns) ? detail.turns : []).filter((t) => isRunningStatus(t.status));
console.log(`[c] shell resolveReusableThread sees running turns: ${runningTurns.length} (runtime truth: status='${turnGet.status}')`);

const pass = missingTurns && !converged;
console.log(pass ? 'REPRO-CONFIRMED: IM/Schedule poll contract pierced (turns[] absent)' : 'NOT-REPRODUCED');
cleanup(pass ? 0 : 2);
