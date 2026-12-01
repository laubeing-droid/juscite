#!/usr/bin/env node
/**
 * probe-b10-anonymizer-dsh-bundle — issue #10 Part A：anonymizer DSH bundle
 * 四件套验收（批2-01 宿主侧真实加载 = DoD 加分验证）。
 *
 * 被测件 = legal-cn-anonymizer 仓 dsh-bundle/（@legal-cn-anonymizer/dsh-bundle，
 * 形状样板 = juscite-engine packages/juscite/{cases,redaction} 四件套）。
 *
 * 断言分相：
 *   S1 形状兼容段（默认跑，零外部仓接触）：同形状合成夹具（stub CLI，探针自写
 *      合成材料）挂进真实 DshPluginHost —— manifest/patch 解析、inject ['tools']
 *      白名单、两工具（pii_scrub_text/pii_rehydrate_text）翻译落 ToolDecl、
 *      stub scrub 全链（stdin→stdout、map 句柄闭集）、rehydrate 往返（假名→原值）、
 *      mapHandle containment 负向（越界路径具名拒）、connection 表外键不炸挂载
 *      （fetch.register 面在 Juscite 宿主具名跳过）、client 半端（exports["./client"]）
 *      收进 clientBundles。
 *   S2 真仓段（业主裁定同款 env 开关：JUSCITE_PROBE_ANONYMIZER_ROOT 显式开启才
 *      碰外部仓）：真 bundle 从 <root>/dsh-bundle 挂载 + 真 `py -3` CLI——
 *      scrub（结构化 PII 假名化、原值零落 DB）→ rehydrate 往返（原值还原；
 *      覆盖 rehydrate 一行缺陷修复的同路径回归面）。
 *
 * 口径：进程内（真实 dist DshPluginHost/ModuleHost，零端口）；测试一律合成材料。
 * 运行：node probes/probe-b10-anonymizer-dsh-bundle.mjs（全绿 exit 0；破线 exit 1）
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureAbiCompatibleNode, makeChecks } from './rig.mjs';

ensureAbiCompatibleNode();

const REPO = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(REPO, 'runtime', 'dist');

// 业主裁定 2026-11-18（C3/M06 探针同款）：外部仓实测默认关闭；显式设 env 才碰仓
const ANONYMIZER_ROOT = process.env.JUSCITE_PROBE_ANONYMIZER_ROOT ?? '';
if (!ANONYMIZER_ROOT) console.log('[skip] 真仓段（S2）未开启：不设 JUSCITE_PROBE_ANONYMIZER_ROOT 就不碰外部仓（S1 合成夹具段照常）');

if (!existsSync(join(DIST, 'host', 'dsh', 'host.js'))) {
  console.error('FAIL: runtime/dist/host/dsh/host.js not found; build first (npm run build in runtime/)');
  process.exit(1);
}

const { check, finish } = makeChecks();
const imp = (p) => import(pathToFileURL(join(DIST, p)).href);

const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { DshPluginHost } = await imp('host/dsh/host.js');

const cleanups = [];
const mkRig = () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b10-probe-'));
  cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));
  const store = openStore(dataDir);
  const host = new DshPluginHost({
    dataDir,
    store,
    bus: new EventBus(store),
    gate: new ApprovalGate(store, new EventBus(store), { timeoutMs: 120_000 }),
    userInputGate: new UserInputGate(),
    approvalPolicy: 'auto',
  });
  return { dataDir, store, host };
};
/** 工具执行前置（approval waterfall 需要 running turn；probe-b2 同款）。 */
const mkThreadWithRunningTurn = (store, id) => {
  store.createThread({ id, title: id, status: 'idle', mode: 'agent' });
  store.createTurn({ id: `turn_${id}`, thread_id: id, status: 'running' });
};

