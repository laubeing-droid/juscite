/** Native owner of the runtime's existing mcp.json configuration file. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SECRET_MASK } from './settings.js';
type Document = Record<string, unknown> & { servers: Record<string, Record<string, unknown>> };
function parse(content: string): Document {
  let value: Document;
  try { value = JSON.parse(content); } catch { throw new Error('MCP 配置必须是有效 JSON 对象。'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) || !value.servers || typeof value.servers !== 'object' || Array.isArray(value.servers)) throw new Error('MCP 配置须包含 servers 对象。');
  for (const server of Object.values(value.servers)) {
    if (!server || typeof server !== 'object' || Array.isArray(server)) throw new Error('MCP 服务器配置必须是对象。');
    const transport = server.transport || 'stdio';
    if (!['stdio', 'sse', 'streamable-http'].includes(String(transport))) throw new Error('MCP 传输方式无效。');
    if (transport === 'stdio') { if (typeof server.command !== 'string' || !server.command.trim()) throw new Error('本机 MCP 需要启动命令。'); }
    else {
      let url: URL; try { url = new URL(String(server.url || '')); } catch { throw new Error('MCP 服务器地址无效。'); }
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('MCP 服务器地址须为 HTTP 或 HTTPS。');
    }
    for (const field of ['headers', 'env']) if (server[field] !== undefined && (!server[field] || typeof server[field] !== 'object' || Array.isArray(server[field]) || Object.values(server[field] as object).some(value => typeof value !== 'string'))) throw new Error('MCP 请求头与环境变量须为字符串对象。');
  }
  return value;
}
const identity = (server: Record<string, unknown>): string => JSON.stringify([server.transport || 'stdio', server.url || '', server.command || '', server.args || []]);

/** P13-W152 A0870：原选装 Tolaria CLI merge-mcp 的隔离语义母本镜像（legal-sidecar
 * editor_bridge.merge_standard_mcp_config）：保留所有无关设置；只合并带命名空间的条目；
 * 同值可重入（返回规范化副本），异值具名拒绝；输入/已有对象字节不被就地改写。 */
export function mergeStandardMcpConfig(
  existing: Record<string, unknown>,
  servers: Record<string, Record<string, unknown>>,
  namespace = 'legal-sidecar_',
): Record<string, unknown> {
  if (!existing || typeof existing !== 'object' || Array.isArray(existing)) throw new Error('existing MCP config must be an object')
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) throw new Error('MCP entries must be an object')
  const selected = JSON.parse(JSON.stringify(existing)) as Record<string, unknown> & { mcpServers?: Record<string, unknown> }
  if (selected.mcpServers === undefined) selected.mcpServers = {}
  const current = selected.mcpServers
  if (!current || typeof current !== 'object' || Array.isArray(current)) throw new Error('mcpServers must be an object')
  for (const [name, entry] of Object.entries(servers)) {
    if (typeof name !== 'string' || !name.startsWith(namespace)) throw new Error('only namespaced MCP entries may be merged')
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('MCP entry must be an object')
    if (Object.prototype.hasOwnProperty.call(current, name) && JSON.stringify(current[name]) !== JSON.stringify(JSON.parse(JSON.stringify(entry)))) {
      throw Object.assign(new Error(`MCP entry already exists with different settings: ${name}`), { code: 'mcp_entry_conflict' })
    }
    current[name] = JSON.parse(JSON.stringify(entry))
  }
  return selected
}

