#!/usr/bin/env node
/**
 * probe-c3-skills-custombin — M13 自定义技能箱承接门（技能域搬迁，2026-11-25，
 * 主-5 小木作搬迁·登记单规则 4）。
 *
 * 原 M13 过渡件 juscite.skills.custombin（4 条 /v1/juscite.skills.custombin/*
 * 路由）随主-5 搬迁退役——承接=skills DSH 插件 /api/juscite-skills-catalog/
 * custombin/*（G2 动词路由形状：无路径参数 → body 传 id；磁盘目录
 * <dataDir>/skills/custom 与 /skills/.trash 不变=零数据迁移）。
 *
 * 断言：
 *   1. mount        真实 runtime spawn（stub delegate，实际清单）→ 全部启动、零失败零跳过；
 *   2. save         POST custombin/skills → meta 回执；重复 save 同 id →
 *                   conflict(409)；缺 content → validation_error(400)；磁盘
 *                   SKILL.md + manifest.json 落位（<dataDir>/skills/custom/<id>/，
 *                   runtime 原路径不变）；
 *   3. list         GET custombin/skills 命中（磁盘读；{skills,count}）；
 *   4. trash        POST custombin/skills/delete {id} → {deleted,id,trashEntry,
 *                   restoreHint}；列表空 + custom 目录空 + trash 目录含条目；
 *                   delete 不存在 → 404 not_found；
 *   5. restore      POST custombin/skills/restore {id} → meta 回执；列表恢复
 *                   命中；已在 custom root 再 restore → 409；不在回收站
 *                   restore → 404；两代回收站条目（save→del→save→del）restore
 *                   → 409 歧义拒绝（不猜——EXACT 纪律同款）；坏 id '../x' →
 *                   400 路径守卫（{code,message} 具名面）；
 *   6. zero-mig     runtime 原挂载路径预写（探针 spawn 前 FS 直写 legacy 目录）
 *                   → 插件列表命中（磁盘即数据面=零数据迁移实证）；
 *   7. retire       旧 runtime 路由 /v1/juscite.skills.custombin/* 四路全 404
 *                   （退役实证；承接=插件分派行）。
 *
 * 口径：一次真实 runtime spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-c3-skills-custombin.mjs   （全绿 exit 0；破线 exit 1）
 */
import { existsSync, readFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeChecks, sleep, spawnRt, waitReady, cleanupRt } from './rig.mjs';

const { check, finish } = makeChecks();
const API = '/v1/dsh/plugin-api/api/juscite-skills-catalog';
const TMP = mkdtempSync(join(tmpdir(), 'juscite-c3-custombin-'));
const CUSTOM_ROOT = join(TMP, 'skills', 'custom'); // <dataDir>/skills/custom = runtime 原挂载路径
const TRASH_ROOT = join(TMP, 'skills', '.trash');
const started = [];
const expectedPlugins = JSON.parse(readFileSync(new URL('../plugins/dsh-engine/plugins.json', import.meta.url), 'utf8')).plugins.length;

