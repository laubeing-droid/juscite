/**
 * B5 批5 · B6 三方生态 · M14 MCP 中心 13 项（port-plan §5.3 M14 + §9.3 B6 行；
 * 模块 id = juscite.mcp.center，目标落点「mcp-center 模块（注册表 + 插件 +
 * 自定义服务器）」）。
 *
 * 通道映射（§3.2 M14 #134-146 → 本模块 13 条路由；技术储备原型 electron/mcp/ipc.ts
 * 逐通道对账移植，EXACT 名守卫照旧——server key/regName/凭据键/env 名全部
 * 以本模块目录常量为单一事实源，不接受前缀猜测）：
 *   mcp:center:list                  → GET    /center（含 #147 全量清单语义：
 *                                               FIRST_PARTY_MCPS + REMOTE_SLOT_MAP
 *                                               + 三方插件视图 + 自定义视图；
 *                                               ER-C4-k 消解）
 *   mcp:center:health                → GET    /health
 *   mcp:center:case-search-readiness → GET    /readiness
 *   mcp:plugins:install              → POST   /plugins
 *   mcp:plugins:import-legacy        → POST   /plugins/import-legacy（字面量段
 *                                               先于 :id 注册，遮蔽守卫）
 *   mcp:plugins:uninstall            → POST   /plugins/:id/uninstall
 *   mcp:plugins:configure            → POST   /plugins/:id/configure
 *   mcp:plugins:toggle               → POST   /plugins/:id/toggle
 *   mcp:custom:list                  → GET    /custom
 *   mcp:custom:add                   → POST   /custom
 *   mcp:custom:update                → PATCH  /custom/:id
 *   mcp:custom:remove                → DELETE /custom/:id
 *   mcp:custom:toggle                → POST   /custom/:id/toggle
 * （前缀按 C1 模块路由规则 /v1/<moduleId>/ 三段命名；§5.3 M14 注册方式行的
 * /v1/mcp/* 是 opencode 形态草图，ER-C4-f 同型适配，不改语义。）
 *
 * 红线注记（业主开工令红线逐条落地）：
 *   ① 远程插件槽位只做登记/配置/启停面——本模块零外部连通（qcc/pkulaw/
 *      yuandian/tyc 的 url 只随视图原样展示；buildServers 只做 {server} 槽位展开
 *      与 {env:...} 占位符投影，不 fetch、不 spawn、不注册内核工具名；健康态
 *      只读投影宿主注入的 MCP provider 快照，缺省 = {ready:false} 具名空表），
 *      探针断网可测；内核侧 EXACT 工具名接线（mcp/provider.ts registerExternal-
 *      ToolNames）现走请求级工具目录（tools/pi-tool-catalog.ts 三真源，#165 S3）；
 *      旧 opencode.json 配置生成面随 #165 S2 清退退役（不在 #134-146 的事项
 *      随之了结，终验报告具名）。
 *   ② keychain 凭据走 host.keychain 既有 capability 注册面（六能力之 keychain；
 *      settings-book/privacy-vault 同款两段式 setKeychain 注入；get/set/delete
 *      三操作最小面）。缺省不可达 → 一切凭据写面 503 fail-closed、台账零行，
 *      不留明文退路；插件 token / 自定义 secret 键值只落 keychain，mcp_registry
 *      的 config_json 只存 specs（id/key/secret 布尔）与非密 values——「读 DB
 *      无明文」由探针字节级负向断言钉住。凭据读面（center/custom 视图）只投影
 *      configured/masked 布尔，值零出面。
 *   ③ legacy 导入：LEGACY_SECRET_KEYS = { pkulaw: 'pkulaw.token' } EXACT 名；
 *      导入 = keychain 内键复制（pkulaw.token → mcp.plugin.pkulaw.token），
 *      原值不删不改（技术储备原型同语义）。
 *
 * readiness 面按技术储备原型 getCaseSearchMcpReadiness 状态机全量移植（not_installed /
 * disabled / missing_key / case_service_disabled / health_unavailable /
 * needs_auth / connection_failed / connecting / ready）；runtime 具名适配一档：
 * keychain 不可达 → issue='keychain_unavailable' 具名（凭据存在性不可见即不可
 * 谎报「缺少凭据」，settings secrets:list 具名空表同型）。
 *
 * 错误映射（技术储备原型 IPC throw → HTTP 具名）：未知插件/未知自接 → 404 not_found；
 * 尚未安装/已安装/无可导入历史凭据/未检测到历史凭据/缺凭据字段 → 409 conflict；
 * 格式类（名称端点空、transport 非法、未闭合引号、kv 超 16 组、键名空、勾选
 * 加密未填值、远端点非 http(s)）→ 400 validation_error；keychain 不可达 → 503
 * capability_unavailable。具名修正一档：custom id 生成沿技术储备原型
 * mcp-custom-<Date.now 基36> 形状，但同毫秒两次 add 会撞主键（技术储备原型缺陷）——
 * 碰撞时补 4 位随机基36 后缀，形状前缀不变。
 *
 * 契约四件套：name / Config / inject / apply。审计经宿主装配 auditAppend 落
 * M19 哈希链（九类 kind EXACT 沿技术储备原型 action 名，payload 只带 servers 选择/
 * 名称等非密摘要）。
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { auth as mcpSdkAuth } from '@modelcontextprotocol/sdk/client/auth.js';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHost, ModuleHostError, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import {
  DEFAULT_MCP_SERVER_TIMEOUT_MS,
  normalizeMcpServer,
  type McpOauthConfig,
  type McpServerConfig,
} from '../mcp/config.js';
import {
  McpOauthFlowError,
  PendingOAuthStateStore,
  createKeychainOAuthProvider,
  type KeychainOAuthProviderHandle,
} from '../mcp/oauth-provider.js';
import type { McpOauthTransport, McpToolProvider } from '../mcp/provider.js';

export const MCP_CENTER_MODULE_NAME = 'juscite.mcp.center';

// ---------------------------------------------------------------------------
// 目录常量（技术储备原型 electron/mcp/registry.ts + plugins.ts EXACT 移植；单一事实源）
// ---------------------------------------------------------------------------

/** #147/ER-C4-k 全量清单之一：一方 6 server（目录声明面，transport stdio）。 */
export interface FirstPartyMcpDef {
  id: string;
  name: string;
  description: string;
  transport: 'stdio';
  enabled: boolean;
  caps: string[];
}

export const FIRST_PARTY_MCPS: readonly FirstPartyMcpDef[] = [
  { id: 'mcp-legal-data', name: '法规库', description: '检索 Juscite 本机官方法规库，读取并核验法规、具体条文、效力状态与历史沿革。', transport: 'stdio', enabled: true, caps: ['legal.statute.search'] },
  { id: 'mcp-case', name: '案件库', description: '查询案件列表，读取案件详情、当事人、节点、任务和证据清单。', transport: 'stdio', enabled: true, caps: [] },
  { id: 'mcp-workspace', name: '工作区检索', description: '浏览、检索并读取案件材料，以及已安装 Skill 的配套资源。', transport: 'stdio', enabled: true, caps: [] },
  { id: 'mcp-doc', name: '文书', description: '查询和检索本机文书，读取文书正文及附件内容。', transport: 'stdio', enabled: true, caps: ['legal.doc.annotate'] },
  { id: 'mcp-schedule', name: '日程', description: '查询日程安排与案件待办任务。', transport: 'stdio', enabled: true, caps: [] },
  { id: 'mcp-compliance', name: '合规', description: '检索当事人关联案件，辅助核查利益冲突。', transport: 'stdio', enabled: true, caps: [] },
] as const;

/** #147/ER-C4-k 全量清单之二：远程槽位（cap → provider/tool 中文标签）。 */
export const REMOTE_SLOT_MAP: Readonly<Record<string, { provider: string; tool: string }>> = {
  'legal.statute.search': { provider: 'Juscite 本地法规库', tool: '法规检索' },
  'legal.case.search': { provider: '北大法宝 MCP', tool: '案例检索' },
  'legal.citation.verify': { provider: '北大法宝 MCP', tool: '案号溯源' },
  'legal.doc.annotate': { provider: '北大法宝 MCP', tool: '法条幻觉修正' },
} as const;

export interface McpPluginField {
  key: string;
  label: string;
  placeholder: string;
  required: boolean;
  secret: boolean;
  help: string;
  applyUrl: string;
}

export type McpPluginAuthMode = 'bearer' | 'raw' | 'optional-bearer' | 'oauth' | 'none';

