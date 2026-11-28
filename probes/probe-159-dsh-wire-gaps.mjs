#!/usr/bin/env node
/**
 * probe-159-dsh-wire-gaps — juscite#159（TICKET-DSH-WIRE-GAPS-20261128）：宿主装载
 * 三缺口修补的六夹具八断言机测（合成材料；进程内真实 dist DshPluginHost，零端口）。
 *
 * 断言相（对 TICKET-DSH-WIRE-GAPS-20261128 §四验收断言 1-5 + 链票 A3/A6 回归面）：
 *   S1 渠道声明契约段：缺 dsh.channel → 拒装+bridge_channel_missing（断言1）；
 *      篡改为未注册渠道 → 拒装+bridge_channel_unknown（断言2，防伪负向）；
 *      拒装发生在 staging 之前（staged 树零新建目录，fail-closed 无副作用）。
 *   S2 dsh 出口段：exports["./dsh"] 出口插件装载成功且 ctx 面可用（断言3：
 *      显式 dsh 出口优先于 main——两文件各注册不同工具名，装载结果具名判别）；
 *      旧式包（仅 main 无 ./dsh）按 main 装载（向后兼容回归，链票 A3）。
 *   S3 staging 纯净段：包根 node_modules 不拷入 stage（断言4：包根零命中+深层
 *      vendor 闭包具名残留——knowledge 池包 ks/node_modules 同形=必需载荷，
 *      宿主 shim junction 注入三件除外且在位=链票 A6 回归）；
 *      symlink 具名拒装回归（断言5：bridge_bad_manifest 家族+symlink 文案保留，
 *      不因 node_modules 排除过滤变静默跳过——夹具软链名不叫 node_modules 与
 *      叫 node_modules 各一条，后者同样具名拒而非静默排除）。
 *   断言6（probe-b10 两段回归）由 probe-b10-anonymizer-dsh-bundle.mjs 独立实跑
 *   覆盖，不在本探针内重复。
 *   S4 收口轮断言7（收口轮票面；env 门控=probe-b10 S2 业主裁定同款
 *   JUSCITE_PROBE_ANONYMIZER_ROOT）：anonymizer 引擎包（票25 产物，渠道声明
 *   齐备 + exports["./dsh"] 出口）端到端装载进真实宿主 + pii_scrub_text 工具
 *   可调（同进程引擎 scrub→rehydrate 往返，合成材料；main 无 {name,apply}
 *   形状 → started 即证 ./dsh 出口被 entryOf 选中）。
 *   S5 收口轮断言8（静态、常开）：宿主侧品牌零命中——硬零词表
 *   lawbot/localmask/脱敏猫/零信/hyyd/amicus 遍历宿主侧 tracked 面（runtime/src
 *   + probes/*.mjs + plugins/dsh-engine 去 vendor + probes/fixtures）零命中；
 *   来源标签词表 元典/华宇/desensitization 在匿名仓集成链（runtime/src/host/dsh
 *   + 本探针 + probe-b10）零命中——mcp-center 元典法源服务/data-compliance 通用
 *   desensitization 文件键为集成链外既有产品面（已知名残，不入断言只留计数）。
 *
 * 运行：node probes/probe-159-dsh-wire-gaps.mjs（全绿 exit 0；破线 exit 1）
 *       收口轮断言7 需设 JUSCITE_PROBE_ANONYMIZER_ROOT=<anonymizer 仓根>
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureAbiCompatibleNode, makeChecks } from './rig.mjs';

ensureAbiCompatibleNode();

const REPO = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(REPO, 'runtime', 'dist');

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
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-159-probe-'));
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

/** 工具执行前置（approval waterfall 需要 running turn；probe-b2/b10 同款）。 */
const mkThreadWithRunningTurn = (store, id) => {
  store.createThread({ id, title: id, status: 'idle', mode: 'agent' });
  store.createTurn({ id: `turn_${id}`, thread_id: id, status: 'running' });
};

