#!/usr/bin/env node
/**
 * probe-c3-jc — C3 续批 M14 MCP 中心（juscite.mcp.jc，juris-calculus 公开面）落地门。
 * 设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M14 + §5.7 **强适配**
 * jc/5.0 公开面 + U-15 落地（本机实测消解）：
 *   - 传输形态 = MCP stdio（newline-delimited JSON-RPC，mcp.py run_stdio）；
 *   - 每调用一进程、零会话保持（JC 无状态只算口径照抄）；
 *   - tools/list = mcp_manifest.json 派生（4 工具 EXACT 名）；本机未配置
 *     runtime 信任材料 → tools/call 具名 RUNTIME_NOT_CONFIGURED（公开面
 *     fail-closed 语义，原样透传不吞不改；配置后同路径直接转绿零改码）。
 *
 * 断言：
 *   1. build        HEAD 临时 tsc 构建；
 *   2. mount        core 99 + C2 2 + jc 2 = 101；2 条逐位追加（I-1）；
 *                   前 99 sha == 基线；
 *   3. failclosed   无 repoRoot → 面 503 capability_unavailable；
 *   4. registry     GET registry（活 initialize+tools/list）→ serverInfo.name
 *                   = juris-calculus；4 工具 EXACT 名与 manifest 一致；
 *                   manifest 锚 sha256(64hex) + schemaVersion = jc/5.0；
 *   5. invoke       POST tools/jc_capabilities/invoke → isError=true +
 *                   structuredContent.error.code=RUNTIME_NOT_CONFIGURED
 *                   （本机 fail-closed 具名透传）；EXACT-NAME 守卫：非清单名
 *                   → 404；坏 arguments → 400；
 *   6. dispose      disposeModule 后路由表还原 101；
 *   7. spawn        stub runtime HTTP 全链（JUSCITE_JC_ROOT 聚合）：
 *                   GET registry → 200 4 工具。
 *
 * 用法：node probes/probe-c3-jc.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

// 本机公开面锚（2026-11-18 实测）：juris-calculus 仓根
const JC_ROOT = process.env.JUSCITE_PROBE_JC_ROOT ?? ''; // 业主裁定 2026-11-18：外部仓实测默认关闭（显式设 JUSCITE_PROBE_JC_ROOT 才碰仓）
const EXTERNAL_LIVE = JC_ROOT.length > 0;
if (!EXTERNAL_LIVE) console.log('[skip] 外部仓实测段（4-5/7）关闭：不设 JUSCITE_PROBE_JC_ROOT 就不碰业主仓');
const PY_LAUNCHER = process.platform === 'win32' ? 'py -3' : 'python3';
const JC_TOOL_NAMES = ['jc_capabilities', 'jc_evaluate', 'jc_verify_run', 'jc_read_artifact'];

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

console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-c3-jc-${process.pid}`);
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
  process.exit(finish('probe-c3-jc'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { JC_MODULE_NAME, mountMcpJcModule } = await imp('modules/mcp-jc.js');

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-jc-'));
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});

const call = async (method, path, body) => {
  const resolved = router.resolve(method, path.split('?')[0]);
  if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
  try {
    return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
  } catch (err) {
    return { thrown: true, ...err };
  }
};

// ---------------------------------------------------------------------------
// 3) fail-closed：无 repoRoot
// ---------------------------------------------------------------------------
console.log('== 3) fail-closed without repoRoot ==');
{
  const bare = mountMcpJcModule(router, {});
  const denied = await call('GET', '/v1/juscite.mcp.jc/registry', undefined);
  check('failclosed/503', '无 repoRoot → 面 503 capability_unavailable（模块照常启动，fail-closed）',
    denied?.code === 'capability_unavailable' && denied?.status === 503, JSON.stringify({ code: denied?.code, status: denied?.status }));
  bare.host.disposeModule(JC_MODULE_NAME);
}

// ---------------------------------------------------------------------------
// 2) mount（配齐 repoRoot）
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
const JC_ROUTES = [
  'GET /v1/juscite.mcp.jc/registry',
  'POST /v1/juscite.mcp.jc/tools/:name/invoke',
];
const mounted = mountMcpJcModule(router, { repoRoot: JC_ROOT, pythonLauncher: PY_LAUNCHER });
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 103（core 99 + C2 2 + jc 2）', lines.length === 103, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  check('mount/tail-pos', 'jc 2 条逐位追加在 C2 之后：[101..102]', JC_ROUTES.every((want, i) => lines[101 + i] === want),
    JSON.stringify(lines.slice(101, 103)));
}

// ---------------------------------------------------------------------------
// 4) registry：活 tools/list（零重造声明）+ manifest 锚
// ---------------------------------------------------------------------------
if (EXTERNAL_LIVE) {
console.log('== 4) registry via live stdio ==');
{
  const reg = await call('GET', '/v1/juscite.mcp.jc/registry', undefined);
  check('registry/server', 'serverInfo.name = juris-calculus（活 stdio 会话）', reg?.serverInfo?.name === 'juris-calculus', JSON.stringify(reg?.serverInfo));
  const names = Array.isArray(reg?.tools) ? reg.tools.map((t) => t.name).sort() : [];
  check('registry/tools-exact', 'tools/list = 4 工具 EXACT 名（jc_capabilities/jc_evaluate/jc_verify_run/jc_read_artifact）',
    JSON.stringify(names) === JSON.stringify([...JC_TOOL_NAMES].sort()), JSON.stringify(names));
  check('registry/manifest-sha', 'manifest 锚 sha256 = 64 hex（只读声明面）', typeof reg?.manifest?.sha256 === 'string' && /^[0-9a-f]{64}$/.test(reg.manifest.sha256), String(reg?.manifest?.sha256).slice(0, 16));
  check('registry/schema-version', 'manifest.schemaVersion = jc/5.0（jc_capabilities.outputSchema const）', reg?.manifest?.schemaVersion === 'jc/5.0', String(reg?.manifest?.schemaVersion));
  check('registry/manifest-tools', 'manifest.toolNames 与 tools/list 一致（零漂移）',
    JSON.stringify([...(reg?.manifest?.toolNames ?? [])].sort()) === JSON.stringify([...JC_TOOL_NAMES].sort()), JSON.stringify(reg?.manifest?.toolNames));
}

// ---------------------------------------------------------------------------
// 5) invoke：tools/call 透传（本机 fail-closed 具名行为）+ EXACT-NAME 守卫
// ---------------------------------------------------------------------------
console.log('== 5) invoke via live stdio ==');
{
  const caps = await call('POST', '/v1/juscite.mcp.jc/tools/jc_capabilities/invoke', { arguments: {} });
  check('invoke/failclosed-passthrough', 'jc_capabilities → isError=true + structuredContent.error.code=RUNTIME_NOT_CONFIGURED（本机无 runtime 信任材料：公开面 fail-closed 具名透传，不吞不改）',
    caps?.isError === true && caps?.structuredContent?.error?.code === 'RUNTIME_NOT_CONFIGURED', JSON.stringify(caps?.structuredContent).slice(0, 200));
  const unknownTool = await call('POST', '/v1/juscite.mcp.jc/tools/not_a_jc_tool/invoke', { arguments: {} });
  check('invoke/exact-name', '非清单工具名 → 404 not_found（EXACT-NAME 守卫，禁前缀猜测）',
    unknownTool?.code === 'not_found' && unknownTool?.status === 404, JSON.stringify({ code: unknownTool?.code }));
  const badArgs = await call('POST', '/v1/juscite.mcp.jc/tools/jc_evaluate/invoke', { arguments: 'not-an-object' });
  check('invoke/bad-args', 'arguments 非对象 → 400 validation_error', badArgs?.code === 'validation_error', JSON.stringify({ code: badArgs?.code }));
  const evalCall = await call('POST', '/v1/juscite.mcp.jc/tools/jc_evaluate/invoke', { arguments: {} });
  check('invoke/stateless-second', '第二次独立会话（无状态只算）→ 仍具名响应（structuredContent.error.code 非空串）',
    evalCall?.isError === true && typeof evalCall?.structuredContent?.error?.code === 'string' && evalCall.structuredContent.error.code.length > 0,
    JSON.stringify(evalCall?.structuredContent).slice(0, 200));
}

// ---------------------------------------------------------------------------
// 6) dispose
// ---------------------------------------------------------------------------
}
console.log('== 6) dispose ==');
{
  mounted.host.disposeModule(JC_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule 后路由表还原 101（C2 保留，只移除自己）',
    lines.length === 101 && lines[99] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `len=${lines.length}`);
  check('dispose/status', '模块状态 = disposed', mounted.host.statusesList().find((s) => s.id === JC_MODULE_NAME)?.status === 'disposed');
}

// ---------------------------------------------------------------------------
// 7) spawn：stub runtime HTTP 全链
// ---------------------------------------------------------------------------
if (EXTERNAL_LIVE) {
console.log('== 7) spawn: HTTP full chain (HEAD build serve-entry) ==');
const spawnHeadRt = ({ port, extraEnv = {} }) => {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-jc-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', String(port), '--data-dir', dir], {
    env: {
      ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub',
      JUSCITE_JC_ROOT: JC_ROOT, JUSCITE_PYTHON_LAUNCHER: PY_LAUNCHER, ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: `http://127.0.0.1:${port}`, token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  return rt;
};
{
  const rt = spawnHeadRt({ port: 18992 });
  try {
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), rt.stderr.slice(-200))) {
      const reg = await req(rt, '/v1/juscite.mcp.jc/registry');
      check('spawn/registry-200', 'HTTP GET registry → 200，4 工具 EXACT 名 + jc/5.0（env 聚合 JUSCITE_JC_ROOT 生效）',
        reg.status === 200 && reg.json?.serverInfo?.name === 'juris-calculus' && Array.isArray(reg.json?.tools) && reg.json.tools.length === 4 && reg.json?.manifest?.schemaVersion === 'jc/5.0',
        `${reg.status} ${JSON.stringify(reg.json).slice(0, 200)}`);
      const inv = await req(rt, '/v1/juscite.mcp.jc/tools/jc_capabilities/invoke', { method: 'POST', body: { arguments: {} } });
      check('spawn/invoke-200', 'HTTP invoke → 200 isError 透传（RUNTIME_NOT_CONFIGURED 具名）',
        inv.status === 200 && inv.json?.isError === true && inv.json?.structuredContent?.error?.code === 'RUNTIME_NOT_CONFIGURED',
        `${inv.status} ${JSON.stringify(inv.json).slice(0, 160)}`);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
}
process.exit(finish('probe-c3-jc'));
