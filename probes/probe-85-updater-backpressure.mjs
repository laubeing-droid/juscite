#!/usr/bin/env node
/**
 * probe-85-updater-backpressure — PIT #85（RV-38）票面验收：更新下载循环必须
 * 尊重 WriteStream 背压（write()===false → 等 drain），慢盘条件下待写队列不再
 * 随整个安装包增长。
 *
 * 票面判定（复现锚）：
 *   ①16MiB 慢 Writable（highWaterMark=64KiB）原循环忽略 256 次 write(false)，
 *     峰值 writableLength=16,777,216（=整个载荷；对照等 drain 循环 65,536；
 *     256×=待写队列比）——网络 reader 与文件 writer 之间没有流控；
 *   ②处置要求：await drain 或 pipeline，保留进度统计与取消；具名风险=
 *     「取消/错误时等待 drain 永久不醒」——等待必须同时被 streamFailure（#58
 *     产物）与 abort 打断；负向做正常/慢盘/取消。
 *
 * 修法：download() pump 循环——write() 返回 false 时
 *   await Promise.race([once('drain'), streamFailure, abortFailure])
 * abortFailure=downloadController.signal 的 abort 监听（取消打破 drain 停泊）；
 * streamFailure=#58 已装的 stream 'error' reject（错误打破 drain 停泊）。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 out/main/updater.js；
 * electron 合成 stub 同 probe-58 姿态；契约注记（PIT #81 后）：download() 返回
 * GuiUpdateDownloadResult、状态广播为 shared GuiUpdateState——本探针验收面已随
 * #81 改挂新契约（具名主仓施工，非漂移）；createWriteStream 经 node:fs 模块对象
 * 运行时注桩（真编译 CJS 每次调用都查 node_fs_1.createWriteStream 属性）——
 * 注桩 sink 是真 Writable（hwm=64KiB）：_write 把字节 writeSync 进真实文件
 * （保住 updater 的 readFileSync sha512 链）后延迟 15ms 才 cb（慢盘仿真），
 * end/final 同延迟；每次 write 后记录 stream.writableLength 峰值。
 * 判别口径：载荷 1MiB（64×16KiB），固定码峰值 < hwm+2×chunk（≤128KiB 级），
 * 原缺陷行为峰值≈全载荷 1MiB（票面 256× 锚的同一机理）。
 * 合成材料，零凭据零额度，零外部网络。
 *
 * 运行：node probes/probe-85-updater-backpressure.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { Writable } from 'node:stream';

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
const BUILD = join(SHELL, `.probe-build-85-shell-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

let uncaughtCount = 0;
let unhandledRejectionCount = 0;
process.on('uncaughtException', (err) => {
  uncaughtCount += 1;
  console.log(`  [trap] uncaughtException: ${err?.message ?? err}`);
});
process.on('unhandledRejection', (err) => {
  unhandledRejectionCount += 1;
  console.log(`  [trap] unhandledRejection: ${String(err)}`);
});

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建 + electron stub + createWriteStream 注桩
// ---------------------------------------------------------------------------
console.log('== 1) build + sink instrumentation ==');
if (!existsSync(SHELL_TSC)) { console.error('FAIL: shell-source typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [SHELL_TSC, '-p', join(SHELL, 'tsconfig.node.json'), '--outDir', BUILD], {
  cwd: SHELL, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD shell node 面临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-85-updater-backpressure'));
}
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

mkdirSync(join(BUILD, 'node_modules', 'electron'), { recursive: true });
writeFileSync(join(BUILD, 'node_modules', 'electron', 'package.json'), JSON.stringify({ name: 'electron', main: 'index.js' }));
writeFileSync(join(BUILD, 'node_modules', 'electron', 'index.js'), `
module.exports = {
  app: { getVersion: () => '1.0.0', quit: () => {} },
  net: { fetch: (...a) => globalThis.__probe85.fetch(...a) },
  shell: { openPath: async () => '' }
};
`);

const HWM = 64 * 1024;
const CHUNK = Buffer.alloc(16 * 1024, 0x62); // 16KiB
const SINK = { delayMs: 15, failAt: 0, peak: 0, lastStream: null };

// 慢盘 sink：真 Writable（hwm=64KiB）+ 字节真落盘（保 sha512 链）+ 延迟 cb（慢盘仿真）
function makeSlowWriteStream(target) {
  const fd = fs.openSync(target, 'w');
  let n = 0;
  const stream = new Writable({
    highWaterMark: HWM,
    write(chunk, _enc, cb) {
      n += 1;
      if (SINK.failAt && n === SINK.failAt) {
        // 磁盘故障仿真（按真实 fs.WriteStream 的错误协议）：cb(err)——真实流
        // 出错时内部写回调必被调（error 事件随 pendingcb 清零发出）；「永不调 cb」
        // 违反流协议，会让 destroy(error) 的 error 事件被 Node 无限期推迟
        setTimeout(() => cb(new Error('EIO: synthetic disk failure at write ' + n)), 5);
        return;
      }
      setTimeout(() => {
        try { fs.writeSync(fd, chunk); cb(); } catch (e) { cb(e); }
      }, SINK.delayMs);
    },
    final(cb) {
      setTimeout(() => {
        try { fs.closeSync(fd); cb(); } catch (e) { cb(e); }
      }, SINK.delayMs);
    },
    destroy(err, cb) {
      // err 必须回传 cb（emitErrorClose 的错误来源）；吞掉=流被无错销毁，
      // 'error' 事件永不发出，#58 监听器收不到（探针首轮 T3 挂死根因）
      try { fs.closeSync(fd); } catch { /* fd already closed */ }
      cb(err);
    }
  });
  SINK.lastStream = stream;
  return stream;
}

