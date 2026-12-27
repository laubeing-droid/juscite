/**
 * M14 MCP 中心（jc 内置一方）——juris-calculus jc/5.0 stdio 公开面适配。
 * 路由 I-1 前缀 /v1/juscite.mcp.jc/。
 */
import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHost, ModuleHostError } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import { parseCommandLine } from './mcp-center.js';
import { mountRouteTable, mountSingleModule, sha256Hex } from '../shared/runtime-utils.js';

export const JC_MODULE_NAME = 'juscite.mcp.jc';
export const JC_SCHEMA_VERSION = 'jc/5.0';

export interface JcManifestAnchor { path: string; sha256: string; schemaVersion: string | null; toolNames: string[] }
interface JcStdioDeps { repoRoot?: string; pythonLauncher: string; protocolVersion: string; timeoutMs: number }
interface JcRpcResponse { id?: unknown; result?: Record<string, unknown>; error?: { code: number; message: string } }
export interface JcModuleHandle { module: RuntimeModule; repoRoot(): string | undefined }
type JcConfig = { repoRoot?: string; pythonLauncher?: string; protocolVersion?: string; timeoutMs?: number };

export function readJcManifest(repoRoot: string): JcManifestAnchor {
  const p = join(repoRoot, 'mcp_manifest.json');
  if (!existsSync(p)) throw new RuntimeApiError('capability_unavailable', `juris-calculus manifest not found at repo root: ${repoRoot}`, 503);
  const raw = readFileSync(p);
  let doc: unknown;
  try { doc = JSON.parse(raw.toString('utf8')); }
  catch { throw new RuntimeApiError('internal_error', 'juris-calculus mcp_manifest.json is not valid JSON', 500); }
  const tools = (doc as { tools?: { name?: unknown }[] }).tools;
  if (!Array.isArray(tools)) throw new RuntimeApiError('internal_error', 'juris-calculus mcp_manifest.json has no tools array', 500);
  const toolNames = tools.map((t) => (typeof t?.name === 'string' ? t.name : '')).filter(Boolean);
  const caps = tools.find((t) => t?.name === 'jc_capabilities') as
    | { outputSchema?: { $defs?: { MCPCapabilitiesOutputV4?: { properties?: { schema_version?: { const?: string } } } } } } | undefined;
  const schemaVersion = caps?.outputSchema?.$defs?.MCPCapabilitiesOutputV4?.properties?.schema_version?.const ?? null;
  return { path: p, sha256: sha256Hex(raw), schemaVersion, toolNames };
}

function drainRpcLines(
  bufRef: { buf: string }, wanted: Set<number>, responses: Map<number, Record<string, unknown>>, finish: (err?: Error) => void,
): void {
  for (;;) {
    const nl = bufRef.buf.indexOf('\n');
    if (nl < 0) break;
    const line = bufRef.buf.slice(0, nl).trim();
    bufRef.buf = bufRef.buf.slice(nl + 1);
    if (!line) continue;
    try {
      const msg = JSON.parse(line) as JcRpcResponse;
      if (typeof msg.id === 'number' && wanted.has(msg.id)) {
        if (msg.error) return finish(new Error(`jc stdio json-rpc error ${msg.error.code}: ${msg.error.message}`));
        responses.set(msg.id, msg.result ?? {});
        if (responses.size === wanted.size) return finish();
      }
    } catch { /* ignore non-JSON lines */ }
  }
}