/** P13-W152 A0870：CLI 合并输出独占新文件——既有文件/符号链接绝不覆盖，字节不动。 */
export function writeExclusiveJsonOutput(outputPath: string, payload: unknown): void {
  if (existsSync(outputPath)) throw Object.assign(new Error('output already exists; existing settings are never overwritten'), { code: 'output_already_exists' })
  mkdirSync(dirname(outputPath), { recursive: true })
  writeFileSync(outputPath, JSON.stringify(payload, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
}
export class McpConfigurationOwner {
  constructor(readonly path: string, private readonly workspacePlugin?: string) {}
  setIma(contract:{command:string;args:string[]},enabled:boolean):boolean {
    const value = this.read(), id='ima-knowledge-base'
    const before=value.servers[id]
    if(before&&(before.command!==contract.command||before.transport!=='stdio'||JSON.stringify(before.args)!==JSON.stringify(contract.args)))
      throw Error('ima_server_conflict')
    if(!before&&!enabled)return false
    if(enabled&&!value.enabled&&Object.entries(value.servers).some(([name,s])=>name!==id&&s.enabled!==false))throw Error('ima_confirm_mcp_first')
    if(enabled)value.enabled=true
    value.servers[id]={enabled,transport:'stdio',command:contract.command,args:contract.args,trustScope:'user',timeoutMs:210000,
      env:{IMA_COOKIE:'${JUSCITE_SECRET_IMA_COOKIE}',IMA_BKN:'${JUSCITE_SECRET_IMA_BKN}'}}
    this.set(JSON.stringify(value))
    return true
  }
  setComputerUse(enabled: boolean): void {
    if (!this.workspacePlugin || process.platform !== 'win32' || process.arch !== 'x64') throw new Error('computer_use_unsupported');
    const bin = join(this.workspacePlugin, 'computer-use', 'bin', 'win32-x64');
    const command = join(bin, 'cua-driver.exe');
    if (enabled && !['cua-driver.exe','cua-driver-uia.exe','cua_driver_sdk.dll'].every(f => existsSync(join(bin, f)))) throw new Error('computer_use_driver_missing');
    // Read after step-up and synchronously merge only this key. A stale settings
    // page cannot replace intervening edits to another server.
    const value = this.read();
    const existing = value.servers['cua-driver'];
    if (existing && (existing.command !== command || existing.transport !== 'stdio' ||
        JSON.stringify(existing.args) !== '["mcp"]')) throw new Error('computer_use_server_conflict');
    if (enabled && value.enabled !== true && Object.entries(value.servers).some(([key, server]) => key !== 'cua-driver' && server.enabled !== false)) {
      throw new Error('请先在 MCP 设置确认其他服务器并启用 MCP。');
    }
    if (enabled) value.enabled = true;
    value.servers['cua-driver'] = { enabled, transport: 'stdio', command, args: ['mcp'], prewarm: false,
      env: { CUA_DRIVER_RS_TELEMETRY_ENABLED: 'false', CUA_DRIVER_RS_HOME: join(dirname(this.path), 'computer-use') } };
    this.set(JSON.stringify(value));
  }
  /** P13-W152 A0870：MCP 中心单项登记 Tolaria 桥（只收 command/args，默认禁用）。
   * 沿单项合并语义：已有其它 server/设置保持原值；已有同名同值不覆盖（文件字节不动）；
   * 同名不同命令具名拒绝（不写文件）；不导入任何外来 mcpServers/字段。 */
  registerTolariaBridge(input: { command?: unknown; args?: unknown; enabled?: unknown }): { created: boolean; path: string; enabled: boolean; entry: Record<string, unknown> } {
    const command = typeof input?.command === 'string' ? input.command.trim() : ''
    if (!command) throw Object.assign(new Error('tolaria_bridge_command_required: 需要 Tolaria 桥启动命令'), { code: 'tolaria_bridge_command_required' })
    const args = Array.isArray(input?.args) ? input.args.map(value => String(value)) : []
    const requestedEnabled = input?.enabled === true
    const value = this.read()
    const existing = value.servers.tolaria
    if (existing) {
      const same = (existing.transport ?? 'stdio') === 'stdio' && existing.command === command
        && JSON.stringify(existing.args ?? []) === JSON.stringify(args)
      if (!same) throw Object.assign(new Error('tolaria_bridge_conflict: 已存在同名 Tolaria 条目但命令不同，拒绝覆盖'), { code: 'tolaria_bridge_conflict' })
      return { created: false, path: this.path, enabled: existing.enabled === true, entry: existing }
    }
    const entry = { enabled: requestedEnabled, transport: 'stdio', command, args, trustScope: 'user', timeoutMs: 120000 }
    value.servers.tolaria = entry
    this.set(JSON.stringify(value))
    return { created: true, path: this.path, enabled: entry.enabled, entry }
  }
  ensure(): string { if (!existsSync(this.path)) this.set(JSON.stringify({ enabled: false, servers: {} })); return this.path; }
  private read(): Document { return existsSync(this.path) ? parse(readFileSync(this.path, 'utf8')) : { enabled: false, servers: {} }; }
  get(reveal = false): { path: string; content: string; exists: boolean } {
    const value = this.read();
    if (!reveal) for (const server of Object.values(value.servers)) for (const field of ['headers', 'env']) {
      for (const [name, entry] of Object.entries(server[field] as Record<string, string> || {})) (server[field] as Record<string, string>)[name] = /^Bearer\s+/i.test(entry) ? 'Bearer ' + SECRET_MASK : SECRET_MASK;
    }
    return { path: this.path, content: JSON.stringify(value, null, 2), exists: existsSync(this.path) };
  }
  set(content: string): void {
    const value = parse(content), previous = this.read();
    for (const [id, server] of Object.entries(value.servers)) for (const field of ['headers', 'env']) {
      const current = Object.hasOwn(previous.servers, id) ? previous.servers[id] : undefined;
      for (const [name, entry] of Object.entries(server[field] as Record<string, string> || {})) {
        if (!entry.includes('__JUSCITE_SECRET_')) continue;
        const original = (current?.[field] as Record<string, unknown> | undefined)?.[name];
        if (![SECRET_MASK, 'Bearer ' + SECRET_MASK].includes(entry) || !current || identity(current) !== identity(server) || typeof original !== 'string') throw new Error('被遮罩的 MCP 凭据只能保留在原服务器地址与协议中，请重新输入。');
        (server[field] as Record<string, string>)[name] = original;
      }
    }
    if (JSON.stringify(value).includes('__JUSCITE_SECRET_')) throw new Error('MCP 配置含未解析的凭据占位符。');
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path + '.tmp', JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
    renameSync(this.path + '.tmp', this.path);
  }
}
