#!/usr/bin/env node
/**
 * probe-213-dev-plugin-pool — #213 dev-tree DSH plugin pool parity guard.
 * Boots runtime/dist/cli/serve-entry.js against real plugins/dsh-engine/plugins.json
 * in an isolated temp dataDir + DSH_HOME, waits for /v1/dsh/client-bundles phase === 'final',
 * and asserts all 9 domains start (started=9, failed=0, skipped=0) and docs routes return 200.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'cli', 'serve-entry.js');
const MANIFEST_PATH = join(REPO_ROOT, 'plugins', 'dsh-engine', 'plugins.json');
const TOKEN = 'probe-213-synthetic-token';
const READY_BUDGET_MS = 25_000;
const FINAL_BUDGET_MS = 120_000;
const EXPECTED_DOMAINS = Object.freeze([
  'workspace', 'skills', 'docs', 'flow', 'legal',
  'schedule-links', 'cases', 'knowledge', 'butler',
]);
const EXPECTED_CLIENT_PLUGINS = Object.freeze(
  EXPECTED_DOMAINS.filter((d) => d !== 'flow').map((d) => `@juscite/dsh-${d}`),
);
const READY_SUMMARY_RE = /dsh plugins ready: phase=final elapsed=(\d+)ms \(started=(\d+), failed=(\d+), skipped=(\d+)\)/;

function createRecorder() {
  const results = [];
  const check = (id, desc, ok, detail = '') => {
    results.push({ id, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail ? ` :: ${detail}` : ''}`);
    return ok;
  };
  const finish = () => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0
      ? `\nprobe-213-dev-plugin-pool: ALL PASS (${results.length} checks)`
      : `\nprobe-213-dev-plugin-pool: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish };
}

function buildIsolatedEnv(root) {
  const sub = (name) => { const p = join(root, name); mkdirSync(p, { recursive: true }); return p; };
  const keep = ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT'];
  const env = Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  const dataDir = sub('data');
  const tmpDir = sub('tmp');
  return {
    dataDir,
    env: {
      ...env, HOME: root, USERPROFILE: root, APPDATA: sub('roaming'), LOCALAPPDATA: sub('local'),
      DSH_HOME: sub('dsh'), TEMP: tmpDir, TMP: tmpDir, JUSCITE_DATA_DIR: dataDir,
      JUSCITE_PLUGINS_MANIFEST: MANIFEST_PATH, JUSCITE_SKIP_LOCAL_ENV: '1',
      JUSCITE_RUNTIME_TOKEN: TOKEN, JUSCITE_DELEGATE: 'stub',
    },
  };
}

function spawnRuntime(root) {
  const { dataDir, env } = buildIsolatedEnv(root);
  const child = spawn(process.execPath, [ENTRY, '--host', '127.0.0.1', '--port', '0', '--data-dir', dataDir], {
    env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const secrets = new Map();
  child.on('message', (msg) => {
    if (msg?.jusciteKeychain !== 1 || !child.connected) return;
    if (msg.op === 'set') secrets.set(msg.name, msg.value);
    if (msg.op === 'delete') secrets.delete(msg.name);
    child.send({ jusciteKeychain: 1, id: msg.id, ok: true, ...(msg.op === 'get' ? { value: secrets.get(msg.name) ?? null } : {}) });
  });
  const state = { ready: null, stderr: '', closed: once(child, 'close') };
  child.stdout.on('data', (chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (line.startsWith('JUSCITE_READY ')) state.ready = JSON.parse(line.slice('JUSCITE_READY '.length));
    }
  });
  child.stderr.on('data', (chunk) => { state.stderr += String(chunk); });
  return { child, state };
}

async function stopRuntime(child, closed) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (child.connected) { try { child.send({ type: 'juscite-runtime-shutdown' }); } catch { /* ignore */ } }
  let timer;
  try {
    await Promise.race([closed, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('shutdown timeout')), 10_000); })]);
  } catch {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed.catch(() => {});
  } finally { clearTimeout(timer); }
}

async function getJson(base, path) {
  const res = await fetch(base + path, { headers: { authorization: `Bearer ${TOKEN}` } });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function waitForFinalPhase(base, child, state) {
  const deadline = Date.now() + FINAL_BUDGET_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`runtime exited early (${child.exitCode})`);
    const res = await getJson(base, '/v1/dsh/client-bundles');
    if (res.status === 200 && res.body?.phase === 'final') {
      const flushEnd = Date.now() + 5_000;
      while (!READY_SUMMARY_RE.test(state.stderr) && Date.now() < flushEnd) await new Promise((r) => setTimeout(r, 50));
      return res.body;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`client-bundles stayed non-final past ${FINAL_BUDGET_MS}ms`);
}

