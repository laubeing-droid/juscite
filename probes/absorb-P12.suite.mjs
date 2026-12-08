/** P12 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs P12。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

// ---------------------------------------------------------------------------
// P12-W01 本机技能库生命周期：ZIP 检视/脚本授权门、覆盖原子性、隐藏/停用/
// 注入三态、重命名导出、legacy 清单、壳导入插件面、卸载恢复与重启持久。
// （隔离 JUSCITE_SKILLS_DIR/JUSCITE_SKILL_MARKET/JUSCITE_SKILL_TRASH/
//   JUSCITE_USER_SKILL_ROOT/JUSCITE_SKILL_ROOTS + 合成包；只用编造文字。）
// ---------------------------------------------------------------------------
section('P12-W01', '本机技能库生命周期：检视/授权门/覆盖原子/隐藏三态/导出回导/持久', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { writeZipEntries } = await import('../plugins/dsh-engine/skills/zipWrite.mjs');
  const { readZipEntries } = await import('../plugins/dsh-engine/skills/zip.mjs');
  // 注：catalog.js 不从源树直 import（裸名 @deepseek-ai/dsh-tools 只在宿主 staged
  // 副本可解析）；injectionMode 三态与非法值经 /activation + /resolve-turn 路由断言。
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } = await import('node:fs');
  const { join, dirname, resolve, delimiter } = await import('node:path');
  const { fileURLToPath } = await import('node:url');

  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  // 本段自管 env（absorb-rig 快照不含这些键），finally 全量恢复。
  const envKeys = ['JUSCITE_SKILLS_DIR', 'JUSCITE_SKILL_MARKET', 'JUSCITE_SKILL_TRASH', 'JUSCITE_USER_SKILL_ROOT', 'JUSCITE_SKILL_ROOTS', 'JUSCITE_SKILL_INJECTION'];
  const savedEnv = new Map(envKeys.map(k => [k, process.env[k]]));
  const box = mkdtempSync(join(repo, 'probes/out', 'p12w01-'));
  const skillsDir = join(box, 'skills'), marketDir = join(box, 'skill-market'), trashDir = join(box, 'skill-trash');
  const userRoot = join(box, 'user-skills'), rootsDir = join(box, 'roots');
  for (const dir of [skillsDir, marketDir, trashDir, userRoot, rootsDir]) mkdirSync(dir, { recursive: true });
  Object.assign(process.env, {
    JUSCITE_SKILLS_DIR: skillsDir,
    JUSCITE_SKILL_MARKET: marketDir,
    JUSCITE_SKILL_TRASH: trashDir,
    JUSCITE_USER_SKILL_ROOT: userRoot,
    JUSCITE_SKILL_ROOTS: `${rootsDir}${delimiter}${skillsDir}`,
    JUSCITE_SKILL_INJECTION: 'on',
  });

  // ---- 合成材料（只用编造文字）----
  const skillMd = (name, description) => Buffer.from(`---\nname: ${name}\ndescription: ${description}\nversion: 1\n---\n\n# ${name}\n\n按步骤核对该事项。\n`, 'utf8');
  const zipOf = files => writeZipEntries(files);
  const pack1 = zipOf([{ relative: 'SKILL.md', data: skillMd('alpha-demo', 'alpha contract review checklist demo 甲示范') }]);
  const pack3 = zipOf([{ relative: 'SKILL.md', data: skillMd('alpha-demo', 'alpha contract review checklist demo 乙升级版') }]);
  const scriptedMd = skillMd('scripted-demo', 'scripted contract review checklist demo 需要脚本 https://example.com/policy');
  const pack2 = zipOf([
    { relative: 'SKILL.md', data: scriptedMd },
    { relative: 'scripts/hello.py', data: Buffer.from('print("hello")\n', 'utf8') },
    { relative: 'hooks/on-turn.md', data: Buffer.from('# on-turn hook notes\n', 'utf8') },
  ]);
  const packBulk = suffix => zipOf([{ relative: 'SKILL.md', data: skillMd(`bulk-${suffix}`, `bulk contract review checklist filler ${suffix}`) }]);
  const packPoison = zipOf([
    { relative: 'SKILL.md', data: skillMd('alpha-demo', 'alpha contract review checklist demo 毒包') },
    { relative: 'data', data: Buffer.from('x', 'utf8') },
    { relative: 'data/x.txt', data: Buffer.from('y', 'utf8') },
  ]);
  const zipAt = (name, buffer) => { const p = join(box, name); writeFileSync(p, buffer); return p; };
  const zip1Path = zipAt('pack1.zip', pack1), zip2Path = zipAt('pack2.zip', pack2), zip3Path = zipAt('pack3.zip', pack3);
  const bulkAPath = zipAt('bulk-a.zip', packBulk('a')), bulkBPath = zipAt('bulk-b.zip', packBulk('b')), bulkCPath = zipAt('bulk-c.zip', packBulk('c'));
  const poisonPath = zipAt('poison.zip', packPoison);
  // 恶意 ZIP：../ 越界、30MB 超限、>500 文件、大小写重名
  const evilPath = zipAt('evil.zip', zipOf([
    { relative: 'SKILL.md', data: skillMd('evil-demo', 'evil contract demo') },
    { relative: '../evil.txt', data: Buffer.from('x', 'utf8') },
  ]));
  const hugePath = zipAt('huge.zip', zipOf([
    { relative: 'SKILL.md', data: skillMd('huge-demo', 'huge contract demo') },
    { relative: 'blob.bin', data: Buffer.alloc(30 * 1024 * 1024 + 1) },
  ]));
  const manyFiles = [{ relative: 'SKILL.md', data: skillMd('many-demo', 'many contract demo') }];
  for (let i = 0; i < 501; i += 1) manyFiles.push({ relative: `f${String(i).padStart(3, '0')}.txt`, data: Buffer.from('x', 'utf8') });
  const manyPath = zipAt('many.zip', zipOf(manyFiles));
  const caseDupPath = zipAt('case-dup.zip', zipOf([
    { relative: 'SKILL.md', data: skillMd('case-demo', 'case contract demo') },
    { relative: 'skill.md', data: Buffer.from('dup', 'utf8') },
  ]));
  // 目录夹具（catalog /install 走 installFromPath，需 catalog.json 渠道声明）
  const legacyDir = join(box, 'legacy-demo');
  mkdirSync(legacyDir, { recursive: true });
  writeFileSync(join(legacyDir, 'catalog.json'), JSON.stringify({ channel: 'public' }), 'utf8');
  writeFileSync(join(legacyDir, 'SKILL.md'), `---\nname: legacy-demo\nid: legacy-demo\ndescription: legacy contract checklist 目录包\n---\n\n# legacy-demo\n\n显式点名可读。\n`, 'utf8');
  const manifestDir = join(box, 'manifest-demo');
  mkdirSync(manifestDir, { recursive: true });
  const manifestJson = JSON.stringify({ name: 'manifest-demo', id: 'manifest-demo', entry: 'SKILL.md', version: '1.0.0', triggers: { commands: ['/zz-manifest'], promptPatterns: [], fileTypes: [] }, allowedTools: [], assets: [], priority: 0 }, null, 2);
  writeFileSync(join(manifestDir, 'catalog.json'), JSON.stringify({ channel: 'public' }), 'utf8');
  writeFileSync(join(manifestDir, 'skill.json'), `${manifestJson}\n`, 'utf8');
  writeFileSync(join(manifestDir, 'SKILL.md'), `---\nname: manifest-demo\ndescription: manifest contract checklist 自带清单包\n---\n\n# manifest-demo\n\n自带清单。\n`, 'utf8');
  // D008 目录分支夹具：目录名与包名（frontmatter name=alpha-demo）不同——
  // 冲突判定按包名落在 SKILLS_DIR。
  const dirAlpha = join(box, 'dir-alpha');
  mkdirSync(dirAlpha, { recursive: true });
  writeFileSync(join(dirAlpha, 'catalog.json'), JSON.stringify({ channel: 'public' }), 'utf8');
  writeFileSync(join(dirAlpha, 'SKILL.md'), `---\nname: alpha-demo\ndescription: alpha contract checklist demo 目录再导入\n---\n\n# alpha-demo\n\n目录分支夹具。\n`, 'utf8');

  const rig = await absorbRig({ plugins: ['skills'] });
  const owner = 'juscite.bridge.juscite-skills';
  const skillsRequest = (path, body) => rig.request(path, body, 'skills');
  const catalogRequest = (path, body) => rig.request(path, body, 'skills-catalog');
  let passed = 0;
  const ok = (label) => { passed += 1; console.log('  ok ' + label); };
  try {
    // ---- 预期 1：检视返回脚本/hooks/外链清单与 riskHints，检视不落盘；未授权装包(2)具名拒绝、无半安装目录 ----
    assert.equal(existsSync(skillsDir) && readdirSync(skillsDir).filter(n => !n.startsWith('.')).length > 0, false, '安装目录初始无已装技能');
    const inspect = await skillsRequest('/inspect', { path: zip2Path });
    assert.equal(inspect.status, 200, '检视 ZIP 返回 200');
    assert.deepEqual(
      [inspect.body.inspect.scripts.count, inspect.body.inspect.scripts.relative, inspect.body.inspect.riskHints.hooks, inspect.body.inspect.riskHints.executables, inspect.body.inspect.scriptsAuthorized, inspect.body.inspect.shadowsInstalled],
      [1, ['scripts/hello.py'], 1, 0, false, false],
      '检视返回脚本清单与 riskHints（hooks/可执行/外链）与授权缺省 false',
    );
    assert.ok(inspect.body.inspect.files.every(f => typeof f.relative === 'string' && typeof f.sizeBytes === 'number' && typeof f.isScript === 'boolean') && inspect.body.inspect.files.length === 3, '检视列全包文件清单');
    assert.equal(inspect.body.inspect.riskHints.externalUrls >= 1, true, 'SKILL.md 外链命中计数');
    assert.equal(existsSync(skillsDir) && readdirSync(skillsDir).some(n => !n.startsWith('.')), false, '检视不落盘（安装目录无新文件）');
    const refuse = await skillsRequest('/import', { path: zip2Path });
    assert.equal(refuse.status, 400, '未授权装包(2)被拒');
    assert.match(refuse.body.error, /该技能包含脚本\/hooks，请先在技能页检视并授权后安装/, '具名拒绝文案');
    assert.equal(readdirSync(skillsDir).some(n => !n.startsWith('.')), false, '拒绝后无半安装目录');
    ok('预期1 检视清单/riskHints/不落盘/未授权具名拒');

    // ---- 预期 2：授权后包(2)安装成功，manifest scriptsAuthorized:true 绑定 contentHash+version；改字节后旧授权失效 ----
    const authInstall = await skillsRequest('/import', { path: zip2Path, scriptsAuthorized: true });
    assert.equal(authInstall.status, 200, '授权后包(2)安装成功');
    const manifest = JSON.parse(readFileSync(join(skillsDir, 'scripted-demo', 'manifest.json'), 'utf8'));
    assert.equal(manifest.scriptsAuthorized, true, 'manifest scriptsAuthorized:true');
    assert.equal(typeof manifest.contentHash === 'string' && manifest.contentHash.length === 64, true, 'manifest 绑定 contentHash');
    assert.deepEqual([manifest.scripts, manifest.version], [['scripts/hello.py'], 1], 'manifest 登记脚本清单与 version');
    const skillBeforeTouch = await skillsRequest('/skill?name=scripted-demo');
    assert.equal(skillBeforeTouch.body.skill.scriptsAuthorized, true, '安装后授权在效（contentHash 匹配）');
    const scriptedOriginal = readFileSync(join(skillsDir, 'scripted-demo', 'SKILL.md'));
    writeFileSync(join(skillsDir, 'scripted-demo', 'SKILL.md'), Buffer.concat([scriptedOriginal, Buffer.from('<!-- touched -->\n', 'utf8')]));
    const skillTouched = await skillsRequest('/skill?name=scripted-demo');
    assert.equal(skillTouched.body.skill.scriptsAuthorized, false, '改包任意字节后旧授权不再有效');
    writeFileSync(join(skillsDir, 'scripted-demo', 'SKILL.md'), scriptedOriginal);
    ok('预期2 授权门放行+manifest 绑定+改字节失效');

    // ---- 预期 3：默认拒绝覆盖；勾覆盖旧包先入回收站新包生效；暂存写失败旧包仍可列出与打开、无半包残留 ----
    const install1 = await skillsRequest('/import', { path: zip1Path });
    assert.equal(install1.status, 200, '包(1) 安装成功');
    const dupRefuse = await skillsRequest('/import', { path: zip3Path });
    assert.equal(dupRefuse.status, 400, '默认拒绝覆盖');
    assert.match(dupRefuse.body.error, /技能已安装：alpha-demo/, '默认覆盖具名拒绝文案');
    const trashBefore = readdirSync(trashDir).length;
    const overwrite = await skillsRequest('/import', { path: zip3Path, overwrite: true });
    assert.equal(overwrite.status, 200, '勾覆盖后安装成功');
    assert.equal(readdirSync(trashDir).length, trashBefore + 1, '旧包先入回收站');
    const afterOverwrite = await skillsRequest('/skill?name=alpha-demo');
    assert.match(afterOverwrite.body.content, /乙升级版/, '新包生效');
    const poison = await skillsRequest('/import', { path: poisonPath, overwrite: true });
    assert.equal(poison.status, 400, '暂存写失败具名报错');
    assert.equal(readdirSync(trashDir).length, trashBefore + 1, '暂存写失败旧包未进回收站（K0202 原子性）');
    const survivor = await skillsRequest('/skill?name=alpha-demo');
    assert.match(survivor.body.content, /乙升级版/, '旧包仍可列出与打开');
    assert.equal(readdirSync(skillsDir).filter(n => n.includes('.installing')).length, 0, '无半包残留');
    ok('预期3 覆盖原子性+暂存失败旧包存活');

    // ---- 恶意 ZIP 逐项具名拒绝（必补场景：../ / >25MB / >500 文件 / 大小写重名）----
    for (const [path, pattern] of [
      [evilPath, /越界文件路径/],
      [hugePath, /不能超过 25MB/],
      [manyPath, /文件数不能超过 500 个/],
      [caseDupPath, /重复的文件路径/],
    ]) {
      const bad = await skillsRequest('/import', { path });
      assert.equal(bad.status, 400, `恶意包被拒：${path}`);
      assert.match(bad.body.error, pattern, `恶意包具名拒绝文案 ${pattern}`);
    }
    const inspectEvil = await skillsRequest('/inspect', { path: evilPath });
    assert.equal(inspectEvil.status, 400, '检视面同样按现限额拒恶意包');
    ok('恶意ZIP ../|超限|超数|重名 具名拒绝');

    // ---- 预期 4：隐藏→查看隐藏→恢复；停用→dry 点名→切回 on；三态与非法值 ----
    // 先装 bulk 三件供关键词重叠/截断用（纯 SKILL.md 无授权门）。
    for (const p of [bulkAPath, bulkBPath, bulkCPath]) assert.equal((await skillsRequest('/import', { path: p })).status, 200, 'bulk 包装成功');
    const hide = await skillsRequest('/hidden', { name: 'alpha-demo', hidden: true });
    assert.equal(hide.status, 200, '隐藏成功');
    const listHidden = await catalogRequest('/list');
    const alphaRow = listHidden.body.skills.find(s => s.id === 'alpha-demo');
    assert.equal(alphaRow?.hidden, true, '列表带 hidden 标记（diagnostics 不过滤，面板「查看隐藏」消费）');
    const searchWhileHidden = await rig.tool('search_skills', { query: 'contract checklist' }, owner);
    assert.equal(searchWhileHidden.matches.some(m => m.id === 'alpha-demo'), false, '隐藏后 search_skills 不再返回');
    const loadWhileHidden = await rig.tool('load_skill', { skill_id: 'alpha-demo' }, owner);
    assert.equal(loadWhileHidden.found, undefined, 'load() 不看 hidden——显式 ID 仍可加载');
    assert.match(loadWhileHidden.instructions, /alpha contract review checklist/, '显式点名全文可读');
    const unhide = await skillsRequest('/hidden', { name: 'alpha-demo', hidden: false });
    assert.equal(unhide.status, 200, '恢复成功');
    assert.equal((await catalogRequest('/list')).body.skills.find(s => s.id === 'alpha-demo')?.hidden, undefined, '恢复后 hidden 标记消失');
    await skillsRequest('/hidden', { name: 'alpha-demo', hidden: true });
    await skillsRequest('/hidden', { name: 'alpha-demo', hidden: true });
    const hiddenState = JSON.parse(readFileSync(join(rig.root, 'runtime', 'skills', 'custom', '.hidden.json'), 'utf8'));
    assert.deepEqual(hiddenState.hidden, ['alpha-demo'], '两次隐藏 Set 去重只一条 ID');
    await skillsRequest('/hidden', { name: 'alpha-demo', hidden: false });
    ok('预期4a 隐藏/查看隐藏/恢复/幂等');

    const disable = await catalogRequest('/activation', { id: 'alpha-demo', enabled: false });
    assert.equal(disable.status, 200, '停用成功');
    assert.equal(disable.body.skills.find(s => s.id === 'alpha-demo')?.enabled, false, '停用标记在列');
    assert.equal((await catalogRequest('/activation', { mode: 'dry' })).status, 200, '切 dry 成功');
    const dryTurn = await catalogRequest('/resolve-turn', { prompt: '$bulk-a 请按 contract checklist 流程处理本案', filePaths: [] });
    assert.deepEqual([dryTurn.body.activeSkillIds, dryTurn.body.instructions.length], [[], 0], 'dry 自动匹配不拼 instructions');
    assert.equal(dryTurn.body.activations.length > 0, true, 'dry lastActivations 照记');
    const dryLoad = await rig.tool('load_skill', { skill_id: 'bulk-a' }, owner);
    assert.match(dryLoad.instructions, /bulk contract review checklist/, 'dry 下显式点名仍可读全文（停用的 alpha-demo 则拒绝读取）');
    const disabledLoad = await rig.tool('load_skill', { skill_id: 'alpha-demo' }, owner);
    assert.equal(disabledLoad.found, false, '停用技能 load_skill 拒绝（不能被加载工具偷偷启用）');
    assert.equal((await catalogRequest('/activation', { mode: 'off' })).status, 200, '切 off 成功');
    const offTurn = await catalogRequest('/resolve-turn', { prompt: '$bulk-a 请按 contract checklist 流程处理本案', filePaths: [] });
    assert.deepEqual([offTurn.body.activeSkillIds, offTurn.body.activations, offTurn.body.skipped], [[], [], []], 'off 全停');
    assert.equal((await catalogRequest('/activation', { mode: 'on' })).status, 200, '切回 on 成功');
    const reEnable = await catalogRequest('/activation', { id: 'alpha-demo', enabled: true });
    assert.equal(reEnable.body.skills.find(s => s.id === 'alpha-demo')?.enabled, undefined, '切回后启用恢复');
    // 关键词重叠不自动激活（matchSkills 触发闭位只认 explicit/command/pattern/fileType）。
    const keywordTurn = await catalogRequest('/resolve-turn', { prompt: '请按 contract checklist 流程处理本案', filePaths: [] });
    assert.deepEqual(keywordTurn.body.activeSkillIds, [], '关键词重叠不自动激活全部技能');
    const onTurn = await catalogRequest('/resolve-turn', { prompt: '$alpha-demo $bulk-a $bulk-b $bulk-c 请处理', filePaths: [] });
    assert.equal(onTurn.body.activeSkillIds.length, 3, '活动上限 3');
    assert.equal(onTurn.body.skipped[0]?.reason, 'active-limit', '第 4 个只进截断（不自动激活全部技能）');
    assert.match(onTurn.body.injectionText, /truncated/, '截断标注随注入');
    const skippedId = onTurn.body.skipped[0]?.skillId;
    const loadTruncated = await rig.tool('load_skill', { skill_id: skippedId }, owner);
    assert.equal(loadTruncated.found, undefined, '截断提示后仍可显式 load');
    assert.equal(loadTruncated.allowedTools?.length ?? 0, 0, '返回不带执行指令升权（allowedTools 空）');
    const illegalMode = await catalogRequest('/activation', { mode: 'bogus' });
    assert.equal(illegalMode.status >= 400, true, '非法注入模式具名报错');
    assert.match(illegalMode.body?.message ?? JSON.stringify(illegalMode.body), /非法注入模式/, '非法模式报错文案');
    const pathLoad = await rig.tool('load_skill', { skill_id: 'D:\\no\\such\\path' }, owner);
    assert.equal(pathLoad.found, false, '路径当 skill 名拒绝（found:false 不猜）');
    ok('预期4b 停用/dry/off/on 三态+截断可load+非法具名');

    // ---- 预期 5：重命名只改 title；导出 ZIP 回读一致；卸载后隔离根回导可用 ----
    const renamed = await skillsRequest('/rename', { name: 'alpha-demo', title: '甲示范技能' });
    assert.equal(renamed.body.skill.title, '甲示范技能', '重命名生效');
    const manifestAfterRename = JSON.parse(readFileSync(join(skillsDir, 'alpha-demo', 'manifest.json'), 'utf8'));
    assert.equal(manifestAfterRename.name, 'alpha-demo', 'manifest name 不动');
    assert.equal(existsSync(join(skillsDir, 'alpha-demo')), true, '目录名不动');
    assert.equal((await catalogRequest('/list')).body.skills.some(s => s.id === 'alpha-demo'), true, '引用（catalog id）不变');
    const exported = await skillsRequest('/export', { name: 'alpha-demo' });
    assert.equal(exported.status, 200, '导出成功');
    const exportedBytes = Buffer.from(exported.body.zip, 'base64');
    const roundTrip = readZipEntries(exportedBytes);
    assert.deepEqual(roundTrip.length, exported.body.fileCount, '导出 ZIP 回读文件数与登记一致');
    const exportedSkill = roundTrip.find(e => e.name === 'SKILL.md');
    assert.equal(exportedSkill.data.equals(readFileSync(join(skillsDir, 'alpha-demo', 'SKILL.md'))), true, '导出条目字节与安装包一致');
    assert.equal(roundTrip.some(e => e.name.includes('node_modules') || e.name.includes('__MACOSX')), false, '导出不含排除目录');
    const exportZipPath = zipAt('alpha-export.zip', exportedBytes);
    const uninstallAlpha = await skillsRequest('/uninstall', { name: 'alpha-demo' });
    assert.equal(uninstallAlpha.status, 200, '卸载成功');
    // refresh_skills 既有契约：「installing or modifying skills manually」后重扫。
    await catalogRequest('/refresh');
    assert.equal((await rig.tool('load_skill', { skill_id: 'alpha-demo' }, owner)).found, false, '卸载后 load_skill 找不到');
    const reimport = await skillsRequest('/import', { path: exportZipPath });
    assert.equal(reimport.status, 200, '隔离根回导成功');
    await catalogRequest('/refresh');
    const backSkill = await skillsRequest('/skill?name=alpha-demo');
    assert.equal(backSkill.body.skill.contentHash, exported.body.contentHash, '回导后字节一致（contentHash 相同）');
    ok('预期5 重命名只改title+导出回读一致+回导可用');

    // ---- K0279：legacy 包安装生成显式 triggers 的 skill.json；已带清单的包一字节不改 ----
    const legacyInstall = await catalogRequest('/install', { source_path: legacyDir });
    assert.equal(legacyInstall.status, 200, 'legacy 目录包安装成功');
    const legacyManifest = JSON.parse(readFileSync(join(userRoot, 'legacy-demo', 'skill.json'), 'utf8'));
    assert.deepEqual([legacyManifest.id, legacyManifest.entry, legacyManifest.version, legacyManifest.triggers.commands], ['legacy-demo', 'SKILL.md', 'legacy', ['/legacy-demo']], 'legacy skill.json 生成（保 frontmatter id、显式命令 triggers）');
    assert.equal((await rig.tool('load_skill', { skill_id: 'legacy-demo' }, owner)).found, undefined, 'legacy 包装后按 id 可调用');
    const manifestInstall = await catalogRequest('/install', { source_path: manifestDir });
    assert.equal(manifestInstall.status, 200, '自带清单包装成功');
    assert.equal(readFileSync(join(userRoot, 'manifest-demo', 'skill.json'), 'utf8'), `${manifestJson}\n`, '已带 skill.json 的包一个字节不改');
    assert.equal((await rig.tool('load_skill', { skill_id: 'manifest-demo' }, owner)).found, undefined, '自带清单 id 可调用');
    ok('K0279 legacy 清单生成/既有清单不改');

    // ---- 预期 7：卸载→restore 恢复；重启后隐藏/停用/授权/标题持久 ----
    const uninstallScripted = await skillsRequest('/uninstall', { name: 'scripted-demo' });
    assert.equal(uninstallScripted.status, 200, 'scripted 卸载成功');
    const restoreScripted = await skillsRequest('/restore', { token: uninstallScripted.body.token });
    assert.equal(restoreScripted.status, 200, 'restore token 恢复成功');
    assert.equal((await rig.tool('load_skill', { skill_id: 'scripted-demo' }, owner)).found, undefined, '恢复后立即可 load');
    // 持久性夹具：隐藏 scripted、停用 legacy、改标题、授权 scripted
    await skillsRequest('/hidden', { name: 'scripted-demo', hidden: true });
    await catalogRequest('/activation', { id: 'legacy-demo', enabled: false });
    await skillsRequest('/rename', { name: 'scripted-demo', title: '授权示范乙' });
    await skillsRequest('/authorize', { name: 'scripted-demo', scriptsAuthorized: true });
    assert.equal((await skillsRequest('/skill?name=scripted-demo')).body.skill.scriptsAuthorized, true, '重启前授权在效');
    await rig.reopen();
    const listAfterReboot = await catalogRequest('/list');
    assert.equal(listAfterReboot.body.skills.find(s => s.id === 'scripted-demo')?.hidden, true, '重启后隐藏保持');
    assert.equal(listAfterReboot.body.skills.find(s => s.id === 'legacy-demo')?.enabled, false, '重启后停用保持');
    const scriptedAfterReboot = await skillsRequest('/skill?name=scripted-demo');
    assert.equal(scriptedAfterReboot.body.skill.title, '授权示范乙', '重启后标题保持');
    assert.equal(scriptedAfterReboot.body.skill.scriptsAuthorized, true, '重启后授权保持');
    ok('预期7 卸载恢复+重启持久');

    // ---- D008 插件面 + 壳 handler 静态在位 + 负向断言（C002/K0068/A0943）----
    const ipcSource = readFileSync(join(repo, 'shell-source', 'src', 'main', 'ipc.ts'), 'utf8');
    assert.match(ipcSource, /put\('skill:import'[\s\S]*showOpenDialog[\s\S]*技能包[\s\S]*技能目录[\s\S]*showMessageBox[\s\S]*cancelled: true/, '壳 skill:import 薄 handler 在位（对话框/同名确认/取消不改盘）');
    const dirInstallDup = await skillsRequest('/install', { path: dirAlpha });
    assert.equal(dirInstallDup.status, 400, '同名目录重复导入被现面具名拒（不覆原件）');
    const dirInstallOverwrite = await skillsRequest('/install', { path: dirAlpha, overwrite: true });
    assert.equal(dirInstallOverwrite.status, 200, '确认覆盖后目录装成功（旧包入回收站）');
    const clientSource = readFileSync(join(repo, 'plugins', 'dsh-engine', 'skills', 'client-source.js'), 'utf8');
    assert.equal(/OPS_|远程市场|remote market|npx skills/.test(clientSource), false, '面板无 OPS/远端市场入口（C002/K0068 负向）');
    assert.equal(readFileSync(join(repo, 'plugins', 'dsh-engine', 'skills', 'index.js'), 'utf8').includes('safeAssetPath'), false, '未复制 safeAssetPath 字符串前缀挡符号链接的做法');
    const findSkillMd = readFileSync(join(repo, 'packaging', 'assets-src', 'skills', 'find-skills', 'SKILL.md'), 'utf8');
    assert.equal(/外部候选技能只作参考，安装一律走本机导入/.test(findSkillMd), true, 'find-skills 说明行落位');
    assert.equal(/npx skills|bash unzip/.test(findSkillMd), false, 'find-skills 无 npx/bash unzip 远端安装段（A0943）');
    ok('D008 插件面+壳handler静态+负向断言');

    console.log(`P12-W01 断言通过 ${passed} 组`);
  } finally {
    await rig.close();
    rmSync(box, { recursive: true, force: true });
    for (const [k, v] of savedEnv) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});
