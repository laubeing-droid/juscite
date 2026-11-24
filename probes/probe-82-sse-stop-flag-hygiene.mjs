#!/usr/bin/env node
/**
 * probe-82-sse-stop-flag-hygiene — PIT #82（RV-35）票面验收：SSE 终止清
 * stopFlags、旧连接回调不删新连接映射、非 2xx 释放 socket。
 *
 * 票面判定（真实 node:http loopback 复现锚，L2C-009）：
 *   ①40 次正常 EOF 后 requests=0、flags=40——res 'end'/'error'、req 'error'
 *     只删 sseStreams 不删 sseStopFlags；stopSse 因 sseStreams 已无条目提前
 *     return，永远走不到 stopFlags.delete（renderer 正常收尾 stopSse 后同样）；
 *   ②同 streamId 替换：第二连接仍活着，旧连接异步 error 回调后
 *     trackedAfterOldCallback=false、stopResult=false——旧回调无代际/句柄身份
 *     判断，删掉了新 req 的映射；
 *   ③非 2xx 响应未 resume/destroy（socket 滞留）。
 *
 * 修法（shell-source/src/main/runtime-client.ts）：startSse 按连接实例统一
 *   finish 清理——两 map 仅在仍指向本连接 req 时成对删除（身份守卫）；三处
 *   事件回调全走 finish；非 2xx 分支 finish+resume（弃身泄流防 socket 滞留）；
 *   stopSse 无条件删 flag（流条目已亡也能独立清 flag，nothing-to-stop 仍 false）。
 *
 * 被测面：HEAD 源码临时 tsc 构建（tsconfig.node.json）→ 真编译产物
 * RuntimeSupervisor 进程内直驱 + 真 node:http loopback 夹具（127.0.0.1 临时
 * 端口；结束销毁全部夹具 socket；合成材料零外网零凭据）。
 *
 * 运行：node probes/probe-82-sse-stop-flag-hygiene.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const { check, finish } = (() => {
  const results = [];
  const check = (id, desc, ok, detail) => {
    results.push({ id, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
    return ok;
  };
  const finish = (label) => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0 ? `\n${label}: ALL PASS (${results.length} checks)` : `\n${label}: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish };
})();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const SHELL = join(REPO_ROOT, 'shell-source');
const SHELL_TSC = join(SHELL, 'node_modules', 'typescript', 'bin', 'tsc');
const BUILD = join(SHELL, `.probe-build-82-shell-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

let uncaughtCount = 0;
let unhandledRejectionCount = 0;
process.on('uncaughtException', (err) => { uncaughtCount += 1; console.log(`  [trap] uncaughtException: ${err?.message ?? err}`); });
process.on('unhandledRejection', (err) => { unhandledRejectionCount += 1; console.log(`  [trap] unhandledRejection: ${String(err)}`); });

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建 + electron 合成 stub（probe-85 姿态）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD shell node face ==');
if (!existsSync(SHELL_TSC)) { console.error('FAIL: shell-source typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [SHELL_TSC, '-p', join(SHELL, 'tsconfig.node.json'), '--outDir', BUILD], {
  cwd: SHELL, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD shell node 面临时 tsc 构建成功（exit 0）', build.status === 0, (build.stderr || build.stdout || '').slice(0, 600))) {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-82-sse-stop-flag-hygiene'));
}
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

mkdirSync(join(BUILD, 'node_modules', 'electron'), { recursive: true });
writeFileSync(join(BUILD, 'node_modules', 'electron', 'package.json'), JSON.stringify({ name: 'electron', main: 'index.js' }));
writeFileSync(join(BUILD, 'node_modules', 'electron', 'index.js'), 'module.exports = { app: { quit: () => {} } };\n');

const { RuntimeSupervisor } = await import(pathToFileURL(join(BUILD, 'main', 'runtime-client.js')).href);
check('boot/import', '真编译产物 main/runtime-client.js 导入成功（RuntimeSupervisor）', typeof RuntimeSupervisor === 'function');

// ---------------------------------------------------------------------------
// 2) 真 node:http loopback 夹具（票面取证同姿态）
// ---------------------------------------------------------------------------
const sockets = new Set();
let totalConnections = 0;
const server = http.createServer((req, res) => {
  const p = req.url ?? '';
  res.setHeader('content-type', 'text/event-stream');
  // startSse 的 path = /v1/threads/<threadId>/events；探针以 threadId 携带夹具
  // 模式标记（thread-eof / thread-refuse / thread-reset / 其余=live 帧后保持）
  if (p.includes('thread-eof')) {
    res.writeHead(200);
    res.write('id: 1\nevent: heartbeat\ndata: {}\n\n');
    res.end(); // 正常 EOF
  } else if (p.includes('thread-refuse')) {
    res.writeHead(503, { 'content-type': 'text/plain' });
    res.end('service unavailable'); // 非 2xx + 有 body（滞留锚）
  } else if (p.includes('thread-reset')) {
    res.writeHead(200);
    res.write('id: 1\nevent: heartbeat\ndata: {}\n\n');
    setTimeout(() => { try { res.socket?.destroy(); } catch { /* 夹具 */ } }, 30); // 服务端突然断
  } else { // live：帧后保持
    res.writeHead(200);
    res.write('id: 1\nevent: heartbeat\ndata: {}\n\n');
  }
});
server.on('connection', (s) => { totalConnections += 1; sockets.add(s); s.on('close', () => sockets.delete(s)); });
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const PORT = server.address().port;