/** 工具模块源（合成材料：defineTool 单件，face 字段具名判别装载来源文件）。 */
const toolModuleSource = (pluginName, toolName, face) => `
import { defineTool } from '@deepseek-ai/dsh-tools';
export const name = ${JSON.stringify(pluginName)};
export const inject = ['tools'];
export function apply(ctx) {
  ctx.tools.register(defineTool({
    name: ${JSON.stringify(toolName)},
    policy: 'auto',
    description: '合成探针工具（${face} 面）。',
    parameters: { say: { type: 'string', required: true, description: '回带文本' } },
    async execute(args) { return { echo: String(args.say), face: ${JSON.stringify(face)} }; },
  }));
}
`;

/** 合成 bundle 夹具（六夹具共用骨架；形状样板=probe-b10/b11 合成件）。 */
const mkBundle = (root, name, { channel, patchId, files = {}, pkg = {} }) => {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  const dsh = { bundle: { patch: './cordis.patch.yml' }, ...pkg.dsh };
  if (channel !== undefined) dsh.channel = channel;
  const { dsh: _dshOmitted, ...pkgRest } = pkg;
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name, version: '0.1.0', private: true, type: 'module', main: 'index.js',
    dsh, ...pkgRest,
  }, null, 2));
  writeFileSync(join(dir, 'cordis.patch.yml'), `- insert:\n    - id: ${patchId}\n      name: '${name}'\n`);
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(full.slice(0, full.lastIndexOf(sep)) || dir, { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return dir;
};

const stagedDirsOf = (dataDir) => {
  const root = join(dataDir, 'dsh-plugins', 'staged');
  return existsSync(root) ? readdirSync(root).map((d) => join(root, d)) : [];
};

/** staged 树遍历（junction/symlink 不跟随；返回相对路径清单）。 */
const walkStaged = (dir, base = dir, acc = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const rel = full.slice(base.length + 1);
    if (entry.isDirectory()) walkStaged(full, base, acc);
    else acc.push(rel + (entry.isSymbolicLink() ? ' (link)' : ''));
  }
  return acc;
};

