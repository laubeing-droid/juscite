#!/usr/bin/env node
/**
 * probe-122-templates-import — #122 步7（验收⑥）模板归一探针。
 *
 * 票面条目⑥：「模板库归一 docs 插件+壳界面改读+既有模板一次性导入——壳模板
 * 界面数据源改读 docs 插件接口（死按钮 templates:learn/generate 已随 #116 清退，
 * 本探针 W5 断言随翻转=零残留）；导入对账清单逐条具名（不静默丢，幂等可重跑）；
 * 归一后模板只保留 docs 插件一份。」
 *
 * 断言分相：
 *   B  docs 基线：fresh runtime → GET /v1/dsh/plugin-api/api/juscite-docs/state
 *      = docs 两内置（民事起诉状/律师函）。
 *   I  一次性导入：壳正式导入逻辑（out/main/template-library.js =
 *      src/main/template-library.ts 编译产物，ipc.ts/index.ts 改道同一函数面）
 *      实跑 → 对账清单逐条具名：builtins 40（38 created + 民事起诉状/律师函
 *      同名 skip=docs 内置为正）+ 本地库 2（1 skip 同名 + 1 created）；
 *      failed=0（不静默丢）。
 *   R  幂等重跑：同输入二次导入 → created=0 skipped=42（名字对账）。
 *   S  壳读面/写面契约：listDocsLibrary（templates:list 改道目标）返回 docs
 *      全库（分类映射 litigation/custom + fields=[] 交渲染端推断）；
 *      saveDocsTemplate create→update（Upsert 两形）；deleteDocsTemplate。
 *   W  壳改读面静态对表：ipc.ts templates:list/save/delete 改道 docs API；
 *      DocumentWritingContext docsBacked 归并；一次性标记 template-import-122.json；
 *      死按钮零残留（#116 清退落树后翻转：preload/channels 无 learn/generate
 *      三死通道，ipc.ts 零对应 put）。
 *
 * 口径：实跑段=dev dist serve-entry（hermes node26.13.1）+ 壳正式导入逻辑直驱
 * （Electron IPC 外壳由 shell-tsc 门禁+本探针 W 段静态对表覆盖）；数据卫生=
 * DSH_HOME/JUSCITE_* 八键临时重定向。运行：
 * node probes/probe-122-templates-import.mjs
 * （先 npm run build in runtime/ 与 shell-source tsc -p tsconfig.node.json）。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { makeChecks, readShellIpcSource } from './rig.mjs';

const HERE = normalize(import.meta.dirname ?? fileURLToPath(new URL('.', import.meta.url)));
const REPO = normalize(join(HERE, '..'));
const DEV_ENTRY = join(REPO, 'runtime', 'dist', 'cli', 'serve-entry.js');
const TEMPLATE_LIBRARY_JS = join(REPO, 'shell-source', 'out', 'main', 'template-library.js');
const IPC_TS = join(REPO, 'shell-source', 'src', 'main', 'ipc.ts');
const INDEX_TS = join(REPO, 'shell-source', 'src', 'main', 'index.ts');
const CONTEXT_TSX = join(REPO, 'shell-source', 'src', 'renderer', 'src', 'components', 'document-writing', 'DocumentWritingContext.tsx');
const PRELOAD_TS = join(REPO, 'shell-source', 'src', 'preload', 'index.ts');

if (!existsSync(DEV_ENTRY)) {
  console.error(`FAIL: ${DEV_ENTRY} not found; build first (npm run build in runtime/)`);
  process.exit(1);
}
if (!existsSync(TEMPLATE_LIBRARY_JS)) {
  console.error(`FAIL: ${TEMPLATE_LIBRARY_JS} not found; build first (tsc -p tsconfig.node.json in shell-source/)`);
  process.exit(1);
}

const require = createRequire(import.meta.url);
const library = require(TEMPLATE_LIBRARY_JS);
const { check, finish } = makeChecks();

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-122-timport-'));
const dshHome = mkdtempSync(join(tmpdir(), 'juscite-122-timport-dsh-'));
const env = { ...process.env };
delete env.JUSCITE_PLUGINS_MANIFEST;
Object.assign(env, {
  ELECTRON_RUN_AS_NODE: '1',
  JUSCITE_RUNTIME_TOKEN: 'probe-token-123',
  JUSCITE_DELEGATE: 'stub',
  // 数据卫生（b7-02/b7-05/probe-122-data-provider 同款八键）
  DSH_HOME: dshHome,
  JUSCITE_DOCS_DB: join(dshHome, 'data', 'juscite-docs', 'docs.db'),
  JUSCITE_CASES_DB: join(dshHome, 'data', 'juscite-cases', 'cases.db'),
  JUSCITE_SCHEDULE_LINKS_DB: join(dshHome, 'data', 'juscite-schedule-links', 'schedule.db'),
  JUSCITE_REDACTION_DB: join(dshHome, 'data', 'juscite-redaction', 'redaction.db'),
  JUSCITE_RESEARCH_DIR: join(dshHome, 'data', 'juscite-research'),
  JUSCITE_SKILLS_DIR: join(dshHome, 'skills'),
  JUSCITE_SKILL_MARKET: join(dshHome, 'skill-market'),
  JUSCITE_SKILL_TRASH: join(dshHome, 'skill-trash'),
  JUSCITE_DATA_DIR: dataDir,
});
const child = spawn(process.execPath, [DEV_ENTRY, '--host', '127.0.0.1', '--port', '0', '--data-dir', dataDir], {
  env, stdio: ['ignore', 'pipe', 'pipe'],
});
let base = 'http://127.0.0.1:0';
let stderr = '';
let dead = false;
child.stdout.on('data', (d) => {
  for (const line of String(d).split('\n')) {
    if (line.startsWith('JUSCITE_READY ')) {
      try {
        const bound = JSON.parse(line.slice('JUSCITE_READY '.length).trim());
        if (Number.isFinite(bound?.port) && bound.port > 0) base = `http://127.0.0.1:${bound.port}`;
      } catch { /* 非 JSON readyLine 保持缺省 */ }
    }
  }
});
child.stderr.on('data', (d) => (stderr += String(d)));
child.on('exit', () => (dead = true));