const sup = new RuntimeSupervisor({ appRoot: REPO_ROOT, dataDir: join(tmpdir(), `probe82-${process.pid}`), preferredPort: PORT });
// 私有字段在编译产物上是普通属性（TS private 是擦除期的）——探针直驱同 #100 前
// 家族姿态：只灌注 startSse/stopSse 依赖的 port/ready/token 三面
sup.port = PORT;
sup.ready = true;
sup.token = 'probe-token';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** startSse 直驱：返回 {done, onEnd/onError/onEvent 记录}（done=onEnd 或 onError 落地） */
function drive(streamId, mode) {
  const rec = { events: [], ended: null, error: null, done: null };
  const p = sup.startSse(streamId, `thread-${mode}`, undefined, {
    onEvent: (f) => rec.events.push(f),
    onEnd: () => { rec.ended = true; rec.done = rec.done ?? 'end'; },
    onError: (e) => { rec.error = e; rec.done = rec.done ?? 'error'; },
  });
  return { rec, p };
}
const mapsState = () => ({ streams: sup.sseStreams.size, flags: sup.sseStopFlags.size });

// ---------------------------------------------------------------------------
// 3) 锚①：40 次连接终局（20 自然 EOF + 20 renderer 主动 stopSse 收尾）→ 两 map 回零
// ---------------------------------------------------------------------------
console.log('== 3) 40 terminations (20 natural EOF + 20 manual stops): both maps return to zero ==');
{
  let endCount = 0;
  for (let i = 0; i < 20; i++) {
    const { rec } = drive(`eof-${i}`, 'eof');
    // startSse 是 async（内部 stopSse+request 注册同步、响应回调异步）——等终局
    for (let t = 0; t < 100 && !rec.done; t++) await sleep(5);
    if (rec.ended) endCount += 1;
  }
  const afterEof = mapsState();
  check('anchor/eof-onend', '20 次自然 EOF 全部送达 onEnd', endCount === 20, String(endCount));
  check('anchor/eof-streams-zero', `EOF 后 sseStreams 回零（原缺陷只删本 map，此项本就过）`, afterEof.streams === 0, JSON.stringify(afterEof));

  let stopOk = 0;
  for (let i = 0; i < 20; i++) {
    const { rec } = drive(`live-${i}`, 'live');
    for (let t = 0; t < 100 && rec.events.length === 0; t++) await sleep(5);
    if (sup.stopSse(`live-${i}`)) stopOk += 1;
  }
  const afterStops = mapsState();
  check('anchor/manual-stops-ok', '20 次主动 stopSse 全部返回 true', stopOk === 20, String(stopOk));
  check('anchor/stops-both-zero', '主动收尾后两 map 成对回零', afterStops.streams === 0 && afterStops.flags === 0, JSON.stringify(afterStops));

  // 票面锚①判别式：自然 EOF 后 stopSse 不许滞留 flag——EOF 条目已删，stop 返回
  // false（nothing-to-stop），但 flags 也必须是 0（原缺陷 flags=40 的同一机理）
  const { rec: eofRec } = drive('eof-final', 'eof');
  for (let t = 0; t < 100 && !eofRec.done; t++) await sleep(5);
  const stopAfterEof = sup.stopSse('eof-final');
  const s = mapsState();
  check('anchor/stop-after-eof', '自然 EOF 后 stopSse=false 且 flag 零滞留（票面 flags=40 锚归零）',
    stopAfterEof === false && s.streams === 0 && s.flags === 0, `stop=${stopAfterEof} ${JSON.stringify(s)}`);
}

