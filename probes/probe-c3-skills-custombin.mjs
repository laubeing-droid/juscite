#!/usr/bin/env node
/**
 * probe-c3-skills-custombin — C3 剩余·甲批 M13 差异点：自定义技能 + 回收站
 * （juscite.skills.custombin）落地门。设计依据 =
 * docs/internal/port-plan-modular-20261117.md §5.3 M13 + §5.7（借 legal-harness 目录
 * 约定，不引入 harness 运行时；零 import 业主仓）。M13 主面 9 通道已等价
 * 存在（D1–D3 ✔），本模块只搬磁盘自持差异点：saveCustom/list/deleteCustom
 * （回收站）/restoreCustom；importCustom（zip+文件框原语）具名不实现。
 *
 * 断言：
 *   1. build        HEAD 源码临时 tsc 构建成功；
 *   2. mount        core 99 + C2 2 + custombin 4 = 105；4 条逐位追加（I-1）；
 *                   前 99 sha == 基线；capability 簿记 1 条；
 *   3. save         POST skills → meta 回执；重复 save 同 id → conflict(409)；
 *                   缘 content → validation_error(400)；磁盘 SKILL.md +
 *                   manifest.json 落位（<customRoot>/<id>/）；
 *   4. list         GET skills 命中（磁盘读）；
 *   5. trash        DELETE /skills/:id → {deleted, trashEntry}；列表空 +
 *                   custom 目录空 + trash 目录含条目；DELETE 不存在 → 404；
 *   6. restore      POST /skills/:id/restore → meta 回执；列表恢复命中；已在
 *                   custom root 再 restore → 409；不在回收站 restore → 404；
 *                   两代回收站条目（save→del→save→del）restore → 409 歧义拒绝
 *                   （不猜——EXACT 纪律同款）；坏 id '../x' → 400 路径守卫；
 *   7. dispose      disposeModule 后路由表还原 101；
 *   8. spawn        stub runtime HTTP 全链（HEAD 构建直跑 serve-entry）：POST
 *                   skills → GET 命中；磁盘落 <dataDir>/skills/custom/。
 *
 * 口径：纯进程内 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-c3-skills-custombin.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const BASELINE_SHA256 = 'e02f1384323ab1a82d041a69c257f6044afa364aaa2fbc246e52314897c4788a';
const BASELINE_LINES = [
  'GET /v1/runtime/info', 'GET /v1/threads', 'POST /v1/threads', 'GET /v1/threads/:id', 'PATCH /v1/threads/:id',
  'DELETE /v1/threads/:id', 'POST /v1/threads/:id/turns', 'GET /v1/threads/:id/turns/:turnId',
  'POST /v1/threads/:id/turns/:turnId/interrupt', 'POST /v1/threads/:id/turns/:turnId/steer', 'GET /v1/usage',
  'GET /v1/workspace/status', 'POST /v1/threads/:id/fork', 'GET /v1/threads/:id/goal', 'POST /v1/threads/:id/goal',
  'DELETE /v1/threads/:id/goal', 'GET /v1/threads/:id/todos', 'POST /v1/threads/:id/todos',
  'DELETE /v1/threads/:id/todos', 'POST /v1/threads/:id/compact', 'POST /v1/sessions/:id/resume-thread',
  'GET /v1/runtime/gui-tool-context', 'POST /v1/runtime/office-fallback/mark', 'POST /v1/runtime/office-fallback/consume',
  'GET /v1/runtime/office-fallback/status', 'POST /v1/runtime/approvals/ask', 'POST /v1/runtime/tool-updates',
  'POST /v1/approvals/:id', 'POST /v1/user-inputs/:id', 'POST /v1/user-input/:id', 'POST /v1/runtime/user-inputs/ask',
  'GET /v1/attachments', 'POST /v1/attachments', 'POST /v1/attachments/from-file', 'GET /v1/attachments/diagnostics',
  'GET /v1/attachments/:id', 'GET /v1/attachments/:id/content', 'GET /v1/memory', 'POST /v1/memory',
  'GET /v1/memory/diagnostics', 'PATCH /v1/memory/:id', 'DELETE /v1/memory/:id', 'POST /v1/knowledge/sync',
  'GET /v1/knowledge/search', 'GET /v1/knowledge/agent-sources', 'GET /v1/knowledge/retrieve',
  'GET /v1/knowledge/diagnostics', 'GET /v1/knowledge/tree', 'POST /v1/knowledge/folder',
  'GET /v1/knowledge/file/extract-text', 'GET /v1/knowledge/file/absolute-path', 'POST /v1/knowledge/file',
  'GET /v1/knowledge/file', 'DELETE /v1/knowledge/file', 'POST /v1/knowledge/move', 'POST /v1/knowledge/classify',
  'GET /v1/knowledge/:action', 'POST /v1/knowledge/:action', 'DELETE /v1/knowledge/:action',
  'GET /v1/knowledge/:action/:sub', 'POST /v1/knowledge/:action/:sub', 'DELETE /v1/knowledge/:action/:sub',
  'GET /v1/skills', 'POST /v1/skills/refresh', 'POST /v1/skills/install', 'GET /v1/skills/:id',
  'GET /v1/learning-iteration/status', 'GET /v1/learning-iteration/list', 'POST /v1/learning-iteration/queue',
  'POST /v1/learning-iteration/cancel', 'GET /v1/learning-iteration/:id', 'POST /v1/learning-iteration/:id/rollback',
  'GET /v1/runtime/tools', 'GET /v1/runtime/models', 'GET /v1/runtime/mcp/catalog', 'POST /v1/runtime/mcp/call',
  'POST /v1/runtime/mcp/refresh', 'GET /v1/runtime/tool-catalog', 'POST /v1/runtime/tool-catalog/changed',
  'POST /v1/runtime/delegation/child-run', 'GET /v1/runtime/delegation/diagnostics', 'GET /v1/runtime/auth/status',
  'POST /v1/runtime/auth/login', 'POST /v1/runtime/auth/cancel', 'POST /v1/runtime/auth/logout',
  'POST /v1/model/generate', 'GET /v1/threads/:id/review', 'POST /v1/threads/:id/review',
  'DELETE /v1/threads/:id/review', 'GET /data-compliance/environment', 'POST /data-compliance/tasks',
  'GET /data-compliance/tasks', 'GET /data-compliance/tasks/:id', 'DELETE /data-compliance/tasks/:id',
  'GET /data-compliance/tasks/:id/progress', 'GET /data-compliance/tasks/:id/files/:fileKey',
  'GET /data-compliance/tasks/:id/input', 'GET /v1/runtime/data-compliance/tasks/:id', 'POST /v1/runtime/compress-context',
];
if (BASELINE_LINES.length !== 99) { console.error('FATAL: baseline must be 99'); process.exit(1); }
const shaOf = (ls) => createHash('sha256').update(ls.join('\n'), 'utf8').digest('hex');

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时构建
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-c3-skillbin-${process.pid}`);
const builtOk = (() => {
  if (!existsSync(TSC)) return false;
  const r = spawnSync(process.execPath, [TSC, '-p', join(RT, 'tsconfig.json'), '--outDir', BUILD], {
    cwd: RT, encoding: 'utf8', timeout: 300000,
  });
  if (r.status !== 0) { console.error(r.stderr?.slice(0, 1500)); return false; }
  return true;
})();
if (!check('build/fresh', 'HEAD 源码临时 tsc 构建成功（exit 0）', builtOk, TSC)) {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-c3-skills-custombin'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { SKILLS_CUSTOMBIN_MODULE_NAME, mountSkillsCustomBinModule } = await imp('modules/skills-custombin.js');

// 装配：core 99 基线重放 → C2 → skills.custombin（I-1 追加；磁盘面 = 临时目录）
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-skillbin-'));
const customRoot = join(dataDir, 'skills', 'custom');
const trashRoot = join(dataDir, 'skills', '.trash');
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const mounted = mountSkillsCustomBinModule(router, { customRoot, trashRoot });

const call = async (method, path, body) => {
  const resolved = router.resolve(method, path.split('?')[0]);
  if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
  try {
    return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
  } catch (err) {
    return { thrown: true, message: err?.message, ...err };
  }
};

// ---------------------------------------------------------------------------
// 2) mount：105 条 + 追加位 + 前 99 sha + capability 簿记
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
const EXPECTED_TAIL = [
  'POST /v1/juscite.skills.custombin/skills',
  'GET /v1/juscite.skills.custombin/skills',
  'DELETE /v1/juscite.skills.custombin/skills/:id',
  'POST /v1/juscite.skills.custombin/skills/:id/restore',
];
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 105（core 99 + C2 2 + custombin 4）', lines.length === 105, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  check('mount/tail-pos', 'custombin 4 条逐位追加在 [101..104]', EXPECTED_TAIL.every((want, i) => lines[101 + i] === want), JSON.stringify(lines.slice(101, 105)));
  check('mount/prefix', 'custombin 路由均带 /v1/juscite.skills.custombin/ 前缀（module_route_prefix 校验面）',
    lines.slice(101, 105).every((l) => l.includes('/v1/juscite.skills.custombin/')), JSON.stringify(lines.slice(101, 105)));
  check('mount/capability', 'capability 簿记 1 条（juscite.skills.custombin.trash，executor=runtime）',
    JSON.stringify(mounted.host.capabilitiesOf(SKILLS_CUSTOMBIN_MODULE_NAME)) === JSON.stringify([{ id: 'juscite.skills.custombin.trash', title: 'Custom skills with trash (save/list/delete/restore)', executor: 'runtime', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } }]),
    JSON.stringify(mounted.host.capabilitiesOf(SKILLS_CUSTOMBIN_MODULE_NAME)));
}

// ---------------------------------------------------------------------------
// 3) save：写盘 / 重复 409 / 负向
// ---------------------------------------------------------------------------
console.log('== 3) saveCustom ==');
{
  const meta = await call('POST', '/v1/juscite.skills.custombin/skills', { id: 'probe-skill', title: '探针技能', content: '# 探针技能\n\n合成材料正文。' });
  check('save/meta', 'POST skills → {id,title,createdAt} 回执', meta?.id === 'probe-skill' && meta?.title === '探针技能' && typeof meta?.createdAt === 'number', JSON.stringify(meta));
  check('save/disk', '磁盘落位 <customRoot>/probe-skill/：SKILL.md + manifest.json 双文件', existsSync(join(customRoot, 'probe-skill', 'SKILL.md')) && existsSync(join(customRoot, 'probe-skill', 'manifest.json')), join(customRoot, 'probe-skill'));

  const dup = await call('POST', '/v1/juscite.skills.custombin/skills', { id: 'probe-skill', title: '重复', content: 'x' });
  check('save/dup-409', '重复 save 同 id → conflict(409)', dup?.code === 'conflict' && dup?.status === 409, JSON.stringify({ code: dup?.code, status: dup?.status }));

  const bad = await call('POST', '/v1/juscite.skills.custombin/skills', { id: 'no-content', title: '缺正文' });
  check('save/bad-body', '缺 content → validation_error(400)', bad?.code === 'validation_error' && bad?.status === 400, JSON.stringify({ code: bad?.code, status: bad?.status }));
}

// ---------------------------------------------------------------------------
// 4) list：磁盘读
// ---------------------------------------------------------------------------
console.log('== 4) list ==');
{
  const list = await call('GET', '/v1/juscite.skills.custombin/skills', undefined);
  check('list/hit', 'GET skills → 命中 probe-skill（磁盘 manifest 读，count=1）',
    Array.isArray(list?.skills) && list.skills.length === 1 && list.skills[0]?.id === 'probe-skill', JSON.stringify(list));
}

// ---------------------------------------------------------------------------
// 5) trash：删入回收站
// ---------------------------------------------------------------------------
console.log('== 5) deleteCustom (trash) ==');
{
  const del = await call('DELETE', '/v1/juscite.skills.custombin/skills/probe-skill', undefined);
  check('trash/delete', 'DELETE /skills/:id → {deleted:true, trashEntry:<id>.<ts>}（undoToken 语义）', del?.deleted === true && typeof del?.trashEntry === 'string' && del.trashEntry.startsWith('probe-skill.'), JSON.stringify(del));
  const list = await call('GET', '/v1/juscite.skills.custombin/skills', undefined);
  check('trash/list-empty', '删除后列表空 + custom 目录空', list?.count === 0 && readdirSync(customRoot).length === 0, JSON.stringify(list));
  check('trash/dir', '回收站目录含条目（trashRoot 列表 1 条）', readdirSync(trashRoot).length === 1, readdirSync(trashRoot).join(','));

  const nf = await call('DELETE', '/v1/juscite.skills.custombin/skills/ghost-skill', undefined);
  check('trash/delete-404', 'DELETE 不存在 id → not_found(404)', nf?.code === 'not_found' && nf?.status === 404, JSON.stringify({ code: nf?.code, status: nf?.status }));
}

// ---------------------------------------------------------------------------
// 6) restore：恢复 / 歧义拒绝 / 路径守卫
// ---------------------------------------------------------------------------
console.log('== 6) restoreCustom ==');
{
  const restored = await call('POST', '/v1/juscite.skills.custombin/skills/probe-skill/restore', undefined);
  check('restore/ok', 'POST /skills/:id/restore → meta 回执（列表恢复命中）', restored?.id === 'probe-skill' && typeof restored?.createdAt === 'number', JSON.stringify(restored));

  const again = await call('POST', '/v1/juscite.skills.custombin/skills/probe-skill/restore', undefined);
  check('restore/exists-409', '已在 custom root 再 restore → conflict(409)', again?.code === 'conflict' && again?.status === 409, JSON.stringify({ code: again?.code, status: again?.status }));

  const missing = await call('POST', '/v1/juscite.skills.custombin/skills/ghost-skill/restore', undefined);
  check('restore/missing-404', '不在回收站 restore → not_found(404)', missing?.code === 'not_found' && missing?.status === 404, JSON.stringify({ code: missing?.code, status: missing?.status }));

  // 歧义：save → del → save → del（两代回收站条目）→ restore 不猜，409 具名
  await call('DELETE', '/v1/juscite.skills.custombin/skills/probe-skill', undefined);
  await call('POST', '/v1/juscite.skills.custombin/skills', { id: 'probe-skill', title: '二代目', content: 'x' });
  await call('DELETE', '/v1/juscite.skills.custombin/skills/probe-skill', undefined);
  const ambiguous = await call('POST', '/v1/juscite.skills.custombin/skills/probe-skill/restore', undefined);
  check('restore/ambiguous-409', '两代回收站条目 restore → conflict(409) 歧义拒绝（不猜——EXACT 纪律同款）',
    ambiguous?.code === 'conflict' && String(ambiguous?.message).includes('ambiguous'), JSON.stringify({ code: ambiguous?.code, msg: ambiguous?.message }));

  const badId = await call('POST', '/v1/juscite.skills.custombin/skills/..%2Fx/restore', undefined);
  check('restore/path-guard', '坏 id（%2F 穿越段）→ validation_error(400)（路径守卫 assertSafeSkillId）', badId?.code === 'validation_error', JSON.stringify({ code: badId?.code, msg: badId?.message }));
}

// ---------------------------------------------------------------------------
// 7) dispose
// ---------------------------------------------------------------------------
console.log('== 7) dispose ==');
{
  mounted.host.disposeModule(SKILLS_CUSTOMBIN_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule(custombin) 后路由表还原 101（只移除自己不重排）',
    lines.length === 101 && lines[99] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `len=${lines.length} at99=${lines[99]} at100=${lines[100]}`);
  check('dispose/status', '模块状态 = disposed（可观测）', mounted.host.statusesList().find((s) => s.id === SKILLS_CUSTOMBIN_MODULE_NAME)?.status === 'disposed');
}

// ---------------------------------------------------------------------------
// 8) spawn：stub runtime HTTP 全链（HEAD 构建直跑，真实装配态）
// ---------------------------------------------------------------------------
console.log('== 8) spawn: HTTP full chain (HEAD build serve-entry) ==');
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '18991', '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: 'http://127.0.0.1:18991', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  try {
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY，真实装配态）', Boolean(ready), rt.stderr.slice(-200))) {
      const post = await req(rt, '/v1/juscite.skills.custombin/skills', { method: 'POST', body: { id: 'spawn-skill', title: 'spawn技能', content: '# spawn' } });
      check('spawn/save-200', 'HTTP POST skills → 200 {id,title}', post.status === 200 && post.json?.id === 'spawn-skill', `${post.status} ${JSON.stringify(post.json).slice(0, 160)}`);
      const list = await req(rt, '/v1/juscite.skills.custombin/skills');
      check('spawn/list', 'HTTP GET skills 命中 spawn-skill', list.status === 200 && Array.isArray(list.json?.skills) && list.json.skills.some((s) => s.id === 'spawn-skill'), `${list.status} ${JSON.stringify(list.json).slice(0, 160)}`);
      const disk = join(rt.dataDir, 'skills', 'custom', 'spawn-skill', 'SKILL.md');
      check('spawn/disk-landing', '真实装配态磁盘落 <dataDir>/skills/custom/spawn-skill/SKILL.md（§5.4.2 第三层文件区）', existsSync(disk), disk);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-skills-custombin'));