/** Minimal RuntimeTransport over the spawned runtime (同 RuntimeSupervisor.request 面)。 */
const transport = {
  async request(path, method, body) {
    const res = await fetch(base + path, {
      method,
      headers: {
        authorization: 'Bearer probe-token-123',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body,
      signal: AbortSignal.timeout(20000),
    });
    return { ok: res.ok, status: res.status, body: await res.text() };
  },
};

/** 合成壳本地库（TemplateStoreFace 结构面）：2 条既有记录——一条与 docs 内置
 *  同名（民事起诉状 → 合并规则具名 skip），一条独名（→ created）。 */
const localRecords = [
  { id: 'custom-local-conflict', name: '民事起诉状', description: '本地同名旧件', category: 'custom', content: '# 本地民事起诉状\n\n{{当事人}}\n', fields: [] },
  { id: 'custom-local-unique', name: '合成模板-本地迁移-122步7', description: '本地独名件', category: 'custom', content: '# 合成模板-本地迁移\n\n委托人：{{委托人}}\n事项：{{事项}}\n', fields: [] },
];
const localStore = { list: () => localRecords.map((r) => ({ ...r })) };

async function req(path, { method = 'GET', body } = {}) {
  const h = { authorization: 'Bearer probe-token-123' };
  if (body !== undefined) { h['content-type'] = 'application/json'; body = JSON.stringify(body); }
  const res = await fetch(base + path, { method, headers: h, body, signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, text, json };
}

// ---------------------------------------------------------------------------
console.log('== Phase 0: runtime ready ==');
const t0 = Date.now();
while ((!base.includes(':0') || base.endsWith(':0')) && !dead && Date.now() - t0 < 30_000) await sleepMs(150);
check('T0/ready', 'runtime readyLine 在位（--port 0 绑定回带）', !base.endsWith(':0') && !dead, base);

console.log('== Phase B: docs baseline ==');
const state0 = await req('/v1/dsh/plugin-api/api/juscite-docs/state');
const names0 = Array.isArray(state0.json?.templates) ? state0.json.templates.map((t) => t.name) : [];
check('B1/docs两内置', 'fresh docs 库=两内置（民事起诉状/律师函，seed 语义）',
  state0.status === 200 && names0.includes('民事起诉状') && names0.includes('律师函'), JSON.stringify(names0));

console.log('== Phase I: one-shot import (shell logic, run 1) ==');
const logLines = [];
const report1 = await library.importTemplatesOnce(transport, localStore, (m) => logLines.push(m));
const createdNames = report1.created.map((e) => `${e.source}:${e.name}`);
check('I1/对账created', '导入对账 created=39（内置 38 + 本地独名 1）逐条具名',
  report1.ran === true && report1.created.length === 39 && createdNames.includes('local:合成模板-本地迁移-122步7'),
  `created=${report1.created.length}`);
check('I2/对账skipped', '导入对账 skipped=3（民事起诉状/律师函 docs 内置为正 + 本地同名件）具名留痕',
  report1.skipped.length === 3
  && report1.skipped.every((e) => e.name === '民事起诉状' || e.name === '律师函')
  && report1.skipped.some((e) => e.source === 'local'),
  JSON.stringify(report1.skipped.map((e) => `${e.source}:${e.name}`)));
check('I3/对账failed=0', '对账 failed=0（不静默丢）', report1.failed.length === 0, JSON.stringify(report1.failed));
check('I4/日志留痕', '导入走 log 注入留痕（对账摘要行）', logLines.some((l) => l.includes('模板导入对账') && l.includes('created=39')), logLines.join(' | ').slice(0, 200));

const state1 = await req('/v1/dsh/plugin-api/api/juscite-docs/state');
const count1 = Array.isArray(state1.json?.templates) ? state1.json.templates.length : 0;
check('I5/docs落库', 'docs 库 2 内置 + 39 导入 = 41 件（模板库只留 docs 一份）', count1 === 41, `count=${count1}`);

console.log('== Phase R: idempotent re-run ==');
const report2 = await library.importTemplatesOnce(transport, localStore);
check('R1/幂等', '同输入重跑 created=0 skipped=42 failed=0（名字对账幂等可重跑）',
  report2.ran === true && report2.created.length === 0 && report2.skipped.length === 42 && report2.failed.length === 0,
  `created=${report2.created.length} skipped=${report2.skipped.length} failed=${report2.failed.length}`);
const state2 = await req('/v1/dsh/plugin-api/api/juscite-docs/state');
check('R2/零重复', '重跑后 docs 库仍=41（无重复落库）',
  Array.isArray(state2.json?.templates) && state2.json.templates.length === 41, `count=${state2.json?.templates?.length}`);

console.log('== Phase S: shell read/write contract (ipc 改道目标函数) ==');
const listed = await library.listDocsLibrary(transport);
check('S1/listDocs全库', 'listDocsLibrary 返回 docs 全库 41（templates:list 改道目标）', listed.length === 41, `len=${listed.length}`);
const builtinRow = listed.find((t) => t.name === '民事答辩状');
check('S2/分类映射', 'docs kind→壳分类映射（内置诉讼文书→litigation；本地件→custom）',
  builtinRow?.category === 'litigation'
  && listed.find((t) => t.name === '合成模板-本地迁移-122步7')?.category === 'custom',
  `答辩状=${builtinRow?.category}`);
check('S3/fields推断面', 'docs 读回 fields=[]（交渲染端 withInferredTemplateFields 占位符推断——映射损失具名）',
  Array.isArray(builtinRow?.fields) && builtinRow.fields.length === 0);

const savedNew = await library.saveDocsTemplate(transport, { name: '合成模板-保存契约-122步7', category: 'custom', content: '# 保存契约\n\n{{甲方}} 向 {{乙方}} 兹此确认。' });
check('S4/save-create', 'saveDocsTemplate 新记录 → docs create（返回 docs 正本 id）',
  typeof savedNew?.id === 'string' && savedNew.id.startsWith('template-') && savedNew.category === 'custom', `id=${savedNew?.id}`);
const savedUpd = await library.saveDocsTemplate(transport, { id: savedNew.id, name: '合成模板-保存契约-122步7-改名', category: 'non-litigation', content: '# 保存契约v2\n\n{{甲方}} 与 {{乙方}}。' });
check('S5/save-update', 'saveDocsTemplate 同 id → docs update（id 稳定/kind 映射/body 更新）',
  savedUpd?.id === savedNew.id && savedUpd.name === '合成模板-保存契约-122步7-改名' && savedUpd.category === 'non-litigation'
  && savedUpd.content.includes('v2'), `id=${savedUpd?.id} cat=${savedUpd?.category}`);
await library.deleteDocsTemplate(transport, savedNew.id);
const stateAfterDelete = await req('/v1/dsh/plugin-api/api/juscite-docs/state');
check('S6/delete', 'deleteDocsTemplate 删除生效（docs 库回 41）',
  Array.isArray(stateAfterDelete.json?.templates) && stateAfterDelete.json.templates.length === 41,
  `count=${stateAfterDelete.json?.templates?.length}`);

console.log('== Phase W: shell re-wiring static assertions ==');
{
  // B0-R1b 渲染端重编（#165 S5 批尾）口径翻转：①R1 壳本地 JSON 库退路清退——
  // docs 不可达=具名错误（fail-closed），不再「退回壳本地库」；②R3 壟本地 DOCX
  // 侧车（templates:save-source / templateSources）退役——原件上传链保留走 docs。
  const ipc = readShellIpcSource(join(REPO, 'shell-source', 'src', 'main'));
  check('W1/list改道', 'ipc.ts+ipc/*.ts templates:list 改道 listDocsLibrary（B0-R1b：壳本地退路清退，零「退回壳本地库」回落）',
    (ipc.includes("put('templates:list', () => listDocsLibrary") || ipc.includes("put('templates:list', async () =>")) && ipc.includes('listDocsLibrary')
    && !ipc.includes('退回壳本地库'));
  check('W2/save-delete改道', 'ipc.ts+ipc/*.ts templates:save/delete 改道 saveDocsTemplate/deleteDocsTemplate（B0-R1b R3：save-source 侧车退役零残留）',
    ipc.includes('saveDocsTemplate') && ipc.includes('deleteDocsTemplate')
    && !ipc.includes("put('templates:save-source'"));
  const index = existsSync(INDEX_TS) ? readFileSync(INDEX_TS, 'utf8') : '';
  check('W3/一次性标记', 'index.ts 导入钩子带一次性完成标记（template-import-122.json）',
    index.includes('template-import-122.json') && index.includes('importTemplatesOnce'));
  const ctx = existsSync(CONTEXT_TSX) ? readFileSync(CONTEXT_TSX, 'utf8') : '';
  check('W4/渲染端归并', 'DocumentWritingContext docsBacked 归并（docs 全库优先，内置常量降级回退）',
    ctx.includes('docsBacked') && (ctx.includes('normalizedBuiltIn, ...userTemplates') || ctx.includes('normalizedBuiltInTemplates, ...userTemplates')));
  const preload = existsSync(PRELOAD_TS) ? readFileSync(PRELOAD_TS, 'utf8') : '';
  // #116 D08 清退落树（2026-11-24）断言翻转：三死面（templates:learn /
  // templates:generate / document:generate）在 preload/channels/ipc 零残留。
  check('W5/死按钮清退', '#116 清退零残留：preload 零三死面 invoke、channels 白名单零三行、ipc.ts+ipc/*.ts 零对应 put',
    !preload.includes("invoke('templates:learn'")
    && !preload.includes("invoke('templates:generate'")
    && !preload.includes("invoke('document:generate'")
    && !ipc.includes("put('templates:learn'")
    && !ipc.includes("put('templates:generate'")
    && !ipc.includes("put('document:generate'"));
}

try { child.kill('SIGKILL'); } catch { /* already gone */ }
try { if (dataDir.includes(tmpdir())) rmSync(dataDir, { recursive: true, force: true }); } catch { /* wal lock; disposable */ }
try { if (dshHome.includes(tmpdir())) rmSync(dshHome, { recursive: true, force: true }); } catch { /* disposable */ }
process.exit(finish('probe-122-templates-import'));