// 注桩：真编译 CJS 的 node_fs_1.createWriteStream 属性查询在调用时发生——
// 这里换慢 sink 并包装 write 记录 writableLength 峰值
fs.createWriteStream = function patchedCreateWriteStream(target, opts) {
  const stream = makeSlowWriteStream(target);
  const origWrite = stream.write.bind(stream);
  stream.write = (chunk, ...rest) => {
    const ok = origWrite(chunk, ...rest);
    SINK.peak = Math.max(SINK.peak, stream.writableLength);
    return ok;
  };
  return stream;
};

const STAGE = { fetchImpl: null };
globalThis.__probe85 = { fetch: (url, init) => STAGE.fetchImpl(url, init) };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 合成字节源（同 probe-58：pull 驱动+宏任务让渡+cancel 守卫；stall=按需无尽源）；
// burst=每次 pull 连推多块（T1 判别前提：供源必须确定性地快于慢 sink——
// 单块跨 setTimeout(0) 在忙机上会被 sink 15ms 消化跟跑，队列永不到 hwm，
// 背压不触发→峰值断言失真）
function synthBody(chunkList, opts = {}) {
  let i = 0;
  let cancelled = false;
  const burst = opts.burst ?? 1;
  return new ReadableStream({
    pull(controller) {
      return new Promise((resolve) => {
        setTimeout(() => {
          if (cancelled) { resolve(); return; }
          if (opts.signal?.aborted) {
            try {
              controller.error(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
            } catch (stateError) {
              console.log(`  [synth] controller.error skipped: ${stateError?.message ?? stateError}`);
            }
            resolve();
            return;
          }
          if (i < chunkList.length) {
            for (let b = 0; b < burst && i < chunkList.length; b += 1) {
              controller.enqueue(chunkList[i]);
              i += 1;
            }
            resolve();
            return;
          }
          if (opts.stall) {
            controller.enqueue(CHUNK);
            resolve();
            return;
          }
          controller.close();
          resolve();
        }, 0);
      });
    },
    cancel() { cancelled = true; }
  });
}

const chunkArr = (n) => Array.from({ length: n }, () => new Uint8Array(CHUNK));

function manifestResponse(manifest) {
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => manifest };
}

const { Updater } = await import(pathToFileURL(join(BUILD, 'main', 'updater.js')).href);
check('boot/import', '真编译产物 updater.js 导入成功（fs.createWriteStream 注桩已就位）', typeof Updater === 'function');

