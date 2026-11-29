// 【历史归档 2026-11-30 #165 S4R（方案 §6.1 行6 判定=历史）】旧内核 SDK 原生诊断
// （raw opencode SDK roundtrip）：@opencode-ai/sdk 随 #165 S2 出树后本诊断不可运行，
// 自 probes/ 归档至 repromats（manifest 生成器不扫 repromats，探针清单随之出册）。
// 原件逐字节保全于此；Pi 侧等价诊断面=probes/probe-s2-pi-delegate.mjs（合成供应商
// 实捕获 path/headers/model/schema）。
// Diagnostic: raw opencode SDK roundtrip (bypasses our runtime entirely)
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOpencodeClient } from '../runtime/node_modules/@opencode-ai/sdk/dist/index.js';

// repo root anchored to the script's location - works from any invocation cwd
const ROOT = fileURLToPath(new URL('..', import.meta.url)); // probes/ -> repo root

// mask credential-shaped material before it reaches stdout/stderr (KEY 不打日志)
const redact = (s) => s
  .replace(/("(?:api_?key|apikey|key|token|password|secret)"\s*:\s*")[^"]+/gi, '$1[redacted]')
  .replace(/\b(?:sk|key|token)[_-][A-Za-z0-9._-]{12,}\b/gi, '[redacted]')
  .replace(/Bearer\s+[A-Za-z0-9._-]{12,}/gi, 'Bearer [redacted]');

const work = join(ROOT, 'probes', '.diag-opencode');
rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, 'config'), { recursive: true });
mkdirSync(join(work, 'data'), { recursive: true });
mkdirSync(join(work, 'cache'), { recursive: true });
mkdirSync(join(work, 'state'), { recursive: true });

// read key from runtime/.env
const envText = readFileSync(join(ROOT, 'runtime', '.env'), 'utf8');
const envMap = {};
for (const line of envText.split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m) envMap[m[1]] = m[2];
}
const BASE_URL = envMap.OPENCODE_PROVIDER_BASE_URL;
const API_KEY = envMap.OPENCODE_PROVIDER_API_KEY;
const MODEL = envMap.OPENCODE_MODEL ?? 'glm-5.3-flash';
console.log('provider:', BASE_URL, '| model:', MODEL, '| key:', API_KEY ? `present(${API_KEY.length} chars, redacted)` : 'MISSING');

const configPath = join(work, 'opencode.json');
writeFileSync(configPath, JSON.stringify({
  $schema: 'https://opencode.ai/config.json',
  permission: { external_directory: { '*': 'allow' } },
  model: `diag/${MODEL}`,
  provider: {
    diag: {
      npm: '@ai-sdk/openai-compatible',
      options: { baseURL: BASE_URL, apiKey: API_KEY, headerTimeout: false, chunkTimeout: false },
      models: { [MODEL]: { limit: { context: 200000, output: 32768 } } },
    },
  },
  mcp: {},
}, null, 2));

const PORT = 18990;
const pw = randomBytes(16).toString('base64url');
const proc = spawn(process.env.JUSCITE_OPENCODE_BIN ?? join(ROOT, 'vendor/opencode/package/bin/opencode.exe'),
  ['serve', '--hostname', '127.0.0.1', '--port', String(PORT)],
  { cwd: join(work, 'config'), env: { ...process.env, XDG_CONFIG_HOME: join(work, 'config'), XDG_DATA_HOME: join(work, 'data'), XDG_CACHE_HOME: join(work, 'cache'), XDG_STATE_HOME: join(work, 'state'), OPENCODE_CONFIG: configPath, OPENCODE_SERVER_PASSWORD: pw }, stdio: ['ignore', 'pipe', 'pipe'] });
let serr = '';
proc.stderr.on('data', (d) => (serr += String(d)));
proc.stdout.on('data', (d) => console.log('[serve out]', String(d).trim().slice(0, 200)));

const base = `http://127.0.0.1:${PORT}`;
const auth = { authorization: `Basic ${Buffer.from(`opencode:${pw}`).toString('base64')}` };

async function waitReady() {
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    try {
      const r = await fetch(`${base}/global/health`, { headers: auth, signal: AbortSignal.timeout(2000) });
      const b = await r.json();
      if (b.healthy === true) { console.log('ready, kernel', b.version); return; }
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('sidecar not ready; stderr=' + redact(serr.slice(-500)));
}
await waitReady();

const client = createOpencodeClient({ baseUrl: base, headers: auth });

// providers sanity (redact any credential material before printing)
try {
  const prov = await client.config.providers();
  const pd = prov?.data ?? prov;
  const redacted = JSON.stringify(pd).replace(/"(key|api_?key)"\s*:\s*"[^"]*"/gi, '"$1":"***"');
  console.log('providers:', redacted.slice(0, 300));
} catch (e) { console.log('providers ERR:', String(e).slice(0, 200)); }

// global event pump - raw logging
const seen = [];
const pumpCtrl = new AbortController();
void (async () => {
  try {
    const sse = await client.event.subscribe({ signal: pumpCtrl.signal });
    for await (const ev of sse?.stream ?? sse) {
      const t = ev?.type ?? ev?.data?.type;
      const props = ev?.properties ?? ev?.data?.properties ?? {};
      seen.push({ t, keys: Object.keys(props ?? {}) });
      if (seen.length <= 40) console.log('[evt]', t, JSON.stringify(props).slice(0, 220));
      if (t === 'session.idle') break;
    }
  } catch (e) {
    if (!pumpCtrl.signal.aborted) console.log('[pump ERR]', String(e).slice(0, 200));
  }
})();

const sess = await client.session.create({ body: { title: 'diag' } });
const sessionId = sess?.data?.id ?? sess?.id;
console.log('session:', sessionId);

const promptRes = await client.session.promptAsync({ path: { id: sessionId }, body: { parts: [{ type: 'text', text: '用一句话介绍你自己' }] } });
console.log('promptAsync accepted:', JSON.stringify(promptRes?.data ?? promptRes).slice(0, 200));

// wait for idle/finish up to 60s - a probe that never reached idle is a FAIL,
// not a silent pass (waiting must gate the exit code)
const t0 = Date.now();
let sawIdle = false;
while (Date.now() - t0 < 60000) {
  if (seen.some((s) => s.t === 'session.idle')) { sawIdle = true; console.log('IDLE seen; total events:', seen.length); break; }
  await new Promise((r) => setTimeout(r, 500));
}
pumpCtrl.abort();
proc.kill('SIGKILL');
await new Promise((r) => setTimeout(r, 1200)); // let Windows release file handles before rmdir
try { rmSync(work, { recursive: true, force: true }); } catch { /* sidecar cwd handle may linger */ }
console.log('done. event types seen:', [...new Set(seen.map((s) => s.t))].join(','));
if (!sawIdle) {
  console.error('FAIL: session.idle never arrived within 60s (roundtrip incomplete)');
  process.exit(1);
}
console.log('PASS: diag-opencode (serve -> session.create -> promptAsync -> session.idle roundtrip)');
process.exit(0);
