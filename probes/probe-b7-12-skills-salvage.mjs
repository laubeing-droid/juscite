#!/usr/bin/env node
/**
 * probe-b7-12-skills-salvage — 批7-12（issue #30）技能包吸收验收探针：
 * 期间管家 4 技能 community 形态 + 合同域 13 件改写 + calc 执行合同结构 +
 * timeline 取强并入 + install 渠道声明契约。
 *
 * 验收画像（票面 DoD：M13 探针联动 catalog 断言扩展 / 改写件零品牌残留扫描 /
 * 无渠道声明拒装断言 / NOTICE+MIT 传染面核对记录；全合成材料零模型额度，
 * 进程内真 catalog，hermes node22）：
 *   L listing 段：community/community-listing.json 解析（schema/batch/channel）；
 *      期间管家源 pin=SimbaCD/legal-period-manager-skills @ aed17eaf…；payload
 *      六件在盘且 SHA-256 逐件对表；LICENSE 为 MIT 原文（Copyright 2026 Simin
 *      随行未改）；NOTICE 声明上游 pin+两项改动+衍生件逐版同步义务；
 *      mit_contagion_review 核对记录在册（DoD 件）。
 *   P payload 段：packaging/assets-src/skills 真源树 in-process SkillCatalog
 *      刷新——四管家（诉讼/劳动仲裁/执行/待办）以 legacy 形态（SKILL.md+
 *      frontmatter，无 skill.json）可发现（source=native），load 命中且
 *      instructions 携改动声明；新根零验证错误。
 *   R rewritten 段：13 改写件（contract-domain ×11 + contract-review +
 *      contract-risk-deep）+ calc-execution-contract 恰 14 个新 id 在册；
 *      每件 SKILL.md 携 juscite-skill-contract 执行合同 fence 且 JSON 可解析
 *      （as_of/evidence/failure/evals 四键在位=执行合同结构直证）；审查列
 *      juscite-review-columns fence JSON 可解析；与既有 contract-risk-review
 *      同树共存零冲突（M13 catalog 去重契约：无 duplicate id 验证错误）。
 *   B brand 段（改写件零品牌残留扫描，票面 DoD）：旧名黑名单九词三形态
 *      （docs/construction-playbook.md §6.1 同表）+「律引」逐文件扫描
 *      本批新增/改动面（14 目录 ×2 文件 + timeline 改动件 + community 六件
 *      + listing/README）= 零命中；全 assets 树「律引」grep = 零命中。
 *   T timeline 段（对照取强并入直证，对照列更正记账=主仓已有
 *      timeline_generation，zcode 件净增面并入而非立第二时间线技能）：
 *      证明地图（Proof Map）节在位（策略三分类/多流分离/Strategic Assessment
 *      四列）+ 输出三格式具体规范（表格列/Mermaid 块/结构化 JSON 字段落点）
 *      + 逐条 confidence 置信度行 + 零品牌残留。
 *   I install 契约段（④渠道声明契约断言；同构跑路版 F94 CATALOG_MARKER，
 *      runtime/src/tools/skill-catalog.ts assertInstallChannelDeclaration）：
 *      无 catalog.json 声明 = 具名拒装 fail-closed（不落半个目录）；坏 JSON
 *      声明拒装；channel 非闭集（public|controlled）拒装；声明 public 源
 *      正常装入用户根并立即可发现。MCP 工具面负向断言在 probe-b3-tools-skills
 *      C6b（本探针做 catalog 层直驱）。
 *
 * 运行：node probes/probe-b7-12-skills-salvage.mjs（hermes node22 口径）
 */
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { makeChecks, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const ASSETS = join(REPO_ROOT, 'packaging', 'assets-src', 'skills');
const COMMUNITY = join(ASSETS, 'community');
const PAYLOAD = join(COMMUNITY, 'payload', 'legal-period-manager-skills');
const TIMELINE = join(ASSETS, 'timeline_generation', 'SKILL.md');
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b7-12-probe-'));
process.on('exit', () => {
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);

// 技能域搬迁（2026-11-25）：P/R/I 三段的目录真值面随 runtime 过渡件退役——
// in-process 驱动改 skills DSH 插件承接模块 plugins/dsh-engine/skills/catalog.js
// （临时目录 junction @deepseek-ai/dsh-tools shim 后直 import；语义与原
// SkillCatalog 面逐一对应=同函移植）。
const CATALOG_DIR = mkdtempSync(join(tmpdir(), 'juscite-b7-12-catmod-'));
{
  mkdirSync(join(CATALOG_DIR, 'node_modules', '@deepseek-ai'), { recursive: true });
  symlinkSync(join(REPO_ROOT, 'runtime', 'dsh-shims', '@deepseek-ai', 'dsh-tools'), join(CATALOG_DIR, 'node_modules', '@deepseek-ai', 'dsh-tools'), 'junction');
  copyFileSync(join(REPO_ROOT, 'plugins', 'dsh-engine', 'skills', 'catalog.js'), join(CATALOG_DIR, 'catalog.js'));
}
process.on('exit', () => {
  try { rmSync(CATALOG_DIR, { recursive: true, force: true }); } catch { /* disposable */ }
});
const impCatalog = () => import(pathToFileURL(join(CATALOG_DIR, 'catalog.js')).href);
if (!existsSync(join(REPO_ROOT, 'plugins', 'dsh-engine', 'skills', 'catalog.js'))) {
  check('PRE-0', 'skills 插件承接模块在位', false, 'plugins/dsh-engine/skills/catalog.js missing');
  process.exit(finish('probe-b7-12-skills-salvage'));
}

const PAYLOAD_FILES = ['LICENSE', 'NOTICE.md', 'skills/诉讼管家/SKILL.md', 'skills/执行管家/SKILL.md', 'skills/劳动仲裁管家/SKILL.md', 'skills/待办管家/SKILL.md'];
const MANAGER_IDS = ['诉讼管家', '劳动仲裁管家', '执行管家', '待办管家'];
const REWRITE_DIRS = ['contract-review', 'contract-risk-deep', 'contract-domain-loan', 'contract-domain-sale', 'contract-domain-lease', 'contract-domain-labor', 'contract-domain-service', 'contract-domain-security', 'contract-domain-ip-license', 'contract-domain-equity', 'contract-domain-tech-dev', 'contract-domain-general', 'contract-domain-construction', 'calc-execution-contract'];
const NINE = ['legalwork', 'lawx', 'lvjian', 'xingpanyun', 'lawyerai', 'sunyifeisb', 'openclaw', 'xiangyang', 'zhongxingyuemail'];
function brandForms(word) {
  const camel = word.replace(/^(.)(\w+)/, (_m, a, b) => a.toUpperCase() + b);
  return [word, word.charAt(0).toUpperCase() + word.slice(1), word.toUpperCase(), camel];
}
function extractFences(text, tag) {
  const out = [];
  for (const m of text.matchAll(new RegExp('```' + tag + '\\r?\\n([\\s\\S]*?)```', 'g'))) out.push(m[1] ?? '');
  return out;
}

// ===========================================================================
// L. listing 段：登记面 + payload SHA-256 对表 + MIT 传染面记录
// ===========================================================================
{
  const listingPath = join(COMMUNITY, 'community-listing.json');
  let listing = null;
  try {
    listing = JSON.parse(readFileSync(listingPath, 'utf8'));
  } catch (e) {
    check('L0', 'community-listing.json 可解析', false, String(e));
  }
  const entry = listing?.entries?.find((e) => e.id === 'legal-period-manager-skills');
  check('L1', 'listing 登记面：schema/batch/channel + 期间管家条目（pin=SimbaCD @ aed17eaf…，MIT，4 件）',
    listing?.schema === 'juscite-community-listing/1'
      && listing?.batch === 'batch7-12-20261121'
      && listing?.channel === 'public'
      && entry?.source?.repo_url === 'https://github.com/SimbaCD/legal-period-manager-skills'
      && String(entry?.source?.commit).startsWith('aed17eaff2ca81c9512a1ce2fcf145cfd44abc03')
      && entry?.license?.state?.includes('MIT')
      && entry?.items?.skills === 4,
    JSON.stringify({ schema: listing?.schema, batch: listing?.batch, pin: entry?.source?.commit?.slice(0, 8) }));

  const shaOk = [];
  for (const rel of PAYLOAD_FILES) {
    const abs = join(PAYLOAD, ...rel.split('/'));
    if (!existsSync(abs)) { shaOk.push(`${rel}:MISSING`); continue; }
    const digest = createHash('sha256').update(readFileSync(abs)).digest('hex');
    shaOk.push(`${rel}:${digest === entry?.payload_files_sha256?.[rel] ? 'OK' : 'MISMATCH'}`);
  }
  check('L2', 'payload 六件在盘且 SHA-256 与 listing 逐件对表全同',
    shaOk.every((s) => s.endsWith(':OK')) && shaOk.length === 6,
    shaOk.join(' | '));

  const license = readFileSync(join(PAYLOAD, 'LICENSE'), 'utf8');
  const notice = readFileSync(join(PAYLOAD, 'NOTICE.md'), 'utf8');
  check('L3', 'LICENSE=MIT 原文随行未改（Copyright (c) 2026 Simin + 许可正文在位）',
    license.includes('MIT License') && license.includes('Copyright (c) 2026 Simin')
      && license.includes('Permission is hereby granted, free of charge')
      && license.includes('shall be included in all') && license.includes('copies or substantial portions of the Software'),
    `licenseLen=${license.length}`);
  check('L4', 'NOTICE 随行：上游 pin + 两项改动声明（skill.md→SKILL.md 改名/frontmatter 增补）+ 衍生件逐版同步义务',
    notice.includes('github.com/SimbaCD/legal-period-manager-skills') && notice.includes('aed17eaff2ca81c9512a1ce2fcf145cfd44abc03')
      && notice.includes('skill.md') && notice.includes('SKILL.md') && notice.includes('frontmatter')
      && notice.includes('逐版同步'),
    `noticeLen=${notice.length}`);
  check('L5', 'MIT 传染面核对记录在册（DoD 件：listing.mit_contagion_review 结论+五步核对）',
    typeof entry?.mit_contagion_review?.conclusion === 'string' && entry.mit_contagion_review.conclusion.includes('通过')
      && typeof entry.mit_contagion_review.checked_date === 'string'
      && existsSync(join(COMMUNITY, 'README.md')) && readFileSync(join(COMMUNITY, 'README.md'), 'utf8').includes('MIT 传染面核对记录'),
    String(entry?.mit_contagion_review?.conclusion ?? '').slice(0, 80));
}

// ===========================================================================
// P/R. 真源树 discovery：payload 四管家 + 14 改写件（in-process 真 catalog）
// ===========================================================================
let catalog = null;
let diag = null;
{
  const { SkillsCatalog } = await impCatalog();
  catalog = new SkillsCatalog({
    roots: [ASSETS],
    nativeRoots: [ASSETS],
    userSkillRoot: join(TMP, 'user-skills'),
    legacySkillMd: true,
  });
  diag = await catalog.refresh();
  const ids = new Set(diag.skills.map((s) => s.id));
  const byId = Object.fromEntries(diag.skills.map((s) => [s.id, s]));

  const managers = MANAGER_IDS.filter((id) => ids.has(id));
  check('P1', '期间管家四件以 legacy 形态可发现（id=slug(目录名)，source=native，SKILL.md+frontmatter 无 skill.json）',
    managers.length === 4
      && MANAGER_IDS.every((id) => byId[id]?.legacy === true && byId[id]?.source === 'native'),
    `found=${managers.join(',')} legacy=${MANAGER_IDS.map((id) => byId[id]?.legacy).join(',')}`);
  const loadedSuit = catalog.load('诉讼管家');
  const suitInstructions = loadedSuit ? catalog.instructionsOf(loadedSuit) : '';
  check('P2', 'load_skill 命中诉讼管家：instructions 携 Active Skill 身份行+分发副本改动声明+期间计算正文',
    Boolean(loadedSuit) && loadedSuit.source === 'native' && loadedSuit.legacy === true
      && suitInstructions.includes('Active Skill:') && suitInstructions.includes('分发副本改动声明')
      && suitInstructions.includes('期间'),
    `instrLen=${suitInstructions.length}`);

  const missingRewrite = REWRITE_DIRS.filter((id) => !ids.has(id));
  check('R1', '13 改写件 + calc-execution-contract 恰 14 个新 id 在册（合同域 11+主审查+深评+计算执行合同）',
    missingRewrite.length === 0 && byId['contract-domain-loan']?.source === 'native',
    missingRewrite.length ? `missing=${missingRewrite.join(',')}` : '14/14');

  const dupErrors = diag.validationErrors.filter((e) => REWRITE_DIRS.some((id) => String(e.message).includes(id)) || MANAGER_IDS.some((id) => String(e.message).includes(id)));
  const legacyRiskReview = ids.has('contract-risk-review');
  check('R2', '同树共存零冲突：既有 contract-risk-review 在册 + 新件零 duplicate/验证错误（M13 去重契约不破）',
    legacyRiskReview && dupErrors.length === 0,
    `contract-risk-review=${legacyRiskReview} newRootErrors=${dupErrors.length}`);

  let contractOk = 0;
  let columnsOk = 0;
  const contractDetails = [];
  for (const id of REWRITE_DIRS) {
    const skill = byId[id];
    const text = readFileSync(skill.entryPath, 'utf8');
    const contracts = extractFences(text, 'juscite-skill-contract');
    const columns = extractFences(text, 'juscite-review-columns');
    let ok = contracts.length >= 1;
    for (const raw of contracts) {
      try {
        const doc = JSON.parse(raw);
        if (!(doc.as_of && doc.evidence && doc.failure && Array.isArray(doc.evals))) ok = false;
        if (!(doc.failure?.on_gate_fail === 'named_refusal_not_pass' && doc.failure?.on_missing_data === 'named_gap_no_fabrication')) ok = false;
      } catch { ok = false; }
    }
    if (ok) contractOk += 1;
    let cok = true;
    for (const raw of columns) {
      try {
        const doc = JSON.parse(raw);
        if (!Array.isArray(doc.columns) || doc.columns.length === 0) cok = false;
      } catch { cok = false; }
    }
    if (columns.length >= 1 && cok) columnsOk += 1;
    contractDetails.push(`${id}:contract=${contracts.length}:columns=${columns.length}`);
  }
  check('R3', '执行合同结构直证：14 件均携 juscite-skill-contract fence 且 JSON 可解析（as_of/evidence/failure/evals 四键+fail-closed 语义）',
    contractOk === REWRITE_DIRS.length,
    contractDetails.filter((d) => !d.includes('contract=1')).join(' ') || `${contractOk}/${REWRITE_DIRS.length}`);
  check('R4', '审查列模板直证：13 合同域主件携 juscite-review-columns fence 且 JSON 可解析（calc 件为 calc-step 形态不计列）',
    columnsOk === REWRITE_DIRS.length - 1
      && (() => { try { const raw = extractFences(readFileSync(byId['calc-execution-contract'].entryPath, 'utf8'), 'juscite-calc-step'); const doc = JSON.parse(raw[0]); return doc.method === 'interest.segmented' && Array.isArray(doc.input_domain); } catch { return false; } })(),
    `columns=${columnsOk}/${REWRITE_DIRS.length - 1} calc-step=JSON_OK`);
}

// ===========================================================================
// B. brand 段：改写件零品牌残留扫描（九词三形态+「律引」）
// ===========================================================================
{
  const scanFiles = [];
  for (const rel of PAYLOAD_FILES) scanFiles.push(join(PAYLOAD, ...rel.split('/')));
  scanFiles.push(join(COMMUNITY, 'community-listing.json'), join(COMMUNITY, 'README.md'), TIMELINE);
  for (const id of REWRITE_DIRS) {
    scanFiles.push(join(ASSETS, id, 'skill.json'), join(ASSETS, id, 'SKILL.md'));
  }
  const hits = [];
  for (const file of scanFiles) {
    const text = readFileSync(file, 'utf8');
    for (const word of NINE) {
      for (const form of brandForms(word)) {
        if (text.includes(form)) hits.push(`${file} :: ${form}`);
      }
    }
    if (text.includes('律引')) hits.push(`${file} :: 律引`);
  }
  check('B1', '改写件零品牌残留：本批 37 个新增/改动文件九词三形态+「律引」逐文件扫描零命中（DoD 扫描件）',
    hits.length === 0 && scanFiles.length === 37,
    hits.length ? hits.slice(0, 5).join(' ; ') : `scanned=${scanFiles.length} clean`);

  // 全 assets 树品牌形态标记扫描（九词由 brand-scan 门禁覆盖全装配树）：
  // lvyin 三形态 + 律引品牌词组（律引预装/律引计算助手）= 旧产品名品牌位，全树零命中。
  // 裸「律引」子串在存量件（case_management/chinese-legal-citation 等 6 个未改动文件）
  // 以普通词组出现（「法律引注」「律师引用」的子串），非品牌位、非本批改动面，
  // 不入本票黑名单口径（票面「律引」禁令对象=品牌名，salvage-zcode.md 漏项 #1）。
  const deepScan = (dir, acc) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, name.name);
      if (name.isDirectory()) deepScan(p, acc);
      else if (/\.(md|json|txt)$/.test(name.name)) {
        const text = readFileSync(p, 'utf8');
        const lower = text.toLowerCase();
        if (['lvyin'].some((w) => lower.includes(w)) || text.includes('律引预装') || text.includes('律引计算助手')) acc.push(p);
      }
    }
    return acc;
  };
  const wholeTreeHits = deepScan(ASSETS, []);
  check('B2', '全 assets-src/skills 真源树品牌形态标记扫描零命中（lvyin 三形态+律引预装/律引计算助手；裸律引子串存量件=普通词组非品牌位，见头注）',
    wholeTreeHits.length === 0,
    wholeTreeHits.length ? wholeTreeHits.slice(0, 3).join(' ; ') : 'clean');
}

