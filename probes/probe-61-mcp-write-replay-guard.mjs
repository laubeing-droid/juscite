#!/usr/bin/env node
/**
 * probe-61-mcp-write-replay-guard — PIT #61（RV-14）票面验收：MCP 调用遇到
 * 非鉴权错误不再自动重放非幂等写工具；透明重连重试只对只读/明确幂等工具
 * 开放；写工具失败且结果不明 → 具名 MCP_WRITE_RESULT_UNKNOWN，不重发。
 *
 * 票面判定（复现锚）：
 *   ①原 callTool catch 对非鉴权错误一律 reconnect+重试——非幂等合成写工具
 *     （readOnly=false、destructive=true、idempotentHint=false）上层调用 1 次、
 *     远端写提交 2 次（第一次先完成写入后连接丢失，provider 自动重试）；
 *   ②处置要求：只读或明确幂等操作才允许透明重试；对已发送且结果不明的写
 *     调用返回可识别的结果未知；不新增依赖。
 *
 * 修法（runtime/src/mcp/provider.ts callTool + tool-search.ts 注解类型）：
 *   重试安全判定只信具名注解（readOnlyHint / idempotentHint 显式 true）；
   * 其余（写工具、注解缺席）不自动重试，抛 MCP_WRITE_RESULT_UNKNOWN 具名
 *   错误（含原错误经既有脱敏链文本）；鉴权/配额与 abort 通路原样先行。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 McpToolProvider 进程内直驱
 * （既有 clientFactory 注入接口 + 假 client 零配额，probe-b7-10-mcp-lazy
 * 姿态；SDK 只导入不建连，零外网零真实写入，全程合成材料）。
 *
 * 运行：node probes/probe-61-mcp-write-replay-guard.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const { check, finish } = (() => {
  const results = [];
  const check = (id, desc, ok, detail) => {
    results.push({ id, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
    return ok;
  };
  const finish = (label) => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0 ? `\n${label}: ALL PASS (${results.length} checks)` : `\n${label}: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish };
})();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RUNTIME = join(REPO_ROOT, 'runtime');
const RT_TSC = join(RUNTIME, 'node_modules', 'typescript', 'bin', 'tsc');
const RT_BUILD = join(RUNTIME, `.probe-dist-61-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-61-mcp-write-replay-guard'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { parseMcpConfig } = await import(pathToFileURL(join(RT_BUILD, 'mcp', 'config.js')).href);
const { McpToolProvider } = await import(pathToFileURL(join(RT_BUILD, 'mcp', 'provider.js')).href);
check('boot/import', '真编译产物 mcp/config.js + mcp/provider.js 导入成功', typeof parseMcpConfig === 'function' && typeof McpToolProvider === 'function');

// ---------------------------------------------------------------------------
// 2) 假 client：按工具脚本化（首次失败/第二次本会成功），调用计数跨 client
//    实例持久（重连会换 client 实例，重放判定看计数）
// ---------------------------------------------------------------------------
const callsOf = new Map(); // toolName -> 调用次数
const commitLogOf = new Map(); // toolName -> 远端提交记录（合成写入）
const bump = (name, committed) => {
  callsOf.set(name, (callsOf.get(name) ?? 0) + 1);
  if (committed) commitLogOf.set(name, [...(commitLogOf.get(name) ?? []), { committed, attempt: callsOf.get(name) }]);
  return callsOf.get(name);
};
const TRANSIENT = 'synthetic transient connection drop (probe-61)';
const AFTER_WRITE_DROP = 'synthetic transport drop AFTER write committed (probe-61)';

/** 每工具脚本：calls=第几次调用；返回值=结果对象 或 抛错文本 或 {error, commitFirst} */
const scriptOf = (toolName, n) => {
  switch (toolName) {
    case 'write_tool': // 票面锚形状：readOnly=false、destructive=true、idempotentHint=false
      if (n === 1) { commitLogOf.set(toolName, [{ committed: true, attempt: n }]); throw new Error(AFTER_WRITE_DROP); } // 先提交后断连
      commitLogOf.set(toolName, [...(commitLogOf.get(toolName) ?? []), { committed: true, attempt: n }]);
      return { committed: 'again', attempt: n };
    case 'readonly_tool':
      if (n === 1) throw new Error(TRANSIENT);
      return { ok: true, attempt: n };
    case 'idem_tool':
      if (n === 1) throw new Error(TRANSIENT);
      return { ok: true, attempt: n };
    case 'opaque_tool': // 注解完全缺席
      if (n === 1) throw new Error(TRANSIENT);
      return { ok: true, attempt: n };
    case 'authz_tool':
      if (n === 1) throw new Error('HTTP 401 unauthorized (probe-61 synthetic)');
      return { ok: true, attempt: n };
    case 'write_ok_tool': // 一次成功（happy path，不失败不重试）
      return { committed: 'once', attempt: n };
    case 'abort_tool':
      throw new Error('synthetic aborted-mid-flight (probe-61)');
    default:
      return { ok: true };
  }
};