async function jcStdioCall(
  deps: JcStdioDeps, calls: { id: number; method: string; params: Record<string, unknown> }[],
): Promise<Map<number, Record<string, unknown>>> {
  const launcher = parseCommandLine(deps.pythonLauncher);
  const child = spawn(launcher[0]!, [...launcher.slice(1), join(deps.repoRoot!, 'mcp_server.py')], { cwd: deps.repoRoot, stdio: ['pipe', 'pipe', 'pipe'] });
  const responses = new Map<number, Record<string, unknown>>();
  const wanted = new Set([0, ...calls.map((c) => c.id)]);
  const bufRef = { buf: '' };
  let stderr = '';
  return await new Promise<Map<number, Record<string, unknown>>>((resolve, reject) => {
    let settled = false;
    const t = setTimeout(() => finish(new Error(`jc stdio session timed out after ${deps.timeoutMs}ms`)), deps.timeoutMs);
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(t);
      try { child.kill(); } catch {}
      try { child.stdin?.destroy(); } catch {}
      try { child.stdout?.destroy(); } catch {}
      try { child.stderr?.destroy(); } catch {}
      if (err) reject(err); else resolve(responses);
    };
    child.stdout.on('data', (d) => { bufRef.buf += String(d); drainRpcLines(bufRef, wanted, responses, finish); });
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('error', (err) => finish(new Error(`jc stdio spawn failed: ${String(err)}`)));
    child.on('close', (code) => finish(responses.size < wanted.size ? new Error(`jc stdio server exited ${code} before all responses (stderr: ${stderr.slice(-200)})`) : undefined));
    const init = { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: deps.protocolVersion, capabilities: {}, clientInfo: { name: 'juscite-runtime', version: '0.3.0' } } };
    child.stdin.write(`${JSON.stringify(init)}\n`);
    for (const c of calls) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: c.id, method: c.method, params: c.params })}\n`);
    child.stdin.end();
  });
}

async function handleJcRegistry(deps: JcStdioDeps) {
  const manifest = readJcManifest(deps.repoRoot!);
  const out = await jcStdioCall(deps, [{ id: 1, method: 'tools/list', params: {} }]);
  const listed = out.get(1)?.tools;
  if (!Array.isArray(listed)) throw new RuntimeApiError('provider_unavailable', 'jc tools/list returned no tools array', 503);
  const serverInfo = out.get(0)?.serverInfo ?? (out.get(1) as { serverInfo?: unknown } | undefined)?.serverInfo ?? null;
  return { serverInfo, tools: listed, manifest: { sha256: manifest.sha256, schemaVersion: manifest.schemaVersion, toolNames: manifest.toolNames } };
}

async function handleJcInvoke(deps: JcStdioDeps, name: string, body: unknown) {
  const manifest = readJcManifest(deps.repoRoot!);
  if (!manifest.toolNames.includes(name)) throw new RuntimeApiError('not_found', `jc tool not in manifest (EXACT-NAME): ${name}`, 404);
  const args = (body as Record<string, unknown> | undefined)?.arguments;
  if (args !== undefined && (args === null || typeof args !== 'object' || Array.isArray(args))) {
    throw new RuntimeApiError('validation_error', 'invoke body arguments must be an object', 400);
  }
  const out = await jcStdioCall(deps, [{ id: 1, method: 'tools/call', params: { name, arguments: args ?? {} } }]);
  const r = out.get(1) as { content?: unknown; structuredContent?: unknown; isError?: boolean } | undefined;
  if (!r || typeof r !== 'object') throw new RuntimeApiError('provider_unavailable', 'jc tools/call returned no result', 503);
  return { name, isError: r.isError === true, structuredContent: r.structuredContent ?? null, content: r.content ?? [] };
}

export function createMcpJcModule(deps: { repoRoot?: string; pythonLauncher?: string }): JcModuleHandle {
  let repoRoot = deps.repoRoot;
  const module: RuntimeModule<JcConfig> = {
    name: JC_MODULE_NAME,
    Config: {
      type: 'object',
      properties: {
        repoRoot: { type: 'string', description: 'juris-calculus 仓根（含 mcp_server.py 与 mcp_manifest.json）；缺省 = capability unavailable、面 503 fail-closed' },
        pythonLauncher: { type: 'string', description: 'Python 启动器命令行（支持引号中的空格路径，如 py -3 或 "C:/Program Files/Python/python.exe"）；改变 stdio 会话的拉起方式' },
        protocolVersion: { type: 'string', default: '2024-11-05', description: 'MCP initialize 的 protocolVersion；改变握手声明' },
        timeoutMs: { type: 'number', minimum: 1000, maximum: 120000, default: 30000, description: '单次 stdio 会话超时；超时 → 503 具名' },
      },
    },
    inject: [],
    apply(ctx: ModuleContext, config: JcConfig): void {
      if (config.repoRoot !== undefined) {
        if (typeof config.repoRoot !== 'string' || !config.repoRoot.trim()) {
          throw new ModuleHostError('module_config_invalid', `${JC_MODULE_NAME}: repoRoot must be a non-empty string when present`);
        }
        repoRoot = config.repoRoot;
      }
      const sessionDeps = (): JcStdioDeps => {
        if (!repoRoot || !existsSync(join(repoRoot, 'mcp_server.py'))) {
          throw new RuntimeApiError('capability_unavailable', 'juris-calculus public face is not configured (set Config.repoRoot to the repo root containing mcp_server.py)', 503);
        }
        return { repoRoot, pythonLauncher: config.pythonLauncher ?? deps.pythonLauncher ?? 'py -3', protocolVersion: config.protocolVersion ?? '2024-11-05', timeoutMs: config.timeoutMs ?? 30_000 };
      };
      const ready = !!repoRoot && existsSync(join(repoRoot, 'mcp_server.py')) && existsSync(join(repoRoot, 'mcp_manifest.json'));
      ctx.capabilities.register({ id: 'juscite.mcp.jc.face', title: 'Juris Calculus (jc/5.0 public MCP stdio face)', executor: 'runtime', scope: 'turn', policy: 'auto', state: ready ? { status: 'available', enabled: true } : { status: 'unavailable', enabled: false } });
      mountRouteTable(ctx, [
        ['GET', '/v1/juscite.mcp.jc/registry', () => handleJcRegistry(sessionDeps())],
        ['POST', '/v1/juscite.mcp.jc/tools/:name/invoke', (_req, match, body) => handleJcInvoke(sessionDeps(), match.params.name ?? '', body)],
      ]);
    },
  };
  return { module: module as RuntimeModule, repoRoot: () => repoRoot };
}

export function mountMcpJcModule(router: Router, deps: { repoRoot?: string; pythonLauncher?: string }): { host: ModuleHost } {
  return { host: mountSingleModule(router, createMcpJcModule(deps).module, 'mcp jc') };
}