process.on('exit', () => {
  for (const child of started) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

// 零迁移种子：runtime 原挂载路径 FS 预写 legacy 自定义技能（插件直读直写同一磁盘面）
mkdirSync(join(CUSTOM_ROOT, 'seeded-legacy'), { recursive: true });
writeFileSync(join(CUSTOM_ROOT, 'seeded-legacy', 'SKILL.md'), '# seeded legacy custom');
writeFileSync(join(CUSTOM_ROOT, 'seeded-legacy', 'manifest.json'), JSON.stringify({ id: 'seeded-legacy', title: 'Seeded Legacy', createdAt: 1700000000000 }));

async function waitMount(rt, ms = 300_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (expectedPlugins > 0 && rt.stderr.includes(`dsh plugins: ${expectedPlugins} started, 0 failed, 0 skipped`)) return true;
    if (rt.dead) return false;
    if (/dsh plugins: \d+ started, [1-9]\d* failed/.test(rt.stderr)) return false;
    await sleep(150);
  }
  return false;
}

const call = async (rt, path, method = 'GET', body) => {
  const res = await fetch(`${rt.base}${path}`, {
    method,
    headers: { authorization: `Bearer ${rt.token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
};

console.log('== real-host spawn + takeover matrix ==');
const rt = spawnRt({ port: 0, dataDir: TMP, extraEnv: {
  JUSCITE_DATA_DIR: TMP, JUSCITE_SKILLS_CUSTOM_ROOT: CUSTOM_ROOT, JUSCITE_SKILLS_TRASH_ROOT: TRASH_ROOT,
  ...Object.fromEntries(['USER_SKILL_ROOT','SKILLS_DIR','SKILL_MARKET','SKILL_TRASH','SKILL_ROOTS','NATIVE_SKILL_ROOTS','ASSETS_SKILL_ROOT']
    .map(name=>['JUSCITE_'+name,join(TMP,name)]))
} });
started.push(rt);
const ready = await waitReady(rt, 300_000);
if (!check('PRE-1/ready', 'stub runtime 起服就绪', Boolean(ready), ready ? rt.base : `dead=${rt.dead} stderr=${rt.stderr.slice(-200)}`)) {
  process.exit(finish('probe-c3-skills-custombin'));
}
try {
  const bound = JSON.parse(ready);
  if (Number.isFinite(bound?.port) && bound.port > 0) rt.base = `http://127.0.0.1:${bound.port}`;
} catch { /* keep */ }
if (!check('PRE-2/mount', `DSH 插件池 ${expectedPlugins}/0/0（按实际清单）`, await waitMount(rt), rt.stderr.slice(-200))) {
  process.exit(finish('probe-c3-skills-custombin'));
}

// ---- 6) 零迁移（预写种子命中） ----
const seededList = await call(rt, `${API}/custombin/skills`);
check('zero-mig/seeded', 'FS 预写 legacy 目录进 <dataDir>/skills/custom → 插件列表命中（磁盘即数据面=零数据迁移实证）',
  seededList.status === 200 && seededList.json.count === 1 && seededList.json.skills[0]?.id === 'seeded-legacy',
  JSON.stringify(seededList.json));

// ---- 2) save ----
const save = await call(rt, `${API}/custombin/skills`, 'POST', { id: 'my-custom', title: 'My Custom', content: '# custom skill body' });
check('save/meta', 'POST skills → meta 回执 {id,title,createdAt}', save.status === 200 && save.json.id === 'my-custom' && save.json.title === 'My Custom' && Number.isFinite(save.json.createdAt), JSON.stringify(save.json));
check('save/disk', '磁盘 SKILL.md + manifest.json 落位（<dataDir>/skills/custom/<id>/ 原路径）',
  existsSync(join(CUSTOM_ROOT, 'my-custom', 'SKILL.md')) && existsSync(join(CUSTOM_ROOT, 'my-custom', 'manifest.json')),
  join(CUSTOM_ROOT, 'my-custom'));
const dupSave = await call(rt, `${API}/custombin/skills`, 'POST', { id: 'my-custom', title: 'again', content: 'x' });
check('save/dup-409', '重复 save 同 id → conflict(409) {code,message}', dupSave.status === 409 && dupSave.json.code === 'conflict' && dupSave.json.message === 'custom skill already exists: my-custom', JSON.stringify(dupSave.json));
const badSave = await call(rt, `${API}/custombin/skills`, 'POST', { id: 'empty-content', title: 't', content: '' });
check('save/empty-400', '缺 content → validation_error(400)（原文案）',
  badSave.status === 400 && badSave.json.code === 'validation_error' && badSave.json.message === 'custom skill needs non-empty string id/title/content', JSON.stringify(badSave.json));

// ---- 3) list ----
const list = await call(rt, `${API}/custombin/skills`);
check('list/shape', 'GET skills → {skills,count}（磁盘读；createdAt 升序）',
  list.status === 200 && list.json.count === 2 && list.json.skills.map((s) => s.id).join(',') === 'seeded-legacy,my-custom',
  JSON.stringify(list.json));

// ---- 4) trash ----
const del = await call(rt, `${API}/custombin/skills/delete`, 'POST', { id: 'my-custom' });
check('trash/delete', 'POST skills/delete {id} → {deleted:true,id,trashEntry,restoreHint}（G2 动词路由；runtime 版字段逐个保持）',
  del.status === 200 && del.json.deleted === true && del.json.id === 'my-custom' && typeof del.json.trashEntry === 'string'
  && del.json.trashEntry.startsWith('my-custom.') && String(del.json.restoreHint ?? '').includes('/api/juscite-skills-catalog/custombin/skills/restore'),
  JSON.stringify(del.json));
check('trash/dirs', 'custom 目录空 + trash 目录含条目（目录改名 <id>.<ts> 移入 .trash）',
  !existsSync(join(CUSTOM_ROOT, 'my-custom')) && existsSync(join(TRASH_ROOT, del.json.trashEntry)),
  readdirSync(TRASH_ROOT).join(','));
const del404 = await call(rt, `${API}/custombin/skills/delete`, 'POST', { id: 'never-existed' });
check('trash/404', 'delete 不存在 → 404 not_found（原文案）',
  del404.status === 404 && del404.json.code === 'not_found' && del404.json.message === 'custom skill not found: never-existed', JSON.stringify(del404.json));

// ---- 5) restore ----
const restore = await call(rt, `${API}/custombin/skills/restore`, 'POST', { id: 'my-custom' });
check('restore/meta', 'POST skills/restore {id} → meta 回执', restore.status === 200 && restore.json.id === 'my-custom' && restore.json.title === 'My Custom', JSON.stringify(restore.json));
const restoreAgain = await call(rt, `${API}/custombin/skills/restore`, 'POST', { id: 'my-custom' });
check('restore/alive-409', '已在 custom root 再 restore → 409 conflict（原文案）',
  restoreAgain.status === 409 && restoreAgain.json.code === 'conflict' && restoreAgain.json.message === 'custom skill already exists in custom root: my-custom', JSON.stringify(restoreAgain.json));
const restore404 = await call(rt, `${API}/custombin/skills/restore`, 'POST', { id: 'ghost' });
check('restore/404', '不在回收站 restore → 404 not_found（原文案）',
  restore404.status === 404 && restore404.json.code === 'not_found' && restore404.json.message === 'custom skill not found in trash: ghost', JSON.stringify(restore404.json));
// 两代回收站条目 → 歧义 409（不猜）
await call(rt, `${API}/custombin/skills/delete`, 'POST', { id: 'my-custom' });
await call(rt, `${API}/custombin/skills`, 'POST', { id: 'my-custom', title: 'second gen', content: 'x' });
await call(rt, `${API}/custombin/skills/delete`, 'POST', { id: 'my-custom' });
const ambiguous = await call(rt, `${API}/custombin/skills/restore`, 'POST', { id: 'my-custom' });
check('restore/ambiguous-409', '两代回收站条目 restore → 409 歧义拒绝（不猜——EXACT 纪律同款；原文案带两代条目名）',
  ambiguous.status === 409 && ambiguous.json.code === 'conflict' && String(ambiguous.json.message ?? '').startsWith('ambiguous trash entries for my-custom:')
  && (String(ambiguous.json.message ?? '').match(/my-custom\.\d+/g) ?? []).length === 2,
  JSON.stringify(ambiguous.json));
const badId = await call(rt, `${API}/custombin/skills/delete`, 'POST', { id: '../evil' });
check('guard/bad-id-400', '坏 id ../evil → 400 路径守卫（SKILL_ID_RE 原式；{code,message} 具名面）',
  badId.status === 400 && badId.json.code === 'validation_error' && String(badId.json.message ?? '').includes('path-guard'), JSON.stringify(badId.json));

// ---- 7) 旧 runtime 路由退役 404 ----
const old1 = await call(rt, '/v1/juscite.skills.custombin/skills');
const old2 = await call(rt, '/v1/juscite.skills.custombin/skills', 'POST', { id: 'x', title: 'x', content: 'x' });
const old3 = await fetch(`${rt.base}/v1/juscite.skills.custombin/skills/whatever`, { method: 'DELETE', headers: { authorization: `Bearer ${rt.token}` } });
const old4 = await call(rt, '/v1/juscite.skills.custombin/skills/whatever/restore', 'POST', {});
check('retire/404', '旧 runtime 路由 /v1/juscite.skills.custombin/* 四路全 404（退役实证；承接=插件分派行）',
  old1.status === 404 && old2.status === 404 && old3.status === 404 && old4.status === 404,
  `${old1.status}/${old2.status}/${old3.status}/${old4.status}`);

cleanupRt(rt);
process.exit(finish('probe-c3-skills-custombin'));
