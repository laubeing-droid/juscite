/**
 * P12-W87 D009：随包 flint-chart-mcp 1.2.0 的固定安装/校验（壳主进程唯一通道）。
 *
 * 只在唯一 McpConfigurationOwner（既有 mcp.json）里登记固定随包 server：
 *   command = 私有 Node；args = [<resources>/mcp/flint-chart-mcp/dist/cli.js,
 *            --transport, stdio, --disable-file-reference]
 * 不执行 npx/npm，不接受远端 URL、其它包名、附加 env 或改写的参数；
 * 保存后强制重连并在 catalog 中核实九个已知工具才回执成功，失败回滚配置。
 */
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { McpConfigurationOwner } from './mcp-configuration.js'

export type FlintResources = { root: string; node: string }
type Host = {
  mcpConfiguration?: McpConfigurationOwner
  flint?: FlintResources
  runtime: {
    checkAccess(stepUp: boolean): Promise<{ ok: boolean; error?: string }>
    reconnect(options: { forceRestart: true }): Promise<{ ready: boolean }>
    request(path: string, method: 'GET'): Promise<{ ok: boolean; body: string }>
  }
}

const PACKAGE_ID = 'flint-chart'
const PACKAGE_VERSION = '1.2.0'
const TOOL_NAMES = [
  'render_chart',
  'compile_chart',
  'validate_chart',
  'list_chart_types',
  'list_interaction_presets',
  'get_flint_skill',
  'list_themes',
  'validate_board',
  'show',
] as const
const REFUSED = { ok: false, message: 'mcp_install_refused' } as const

function fixedFile(file: string): string {
  const real = realpathSync.native(file)
  if (real.toLowerCase() !== resolve(file).toLowerCase() || !statSync(real).isFile()) throw new Error('invalid resource')
  return file
}

function contract({ root, node }: FlintResources): Record<string, unknown> {
  const dir = join(root, 'mcp', 'flint-chart-mcp')
  const pkg = JSON.parse(readFileSync(fixedFile(join(dir, 'package.json')), 'utf8')) as { name?: string; version?: string }
  if (pkg.name !== 'flint-chart-mcp' || pkg.version !== PACKAGE_VERSION) throw new Error('unexpected package')
  const entry = fixedFile(join(dir, 'dist', 'cli.js'))
  for (const file of [
    'node_modules/@napi-rs/canvas-win32-x64-msvc/skia.win32-x64-msvc.node',
    'node_modules/@napi-rs/canvas-win32-x64-msvc/icudtl.dat',
    'node_modules/@resvg/resvg-js-win32-x64-msvc/resvgjs.win32-x64-msvc.node',
    'assets/fonts/LiberationSans-Regular.ttf',
    'assets/fonts/LiberationSans-Bold.ttf',
    'assets/fonts/DejaVuSans.ttf',
    'assets/fonts/DejaVuSans-Bold.ttf',
  ]) fixedFile(join(dir, file))
  return {
    enabled: true,
    transport: 'stdio',
    command: fixedFile(node),
    args: [entry, '--transport', 'stdio', '--disable-file-reference'],
    trustScope: 'user',
    timeoutMs: 180000,
  }
}

/** 严格比较：只有固定资源生成的形状才被认作 flint-chart（同名伪装/附加 env/改参数均拒）。 */
export function matchesFlint(server: unknown, resources?: FlintResources): boolean {
  if (!resources || !server || typeof server !== 'object' || Array.isArray(server)) return false
  try {
    const trusted = contract(resources)
    const candidate = server as Record<string, unknown>
    return Object.keys(candidate).length === Object.keys(trusted).length &&
      Object.entries(trusted).every(([key, value]) => key === 'enabled'
        ? typeof candidate.enabled === 'boolean'
        : JSON.stringify(candidate[key]) === JSON.stringify(value))
  } catch { return false }
}

let pending = false

/** 唯一随包安装入口：payload 只接受 'flint-chart'。 */
export async function installFlint(host: Host, payload: unknown): Promise<
  { ok: true; packageId: 'flint-chart'; version: string } | { ok: false; message: string }
> {
  const { runtime, flint, mcpConfiguration: owner } = host
  if (payload !== PACKAGE_ID || !owner || !flint || pending) return REFUSED
  pending = true
  let before = ''
  let after = ''
  try {
    const access = await runtime.checkAccess(true)
    if (!access.ok) return { ok: false, message: access.error || 'access_step_up_required' }
    const server = contract(flint)
    before = owner.get(true).content
    const next = JSON.parse(before) as { enabled?: boolean; servers?: Record<string, Record<string, unknown>> }
    if (!next.servers || typeof next.servers !== 'object') return REFUSED
    if (next.servers[PACKAGE_ID] && !matchesFlint(next.servers[PACKAGE_ID], flint)) return REFUSED
    if (!next.enabled && Object.entries(next.servers).some(([key, value]) => key !== PACKAGE_ID && value?.enabled !== false)) {
      return { ok: false, message: '请先确认其余服务器并启用 MCP 总开关。' }
    }
    next.enabled = true
    next.servers[PACKAGE_ID] = server
    owner.set(JSON.stringify(next))
    after = owner.get(true).content
    if (!(await runtime.reconnect({ forceRestart: true })).ready) throw new Error('mcp_reconnect_failed')
    const deadline = Date.now() + 45_000
    do {
      const res = await runtime.request('/v1/runtime/mcp/catalog', 'GET')
      if (!res.ok || owner.get(true).content !== after) break
      const catalog = JSON.parse(res.body) as {
        initialized?: boolean
        servers?: Array<{ id?: string; status?: string; lastError?: string }>
        tools?: Array<{ serverId?: string; toolName?: string; transport?: string }>
      }
      const row = catalog.servers?.find((item) => item.id === PACKAGE_ID)
      const tools = (catalog.tools ?? []).filter((item) => item.serverId === PACKAGE_ID)
      if (row?.status === 'connected' && tools.length === TOOL_NAMES.length &&
          TOOL_NAMES.every((name) => tools.some((tool) => tool.toolName === name && tool.transport === 'stdio'))) {
        return { ok: true, packageId: PACKAGE_ID, version: PACKAGE_VERSION }
      }
      if (catalog.initialized || row?.lastError) break
      await new Promise((done) => setTimeout(done, 200))
    } while (Date.now() < deadline)
    throw new Error('mcp_list_failed')
  } catch {
    if (!after) return REFUSED
    if (owner.get(true).content === after && before !== after) {
      owner.set(before)
      try {
        if (!(await runtime.reconnect({ forceRestart: true })).ready) throw new Error('mcp_reconnect_failed')
      } catch {
        return { ok: false, message: 'mcp_list_failed · 已恢复配置，请重新启动运行时。' }
      }
    }
    return { ok: false, message: 'mcp_list_failed · 未能核实随包图表的九个工具。' }
  } finally { pending = false }
}