/** 合成 CLI 桩（python -m legal_anonymizer 同面：scrub 写 map + 假名 stdout；rehydrate 回填）。 */
const SECRET_EMAIL = 'bingqi-claimer@example.invalid';
const mkStubCli = (dir) => {
  const stub = join(dir, 'anon-stub.mjs');
  writeFileSync(stub, `
import { readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const stdin = readFileSync(0, 'utf8');
const argOf = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
if (args.includes('scrub')) {
  const mapPath = argOf('--map');
  writeFileSync(mapPath, JSON.stringify({ tokens: { EMAIL_1: { surface: ${JSON.stringify(SECRET_EMAIL)} } } }), 'utf8');
  process.stdout.write(stdin.split(${JSON.stringify(SECRET_EMAIL)}).join('EMAIL_1'));
} else if (args.includes('rehydrate')) {
  const mapPath = argOf('--map');
  const map = JSON.parse(readFileSync(mapPath, 'utf8'));
  let out = stdin;
  for (const [token, entry] of Object.entries(map.tokens)) out = out.split(token).join(entry.surface);
  process.stdout.write(out);
} else {
  process.exit(9);
}
process.exit(0);
`, 'utf8');
  return [process.execPath, stub];
};

/** 合成夹具 bundle（与真 dsh-bundle 同形状：index.js 的 spawn 目标=stub launcher）。 */
const mkFixtureBundle = (dir) => {
  const pkg = join(dir, 'fixture-bundle');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({
    name: '@legal-cn-anonymizer/dsh-bundle-fixture',
    version: '0.1.0', private: true, type: 'module', main: 'index.js',
    exports: { '.': './index.js', './client': './client.js', './package.json': './package.json' },
    dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web' } },
  }, null, 2));
  writeFileSync(join(pkg, 'cordis.patch.yml'), `- insert:\n    - id: legal-cn-anonymizer\n      name: '@legal-cn-anonymizer/dsh-bundle-fixture'\n      config:\n        timeoutMs: 30000\n`);
  // 与真 bundle index.js 同构（同 name/inject/tools/connection 探测/containment），
  // 仅 CLI 目标=合成桩（createAnonymizerService 形状的最小复刻——合成材料，非拷贝）
  writeFileSync(join(pkg, 'index.js'), `
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { defineTool } from '@deepseek-ai/dsh-tools';
export const name = 'legal-cn-anonymizer';
export const inject = ['tools'];
const MAP_HANDLE_RE = /^[A-Za-z0-9_-]+\\.map\\.json$/;
function resolveVaultDir(config) {
  const dir = String(config?.vaultDir ?? '').trim();
  mkdirSync(dir, { recursive: true });
  return dir;
}
function mapPathInVault(vaultDir, handle) {
  if (typeof handle !== 'string' || !MAP_HANDLE_RE.test(handle)) {
    throw Object.assign(new Error('mapHandle 形如 <jobId>.map.json（闭集）'), { anonymizerStatus: 400 });
  }
  const full = resolve(vaultDir, handle);
  const root = resolve(vaultDir).endsWith(sep) ? resolve(vaultDir) : resolve(vaultDir) + sep;
  if (!full.startsWith(root)) throw Object.assign(new Error('mapHandle 越界（vault containment）'), { anonymizerStatus: 400 });
  return full;
}
function runCli(launcher, args, { stdin, timeoutMs }) {
  const [cmd, ...prefix] = launcher;
  return new Promise((resolveDone) => {
    const child = spawn(cmd, [...prefix, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = ''; let settled = false;
    const timer = setTimeout(() => { try { child.kill(); } catch {} }, timeoutMs);
    const settle = (code) => { if (settled) return; settled = true; clearTimeout(timer); resolveDone({ code, stdout, stderrTail: stderr.slice(-500).trim() }); };
    child.stdout.on('data', (d) => { stdout += String(d); });
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('error', (err) => { stderr += String(err); settle(-1); });
    child.on('close', (code) => settle(code ?? -1));
    child.stdin.on('error', () => {});
    child.stdin.end(stdin ?? '');
  });
}
export function createAnonymizerService(config) {
  const launcher = config.pythonLauncher;
  const timeoutMs = Number(config?.timeoutMs) > 0 ? Number(config.timeoutMs) : 30000;
  return {
    status() { return { configured: true, launcher }; },
    async scrub(input = {}) {
      if (typeof input?.text !== 'string' || input.text.length === 0) throw Object.assign(new Error('text 必须是非空字符串'), { anonymizerStatus: 400 });
      const vaultDir = resolveVaultDir(config);
      const jobId = 'dsh-' + Date.now().toString(36);
      const mapHandle = jobId + '.map.json';
      const r = await runCli(launcher, ['-m', 'legal_anonymizer', 'scrub', '-', '--map', join(vaultDir, mapHandle), '-o', '-'], { stdin: input.text, timeoutMs });
      return { status: r.code === 0 ? 'done' : r.code === 3 ? 'degraded' : 'failed', jobId, mapHandle, exitCode: r.code, sanitizedText: r.stdout };
    },
    async rehydrate(input = {}) {
      if (typeof input?.text !== 'string' || input.text.length === 0) throw Object.assign(new Error('text 必须是非空字符串'), { anonymizerStatus: 400 });
      const vaultDir = resolveVaultDir(config);
      const mapPath = mapPathInVault(vaultDir, input?.mapHandle);
      const r = await runCli(launcher, ['-m', 'legal_anonymizer', 'rehydrate', '-', '--map', mapPath, '-o', '-'], { stdin: input.text, timeoutMs });
      return { status: r.code === 0 ? 'done' : r.code === 6 ? 'partial' : 'failed', exitCode: r.code, restoredText: r.stdout };
    },
  };
}
export function apply(ctx, config) {
  const service = createAnonymizerService(config);
  ctx.tools.register(defineTool({
    name: 'pii_scrub_text',
    description: '合成夹具：文本脱敏（stub CLI）。',
    parameters: { text: { type: 'string', required: true, description: '要脱敏的文本.' } },
    execute(args) { return service.scrub({ text: args?.text }); },
  }));
  ctx.tools.register(defineTool({
    name: 'pii_rehydrate_text',
    description: '合成夹具：假名文本回填（stub CLI）。',
    parameters: {
      text: { type: 'string', required: true, description: '含假名的文本.' },
      mapHandle: { type: 'string', required: true, description: 'mapHandle（<jobId>.map.json）.' },
    },
    execute(args) { return service.rehydrate({ text: args?.text, mapHandle: args?.mapHandle }); },
  }));
  let connection;
  try { connection = ctx.connection; } catch { connection = undefined; }
  if (connection && typeof connection.fetch?.register === 'function') {
    ctx.effect(() => connection.fetch.register({ path: '/api/legal-cn-anonymizer/state', methods: ['GET'], fetch: async () => new Response('{}') }));
  }
}
`, 'utf8');
  writeFileSync(join(pkg, 'client.js'), `window.__ModuleLoader__.load({id:'legal-cn-anonymizer',factory:e=>({name:'legal-cn-anonymizer',inject:['slots'],apply(){}})});\n`, 'utf8');
  return pkg;
};

