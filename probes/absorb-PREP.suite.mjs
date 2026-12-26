/** PREP 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs PREP。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

// ==== PREP-03 公共准备：探针吸收套件底座（2026-12-09 登记）====
section('PREP-03', '吸收套件底座：登记处/运行入口/隔离环境起停与清理', async () => {
  const { default: assert } = await import('node:assert/strict');
  const { spawnSync } = await import('node:child_process');
  const { existsSync, readFileSync, renameSync, writeFileSync, rmSync } = await import('node:fs');
  const { join, resolve, dirname } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');
  const { absorbRig } = await import('./absorb-rig.mjs');
  const here = dirname(fileURLToPath(import.meta.url));
  const repo = resolve(here, '..');

  // 登记处：同一包号重复登记即抛（absorb_section_duplicate）
  assert.throws(() => section('PREP-03', 'dup', async () => {}), /absorb_section_duplicate/);

  // 语法检查逐文件全过（node --check 多文件实测只查第一个，故逐文件跑）
  const baseFiles = ['absorb-rig.mjs', 'absorb-suite.mjs', 'absorb-run.mjs'];
  const groupFiles = Array.from({ length: 15 }, (_, i) => `absorb-P${String(i + 1).padStart(2, '0')}.suite.mjs`);
  for (const f of [...baseFiles, ...groupFiles, 'absorb-PREP.suite.mjs']) {
    const r = spawnSync(process.execPath, ['--check', join(here, f)], { encoding: 'utf8' });
    assert.equal(r.status, 0, 'node --check ' + f + ' 失败: ' + (r.stderr || r.stdout));
  }

  // 运行入口：空套件 ABSORB T0 0/0 且 exit 0（P01 已有 28 段，空套件另备一个临时文件 T0，用完即删）；组名不存在、包号不存在都 exit 2
  const run = (args) => spawnSync(process.execPath, [join(here, 'absorb-run.mjs'), ...args], { encoding: 'utf8', cwd: repo });
  const emptySuite = join(here, 'absorb-T0.suite.mjs');
  let empty;
  try { writeFileSync(emptySuite, '/** PREP-03 自测用的临时空套件：由该段写入并删除。 */\n'); empty = run(['T0']); }
  finally { rmSync(emptySuite, { force: true }); }
  assert.equal(empty.status, 0, empty.stderr || empty.stdout);
  assert.match(empty.stdout, /ABSORB T0 0\/0/);
  const noGroup = run(['NOPE']);
  assert.equal(noGroup.status, 2, noGroup.stderr || noGroup.stdout);
  assert.match(noGroup.stderr, /absorb_suite_missing: NOPE/);
  const noPkg = run(['P01', 'NO-SUCH-PKG']);
  assert.equal(noPkg.status, 2, noPkg.stderr || noPkg.stdout);
  assert.match(noPkg.stderr, /absorb_section_missing: NO-SUCH-PKG/);

  // manifest：gen 重出后三条底座 role=底座，每个 absorb-<组>.suite.mjs category=守卫
  const gen = spawnSync(process.execPath, [join(here, 'gen-probe-manifest.mjs')], { encoding: 'utf8', cwd: repo });
  assert.equal(gen.status, 0, gen.stderr || gen.stdout);
  const manifest = JSON.parse(readFileSync(join(here, 'manifest.json'), 'utf8'));
  for (const f of baseFiles) {
    const e = manifest.probes.find((p) => p.file === f);
    assert.ok(e, 'manifest 缺 ' + f);
    assert.equal(e.role, '底座', f + ' role=' + e.role);
  }
  for (const p of manifest.probes.filter((p) => /^absorb-.+\.suite\.mjs$/.test(p.file))) {
    assert.equal(p.category, '守卫', p.file + ' category=' + p.category);
  }

  // 隔离环境：boot patent 插件、默认 domain/owner 生效、close 释放端口与环境
  const hadToken = process.env.JUSCITE_RUNTIME_TOKEN, hadUrl = process.env.JUSCITE_RUNTIME_URL;
  const rig = await absorbRig({ plugins: ['patent'] });
  let closed = false;
  try {
    assert.match(rig.base, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.ok(rig.host);
    assert.ok(Array.isArray(rig.names) && Array.isArray(rig.policies));
    // 数据根目录可由 JUSCITE_PROBE_DATA_ROOT 指到仓外（环境启动器会设），临时目录应落在该根目录的 abs-* 下
    assert.ok(rig.root.startsWith(join(process.env.JUSCITE_PROBE_DATA_ROOT || join(repo, 'probes/out'), 'abs-')), '临时目录应在探针数据根目录的 abs-* 下: ' + rig.root);
    assert.equal(process.env.JUSCITE_RUNTIME_TOKEN, 'synthetic-abs');
    const miss = await rig.request('/_absorb_no_route');
    assert.equal(miss.status, 404);
    assert.equal(miss.body.message, 'synthetic route missing');
    await assert.rejects(() => rig.tool('__absorb_no_tool__'), (e) => e.constructor.name === 'AssertionError');
    await rig.close(); closed = true;
    assert.equal(rig.server.listening, false);
    assert.equal(process.env.JUSCITE_RUNTIME_TOKEN, hadToken);
    assert.equal(process.env.JUSCITE_RUNTIME_URL, hadUrl);
    await assert.rejects(() => fetch(rig.base + '/_closed_check', { signal: AbortSignal.timeout(3000) }));
  } finally { if (!closed) await rig.close(); }

  // 清理场景：boot+close 后进程退出，临时目录不再被占用（父进程可自由改名）
  const childCode = 'import { absorbRig } from ' + JSON.stringify(pathToFileURL(join(here, 'absorb-rig.mjs')).href) + ';\n'
    + 'const r = await absorbRig({ plugins: [\'patent\'] });\nawait r.close();\nconsole.log("CHILDROOT=" + r.root);\n';
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', childCode], { encoding: 'utf8', cwd: repo });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const childRoot = child.stdout.split(/\r?\n/).find((l) => l.startsWith('CHILDROOT=')).slice('CHILDROOT='.length);
  assert.ok(existsSync(childRoot), '子进程临时目录应存在: ' + childRoot);
  renameSync(childRoot, childRoot + '-freed');
  renameSync(childRoot + '-freed', childRoot);
});

