/**
 * vis030 phase C — API-level truth gathering on the installed app (relaunch).
 * FIX-11: raw /v1/usage?group_by=thread shape vs UI buckets expectation +
 *         persisted kind='usage' events (via sqlite read of the runtime data root).
 * FIX-12: raw /v1/threads/:id/turns + detail turns[] items statuses + DB items
 *         rows (no running zombies) — the history-rebuild data source.
 * FIX-15: DB threads.model stored value vs list/detail API servedModel clamp.
 */
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchApp, cdpAttach, findRuntimePort, sleep } from './vis030-lib.mjs';
import { createRequire } from 'node:module';
const WORKSPACE_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const require = createRequire(join(WORKSPACE_ROOT, '.tools', 'package.json'));
const Database = require(join(WORKSPACE_ROOT, 'juscite', 'runtime', 'node_modules', 'better-sqlite3'));
import { spawnSync } from 'node:child_process';

const child = launchApp({});
console.log(`[C] pid=${child.pid}`);
const { port } = await findRuntimePort(child, 150000);
console.log(`[C] port=${port}`);

const list = await (await fetch(`http://127.0.0.1:${port}/v1/threads`)).json();
const arr = Array.isArray(list) ? list : (list.threads ?? []);
const th = arr[0];
console.log(`[C] thread id=${th?.id} model(list)=${th?.model} turns_hint=${JSON.stringify(th?.turns ?? null).slice(0, 80)}`);

const usageRaw = await (await fetch(`http://127.0.0.1:${port}/v1/usage?group_by=thread`)).json();
console.log(`[C][fix11] /v1/usage raw: ${JSON.stringify(usageRaw).slice(0, 600)}`);
console.log(`[C][fix11] UI expects parsed.buckets[] w/ thread_id|key|id|label + snake_case fields -> present=${'buckets' in usageRaw}`);

const detail = await (await fetch(`http://127.0.0.1:${port}/v1/threads/${th.id}`)).json();
console.log(`[C][fix15] detail model=${detail.model} keys=${Object.keys(detail).join(',')}`);
const detailTurns = detail.turns ?? [];
console.log(`[C][fix12] detail.turns count=${detailTurns.length}`);
for (const t of detailTurns) {
  console.log(`[C][fix12] turn ${t.id?.slice(0, 10)} status=${t.status} items=${JSON.stringify((t.items ?? []).map((i) => `${i.kind ?? i.type}:${i.status ?? i.state}`))}`);
}
const turnsRaw = await fetch(`http://127.0.0.1:${port}/v1/threads/${th.id}/turns`).then((r) => r.text()).catch((e) => `ERR ${e.message}`);
console.log(`[C][fix12] /turns raw: ${turnsRaw.slice(0, 400)}`);

// DB truth (read-only)
const dbPath = join(process.env.USERPROFILE ?? '', '.juscite', 'juscite', 'juscite.db');
const db = new Database(dbPath, { readonly: true });
const threadRow = db.prepare('SELECT id, title, model FROM threads').all();
console.log(`[C][fix15] DB threads: ${JSON.stringify(threadRow.map((r) => ({ id: r.id.slice(0, 10), model: r.model, title: (r.title ?? '').slice(0, 18) })))}`);
const itemRows = db.prepare('SELECT * FROM items').all();
console.log(`[C][fix12] DB items rows=${itemRows.length}`);
for (const r of itemRows) {
  const o = typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload ?? r;
  console.log(`[C][fix12] item kind=${o.kind ?? o.type} status=${o.status ?? o.state} role=${o.role ?? ''} textLen=${(o.text ?? '').length}`);
}
const usageEvents = db.prepare(`SELECT seq, payload FROM events WHERE kind = 'usage'`).all();
console.log(`[C][fix11] DB kind='usage' events=${usageEvents.length}`);
for (const e of usageEvents.slice(0, 3)) {
  const p = typeof e.payload === 'string' ? JSON.parse(e.payload) : e.payload;
  console.log(`[C][fix11] usage event seq=${e.seq} keys=${Object.keys(p).join(',')} usage=${JSON.stringify(p.usage ?? null).slice(0, 200)}`);
}
db.close();

// leave a final screenshot of the reopened old session for the record
const { page } = await cdpAttach(90000);
await page.bringToFront();
await sleep(1500);
const candidates = await page.evaluate(() => {
  const els = [...document.querySelectorAll('body *')].filter((e) => e.children.length === 0 && (e.textContent || '').includes('民法典'));
  return els.slice(-5).map((e) => ({ t: (e.textContent || '').trim().slice(0, 40), x: Math.round(e.getBoundingClientRect().x), y: Math.round(e.getBoundingClientRect().y) }));
});
const target = candidates.filter((c) => c.x < 400).sort((a, b) => a.y - b.y)[0];
if (target) { await page.mouse.click(target.x + 10, target.y + 5); await sleep(3500); }
await page.screenshot({ path: join(dirname(fileURLToPath(import.meta.url)), 'screenshots', 'vision', 'vis030-c1-old-session-full.png') });
// usage footer closeup
try {
  await page.locator('.ds-composer-usage').first().screenshot({ path: join(dirname(fileURLToPath(import.meta.url)), 'screenshots', 'vision', 'vis030-c2-usage-footer.png') });
} catch (e) { console.log(`[C] usage footer shot failed: ${e.message.slice(0, 80)}`); }

spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
console.log('[C] DONE');
process.exit(0);
