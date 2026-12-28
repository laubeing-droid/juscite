#!/usr/bin/env node
/**
 * probe-58-updater-stream-error — PIT #58（RV-11）票面验收：更新安装包下载的
 * WriteStream 异步 error 事件必须落入 download() 的失败收敛，而不是作为主进程
 * 未捕获异常逸出。
 *
 * 票面判定（复现锚）：
 *   ①createWriteStream 的 open/write 失败走异步 'error' 事件，函数 try/catch
 *     接不住 → 合成 EISDIR：unhandledStreamError=true、caughtByDownload=false、
 *     phase 仍 downloading、隔离探针以 uncaughtException 退出码 23 复现；
 *   ②end 阶段（stream.end(resolve) 的 promise 永不 reject）同样接不住错误；
 *   ③处置要求：失败必须收敛为 phase 'failed'；失败清理半成品；不留未关闭流；
 *     负向覆盖 open/write/end 三阶段。
 *
 * 修法：download() 流段——①stream 'error' 监听器 reject 进既有 catch（open/
 * write/end 共用同一监听器：三阶段错误都落在同一 stream 对象上）；②streamFailed
 * 旗标让 pump 在下一块边界停机（网络滞留时 pump 不再向已死流写入）；③catch 内
 * reader.cancel()（松开滞留读）+stream.destroy()（释放 fd）+unlinkSync 半成品
 * （best-effort 具名日志；目标位上是用户的目录时 unlink 必然失败=目录幸存）；
 * ④sha512 不匹配改 throw 进同一 catch（损坏载荷不再滞留 staging）；abort→
 * 'available' 语义原样。
 *
 * 被测面：HEAD 源码临时 tsc 构建（tsconfig.node.json）→ 真编译产物
 * out/main/updater.js；electron 以合成 stub 注入（<build>/node_modules/electron：
 * app.getVersion 合成版本、net.fetch 合成字节流、shell.openPath 合成成功）——
 * 与审计 probe-updater-error.mjs 同姿态（真实 Updater.download + Electron net
 * 仅回合成字节 + 真实 node:fs createWriteStream）。进程级 uncaughtException/
 * unhandledRejection 陷阱全程计数。合成材料，零凭据零额度，零外部网络。
 * 契约注记（PIT #81 后）：download() 返回 GuiUpdateDownloadResult、状态广播为
 * shared GuiUpdateState（status/'error'+code）——本探针验收面已随 #81 改挂
 * 新契约（#81 具名主仓施工，非漂移），#58 钉的收敛链（failed→error/取消→
 * available/成功→downloaded）逐位对齐。
 *
 * Windows 真盘故障（磁盘满/权限/共享锁）具名边界：未在本机复现（票面同限，
 * EISDIR 足以钉死同一控制流）；负向 open 阶段=真实 fs EISDIR，write/end 阶段
 * 经同一 'error' 监听器机制（源码钉）+abort 阶段动态覆盖。
 *
 * 运行：node probes/probe-58-updater-stream-error.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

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

const REPO_ROOT = fileURLToPathOf('../');
const SHELL = join(REPO_ROOT, 'shell-source');
const SHELL_TSC = join(SHELL, 'node_modules', 'typescript', 'bin', 'tsc');
const BUILD = join(SHELL, `.probe-build-58-shell-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

import { fileURLToPath } from 'node:url';
function fileURLToPathOf(rel) {
  return fileURLToPath(new URL(rel, import.meta.url));
}

// 进程级陷阱：原缺陷的直接观测面（逸出=计数>0）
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
// 1) HEAD 源码临时 tsc 构建（shell node 面）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD shell node-side source ==');
if (!existsSync(SHELL_TSC)) { console.error('FAIL: shell-source typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [SHELL_TSC, '-p', join(SHELL, 'tsconfig.node.json'), '--outDir', BUILD], {
  cwd: SHELL, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD shell node 面临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-58-updater-stream-error'));
}
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

// electron 合成 stub（真编译产物 require('electron') 的注入位）
const STAGE = { fetchImpl: null };
mkdirSync(join(BUILD, 'node_modules', 'electron'), { recursive: true });
writeFileSync(join(BUILD, 'node_modules', 'electron', 'package.json'), JSON.stringify({ name: 'electron', main: 'index.js' }));
writeFileSync(join(BUILD, 'node_modules', 'electron', 'index.js'), `
module.exports = {
  app: { getVersion: () => '1.0.0', quit: () => {} },
  net: { fetch: (...a) => globalThis.__probe58.fetch(...a) },
  shell: { openPath: async () => '' }
};
`);
globalThis.__probe58 = {
  fetch: (url, init) => {
    if (!STAGE.fetchImpl) throw new Error('probe bug: fetchImpl not staged');
    return STAGE.fetchImpl(url, init);
  }
};

const { Updater, compareVersions } = await import(pathToFileURL(join(BUILD, 'main', 'updater.js')).href);
check('boot/import', '真编译产物 updater.js 导入成功（electron stub 注入位）', typeof Updater === 'function' && typeof compareVersions === 'function');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 合成字节源：pull 驱动且每块跨一个宏任务（setTimeout 让渡事件轮次——
// 微任务连推会锁死事件循环，反而掩盖真实 net.fetch 的 socket 节拍）；
// stall=按需无尽源（挂住消费方直到 cancel/abort）；cancel() 后到达的迟发
// 定时器必须静默退出（controller 已被 close，再 error 会成为探针自身的
// 未捕获异常，污染 T3c/Z 陷阱断言）
function synthBody(chunks, opts = {}) {
  let i = 0;
  let cancelled = false;
  return new ReadableStream({
    pull(controller) {
      return new Promise((resolve) => {
        setTimeout(() => {
          if (cancelled) { resolve(); return; } // cancel 已 close：迟发定时器静默退出
          if (opts.signal?.aborted) {
            try {
              controller.error(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
            } catch (stateError) {
              console.log(`  [synth] controller.error skipped: ${stateError?.message ?? stateError}`);
            }
            resolve();
            return;
          }
          if (i < chunks.length) {
            controller.enqueue(chunks[i]);
            i += 1;
            resolve();
            return;
          }
          if (opts.stall) {
            controller.enqueue(CHUNK); // endless feed on demand
            resolve();
            return;
          }
          controller.close();
          resolve();
        }, opts.stall ? 2 : 0);
      });
    },
    cancel() { cancelled = true; }
  });
}

function synthResponse({ chunks, status = 200, ok = true, totalBytes = null, signal, stall = false }) {
  return {
    ok, status,
    headers: { get: (name) => (name.toLowerCase() === 'content-length' ? (totalBytes === null ? null : String(totalBytes)) : null) },
    body: synthBody(chunks, { signal, stall })
  };
}

function makeUpdater(stagingDir) {
  const broadcasts = [];
  const logs = [];
  const updater = new Updater({
    baseUrl: () => 'http://synthetic.feed.local',
    stagingDir,
    channel: () => 'stable', // PIT #81 契约位：GuiUpdateInfo.channel
    broadcast: (state) => broadcasts.push(state),
    log: (m) => logs.push(m)
  });
  return { updater, broadcasts, logs };
}

const CHUNK = Buffer.alloc(16 * 1024, 0x61); // 16KiB 'a'
const chunkArr = (n) => Array.from({ length: n }, () => new Uint8Array(CHUNK));

// ---------------------------------------------------------------------------
// T1 成功链（正对照：修复不破正常下载）
// ---------------------------------------------------------------------------
console.log('== T1: success path (positive control) ==');
{
  const staging = mkdtempSync(join(tmpdir(), 'probe58-t1-'));
  const { updater, broadcasts } = makeUpdater(staging);
  const chunks = chunkArr(4);
  const sha = createHash('sha512').update(Buffer.concat(Array(4).fill(CHUNK))).digest('hex');
  STAGE.fetchImpl = async (url) => {
    if (new URL(String(url)).pathname.endsWith('/latest.json')) {
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ version: '2.0.0', url: 'http://synthetic.feed.local/pkg', sha512: sha }) };
    }
    return synthResponse({ chunks, totalBytes: 4 * CHUNK.length });
  };
  const t0 = Date.now();
  const result = await updater.download(); // PIT #81 起返回 GuiUpdateDownloadResult
  check('T1a-downloaded', '正常下载收敛 result.ok=true（paths 指向 staging 安装包）',
    result.ok === true && Array.isArray(result.paths) && result.paths.length === 1, `ok=${result.ok} in ${Date.now() - t0}ms`);
  check('T1a2-state-downloaded', '状态广播收敛 status=downloaded（info.downloaded=true，renderer downloaded 位）',
    broadcasts[broadcasts.length - 1].status === 'downloaded' && broadcasts[broadcasts.length - 1].info?.downloaded === true,
    JSON.stringify(broadcasts[broadcasts.length - 1]));
  const exe = join(staging, 'Juscite-2.0.0-setup.exe');
  let bytesMatch = false;
  try { bytesMatch = createHash('sha512').update(readFileSync(exe)).digest('hex') === sha; } catch { bytesMatch = false; }
  check('T1b-bytes-on-disk', '落盘字节 sha512 与 manifest 一致（真实 fs 全链）', bytesMatch);
  check('T1c-manifest-staged', 'last-manifest.json 落盘（install 链依赖位）', read(join(staging, 'last-manifest.json')).includes('"version": "2.0.0"'));
  check('T1d-broadcast-chain', '广播链 downloading→downloaded（进度位在途）',
    broadcasts.some((b) => b.status === 'downloading') && broadcasts[broadcasts.length - 1].status === 'downloaded',
    broadcasts.map((b) => b.status).join(','));
  check('T1e-progress-flow', '下载中进度事件携带 transferred 递增至全量（shared GuiUpdateProgress.transferred）',
    broadcasts.filter((b) => b.status === 'downloading' && b.progress).at(-1)?.progress.transferred === 4 * CHUNK.length,
    JSON.stringify(broadcasts.filter((b) => b.status === 'downloading').at(-1)?.progress));
}

// ---------------------------------------------------------------------------
// T2 open 阶段 EISDIR（票面复现锚：原缺陷 unhandledStreamError=true）
// ---------------------------------------------------------------------------
console.log('== T2: open-phase EISDIR (the ticket anchor) ==');
{
  const staging = mkdtempSync(join(tmpdir(), 'probe58-t2-'));
  const target = join(staging, 'Juscite-2.0.0-setup.exe');
  mkdirSync(target); // 目标路径预建同名目录 → createWriteStream open EISDIR
  const { updater, broadcasts } = makeUpdater(staging);
  STAGE.fetchImpl = async (url) => {
    if (new URL(String(url)).pathname.endsWith('/latest.json')) {
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ version: '2.0.0', url: 'http://synthetic.feed.local/pkg' }) };
    }
    return synthResponse({ chunks: chunkArr(2) });
  };
  const result = await updater.download();
  check('T2a-caught-by-download', 'EISDIR 落入 download 失败收敛 result.ok=false（原缺陷：phase 卡 downloading+未捕获逸出）',
    result.ok === false, `ok=${result.ok} message=${result.message}`);
  check('T2b-message-named', '失败消息具名底层错误（EISDIR 可辨识）',
    /failed/i.test(result.message ?? '') && /EPERM|EISDIR|directory|permission/i.test(result.message ?? ''), result.message);
  check('T2b2-state-error', '状态广播收敛 status=error code=download_failed（renderer error 面）',
    broadcasts[broadcasts.length - 1].status === 'error' && broadcasts[broadcasts.length - 1].code === 'download_failed',
    JSON.stringify(broadcasts[broadcasts.length - 1]));
  check('T2c-no-uncaught', '进程级 uncaughtException 陷阱零命中（原缺陷=逸出）', uncaughtCount === 0, `uncaught=${uncaughtCount}`);
  check('T2d-user-dir-survives', '目标位上的用户目录幸存（清理只 unlink 文件，不 rm 目录）',
    statSync(target).isDirectory(), statSync(target).isDirectory() ? 'dir intact' : 'GONE');
  check('T2f-no-partial', 'staging 无普通文件半成品残留（残留的同名条目=用户目录本体，T2d 已断其幸存）',
    readdirSync(staging).every((f) => statSync(join(staging, f)).isDirectory()), readdirSync(staging).join(','));
}

// ---------------------------------------------------------------------------
// T3 abort/cancel 中途（取消语义原样 + 半成品清理）
// ---------------------------------------------------------------------------
console.log('== T3: cancel mid-download ==');
{
  const staging = mkdtempSync(join(tmpdir(), 'probe58-t3-'));
  const { updater, broadcasts } = makeUpdater(staging);
  let abortSignal = null;
  STAGE.fetchImpl = async (url, init) => {
    if (new URL(String(url)).pathname.endsWith('/latest.json')) {
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ version: '2.0.0', url: 'http://synthetic.feed.local/pkg' }) };
    }
    abortSignal = init?.signal ?? null;
    return synthResponse({ chunks: chunkArr(2), totalBytes: null, signal: init?.signal, stall: true }); // 无尽流
  };
  const pending = updater.download();
  await sleep(150); // 让前两块落盘（半成品在案）
  const partialBefore = existsSync(join(staging, 'Juscite-2.0.0-setup.exe'));
  updater.cancel();
  const result = await pending;
  check('T3a-available-on-cancel', '取消收敛 status=available（原语义原样，不误报 error）',
    result.ok === false && broadcasts[broadcasts.length - 1].status === 'available',
    `ok=${result.ok} status=${broadcasts[broadcasts.length - 1].status}`);
  check('T3b-partial-cleaned', '取消后半成品被清理（失败清理半成品覆盖取消路径）',
    partialBefore && !existsSync(join(staging, 'Juscite-2.0.0-setup.exe')), `partialBefore=${partialBefore}`);
  check('T3c-no-uncaught', '取消链零未捕获异常', uncaughtCount === 0, `uncaught=${uncaughtCount}`);
}

// ---------------------------------------------------------------------------
// T4 sha512 不匹配（损坏载荷不滞留 staging）
// ---------------------------------------------------------------------------
console.log('== T4: sha512 mismatch ==');
{
  const staging = mkdtempSync(join(tmpdir(), 'probe58-t4-'));
  const { updater, broadcasts } = makeUpdater(staging);
  const goodSha = createHash('sha512').update(Buffer.alloc(8)).digest('hex'); // 故意错
  STAGE.fetchImpl = async (url) => {
    if (new URL(String(url)).pathname.endsWith('/latest.json')) {
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ version: '2.0.0', url: 'http://synthetic.feed.local/pkg', sha512: goodSha }) };
    }
    return synthResponse({ chunks: chunkArr(2) });
  };
  const result = await updater.download();
  check('T4a-failed-named', 'sha512 不匹配收敛 ok=false 且消息具名', result.ok === false && /sha512/i.test(result.message ?? ''), result.message);
  check('T4a2-state-error', '状态广播 status=error（code=download_failed）',
    broadcasts[broadcasts.length - 1].status === 'error' && broadcasts[broadcasts.length - 1].code === 'download_failed',
    JSON.stringify(broadcasts[broadcasts.length - 1]));
  check('T4b-corrupt-not-staged', '损坏载荷已被清理（不再滞留 staging；原缺陷=留在盘上）',
    !existsSync(join(staging, 'Juscite-2.0.0-setup.exe')),
    `exists=${existsSync(join(staging, 'Juscite-2.0.0-setup.exe'))} listing=[${readdirSync(staging).join(',')}]`);
  check('T4c-no-uncaught', 'sha 链零未捕获异常', uncaughtCount === 0, `uncaught=${uncaughtCount}`);
}

// ---------------------------------------------------------------------------
// T5 HTTP 失败（原语义对照：非 200 不建流）
// ---------------------------------------------------------------------------
console.log('== T5: HTTP failure control ==');
{
  const staging = mkdtempSync(join(tmpdir(), 'probe58-t5-'));
  const { updater } = makeUpdater(staging);
  STAGE.fetchImpl = async (url) => {
    if (new URL(String(url)).pathname.endsWith('/latest.json')) {
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ version: '2.0.0', url: 'http://synthetic.feed.local/pkg' }) };
    }
    return { ok: false, status: 403, headers: { get: () => null }, body: null };
  };
  const result = await updater.download();
  check('T5a-http-failed', 'HTTP 403 收敛 ok=false 消息具名（原语义原样）', result.ok === false && /403/.test(result.message ?? ''), result.message);
}

// ---------------------------------------------------------------------------
// W 段：源码/产物静态钉
// ---------------------------------------------------------------------------
console.log('== W: source/artifact pins ==');
{
  const src = [read(join(SHELL, 'src', 'main', 'updater.ts')), read(join(SHELL, 'src', 'main', 'updater-policy.ts'))].join('\n');
  const compiled = [read(join(BUILD, 'main', 'updater.js')), read(join(BUILD, 'main', 'updater-policy.js'))].join('\n');
  check('W1-error-listener', "源码钉：download 流段存在 stream 'error' 监听器（open/write/end 三阶段共用的收敛通道）",
    /on\('error'/.test(src) && src.includes('streamFailed'), "stream.on('error') + streamFailed flag");
  check('W2-end-race', '源码钉：end 等待与 streamFailure 竞速（end 阶段错误可入 catch）',
    src.includes('Promise.race([streamFailure') || /Promise\.race\(\s*\[\s*streamFailure/.test(src), 'race(streamFailure, end)');
  check('W3-cleanup-pin', '源码钉：catch 内半成品清理 unlinkSync(target)（best-effort+具名日志）',
    src.includes('unlinkSync(target)') && src.includes('partial installer cleanup skipped'), 'unlinkSync(target) in catch');
  check('W4-teardown-pin', '源码钉：catch 内 reader.cancel + stream.destroy（不留未关闭流）',
    src.includes('reader?.cancel()') && src.includes('stream?.destroy()'), 'cancel+destroy in catch');
  check('W5-compiled-wired', '产物钉：编译产物含 error 监听注册（探针测的就是真产物）',
    compiled.includes('"error"') || compiled.includes("'error'"),
    `len=${compiled.length} hasStreamFailed=${compiled.includes('streamFailed')} hasSingle=${compiled.includes("'error'")} hasDouble=${compiled.includes('"error"')}`);
}

console.log(`\n[traps] uncaughtException=${uncaughtCount} unhandledRejection=${unhandledRejectionCount}`);
check('Z-traps-final', '全程陷阱终值零（未捕获异常/未处理 rejection 双零）', uncaughtCount === 0 && unhandledRejectionCount === 0,
  `uncaught=${uncaughtCount} unhandledRejection=${unhandledRejectionCount}`);

process.exit(finish('probe-58-updater-stream-error'));