// ==== PREP-04 跨仓路径守卫（2026-12-26 登记）：探针/工具不得引用主仓 juscite ====
// 历史：patent-rig/probe-137/probe-144 曾把 data-provider、node 运行时、CSS、runtime/dist
// 回退或默认指到 ../juscite（主仓），导致测试串仓、结果不可信。已全部改回 absorb 自身。
// 本段静态扫描活跃探针与工具，禁止再次出现主仓相对路径（检测字面量由拼接构造，
// 守卫文件自身排除；_archive 归档不在此列）。
section('PREP-04', '跨仓路径守卫：活跃探针/工具零主仓引用', async () => {
  const { default: assert } = await import('node:assert/strict');
  const { readdirSync, readFileSync } = await import('node:fs');
  const { join, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
  // 两种形态都盖：字面串 '../juscite' 与拼接式 join(repo,'..','juscite'…)
  const crossRepo = new RegExp('\\.\\.\\s*,\\s*[\'"]juscite(?![\\w-])|\\.\\./juscite(?![\\w-])');
  const offenders = [];
  for (const dir of ['probes', 'tools']) {
    for (const name of readdirSync(join(repo, dir))) {
      if (!name.endsWith('.mjs') && !name.endsWith('.ps1')) continue;
      const rel = `${dir}/${name}`;
      if (rel.startsWith('probes/_archive')) continue;
      if (rel === 'probes/absorb-PREP.suite.mjs') continue; // 守卫自身：检测模式由构造 RegExp 承载
      const text = readFileSync(join(repo, rel), 'utf8');
      if (crossRepo.test(text)) offenders.push(rel);
    }
  }
  assert.equal(offenders.length, 0, '活跃探针/工具引用主仓路径: ' + offenders.join(', '));
});
