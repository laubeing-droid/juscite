/**
 * vis030-fix11-retest — FIX-11 最后一公里装机复测（业主整改单 FIX-11 ④）。
 *
 * 前提：repack-lite 已把修复后的 runtime/dist 打进 app.asar 并同步到
 * D:\JusciteVision030（装机 CDP 复测口径，工作流 dwfrun 阶段9 手法）。
 * 手法沿用 probes/vis030-retest.mjs（launchApp/cdpAttach/findRuntimePort 来自
 * vis030-lib.mjs；KEY 纪律：runtime/.env 只进子进程环境，不打印不入日志）。
 *
 * 断言（全部过才 exit 0）：
 *  1) 真内核 GLM 回复正常渲染（有正文字）；
 *  2) /v1/usage?group_by=thread 返回技术储备原型形状 buckets[]，且本会话桶
 *     input_tokens/output_tokens 非零、total=input+output、turns>=1；
 *  3) 气泡底部用量条翻数字：.ds-composer-usage-tokens 存在、可见、文本含数字
 *     （修复前实测=「暂无用量」，见 vis030-c2-usage-footer.png）；
 *  4) 截图存 probes/screenshots/vision/vis030-fix11-retest.png（业主要求路径）。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchApp, cdpAttach, findRuntimePort, sleep, appLogTail } from './vis030-lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const shotDir = join(here, 'screenshots', 'vision');
mkdirSync(shotDir, { recursive: true });
const SHOT = join(shotDir, 'vis030-fix11-retest.png');

const PROMPT = '请用大约五十字介绍《民法典》总则编的地位，直接开始正文。';

const child = launchApp({});
console.log(`[boot] pid=${child.pid}`);
const { port, health } = await findRuntimePort(child, 150000);
console.log(`[boot] port=${port} health=${JSON.stringify(health)}`);
const { browser, page } = await cdpAttach(90000);
await page.bringToFront();
await sleep(2500);

// composer ready (vis030-retest 手法)
const composer = page.locator('textarea:visible').last();
let composerReady = false;
for (let i = 0; i < 30; i++) {
  if ((await composer.count()) > 0) { composerReady = true; break; }
  await sleep(2000);
}
if (!composerReady) {
  await page.screenshot({ path: SHOT }).catch(() => {});
  console.log(JSON.stringify({ ok: false, stage: 'composer', appLogTail: appLogTail(child, 2000) }));
  process.exit(1);
}

await composer.click();
await composer.fill(PROMPT);
await composer.press('Enter');
console.log('[turn] sent, polling for stable reply...');

const deadline = Date.now() + 180000;
let prev = '';
let stableSince = 0;
let sawFailure = false;
while (Date.now() < deadline) {
  await sleep(2500);
  const body = await page.innerText('body');
  if (/turn failed|guardrail|UNIQUE constraint/i.test(body)) sawFailure = true;
  if (/暂无用量|正在读取用量/.test(body) === false && body === prev) { stableSince += 2500; if (stableSince >= 5000) break; }
  else stableSince = 0;
  prev = body;
}
const bodyFinal = await page.innerText('body');

// --- assert 1: real reply rendered ---
const replyOk = !sawFailure && /民法典|总则|民事/.test(bodyFinal) && !/delegate = stub/.test(bodyFinal);

// --- assert 2: /v1/usage?group_by=thread original shape + non-zero bucket ---
const agg = await (await fetch(`http://127.0.0.1:${port}/v1/usage?group_by=thread`)).json();
const shapeOk = agg?.group_by === 'thread' && Array.isArray(agg?.buckets) && !!agg?.totals;
// the thread just used = newest thread in list
const threads = await (await fetch(`http://127.0.0.1:${port}/v1/threads`)).json();
const first = Array.isArray(threads) ? threads[0] : (threads.threads ?? [])[0];
const bucket = (agg?.buckets ?? []).find((b) => b.thread_id === first?.id);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const bucketOk = shapeOk && !!bucket &&
  isNum(bucket.input_tokens) && isNum(bucket.output_tokens) && isNum(bucket.total_tokens) && isNum(bucket.cost_usd) && isNum(bucket.turns) &&
  bucket.input_tokens > 0 && bucket.output_tokens > 0 &&
  bucket.total_tokens === bucket.input_tokens + bucket.output_tokens && bucket.turns >= 1;

// --- assert 3: footer flipped to numbers ---
const footer = await page.evaluate(() => {
  const els = [...document.querySelectorAll('.ds-composer-usage')];
  const tok = [...document.querySelectorAll('.ds-composer-usage-tokens')];
  return {
    usageBarTexts: els.map((e) => (e.textContent || '').trim()),
    tokensTexts: tok.map((e) => ({ text: (e.textContent || '').trim(), visible: !!(e.offsetWidth || e.offsetHeight) })),
    hasZanWu: els.some((e) => (e.textContent || '').includes('暂无用量')),
  };
});
const footerOk = footer.tokensTexts.length > 0 &&
  footer.tokensTexts.some((t) => t.visible && /\d/.test(t.text)) &&
  !footer.hasZanWu;

// --- assert 4: screenshot ---
await page.bringToFront();
await sleep(1200);
await page.screenshot({ path: SHOT, fullPage: false });

const result = {
  at: new Date().toISOString(), port, replyOk, sawFailure,
  usageAgg: { shapeOk, bucketFound: !!bucket, bucket, totalsTurns: agg?.totals?.turns ?? null, totalsInput: agg?.totals?.input_tokens ?? null, totalsOutput: agg?.totals?.output_tokens ?? null },
  footer, footerOk,
  shot: SHOT,
  threadId: first?.id ?? null,
  replyExcerpt: (bodyFinal.match(/[\u4e00-\u9fa5][^]{10,120}民法典[^]{0,160}/) ?? [''])[0].slice(0, 200),
  appLogTail: appLogTail(child, 1500),
};
writeFileSync(join(shotDir, 'vis030-fix11-retest.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));

const ok = replyOk && bucketOk && footerOk;
console.log(ok ? 'PASS: vis030-fix11-retest（气泡底部用量翻数字）' : `FAIL: replyOk=${replyOk} bucketOk=${bucketOk} footerOk=${footerOk}`);

// teardown: close browser ws + app
await browser.close().catch(() => {});
try { child.kill(); } catch { /* app may outlive; taskkill below */ }
const { spawn } = await import('node:child_process');
spawn('taskkill', ['/IM', 'Juscite.exe', '/T', '/F'], { stdio: 'ignore', windowsHide: true });
await sleep(1500);
process.exit(ok ? 0 : 2);
