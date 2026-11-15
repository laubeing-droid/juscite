#!/usr/bin/env node
/**
 * R-07 probe: stderr 脱敏正则的漏网形态（端到端，走真生产链路）。
 *
 * 链路：OpencodeSidecar.start() spawn 内核 → proc.stderr 'data' → redact() →
 * lastError → waitReady 30s 超时 → Error message 内嵌 lastError=... →
 * execute() 拒绝 → turn failed（error 事件 + turns.error 列可观测）。
 *
 * 假内核：JUSCITE_OPENCODE_BIN=<node.exe> + NODE_OPTIONS=--require redact-preload.js
 * （preload 只在 argv[1]==='serve' 的子进程里吐 marker，随后进程退出；
 *  waitReady 探不到 /global/health → 30s 超时 → marker 随 lastError 出现在报文里）。
 * 观测点：turn 的 error 事件 message 里哪些形态的 marker 原样幸存（=漏网）。
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const HERE = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.argv[2] ?? 18757);
const SET = process.argv[3] ?? 'A'; // A=预测漏网形态；B=现行正则应命中形态
const TOKEN = 'recheck-token';
const entry = join(ROOT, 'runtime/dist/cli/serve-entry.js');
if (!existsSync(entry)) { console.error('FAIL: runtime/dist not built'); process.exit(1); }

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-recheck-redact-'));
// 预埋假内核：sidecar spawn 的 cwd=<dataDir>/opencode-runtime/config，主模块
// 解析先试 cwd 下精确文件名 'serve' → 命中（node spawn 参数固定为 ['serve',...]）
const fakeCfgDir = join(dataDir, 'opencode-runtime', 'config');
mkdirSync(fakeCfgDir, { recursive: true });
copyFileSync(join(HERE, 'serve-fake-kernel.js'), join(fakeCfgDir, 'serve'));

const child = spawn(process.execPath, [entry, '--host', '127.0.0.1', '--port', String(port), '--data-dir', dataDir], {
  env: {
    ...process.env,
    JUSCITE_DELEGATE: '',                       // 非 'stub' → opencode delegate
    JUSCITE_API_KEY: 'PROBE-KEY-not-a-real-key',
    JUSCITE_RUNTIME_TOKEN: TOKEN,
    JUSCITE_OPENCODE_BIN: process.execPath,     // "内核"=node，参数仍是 serve ...
    RECHECK_REDACT_SET: SET,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let stderr = '';
child.stderr.on('data', (d) => (stderr += String(d)));
const base = `http://127.0.0.1:${port}`;
const H = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
const cleanup = (code) => { child.kill('SIGKILL'); setTimeout(() => { try { rmSync(dataDir, { recursive: true, force: true }); } catch {} process.exit(code); }, 500); };

let ready = false;
child.stdout.on('data', (d) => { if (String(d).includes('JUSCITE_READY')) ready = true; });
const t0 = Date.now();
while (!ready && Date.now() - t0 < 12000) await new Promise((r) => setTimeout(r, 200));
if (!ready) { console.error('FAIL: no READY\n', stderr.slice(-1000)); cleanup(1); }

// 建线程 + 发 turn（ensureReady→假内核 spawn→marker→30s 超时→failed）
const th = await (await fetch(`${base}/v1/threads`, { method: 'POST', headers: H, body: JSON.stringify({ title: 'redact' }) })).json();
const turn = await (await fetch(`${base}/v1/threads/${th.id}/turns`, { method: 'POST', headers: H, body: JSON.stringify({ prompt: 'hi' }) })).json();
console.log('turn started; waiting for the 30s sidecar-timeout failure...');
const t1 = Date.now();
let row = null;
while (Date.now() - t1 < 45000) {
  await new Promise((r) => setTimeout(r, 1000));
  row = await (await fetch(`${base}/v1/threads/${th.id}/turns/${turn.turnId}`, { headers: H })).json();
  if (row.status !== 'running') break;
}
console.log('turn status =', row?.status);

const evs = await (await fetch(`${base}/v1/threads/${th.id}/events?since_seq=0`, { headers: H, signal: AbortSignal.timeout(3000) }).then((r) => r.text()).catch(() => ''));
const finalText = `${row?.error ?? ''}\n${evs}`;
const shapes =
  SET === 'A'
    ? [
        ['VAR=BAREVALUE env-dump (predicted leak)', 'BARESHAPEaaaaaaaaaaaaaaaaaaaa12'],
        ['bare hex.secret key (predicted leak)', 'zhipushape1234'],
        ['?apikey=URL query (predicted leak)', 'URLSHAPEaaaaaaaaaaaaaaaa12'],
      ]
    : [
        ['JSON "api_key":"…"', 'JSONSHAPEaaaaaaaaaaaa12'],
        ['Bearer …', 'BEARERSHAPEaaaaaaaaaaaa12'],
        ['sk-…', 'PREFIXSHAPEaaaaaaaaaaaa12'],
      ];
let leaked = [];
for (const [label, marker] of shapes) {
  const present = finalText.includes(marker);
  const verdict = SET === 'A' ? (present ? 'LEAKED ' : 'redacted') : (present ? 'LEAKED(意外!)' : 'redacted(命中)');
  console.log(`${verdict}  ${label}`);
  if (present && SET === 'A') leaked.push(label);
  if (present && SET === 'B') leaked.push(label);
}
console.log('---- turn error message (tail, markers are synthetic) ----');
console.log(String(row?.error ?? '(none)').slice(-700));
if (SET === 'A') {
  console.log(leaked.length > 0 ? `REPRO-CONFIRMED(集A): ${leaked.length} 个凭据形态穿透脱敏正则` : 'NOT-REPRODUCED(集A)');
  cleanup(leaked.length > 0 ? 0 : 2);
} else {
  const ok = leaked.length === 0 && finalText.includes('[redacted]');
  console.log(ok ? '集B通过：现行正则对三类引号/前缀形态全部命中（[redacted] 在报文中）' : '集B异常：应命中形态未被脱敏');
  cleanup(ok ? 0 : 2);
}