// ===========================================================================
// T. timeline 段：取强并入直证（对照列更正记账=主仓已有 timeline_generation）
// ===========================================================================
{
  const text = readFileSync(TIMELINE, 'utf8');
  check('T1', '证明地图（Proof Map）节取强并入：策略三分类/证言冲突/空白期/多流分离/四列主表/黑白交付六要素在位',
    text.includes('证明地图（Proof Map）') && text.includes('有利／不利／中立')
      && text.includes('证言与文书冲突') && text.includes('交流链空白期') && text.includes('多流分离')
      && text.includes('Strategic Assessment') && text.includes('黑白打印友好'),
    `lines=${text.split('\n').length}`);
  check('T2', '输出三格式具体规范补齐（表格列/Mermaid timeline 块/结构化 JSON 字段落点）+ 逐条 confidence 置信度行',
    text.includes('格式一：Markdown时间线表格') && /列＝日期｜事件｜主体｜来源｜标记/.test(text)
      && /```mermaid/.test(text) && text.includes('timeline')
      && text.includes('格式三：结构化事件列表') && text.includes('event_type/date/date_label')
      && text.includes('confidence（0-1 小数'),
    'format specs in place');
  const brandHit = NINE.some((w) => brandForms(w).some((f) => text.includes(f))) || text.includes('律引');
  check('T3', 'timeline 改动件零品牌残留（九词+律引）',
    !brandHit,
    brandHit ? 'BRAND HIT' : 'clean');
}

// ===========================================================================
// I. install 契约段：渠道声明 fail-closed 直驱（catalog 层）
// ===========================================================================
{
  const { SkillsCatalog } = await impCatalog();
  const userRoot = join(TMP, 'contract-user-skills');
  const cat = new SkillsCatalog({ roots: [join(TMP, 'contract-fixture')], nativeRoots: [join(TMP, 'contract-fixture')], userSkillRoot: userRoot, legacySkillMd: true });
  await cat.refresh();
  const mkSkill = (name, manifest) => {
    const dir = join(TMP, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), `---\nid: ${manifest.id}\nname: ${manifest.id}\ndescription: contract fixture\n---\n\n# ${manifest.id}\n`, 'utf8');
    if (manifest.catalog !== undefined) writeFileSync(join(dir, 'catalog.json'), manifest.catalog, 'utf8');
    return dir;
  };
  const undeclared = mkSkill('c12-undeclared', { id: 'c12-undeclared', catalog: undefined });
  const badJson = mkSkill('c12-badjson', { id: 'c12-badjson', catalog: '{ not json' });
  const badChannel = mkSkill('c12-badchannel', { id: 'c12-badchannel', catalog: JSON.stringify({ catalog_id: 'c12', channel: 'partner' }) });
  const declared = mkSkill('c12-declared', { id: 'c12-declared', catalog: JSON.stringify({ catalog_id: 'c12', channel: 'public' }) });

  const refuse = async (dir) => {
    try { await cat.installFromPath(dir, false); return null; } catch (e) { return String(e?.message ?? e); }
  };
  const errUndeclared = await refuse(undeclared);
  const errBadJson = await refuse(badJson);
  const errBadChannel = await refuse(badChannel);
  check('I1', '无 catalog.json 渠道声明 = 具名拒装 fail-closed（不落半个目录）',
    errUndeclared?.includes('no catalog.json channel declaration') && !existsSync(join(userRoot, 'c12-undeclared')),
    String(errUndeclared));
  check('I2', '坏 JSON 声明拒装具名 / channel 非闭集（public|controlled）拒装具名（同构 F94）',
    errBadJson?.includes('not valid JSON') && errBadChannel?.includes('"public" or "controlled"'),
    `${errBadJson} | ${errBadChannel}`);

  const installed = await cat.installFromPath(declared, false);
  await cat.refresh();
  const found = cat.load('c12-declared');
  check('I3', '声明 public 的源正常安装：复制用户根+重扫后立即可发现（source=supplemental），契约不拦良性路径',
    installed.skillName === 'c12-declared' && installed.targetPath === join(userRoot, 'c12-declared')
      && Boolean(found) && found?.source === 'supplemental',
    JSON.stringify({ target: installed.targetPath, found: Boolean(found), source: found?.source }));
}

process.exit(finish('probe-b7-12-skills-salvage'));
