#!/usr/bin/env node
/**
 * probe-72-jc-stdio-timeout-kill — PIT #72（RV-25）票面验收：JC stdio 超时
 * 必须终止已拉起子进程（关闭管道、清理后收敛），重复超时子进程数不增长。
 *
 * 票面判定（复现锚）：
 *   ①timeout 回调直接 reject 不经过含 child.kill 的 finish；return await done
 *     外无 finally → 1000ms 超时 reject 后 aliveAfterTimeout=true；
 *   ②处置=统一成功/错误/超时的 settle 与 cleanup：超时也终止子进程、关闭
 *     管道；重复超时测试应保持子进程数不增长，清理完成后再对外收敛。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 mcp-jc 经自有 ModuleHost
 * 挂载（config.timeoutMs=1000）+ Router 真 HTTP 面（GET registry /
 * POST tools/:name/invoke）驱动 jcStdioCall；pythonLauncher=hermes node +
 * 合成 stdio 夹具（惰性型=只存活不出声记录 PID；应答型=newline JSON-RPC
 * 回应 initialize/tools 面不回 invoke），repoRoot=合成临时仓（零真 JC、
 * 零 python、零外网）。PID 存活性经 process.kill(pid,0) 直证。
 *
 * 运行：node probes/probe-72-jc-stdio-timeout-kill.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
const RUNTIME = join(REPO_ROOT, 'runtime');
const RT_TSC = join(RUNTIME, 'node_modules', 'typescript', 'bin', 'tsc');
const RT_BUILD = join(RUNTIME, `.probe-dist-72-${process.pid}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-72-jc-stdio-timeout-kill'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await import(pathToFileURL(join(RT_BUILD, 'server', 'router.js')).href);
const { ServiceRegistry, ModuleHost } = await import(pathToFileURL(join(RT_BUILD, 'host', 'registry.js')).href);
const { JC_MODULE_NAME, createMcpJcModule } = await import(pathToFileURL(join(RT_BUILD, 'modules', 'mcp-jc.js')).href);

// ---------------------------------------------------------------------------
// 2) 合成夹具：惰性型/应答型 stdio 子进程 + 临时合成仓
// ---------------------------------------------------------------------------
const STUB_LAZY = `#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
writeFileSync(process.env.STUB_PID_FILE, String(process.pid));
setInterval(() => {}, 1000); // 只存活、不出声（票面「保持进程存活、记录PID、不返回消息」）
process.stdin.resume(); // 消费输入、永不回应
`;
const STUB_ECHO = `#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
writeFileSync(process.env.STUB_PID_FILE, String(process.pid));
let buf = '';
process.stdin.on('data', (d) => {
  buf += String(d);
  for (;;) {
    const nl = buf.indexOf('\\n');
    if (nl < 0) break;
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    let msg; try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id === 0) {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 0, result: { serverInfo: { name: 'synth-jc-72', version: '0.0.0' } } }) + '\\n');
    } else if (msg.method === 'tools/list') {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'synth_tool_72' }] } }) + '\\n');
    } else if (msg.method === 'tools/call') {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'synth-ok' }], isError: false } }) + '\\n');
    }
  }
});
setInterval(() => {}, 1000);
`;

const work = mkdtempSync(join(tmpdir(), 'juscite-probe-72-'));
const repoRoot = mkdtempSync(join(tmpdir(), 'synth-jc-repo-72-'));
const lazyStub = join(work, 'stub-lazy-72.mjs');
const echoStub = join(work, 'stub-echo-72.mjs');
writeFileSync(lazyStub, STUB_LAZY);
writeFileSync(echoStub, STUB_ECHO);
writeFileSync(join(repoRoot, 'mcp_server.py'), '# synthetic marker (content unused; only existence is checked)\n');
writeFileSync(join(repoRoot, 'mcp_manifest.json'), JSON.stringify({ name: 'synth-jc-72', tools: [{ name: 'synth_tool_72' }] }));

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function waitDead(pid, ms = 5000) {
  const t0 = Date.now();
  while (alive(pid) && Date.now() - t0 < ms) await sleep(50);
  return !alive(pid);
}

// 自有 ModuleHost 挂载（mountMcpJcModule 同款装配 + config 注入 timeoutMs=1000；
// pythonLauncher 按场景注入：惰性型/应答型合成 stdio 夹具）
async function mountWith(launcher) {
  const r2 = new Router();
  const s2 = new ServiceRegistry();
  const h2 = new ModuleHost({ services: s2, router: r2 });
  const handle2 = createMcpJcModule({ repoRoot });
  h2.register(handle2.module);
  const rep = h2.startSync({ [JC_MODULE_NAME]: { repoRoot, pythonLauncher: launcher, timeoutMs: 1000 } });
  if (rep.failed.length > 0) throw new Error(`module start failed: ${rep.failed.map((f) => f.error).join('; ')}`);
  const call = async (method, path, body) => {
    const resolved = r2.resolve(method, path.split('?')[0]);
    if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
    try {
      return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
    } catch (err) {
      return { thrown: true, name: err?.name, code: err?.code, status: err?.status, message: String(err?.message ?? err) };
    }
  };
  return { call, dispose: () => h2.disposeModule(JC_MODULE_NAME) };
}

// ---------------------------------------------------------------------------
// 3) 场景 A：惰性子进程超时（票面锚 1000ms）→ 具名超时 + 子进程被终止
// ---------------------------------------------------------------------------
console.log('== 3) scenario A: lazy stub vs 1000ms timeout (ticket anchor) ==');
{
  const m = await mountWith(`"${process.execPath}" "${lazyStub}"`);
  process.env.STUB_PID_FILE = join(work, 'pid-a.txt');
  const t0 = Date.now();
  const r = await m.call('POST', '/v1/juscite.mcp.jc/tools/synth_tool_72/invoke', { arguments: {} });
  const elapsed = Date.now() - t0;
  check('A1/named-timeout', '①超时具名收敛（jc stdio session timed out after 1000ms）', r?.thrown === true && String(r?.message).includes('jc stdio session timed out after 1000ms'), String(r?.message).slice(0, 80));
  check('A2/converges-at-timeout', '①对外收敛发生在超时点（elapsed ≈1s 级而非无限挂起）', elapsed >= 900 && elapsed < 10_000, `elapsedMs=${elapsed}`);
  const pid = Number(readFileSync(process.env.STUB_PID_FILE, 'utf8').trim());
  const dead = await waitDead(pid);
  check('A3/child-killed', '②清理完成后子进程已终止（修复前 aliveAfterTimeout=true）', dead, `pid=${pid}`);
  await m.dispose();
}

// ---------------------------------------------------------------------------
// 4) 场景 B：重复超时——子进程数不增长（票面处置锚）
// ---------------------------------------------------------------------------
console.log('== 4) scenario B: repeated timeouts leave no orphans ==');
{
  const m = await mountWith(`"${process.execPath}" "${lazyStub}"`);
  process.env.STUB_PID_FILE = join(work, 'pid-b1.txt');
  await m.call('POST', '/v1/juscite.mcp.jc/tools/synth_tool_72/invoke', { arguments: {} });
  const pid1 = Number(readFileSync(process.env.STUB_PID_FILE, 'utf8').trim());
  await waitDead(pid1);
  process.env.STUB_PID_FILE = join(work, 'pid-b2.txt');
  await m.call('POST', '/v1/juscite.mcp.jc/tools/synth_tool_72/invoke', { arguments: {} });
  const pid2 = Number(readFileSync(process.env.STUB_PID_FILE, 'utf8').trim());
  const bothDead = await waitDead(pid2) && !alive(pid1);
  check('B1/no-orphan-accumulation', '②两次超时两子进程均被终止（不增长孤儿）', bothDead, `pid1=${pid1} alive=${alive(pid1)}, pid2=${pid2} alive=${alive(pid2)}`);
  check('B2/pids-distinct', '两次会话各拉起独立子进程（会话即弃语义不变）', pid1 !== pid2, `${pid1} vs ${pid2}`);
  await m.dispose();
}

// ---------------------------------------------------------------------------
// 5) 场景 C：应答型子进程回归（registry + invoke 正常面 + 成功路径仍杀子进程）
// ---------------------------------------------------------------------------
console.log('== 5) scenario C: responsive stub - registry/invoke faces intact ==');
{
  const m = await mountWith(`"${process.execPath}" "${echoStub}"`);
  process.env.STUB_PID_FILE = join(work, 'pid-c-reg.txt');
  const reg = await m.call('GET', '/v1/juscite.mcp.jc/registry', undefined);
  check('C1/registry-live', '回归：活登记面照常（serverInfo + tools + manifest 锚）', !reg?.thrown && reg?.serverInfo?.name === 'synth-jc-72' && Array.isArray(reg?.tools) && reg?.manifest?.toolNames?.[0] === 'synth_tool_72', JSON.stringify({ serverInfo: reg?.serverInfo, tools: reg?.tools?.length, manifest: reg?.manifest?.toolNames }));
  const pidReg = Number(readFileSync(process.env.STUB_PID_FILE, 'utf8').trim());
  check('C2/registry-session-killed', '回归：registry 会话成功收敛后子进程也被清理（finish 成功路径原语义）', await waitDead(pidReg), `pid=${pidReg}`);

  process.env.STUB_PID_FILE = join(work, 'pid-c-inv.txt');
  const inv = await m.call('POST', '/v1/juscite.mcp.jc/tools/synth_tool_72/invoke', { arguments: {} });
  check('C3/invoke-live', '回归：tools/call 透传照常（isError=false + content 原样）', !inv?.thrown && inv?.isError === false && inv?.content?.[0]?.text === 'synth-ok', JSON.stringify(inv));
  const pidInv = Number(readFileSync(process.env.STUB_PID_FILE, 'utf8').trim());
  check('C4/invoke-session-killed', '回归：invoke 成功收敛后子进程被清理（原语义）', await waitDead(pidInv), `pid=${pidInv}`);

  const inv404 = await m.call('POST', '/v1/juscite.mcp.jc/tools/not_a_tool/invoke', { arguments: {} });
  check('C5/exact-name-kept', '回归：EXACT-NAME 拒绝照常（404 not_found）', inv404?.thrown === true && inv404?.status === 404, JSON.stringify(inv404));
  await m.dispose();
}

// ---------------------------------------------------------------------------
// 6) 源码面钉
// ---------------------------------------------------------------------------
const src = readFileSync(join(RUNTIME, 'src', 'modules', 'mcp-jc.ts'), 'utf8');
check('W1/pin', 'W 钉：超时经 finish 收敛源码面（settled 单次收敛 + #72 注记 + 裸 reject 超时面移除）', src.includes('#72（RV-25）') && src.includes('settled = true') && !src.includes('setTimeout(() => reject(new Error('), '源码含 #72 注记 + settled 守卫 + 裸 reject 超时已移除');

rmSync(repoRoot, { recursive: true, force: true });
process.exit(finish('probe-72-jc-stdio-timeout-kill'));