export interface McpPluginServerTpl {
  key: string;
  regName: string;
  label: string;
  defaultOn: boolean;
  /** Optional per-server URL override (e.g. unified vs split endpoints). */
  url?: string;
  transport?: 'streamable-http' | 'sse' | 'stdio';
  command?: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface McpBuiltPluginServer {
  regName: string;
  transport?: 'streamable-http' | 'sse' | 'stdio';
  url: string;
  headers: Record<string, string>;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  oauth?: McpOauthConfig;
  prewarm?: boolean;
}

export interface McpProjectionDiagnostic {
  sourceKind: 'plugin' | 'custom';
  sourceId: string;
  code: 'keychain_unavailable' | 'missing_secret' | 'unknown_plugin' | 'invalid_config';
  message: string;
}

export interface McpProjectionResult {
  servers: Record<string, McpServerConfig>;
  diagnostics: McpProjectionDiagnostic[];
  /** Resolved keychain secret values (in-memory only for provider redaction; never serialized). */
  secretValues: string[];
}

export interface McpRemotePluginDef {
  id: string;
  name: string;
  tagline: string;
  homepage: string;
  urlTemplate: string;
  authMode?: McpPluginAuthMode;
  transport?: 'streamable-http' | 'sse' | 'stdio';
  oauth?: McpOauthConfig;
  prewarm?: boolean;
  fields: McpPluginField[];
  servers: McpPluginServerTpl[];
  staticHeaders: Record<string, string>;
  /** {server} 槽位展开 + 凭据投影（供投影缝转 McpServerConfig；regName EXACT）。 */
  buildServers(selected: string[], ref: (fieldKey: string) => string): McpBuiltPluginServer[];
}

function sanitizeEnvToken(s: string): string {
  return s.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

function stripBearerPrefix(raw: string): string {
  return raw.replace(/^Bearer\s+/i, '').trim();
}

export function pluginRowId(pluginId: string): string {
  return `plugin:${pluginId}`;
}

export function pluginSecretKey(pluginId: string, fieldKey: string): string {
  return `mcp.plugin.${pluginId}.${fieldKey}`;
}

export function customSecretKey(customId: string, fieldId: string): string {
  return `mcp.custom.${customId}.${fieldId}`;
}

export function pluginEnvName(pluginId: string, fieldKey: string): string {
  return `JUSCITE_MCP_${sanitizeEnvToken(pluginId)}_${sanitizeEnvToken(fieldKey)}`;
}

export function customEnvName(customId: string, fieldKey: string): string {
  return `JUSCITE_MCP_CUSTOM_${sanitizeEnvToken(customId)}_${sanitizeEnvToken(fieldKey)}`;
}

export function defaultSelection(def: Pick<McpRemotePluginDef, 'servers'>): string[] {
  return def.servers.filter((s) => s.defaultOn).map((s) => s.key);
}

export function validateSelection(def: Pick<McpRemotePluginDef, 'servers'>, selected: unknown): string[] {
  const valid = new Set(def.servers.map((s) => s.key));
  const picked = Array.isArray(selected) ? selected.filter((s): s is string => typeof s === 'string' && valid.has(s)) : [];
  const unique = [...new Set(picked)];
  return unique.length > 0 ? unique : defaultSelection(def);
}

export function makeRemotePlugin(
  base: Omit<McpRemotePluginDef, 'staticHeaders' | 'buildServers'>,
  staticHeaders: Record<string, string> = {},
): McpRemotePluginDef {
  const authMode: McpPluginAuthMode = base.authMode ?? 'bearer';
  const authField = base.fields.find((f) => f.secret);
  if ((authMode === 'bearer' || authMode === 'raw') && !authField) {
    throw new Error(`插件 ${base.id} 缺少 secret 凭据字段`);
  }
  const fieldKey = authField?.key;
  return {
    ...base,
    authMode,
    staticHeaders,
    buildServers: (selected, ref) => {
      const rawToken = fieldKey ? ref(fieldKey).trim() : '';
      const token = rawToken ? stripBearerPrefix(rawToken) : '';
      return validateSelection(base, selected).map((key) => {
        const tpl = base.servers.find((s) => s.key === key);
        if (!tpl) throw new Error(`插件 ${base.id} 的 server 不存在: ${key}`);
        const headers: Record<string, string> = { ...staticHeaders };
        if (authMode === 'bearer') {
          headers.Authorization = `Bearer ${token}`;
        } else if (authMode === 'raw') {
          if (token) headers.Authorization = token;
        } else if (authMode === 'optional-bearer' || authMode === 'oauth') {
          if (token) headers.Authorization = `Bearer ${token}`;
        }
        const transport = tpl.transport ?? base.transport ?? 'streamable-http';
        return {
          regName: tpl.regName,
          transport,
          url: tpl.url ?? base.urlTemplate.replace('{server}', key),
          headers,
          ...(tpl.command ? { command: tpl.command } : {}),
          ...(tpl.args ? { args: tpl.args } : {}),
          ...(tpl.env ? { env: tpl.env } : {}),
          ...(base.oauth ? { oauth: base.oauth } : {}),
          ...(base.prewarm === false ? { prewarm: false } : {}),
        };
      });
    },
  };
}

/** 三方插件目录（qcc 10 / pkulaw 9 / yuandian 1 / tyc 1；中文标签与 defaultOn 矩阵 EXACT）。 */
export const MCP_PLUGINS: readonly McpRemotePluginDef[] = [
  makeRemotePlugin({
    id: 'qcc',
    name: '企查查',
    tagline: '企业工商、司法风险、知产、招投标等企业大数据检索',
    homepage: 'https://agent.qcc.com',
    urlTemplate: 'https://agent.qcc.com/mcp/{server}/stream',
    fields: [
      {
        key: 'apiKey',
        label: 'API Key',
        placeholder: '粘贴在企查查智能体数据平台获取的 API Key',
        required: true,
        secret: true,
        help: '登录企查查智能体数据平台，首页右上角「获取 API Key」；调用时以 Bearer 方式随 Authorization 头发送',
        applyUrl: 'https://agent.qcc.com',
      },
    ],
    servers: [
      { key: 'company', regName: 'qcc-company', label: '企业基座（工商/股东/实控人）', defaultOn: true },
      { key: 'risk', regName: 'qcc-risk', label: '风控（失信/被执行/限高）', defaultOn: true },
      { key: 'ipr', regName: 'qcc-ipr', label: '知产（专利/商标/软著）', defaultOn: false },
      { key: 'operation', regName: 'qcc-operation', label: '经营罗盘（招投标/舆情）', defaultOn: false },
      { key: 'history', regName: 'qcc-history', label: '历史档案', defaultOn: false },
      { key: 'executive', regName: 'qcc-executive', label: '董监高画像', defaultOn: false },
      { key: 'regulation', regName: 'qcc-legal-regulation', label: '法律法规', defaultOn: false },
      { key: 'case', regName: 'qcc-legal-case', label: '企业涉诉案例（主体风险）', defaultOn: false },
      { key: 'tender', regName: 'qcc-tender', label: '标讯数据', defaultOn: false },
      { key: 'document', regName: 'qcc-document', label: '智能文档解析', defaultOn: false },
    ],
  }),
  makeRemotePlugin({
    id: 'pkulaw',
    name: '北大法宝',
    tagline: '法规/案例权威检索、法条识别与引用核验',
    homepage: 'https://mcp.pkulaw.com',
    urlTemplate: 'https://apim-gateway.pkulaw.com/{server}',
    fields: [
      {
        key: 'token',
        label: 'Access Token',
        placeholder: '粘贴在北大法宝 MCP 控制台获取的 Access Token',
        required: true,
        secret: true,
        help: '注册北大法宝 MCP 后在控制台（/console/apps）获取 Access Token，MCP 与 CLI 通用，以 Bearer 方式随 Authorization 头发送',
        applyUrl: 'https://mcp.pkulaw.com',
      },
    ],
    servers: [
      { key: 'mcp-law-search-service', regName: 'pkulaw-law-search', label: '法规语义检索', defaultOn: true },
      { key: 'mcp-law', regName: 'pkulaw-law-keyword', label: '法规关键词检索', defaultOn: false },
      { key: 'mcp-case-search-service', regName: 'pkulaw-case-semantic-search', label: '案例语义检索', defaultOn: true },
      { key: 'mcp-case', regName: 'pkulaw-case-keyword', label: '案例关键词检索', defaultOn: false },
      { key: 'mcp-fatiao', regName: 'pkulaw-law-item-keyword', label: '法条关键词检索', defaultOn: true },
      { key: 'law_recognition', regName: 'pkulaw-law-recognition', label: '法条识别', defaultOn: false },
      { key: 'case_number_recognition', regName: 'pkulaw-case-number-recognition', label: '案号识别', defaultOn: false },
      { key: 'pku_citation_validator', regName: 'pkulaw-citation-validator', label: '引用校验', defaultOn: true },
      { key: 'add-doc-link', regName: 'pkulaw-doc-link', label: '文档链接', defaultOn: false },
    ],
  }),
  makeRemotePlugin({
    id: 'yuandian',
    name: '元典',
    tagline: '法律法规、案例文书、企业信息与证券合规数据检索',
    homepage: 'https://open.chineselaw.com/mcp-config/',
    urlTemplate: 'https://open.chineselaw.com/mcp',
    fields: [
      {
        key: 'apiKey',
        label: 'API Key',
        placeholder: '粘贴在元典开放平台获取的 API Key',
        required: true,
        secret: true,
        help: '登录元典开放平台获取 API Key；Juscite 将通过官方统一 MCP 入口连接，并以 Bearer 方式随 Authorization 头发送',
        applyUrl: 'https://open.chineselaw.com/',
      },
    ],
    servers: [
      { key: 'all', regName: 'yuandian', label: '法律、案例、企业与证券合规（统一服务）', defaultOn: true },
    ],
  }, { Accept: 'application/json, text/event-stream' }),
  // 批6-03（issue #17）：tyc 官方 MCP 目录条目补录（对齐 qcc/yuandian 条目形状，
  // 铁律 3「既有链」零新机制）。官方端点 mcp.tianyancha.com/v1（Streamable
  // HTTP），鉴权 = Authorization Bearer <API Key>（open.tianyancha.com 签发）；
  // 单端点全工具形态与 yuandian 同构（urlTemplate 无 {server} 槽位 + SSE Accept
  // 静态头）；凭据槽走 keychain（同 qcc/yuandian 形态）；登记/配置/启停面零
  // 外部连通，红线①不变。
  makeRemotePlugin({
    id: 'tyc',
    name: '天眼查',
    tagline: '企业工商、司法风险、知识产权等企业大数据检索',
    homepage: 'https://open.tianyancha.com',
    urlTemplate: 'https://mcp.tianyancha.com/v1',
    fields: [
      {
        key: 'apiKey',
        label: 'API Key',
        placeholder: '粘贴在天眼查开放平台获取的 API Key',
        required: true,
        secret: true,
        help: '登录天眼查开放平台获取 API Key；Juscite 将通过官方 MCP 入口连接，并以 Bearer 方式随 Authorization 头发送',
        applyUrl: 'https://open.tianyancha.com',
      },
    ],
    servers: [
      { key: 'all', regName: 'tyc', label: '企业大数据（工商/司法风险/知产等，官方统一服务）', defaultOn: true },
    ],
  }, { Accept: 'application/json, text/event-stream' }),
];

export function getPluginDef(id: string): McpRemotePluginDef | undefined {
  return MCP_PLUGINS.find((p) => p.id === id);
}

/** legacy 导入锚（EXACT 名；导入 = keychain 内键复制，原值不删不改）。 */
export const LEGACY_SECRET_KEYS: Readonly<Record<string, string>> = { pkulaw: 'pkulaw.token' } as const;

// ---------------------------------------------------------------------------
// 命令行解析（技术储备原型 electron/mcp/command.ts parseCommandLine EXACT：引号/转义
// 分词，未闭合引号具名拒绝——port-plan M14 验收探针点名语义）
// ---------------------------------------------------------------------------

export function parseCommandLine(input: string): string[] {
  const text = input.trim();
  if (!text) return [];
  const out: string[] = [];
  let token = '';
  let quote: string | null = null;
  let started = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
        started = true;
        continue;
      }
      if (ch === '\\' && quote === '"') {
        const next = text[i + 1];
        if (next === '"') {
          token += next;
          i += 1;
          started = true;
          continue;
        }
      }
      token += ch;
      started = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      started = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (started) {
        out.push(token);
        token = '';
        started = false;
      }
      continue;
    }
    if (ch === '\\') {
      const next = text[i + 1];
      if (next && (/\s/.test(next) || next === "'" || next === '"')) {
        token += next;
        i += 1;
        started = true;
        continue;
      }
    }
    token += ch;
    started = true;
  }
  if (quote) throw new RuntimeApiError('validation_error', '启动命令存在未闭合的引号', 400);
  if (started) out.push(token);
  return out;
}