// ---------------------------------------------------------------------------
// 4) 锚②：同 streamId 替换——旧连接迟到回调不得删新连接映射，新连接可停
// ---------------------------------------------------------------------------
console.log('== 4) same-id replacement: elder late callback spares the younger mapping ==');
{
  const a = drive('dup', 'live');
  for (let t = 0; t < 100 && a.rec.events.length === 0; t++) await sleep(5);
  check('dup/first-alive', '第一连接 A 在册并收到帧', a.rec.events.length >= 1);

  // 替换：startSse 内部先 stopSse('dup')（A 的 req destroy，stopFlag 置 closedByUs）
  // → B 注册。A 的 res 迟到 error 在后续 tick 触发——原缺陷此刻删掉 B 的映射。
  const b = drive('dup', 'live');
  for (let t = 0; t < 100 && b.rec.events.length === 0; t++) await sleep(5);
  check('dup/second-alive', '替换后第二连接 B 在册并收到帧（secondRequestStillAlive 面）', b.rec.events.length >= 1);

  // 观察窗：给 A 的迟到回调足够 tick 落地（原缺陷在此窗口删新映射）
  await sleep(300);
  const s1 = mapsState();
  check('dup/mapping-survives', '旧回调观察窗后 sseStreams 仍含 dup（trackedAfterOldCallback 面）', s1.streams === 1, JSON.stringify(s1));
  const stopResult = sup.stopSse('dup');
  const s2 = mapsState();
  check('dup/new-stoppable', '新连接可停（stopResult=true，票面锚 false→true）', stopResult === true, String(stopResult));
  check('dup/zero-after-stop', '停新连接后两 map 回零', s2.streams === 0 && s2.flags === 0, JSON.stringify(s2));
}

// ---------------------------------------------------------------------------
// 5) 锚②补：服务端突然断（真 error 路径）→ onError 具名 + 两 map 成对清
// ---------------------------------------------------------------------------
console.log('== 5) server abrupt reset: named onError + pair cleanup ==');
{
  const { rec } = drive('reset-1', 'reset');
  for (let t = 0; t < 200 && !rec.done; t++) await sleep(5);
  check('reset/onerror-named', '服务端断连 → onError runtime_offline 具名（非静默）',
    !!rec.error && rec.error.code === 'runtime_offline', rec.error?.message ?? 'none');
  const s = mapsState();
  check('reset/maps-clean', 'error 路径两 map 成对清（原缺陷 flags 滞留的 error 变体）', s.streams === 0 && s.flags === 0, JSON.stringify(s));
}

