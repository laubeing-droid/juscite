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

// ---------------------------------------------------------------------------
// P12-W02 Mike 工作流资产工具链：canonical 指令再生器（幂等/坏件具名/Notes 保留/
// workflow-schema 同脚本）、Mike 元数据导入边界（三同/semver/availability/破坏性改名）、
// DOCX 引用↔资产双向对账与 ZIP 最低结构检查、母本中立性 lint、pack 入库。
// （隔离 rig 树 + 合成夹具；只用编造文字，不用真实模型。）
// ---------------------------------------------------------------------------
section('P12-W02', 'Mike 工具链：canonical 再生幂等+坏件具名+DOCX 对账+lint+Mike 导入边界', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync, copyFileSync } = await import('node:fs');
  const { join, dirname, resolve, delimiter } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { writeZipEntries } = await import('../plugins/dsh-engine/skills/zipWrite.mjs');

  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const SCHEMA_DIR = join(repo, 'packaging', 'scripts', 'workflow-schema');
  const workflow-schema = '<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/mike/20261206_克隆/workflow-schema-workflows';
  const boxOf = (name) => mkdtempSync(join(repo, 'probes/out', 'p12w02-' + name));
  const py = (...args) => spawnSync('py', ['-X', 'utf8', ...args], { encoding: 'utf8' });
  const gitDiffNames = () => spawnSync('git', ['diff', '--name-only', '--', 'packaging/assets-src/skills'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
  const canonicalBlockOf = (mdText) => /```markdown\r?\n([\s\S]*?)\r?\n```/.exec(mdText)[1];
  const CANONICAL_MD = readFileSync(join(SCHEMA_DIR, 'tabular-review-instructions.md'), 'utf8');
  const CANONICAL = canonicalBlockOf(CANONICAL_MD);
  const CANONICAL_HASH_LINE = CANONICAL.split('\n').find((l) => l.includes('Keep cell outputs concise'));
  let passed = 0;
  const ok = (label) => { passed += 1; console.log('  ok ' + label); };

  // 合成 tabular SKILL.md（frontmatter 提及 table-columns；正文含中文与反斜线路径；
  // 旧 Instructions 与 canonical 不同——首跑必须实际再生）。
  const tabularMd = (slug, display, notes) => [
    '---',
    `name: "${slug}"`,
    `description: "Use this workflow to review uploaded documents and extract structured information into the tabular review columns defined in table-columns.yaml.（合成夹具 ${slug}）"`,
    'license: "MIT"',
    'metadata:',
    '  version: "1.0.0"',
    '  author: "Fixture Author"',
    '  language: "Chinese"',
    `  mike-display-name: "${display}"`,
    '  mike-type: "tabular"',
    '  mike-availability: "add-on"',
    '  practice: "Fixture Practice"',
    '  jurisdictions: "Fixture"',
    '---',
    '',
    `# ${slug}`,
    '',
    '## Purpose',
    '',
    '按列核对上传文件并抽取结构化信息（合成夹具）。',
    '',
    '## Instructions',
    '',
    `- （旧版指令行一）${slug} 专用旧指令。`,
    `D:\\案例\\模板\\${slug}.xlsx 路径示例（反斜线保留断言锚点甲）。`,
    '',
    '## Notes',
    '',
    notes,
    '',
    '## 输出说明',
    '',
    '导出目录示例 D:\\案例\\输出\\，含中文文件名 模板A.xlsx。（反斜线保留断言锚点乙）',
    '',
  ].join('\n');

  // ---- 1. 再生器：首跑再生三件 → 第二遍 0 diff → 坏件具名 → 改 canonical 全同步且 Notes 保留 ----
  const genBox = boxOf('gen');
  try {
    mkdirSync(join(genBox, 'packaging', 'scripts', 'workflow-schema'), { recursive: true });
    mkdirSync(join(genBox, 'packaging', 'assets-src', 'skills', 'packs', 'demo-pack'), { recursive: true });
    copyFileSync(join(SCHEMA_DIR, 'generate-tabular-skills.py'), join(genBox, 'packaging', 'scripts', 'workflow-schema', 'generate-tabular-skills.py'));
    copyFileSync(join(SCHEMA_DIR, 'tabular-review-instructions.md'), join(genBox, 'packaging', 'scripts', 'workflow-schema', 'tabular-review-instructions.md'));
    copyFileSync(join(SCHEMA_DIR, 'LICENSE.txt'), join(genBox, 'packaging', 'scripts', 'workflow-schema', 'LICENSE.txt'));
    const assets = join(genBox, 'packaging', 'assets-src', 'skills');
    const fixturePaths = [
      join(assets, 'alpha-tabular-review', 'SKILL.md'),
      join(assets, 'beta-tabular-review', 'SKILL.md'),
      join(assets, 'packs', 'demo-pack', 'tabular-member', 'SKILL.md'),
    ];
    for (const p of fixturePaths) mkdirSync(dirname(p), { recursive: true });
    writeFileSync(fixturePaths[0], tabularMd('alpha-tabular-review', 'Alpha Tabular Review', 'α 独有备注段：只核对甲类文件。'), 'utf8');
    writeFileSync(fixturePaths[1], tabularMd('beta-tabular-review', 'Beta Tabular Review', 'β 独有备注段：乙类文件需二次复核。'), 'utf8');
    writeFileSync(fixturePaths[2], tabularMd('tabular-member', 'Tabular Pack Member', 'γ pack 成员独有备注段。'), 'utf8');

    const genScript = join(genBox, 'packaging', 'scripts', 'workflow-schema', 'generate-tabular-skills.py');
    const run1 = py(genScript);
    assert.equal(run1.status, 0, `再生首跑退出 0（stderr=${run1.stderr}）`);
    assert.match(run1.stdout, /Generated canonical instructions for 3 tabular skills/, '普通 2 件 + packs/ 内 1 件全部命中再生');
    const afterRun1 = fixturePaths.map((p) => readFileSync(p, 'utf8'));
    const notesMarks = ['α 独有备注段', 'β 独有备注段', 'γ pack 成员独有备注段'];
    for (const [i, content] of afterRun1.entries()) {
      assert.ok(content.includes(CANONICAL), `件${i} Instructions 与 canonical 一致`);
      assert.equal(content.includes('旧版指令行一'), false, `件${i} 旧指令被替换`);
      assert.ok(content.includes(notesMarks[i]), `件${i} 独有 Notes 段保留`);
      assert.ok(content.includes('D:\\案例\\输出\\') && content.includes('模板A.xlsx'), `件${i} 中文与反斜线路径逐字节保留`);
    }

    const run2 = py(genScript);
    assert.equal(run2.status, 0, '再生第二遍退出 0');
    const afterRun2 = fixturePaths.map((p) => readFileSync(p, 'utf8'));
    assert.deepEqual(afterRun2, afterRun1, '第二遍 0 diff（幂等）');

    const brokenPath = join(assets, 'gamma-tabular-review', 'SKILL.md');
    mkdirSync(dirname(brokenPath), { recursive: true });
    writeFileSync(brokenPath, tabularMd('gamma-tabular-review', 'Gamma Tabular Review', 'γ 坏件').replace('## Instructions', '## 指令'), 'utf8');
    const runBroken = py(genScript);
    assert.equal(runBroken.status, 1, '坏 Instructions 件使再生器非零退出');
    assert.ok(runBroken.stderr.includes('Instructions section not found:'), '具名报 Instructions section not found');
    assert.ok(runBroken.stderr.includes(brokenPath), '报错点名坏件路径');
    assert.deepEqual(fixturePaths.map((p) => readFileSync(p, 'utf8')), afterRun1, '坏件不产生任何写入（其余文件不被动）');
    rmSync(dirname(brokenPath), { recursive: true, force: true });

    const edited = CANONICAL_MD.replace(CANONICAL_HASH_LINE, CANONICAL_HASH_LINE + '（rig 变体）');
    assert.notEqual(edited, CANONICAL_MD, 'canonical 编辑生效');
    writeFileSync(join(genBox, 'packaging', 'scripts', 'workflow-schema', 'tabular-review-instructions.md'), edited, 'utf8');
    const run3 = py(genScript);
    assert.equal(run3.status, 0, '改 canonical 后再生退出 0');
    for (const [i, p] of fixturePaths.entries()) {
      const content = readFileSync(p, 'utf8');
      assert.ok(content.includes('（rig 变体）'), `改 canonical 后件${i} 与新真源一致`);
      assert.ok(content.includes(notesMarks[i]), `改 canonical 后件${i} 独有 Notes 段仍保留`);
    }
    ok('再生器 首跑3件/第二遍0diff/坏件具名不写/改canonical全同步Notes保留');

    // ---- G028：同一再生器脚本服务 workflow-schema 母本对照树（不复制第二份生成器）----
    assert.equal(existsSync(join(repo, 'plugins', 'dsh-engine', 'skills', 'upstream', 'workflow-schema-workflows', 'workflow-schema', 'generate-tabular-skills.py')), false, 'upstream 不存在第二份生成器');
    const gcBox = boxOf('gc');
    try {
      mkdirSync(join(gcBox, 'packaging', 'scripts', 'workflow-schema'), { recursive: true });
      mkdirSync(join(gcBox, 'packaging', 'assets-src', 'skills', 'packs', 'gc-pack', 'commercial-agreement-tabular-review'), { recursive: true });
      copyFileSync(join(SCHEMA_DIR, 'generate-tabular-skills.py'), join(gcBox, 'packaging', 'scripts', 'workflow-schema', 'generate-tabular-skills.py'));
      copyFileSync(join(workflow-schema, 'workflow-schema', 'tabular-review-instructions.md'), join(gcBox, 'packaging', 'scripts', 'workflow-schema', 'tabular-review-instructions.md'));
      const gcOriginal = readFileSync(join(workflow-schema, 'tabular-review-workflows', 'commercial-agreement-tabular-review', 'SKILL.md'), 'utf8');
      const gcFixture = gcOriginal.replace(CANONICAL, '## Instructions\n\n- GC 旧指令标记行。\n') + '\n## Notes\n\nGC 母本独有备注段，再生后必须保留。\n';
      writeFileSync(join(gcBox, 'packaging', 'assets-src', 'skills', 'packs', 'gc-pack', 'commercial-agreement-tabular-review', 'SKILL.md'), gcFixture, 'utf8');
      const gcRun = py(join(gcBox, 'packaging', 'scripts', 'workflow-schema', 'generate-tabular-skills.py'));
      assert.equal(gcRun.status, 0, `workflow-schema 对照树同脚本再生退出 0（stderr=${gcRun.stderr}）`);
      const gcAfter = readFileSync(join(gcBox, 'packaging', 'assets-src', 'skills', 'packs', 'gc-pack', 'commercial-agreement-tabular-review', 'SKILL.md'), 'utf8');
      assert.ok(gcAfter.includes(CANONICAL) && !gcAfter.includes('GC 旧指令标记行'), 'workflow-schema 技能 Instructions 再生回 canonical');
      assert.ok(gcAfter.includes('GC 母本独有备注段'), 'workflow-schema 技能独特 Notes 段保留');
    } finally { rmSync(gcBox, { recursive: true, force: true }); }
    ok('G028 同一脚本服务 workflow-schema 对照树 + 无第二份生成器');
  } finally { rmSync(genBox, { recursive: true, force: true }); }

  // ---- 2. 母本中立性 lint：6 条 regex 各命中并回文件/行号/规则名；谈论品牌不误命中；同脚本跑 workflow-schema 对照树 ----
  const lintBox = boxOf('lint');
  try {
    mkdirSync(join(lintBox, 'packaging', 'scripts', 'workflow-schema'), { recursive: true });
    mkdirSync(join(lintBox, 'packaging', 'assets-src', 'skills', 'packs', 'lint-pack', 'hit-member'), { recursive: true });
    mkdirSync(join(lintBox, 'packaging', 'assets-src', 'skills', 'packs', 'lint-pack', 'clean-member'), { recursive: true });
    copyFileSync(join(SCHEMA_DIR, 'validate-workflow-assets.py'), join(lintBox, 'packaging', 'scripts', 'workflow-schema', 'validate-workflow-assets.py'));
    writeFileSync(join(lintBox, 'packaging', 'assets-src', 'skills', 'packs', 'lint-pack', 'hit-member', 'SKILL.md'), [
      '---',
      'name: "hit-member"',
      'description: "lint 命中夹具（合成）"',
      '---',
      '',
      '# hit member',
      '',
      '一、运行 generate_docx 工具生成文书。',
      '二、输出按 section object 结构组织。',
      '三、表格按 table field 填列。',
      '四、结果 according to the host system 调整。',
      '五、可用 claude code 命令行执行。',
      '',
      '```bash',
      'echo hi',
      '```',
      '',
    ].join('\n'), 'utf8');
    writeFileSync(join(lintBox, 'packaging', 'assets-src', 'skills', 'packs', 'lint-pack', 'clean-member', 'SKILL.md'), [
      '---',
      'name: "clean-member"',
      'description: "clean 夹具（合成）：普通谈论 AI 品牌与引用内容不命中"',
      '---',
      '',
      '# clean member',
      '',
      '本方法引用了 Claude 的官方说明与 GPT 论文（见 https://claude.ai/claude-4 ）。',
      '方法正文保持宿主中立，不依赖任何具名宿主工具。',
      '',
    ].join('\n'), 'utf8');
    const lintRun = py(join(lintBox, 'packaging', 'scripts', 'workflow-schema', 'validate-workflow-assets.py'));
    assert.equal(lintRun.status, 1, 'lint 命中时非零退出');
    const hits = lintRun.stderr.trim().split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
    const ruleNames = [...new Set(hits.map((h) => h['规则名']))].sort();
    assert.deepEqual(ruleNames, [
      'CLI command block',
      'harness-specific command',
      'host-system-specific output instruction',
      'named generate_docx tool',
      'section-object implementation detail',
      'table-field implementation detail',
    ].sort(), '6 条规则名各命中一次');
    assert.ok(hits.every((h) => h['文件'].includes('hit-member')), '命中全部落在 hit-member 文件');
    assert.ok(hits.every((h) => !h['文件'].includes('clean-member')), 'clean-member（谈论品牌/引用）0 命中');
    assert.ok(hits.every((h) => Number.isInteger(h['行号']) && h['行号'] > 0), '命中回具体行号');
    const gcLint = py(join(SCHEMA_DIR, 'validate-workflow-assets.py'), '--mike-root', workflow-schema);
    assert.equal(gcLint.status, 0, `同脚本跑 workflow-schema 母本对照树 0 命中（stderr=${gcLint.stderr}）`);
    ok('lint 6 规则具名命中/品牌不误伤/workflow-schema 对照树通过');
  } finally { rmSync(lintBox, { recursive: true, force: true }); }

  // ---- 3. DOCX 双向对账 + ZIP 最低结构检查：坏件（缺 [Content_Types].xml）具名拦截并注明不代表 Word 可打开；合法中文模板通过 ----
  const valBox = boxOf('val');
  try {
    mkdirSync(join(valBox, 'packaging', 'scripts', 'workflow-schema'), { recursive: true });
    mkdirSync(join(valBox, 'packaging', 'assets-src', 'skills', 'docx-bad', 'assets'), { recursive: true });
    mkdirSync(join(valBox, 'packaging', 'assets-src', 'skills', 'docx-good', 'assets'), { recursive: true });
    copyFileSync(join(SCHEMA_DIR, 'workflow_validation.py'), join(valBox, 'packaging', 'scripts', 'workflow-schema', 'workflow_validation.py'));
    const minimalDocx = writeZipEntries([
      { relative: '[Content_Types].xml', data: Buffer.from('<Types/>', 'utf8') },
      { relative: 'word/document.xml', data: Buffer.from('<document/>', 'utf8') },
    ]);
    const incompleteDocx = writeZipEntries([{ relative: 'word/document.xml', data: Buffer.from('<document/>', 'utf8') }]);
    writeFileSync(join(valBox, 'packaging', 'assets-src', 'skills', 'docx-bad', 'SKILL.md'), '---\nname: docx-bad\ndescription: 坏 DOCX 夹具（合成）\n---\n\n模板见 `assets/坏件模板.docx`。\n', 'utf8');
    writeFileSync(join(valBox, 'packaging', 'assets-src', 'skills', 'docx-bad', 'assets', '坏件模板.docx'), incompleteDocx);
    writeFileSync(join(valBox, 'packaging', 'assets-src', 'skills', 'docx-good', 'SKILL.md'), '---\nname: docx-good\ndescription: 合法中文模板夹具（合成）\n---\n\n模板见 `assets/模板 汉字.docx`。\n', 'utf8');
    writeFileSync(join(valBox, 'packaging', 'assets-src', 'skills', 'docx-good', 'assets', '模板 汉字.docx'), minimalDocx);
    const valScript = join(valBox, 'packaging', 'scripts', 'workflow-schema', 'workflow_validation.py');
    const badRun = py(valScript);
    assert.equal(badRun.status, 1, '坏 DOCX 夹具被最低结构检查拦下');
    assert.ok(badRun.stderr.includes('missing required package member(s): [Content_Types].xml'), '具名报缺失成员');
    assert.ok(badRun.stderr.includes('（仅结构检查，不代表 Word 可打开）'), '检查结果文案注明不代表 Word 可打开');
    rmSync(join(valBox, 'packaging', 'assets-src', 'skills', 'docx-bad'), { recursive: true, force: true });
    const goodRun = py(valScript);
    assert.equal(goodRun.status, 0, `合法中文模板夹具对账通过（stderr=${goodRun.stderr}）`);
    const seven = py(join(SCHEMA_DIR, 'test_workflow_validation.py'));
    assert.equal(seven.status, 0, '原 7 个 workflow_validation 测试全过');
    assert.match(seven.stderr + seven.stdout, /OK/, 'unittest OK');
    ok('DOCX 坏件具名拦截+文案边界+中文模板通过+原7测试');
  } finally { rmSync(valBox, { recursive: true, force: true }); }

  // ---- 4. Mike 元数据导入边界（隔离根 HTTP 面）：普通包兼容/坏件逐项具名拒绝/合法包 manifest 透传/破坏性改名守卫 ----
  const envKeys = ['JUSCITE_SKILLS_DIR', 'JUSCITE_SKILL_MARKET', 'JUSCITE_SKILL_TRASH', 'JUSCITE_USER_SKILL_ROOT', 'JUSCITE_SKILL_ROOTS'];
  const savedEnv = new Map(envKeys.map((k) => [k, process.env[k]]));
  const mikeBox = boxOf('mike');
  const skillsDir = join(mikeBox, 'skills'), marketDir = join(mikeBox, 'skill-market'), trashDir = join(mikeBox, 'skill-trash');
  const userRoot = join(mikeBox, 'user-skills'), rootsDir = join(mikeBox, 'roots');
  for (const dir of [skillsDir, marketDir, trashDir, userRoot, rootsDir]) mkdirSync(dir, { recursive: true });
  Object.assign(process.env, {
    JUSCITE_SKILLS_DIR: skillsDir,
    JUSCITE_SKILL_MARKET: marketDir,
    JUSCITE_SKILL_TRASH: trashDir,
    JUSCITE_USER_SKILL_ROOT: userRoot,
    JUSCITE_SKILL_ROOTS: `${rootsDir}${delimiter}${skillsDir}`,
  });

  const mikeMeta = (overrides = {}) => {
    const base = {
      version: '"1.1.0"',
      author: '"Fixture Author"',
      language: '"Chinese"',
      'mike-display-name': '"PLACEHOLDER"',
      'mike-type': '"assistant"',
      'mike-availability': '"add-on"',
      practice: '"Fixture Practice"',
      jurisdictions: '"Fixture"',
      ...overrides,
    };
    return Object.entries(base).map(([k, v]) => `  ${k}: ${v}`);
  };
  const mikeMd = (name, display, description, metaLines) => [
    '---',
    `name: "${name}"`,
    `description: "${description}（合成 Mike 夹具，含中文描述与 Ünïcode）"`,
    'license: "MIT"',
    'metadata:',
    ...metaLines.map((l) => l.replace('mike-display-name: "PLACEHOLDER"', `mike-display-name: "${display}"`)),
    '---',
    '',
    `# ${name}`,
    '',
    '按步骤核对该事项（合成正文）。',
    '',
  ].join('\n');
  const dirFixture = (dir, text) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'SKILL.md'), text, 'utf8'); return dir; };
  const fixDir = join(mikeBox, 'fixtures');
  const goodMikeDir = dirFixture(join(fixDir, 'good-mike-demo'), mikeMd('good-mike-demo', 'Good Mike Demo', '合法 Mike 包', mikeMeta()));
  const badIdentityDir = dirFixture(join(fixDir, 'identity-demo'), mikeMd('demo-review', 'Demo Re View', '三同不一致坏包', mikeMeta()));
  const badVersionNumDir = dirFixture(join(fixDir, 'version-demo'), mikeMd('version-demo', 'Version Demo', '数字 version 坏包', mikeMeta({ version: '1.2' })));
  const badVersion12Dir = dirFixture(join(fixDir, 'version12-demo'), mikeMd('version12-demo', 'Version12 Demo', '非 semver 字符串坏包', mikeMeta({ version: '"1.2"' })));
  const badMetaNumDir = dirFixture(join(fixDir, 'metanum-demo'), mikeMd('metanum-demo', 'Metanum Demo', 'metadata 数字字段坏包', mikeMeta({ practice: '2024' })));
  const badTypeDir = dirFixture(join(fixDir, 'type-demo'), mikeMd('type-demo', 'Type Demo', 'type 错目录坏包', mikeMeta().map((l) => l.replace('mike-type: "assistant"', 'mike-type: "tabular"'))));
  const systemDir = dirFixture(join(fixDir, 'system-demo'), mikeMd('system-demo', 'System Demo', 'system 原件坏包', mikeMeta().map((l) => l.replace('mike-availability: "add-on"', 'mike-availability: "system"'))));
  const packSystemDir = dirFixture(join(fixDir, 'pack-force', 'pack-demo-pack', 'member-demo'), mikeMd('member-demo', 'Member Demo', 'pack 成员标 system 坏包', mikeMeta().map((l) => l.replace('mike-availability: "add-on"', 'mike-availability: "system"'))));
  const renamedDir = dirFixture(join(fixDir, 'renamed-demo'), mikeMd('renamed-demo', 'Good Mike Demo', '破坏性改名坏包（同身份新 slug 无 alias）', mikeMeta({ version: '"1.0.0"' })));
  const aliasDir = dirFixture(join(fixDir, 'alias-demo'), mikeMd('alias-demo', 'Good Mike Demo', '带显式 alias 的改名包', [...mikeMeta({ version: '"1.0.0"' }), '  alias: "good-mike-demo"']));
  const zipAt = (name, buffer) => { const p = join(mikeBox, name); writeFileSync(p, buffer); return p; };
  const goodMikeZip = zipAt('good-mike-zip.zip', writeZipEntries([{ relative: 'SKILL.md', data: Buffer.from(mikeMd('good-mike-zip-demo', 'Good Mike Zip Demo', '合法 Mike ZIP 包', mikeMeta()), 'utf8') }]));
  const badMetaZip = zipAt('bad-meta.zip', writeZipEntries([{ relative: 'SKILL.md', data: Buffer.from(mikeMd('bad-meta-demo', 'Bad Meta Demo', 'metadata 数字字段坏 ZIP', mikeMeta({ practice: '2024' })), 'utf8') }]));
  const plainZip = zipAt('plain.zip', writeZipEntries([{ relative: 'SKILL.md', data: Buffer.from('---\nname: plain-demo\ndescription: 普通 DSH 包（无 Mike metadata）\nversion: 1\n---\n\n普通正文。\n', 'utf8') }]));
  const chineseDocx = writeZipEntries([
    { relative: '[Content_Types].xml', data: Buffer.from('<Types/>', 'utf8') },
    { relative: 'word/document.xml', data: Buffer.from('<document/>', 'utf8') },
  ]);
  const chineseAssetZip = zipAt('chinese-asset.zip', writeZipEntries([
    { relative: 'SKILL.md', data: Buffer.from('---\nname: chinese-asset-demo\ndescription: 中文模板资产包（合成）\nversion: 1\n---\n\n模板见 `assets/模板 汉字.docx`。\n', 'utf8') },
    { relative: 'assets/模板 汉字.docx', data: chineseDocx },
  ]));

  const rig = await absorbRig({ plugins: ['skills'] });
  const skillsRequest = (path, body) => rig.request(path, body, 'skills');
  const catalogRequest = (path, body) => rig.request(path, body, 'skills-catalog');
  try {
    // 普通包（无 Mike metadata）先装：兼容面基线。
    const plainInstall = await skillsRequest('/import', { path: plainZip });
    assert.equal(plainInstall.status, 200, '普通 DSH 包导入成功（兼容放行）');
    const plainManifest = JSON.parse(readFileSync(join(skillsDir, 'plain-demo', 'manifest.json'), 'utf8'));
    assert.equal('source_version' in plainManifest, false, '普通包 manifest 不造 source_version');
    assert.equal('availability' in plainManifest, false, '普通包 manifest 不造 availability');
    const plainDetail = await skillsRequest('/skill?name=plain-demo');
    assert.equal(plainDetail.body.skill.sourceVersion, undefined, '普通包详情无 sourceVersion 字段');
    assert.equal(plainDetail.body.skill.availability, undefined, '普通包详情无 availability 字段');
    ok('普通包无 Mike metadata 全行为不变（兼容不误伤）');

    // 坏件逐项具名拒绝（错误含字段名与来源文件），且无半安装。
    const before = readdirSync(skillsDir).filter((n) => !n.startsWith('.')).sort();
    for (const [dir, field, reasonPattern] of [
      [badIdentityDir, 'mike-display-name', /slug 化后与 name 不一致/],
      [badVersionNumDir, 'metadata.version', /必须为字符串，得到 number/],
      [badVersion12Dir, 'version', /必须是语义版本字符串/],
      [badMetaNumDir, 'metadata.practice', /必须为字符串，得到 number/],
      [badTypeDir, 'mike-type', /与所在目录类型不一致：目录判定 assistant，声明 tabular/],
      [systemDir, 'mike-availability', /system 原件只读，拒绝导入/],
    ]) {
      const bad = await skillsRequest('/install', { path: dir });
      assert.equal(bad.status, 400, `${field} 坏包被拒 → ${bad.body?.error}`);
      assert.ok(bad.body.error.includes('Mike 元数据校验失败：' + field), `${field} 具名拒绝 → ${bad.body.error}`);
      assert.match(bad.body.error, reasonPattern, `${field} 拒绝原因文案 → ${bad.body.error}`);
      // 错误含来源段（「来源 」标记；HTTP 面按 runtime/src/server/router.ts 既有
      // 设计把绝对路径掩码为 [内部路径]，字段名+原因+来源三段齐全即满足验收）。
      assert.ok(bad.body.error.includes('来源 '), `${field} 错误含来源段 → ${bad.body.error}`);
    }
    const badZip = await skillsRequest('/import', { path: badMetaZip });
    assert.equal(badZip.status, 400, '坏 Mike ZIP 被拒');
    assert.ok(badZip.body.error.includes('Mike 元数据校验失败：metadata.practice'), 'ZIP 分支同一校验具名拒绝');
    assert.deepEqual(readdirSync(skillsDir).filter((n) => !n.startsWith('.')).sort(), before, '全部坏件拒绝后无半安装目录');
    ok('坏 Mike 包逐项具名拒绝（三同/数字version/1.2/数字metadata/type错目录/system）+ZIP 分支');

    // 合法包：目录与 ZIP 两分支装成功，manifest 保 semver 原串与 availability；详情与目录摘要可见。
    const goodInstall = await skillsRequest('/install', { path: goodMikeDir });
    assert.equal(goodInstall.status, 200, '合法 Mike 包目录导入成功');
    const goodManifest = JSON.parse(readFileSync(join(skillsDir, 'good-mike-demo', 'manifest.json'), 'utf8'));
    assert.equal(goodManifest.source_version, '1.1.0', 'manifest source_version 保 semver 原串');
    assert.equal(typeof goodManifest.source_version, 'string', 'source_version 不被 Number 化');
    assert.equal(goodManifest.availability, 'add-on', 'manifest availability 透传');
    assert.equal(goodManifest.version, 1, '既有整数 installation revision 与 source_version 分列');
    const goodDetail = await skillsRequest('/skill?name=good-mike-demo');
    assert.equal(goodDetail.body.skill.sourceVersion, '1.1.0', '详情接口可见 sourceVersion');
    assert.equal(goodDetail.body.skill.availability, 'add-on', '详情接口可见 availability');
    await catalogRequest('/refresh');
    const goodRow = (await catalogRequest('/list')).body.skills.find((s) => s.id === 'good-mike-demo');
    assert.equal(goodRow?.sourceVersion, '1.1.0', '目录摘要 summaryOf 透传 sourceVersion');
    assert.equal(goodRow?.availability, 'add-on', '目录摘要 summaryOf 透传 availability');
    const zipInstall = await skillsRequest('/import', { path: goodMikeZip });
    assert.equal(zipInstall.status, 200, '合法 Mike ZIP 导入成功');
    const zipManifest = JSON.parse(readFileSync(join(skillsDir, 'good-mike-zip-demo', 'manifest.json'), 'utf8'));
    assert.equal(zipManifest.source_version, '1.1.0', 'ZIP 分支 manifest 同样透传');
    assert.equal(zipManifest.availability, 'add-on', 'ZIP 分支 availability 透传');
    // 同身份改名守卫（good-mike-demo 已装后）：pack system / 无 alias 改名 / 带 alias 改名。
    const packSystem = await skillsRequest('/install', { path: packSystemDir });
    assert.equal(packSystem.status, 400, 'pack 成员标 system 被拒');
    assert.ok(packSystem.body.error.includes('Mike 元数据校验失败：mike-availability'), 'pack 成员 availability 具名拒绝');
    const renamed = await skillsRequest('/install', { path: renamedDir });
    assert.equal(renamed.status, 400, '破坏性改名（同身份无 alias）被拒');
    assert.match(renamed.body.error, /同身份已装为 good-mike-demo/, '改名守卫点名已装 slug');
    assert.match(renamed.body.error, /alias/, '拒绝文案要求显式 alias');
    const aliasInstall = await skillsRequest('/install', { path: aliasDir });
    assert.equal(aliasInstall.status, 200, '带显式 alias 的改名包放行');
    ok('合法包导入 manifest 保原串+详情/摘要可见+ZIP 透传+pack system 拒+改名守卫/alias 放行');

    // 中文模板资产：staging 原字节复制、引用可解析（对账通过）。
    const chineseInstall = await skillsRequest('/import', { path: chineseAssetZip });
    assert.equal(chineseInstall.status, 200, '中文文件名模板包导入成功');
    const installedAsset = readFileSync(join(skillsDir, 'chinese-asset-demo', 'assets', '模板 汉字.docx'));
    assert.equal(installedAsset.equals(chineseDocx), true, '中文模板 assets 随 staging 原字节复制');
    const valBox2 = boxOf('val2');
    try {
      mkdirSync(join(valBox2, 'packaging', 'scripts', 'workflow-schema'), { recursive: true });
      mkdirSync(join(valBox2, 'packaging', 'assets-src', 'skills', 'chinese-asset-demo', 'assets'), { recursive: true });
      copyFileSync(join(SCHEMA_DIR, 'workflow_validation.py'), join(valBox2, 'packaging', 'scripts', 'workflow-schema', 'workflow_validation.py'));
      copyFileSync(join(skillsDir, 'chinese-asset-demo', 'SKILL.md'), join(valBox2, 'packaging', 'assets-src', 'skills', 'chinese-asset-demo', 'SKILL.md'));
      copyFileSync(join(skillsDir, 'chinese-asset-demo', 'assets', '模板 汉字.docx'), join(valBox2, 'packaging', 'assets-src', 'skills', 'chinese-asset-demo', 'assets', '模板 汉字.docx'));
      const reconcile = py(join(valBox2, 'packaging', 'scripts', 'workflow-schema', 'workflow_validation.py'));
      assert.equal(reconcile.status, 0, `已装包引用↔资产双向对账通过（stderr=${reconcile.stderr}）`);
    } finally { rmSync(valBox2, { recursive: true, force: true }); }
    ok('中文模板 assets 原字节复制+引用可解析');

    // 断网：再生/校验/导入构建脚本无网络面（静态负向：无网络库导入与请求调用）。
    for (const script of ['generate-tabular-skills.py', 'workflow_validation.py', 'validate-workflow-assets.py']) {
      const source = readFileSync(join(SCHEMA_DIR, script), 'utf8');
      assert.equal(/urllib\.request|http\.client|import socket|requests\.(get|post)|urlopen\(/.test(source), false, `${script} 无网络请求面`);
    }
    ok('断网：构建/校验脚本无网络请求面');

    await rig.reopen();
    assert.equal((await skillsRequest('/skill?name=good-mike-demo')).body.skill.sourceVersion, '1.1.0', '重启后 manifest 透传仍可见');
  } finally {
    await rig.close();
    rmSync(mikeBox, { recursive: true, force: true });
    for (const [k, v] of savedEnv) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }

  // ---- 5. 真实资产树：再生幂等 0 漂移 + 漂移模拟时 diff 列出具体文件 + gate/透传静态在位 ----
  const realGen = join(SCHEMA_DIR, 'generate-tabular-skills.py');
  const genA = py(realGen);
  assert.equal(genA.status, 0, `真实资产树再生退出 0（stderr=${genA.stderr}）`);
  assert.equal(gitDiffNames(), '', '真实树再生后 git diff（仅 assets-src/skills 范围）为空');
  const canonicalOriginal = readFileSync(join(SCHEMA_DIR, 'tabular-review-instructions.md'), 'utf8');
  try {
    const drifted = canonicalOriginal.replace(CANONICAL_HASH_LINE, CANONICAL_HASH_LINE + '（漂移模拟）');
    assert.notEqual(drifted, canonicalOriginal, '漂移模拟编辑生效');
    writeFileSync(join(SCHEMA_DIR, 'tabular-review-instructions.md'), drifted, 'utf8');
    const genB = py(realGen);
    assert.equal(genB.status, 0, '漂移模拟后再生退出 0');
    const diffList = gitDiffNames();
    assert.ok(diffList.includes('commercial-agreement-tabular-review/SKILL.md'), 'gate 第二遍 diff 检查失败时列出具体文件（漂移检出）');
  } finally {
    writeFileSync(join(SCHEMA_DIR, 'tabular-review-instructions.md'), canonicalOriginal, 'utf8');
    assert.equal(py(realGen).status, 0, '恢复 canonical 后再生退出 0');
  }
  assert.equal(gitDiffNames(), '', '恢复后真实树回到 0 漂移');
  const gateSource = readFileSync(join(repo, 'tools', 'gate.ps1'), 'utf8');
  assert.ok(gateSource.includes('generate-tabular-skills.py') && gateSource.includes('workflow_validation.py') && gateSource.includes('validate-workflow-assets.py'), 'gate assets 步骤三命令在位');
  assert.ok(gateSource.includes('git diff --quiet -- packaging/assets-src/skills'), 'gate 漂移检查仅限 assets-src/skills 范围');
  const pkgSource = readFileSync(join(repo, 'plugins', 'dsh-engine', 'skills', 'package.json'), 'utf8');
  assert.ok(pkgSource.includes('"zipWrite.mjs"') && pkgSource.includes('"vendor/"'), 'package.json files 面在位');
  const vendoredYaml = JSON.parse(readFileSync(join(repo, 'plugins', 'dsh-engine', 'skills', 'vendor', 'js-yaml', 'package.json'), 'utf8'));
  assert.equal(vendoredYaml.version, '4.1.0', 'vendored js-yaml 版本 4.1.0（vendor 一支，版本真源在 vendor 包）');
  const indexSource = readFileSync(join(repo, 'plugins', 'dsh-engine', 'skills', 'index.js'), 'utf8');
  assert.ok(indexSource.includes('function validateMikeMetadata') && indexSource.includes('source_version'), 'index.js Mike 校验与 manifest 透传在位');
  const catalogSource = readFileSync(join(repo, 'plugins', 'dsh-engine', 'skills', 'catalog.js'), 'utf8');
  assert.ok(catalogSource.includes('readInstallManifest') && catalogSource.includes('sourceVersion: installManifest?.source_version'), 'catalog.js manifest 读取与透传在位');
  ok('真实树幂等+漂移列出具体文件+gate/package/index/catalog 静态在位');

  console.log(`P12-W02 断言通过 ${passed} 组`);
});