// ---------------------------------------------------------------------------
// 存储（mcp_registry，schema EXACT 技术储备原型 main.js:154817；唯一写者 = 本模块）
// ---------------------------------------------------------------------------

export interface McpRegistryRow {
  id: string;
  name: string;
  transport: string | null;
  endpoint: string | null;
  enabled: boolean;
  kind: string;
  configJson: string;
  updatedAt: string | null;
}

export class McpCenterStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS mcp_registry (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        transport TEXT,
        endpoint TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        kind TEXT NOT NULL DEFAULT 'custom',
        config_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT
      );
    `);
  }

  /** plugin install 的 UPSERT（技术储备原型 ON CONFLICT DO UPDATE 语义 EXACT）。 */
  upsert(row: { id: string; name: string; transport: string; endpoint: string | null; enabled: boolean; kind: string; configJson: string }): void {
    this.db
      .prepare(
        `INSERT INTO mcp_registry (id, name, transport, endpoint, enabled, kind, config_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, transport = excluded.transport, endpoint = excluded.endpoint,
           enabled = excluded.enabled, config_json = excluded.config_json, updated_at = datetime('now')`,
      )
      .run(row.id, row.name, row.transport, row.endpoint, row.enabled ? 1 : 0, row.kind, row.configJson);
  }

  insert(row: { id: string; name: string; transport: string; endpoint: string | null; enabled: boolean; kind: string; configJson: string }): void {
    this.db
      .prepare(
        `INSERT INTO mcp_registry (id, name, transport, endpoint, enabled, kind, config_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      )
      .run(row.id, row.name, row.transport, row.endpoint, row.enabled ? 1 : 0, row.kind, row.configJson);
  }

  get(id: string, kind: string): McpRegistryRow | undefined {
    const r = this.db.prepare('SELECT * FROM mcp_registry WHERE id = ? AND kind = ?').get(id, kind) as any;
    return r ? rowToRegistry(r) : undefined;
  }

  /** enabled/config_json 局部更新（toggle/configure）。 */
  update(id: string, patch: { enabled?: boolean; configJson?: string }): void {
    const cur = this.get(id, 'custom') ?? this.get(id, 'plugin');
    if (!cur) return;
    this.db
      .prepare(`UPDATE mcp_registry SET enabled = ?, config_json = ?, updated_at = datetime('now') WHERE id = ?`)
      .run((patch.enabled ?? cur.enabled) ? 1 : 0, patch.configJson ?? cur.configJson, id);
  }

  /** custom update 的三列改写（name/transport/endpoint；enabled/config_json
   * 由调用方经 update 落）。 */
  rewrite(id: string, cols: { name: string; transport: string; endpoint: string }): void {
    this.db.prepare(`UPDATE mcp_registry SET name = ?, transport = ?, endpoint = ?, updated_at = datetime('now') WHERE id = ?`).run(cols.name, cols.transport, cols.endpoint, id);
  }

  remove(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM mcp_registry WHERE id = ?').run(id).changes) > 0;
  }

  listCustom(): McpRegistryRow[] {
    return (this.db.prepare(`SELECT * FROM mcp_registry WHERE kind = 'custom' ORDER BY rowid`).all() as any[]).map(rowToRegistry);
  }

  listPlugins(): McpRegistryRow[] {
    return (this.db.prepare(`SELECT * FROM mcp_registry WHERE kind = 'plugin' ORDER BY rowid`).all() as any[]).map(rowToRegistry);
  }

  listAll(): McpRegistryRow[] {
    return (this.db.prepare(`SELECT * FROM mcp_registry ORDER BY rowid`).all() as any[]).map(rowToRegistry);
  }

  close(): void {
    this.db.close();
  }
}

function rowToRegistry(r: any): McpRegistryRow {
  return { id: r.id, name: r.name, transport: r.transport ?? null, endpoint: r.endpoint ?? null, enabled: r.enabled === 1, kind: r.kind, configJson: r.config_json ?? '{}', updatedAt: r.updated_at ?? null };
}

// ---------------------------------------------------------------------------
// config_json 形状（技术储备原型 parsePluginConfig/parseCustomConfig 同构）
// ---------------------------------------------------------------------------

export interface PluginConfig {
  servers: string[];
  values: Record<string, string>;
}

export interface KvSpec {
  id: string;
  key: string;
  secret: boolean;
}

export interface CustomConfig {
  headers: KvSpec[];
  env: KvSpec[];
  values: Record<string, string>;
}

