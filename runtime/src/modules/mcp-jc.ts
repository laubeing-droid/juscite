/**
 * C3 续批 · M14 MCP 中心（jc 内置一方）——juris-calculus 公开面适配
 * （port-plan §5.3 M14 + §5.7 **强适配**：jc/5.0 公开面，U-15 落地）。
 *
 * 公开入口（2026-11-18 本机实测）：
 *   legal-cn-calculus 仓根（juris-calculus工作区/juris-calculus，MIT，
 *   Python ≥3.11,<3.13）
 *   ├─ mcp_manifest.json —— 工具声明清单（4 工具 EXACT 名：
 *   │   jc_capabilities / jc_evaluate / jc_verify_run / jc_read_artifact；
 *   │   jc_capabilities.outputSchema.schema_version const "jc/5.0"）
 *   └─ mcp_server.py —— MCP stdio 服务器（newline-delimited JSON-RPC；
 *       initialize → tools/list → tools/call；serverInfo.name =
 *       juris-calculus）。本模块实现 stdio 客户端与之对话，零 import 该仓
 *       实现、零算法复刻；每调用一进程、零会话保持（JC 无状态只算口径照抄）。
 *
 * U-15 判定（本机实测消解）：传输形态 = stdio（newline-delimited JSON-RPC，
 * mcp.py run_stdio）；调用鉴权 = 无（服务器无鉴权字段）；runtime 材料
 * （信任/时钟/审计库）由宿主经 JC_RUNTIME_FACTORY 注入——本机未配置时
 * tools/call 具名返回 structuredContent.error.code = RUNTIME_NOT_CONFIGURED
 * （公开面 fail-closed 语义，本模块原样透传不吞不改）；配置后同路径直接
 * 转绿，零代码变化。
 *
 * 【范围注记·已消账 2026-11-19】v2 §5.3 M14 的三方插件/自定义服务器/legacy
 * 导入/keychain 凭据 13 通道（#134-146）已随 B5 批5 落 mcp-center 模块
 * （runtime/src/modules/mcp-center.ts，juscite.mcp.center；#147 全量清单语义
 * 落其 GET /center，ER-C4-k 消解）；本模块保持 jc 内置一方登记 + registry/
 * invoke 两面不变。4 个 jc 工具的内核侧 EXACT 工具名接线现走请求级工具目录
 * （tools/pi-tool-catalog.ts 三真源，#165 S3）；旧 opencode.json 配置生成面
 * 随 #165 S2 清退退役（原「业主未圈」事项随之了结，终验报告具名）。
 *
 * 契约四件套：name / Config / inject / apply。路由 I-1 前缀
 * /v1/juscite.mcp.jc/。
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHost, ModuleHostError, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import { parseCommandLine } from './mcp-center.js';

export const JC_MODULE_NAME = 'juscite.mcp.jc';

export const JC_SCHEMA_VERSION = 'jc/5.0';

/** manifest 锚点（只读声明面；工具 EXACT 名的单一事实源）。 */
export interface JcManifestAnchor {
  path: string;
  sha256: string;
  schemaVersion: string | null;
  toolNames: string[];
}

/** 读 mcp_manifest.json（只读；sha256 锚 + 工具名）。 */
export function readJcManifest(repoRoot: string): JcManifestAnchor {
  const p = join(repoRoot, 'mcp_manifest.json');
  if (!existsSync(p)) {
    throw new RuntimeApiError('capability_unavailable', `juris-calculus manifest not found at repo root: ${repoRoot}`, 503);
  }
  const raw = readFileSync(p);
  let doc: unknown;
  try {
    doc = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new RuntimeApiError('internal_error', 'juris-calculus mcp_manifest.json is not valid JSON', 500);
  }
  const tools = (doc as { tools?: { name?: unknown }[] }).tools;
  if (!Array.isArray(tools)) {
    throw new RuntimeApiError('internal_error', 'juris-calculus mcp_manifest.json has no tools array', 500);
  }
  const toolNames = tools.map((t) => (typeof t?.name === 'string' ? t.name : '')).filter((s) => s.length > 0);
  // schema_version 锚自 jc_capabilities.outputSchema.$defs.MCPCapabilitiesOutputV4
  // .properties.schema_version.const（jc/5.0；outputSchema 顶层是 $ref）
  const caps = tools.find((t) => t?.name === 'jc_capabilities') as
    | { outputSchema?: { $defs?: { MCPCapabilitiesOutputV4?: { properties?: { schema_version?: { const?: string } } } } } }
    | undefined;
  const schemaVersion = caps?.outputSchema?.$defs?.MCPCapabilitiesOutputV4?.properties?.schema_version?.const ?? null;
  return { path: p, sha256: createHash('sha256').update(raw).digest('hex'), schemaVersion, toolNames };
}

