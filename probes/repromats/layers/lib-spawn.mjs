/**
 * Shared spawn helper for the layer-audit probes (bug-hunt 2026-11-15).
 * Standard posture copied from probes/probe-health.mjs: node + dist entry,
 * stub delegate via child env, temp dataDir, guaranteed cleanup.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url)); // probes/repromats/layers -> repo root
export const ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'cli', 'serve-entry.js');

if (!existsSync(ENTRY)) {
  console.error(`FAIL: ${ENTRY} not found; build first`);
  process.exit(1);
}

export function spawnRuntime({ port, dataDir, token = 'layer-token-1', host = '127.0.0.1', extraEnv = {} } = {}) {
  const dir = dataDir ?? mkdtempSync(join(tmpdir(), 'juscite-layer-'));
  const child = spawn(
    process.execPath,
    [ENTRY, '--host', host, '--port', String(port), '--data-dir', dir],
    {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        JUSCITE_RUNTIME_TOKEN: token,
        JUSCITE_DELEGATE: 'stub',
        ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const rt = {
    child,
    dataDir: dir,
    base: `http://${host}:${port}`,
    token,
    stdout: '',
    stderr: '',
    readyLine: null,
    dead: false,
  };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  return rt;
}

export async function waitReady(rt, ms = 12000) {
  const t0 = Date.now();
  while (!rt.readyLine && !rt.dead && Date.now() - t0 < ms) await sleep(150);
  return rt.readyLine;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function req(rt, path, { method = 'GET', token = true, body, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (token) h.authorization = `Bearer ${rt.token}`;
  if (body !== undefined && !raw) {
    h['content-type'] = h['content-type'] ?? 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(rt.base + path, { method, headers: h, body, signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, text, json };
}

/** Open an SSE stream and collect raw frames until `stop()` or deadline. */
export async function openSse(rt, threadId, { sinceSeq = 0, token = true } = {}) {
  const ctrl = new AbortController();
  const res = await fetch(`${rt.base}/v1/threads/${threadId}/events?since_seq=${sinceSeq}`, {
    headers: token ? { authorization: `Bearer ${rt.token}` } : {},
    signal: ctrl.signal,
  });
  const state = { status: res.status, chunks: [], frames: [], closed: false, error: null, abort: () => ctrl.abort() };
  if (res.status !== 200) {
    state.closed = true;
    ctrl.abort();
    state.text = await res.text().catch(() => '');
    return state;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) { state.closed = true; return; }
        const text = dec.decode(value, { stream: true });
        state.chunks.push(text);
        state.text = (state.text ?? '') + text;
        for (const m of text.matchAll(/^event: (.+)$/gm)) state.frames.push(m[1]);
      }
    } catch (err) {
      if (!ctrl.signal.aborted) state.error = String(err);
      state.closed = true;
    }
  })();
  return state;
}

/** Parse `id:`/`event:` pairs out of accumulated SSE chunks (full frames). */
export function parseFrames(state) {
  const out = [];
  const text = state.text ?? state.chunks.join('');
  for (const block of text.split('\n\n')) {
    const id = /^id: (\d+)$/m.exec(block);
    const ev = /^event: (.+)$/m.exec(block);
    const data = /^data: (.+)$/m.exec(block);
    if (id || ev) out.push({ seq: id ? Number(id[1]) : undefined, kind: ev?.[1], data: data?.[1] });
  }
  return out;
}

export function cleanup(rt) {
  try { rt.child.kill('SIGKILL'); } catch { /* already gone */ }
  try { if (rt.dataDir?.includes(tmpdir())) rmSync(rt.dataDir, { recursive: true, force: true }); } catch { /* best effort */ }
}

export function report(name, rows) {
  console.log(`\n=== ${name} ===`);
  for (const [k, v] of Object.entries(rows)) console.log(`${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`);
}