function parseJsonObj(raw: string | null | undefined): Record<string, unknown> {
  try {
    const v = JSON.parse(raw ?? '{}') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function parsePluginConfig(raw: string | null | undefined): PluginConfig {
  const v = parseJsonObj(raw);
  return {
    servers: Array.isArray(v.servers) ? v.servers.filter((s): s is string => typeof s === 'string') : [],
    values: v.values && typeof v.values === 'object' && !Array.isArray(v.values) ? (v.values as Record<string, string>) : {},
  };
}

export function parseCustomConfig(raw: string | null | undefined): CustomConfig {
  const v = parseJsonObj(raw);
  const specs = (x: unknown): KvSpec[] =>
    Array.isArray(x)
      ? x.filter((s): s is KvSpec => Boolean(s) && typeof s === 'object' && !Array.isArray(s) && typeof (s as KvSpec).id === 'string' && typeof (s as KvSpec).key === 'string')
      : [];
  return {
    headers: specs(v.headers),
    env: specs(v.env),
    values: v.values && typeof v.values === 'object' && !Array.isArray(v.values) ? (v.values as Record<string, string>) : {},
  };
}

/** kv 组归一（技术储备原型 normalizeKv ≤16 组、键名非空、secret 无值复用既有 id）。
 * PIT #69（RV-22）id 生成修正：同一请求的 headers/env 两桶共用一个唯一 id
 * 序源（KvIdSource，递增同序列跨桶不重号）——原实现各桶独立 `f<毫秒><桶内
 * 下标>`，同毫秒时 header[0]/env[0] 同 id，values/secretValues 合并互相覆盖
 * （票面锚：header 读回 env 的值）。新生成 id 还避开既占 id 集（PATCH 传
 * cur 两桶全部 spec id：跨调用同毫秒撞旧 id 也被避开；顺带使 PATCH 重新
 * 生成桶时自动脱离既有受损行的跨桶同 id）；reuse 既有 secret id 原样沿用
 * （keychain 锚不变），历史受损行不猜测回滚（票面口径：提示用户重填）。 */
type KvIdSource = { taken: ReadonlySet<string>; seq: number };

function normalizeKv(input: unknown, label: string, reuse: KvSpec[] | undefined, shared: KvIdSource): { specs: KvSpec[]; secretValues: Record<string, string>; plainValues: Record<string, string> } {
  const specs: KvSpec[] = [];
  const secretValues: Record<string, string> = {};
  const plainValues: Record<string, string> = {};
  if (input === undefined) return { specs, secretValues, plainValues };
  if (!Array.isArray(input)) throw new RuntimeApiError('validation_error', `${label}格式不正确`, 400);
  if (input.length > 16) throw new RuntimeApiError('validation_error', `${label}最多 16 组`, 400);
  const bucket = Date.now().toString(36);
  input.forEach((raw, i) => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const key = typeof item.key === 'string' ? item.key.trim() : '';
    if (!key) throw new RuntimeApiError('validation_error', `${label}第 ${i + 1} 组键名不能为空`, 400);
    const value = typeof item.value === 'string' ? item.value.trim() : '';
    const secret = item.secret === true;
    const reused = secret && !value && reuse?.find((r) => r.secret && r.key === key);
    let id = reused ? reused.id : `f${bucket}${shared.seq++}`;
    if (!reused) while (shared.taken.has(id)) id = `f${bucket}${shared.seq++}`;
    specs.push({ id, key, secret });
    if (secret) {
      if (value) secretValues[id] = value;
    } else {
      plainValues[id] = value;
    }
  });
  return { specs, secretValues, plainValues };
}

/** 勾选加密但既没填值也不在 keychain → 具名拒绝（技术储备原型 assertSecretValues）。 */
async function assertSecretValues(normalized: { specs: KvSpec[]; secretValues: Record<string, string> }, secrets: McpKeychain, customId: string, label: string): Promise<void> {
  for (const spec of normalized.specs) {
    if (!spec.secret) continue;
    if (!normalized.secretValues[spec.id] && !(await secrets.has(customSecretKey(customId, spec.id)))) {
      throw new RuntimeApiError('validation_error', `${label}“${spec.key}”已勾选加密，请填写值`, 400);
    }
  }
}

function secretView(configured: boolean): { configured: boolean; masked: string | null } {
  return { configured, masked: configured ? '••••••' : null };
}

// ---------------------------------------------------------------------------
// keychain / health / audit 注入面（宿主装配两段式；缺省 fail-closed）
// ---------------------------------------------------------------------------

/** host.keychain 达席形状（get/set/delete/has 四操作最小面；生产实现 = park 一次
 * host.keychain 宿主调用经既有 park/裁决面往返，零新协议零新增 SSE kind）。
 * M024：has 只报存在性（exists:boolean，不解密任何值）——列表/状态/缺 Key 校验
 * 一律走 has；真实取值仍 get，坏密文不被 has 当作可解密保证。 */
export type McpKeychain = {
  has(name: string): Promise<boolean>;
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
};

export type McpHealthEntry = { status: string; error?: string };
export type McpHealthLookup = () => Promise<Record<string, McpHealthEntry> | null>;
export type McpCenterAuditAppend = (input: { threadId?: string; kind: string; subject?: string; payload?: unknown }) => unknown;

// ---------------------------------------------------------------------------
// readiness（技术储备原型 getCaseSearchMcpReadiness 状态机全量移植）
// ---------------------------------------------------------------------------

const CASE_SEARCH_SERVER_KEYS: Record<string, string[]> = {
  pkulaw: ['mcp-case-search-service', 'mcp-case'],
  yuandian: ['all'],
};

export interface CaseSearchReadiness {
  ready: boolean;
  issue?: string;
  title: string;
  providers?: { id: string; name: string; status: string; detail?: string }[];
  guidance?: string;
}

async function getCaseSearchReadiness(
  store: McpCenterStore,
  secrets: McpKeychain | null,
  getHealth: McpHealthLookup | null,
  plugins: readonly McpRemotePluginDef[] = MCP_PLUGINS,
): Promise<CaseSearchReadiness> {
  const format = (issue: string, title: string, explanation: string, providers: { id: string; name: string; status: string; detail?: string }[], steps: string[]): CaseSearchReadiness => ({
    ready: false,
    issue,
    title,
    providers,
    guidance: [
      `### 无法进行真实判例检索：${title}`,
      '',
      explanation,
      ...(providers.length ? ['', `当前状态：${providers.map((item) => `${item.name}（${item.status}${item.detail ? `：${item.detail}` : ''}）`).join('；')}。`] : []),
      '',
      '请按以下步骤处理：',
      '',
      ...steps.map((step, index) => `${index + 1}. ${step}`),
      '',
      '配置完成并显示“已连接”后，请回到本对话重新发送检索请求。',
    ].join('\n'),
  });

  if (!secrets) {
    // runtime 具名适配：keychain 不可达 → 凭据存在性不可见，不谎报「缺少凭据」
    return {
      ready: false,
      issue: 'keychain_unavailable',
      title: '凭据库暂不可达',
      providers: [],
      guidance: [
        '### 无法确认 MCP 凭据状态：凭据库暂不可达',
        '',
        'host.keychain 在当前 runtime 进程不可达（凭据只经密钥链存取，无明文退路），因此无法确认案例 MCP 是否已配置凭据。为避免在无数据源时生成虚假案例，本次检索已停止。',
        '',
        '请按以下步骤处理：',
        '',
        '1. 在装配侧注入 host.keychain（壳 safeStorage 链可达时宿主装配两段式注入）。',
        '2. 注入后回到「MCP 中心」确认插件凭据状态，再重新发送检索请求。',
      ].join('\n'),
    };
  }

  const installed = await Promise.all(
    plugins.map(async (def) => {
      const caseKeys = CASE_SEARCH_SERVER_KEYS[def.id];
      if (!caseKeys) return [];
      const row = store.get(pluginRowId(def.id), 'plugin');
      const cfg = parsePluginConfig(row?.configJson);
      const selectedKeys = cfg.servers.filter((key) => caseKeys.includes(key));
      const selectedNames = selectedKeys
        .map((key) => def.servers.find((server) => server.key === key)?.regName)
        .filter((name): name is string => Boolean(name));
      const missingFields: McpPluginField[] = [];
      for (const field of def.fields) {
        if (field.required && field.secret && !(await secrets.has(pluginSecretKey(def.id, field.key)))) missingFields.push(field);
      }
      return [{ def, row, enabled: row?.enabled === true, selectedNames, missingFields }];
    }),
  ).then((groups) => groups.flat());
  const present = installed.filter((item) => Boolean(item.row));
  if (present.length === 0) {
    return format(
      'not_installed',
      '未安装案例 MCP',
      'Juscite 本身不内置判例数据库；没有案例 MCP 就无法访问真实裁判文书，也不能仅凭模型记忆生成可核验的案号。',
      [],
      [
        '打开左侧「MCP 中心」。',
        '安装「元典」或「北大法宝」中的至少一个案例数据服务；如主要用于判例检索，建议安装元典并使用其统一法律数据服务。',
        '填写该平台提供的 API Key / Access Token，并保持案例服务启用。',
        '等待插件状态显示“已连接”。',
      ],
    );
  }
  const providers = present.map(({ def, enabled, selectedNames, missingFields }) => {
    if (!enabled) return { id: def.id, name: def.name, status: '已停用' };
    if (missingFields.length) return { id: def.id, name: def.name, status: '缺少凭据', detail: missingFields.map((field) => field.label).join('、') };
    if (selectedNames.length === 0) return { id: def.id, name: def.name, status: '未启用案例服务' };
    return { id: def.id, name: def.name, status: '等待连接检查' };
  });
  const eligible = present.filter((item) => item.enabled && item.missingFields.length === 0 && item.selectedNames.length > 0);
  if (eligible.length === 0) {
    const issue = present.some((item) => item.enabled && item.missingFields.length > 0)
      ? 'missing_key'
      : present.some((item) => item.enabled && item.selectedNames.length === 0)
        ? 'case_service_disabled'
        : 'disabled';
    const titles: Record<string, string> = {
      not_installed: '未安装案例 MCP',
      disabled: '案例 MCP 已停用',
      missing_key: '案例 MCP 未配置凭据',
      case_service_disabled: '未启用案例检索服务',
      health_unavailable: '暂时无法确认 MCP 连接状态',
      needs_auth: '案例 MCP 需要重新授权',
      connection_failed: '案例 MCP 连接失败',
      connecting: '案例 MCP 尚未连接完成',
    };
    return format(
      issue,
      titles[issue]!,
      '虽然检测到已安装的插件，但当前没有任何一个具备可调用的案例检索能力，因此本次检索不会发送给模型。',
      providers,
      [
        '打开左侧「MCP 中心」，找到上面列出的插件。',
        issue === 'missing_key' ? '点击「配置」，填写有效的 API Key / Access Token。' : issue === 'disabled' ? '点击「启用」。' : '点击「配置」，勾选案例语义检索或案例关键词检索服务。',
        '保存后等待插件状态显示“已连接”。',
      ],
    );
  }
  const health = getHealth ? await getHealth() : null;
  if (!health) {
    return format(
      'health_unavailable',
      '暂时无法确认 MCP 连接状态',
      '案例插件已经配置，但 AI 内核尚未返回实时连接状态。为避免在无数据源时生成虚假案例，本次检索已停止。',
      providers,
      ['打开「MCP 中心」查看连接状态。', '如刚保存配置，请等待 AI 内核重启完成；若长时间无状态，请停用后重新启用插件。'],
    );
  }
  const checked = eligible.map((item) => {
    const states = item.selectedNames.map((name) => health[name]).filter((s): s is McpHealthEntry => Boolean(s));
    const connected = states.some((state) => state.status === 'connected');
    const auth = states.find(
      (state) => state.status === 'needs_auth' || /(?:401|403|unauthori[sz]ed|forbidden|invalid[_ -]?(?:api[_ -]?)?(?:key|token)|api[_ -]?key|鉴权|授权|密钥)/i.test(state.error ?? ''),
    );
    const failed = states.find((state) => state.status === 'failed');
    const status = connected ? '已连接' : auth ? '凭据无效或需要授权' : failed ? '连接失败' : states.length ? '连接中' : '未注册到 AI 内核';
    return { item, connected, auth, failed, status, detail: auth?.error ?? failed?.error };
  });
  if (checked.some((item) => item.connected)) {
    return {
      ready: true,
      title: '案例 MCP 已连接',
      guidance: '',
      providers: checked.map(({ item, status, detail }) => ({ id: item.def.id, name: item.def.name, status, ...(detail ? { detail } : {}) })),
    };
  }
  const hasAuth = checked.some((item) => item.auth);
  const hasFailed = checked.some((item) => item.failed);
  const issue = hasAuth ? 'needs_auth' : hasFailed ? 'connection_failed' : 'connecting';
  const title = hasAuth ? '案例 MCP 的 Key 无效或已过期' : hasFailed ? '案例 MCP 连接失败' : '案例 MCP 尚未连接完成';
  return format(
    issue,
    title,
    '当前没有案例 MCP 处于“已连接”状态，所以 Juscite 无法执行真实判例检索。错误详情仅用于排查，凭据原文不会显示。',
    checked.map(({ item, status, detail }) => ({ id: item.def.id, name: item.def.name, status, ...(detail ? { detail } : {}) })),
    [
      '打开左侧「MCP 中心」，查看对应插件的连接详情。',
      hasAuth
        ? '点击「配置」，重新填写平台签发的有效 API Key / Access Token，并确认账号仍有接口权限或额度。'
        : hasFailed
          ? '检查网络、服务端地址与平台服务状态；随后停用并重新启用插件以重连。'
          : '等待连接完成；若持续停留在连接中，请停用后重新启用插件。',
      '确认插件显示“已连接”后再重试。',
    ],
  );
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface McpOauthActionResult {
  status: 'connected' | 'needs_auth' | 'pending' | 'cancelled' | 'error';
  serverId: string;
  issuer?: string;
  state?: string;
  authorizationUrl?: string;
  redirectUri?: string;
  error?: string;
}

export interface McpCenterOauthActions {
  start(input: { serverId: string; redirectUri?: string; principalId?: string }): Promise<McpOauthActionResult>;
  callback(input: {
    serverId: string;
    state: string;
    code?: string;
    issuer?: string;
    clientId?: string;
    error?: string;
    principalId?: string;
  }): Promise<McpOauthActionResult>;
  cancel(input: { serverId: string; principalId?: string }): Promise<McpOauthActionResult>;
  providerFor(serverId: string, server: McpServerConfig, principalId?: string): KeychainOAuthProviderHandle | undefined;
}

export type McpRegistryChangedHook = () => Promise<void> | void;

export interface McpCenterModuleHandle {
  module: RuntimeModule;
  store: McpCenterStore;
  setKeychain(fn: McpKeychain | null): void;
  setHealth(fn: McpHealthLookup | null): void;
  setAuditAppend(fn: McpCenterAuditAppend): void;
  setOauthProvider(fn: McpToolProvider | null): void;
  setOnRegistryChanged(fn: McpRegistryChangedHook | null): void;
  projectEnabledServers(): Promise<McpProjectionResult>;
  lastProjectionDiagnostics(): readonly McpProjectionDiagnostic[];
  oauth: McpCenterOauthActions;
}

/** Pure projection helper: converts one plugin definition + selection + resolved secrets
 * via `def.buildServers` into normalized `McpServerConfig` entries. */
export function projectPluginToMcpServers(
  def: McpRemotePluginDef,
  cfg: Pick<PluginConfig, 'servers' | 'values'>,
  resolvedSecrets: Readonly<Record<string, string>>,
): { servers: Record<string, McpServerConfig>; diagnostics: McpProjectionDiagnostic[] } {
  const servers: Record<string, McpServerConfig> = {};
  const diagnostics: McpProjectionDiagnostic[] = [];
  const built = def.buildServers(cfg.servers, (fieldKey) => resolvedSecrets[fieldKey] ?? cfg.values[fieldKey] ?? '');
  for (const item of built) {
    const transport = item.transport ?? def.transport ?? 'streamable-http';
    const raw: Record<string, unknown> = {
      enabled: true,
      transport,
      ...(transport === 'stdio'
        ? {
            command: item.command,
            args: item.args ?? [],
            env: item.env ?? {},
          }
        : {
            url: item.url,
            headers: item.headers ?? {},
            env: item.env ?? {},
          }),
      trustScope: 'user',
      trustedWorkspaceRoots: [],
      timeoutMs: DEFAULT_MCP_SERVER_TIMEOUT_MS,
      ...(item.prewarm === false ? { prewarm: false } : {}),
      ...(item.oauth ? { oauth: item.oauth } : {}),
    };
    try {
      servers[item.regName] = normalizeMcpServer(item.regName, raw);
    } catch (err) {
      diagnostics.push({
        sourceKind: 'plugin',
        sourceId: `${def.id}:${item.regName}`,
        code: 'invalid_config',
        message: `projected server ${item.regName} rejected by config normalizer: ${err instanceof Error ? err.name : 'invalid_config'}`,
      });
    }
  }
  return { servers, diagnostics };
}

function oauthErrorStatus(code: McpOauthFlowError['code']): number {
  switch (code) {
    case 'oauth_timeout':
      return 408;
    case 'oauth_state_invalid_or_replayed':
    case 'oauth_state_mismatch':
    case 'oauth_issuer_mismatch':
    case 'oauth_client_mismatch':
    case 'oauth_denied':
      return 401;
    case 'oauth_keychain_unavailable':
      return 503;
    default:
      return 400;
  }
}

export function createMcpCenterModule(deps: {
  dbPath: string;
  plugins?: readonly McpRemotePluginDef[];
}): McpCenterModuleHandle {
  const store = new McpCenterStore(deps.dbPath);
  const pluginDefs = deps.plugins ?? MCP_PLUGINS;
  let keychain: McpKeychain | null = null;
  let getHealth: McpHealthLookup | null = null;
  let auditAppend: McpCenterAuditAppend = () => undefined;
  let mcpProvider: McpToolProvider | null = null;
  let onRegistryChanged: McpRegistryChangedHook | null = null;
  let lastDiagnostics: McpProjectionDiagnostic[] = [];
  const pendingStates = new PendingOAuthStateStore();
  const oauthProviders = new Map<string, KeychainOAuthProviderHandle>();

  const findPluginDef = (id: string): McpRemotePluginDef | undefined =>
    pluginDefs.find((p) => p.id === id);

  const notifyRegistryChanged = async (): Promise<void> => {
    if (!onRegistryChanged) return;
    await onRegistryChanged();
  };

  const requireKeychain = (): McpKeychain => {
    if (!keychain) {
      throw new RuntimeApiError(
        'capability_unavailable',
        'host.keychain is not reachable from this runtime process (shell safeStorage owns the ciphertext; B0-R3); MCP credentials stay fail-closed instead of storing plaintext in mcp_registry',
        503,
      );
    }
    return keychain;
  };

  /** S2-C0 projection seam: projects enabled plugin + custom registry rows into normalized
   * McpServerConfig entries using def.buildServers and host.keychain credential resolution.
   * Strictly fail-closed when host.keychain is unavailable or required secrets are absent. */
  const projectEnabledServers = async (): Promise<McpProjectionResult> => {
    const servers: Record<string, McpServerConfig> = {};
    const diagnostics: McpProjectionDiagnostic[] = [];
    const secretSet = new Set<string>();

    for (const row of store.listPlugins()) {
      if (!row.enabled) continue;
      const pluginId = row.id.startsWith('plugin:') ? row.id.slice('plugin:'.length) : row.id;
      const def = findPluginDef(pluginId);
      if (!def) {
        diagnostics.push({
          sourceKind: 'plugin',
          sourceId: pluginId,
          code: 'unknown_plugin',
          message: `enabled plugin row ${row.id} has no matching definition`,
        });
        continue;
      }
      const cfg = parsePluginConfig(row.configJson);
      const authMode: McpPluginAuthMode = def.authMode ?? 'bearer';
      const secretFields = def.fields.filter((f) => f.secret);
      const requiresSecret = secretFields.some((f) => f.required);
      const requiresKeychain = requiresSecret || authMode === 'oauth';
      if (requiresKeychain && !keychain) {
        diagnostics.push({
          sourceKind: 'plugin',
          sourceId: def.id,
          code: 'keychain_unavailable',
          message: `host.keychain unavailable; plugin ${def.id} projection skipped fail-closed`,
        });
        continue;
      }
      const resolvedSecrets: Record<string, string> = {};
      const missingRequired: string[] = [];
      for (const field of secretFields) {
        if (!keychain) {
          if (field.required) missingRequired.push(field.key);
          continue;
        }
        const value = await keychain.get(pluginSecretKey(def.id, field.key));
        const trimmed = typeof value === 'string' ? value.trim() : '';
        if (trimmed) {
          resolvedSecrets[field.key] = trimmed;
          secretSet.add(trimmed);
          const stripped = stripBearerPrefix(trimmed);
          if (stripped) secretSet.add(stripped);
        } else if (field.required) {
          missingRequired.push(field.key);
        }
      }
      if (missingRequired.length > 0) {
        diagnostics.push({
          sourceKind: 'plugin',
          sourceId: def.id,
          code: 'missing_secret',
          message: `plugin ${def.id} missing required secret fields in host.keychain: ${missingRequired.join(', ')}`,
        });
        continue;
      }
      const projected = projectPluginToMcpServers(def, cfg, resolvedSecrets);
      Object.assign(servers, projected.servers);
      diagnostics.push(...projected.diagnostics);
    }

    for (const row of store.listCustom()) {
      if (!row.enabled) continue;
      const cfg = parseCustomConfig(row.configJson);
      const hasSecretSpecs = [...cfg.headers, ...cfg.env].some((s) => s.secret);
      if (hasSecretSpecs && !keychain) {
        diagnostics.push({
          sourceKind: 'custom',
          sourceId: row.id,
          code: 'keychain_unavailable',
          message: `host.keychain unavailable; custom MCP ${row.id} projection skipped fail-closed`,
        });
        continue;
      }
      const headers: Record<string, string> = {};
      const env: Record<string, string> = {};
      let missingSecret = false;
      for (const spec of cfg.headers) {
        if (spec.secret) {
          const val = await keychain!.get(customSecretKey(row.id, spec.id));
          const trimmed = typeof val === 'string' ? val.trim() : '';
          if (!trimmed) {
            missingSecret = true;
            break;
          }
          headers[spec.key] = trimmed;
          secretSet.add(trimmed);
          const stripped = stripBearerPrefix(trimmed);
          if (stripped) secretSet.add(stripped);
        } else {
          headers[spec.key] = cfg.values[spec.id] ?? '';
        }
      }
      if (!missingSecret) {
        for (const spec of cfg.env) {
          if (spec.secret) {
            const val = await keychain!.get(customSecretKey(row.id, spec.id));
            const trimmed = typeof val === 'string' ? val.trim() : '';
            if (!trimmed) {
              missingSecret = true;
              break;
            }
            env[spec.key] = trimmed;
            secretSet.add(trimmed);
          } else {
            env[spec.key] = cfg.values[spec.id] ?? '';
          }
        }
      }
      if (missingSecret) {
        diagnostics.push({
          sourceKind: 'custom',
          sourceId: row.id,
          code: 'missing_secret',
          message: `custom MCP ${row.id} missing required secret value in host.keychain`,
        });
        continue;
      }
      try {
        if (row.transport === 'remote') {
          servers[row.id] = normalizeMcpServer(row.id, {
            enabled: true,
            transport: 'streamable-http',
            url: row.endpoint ?? '',
            headers,
            env,
            trustScope: 'user',
            trustedWorkspaceRoots: [],
            timeoutMs: DEFAULT_MCP_SERVER_TIMEOUT_MS,
          });
        } else {
          const argv = parseCommandLine(row.endpoint ?? '');
          if (argv.length === 0) throw new Error('empty stdio command');
          servers[row.id] = normalizeMcpServer(row.id, {
            enabled: true,
            transport: 'stdio',
            command: argv[0],
            args: argv.slice(1),
            headers,
            env,
            trustScope: 'workspace',
            trustedWorkspaceRoots: [],
            timeoutMs: DEFAULT_MCP_SERVER_TIMEOUT_MS,
          });
        }
      } catch (err) {
        diagnostics.push({
          sourceKind: 'custom',
          sourceId: row.id,
          code: 'invalid_config',
          message: `custom MCP ${row.id} rejected by config normalizer: ${err instanceof Error ? err.name : 'invalid_config'}`,
        });
      }
    }

    lastDiagnostics = diagnostics;
    return { servers, diagnostics, secretValues: [...secretSet] };
  };

  const oauthScopeKey = (serverId: string, principalId?: string): string =>
    `${principalId?.trim() || ''}\0${serverId}`;

  const requireOauthServer = (serverId: string): McpServerConfig => {
    if (!mcpProvider) throw new RuntimeApiError('capability_unavailable', 'MCP provider is not configured', 503);
    const server = mcpProvider.getConfig().servers[serverId];
    if (!server) throw new RuntimeApiError('not_found', `未知 MCP 服务：${serverId}`, 404);
    if (server.transport === 'stdio' || !server.url || !server.oauth?.issuer) {
      throw new RuntimeApiError('validation_error', `MCP 服务 ${serverId} 未配置 OAuth issuer 或非网络传输`, 400);
    }
    return server;
  };

  const providerFor = (
    serverId: string,
    server: McpServerConfig,
    principalId?: string,
  ): KeychainOAuthProviderHandle | undefined => {
    if (!keychain || !server.oauth?.issuer) return undefined;
    const key = oauthScopeKey(serverId, principalId);
    const existing = oauthProviders.get(key);
    if (existing && existing.issuer === server.oauth.issuer.replace(/\/$/, '')) {
      return existing;
    }
    const created = createKeychainOAuthProvider({
      serverId,
      issuer: server.oauth.issuer,
      clientId: server.oauth.clientId,
      scopes: server.oauth.scopes,
      keychain,
      principalId,
      pendingStates,
    });
    oauthProviders.set(key, created);
    return created;
  };

  const oauth: McpCenterOauthActions = {
    providerFor,

    async start({ serverId, redirectUri, principalId }): Promise<McpOauthActionResult> {
      const secrets = requireKeychain();
      const server = requireOauthServer(serverId);
      const issuer = server.oauth!.issuer!;
      const key = oauthScopeKey(serverId, principalId);
      const provider = createKeychainOAuthProvider({
        serverId,
        issuer,
        clientId: server.oauth!.clientId,
        scopes: server.oauth!.scopes,
        redirectUrl: redirectUri,
        keychain: secrets,
        principalId,
        pendingStates,
      });
      oauthProviders.set(key, provider);
      const flow = await provider.beginFlow(redirectUri);
      const authResult = await mcpSdkAuth(provider, { serverUrl: server.url! });
      if (authResult === 'AUTHORIZED') {
        await provider.cancelFlow();
        auditAppend({
          kind: 'mcp.oauth.start',
          subject: serverId,
          payload: { status: 'connected', issuer: provider.issuer, ...(principalId ? { actor: principalId } : {}) },
        });
        return { status: 'connected', serverId, issuer: provider.issuer };
      }
      const authorizationUrl = provider.lastAuthorizationUrl();
      const active = provider.pendingFlow() ?? flow;
      auditAppend({
        kind: 'mcp.oauth.start',
        subject: serverId,
        payload: { status: 'pending', issuer: provider.issuer, ...(principalId ? { actor: principalId } : {}) },
      });
      return {
        status: 'pending',
        serverId,
        issuer: provider.issuer,
        state: active.state,
        ...(authorizationUrl ? { authorizationUrl } : {}),
        ...(active.redirectUri ? { redirectUri: active.redirectUri } : {}),
      };
    },

    async callback({ serverId, state, code, issuer, clientId, error, principalId }): Promise<McpOauthActionResult> {
      requireKeychain();
      const server = requireOauthServer(serverId);
      const key = oauthScopeKey(serverId, principalId);
      const provider = oauthProviders.get(key) ?? providerFor(serverId, server, principalId);
      if (!provider) throw new RuntimeApiError('capability_unavailable', 'host.keychain unavailable', 503);
      try {
        await provider.consumeCallback({ state, issuer, clientId, error });
      } catch (err) {
        await mcpProvider?.clearPendingTransport(serverId, principalId)?.close().catch(() => {});
        if (err instanceof McpOauthFlowError) {
          auditAppend({
            kind: 'mcp.oauth.callback',
            subject: serverId,
            payload: { status: 'error', error: err.code, ...(principalId ? { actor: principalId } : {}) },
          });
          throw new RuntimeApiError('unauthorized', err.code, oauthErrorStatus(err.code));
        }
        throw err;
      }
      if (!code || !code.trim()) {
        await provider.cancelFlow();
        await mcpProvider?.clearPendingTransport(serverId, principalId)?.close().catch(() => {});
        throw new RuntimeApiError('validation_error', 'oauth_code_required', 400);
      }
      try {
        const pendingTransport: McpOauthTransport | undefined = mcpProvider?.getPendingTransport(serverId, principalId);
        if (pendingTransport) {
          await mcpProvider!.completeOAuth(serverId, code.trim(), principalId);
        } else {
          await mcpSdkAuth(provider, { serverUrl: server.url!, authorizationCode: code.trim() });
        }
        await provider.invalidateCredentials?.('verifier');
      } catch (err) {
        await provider.cancelFlow();
        auditAppend({
          kind: 'mcp.oauth.callback',
          subject: serverId,
          payload: { status: 'error', error: 'oauth_exchange_failed', ...(principalId ? { actor: principalId } : {}) },
        });
        throw new RuntimeApiError('unauthorized', 'oauth_exchange_failed', 401);
      }
      auditAppend({
        kind: 'mcp.oauth.callback',
        subject: serverId,
        payload: { status: 'connected', issuer: provider.issuer, ...(principalId ? { actor: principalId } : {}) },
      });
      return { status: 'connected', serverId, issuer: provider.issuer };
    },

    async cancel({ serverId, principalId }): Promise<McpOauthActionResult> {
      const key = oauthScopeKey(serverId, principalId);
      const provider = oauthProviders.get(key);
      if (provider) {
        await provider.cancelFlow();
      } else {
        pendingStates.delete(serverId, principalId);
      }
      const pendingTransport = mcpProvider?.clearPendingTransport(serverId, principalId);
      if (pendingTransport) await pendingTransport.close().catch(() => {});
      auditAppend({
        kind: 'mcp.oauth.cancel',
        subject: serverId,
        payload: { status: 'cancelled', ...(principalId ? { actor: principalId } : {}) },
      });
      return { status: 'cancelled', serverId };
    },
  };

  const module: RuntimeModule = {
    name: MCP_CENTER_MODULE_NAME,
    inject: [],
    apply(ctx: ModuleContext): void {
      ctx.capabilities.register({
        id: 'juscite.mcp.center.registry',
        title: 'MCP center registry (plugins/customs catalog + toggles; credentials via host.keychain, remote slots registry-only - no outbound connection)',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });

      const audit = (kind: string, subject: string, payload: unknown): void => {
        auditAppend({ kind, subject, payload });
      };

      const requirePluginDef = (pluginId: string): McpRemotePluginDef => {
        const def = findPluginDef(pluginId ?? '');
        if (!def) throw new RuntimeApiError('not_found', `未知插件：${pluginId}`, 404);
        return def;
      };

      const pluginRowOf = (pluginId: string): McpRegistryRow | undefined => store.get(pluginRowId(pluginId), 'plugin');

      const customRowOf = (id: string): McpRegistryRow => {
        const row = store.get(id, 'custom');
        if (!row) throw new RuntimeApiError('not_found', `未知自接 MCP：${id}`, 404);
        return row;
      };

      // PIT #51（RV-04）安全迁移「先安全迁移现行行」：既有 custom 行的 values
      // 可能滞留早已失活 spec id 的旧明文（plain→secret/删除/改名遗留）——启动
      // 即按最终非密 spec 集重建一次（幂等：无失活 id 的行零改写）。只摘 values
      // 里失活的键，headers/env specs 与其余字段字节面不动；失败即上抛（fail
      // loud，绝不半迁移后谎报干净）。
      for (const r of store.listCustom()) {
        let raw: Record<string, unknown>;
        try {
          const parsed: unknown = JSON.parse(r.configJson ?? '{}');
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
          raw = parsed as Record<string, unknown>;
        } catch {
          continue; // 非 JSON 行不在本迁移语义内（原样保留，读取面自有解析错误路径）
        }
        const cfg = parseCustomConfig(r.configJson);
        const liveIds = new Set([...cfg.headers, ...cfg.env].filter((s) => !s.secret).map((s) => s.id));
        const stale = Object.keys(raw.values ?? {}).filter((fid) => typeof fid === 'string' && !liveIds.has(fid));
        if (stale.length === 0) continue;
        const values: Record<string, string> = {};
        for (const [fid, v] of Object.entries(cfg.values)) {
          if (liveIds.has(fid)) values[fid] = v;
        }
        raw.values = values;
        store.update(r.id, { configJson: JSON.stringify(raw) });
      }

      /** 插件视图（#139）；secret 面只投影 configured/masked（has 语义），值零出面。 */
      const pluginView = async (def: McpRemotePluginDef, row: McpRegistryRow | undefined): Promise<Record<string, unknown>> => {
        const cfg = parsePluginConfig(row?.configJson);
        const secretViews: Record<string, { configured: boolean; masked: string | null }> = {};
        for (const f of def.fields) {
          if (f.secret) {
            // M024：列表面只核存在性（has 不解密）；masked 恒固定圆点。
            const present = keychain ? await keychain.has(pluginSecretKey(def.id, f.key)) : false;
            secretViews[f.key] = secretView(present);
          }
        }
        return {
          id: def.id,
          name: def.name,
          tagline: def.tagline,
          homepage: def.homepage,
          fields: def.fields,
          servers: def.servers,
          installed: Boolean(row),
          enabled: row?.enabled === true,
          selected: row ? cfg.servers : defaultSelection(def),
          secrets: secretViews,
          legacyImport: !row && Boolean(LEGACY_SECRET_KEYS[def.id]),
        };
      };

      /** 自定义视图（#134/#139）；非密 spec 出 value，secret spec 只出 configured/masked。 */
      const customView = async (row: McpRegistryRow): Promise<Record<string, unknown>> => {
        const cfg = parseCustomConfig(row.configJson);
        const kvView = async (specs: KvSpec[]): Promise<Record<string, unknown>[]> =>
          Promise.all(
            specs.map(async (s) => {
              if (!s.secret) return { ...s, secret: false, value: cfg.values[s.id] ?? '' };
              const present = keychain ? await keychain.has(customSecretKey(row.id, s.id)) : false;
              return { ...s, secret: true, ...secretView(present) };
            }),
          );
        return {
          id: row.id,
          name: row.name,
          transport: row.transport,
          endpoint: row.endpoint,
          enabled: row.enabled,
          headers: await kvView(cfg.headers),
          env: await kvView(cfg.env),
        };
      };

      // ---- center 3 ----

      // GET /center —— #139 mcp:center:list + #147 mcp:list 全量清单语义
      // （FIRST_PARTY_MCPS + REMOTE_SLOT_MAP + 三方插件视图 + 自定义视图；
      // ER-C4-k 消解）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.mcp.center/center',
        handler: async () => ({
          firstParty: FIRST_PARTY_MCPS,
          remoteSlots: REMOTE_SLOT_MAP,
          plugins: await Promise.all(pluginDefs.map((def) => pluginView(def, pluginRowOf(def.id)))),
          customs: await Promise.all(store.listCustom().map((r) => customView(r))),
          keychain: keychain ? 'available' : 'unavailable',
        }),
      });

      // GET /health —— #140（内存健康表；技术储备原型语义：无 getHealth → ready:false 空表）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.mcp.center/health',
        handler: async () => {
          if (!getHealth) return { ready: false, servers: {} };
          const servers = await getHealth();
          return { ready: servers !== null, servers: servers ?? {} };
        },
      });

      // GET /readiness —— #141 case-search-readiness 状态机（登记面 + keychain
      // has + 健康投影；零外部连通）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.mcp.center/readiness',
        handler: async () => getCaseSearchReadiness(store, keychain, getHealth, pluginDefs),
      });

      // ---- plugins 5 ----

      // POST /plugins —— #142 install（required secret → keychain；EXACT server
      // key 白名单；UPSERT 技术储备原型 ON CONFLICT 语义）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.mcp.center/plugins',
        handler: async (_req, _match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          const pluginId = typeof b.pluginId === 'string' ? b.pluginId : '';
          const fields = (b.fields ?? {}) as Record<string, unknown>;
          const maybeDef = findPluginDef(pluginId);
          const keylessAllowed = maybeDef !== undefined
            && (maybeDef.authMode === 'none' || maybeDef.authMode === 'optional-bearer')
            && !maybeDef.fields.some((f) => {
              if (!f.secret) return false;
              if (f.required) return true;
              const raw = fields[f.key];
              return typeof raw === 'string' && raw.trim().length > 0;
            });
          const secrets = keylessAllowed ? keychain : requireKeychain();
          const def = requirePluginDef(pluginId);
          const values: Record<string, string> = {};
          for (const f of def.fields) {
            const raw = fields[f.key];
            const v = typeof raw === 'string' ? raw.trim() : '';
            if (f.required && !v && !(secrets && (await secrets.has(pluginSecretKey(def.id, f.key))))) {
              throw new RuntimeApiError('validation_error', `请输入${f.label}`, 400);
            }
            if (v) {
              if (f.secret) await requireKeychain().set(pluginSecretKey(def.id, f.key), v);
              else values[f.key] = v;
            }
          }
          const servers = validateSelection(def, b.servers);
          const config = JSON.stringify({ servers, values });
          const rowTransport = def.transport === 'stdio' ? 'local' : 'remote';
          store.upsert({ id: pluginRowId(def.id), name: def.name, transport: rowTransport, endpoint: def.urlTemplate, enabled: true, kind: 'plugin', configJson: config });
          audit('mcp.plugin.install', def.id, { servers });
          await notifyRegistryChanged();
          return { ok: true, servers };
        },
      });

      // POST /plugins/import-legacy —— #146（字面量段先于 :id 注册；键复制，
      // 原值不删不改）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.mcp.center/plugins/import-legacy',
        handler: async (_req, _match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          const secrets = requireKeychain();
          const def = requirePluginDef(typeof b.pluginId === 'string' ? b.pluginId : '');
          if (pluginRowOf(def.id)) throw new RuntimeApiError('conflict', '该插件已安装', 409);
          const legacyKey = LEGACY_SECRET_KEYS[def.id];
          if (!legacyKey) throw new RuntimeApiError('conflict', '该插件没有可导入的历史凭据', 409);
          const legacy = await secrets.get(legacyKey);
          if (!legacy) throw new RuntimeApiError('conflict', '未检测到历史凭据，请直接输入', 409);
          const field = def.fields.find((f) => f.secret);
          if (!field) throw new RuntimeApiError('conflict', '插件缺少凭据字段', 409);
          await secrets.set(pluginSecretKey(def.id, field.key), legacy);
          const config = JSON.stringify({ servers: defaultSelection(def), values: {} });
          store.insert({ id: pluginRowId(def.id), name: def.name, transport: 'remote', endpoint: def.urlTemplate, enabled: true, kind: 'plugin', configJson: config });
          audit('mcp.plugin.import-legacy', def.id, { source: legacyKey });
          await notifyRegistryChanged();
          return { ok: true };
        },
      });

      // POST /plugins/:id/uninstall —— #143（凭据逐字段清除 + 行删除）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.mcp.center/plugins/:id/uninstall',
        handler: async (_req, match) => {
          const pluginId = match.params.id ?? '';
          const maybeDef = findPluginDef(pluginId);
          const hasSecrets = !maybeDef || maybeDef.fields.some((f) => f.secret) || maybeDef.authMode === 'oauth';
          const secrets = hasSecrets ? requireKeychain() : keychain;
          const def = requirePluginDef(pluginId);
          if (!pluginRowOf(def.id)) throw new RuntimeApiError('conflict', '该插件尚未安装', 409);
          if (secrets) {
            for (const f of def.fields) {
              if (f.secret) await secrets.delete(pluginSecretKey(def.id, f.key));
            }
          }
          store.remove(pluginRowId(def.id));
          audit('mcp.plugin.uninstall', def.id, { detail: '已卸载并清除凭据' });
          await notifyRegistryChanged();
          return { ok: true };
        },
      });

      // POST /plugins/:id/configure —— #144（部分字段更新 + server 选择；
      // 无变化不落库不落账，技术储备原型 changed 语义）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.mcp.center/plugins/:id/configure',
        handler: async (_req, match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          const pluginId = match.params.id ?? '';
          const fields = (b.fields ?? {}) as Record<string, unknown>;
          const maybeDef = findPluginDef(pluginId);
          const keylessConfigure = maybeDef !== undefined
            && (maybeDef.authMode === 'none' || maybeDef.authMode === 'optional-bearer')
            && !maybeDef.fields.some((f) => {
              if (!f.secret) return false;
              const raw = fields[f.key];
              return typeof raw === 'string' && raw.trim().length > 0;
            });
          const secrets = keylessConfigure ? keychain : requireKeychain();
          const def = requirePluginDef(pluginId);
          const row = pluginRowOf(def.id);
          if (!row) throw new RuntimeApiError('conflict', '该插件尚未安装', 409);
          const cur = parsePluginConfig(row.configJson);
          const values = { ...cur.values };
          let changed = false;
          for (const f of def.fields) {
            const raw = fields[f.key];
            const v = typeof raw === 'string' ? raw.trim() : '';
            if (!v) continue;
            if (f.secret) await (secrets ?? requireKeychain()).set(pluginSecretKey(def.id, f.key), v);
            else values[f.key] = v;
            changed = true;
          }
          const servers = b.servers !== undefined ? validateSelection(def, b.servers) : cur.servers;
          if (JSON.stringify(servers) !== JSON.stringify(cur.servers)) changed = true;
          if (changed) {
            const config = JSON.stringify({ servers, values });
            store.update(pluginRowId(def.id), { configJson: config });
            audit('mcp.plugin.configure', def.id, { servers });
            await notifyRegistryChanged();
          }
          return { ok: true, servers };
        },
      });

      // POST /plugins/:id/toggle —— #145
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.mcp.center/plugins/:id/toggle',
        handler: async (_req, match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          const def = requirePluginDef(match.params.id ?? '');
          if (!pluginRowOf(def.id)) throw new RuntimeApiError('conflict', '该插件尚未安装', 409);
          const enabled = b.enabled === true;
          if (enabled && (def.fields.some((f) => f.secret && f.required) || def.authMode === 'oauth')) {
            requireKeychain();
          }
          store.update(pluginRowId(def.id), { enabled });
          audit('mcp.plugin.toggle', def.id, { detail: enabled ? '启用' : '停用' });
          await notifyRegistryChanged();
          return { ok: true, enabled };
        },
      });

      // ---- custom 5 ----

      // GET /custom —— #134（秘密面只投影 configured/masked，值零出面）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.mcp.center/custom',
        handler: async () => Promise.all(store.listCustom().map((r) => customView(r))),
      });

      // POST /custom —— #135 add（local=parseCommandLine 非空 / remote=http(s)；
      // secret 键值只落 keychain；config_json 只存 specs + 非密 values）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.mcp.center/custom',
        handler: async (_req, _match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          const secrets = requireKeychain();
          const name = typeof b.name === 'string' ? b.name.trim() : '';
          const endpoint = typeof b.endpoint === 'string' ? b.endpoint.trim() : '';
          if (!name || !endpoint) throw new RuntimeApiError('validation_error', '名称与端点不能为空', 400);
          const transport = b.transport === undefined || b.transport === 'local' ? 'local' : b.transport === 'remote' ? 'remote' : null;
          if (!transport) throw new RuntimeApiError('validation_error', '类型仅支持 remote 或 local', 400);
          if (transport === 'remote' && !/^https?:\/\//i.test(endpoint)) throw new RuntimeApiError('validation_error', '远程端点需以 http(s):// 开头', 400);
          if (transport === 'local' && parseCommandLine(endpoint).length === 0) throw new RuntimeApiError('validation_error', '本地启动命令不能为空', 400);
          // PIT #69：同请求两桶共用唯一 id 序源（同毫秒 header/env 不再重号）
          const idSource: KvIdSource = { taken: new Set(), seq: 0 };
          const headers = normalizeKv(b.headers, '请求头', undefined, idSource);
          const env = normalizeKv(b.env, '环境变量', undefined, idSource);
          // id 形状沿技术储备原型 mcp-custom-<Date.now 基36>；同毫秒碰撞缺陷具名修正：
          // 碰撞时补 4 位随机基36 后缀（技术储备原型同毫秒两次 add 会撞主键，批5 修正）
          let id = `mcp-custom-${Date.now().toString(36)}`;
          for (let attempt = 0; store.get(id, 'custom') !== undefined; attempt += 1) {
            if (attempt >= 5) throw new RuntimeApiError('conflict', '自接 MCP id 生成冲突，请重试', 409);
            id = `mcp-custom-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
          }
          await assertSecretValues(headers, secrets, id, '请求头');
          await assertSecretValues(env, secrets, id, '环境变量');
          const config = JSON.stringify({ headers: headers.specs, env: env.specs, values: { ...headers.plainValues, ...env.plainValues } });
          store.insert({ id, name, transport, endpoint, enabled: true, kind: 'custom', configJson: config });
          for (const [fid, v] of Object.entries({ ...headers.secretValues, ...env.secretValues })) {
            await secrets.set(customSecretKey(id, fid), v);
          }
          audit('mcp.custom.add', id, { detail: `${name}（${transport}）` });
          await notifyRegistryChanged();
          return { id, name, transport, endpoint, enabled: 1 };
        },
      });

      // PATCH /custom/:id —— #136 update（secret 无值复用既有 spec id；删除的
      // secret spec 同步清 keychain）
      ctx.routes.register({
        method: 'PATCH',
        path: '/v1/juscite.mcp.center/custom/:id',
        handler: async (_req, match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          const secrets = requireKeychain();
          const id = typeof b.id === 'string' && b.id ? b.id : (match.params.id ?? '');
          const row = customRowOf(id);
          const name = b.name !== undefined ? String(b.name).trim() : row.name;
          if (!name) throw new RuntimeApiError('validation_error', '名称不能为空', 400);
          const endpoint = b.endpoint !== undefined ? String(b.endpoint).trim() : row.endpoint ?? '';
          if (!endpoint) throw new RuntimeApiError('validation_error', '端点不能为空', 400);
          const transport = b.transport !== undefined ? (b.transport === 'remote' ? 'remote' : b.transport === 'local' ? 'local' : null) : row.transport === 'remote' ? 'remote' : 'local';
          if (!transport) throw new RuntimeApiError('validation_error', '类型仅支持 remote 或 local', 400);
          if (transport === 'remote' && !/^https?:\/\//i.test(endpoint)) throw new RuntimeApiError('validation_error', '远程端点需以 http(s):// 开头', 400);
          if (transport === 'local' && parseCommandLine(endpoint).length === 0) throw new RuntimeApiError('validation_error', '本地启动命令不能为空', 400);
          const cur = parseCustomConfig(row.configJson);
          // PIT #69：既占 id 集 = cur 两桶全部 spec id（新 id 避开，跨调用同
          // 毫秒撞旧 id 不可达）；同请求两桶共用唯一 id 序源（同毫秒不重号）
          const idSource: KvIdSource = { taken: new Set([...cur.headers, ...cur.env].map((s) => s.id)), seq: 0 };
          const nextHeaders = b.headers !== undefined ? normalizeKv(b.headers, '请求头', cur.headers, idSource) : undefined;
          const nextEnv = b.env !== undefined ? normalizeKv(b.env, '环境变量', cur.env, idSource) : undefined;
          const headers = nextHeaders ? nextHeaders.specs : cur.headers;
          const env = nextEnv ? nextEnv.specs : cur.env;
          // PIT #51（RV-04）：values 按最终非密 spec 集重建，不再无限继承旧 Map——
          // plain→secret（新 secret spec 换新 id）、删除、改名（换 id）产生的失活
          // spec id 的旧明文一律清理，绝不滞留当前 config_json（keychain 清理链
          // 原样；历史备份/WAL 取证残留另账，票面同限）。
          const livePlainIds = new Set([...headers, ...env].filter((s) => !s.secret).map((s) => s.id));
          const values: Record<string, string> = {};
          for (const [fid, v] of Object.entries(cur.values)) {
            if (livePlainIds.has(fid)) values[fid] = v;
          }
          if (nextHeaders) Object.assign(values, nextHeaders.plainValues);
          if (nextEnv) Object.assign(values, nextEnv.plainValues);
          const keepIds = new Set([...headers, ...env].filter((s) => s.secret).map((s) => s.id));
          for (const s of [...cur.headers, ...cur.env]) {
            if (s.secret && !keepIds.has(s.id)) await secrets.delete(customSecretKey(id, s.id));
          }
          for (const [fid, v] of Object.entries({ ...(nextHeaders?.secretValues ?? {}), ...(nextEnv?.secretValues ?? {}) })) {
            await secrets.set(customSecretKey(id, fid), v);
          }
          const config = JSON.stringify({ headers, env, values });
          store.rewrite(id, { name, transport, endpoint });
          store.update(id, { configJson: config });
          audit('mcp.custom.update', id, { detail: name });
          await notifyRegistryChanged();
          return { ok: true };
        },
      });

      // DELETE /custom/:id —— #137 remove（凭据逐 spec 清除）
      ctx.routes.register({
        method: 'DELETE',
        path: '/v1/juscite.mcp.center/custom/:id',
        handler: async (_req, match) => {
          const secrets = requireKeychain();
          const id = match.params.id ?? '';
          const row = customRowOf(id);
          const cfg = parseCustomConfig(row.configJson);
          for (const s of [...cfg.headers, ...cfg.env]) {
            if (s.secret) await secrets.delete(customSecretKey(id, s.id));
          }
          store.remove(id);
          audit('mcp.custom.remove', id, { detail: row.name });
          await notifyRegistryChanged();
          return { ok: true };
        },
      });

      // POST /custom/:id/toggle —— #138
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.mcp.center/custom/:id/toggle',
        handler: async (_req, match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          const id = match.params.id ?? '';
          const row = customRowOf(id);
          const enabled = b.enabled === true;
          if (enabled) {
            const cfg = parseCustomConfig(row.configJson);
            if ([...cfg.headers, ...cfg.env].some((s) => s.secret)) requireKeychain();
          }
          store.update(id, { enabled });
          audit('mcp.custom.toggle', id, { detail: enabled ? '启用' : '停用' });
          await notifyRegistryChanged();
          return { ok: true, enabled };
        },
      });
    },
  };

  return {
    module,
    store,
    setKeychain(fn: McpKeychain | null): void {
      keychain = fn;
    },
    setHealth(fn: McpHealthLookup | null): void {
      getHealth = fn;
    },
    setAuditAppend(fn: McpCenterAuditAppend): void {
      auditAppend = fn;
    },
    setOauthProvider(fn: McpToolProvider | null): void {
      mcpProvider = fn;
      fn?.setOauthProviderFactory((serverId, server, principalId) => providerFor(serverId, server, principalId));
    },
    setOnRegistryChanged(fn: McpRegistryChangedHook | null): void {
      onRegistryChanged = fn;
    },
    projectEnabledServers,
    lastProjectionDiagnostics(): readonly McpProjectionDiagnostic[] {
      return lastDiagnostics;
    },
    oauth,
  };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：追加序由 http-server 装配段决定（I-1 追加，本批表尾）。失败即抛。 */
export function mountMcpCenterModule(
  router: Router,
  deps: { dbPath: string; plugins?: readonly McpRemotePluginDef[] },
): {
  host: ModuleHost;
  store: McpCenterStore;
  setKeychain(fn: McpKeychain | null): void;
  setHealth(fn: McpHealthLookup | null): void;
  setAuditAppend(fn: McpCenterAuditAppend): void;
  setOauthProvider(fn: McpToolProvider | null): void;
  setOnRegistryChanged(fn: McpRegistryChangedHook | null): void;
  projectEnabledServers(): Promise<McpProjectionResult>;
  lastProjectionDiagnostics(): readonly McpProjectionDiagnostic[];
  oauth: McpCenterOauthActions;
} {
  const services = new ServiceRegistry();
  const handle = createMcpCenterModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `mcp center module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return {
    host,
    store: handle.store,
    setKeychain: handle.setKeychain,
    setHealth: handle.setHealth,
    setAuditAppend: handle.setAuditAppend,
    setOauthProvider: handle.setOauthProvider,
    setOnRegistryChanged: handle.setOnRegistryChanged,
    projectEnabledServers: handle.projectEnabledServers,
    lastProjectionDiagnostics: handle.lastProjectionDiagnostics,
    oauth: handle.oauth,
  };
}
