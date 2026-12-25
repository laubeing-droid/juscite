#!/usr/bin/env node
/**
 * FALSIFY R1 — assistant_text_delta 语义失配（spawned runtime + stub delegate，零额度）。
 *
 * 反例假设：渲染端把 delta.item.text 当【增量】消费——
 *   壳代理 mergeAdjacentDelta: text = prev.text + cur.text （技术储备原型壳 out/main/index.cjs:19798，参照目录已归档 _archive-legacy/juscite-Kun版/）
 *   渲染端 onDeltas: liveAssistant += delta.text （AppShell-CPumORKe.js:7656 一带）
 *   技术储备原型 runtime 发的是增量（agent-loop.js:3096 slice(emittedVisibleTextLength)）
 * 我方 runtime 每个 delta 携带【完整累积文本】（opencode-delegate.ts:217 / types.ts stub）。
 * 复现：收全 SSE 流，按渲染端语义重放 delta，比对最终文本。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const PORT = Number(process.argv.includes('--port') ? process.argv[process.argv.indexOf('--port') + 1] : '18861');
const TOKEN = 'probe-token-123';
const entry = join(REPO, 'runtime/dist/cli/serve-entry.js');
if (!existsSync(entry)) { console.error('FAIL: runtime/dist 未编译'); process.exit(1); }

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-falsify-r1-'));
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

// 等 ready
let ready = false;
child.stdout.on('data', (d) => { if (String(d).includes('JUSCITE_READY ')) ready = true; });
for (let i = 0; i < 100 && !ready; i++) await new Promise((r) => setTimeout(r, 100));
if (!ready) { console.error('FAIL: runtime 未就绪', stderr.slice(-500)); child.kill('SIGKILL'); process.exit(1); }

const results = [];
const check = (id, desc, ok, detail) => { results.push({ id, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail ? ` :: ${detail}` : ''}`); };

const thread = (await api('/v1/threads', { method: 'POST', body: JSON.stringify({ title: 'r1' }) })).body;
const turnStart = (await api(`/v1/threads/${thread.id}/turns`, { method: 'POST', body: JSON.stringify({ prompt: 'hello' }) })).body;

// SSE 全量收流（stub 回复 ~150 字符，24 字符/片、20ms 间隔）
const ctrl = new AbortController();
const sseRes = await fetch(`${base}/v1/threads/${thread.id}/events?since_seq=0`, { headers: { authorization: `Bearer ${TOKEN}` }, signal: ctrl.signal });
const reader = sseRes.body.getReader();
const dec = new TextDecoder();
let buf = '';
const frames = [];
let closed = false;
const readLoop = (async () => {
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) { closed = true; return; }
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, idx); buf = buf.slice(idx + 2);
        const idm = /^id: (.+)$/m.exec(frame);
        const km = /^event: (.+)$/m.exec(frame);
        const dm = /^data: (.+)$/m.exec(frame);
        if (idm && km && dm) frames.push({ id: Number(idm[1]), kind: km[1], data: JSON.parse(dm[1]) });
      }
    }
  } catch { closed = true; }
})();
const deadline = Date.now() + 15_000;
while (Date.now() < deadline && !frames.some((f) => f.kind === 'turn_completed')) await new Promise((r) => setTimeout(r, 150));
ctrl.abort();

const deltas = frames.filter((f) => f.kind === 'assistant_text_delta');
check('R1-1', '收到 ≥2 条 assistant_text_delta（有比较意义）', deltas.length >= 2, `deltas=${deltas.length} frames=${frames.length}`);

// 渲染端语义重放：onDeltas => liveAssistant += delta.text（item.text）
let liveAssistant = '';
for (const d of deltas) liveAssistant += String(d.data?.item?.text ?? '');
// 真实文本 = 最后一条 delta 的 item.text（我方每条都携带全文）
const truth = String(deltas.at(-1)?.data?.item?.text ?? '');
// 落库文本（store 侧）
const turnDetail = await api(`/v1/threads/${thread.id}/turns/${turnStart.turnId}`);
const storedText = String((turnDetail.body?.items ?? []).find((i) => i.kind === 'assistant_text')?.text ?? '');

check('R1-2', '渲染端语义重放文本 == 真实回复文本（失配则 FAIL=坐实重复膨胀）',
  liveAssistant === truth, `rendered=${liveAssistant.length}ch truth=${truth.length}ch`);
check('R1-3', '渲染端语义重放文本 == store 落库文本',
  liveAssistant === storedText, `rendered=${liveAssistant.length}ch stored=${storedText.length}ch`);
console.log(`      truth      (${truth.length}ch): ${JSON.stringify(truth.slice(0, 60))}...`);
console.log(`      renderer   (${liveAssistant.length}ch): ${JSON.stringify(liveAssistant.slice(0, 60))}...`);
console.log(`      膨胀倍率 = ${(liveAssistant.length / Math.max(1, truth.length)).toFixed(1)}x（delta 数=${deltas.length}）`);

// 壳代理合并语义等价性：mergeAdjacentDelta 也是拼接 → 与逐条追加等价（数学上同为求和），无需单独模拟。

child.kill('SIGTERM');
await new Promise((r) => setTimeout(r, 600));
try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0 ? '\nR1 ALL-AS-PREDICTED（代码扛住）' : `\nR1 有 ${failed.length} 条坐实失配`);
process.exit(0); // R1 的 FAIL 即 finding 坐实，探针本身恒 exit 0（复现成功=证据）