interface JcStdioDeps {
  repoRoot?: string;
  pythonLauncher: string;
  protocolVersion: string;
  timeoutMs: number;
}

interface JcRpcResponse {
  id?: unknown;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

/** 一次 stdio 会话：initialize + 若干后续调用；按 id 配对响应；会话即弃
 * （JC 无状态只算）。服务器错误（JSON-RPC error）→ 具名 503。 */
async function jcStdioCall(deps: JcStdioDeps, calls: { id: number; method: string; params: Record<string, unknown> }[]): Promise<Map<number, Record<string, unknown>>> {
  const serverScript = join(deps.repoRoot!, 'mcp_server.py');
  const launcher = parseCommandLine(deps.pythonLauncher);
  const child = spawn(launcher[0]!, [...launcher.slice(1), serverScript], {
    cwd: deps.repoRoot,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const responses = new Map<number, Record<string, unknown>>();
  let stderr = '';
  let buf = '';
  // id 0 = initialize 的响应也要配对（serverInfo 锚）；calls 从 1 起
  const wanted = new Set([0, ...calls.map((c) => c.id)]);

  const done = new Promise<Map<number, Record<string, unknown>>>((resolve, reject) => {
    let settled = false;
    // #72（RV-25）: the timeout used to reject through a bare reject() that
    // bypassed finish() - the spawned child (and its pipes/listeners)
    // outlived the session. Every settle path (success / named error /
    // timeout) now goes through finish(): kill the child, close the pipes,
    // settle exactly once (late close/error frames after a settle are inert).
    const t = setTimeout(() => finish(new Error(`jc stdio session timed out after ${deps.timeoutMs}ms`)), deps.timeoutMs);
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(t);
      try { child.kill(); } catch {}
      try { child.stdin?.destroy(); } catch {}
      try { child.stdout?.destroy(); } catch {}
      try { child.stderr?.destroy(); } catch {}
      if (err) reject(err);
      else resolve(responses);
    };
    child.stdout.on('data', (d) => {
      buf += String(d);
      for (;;) {
        const nl = buf.indexOf('\n');
        if (nl < 0) break;
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line) as JcRpcResponse;
          if (typeof msg.id === 'number' && wanted.has(msg.id)) {
            if (msg.error) {
              finish(new Error(`jc stdio json-rpc error ${msg.error.code}: ${msg.error.message}`));
              return;
            }
            responses.set(msg.id, msg.result ?? {});
            if (responses.size === wanted.size) {
              finish();
              return;
            }
          }
        } catch {
          // 非 JSON 行（理论上 run_stdio 只出 JSON）忽略，等目标 id
        }
      }
    });
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('error', (err) => finish(new Error(`jc stdio spawn failed: ${String(err)}`)));
    child.on('close', (code) => {
      if (responses.size < wanted.size) {
        finish(new Error(`jc stdio server exited ${code} before all responses (stderr: ${stderr.slice(-200)})`));
      } else {
        finish();
      }
    });
    // 发 initialize + 后续调用（run_stdio 按 newline-delimited JSON-RPC 逐行处理）
    const init = { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: deps.protocolVersion, capabilities: {}, clientInfo: { name: 'juscite-runtime', version: '0.3.0' } } };
    child.stdin.write(`${JSON.stringify(init)}\n`);
    for (const c of calls) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: c.id, method: c.method, params: c.params })}\n`);
    }
    child.stdin.end();
  });

  return await done;
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface JcModuleHandle {
  module: RuntimeModule;
  repoRoot(): string | undefined;
}

/** 工厂：deps.repoRoot = juris-calculus 仓根（Config 初值；缺省 = 面
 * fail-closed unavailable）。 */
export function createMcpJcModule(deps: { repoRoot?: string; pythonLauncher?: string }): JcModuleHandle {
  let repoRoot = deps.repoRoot;

  const module: RuntimeModule<{
    repoRoot?: string;
    pythonLauncher?: string;
    protocolVersion?: string;
    timeoutMs?: number;
  }> = {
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
    apply(ctx: ModuleContext, config: { repoRoot?: string; pythonLauncher?: string; protocolVersion?: string; timeoutMs?: number }): void {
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
        return {
          repoRoot,
          pythonLauncher: config.pythonLauncher ?? deps.pythonLauncher ?? 'py -3',
          protocolVersion: config.protocolVersion ?? '2024-11-05',
          timeoutMs: config.timeoutMs ?? 30_000,
        };
      };
      const ready = !!repoRoot && existsSync(join(repoRoot, 'mcp_server.py')) && existsSync(join(repoRoot, 'mcp_manifest.json'));

      ctx.capabilities.register({
        id: 'juscite.mcp.jc.face',
        title: 'Juris Calculus (jc/5.0 public MCP stdio face)',
        executor: 'runtime',
        scope: 'turn',
        policy: 'auto',
        state: ready ? { status: 'available', enabled: true } : { status: 'unavailable', enabled: false },
      });

      // GET /registry —— 活登记面：initialize + tools/list（零重造声明）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.mcp.jc/registry',
        handler: async () => {
          const deps2 = sessionDeps();
          const manifest = readJcManifest(deps2.repoRoot!);
          const out = await jcStdioCall(deps2, [{ id: 1, method: 'tools/list', params: {} }]);
          const listed = out.get(1)?.tools;
          if (!Array.isArray(listed)) {
            throw new RuntimeApiError('provider_unavailable', 'jc tools/list returned no tools array', 503);
          }
          const serverInfo = out.get(0)?.serverInfo ?? (out.get(1) as { serverInfo?: unknown } | undefined)?.serverInfo ?? null;
          return {
            serverInfo,
            tools: listed,
            manifest: { sha256: manifest.sha256, schemaVersion: manifest.schemaVersion, toolNames: manifest.toolNames },
          };
        },
      });
      // POST /tools/:name/invoke —— tools/call 透传（isError/error 原样，
      // RUNTIME_NOT_CONFIGURED 等公开面 fail-closed 语义不吞不改）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.mcp.jc/tools/:name/invoke',
        handler: async (_req, match, body) => {
          const deps2 = sessionDeps();
          const name = match.params.name ?? '';
          const manifest = readJcManifest(deps2.repoRoot!);
          if (!manifest.toolNames.includes(name)) {
            throw new RuntimeApiError('not_found', `jc tool not in manifest (EXACT-NAME): ${name}`, 404);
          }
          const args = (body as Record<string, unknown> | undefined)?.arguments;
          if (args !== undefined && (args === null || typeof args !== 'object' || Array.isArray(args))) {
            throw new RuntimeApiError('validation_error', 'invoke body arguments must be an object', 400);
          }
          const out = await jcStdioCall(deps2, [{ id: 1, method: 'tools/call', params: { name, arguments: args ?? {} } }]);
          const r = out.get(1) as { content?: unknown; structuredContent?: unknown; isError?: boolean } | undefined;
          if (!r || typeof r !== 'object') {
            throw new RuntimeApiError('provider_unavailable', 'jc tools/call returned no result', 503);
          }
          return { name, isError: r.isError === true, structuredContent: r.structuredContent ?? null, content: r.content ?? [] };
        },
      });
    },
  };

  return { module: module as RuntimeModule, repoRoot: () => repoRoot };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：privacy 之后调用（I-1 追加，本批表尾）。失败即抛。 */
export function mountMcpJcModule(
  router: Router,
  deps: { repoRoot?: string; pythonLauncher?: string },
): { host: ModuleHost } {
  const services = new ServiceRegistry();
  const handle = createMcpJcModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `mcp jc module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host };
}
