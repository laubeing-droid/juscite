/** Native owner of the runtime's existing mcp.json configuration file. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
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
export class McpConfigurationOwner {
  constructor(readonly path: string) {}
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