function newUpdater(stagingDir) {
  const broadcasts = [];
  const updater = new Updater({
    baseUrl: () => 'http://synthetic.feed.local',
    stagingDir,
    channel: () => 'stable', // PIT #81 契约位：GuiUpdateInfo.channel
    broadcast: (state) => broadcasts.push(state),
    log: () => {}
  });
  return { updater, broadcasts };
}

// ---------------------------------------------------------------------------
// T1 慢盘正常下载：峰值队列有界 + 字节链完整
// ---------------------------------------------------------------------------
console.log('== T1: slow sink, bounded pending-write queue ==');
{
  const staging = mkdtempSync(join(tmpdir(), 'probe85-t1-'));
  const { updater, broadcasts } = newUpdater(staging);
  const N = 64; // 1MiB 载荷
  const sha = createHash('sha512').update(Buffer.concat(Array(N).fill(CHUNK))).digest('hex');
  SINK.peak = 0; SINK.delayMs = 15; SINK.failAt = 0;
  STAGE.fetchImpl = async (url) => {
    if (new URL(String(url)).pathname.endsWith('/latest.json')) return manifestResponse({ version: '2.0.0', url: 'http://synthetic.feed.local/pkg', sha512: sha });
    return { ok: true, status: 200, headers: { get: () => String(N * CHUNK.length) }, body: synthBody(chunkArr(N), { burst: 8 }) };
  };
  const result = await updater.download();
  check('T1a-completes', '慢盘（15ms/块）下载完成 result.ok=true（背压等待不丢完成性；#81 契约）', result.ok === true, `ok=${result.ok}`);
  check('T1a2-state-downloaded', '状态广播收敛 status=downloaded（renderer downloaded 位）',
    broadcasts[broadcasts.length - 1].status === 'downloaded', broadcasts.map((b) => b.status).join(','));
  const exe = join(staging, 'Juscite-2.0.0-setup.exe');
  let bytesOk = false;
  try { bytesOk = createHash('sha512').update(readFileSync(exe)).digest('hex') === sha; } catch { bytesOk = false; }
  check('T1b-bytes-intact', '慢 sink 字节真落盘且 sha512 一致（注桩链端到端）', bytesOk);
  const LIMIT = HWM + 2 * CHUNK.length; // 96KiB 有界判别线
  check('T1c-peak-bounded', `峰值 writableLength 有界（<${LIMIT / 1024}KiB；原缺陷行为≈全载荷 ${N * CHUNK.length / 1024}KiB=票面 256× 锚机理）`,
    SINK.peak > 0 && SINK.peak <= LIMIT, `peak=${SINK.peak}B payload=${N * CHUNK.length}B`);
  check('T1d-progress-kept', '进度统计保留：末次进度 transferred=全载荷（shared GuiUpdateProgress）',
    broadcasts.filter((b) => b.status === 'downloading' && b.progress).at(-1)?.progress.transferred === N * CHUNK.length,
    JSON.stringify(broadcasts.filter((b) => b.status === 'downloading').at(-1)?.progress));
  check('T1e-no-write-false-ignored', '背压信号真实发生且被等待（队列触顶 hwm=write() 返回 false 的必要证据；忽略背压的原行为峰值会一路涨到全载荷）',
    SINK.peak >= HWM, `peak=${SINK.peak} hwm=${HWM}`);
}

// ---------------------------------------------------------------------------
// T2 取消打破 drain 停泊（票面具名风险①：取消时等待 drain 永久不醒）
// ---------------------------------------------------------------------------
console.log('== T2: cancel breaks a parked drain wait ==');
{
  const staging = mkdtempSync(join(tmpdir(), 'probe85-t2-'));
  const { updater, broadcasts } = newUpdater(staging);
  SINK.peak = 0; SINK.delayMs = 30; SINK.failAt = 0;
  STAGE.fetchImpl = async (url, init) => {
    if (new URL(String(url)).pathname.endsWith('/latest.json')) return manifestResponse({ version: '2.0.0', url: 'http://synthetic.feed.local/pkg' });
    return { ok: true, status: 200, headers: { get: () => null }, body: synthBody(chunkArr(2), { signal: init?.signal, stall: true }) };
  };
  const pending = updater.download();
  await sleep(300); // 深入 drain 停泊区（30ms/块 → 必有多次 write(false) 停泊）
  const t0 = Date.now();
  updater.cancel();
  let hangGuard = false;
  const result = await Promise.race([pending, sleep(5000).then(() => { hangGuard = true; })]);
  const settled = Date.now() - t0;
  check('T2a-cancel-breaks-drain', '取消即时打破 drain 停泊收敛 result.ok=false+status=available（不永挂；5s 守卫未触发）',
    !hangGuard && result?.ok === false && broadcasts[broadcasts.length - 1].status === 'available' && settled < 4500,
    `ok=${result?.ok} status=${broadcasts[broadcasts.length - 1]?.status} settled=${settled}ms hangGuard=${hangGuard}`);
  check('T2b-partial-cleaned', '取消后半成品清理（#58 拆链在背压路径上仍生效）',
    !existsSync(join(staging, 'Juscite-2.0.0-setup.exe')));
}