try {
  // =========================================================================
  // S1 形状兼容段（默认跑；合成夹具 + stub CLI）
  // =========================================================================
  console.log('== S1) fixture bundle on real DshPluginHost ==');
  {
    const rig = mkRig();
    const dir = mkdtempSync(join(tmpdir(), 'juscite-b10-fixture-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const vaultDir = join(dir, 'vault');
    mkdirSync(vaultDir, { recursive: true });
    const pkgDir = mkFixtureBundle(dir);
    const reports = await rig.host.mountPackage(pkgDir, { config: { pythonLauncher: mkStubCli(dir), vaultDir, timeoutMs: 30000 } });
    const rep = reports[0];
    check('S1/挂载', 'bundle 挂载 started（juscite.bridge.legal-cn-anonymizer）',
      rep?.status === 'started' && rep.module === 'juscite.bridge.legal-cn-anonymizer',
      JSON.stringify({ status: rep?.status, module: rep?.module, reason: rep?.reason }));
    mkThreadWithRunningTurn(rig.store, 'thread_b10');
    const moduleHost = rig.host.moduleHost();
    const tools = moduleHost.toolsOf('juscite.bridge.legal-cn-anonymizer');
    const names = tools.map((t) => t.name).sort();
    check('S1/两工具', 'defineTool 两件翻译落 ToolDecl：pii_rehydrate_text + pii_scrub_text（EXACT 名）',
      names.length === 2 && names[0] === 'pii_rehydrate_text' && names[1] === 'pii_scrub_text',
      JSON.stringify(names));
    const scrub = tools.find((t) => t.name === 'pii_scrub_text');
    check('S1/工具schema', 'inputSchema 作者 DSL→JSON Schema：text required',
      scrub?.inputSchema?.type === 'object'
      && scrub?.inputSchema?.properties?.text?.type === 'string'
      && Array.isArray(scrub?.inputSchema?.required) && scrub.inputSchema.required.includes('text'),
      JSON.stringify(scrub?.inputSchema));
    const run = await scrub.run({ text: `委托方邮箱 ${SECRET_EMAIL}，请归档。` }, { threadId: 'thread_b10', turnId: 'turn_thread_b10', mode: 'agent', callId: 'c1' });
    check('S1/scrub全链', 'stub scrub 全链：status=done、sanitizedText 含假名 EMAIL_1 且不含原值、mapHandle 闭集形',
      run?.status === 'done' && String(run?.sanitizedText).includes('EMAIL_1') && !String(run?.sanitizedText).includes(SECRET_EMAIL)
      && /^[A-Za-z0-9_-]+\.map\.json$/.test(String(run?.mapHandle)),
      JSON.stringify(run).slice(0, 220));
    const rehydrate = tools.find((t) => t.name === 'pii_rehydrate_text');
    const back = await rehydrate.run({ text: String(run?.sanitizedText), mapHandle: run?.mapHandle }, { threadId: 'thread_b10', turnId: 'turn_thread_b10', mode: 'agent', callId: 'c2' });
    check('S1/rehydrate往返', 'rehydrate 往返：假名→原值（EMAIL_1→' + SECRET_EMAIL + '）',
      back?.status === 'done' && String(back?.restoredText).includes(SECRET_EMAIL) && !String(back?.restoredText).includes('EMAIL_1'),
      JSON.stringify(back).slice(0, 200));
    const bad = await rehydrate.run({ text: 'x', mapHandle: '../escape.map.json' }, { threadId: 'thread_b10', turnId: 'turn_thread_b10', mode: 'agent', callId: 'c3' }).catch((err) => ({ __err: String(err?.message ?? err) }));
    check('S1/containment', 'mapHandle 越界（../）具名拒（闭集/containment fail-closed）',
      !!bad?.__err && bad.__err.includes('mapHandle'),
      String(bad?.__err ?? JSON.stringify(bad)).slice(0, 160));
    check('S1/connection具名跳过', 'connection 表外键在 Juscite 宿主不炸挂载（fetch.register 面具名跳过；挂载已 started）',
      rep?.status === 'started', 'try/catch 探测面生效');
    const clients = rig.host.clientBundles();
    check('S1/client半端', 'exports["./client"] 收进 clientBundles（批4-01 通道）',
      clients.length === 1 && clients[0].plugin === '@legal-cn-anonymizer/dsh-bundle-fixture' && existsSync(clients[0].file),
      JSON.stringify(clients.map((c) => c.plugin)));
  }

  // =========================================================================
  // S2 真仓段（env 开关；真 bundle + 真 py -3 CLI）
  // =========================================================================
  if (ANONYMIZER_ROOT) {
    console.log('== S2) real bundle + real CLI ==');
    const BUNDLE_DIR = join(ANONYMIZER_ROOT, 'dsh-bundle');
    if (!existsSync(join(BUNDLE_DIR, 'package.json'))) {
      check('S2/bundle在位', '真仓 dsh-bundle/ 不存在（推 #10 前置未完成？）', false, BUNDLE_DIR);
    } else {
      const rig = mkRig();
      const dir = mkdtempSync(join(tmpdir(), 'juscite-b10-real-'));
      cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
      const vaultDir = join(dir, 'vault');
      mkdirSync(vaultDir, { recursive: true });
      const launcher = process.platform === 'win32' ? 'py -3' : 'python3';
      const reports = await rig.host.mountPackage(BUNDLE_DIR, { config: { anonymizerRoot: ANONYMIZER_ROOT, pythonLauncher: launcher, vaultDir, timeoutMs: 180000 } });
      const rep = reports[0];
      check('S2/挂载', '真 bundle 挂载 started（DoD 加分验证：批2-01 宿主侧真实加载）',
        rep?.status === 'started' && rep.module === 'juscite.bridge.legal-cn-anonymizer',
        JSON.stringify({ status: rep?.status, module: rep?.module, reason: rep?.reason }));
      mkThreadWithRunningTurn(rig.store, 'thread_b10r');
      const tools = rig.host.moduleHost().toolsOf('juscite.bridge.legal-cn-anonymizer');
      check('S2/两工具', '真 bundle 两工具在案（EXACT 名）',
        tools.map((t) => t.name).sort().join(',') === 'pii_rehydrate_text,pii_scrub_text',
        JSON.stringify(tools.map((t) => t.name)));
      const scrub = tools.find((t) => t.name === 'pii_scrub_text');
      const run = await scrub.run({ text: `举证材料联系邮箱 ${SECRET_EMAIL}（合成探针材料）。` }, { threadId: 'thread_b10r', turnId: 'turn_thread_b10r', mode: 'agent', callId: 'c1' });
      check('S2/scrub真引擎', '真 CLI scrub：status=done/degraded、EMAIL_ 假名、原值不回显',
        ['done', 'degraded'].includes(String(run?.status)) && /EMAIL_\d+/.test(String(run?.sanitizedText)) && !String(run?.sanitizedText).includes(SECRET_EMAIL),
        JSON.stringify(run).slice(0, 220));
      const mapOnDisk = existsSync(join(vaultDir, String(run?.mapHandle)));
      const eventPath = join(vaultDir, 'matters', String(run?.jobId), 'review-decision-events.json');
      const archived = JSON.parse(readFileSync(eventPath, 'utf8'));
      check('S2/决策事件入档', '引擎处置事件可从 vault 读取且不冒充人审',
        archived.schemaVersion === 'review-events-v1' && archived.events.length >= 2
        && archived.events.every((event, i) => event.seq === i + 1 && event.actor === 'engine')
        && archived.events.some(event => event.kind === 'confirm' && event.detail.humanReviewed === false),
        String(archived.events.length));
      check('S2/map落vault', '映射文件由 anonymizer 进程直写 vault（身份映射不出 anonymizer 侧）', mapOnDisk, String(run?.mapHandle));
      check('S2/staging在位', '宿主 staging 目录在位（挂载产物可观测）', existsSync(join(rig.dataDir, 'dsh-plugins', 'staged')), join(rig.dataDir, 'dsh-plugins', 'staged'));
      const rehydrate = tools.find((t) => t.name === 'pii_rehydrate_text');
      const back = await rehydrate.run({ text: String(run?.sanitizedText), mapHandle: run?.mapHandle }, { threadId: 'thread_b10r', turnId: 'turn_thread_b10r', mode: 'agent', callId: 'c2' });
      check('S2/回填往返', '真 CLI rehydrate 往返：原值还原（rehydrate 一行缺陷修复同路径回归面）',
        ['done', 'partial'].includes(String(back?.status)) && String(back?.restoredText).includes(SECRET_EMAIL),
        JSON.stringify(back).slice(0, 220));
    }
  }
} catch (err) {
  console.error('[fatal]', err?.stack ?? String(err));
  check('fatal', 'probe crashed', false, String(err?.message ?? err));
} finally {
  for (const fn of cleanups) { try { fn(); } catch {} }
}
process.exit(finish('probe-b10-anonymizer-dsh-bundle'));
