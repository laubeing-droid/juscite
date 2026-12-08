/**
 * vis030-fix11-realkernel — FIX-11 真内核数值档（业主整改单 FIX-11 ②/③取证）。
 *
 * 以装机 App 自带的 Electron-as-node（Juscite.exe，ABI 与打包态 better-sqlite3
 * 一致）起本仓 runtime/dist（即重打进 asar 的同一份代码），JUSCITE_DELEGATE=
 * opencode + runtime/.env 的 KEY（只进子进程 env，不打印），发一条短消息：
 *   1) SSE usage 事件 event.usage 数值非零（promptTokens>0、completionTokens>0、
 *      totalTokens=prompt+completion）——真内核 1.19.5 的 message.updated
 *      tokens/cost 确实被 delegate 提取（stub 诚实零值语义不受影响）；
 *   2) GET /v1/usage?group_by=thread 桶数值与事件一致且非零——最后一公里线材通。
 * 断言全过 exit 0；数值为零（内核不报）→ exit 3（ escalate 证据）。
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const APP_NODE = 'D:/JusciteVision030/Juscite.exe';
// folder-mode app tree (resources/app takes precedence over the locked-pending-delete
// app.asar tombstone; synced from packaging/out/asar-src with the FIX-11 build)
const ENTRY = 'D:/JusciteVision030/resources/app/juscite/dist/cli/serve-entry.js';
const OPENCODE_BIN = 'D:/JusciteVision030/resources/app/bin/opencode.exe';
const PORT = 18944;
const TOKEN = 'fix11-realkernel';

const envText = readFileSync(new URL('../runtime/.env', import.meta.url), 'utf8');
const envMap = {};
for (const line of envText.split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m) envMap[m[1]] = m[2];
}
if (!envMap.OPENCODE_PROVIDER_API_KEY || !envMap.OPENCODE_PROVIDER_BASE_URL) {
  console.error('FAIL: runtime/.env missing provider credentials');
  process.exit(1);
}
const redact = (s) => String(s ?? '').split(envMap.OPENCODE_PROVIDER_API_KEY).join('***');

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-fix11-rk-'));
const env = {
  ...process.env,
  ELECTRON_RUN_AS_NODE: '1',
  JUSCITE_DELEGATE: 'opencode',
  JUSCITE_RUNTIME_TOKEN: TOKEN,
  JUSCITE_OPENCODE_BIN: OPENCODE_BIN,
  OPENCODE_PROVIDER_BASE_URL: envMap.OPENCODE_PROVIDER_BASE_URL,
  OPENCODE_PROVIDER_API_KEY: envMap.OPENCODE_PROVIDER_API_KEY,
  ...(envMap.OPENCODE_PROVIDER_NAME ? { OPENCODE_PROVIDER_NAME: envMap.OPENCODE_PROVIDER_NAME } : {}),
  ...(envMap.OPENCODE_MODEL ? { OPENCODE_MODEL: envMap.OPENCODE_MODEL } : {}),
};
for (const k of ['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy']) delete env[k];

const child = spawn(APP_NODE, [ENTRY, '--host', '127.0.0.1', '--port', String(PORT), '--data-dir', dataDir], {
  env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let readyLine = null, stderrTail = '', banner = '';
child.stdout.on('data', (d) => { for (const l of String(d).split('\n')) if (l.startsWith('JUSCITE_READY ')) readyLine = l.slice(14).trim(); });
child.stderr.on('data', (d) => { stderrTail = (stderrTail + String(d)).slice(-3000); if (String(d).includes('delegate=')) banner = String(d).trim(); });

const cleanup = async (code) => {
  try { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* gone */ }
  await new Promise((r) => setTimeout(r, 1200));
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
  process.exit(code);
};
const fail = async (msg) => { console.error('FAIL:', redact(msg)); console.error('banner:', redact(banner)); console.error('stderr tail:', redact(stderrTail.slice(-1000))); await cleanup(1); };

const t0 = Date.now();
while (!readyLine && Date.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 200));
if (!readyLine) await fail('no JUSCITE_READY');
if (!/delegate=opencode/.test(banner)) await fail(`delegate banner not opencode: "${banner}"`);
console.log(`handshake OK; banner: ${redact(banner)}`);

