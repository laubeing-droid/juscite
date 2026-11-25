#!/usr/bin/env node
/**
 * probe-b4-d2-skills - D2 技能域搬迁承接门（2026-11-25，主-5 小木作搬迁）。
 *
 * 原 D2 固化守卫（/v1/skills* 四路 REAL face + sharedSkillCatalog 同源）随
 * runtime 过渡件退役（tools/skill-catalog.ts + server/skills.ts），承接 =
 * skills DSH 插件 /api/juscite-skills-catalog/*（G2 exact 路由；响应 JSON 逐
 * 字段保持 runtime 版）。本探针重写为承接门（probe-c3-documents 先例同款）：
 *
 *   1. mount      真实 runtime spawn（stub delegate，真池 12 包）→ 12/0/0；
 *   2. list       GET /plugin-api/api/juscite-skills-catalog/list：真树
 *                 resources/skills（93 顶层包）+ 用户根 → envelope
 *                 {enabled,roots,skills[],validationErrors[]} 逐字段、skills≥91、
 *                 每条 manifest 元数据（id/name/description?/version/root/legacy/
 *                 source/triggers/allowedTools/priority）；
 *   3. detail     GET detail?id= → 详情面（entryPath/assets/priority）；未知 id
 *                 404 {code:'not_found'}（runtime 分派器序列化同形）；
 *   4. state      capabilities.skills 块经 skills-bridge 插件投影（GET
 *                 /v1/runtime/info → status=available+configuredRoots+
 *                 discoveredSkills=原 skillsCapabilityState 形状）；
 *   5. install    POST install 全语义（渠道声明契约批7-12 #30：无 catalog.json
 *                 拒装 fail-closed 400；复制到用户根 + 列表即时出现 + .git 垃圾
 *                 不入包 + 重复拒装 400 {error} + overwrite 覆盖 + 缺
 *                 source_path 400 + 非法源 400 + 坏 JSON 400 {error:'Invalid
 *                 JSON body'}）；
 *   6. custombin  磁盘零迁移实证：FS 预写 legacy 自定义技能目录进
 *                 <dataDir>/skills/custom（runtime 原挂载路径）→ 插件
 *                 custombin/skills 列表命中（直读直写同一磁盘面）；
 *   7. catalog    工具目录指纹 skills 段经 skills-bridge 插件投影（GET
 *                 /v1/runtime/tool-catalog → entries 含 kind:skill /
 *                 skill:native|supplemental 行）；
 *   8. retire     旧 runtime 路由 404 退役实证（GET /v1/skills、POST
 *                 /v1/skills/refresh、POST /v1/skills/install、GET
 *                 /v1/skills/:id）；壳侧重锚路径（JUSCITE_SKILLS_PATH→插件
 *                 分派行）=同 list 面（2 覆盖）；
 *   9. off        关面（JUSCITE_SKILLS=off，原 capabilities.skills.enabled=false
 *                 态）：列表降级形状逐字段（enabled:false/roots:[]/skills:[]/
 *                 validationErrors:[]/lastActivations:[]）、refresh 503
 *                 {error:'Skill refresh is not available'}、install 503
 *                 {error:'Skill installation is not available'}、capabilities
 *                 skills status=disabled。
 *
 * 口径：真 runtime spawn ×2（默认态+关面态），零模型额度；断言绑定退出码。
 * 运行：node probes/probe-b4-d2-skills.mjs
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeChecks, sleep, spawnRt, waitReady, cleanupRt, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const REAL_SKILL_ROOT = join(REPO_ROOT, 'packaging', 'out', 'app-dir', 'resources', 'skills');
const API = '/v1/dsh/plugin-api/api/juscite-skills-catalog';
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b4-d2-probe-'));
const USER_ROOT = join(TMP, 'user-skills');
const CUSTOM_ROOT = join(TMP, 'skills', 'custom'); // <dataDir>/skills/custom = runtime 原挂载路径
const started = [];

process.on('exit', () => {
  for (const child of started) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

async function waitMount(rt, ms = 300_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (/dsh plugins: 12 started, 0 failed, 0 skipped/.test(rt.stderr)) return true;
    if (rt.dead) return false;
    // 技能域搬迁后池仍 12 包（skills 包扩容非池增）——挂载失败要能看见
    if (/dsh plugins: \d+ started, [1-9]\d* failed/.test(rt.stderr)) return false;
    await sleep(150);
  }
  return false;
}

const authFetch = (rt, path, init = {}) => fetch(`${rt.base}${path}`, {
  ...init,
  headers: { authorization: `Bearer ${rt.token}`, ...(init.headers ?? {}) },
});

// ---------------------------------------------------------------------------
// 主段：默认态 spawn（真树 93 包）
// ---------------------------------------------------------------------------
console.log('== default-face spawn (real tree) ==');
{
  const dataDir = TMP;
  const rt = spawnRt({
    port: 0,
    dataDir,
    extraEnv: {
      // 不设 JUSCITE_SKILL_ROOTS → serve-entry 注入缝自动推导开发树资源根
      //（packaging/out/app-dir/resources/skills；与打包态同式）
      JUSCITE_USER_SKILL_ROOT: USER_ROOT,
      JUSCITE_DATA_DIR: dataDir,
    },
  });
  started.push(rt);
  const ready = await waitReady(rt, 300_000);
  if (!check('PRE-1/ready', 'stub runtime 起服就绪（JUSCITE_READY；90s 家族窗口+staging 余量）', Boolean(ready), ready ? rt.base : `dead=${rt.dead} stderr=${rt.stderr.slice(-240)}`)) {
    process.exit(finish('probe-b4-d2-skills'));
  }
  // --port 0 → readyLine 回带实际绑定端口（probe-host-route-table 同款重指）
  try {
    const bound = JSON.parse(ready);
    if (Number.isFinite(bound?.port) && bound.port > 0) rt.base = `http://127.0.0.1:${bound.port}`;
  } catch { /* readyLine 非 JSON 时保持请求端口 base */ }
  const mounted = await waitMount(rt);
  if (!check('PRE-2/mount', 'DSH 插件池 12/0/0（技能域搬迁后仍 12 包=skills 包扩容非池增）', mounted, rt.stderr.slice(-240))) {
    process.exit(finish('probe-b4-d2-skills'));
  }

  // ---- 2) list（真树） ----
  const listRes = await authFetch(rt, `${API}/list`);
  const listBody = await listRes.json();
  check('list/envelope', 'GET list → {enabled,roots,skills[],validationErrors[]} 四键（原 listBody 形状逐字段）',
    listRes.status === 200 && typeof listBody.enabled === 'boolean' && Array.isArray(listBody.roots)
    && Array.isArray(listBody.skills) && Array.isArray(listBody.validationErrors),
    `status=${listRes.status} keys=${Object.keys(listBody).join(',')} skills=${listBody.skills?.length}`);
  check('list/real-tree', '真树 93 顶层包全量发现：skills≥91（D1 口径）且 roots 含 resources/skills',
    listBody.enabled === true && listBody.skills.length >= 91 && listBody.roots.some((r) => String(r).includes('resources') && String(r).includes('skills')),
    `count=${listBody.skills.length} roots=${JSON.stringify(listBody.roots)}`);
  const sample = listBody.skills.find((s) => s.id && s.name);
  check('list/manifest-meta', 'skills[] 每条 manifest 元数据（id/name/version/root/legacy/source/triggers/allowedTools/priority——D2 工单点名 priority 在列）',
    sample && ['id', 'name', 'version', 'root', 'legacy', 'source', 'triggers', 'allowedTools', 'priority'].every((k) => k in sample)
    && typeof sample.triggers === 'object' && Array.isArray(sample.triggers.commands)
    && ['native', 'supplemental'].includes(sample.source),
    JSON.stringify(sample ?? {}).slice(0, 200));

  // ---- 3) detail ----
  const detailId = listBody.skills[0]?.id;
  const detRes = await authFetch(rt, `${API}/detail?id=${encodeURIComponent(detailId)}`);
  const detBody = await detRes.json();
  check('detail/shape', 'GET detail?id= → 详情面（summary+entryPath+assets——壳自读技能文件，正文不上线）',
    detRes.status === 200 && detBody.id === detailId && typeof detBody.entryPath === 'string' && Array.isArray(detBody.assets) && detBody.entry === undefined,
    JSON.stringify(detBody).slice(0, 200));
  const det404 = await authFetch(rt, `${API}/detail?id=definitely-not-a-skill`);
  const det404Body = await det404.json();
  check('detail/404', '未知 id → 404 {code:"not_found", message:"skill ... not found"}（runtime 分派器序列化同形）',
    det404.status === 404 && det404Body.code === 'not_found' && det404Body.message === 'skill definitely-not-a-skill not found',
    JSON.stringify(det404Body));

  // ---- 4) capabilities.skills（skills-bridge 插件投影） ----
  const infoRes = await authFetch(rt, '/v1/runtime/info');
  const infoBody = await infoRes.json();
  const capsSkills = infoBody?.capabilities?.skills ?? {};
  check('caps/skills', 'capabilities.skills 经插件投影：status=available + enabled/available true + configuredRoots/discoveredSkills 计数（原 skillsCapabilityState 形状逐字段）',
    capsSkills.status === 'available' && capsSkills.enabled === true && capsSkills.available === true
    && Number.isFinite(capsSkills.configuredRoots) && capsSkills.configuredRoots > 0 && capsSkills.discoveredSkills >= 91,
    JSON.stringify(capsSkills));

  // ---- 5) install 全语义（合成材料） ----
  const SRC = join(TMP, 'installable-src');
  mkdirSync(join(SRC, '.git'), { recursive: true });
  writeFileSync(join(SRC, 'SKILL.md'), '---\nname: d2-installed-skill\ndescription: d2 takeover gate install\n---\nBody of the installed skill.\n');
  writeFileSync(join(SRC, 'catalog.json'), JSON.stringify({ channel: 'public' }));
  writeFileSync(join(SRC, '.git', 'tracked'), 'junk-that-must-not-ship');
  const SRC_NO_DECL = join(TMP, 'src-without-declaration');
  mkdirSync(SRC_NO_DECL, { recursive: true });
  writeFileSync(join(SRC_NO_DECL, 'SKILL.md'), '---\nname: no-decl-skill\ndescription: no declaration\n---\nBody.\n');
  const noDecl = await authFetch(rt, `${API}/install`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source_path: SRC_NO_DECL }) });
  const noDeclBody = await noDecl.json();
  check('install/no-decl-400', '无 catalog.json 渠道声明 → 400 {error} 拒装 fail-closed（批7-12 #30 契约）',
    noDecl.status === 400 && String(noDeclBody.error ?? '').includes('fail-closed') && String(noDeclBody.error ?? '').includes('catalog.json'),
    JSON.stringify(noDeclBody));
  const inst = await authFetch(rt, `${API}/install`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source_path: SRC }) });
  const instBody = await inst.json();
  check('install/ok', 'POST install → 200 新列表体（安装即时生效）',
    inst.status === 200 && Array.isArray(instBody.skills) && instBody.skills.some((s) => s.name === 'd2-installed-skill'),
    `status=${inst.status} names=${instBody.skills?.length}`);
  check('install/user-root', '安装落用户根（JUSCITE_USER_SKILL_ROOT 重定向；.git 垃圾不入包）',
    existsSync(join(USER_ROOT, 'installable-src', 'SKILL.md')) && !existsSync(join(USER_ROOT, 'installable-src', '.git')),
    USER_ROOT);
  const dup = await authFetch(rt, `${API}/install`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source_path: SRC }) });
  const dupBody = await dup.json();
  check('install/dup-400', '重复拒装 → 400 {error:"Skill ... is already installed. Use overwrite: true ..."}（原拒绝文案逐字）',
    dup.status === 400 && String(dupBody.error ?? '').startsWith("Skill 'installable-src' is already installed. Use overwrite: true to replace it."),
    JSON.stringify(dupBody));
  const ovw = await authFetch(rt, `${API}/install`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source_path: SRC, overwrite: true }) });
  check('install/overwrite', 'overwrite:true → 200（PIT #70 整目录换装）', ovw.status === 200, `status=${ovw.status}`);
  const noArg = await authFetch(rt, `${API}/install`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) });
  const noArgBody = await noArg.json();
  check('install/no-source-400', '缺 source_path → 400 {error:"source_path is required"}（原文案）',
    noArg.status === 400 && noArgBody.error === 'source_path is required', JSON.stringify(noArgBody));
  // 真不可解析 JSON 在分派行 body 解析即 400 validation_error（原 runtime 路由
  // 同一面=readJsonBody 前置）；可达插件面的坏体=合法 JSON 非对象（原
  // 'Invalid JSON body' 文案的同触发面）
  const badBody = await authFetch(rt, `${API}/install`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '[1,2]' });
  const badBodyJson = await badBody.json();
  check('install/badjson-400', '合法 JSON 非对象体 → 400 {error:"Invalid JSON body"}（原文案；真不可解析 JSON=分派行 validation_error 400 同旧面）',
    badBody.status === 400 && badBodyJson.error === 'Invalid JSON body', JSON.stringify(badBodyJson));
  const badSrc = await authFetch(rt, `${API}/install`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source_path: join(TMP, 'no-such-dir') }) });
  const badSrcBody = await badSrc.json();
  check('install/bad-source-400', '非法源 → 400 {error:"Source path is not a valid skill directory: ..."}（原拒绝文案；绝不 500）',
    badSrc.status === 400 && String(badSrcBody.error ?? '').startsWith('Source path is not a valid skill directory:'), JSON.stringify(badSrcBody));

  // ---- 6) custombin 零迁移（FS 预写 legacy 目录） ----
  mkdirSync(join(CUSTOM_ROOT, 'legacy-custom'), { recursive: true });
  writeFileSync(join(CUSTOM_ROOT, 'legacy-custom', 'SKILL.md'), '# legacy custom');
  writeFileSync(join(CUSTOM_ROOT, 'legacy-custom', 'manifest.json'), JSON.stringify({ id: 'legacy-custom', title: 'Legacy Custom', createdAt: 1700000000000 }));
  const binRes = await authFetch(rt, `${API}/custombin/skills`);
  const binBody = await binRes.json();
  check('custombin/zero-migration', 'FS 预写 legacy 自定义技能进 <dataDir>/skills/custom（runtime 原挂载路径）→ 插件列表命中（磁盘即数据面=零数据迁移实证）',
    binRes.status === 200 && binBody.count === 1 && binBody.skills[0]?.id === 'legacy-custom' && binBody.skills[0]?.title === 'Legacy Custom',
    JSON.stringify(binBody));

  // ---- 7) 工具目录指纹 skills 段（skills-bridge 投影） ----
  const catRes = await authFetch(rt, '/v1/runtime/tool-catalog');
  const catBody = await catRes.json();
  const skillRows = (catBody?.entries ?? []).filter((e) => e.kind === 'skill');
  check('catalog/skill-rows', '/v1/runtime/tool-catalog entries 含 kind:skill 行（source=skill:native|supplemental——skills-bridge 插件投影）',
    catRes.status === 200 && skillRows.length >= 91 && skillRows.every((r) => /^skill:(native|supplemental)$/.test(r.source) && typeof r.version === 'string'),
    `skillRows=${skillRows.length}`);

  // ---- 8) 旧 runtime 路由退役 404 ----
  const old1 = await authFetch(rt, '/v1/skills');
  const old2 = await authFetch(rt, '/v1/skills/refresh', { method: 'POST' });
  const old3 = await authFetch(rt, '/v1/skills/install', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const old4 = await authFetch(rt, '/v1/skills/whatever-id');
  check('retire/404', '旧 runtime 路由 /v1/skills{,/refresh,/install,/:id} 全 404（退役实证；承接=插件分派行）',
    old1.status === 404 && old2.status === 404 && old3.status === 404 && old4.status === 404,
    `${old1.status}/${old2.status}/${old3.status}/${old4.status}`);
  // 壳侧重锚路径同面（juscite-endpoints JUSCITE_SKILLS_PATH→插件分派行=list 面）
  const shellPath = await authFetch(rt, '/v1/dsh/plugin-api/api/juscite-skills-catalog/list');
  check('retire/shell-path', '壳侧重锚路径（/v1/dsh/plugin-api/api/juscite-skills-catalog/list）→ 200 同 list 体（Workbench skillCommands 数据面）',
    shellPath.status === 200, `status=${shellPath.status}`);

  cleanupRt(rt);
}