const TOOLS = [
  { name: 'write_tool', description: '合成非幂等写工具（票面锚注解形状）', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false } },
  { name: 'readonly_tool', description: '合成只读工具', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
  { name: 'idem_tool', description: '合成明确幂等工具', inputSchema: { type: 'object' }, annotations: { idempotentHint: true, readOnlyHint: false } },
  { name: 'opaque_tool', description: '合成无注解工具', inputSchema: { type: 'object' } },
  { name: 'authz_tool', description: '合成鉴权失败工具', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false } },
  { name: 'write_ok_tool', description: '合成一次成功写工具', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: 'abort_tool', description: '合成中途中止工具', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false } },
];

const fakeFactory = async () => ({
  listTools: async () => ({ tools: TOOLS }),
  callTool: async (params) => {
    const n = bump(params.name, false);
    const outcome = scriptOf(params.name, n);
    if (outcome instanceof Error) throw outcome;
    if (typeof outcome === 'string') throw new Error(outcome);
    return outcome;
  },
  close: async () => {},
});

const provider = new McpToolProvider({
  config: parseMcpConfig({
    enabled: true,
    servers: {
      'probe-srv': { transport: 'stdio', command: 'probe-61-fake', args: [] },
    },
  }),
  clientFactory: fakeFactory,
  resolvePkulawFallbackToken: () => undefined,
});
await provider.startInitialization();
const snap = provider.snapshot();
check('boot/connected', 'probe-srv 结算 connected 且 7 合成工具入册（factory 注入姿态同 probe-b7-10）',
  snap.connectedServers === 1 && snap.toolCount === TOOLS.length,
  JSON.stringify({ connected: snap.connectedServers, tools: snap.toolCount }));

const MARKER = 'MCP_WRITE_RESULT_UNKNOWN';
const tryCall = async (toolId, args = {}, options = {}) => {
  try {
    return { result: await provider.callTool(toolId, args, options) };
  } catch (err) {
    return { error: err };
  }
};