// ---------------------------------------------------------------------------
// T3 流错误打破 drain 停泊（票面具名风险②：错误时等待 drain 永久不醒；#58 组合面）
// ---------------------------------------------------------------------------
console.log('== T3: stream error breaks a parked drain wait ==');
{
  const staging = mkdtempSync(join(tmpdir(), 'probe85-t3-'));
  const { updater, broadcasts } = newUpdater(staging);
  SINK.peak = 0; SINK.delayMs = 30; SINK.failAt = 3; // 第 3 块磁盘故障（drain 永不来）
  STAGE.fetchImpl = async (url) => {
    if (new URL(String(url)).pathname.endsWith('/latest.json')) return manifestResponse({ version: '2.0.0', url: 'http://synthetic.feed.local/pkg' });
    return { ok: true, status: 200, headers: { get: () => null }, body: synthBody(chunkArr(64)) };
  };
  let hangGuard = false;
  const result = await Promise.race([updater.download(), sleep(5000).then(() => { hangGuard = true; })]);
  check('T3a-error-breaks-drain', 'sink 故障打破 drain 停泊收敛 result.ok=false 消息具名（不永挂；5s 守卫未触发）',
    !hangGuard && result?.ok === false && /EIO|synthetic disk failure/i.test(result?.message ?? ''), `ok=${result?.ok} err=${result?.message} hangGuard=${hangGuard}`);
  check('T3b-failed-classified', '内部故障不误分类为取消（status=error 非 available）',
    broadcasts[broadcasts.length - 1].status === 'error', `status=${broadcasts[broadcasts.length - 1]?.status}`);
}

// ---------------------------------------------------------------------------
// W 段：源码钉
// ---------------------------------------------------------------------------
console.log('== W: source pins ==');
{
  const src = [read(join(SHELL, 'src', 'main', 'updater.ts')), read(join(SHELL, 'src', 'main', 'updater-policy.ts'))].join('\n');
  check('W1-drain-wait', '源码钉：write()===false → once(\'drain\') 等待', /if \(!stream!?\.write\(Buffer\.from\(value\)\)\)/.test(src) && /stream!?\.once\('drain', resolve\)/.test(src), 'drain park present');
  check('W2-race-exits', '源码钉：drain 等待与 streamFailure+abortFailure 竞速（取消/错误均能打破）',
    /Promise\.race\(\[\s*\n?\s*new Promise<void>\(\(resolve\) => stream!?\.once\('drain'/.test(src) && src.includes('abortFailure') && src.includes('streamFailure'),
    'race(drain, streamFailure, abortFailure)');
  check('W3-abort-listener', '源码钉：downloadController.signal abort 监听（abortFailure 源）',
    src.includes("addEventListener('abort'"), "signal.addEventListener('abort')");
  check('W4-progress-kept', '源码钉：进度统计位保留（shared GuiUpdateProgress transferred 每 chunk 上报）',
    src.includes('transferred: received,'), 'progress setState kept');
}

console.log(`\n[traps] uncaughtException=${uncaughtCount} unhandledRejection=${unhandledRejectionCount}`);
check('Z-traps-final', '全程陷阱终值零', uncaughtCount === 0 && unhandledRejectionCount === 0,
  `uncaught=${uncaughtCount} unhandledRejection=${unhandledRejectionCount}`);

process.exit(finish('probe-85-updater-backpressure'));
