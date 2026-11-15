#!/usr/bin/env node
/**
 * R-05 repro: servedModel 钳制未覆盖 GET /v1/threads 列表。
 *
 * 修复面（improvement-log 2026-11-15 界面模型显示不实）：创建/单查/turn 三处钳制，
 * "旧线程存量 model 值由单查覆盖，无需迁库"。
 * 漏洞面：http-server.ts:202-205 列表直接 toContractThread（原始 DB 值）。
 * 渲染端 threadFromCore（AppShell bundle）对列表项同样读 thread.model。
 * 复现：建线程后把 DB 行 model 改回遗留预设 id（模拟修复前建的存量线程），
 * 列表回 glm-4-air（未钳制）、单查回 servedModel —— 同一线程两个面不一致。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const port = Number(process.argv[2] ?? 18753);
const TOKEN = 'recheck-token';
const entry = join(ROOT, 'runtime', 'dist', 'cli', 'serve-entry.js');
if (!existsSync(entry)) { console.error('FAIL: runtime/dist not built'); process.exit(1); }

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-recheck-sm-'));
const child = spawn(process.execPath, [entry, '--host', '127.0.0.1', '--port', String(port), '--data-dir', dataDir], {
  env: { ...process.env, JUSCITE_DELEGATE: 'stub', JUSCITE_RUNTIME_TOKEN: TOKEN }, // 无 JUSCITE_MODEL → servedModel=默认 glm-5.3-flash
  stdio: ['ignore', 'pipe', 'pipe'],
});
const base = `http://127.0.0.1:${port}`;
const H = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
const cleanup = (code) => { child.kill('SIGKILL'); setTimeout(() => { try { rmSync(dataDir, { recursive: true, force: true }); } catch {} process.exit(code); }, 500); };

let ready = false;
child.stdout.on('data', (d) => { if (String(d).includes('JUSCITE_READY')) ready = true; });
const t0 = Date.now();
while (!ready && Date.now() - t0 < 12000) await new Promise((r) => setTimeout(r, 200));
if (!ready) { console.error('FAIL: no READY'); cleanup(1); }

const th = await (await fetch(`${base}/v1/threads`, { method: 'POST', headers: H, body: JSON.stringify({ title: 'legacy' }) })).json();
console.log('created thread model (pinned):', th.model);

// 直接改 DB 行为遗留预设 id（模拟修复前存量线程；better-sqlite3 WAL 并发安全）
const require2 = createRequire(join(ROOT, 'runtime', 'package.json'));
const Database = require2('better-sqlite3');
const db = new Database(join(dataDir, 'juscite.db'));
db.prepare("UPDATE threads SET model='glm-4-air' WHERE id=?").run(th.id);
db.close();

const list = await (await fetch(`${base}/v1/threads?limit=10`, { headers: H })).json();
const detail = await (await fetch(`${base}/v1/threads/${th.id}`, { headers: H })).json();
const listModel = list.threads.find((t) => t.id === th.id)?.model;

console.log('list  model =', JSON.stringify(listModel));
console.log('detail model =', JSON.stringify(detail.model));
const repro = listModel === 'glm-4-air' && detail.model === 'glm-5.3-flash';
console.log(repro
  ? 'REPRO-CONFIRMED: 列表未钳制（旧线程在列表面回显遗留 id），单查已钳制 —— 修复不完整'
  : 'NOT-REPRODUCED');
cleanup(repro ? 0 : 2);