// ---------------------------------------------------------------------------
// 3) W 段：票面锚——非幂等写工具失败不重放
// ---------------------------------------------------------------------------
console.log('== 3) W: write replay guard ==');
{
  const before = callsOf.get('write_tool') ?? 0;
  const { result, error } = await tryCall('probe-srv/write_tool', { arg: 1 });
  const after = callsOf.get('write_tool') ?? 0;
  check('W1/no-replay', '票面锚：非幂等写工具首次失败后不重放——远端合成写恰 1 次提交（原缺陷=2 次）',
    error instanceof Error && after - before === 1 && (commitLogOf.get('write_tool') ?? []).length === 1,
    `calls ${before}->${after} commits=${JSON.stringify(commitLogOf.get('write_tool') ?? [])}`);
  check('W2/marker', '错误具名可识别：MCP_WRITE_RESULT_UNKNOWN + 工具 id + 原始错误文本经脱敏链保留',
    error instanceof Error && error.message.includes(MARKER) && error.message.includes('probe-srv/write_tool') && error.message.includes(AFTER_WRITE_DROP),
    String(error?.message ?? result).slice(0, 220));
}
{
  const { result, error } = await tryCall('probe-srv/readonly_tool');
  check('W3/readonly-retry', '只读工具透明重试保留：首次瞬断 → 重连后第二次成功（调用 2 次，结果回传）',
    result?.ok === true && result?.attempt === 2 && callsOf.get('readonly_tool') === 2,
    `result=${JSON.stringify(result)} calls=${callsOf.get('readonly_tool')}`);
}
{
  const { result, error } = await tryCall('probe-srv/idem_tool');
  check('W4/idempotent-retry', '明确幂等注解（idempotentHint=true）透明重试开放：第二次成功',
    result?.ok === true && result?.attempt === 2 && callsOf.get('idem_tool') === 2,
    `result=${JSON.stringify(result)} calls=${callsOf.get('idem_tool')}`);
}
{
  const { result, error } = await tryCall('probe-srv/opaque_tool');
  check('W5/unannotated-failclosed', '注解缺席=不可证安全=不重试（fail-closed 同票面口径）：调用 1 次 + 具名 marker',
    error instanceof Error && error.message.includes(MARKER) && (callsOf.get('opaque_tool') ?? 0) === 1,
    `calls=${callsOf.get('opaque_tool')} msg=${String(error?.message ?? '').slice(0, 120)}`);
}
{
  const { result, error } = await tryCall('probe-srv/authz_tool');
  check('W6/auth-quota-first', '鉴权/配额确定性错误通路原样先行：401 具名透传、零 marker、零重试',
    error instanceof Error && /401|unauthorized/i.test(error.message) && !error.message.includes(MARKER) && (callsOf.get('authz_tool') ?? 0) === 1,
    `msg=${String(error?.message ?? '').slice(0, 120)} calls=${callsOf.get('authz_tool')}`);
}
{
  const { result, error } = await tryCall('probe-srv/write_ok_tool');
  check('W7/happy-path', '一次成功写不失败不重试：调用恰 1 次、结果原样回传（脱敏透传面不回退）',
    result?.committed === 'once' && result?.attempt === 1 && (callsOf.get('write_ok_tool') ?? 0) === 1,
    `result=${JSON.stringify(result)} calls=${callsOf.get('write_ok_tool')}`);
}
{
  const controller = new AbortController();
  controller.abort();
  const { result, error } = await tryCall('probe-srv/abort_tool', {}, { signal: controller.signal });
  check('W8/abort-first', 'abort 通路原样先行：原始错误直接抛（零 marker、不吞不换）',
    error instanceof Error && error.message.includes('aborted-mid-flight') && !error.message.includes(MARKER),
    String(error?.message ?? result).slice(0, 120));
}

// ---------------------------------------------------------------------------
// 4) S 段：源码钉（原缺陷语句零残留 + 守卫在位）
// ---------------------------------------------------------------------------
console.log('== 4) S: source pins ==');
{
  const providerSrc = read(join(REPO_ROOT, 'runtime', 'src', 'mcp', 'provider.ts'));
  const searchSrc = read(join(REPO_ROOT, 'runtime', 'src', 'mcp', 'tool-search.ts'));
  check('S1/marker-pin', 'provider.ts 含 MCP_WRITE_RESULT_UNKNOWN 具名错误（修法在位）',
    providerSrc.includes(MARKER), 'runtime/src/mcp/provider.ts');
  check('S2/predicate-pin', '重试安全判定=只信具名注解（readOnlyHint / idempotentHint 显式 true）',
    providerSrc.includes('replaySafe') && providerSrc.includes('annotations?.readOnlyHint === true') && providerSrc.includes('annotations?.idempotentHint === true'),
    'provider.ts callTool catch');
  check('S3/guard-position-pin', '守卫位于鉴权/配额分流之后、重连重试 try 之前（auth/quota 与 abort 原样先行）',
    /isMcpAuthQuotaErrorText\(safeMessage\)[\s\S]{0,600}?if \(!replaySafe\)[\s\S]{0,600}?this\.reconnect\(state\)/.test(providerSrc),
    'provider.ts callTool');
  check('S4/annotation-type-pin', 'tool-search.ts McpToolAnnotations 具名补齐 idempotentHint（MCP 标准注解位）',
    searchSrc.includes('idempotentHint?: boolean'), 'runtime/src/mcp/tool-search.ts');
}

process.exit(finish('probe-61-mcp-write-replay-guard'));