// ---------------------------------------------------------------------------
// 6) 锚③：非 2xx 拒绝 → onError 具名 + 两 map 即清 + socket 释放（drain 归零）
// ---------------------------------------------------------------------------
console.log('== 6) refused 503: named onError, maps clear, drained socket back to pool ==');
{
  const { rec } = drive('refuse-1', 'refuse');
  for (let t = 0; t < 200 && !rec.done; t++) await sleep(5);
  check('refuse/onerror-named', '非 2xx → onError runtime_unhealthy 具名（HTTP 503）',
    !!rec.error && rec.error.code === 'runtime_unhealthy' && /HTTP 503/.test(rec.error.message), rec.error?.message ?? 'none');
  const s = mapsState();
  check('refuse/maps-clear', '拒绝面两 map 即清（原缺陷 stream+flag 双滞留直到手动 stop）', s.streams === 0 && s.flags === 0, JSON.stringify(s));
  // 滞留判别（机理面）：undrained 的 503 body 让该 socket 不可复用——原缺陷下
  // 随后任一请求都要新开 TCP 连接；resume 弃身泄流后响应完成、socket 归池，
  // 同源后续请求零新连接（keep-alive 复用）。判别式=连接计数不再增长。
  const connsBefore = totalConnections;
  const after = drive('refuse-after', 'eof');
  for (let t = 0; t < 200 && !after.rec.done; t++) await sleep(5);
  check('refuse/socket-reusable', '拒绝连接 resume 后归池复用（后续请求零新连接；原缺陷未读 body=必新开）',
    after.rec.ended === true && totalConnections === connsBefore, `conns ${connsBefore}->${totalConnections}`);
}

// ---------------------------------------------------------------------------
// 7) stopSse 独立清 flag（nothing-to-stop 面保 false）+ 回归正常帧流
// ---------------------------------------------------------------------------
console.log('== 7) stopSse flag independence + healthy frame flow regression ==');
{
  sup.sseStopFlags.set('orphan-flag', () => {});
  const r = sup.stopSse('orphan-flag');
  const s = mapsState();
  check('stop/orphan-flag-cleared', '孤儿 flag 独立清除（票面「stop 可独立删除 flag」）', r === false && s.flags === 0, `ret=${r} flags=${s.flags}`);

  const { rec } = drive('happy-1', 'eof');
  for (let t = 0; t < 100 && !rec.done; t++) await sleep(5);
  check('regress/frame-shape', '正常面回归：帧解析照常（id/event/data 三键）',
    rec.events.length >= 1 && rec.events[0].id === '1' && rec.events[0].event === 'heartbeat', JSON.stringify(rec.events[0] ?? {}));
  check('regress/onend', '正常面回归：EOF → onEnd', rec.ended === true);
}

// ---------------------------------------------------------------------------
// 8) W 钉：实现面具名
// ---------------------------------------------------------------------------
console.log('== 8) source pins ==');
{
  const src = read(join(SHELL, 'src', 'main', 'runtime-client.ts'));
  check('pin/identity-guard', 'finish 身份守卫在位（sseStreams.get(streamId) !== req 即跳过）',
    src.includes('if (this.sseStreams.get(streamId) !== req) return;'));
  check('pin/stop-unconditional-flag', 'stopSse 无条件删 flag 在位', /stopSse\(streamId: string\): boolean \{[\s\S]*?this\.sseStopFlags\.delete\(streamId\);/.test(src));
  check('pin/resume-on-refuse', '非 2xx 分支 resume 释流在位', /status < 200 \|\| status >= 300[\s\S]*?res\.resume\(\);/.test(src));
  check('pin/finish-pair', 'finish 两 map 成对删除在位',
    /const finish = \(\): void => \{[\s\S]*?this\.sseStreams\.delete\(streamId\);[\s\S]*?this\.sseStopFlags\.delete\(streamId\);[\s\S]*?\};/.test(src));
}

// ---------------------------------------------------------------------------
// 9) 夹具清场
// ---------------------------------------------------------------------------
for (const s of [...sockets]) { try { s.destroy(); } catch { /* 夹具 */ } }
await new Promise((r) => server.close(r));
try { rmSync(join(tmpdir(), `probe82-${process.pid}`), { recursive: true, force: true }); } catch { /* best effort */ }

check('trap/uncaught-zero', '全程零 uncaughtException', uncaughtCount === 0, String(uncaughtCount));
check('trap/unhandled-zero', '全程零 unhandledRejection', unhandledRejectionCount === 0, String(unhandledRejectionCount));

process.exit(finish('probe-82-sse-stop-flag-hygiene'));