const base = `http://127.0.0.1:${PORT}`;
const jfetch = async (p, opts = {}) => {
  const res = await fetch(base + p, { headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, ...opts });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const th = await jfetch('/v1/threads', { method: 'POST', body: JSON.stringify({ title: 'fix11-realkernel' }) });
const threadId = th.body?.id;
if (th.status !== 200 || !threadId) await fail(`thread create: ${JSON.stringify(th)}`);
const turn = await jfetch(`/v1/threads/${threadId}/turns`, { method: 'POST', body: JSON.stringify({ prompt: '只回复两个字：收到' }) });
if (turn.status !== 200 || !turn.body?.turnId) await fail(`turn start: ${JSON.stringify(turn)}`);
console.log(`thread ${threadId} turn ${turn.body.turnId} started`);

// SSE until terminal
const ctrl = new AbortController();
const sse = await fetch(`${base}/v1/threads/${threadId}/events?since_seq=0`, { headers: { authorization: `Bearer ${TOKEN}` }, signal: ctrl.signal });
const reader = sse.body.getReader();
const dec = new TextDecoder();
let buf = '', terminal = null, usageFrame = null;
const frames = [];
const readLoop = (async () => {
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buf += dec.decode(value, { stream: true });
      for (;;) {
        const i = buf.indexOf('\n\n');
        if (i < 0) break;
        const f = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = /^event: (.+)$/m.exec(f); const da = /^data: (.+)$/m.exec(f);
        if (!ev) continue;
        let payload = {}; try { payload = da ? JSON.parse(da[1]) : {}; } catch { /* keep */ }
        frames.push({ kind: ev[1], payload });
        if (ev[1] === 'usage') usageFrame = payload;
        if (['turn_completed', 'turn_failed', 'turn_aborted'].includes(ev[1])) terminal = { kind: ev[1], payload };
      }
    }
  } catch { /* aborted */ }
})();
const deadline = Date.now() + 120000;
while (!terminal && Date.now() < deadline) await new Promise((r) => setTimeout(r, 300));
ctrl.abort();
if (!terminal) await fail('no terminal event in 120s');
if (terminal.kind !== 'turn_completed') await fail(`turn ended ${terminal.kind}: ${JSON.stringify(terminal.payload).slice(0, 300)}`);
if (!usageFrame) await fail('turn completed but NO usage event in stream');

const u = usageFrame.usage ?? {};
console.log(`usage event: model=${usageFrame.model} prompt=${u.promptTokens} completion=${u.completionTokens} total=${u.totalTokens} cost=${u.costUsd} turns=${u.turns}`);

const agg = await jfetch('/v1/usage?group_by=thread');
const bucket = (agg.body?.buckets ?? []).find((b) => b.thread_id === threadId);
console.log(`group_by=thread bucket: ${JSON.stringify(bucket)}`);

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const eventOk = isNum(u.promptTokens) && isNum(u.completionTokens) && u.promptTokens > 0 && u.completionTokens > 0 && u.totalTokens === u.promptTokens + u.completionTokens;
const bucketOk = agg.status === 200 && !!bucket && bucket.input_tokens === u.promptTokens && bucket.output_tokens === u.completionTokens && bucket.total_tokens === u.totalTokens && bucket.turns >= 1 && bucket.input_tokens > 0;

if (eventOk && bucketOk) {
  console.log(`PASS: vis030-fix11-realkernel —— 真内核 usage 非零且聚合桶逐项一致（in=${bucket.input_tokens} out=${bucket.output_tokens} cost_usd=${bucket.cost_usd}）`);
  await cleanup(0);
} else if (eventOk && !bucketOk) {
  console.error('FAIL: event 非零但聚合桶失配');
  await cleanup(2);
} else {
  // 真内核没有报出数值 —— escalation 证据（FIX-11 ⑤ 情形）
  console.error('ZERO-VALUES: 真内核 message.updated 未携带非零 tokens —— 需上报裁定');
  await cleanup(3);
}