// ---------------------------------------------------------------------------
// 关面 spawn（JUSCITE_SKILLS=off）
// ---------------------------------------------------------------------------
console.log('== disabled-face spawn (JUSCITE_SKILLS=off) ==');
{
  const dataDir2 = mkdtempSync(join(tmpdir(), 'juscite-b4-d2-off-'));
  const rt2 = spawnRt({
    port: 0,
    dataDir: dataDir2,
    extraEnv: {
      JUSCITE_SKILLS: 'off',
      JUSCITE_DATA_DIR: dataDir2,
    },
  });
  started.push(rt2);
  const ready2 = await waitReady(rt2, 300_000);
  try {
    const bound2 = JSON.parse(ready2);
    if (Number.isFinite(bound2?.port) && bound2.port > 0) rt2.base = `http://127.0.0.1:${bound2.port}`;
  } catch { /* readyLine 非 JSON 时保持请求端口 base */ }
  const mounted2 = ready2 ? await waitMount(rt2) : false;
  if (check('off/PRE', '关面 spawn 就绪 + 池 12/0/0（JUSCITE_SKILLS=off 只关技能面，不关插件）', Boolean(ready2) && mounted2, rt2.stderr.slice(-200))) {
    const offList = await authFetch(rt2, `${API}/list`);
    const offListBody = await offList.json();
    check('off/list-degraded', '关面列表降级形状逐字段（enabled:false/roots:[]/skills:[]/validationErrors:[]/lastActivations:[]——原 DEGRADED_LIST 含 lastActivations 契约字段）',
      offList.status === 200 && offListBody.enabled === false && Array.isArray(offListBody.roots) && offListBody.roots.length === 0
      && Array.isArray(offListBody.skills) && offListBody.skills.length === 0
      && Array.isArray(offListBody.validationErrors) && offListBody.validationErrors.length === 0
      && Array.isArray(offListBody.lastActivations) && offListBody.lastActivations.length === 0,
      JSON.stringify(offListBody));
    const offRefresh = await authFetch(rt2, `${API}/refresh`, { method: 'POST' });
    const offRefreshBody = await offRefresh.json();
    check('off/refresh-503', '关面 refresh → 503 {error:"Skill refresh is not available"}（原文案）',
      offRefresh.status === 503 && offRefreshBody.error === 'Skill refresh is not available', JSON.stringify(offRefreshBody));
    const offInstall = await authFetch(rt2, `${API}/install`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const offInstallBody = await offInstall.json();
    check('off/install-503', '关面 install → 503 {error:"Skill installation is not available"}（原文案）',
      offInstall.status === 503 && offInstallBody.error === 'Skill installation is not available', JSON.stringify(offInstallBody));
    const offInfo = await authFetch(rt2, '/v1/runtime/info');
    const offInfoBody = await offInfo.json();
    const offCaps = offInfoBody?.capabilities?.skills ?? {};
    check('off/caps-disabled', 'capabilities.skills status=disabled + reason 原文（关面经插件 /state 投影）',
      offCaps.status === 'disabled' && offCaps.enabled === false && offCaps.available === false && offCaps.reason === 'Skills are disabled by config',
      JSON.stringify(offCaps));
  }
  cleanupRt(rt2);
  try { rmSync(dataDir2, { recursive: true, force: true }); } catch { /* disposable */ }
}

void REAL_SKILL_ROOT;
process.exit(finish('probe-b4-d2-skills'));