try {
  // =========================================================================
  // S1 渠道声明契约段（断言 1+2；TICKET-DSH-WIRE-GAPS-20261128 缺口①）
  // =========================================================================
  console.log('== S1) channel declaration contract ==');
  {
    const rig = mkRig();
    const dir = mkdtempSync(join(tmpdir(), 'juscite-159-fixture-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const simpleApply = toolModuleSource('synth-159-simple', 'synth_159_simple_tool', 'simple');

    // 断言 1：缺 dsh.channel → 拒装 + bridge_channel_missing
    const noChannel = mkBundle(dir, 'synth-159-no-channel', { patchId: 'wire-no-channel', files: { 'index.js': simpleApply } });
    let err1;
    await rig.host.mountPackage(noChannel).catch((e) => { err1 = e; });
    check('S1/缺声明拒装', '断言1：缺 dsh.channel → 拒装 + 具名 bridge_channel_missing（fail-closed）',
      !!err1 && String(err1.message).startsWith('[bridge_channel_missing]'),
      String(err1?.message ?? 'no error thrown').slice(0, 180));

    // 断言 2：篡改为未注册渠道 → 拒装 + bridge_channel_unknown（防伪负向）
    const badChannel = mkBundle(dir, 'synth-159-bad-channel', { channel: 'side-door', patchId: 'wire-bad-channel', files: { 'index.js': simpleApply } });
    let err2;
    await rig.host.mountPackage(badChannel).catch((e) => { err2 = e; });
    check('S1/篡改渠道拒装', '断言2：dsh.channel 篡改为未注册渠道 → 拒装 + 具名 bridge_channel_unknown（防伪空门闭合）',
      !!err2 && String(err2.message).startsWith('[bridge_channel_unknown]'),
      String(err2?.message ?? 'no error thrown').slice(0, 180));

    // 拒装零副作用：两包拒装发生在 staging 之前（staged 树零新建目录）
    check('S1/拒装零staging', '拒装发生在 staging 之前：staged 树零目录（fail-closed 无副作用）',
      stagedDirsOf(rig.dataDir).length === 0,
      JSON.stringify(stagedDirsOf(rig.dataDir)));
    try { rig.host.disposeAll(); } catch { /* 探针收尾 */ }
  }

  // =========================================================================
  // S2 dsh 出口段（断言 3 + 向后兼容回归；缺口②）
  // =========================================================================
  console.log('== S2) exports["./dsh"] entry ==');
  {
    const rig = mkRig();
    const dir = mkdtempSync(join(tmpdir(), 'juscite-159-fixture-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

    // 断言 3：exports["./dsh"] 出口 → 装载成功 + ctx 面可用；且显式 dsh 出口
    // 优先于 main（main 与 ./dsh 各注册不同工具名，以装载到的工具具名判别）
    const bothEntries = mkBundle(dir, 'synth-159-dsh-export', {
      channel: 'public', patchId: 'wire-dsh-export',
      pkg: { exports: { './dsh': './engine.js' } },
      files: {
        'index.js': toolModuleSource('synth-159-dsh-export', 'synth_159_legacy_tool', 'legacy-main'),
        'engine.js': toolModuleSource('synth-159-dsh-export', 'synth_159_engine_tool', 'dsh-engine'),
      },
    });
    const reports3 = await rig.host.mountPackage(bothEntries);
    const rep3 = reports3[0];
    check('S2/dsh出口装载', '断言3：exports["./dsh"] 出口插件装载 started（module=插件自报名 synth-159-dsh-export）',
      rep3?.status === 'started' && rep3?.module === 'juscite.bridge.synth-159-dsh-export',
      JSON.stringify({ status: rep3?.status, module: rep3?.module, reason: rep3?.reason }));
    const tools3 = rig.host.moduleHost().toolsOf('juscite.bridge.synth-159-dsh-export').map((t) => t.name).sort();
    check('S2/dsh出口优先main', '显式 dsh 出口优先于 main：装载到 engine.js 的 synth_159_engine_tool，未装载 legacy-main 的工具',
      tools3.length === 1 && tools3[0] === 'synth_159_engine_tool',
      JSON.stringify(tools3));
    mkThreadWithRunningTurn(rig.store, 'thread_159a');
    const engineTool = rig.host.moduleHost().toolsOf('juscite.bridge.synth-159-dsh-export').find((t) => t.name === 'synth_159_engine_tool');
    const run3 = await engineTool.run({ say: 'ctx-face' }, { threadId: 'thread_159a', turnId: 'turn_thread_159a', mode: 'agent', callId: 'c1' });
    check('S2/ctx面可用', 'ctx 面可用：工具经宿主执行管线全链跑通（face=dsh-engine 回带）',
      run3?.echo === 'ctx-face' && run3?.face === 'dsh-engine',
      JSON.stringify(run3).slice(0, 160));

    // 向后兼容回归（链票 A3）：旧式包仅 main 无 ./dsh → 按 main 装载
    const legacyOnly = mkBundle(dir, 'synth-159-legacy', { channel: 'public', patchId: 'wire-legacy', files: { 'index.js': toolModuleSource('synth-159-legacy', 'synth_159_only_tool', 'legacy-only') } });
    const reportsL = await rig.host.mountPackage(legacyOnly);
    const toolsL = rig.host.moduleHost().toolsOf('juscite.bridge.synth-159-legacy').map((t) => t.name).sort();
    check('S2/旧式包回归', '向后兼容：仅 main 的旧式包按 main 装载（synth_159_only_tool 在案）',
      reportsL[0]?.status === 'started' && toolsL.length === 1 && toolsL[0] === 'synth_159_only_tool',
      JSON.stringify({ status: reportsL[0]?.status, tools: toolsL }));
    try { rig.host.disposeAll(); } catch { /* 探针收尾 */ }
  }

  // =========================================================================
  // S3 staging 纯净段（断言 4+5；缺口③ + symlink 回归 + shim 注入回归）
  // =========================================================================
  console.log('== S3) staging purity ==');
  {
    const rig = mkRig();
    const dir = mkdtempSync(join(tmpdir(), 'juscite-159-fixture-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

    // 断言 4：包根 node_modules 不拷入 stage（夹具根级 junk 包 + 深层 vendor 闭包）。
    // 排除口径=包根一级（缺口③落地形态）：npm 形态插件自带依赖树在包根，拒拷；
    // 深层 vendor 闭包（knowledge 池包 ks/node_modules 同形）为必需载荷，随包拷入
    // =具名残留（宿主依赖树不供给，见 ks-host.mjs「外置闭包相对解析」）。
    const nested = mkBundle(dir, 'synth-159-nested', {
      channel: 'public', patchId: 'wire-nested',
      files: {
        'index.js': toolModuleSource('synth-159-nested', 'synth_159_nested_tool', 'nested'),
        'node_modules/junk-pkg/index.js': 'module.exports = 1;\n',
        'node_modules/junk-pkg/package.json': '{"name":"junk-pkg","version":"1.0.0"}',
        'vendor/inner/node_modules/deep-junk/file.txt': 'copy-me-not',
      },
    });
    const reports4 = await rig.host.mountPackage(nested);
    const stage4 = stagedDirsOf(rig.dataDir).find((d => d.includes('synth-159-nested')));
    const rels4 = stage4 ? walkStaged(stage4) : [];
    const shimRels = rels4
      .filter((r) => r.startsWith('node_modules' + sep) || r.startsWith('node_modules/'))
      .map((r) => r.replace(/ \(link\)$/, ''));
    const rootJunkHit = rels4.filter((r) => r.includes('junk-pkg'));
    const deepClosure = rels4.filter((r) => r.includes('deep-junk'));
    check('S3/挂载成功', '断言4 前置：带根级 node_modules 的合法包装载 started',
      reports4[0]?.status === 'started', JSON.stringify({ status: reports4[0]?.status, reason: reports4[0]?.reason }));
    check('S3/根node_modules零命中', '断言4：staged 树除宿主 shim 三件外，包根 node_modules 零命中（根级 junk 包未拷入）',
      shimRels.every((r) => /^node_modules[\\/]@deepseek-ai[\\/](dsh-tools|schemastery|dsh-user-questions)$/.test(r)) && shimRels.length === 3 && rootJunkHit.length === 0,
      JSON.stringify({ shimRels, rootJunkHit }));
    check('S3/深层闭包具名残留', '深层 vendor 闭包随包拷入（knowledge ks/node_modules 同形=必需载荷；具名残留非静默）',
      deepClosure.length === 1 && deepClosure[0].includes('file.txt'),
      JSON.stringify(deepClosure));

    // shim junction 注入回归（链票 A6）：排除过滤不破坏宿主 shim 三件在位
    check('S3/shim注入回归', '链票 A6 回归：宿主 shim junction 三件在 staged 树在位（@deepseek-ai/dsh-tools 等）',
      existsSync(join(stage4 ?? '', 'node_modules', '@deepseek-ai', 'dsh-tools'))
      && existsSync(join(stage4 ?? '', 'node_modules', '@deepseek-ai', 'schemastery'))
      && existsSync(join(stage4 ?? '', 'node_modules', '@deepseek-ai', 'dsh-user-questions')),
      String(stage4));

    // 断言 5：symlink 具名拒装回归（两条夹具：普通名软链 + 名为 node_modules 的软链
    // ——后者不得因排除过滤变静默跳过，仍须具名拒）
    const symlinkFns = {
      'index.js': toolModuleSource('synth-159-symlink', 'synth_159_sym_tool', 'symlink'),
      'vendor-real/keep.txt': 'real dir for junction target\n',
    };
    const symPkg = mkBundle(dir, 'synth-159-symlink', { channel: 'public', patchId: 'wire-symlink', files: symlinkFns });
    symlinkSync(join(symPkg, 'vendor-real'), join(symPkg, 'linked-vendor'), 'junction');
    const reports5 = await rig.host.mountPackage(symPkg);
    check('S3/symlink具名拒装', '断言5：包内软链 → 具名拒装（bridge_bad_manifest 家族 + symlink 文案保留，非静默跳过）',
      reports5.length === 1 && reports5[0].status === 'failed'
      && String(reports5[0].reason).includes('bridge_bad_manifest') && String(reports5[0].reason).includes('symlink'),
      String(reports5[0]?.reason).slice(0, 200));

    const symNmPkg = mkBundle(dir, 'synth-159-symlink-nm', { channel: 'public', patchId: 'wire-symlink-nm', files: { 'index.js': toolModuleSource('synth-159-symlink-nm', 'synth_159_symnm_tool', 'symlink-nm'), 'vendor-real/keep.txt': 'x\n' } });
    symlinkSync(join(symNmPkg, 'vendor-real'), join(symNmPkg, 'node_modules'), 'junction');
    const reports5b = await rig.host.mountPackage(symNmPkg);
    check('S3/软链node_modules不静默', '断言5 补充：名为 node_modules 的软链仍具名拒装（排除过滤只排真目录，不变静默跳过）',
      reports5b.length === 1 && reports5b[0].status === 'failed'
      && String(reports5b[0].reason).includes('bridge_bad_manifest') && String(reports5b[0].reason).includes('symlink'),
      String(reports5b[0]?.reason).slice(0, 200));
    try { rig.host.disposeAll(); } catch { /* 探针收尾 */ }
  }

  // =========================================================================
  // S4 收口轮断言7：anonymizer 引擎包端到端（票25 产物；env 门控，b10 S2 同款）。
  // 挂载正型=票25 verify-dualform A5 同款「拉取即是插件」：tgz npm 装进 rig 前缀，
  // 宿主 dataDir 落 rig/data —— staged 裸导入（yaml 等）经目录上溯解析进
  // rig/node_modules（包根 node_modules 由缺口③闸排除=宿主依赖树供给语义）。
  // =========================================================================
  const ANONYMIZER_ROOT = process.env.JUSCITE_PROBE_ANONYMIZER_ROOT ?? '';
  if (!ANONYMIZER_ROOT) {
    console.log('[skip] S4 引擎包端到端未开启：不设 JUSCITE_PROBE_ANONYMIZER_ROOT 就不碰外部仓（S1-S3/S5 照常）');
  } else {
    console.log('== S4) anonymizer engine package (ticket 25) end-to-end ==');
    const { spawnSync } = await import('node:child_process');
    const releaseDir = join(ANONYMIZER_ROOT, 'packages', 'engine', 'dist', 'release');
    const tgz = existsSync(releaseDir) ? readdirSync(releaseDir).find((f) => f.endsWith('.tgz')) : undefined;
    if (!tgz) {
      check('S4/产物在位', '断言7 前置：票25 引擎包 tarball（dist/release/*.tgz）在位', false, releaseDir);
    } else {
      const rig = mkdtempSync(join(tmpdir(), 'juscite-159-rig-'));
      cleanups.push(() => rmSync(rig, { recursive: true, force: true }));
      const npmCli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
      const proxyEnv = {
        ...process.env,
        HTTPS_PROXY: process.env.HTTPS_PROXY ?? 'http://127.0.0.1:10808',
        HTTP_PROXY: process.env.HTTP_PROXY ?? 'http://127.0.0.1:10808',
      };
      const install = spawnSync(process.execPath, [npmCli, 'i', '--prefix', rig, join(releaseDir, tgz)], { env: proxyEnv, timeout: 600_000, encoding: 'utf8' });
      const installedPkg = join(rig, 'node_modules', 'legal-cn-anonymizer');
      check('S4/rig安装', '断言7 前置：tgz npm 装进 rig 前缀（拉取即是插件；依赖树=安装树供给）',
        install.status === 0 && existsSync(installedPkg),
        `exit=${install.status} ${String(install.stderr ?? '').slice(-200).replace(/\s+/g, ' ')}`);
      if (install.status === 0 && existsSync(installedPkg)) {
        const dataDir = join(rig, 'data'); // rig 之下：staged 裸导入上溯解析进 rig/node_modules
        mkdirSync(dataDir, { recursive: true });
        const store = openStore(dataDir);
        const host = new DshPluginHost({
          dataDir,
          store,
          bus: new EventBus(store),
          gate: new ApprovalGate(store, new EventBus(store), { timeoutMs: 120_000 }),
          userInputGate: new UserInputGate(),
          approvalPolicy: 'auto',
        });
        const vaultDir = join(rig, 'vault');
        mkdirSync(vaultDir, { recursive: true });
        const reports7 = await host.mountPackage(installedPkg, { config: { vaultDir } });
        const rep7 = reports7[0];
        // main=dist/index.js 无 {name,apply} 形状：started 即证 entryOf 走 exports["./dsh"]
        check('S4/挂载', '断言7：引擎包经 exports["./dsh"] 出口装载 started（juscite.bridge.legal-cn-anonymizer；main 无插件形状，started 即证 dsh 出口被选中）',
          rep7?.status === 'started' && rep7?.module === 'juscite.bridge.legal-cn-anonymizer',
          JSON.stringify({ status: rep7?.status, module: rep7?.module, reason: rep7?.reason }));
        const tools7 = host.moduleHost().toolsOf('juscite.bridge.legal-cn-anonymizer').map((t) => t.name).sort();
        check('S4/两契约工具', '断言7：pii_rehydrate_text + pii_scrub_text 契约名 EXACT 在案',
          tools7.length === 2 && tools7[0] === 'pii_rehydrate_text' && tools7[1] === 'pii_scrub_text',
          JSON.stringify(tools7));
        mkThreadWithRunningTurn(store, 'thread_159e');
        const SECRET_EMAIL = 'closing-round-owner@example.invalid';
        const scrub = host.moduleHost().toolsOf('juscite.bridge.legal-cn-anonymizer').find((t) => t.name === 'pii_scrub_text');
        const run7 = await scrub.run({ text: `委托人联系邮箱 ${SECRET_EMAIL}，收口轮合成材料。` }, { threadId: 'thread_159e', turnId: 'turn_thread_159e', mode: 'agent', callId: 'e1' });
        check('S4/scrub可调', '断言7：pii_scrub_text 经宿主执行管线可调：status=done/degraded、假名 EMAIL_n、原值零回显、mapHandle 闭集形',
          ['done', 'degraded'].includes(String(run7?.status)) && /EMAIL_\d+/.test(String(run7?.sanitizedText)) && !String(run7?.sanitizedText).includes(SECRET_EMAIL) && /^[A-Za-z0-9_-]+\.map\.json$/.test(String(run7?.mapHandle)),
          JSON.stringify(run7).slice(0, 220));
        const mapInVault = existsSync(join(vaultDir, String(run7?.mapHandle)));
        check('S4/map落vault', '身份映射只落本侧 vault（安全边界 #2：映射不出 anonymizer 侧）', mapInVault, String(run7?.mapHandle));
        const rehydrate = host.moduleHost().toolsOf('juscite.bridge.legal-cn-anonymizer').find((t) => t.name === 'pii_rehydrate_text');
        const back7 = await rehydrate.run({ text: String(run7?.sanitizedText), mapHandle: run7?.mapHandle }, { threadId: 'thread_159e', turnId: 'turn_thread_159e', mode: 'agent', callId: 'e2' });
        check('S4/往返', 'rehydrate 往返：假名→原值恒等还原', ['done', 'partial'].includes(String(back7?.status)) && String(back7?.restoredText).includes(SECRET_EMAIL), JSON.stringify(back7).slice(0, 200));
        try { host.disposeAll(); } catch { /* 探针收尾 */ }
      }
    }
  }

  // =========================================================================
  // S5 收口轮断言8：宿主侧品牌零命中（静态常开）
  // =========================================================================
  console.log('== S5) host-side brand zero-hit scan ==');
  {
    const HARD_ZERO = /lawbot|localmask|脱敏猫|零信|hyyd|amicus/i;
    const SOURCE_LABELS = /元典|华宇|desensitization/i;
    const walkFiles = (root, acc = []) => {
      if (!existsSync(root)) return acc;
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === 'ks' && root.includes('dsh-engine')) continue;
        const full = join(root, entry.name);
        if (entry.isDirectory()) walkFiles(full, acc);
        else if (/\.(mjs|js|ts|json|yml|yaml|md|txt|html|css)$|package\.json$/.test(entry.name)) acc.push(full);
      }
      return acc;
    };
    const SELF = join(REPO, 'probes', 'probe-159-dsh-wire-gaps.mjs'); // 词表本体在本文件头注释——自扫描排除
    const hostSurface = [
      ...walkFiles(join(REPO, 'runtime', 'src')),
      ...readdirSync(join(REPO, 'probes')).filter((f) => f.endsWith('.mjs')).map((f) => join(REPO, 'probes', f)),
      ...walkFiles(join(REPO, 'plugins', 'dsh-engine')),
      ...walkFiles(join(REPO, 'probes', 'fixtures')),
    ].filter((f) => f !== SELF);
    const chainSurface = [
      ...walkFiles(join(REPO, 'runtime', 'src', 'host', 'dsh')),
      join(REPO, 'probes', 'probe-b10-anonymizer-dsh-bundle.mjs'),
    ];
    const scan = (files, re) => {
      const hits = [];
      for (const f of files) {
        let text = '';
        try { text = readFileSync(f, 'utf8'); } catch { continue; }
        const m = text.match(new RegExp(re.source, 'gi'));
        if (m) hits.push(`${f.slice(REPO.length + 1)}:${m.length}`);
      }
      return hits;
    };
    const hardHits = scan(hostSurface, HARD_ZERO);
    check('S5/硬零词零命中', '断言8：硬零品牌词（lawbot/localmask/脱敏猫/零信/hyyd/amicus）宿主侧面零命中（runtime/src+probes/*.mjs+dsh-engine 去 vendor+fixtures，'
      + hostSurface.length + ' 文件）', hardHits.length === 0, JSON.stringify(hardHits).slice(0, 300));
    const labelHits = scan(chainSurface, SOURCE_LABELS);
    check('S5/集成链零命中', '断言8：来源标签词（元典/华宇/desensitization）匿名仓集成链（host/dsh+本探针+probe-b10）零命中',
      labelHits.length === 0, JSON.stringify(labelHits).slice(0, 300));
    const knownFaces = scan(hostSurface, /元典|desensitization/i);
    console.log(`[info] 集成链外既有产品面计数（mcp-center 元典法源服务/data-compliance 通用文件键，不入断言）：${knownFaces.length} 文件`);
  }
} catch (err) {
  console.error('[fatal]', err?.stack ?? String(err));
  check('fatal', 'probe crashed', false, String(err?.message ?? err));
} finally {
  for (const fn of cleanups) { try { fn(); } catch { /* disposable */ } }
}
process.exit(finish('probe-159-dsh-wire-gaps'));