function parseMountReport(stderr) {
  const m = READY_SUMMARY_RE.exec(stderr);
  const mounted = [...stderr.matchAll(/\[dsh-host\] (juscite\.bridge\.[a-z0-9-]+) mounted/g)].map((r) => r[1]);
  const errors = stderr.split(/\r?\n/).filter((l) => /ERROR \[dsh-host\]/.test(l));
  return {
    elapsedMs: m ? Number(m[1]) : null, started: m ? Number(m[2]) : null,
    failed: m ? Number(m[3]) : null, skipped: m ? Number(m[4]) : null, mounted, errors,
  };
}

async function assertDocsEndpoints(base, check) {
  const docsState = await getJson(base, '/v1/dsh/plugin-api/api/juscite-docs/state');
  check('C6-docs-state', 'GET /v1/dsh/plugin-api/api/juscite-docs/state returns 200 with non-empty templates',
    docsState.status === 200 && docsState.body?.ok === true && Array.isArray(docsState.body.templates) && docsState.body.templates.length > 0,
    `status=${docsState.status} ok=${docsState.body?.ok} templates=${docsState.body?.templates?.length ?? 0}`);
  const tplTree = await getJson(base, '/v1/dsh/plugin-api/api/juscite-docs/template-tree');
  const reportTpls = await getJson(base, '/v1/dsh/plugin-api/api/juscite-docs/report-templates');
  check('C7-docs-template-routes', 'docs template-tree and report-templates return 200 with non-empty templates',
    tplTree.status === 200 && tplTree.body?.ok === true && Number(tplTree.body?.count) > 0
      && reportTpls.status === 200 && reportTpls.body?.ok === true
      && Array.isArray(reportTpls.body?.templates) && reportTpls.body.templates.length > 0,
    `treeCount=${tplTree.body?.count ?? 0} reportTemplates=${reportTpls.body?.templates?.length ?? 0}`);
}

function assertPoolCounts(bundlesRes, stderr, check) {
  const report = parseMountReport(stderr);
  const missingDomains = EXPECTED_DOMAINS.filter((d) => !report.mounted.includes(`juscite.bridge.juscite-${d}`));
  check('C4-all-9-started', 'all 9 dev-pool domains started with failed=0 and skipped=0',
    report.started === 9 && report.failed === 0 && report.skipped === 0 && missingDomains.length === 0,
    `started=${report.started} failed=${report.failed} skipped=${report.skipped} elapsed=${report.elapsedMs}ms missing=[${missingDomains.join(',')}]`);
  if (report.errors.length > 0) console.error('mount errors:\n' + report.errors.join('\n'));
  const rows = Array.isArray(bundlesRes.bundles) ? bundlesRes.bundles : [];
  const badBundles = EXPECTED_CLIENT_PLUGINS.filter((name) => {
    const row = rows.find((r) => r.plugin === name);
    return !row || row.error !== null || typeof row.code !== 'string' || row.code.length === 0;
  });
  check('C5-client-bundles', 'all 8 client-bearing domains serve valid client bundles',
    badBundles.length === 0, `total=${rows.length} bad=[${badBundles.join(',')}]`);
}

async function main() {
  const { check, finish } = createRecorder();
  if (!check('C0-artifacts', 'runtime dist entry and plugins.json exist', existsSync(ENTRY) && existsSync(MANIFEST_PATH), ENTRY)) {
    process.exit(finish());
  }
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
  const sources = Array.isArray(manifest?.plugins) ? manifest.plugins.map((p) => p.source) : [];
  check('C1-manifest', 'plugins.json declares exact 9 domains',
    sources.length === EXPECTED_DOMAINS.length && EXPECTED_DOMAINS.every((d) => sources.includes(d)),
    `sources=[${sources.join(',')}]`);
  const root = mkdtempSync(join(tmpdir(), 'juscite-probe-213-'));
  const { child, state } = spawnRuntime(root);
  try {
    const t0 = Date.now();
    while (!state.ready && child.exitCode === null && Date.now() - t0 < READY_BUDGET_MS) await new Promise((r) => setTimeout(r, 100));
    if (!check('C2-ready', 'serve-entry emits JUSCITE_READY', Boolean(state.ready?.port), `port=${state.ready?.port ?? 'none'}`)) {
      console.error('stderr tail:\n' + state.stderr.slice(-1200));
      process.exit(finish());
    }
    child.send({ type: 'juscite-runtime-started' });
    const base = `http://127.0.0.1:${state.ready.port}`;
    const bundlesRes = await waitForFinalPhase(base, child, state);
    check('C3-phase-final', 'GET /v1/dsh/client-bundles settles phase === final within 120s',
      bundlesRes.phase === 'final', `bundles=${bundlesRes.bundles?.length ?? 0}`);
    assertPoolCounts(bundlesRes, state.stderr, check);
    await assertDocsEndpoints(base, check);
  } finally {
    await stopRuntime(child, state.closed);
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  process.exit(finish());
}

main().catch((err) => { console.error('FAIL [fatal]', err instanceof Error ? err.stack ?? err.message : String(err)); process.exit(1); });
