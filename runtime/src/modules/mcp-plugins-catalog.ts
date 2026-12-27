import type { McpOauthConfig } from '../mcp/config.js';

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

export function stripBearerPrefix(raw: string): string {
  return raw.replace(/^Bearer\s+/i, '').trim();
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

/** 三方插件目录（S2-C1: pkulaw 增补官方聚合端点 mcp-law-agg/mcp，共 10 server / 5 defaultOn）。 */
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
      { key: 'mcp-law-agg/mcp', regName: 'pkulaw-law-agg', label: '法律综合聚合服务', defaultOn: true },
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
        help: '登录元典开放平台获取 API Key；Juscite 将通过官方统一 MCP 入口或分端点流式入口连接，并以 Bearer 方式随 Authorization 头发送',
        applyUrl: 'https://open.chineselaw.com/',
      },
    ],
    servers: [
      { key: 'all', regName: 'yuandian', label: '法律、案例、企业与证券合规（统一服务）', defaultOn: true, url: 'https://open.chineselaw.com/mcp' },
      { key: 'law', regName: 'yuandian-law', label: '法律法规（分端点流式服务）', defaultOn: false, url: 'https://open.chineselaw.com/mcp/law/stream' },
      { key: 'case', regName: 'yuandian-case', label: '裁判案例（分端点流式服务）', defaultOn: false, url: 'https://open.chineselaw.com/mcp/case/stream' },
      { key: 'company', regName: 'yuandian-company', label: '企业与主体信息（分端点流式服务）', defaultOn: false, url: 'https://open.chineselaw.com/mcp/company/stream' },
    ],
  }, { Accept: 'application/json, text/event-stream' }),
  makeRemotePlugin({
    id: 'tyc',
    name: '天眼查',
    tagline: '企业工商、司法风险、知识产权等企业大数据检索',
    homepage: 'https://open.tianyancha.com',
    urlTemplate: 'https://mcp.tianyancha.com/mcp',
    authMode: 'raw',
    fields: [
      {
        key: 'apiKey',
        label: 'API Key',
        placeholder: '粘贴在天眼查开放平台获取的 API Key',
        required: true,
        secret: true,
        help: '登录天眼查开放平台获取 API Key；Juscite 将通过官方 MCP 入口（https://mcp.tianyancha.com/mcp）连接，并以 API Key 原文随 Authorization 头发送（不加 Bearer 前缀）',
        applyUrl: 'https://open.tianyancha.com',
      },
    ],
    servers: [
      { key: 'all', regName: 'tyc', label: '企业大数据（工商/司法风险/知产等，官方统一服务）', defaultOn: true },
    ],
  }, { Accept: 'application/json, text/event-stream' }),
  makeRemotePlugin({
    id: 'anysearch',
    name: 'AnySearch',
    tagline: '网页与法律垂直检索（Apache-2.0，支持匿名免费 1000 次/天）',
    homepage: 'https://anysearch.com',
    urlTemplate: 'https://api.anysearch.com/mcp',
    authMode: 'optional-bearer',
    fields: [
      {
        key: 'apiKey',
        label: 'API Key（可选）',
        placeholder: '留空即匿名免费使用；或粘贴 AnySearch API Key',
        required: false,
        secret: true,
        help: '支持匿名免费（1000 次/天、10 QPS）；填写可选 API Key 时经密钥链保存并以 Bearer 方式随 Authorization 头发送',
        applyUrl: 'https://anysearch.com',
      },
    ],
    servers: [
      { key: 'all', regName: 'anysearch', label: '网页与法律垂直检索（支持匿名免费）', defaultOn: true },
    ],
  }, { Accept: 'application/json, text/event-stream' }),
  makeRemotePlugin({
    id: 'cn-law-hub',
    name: '中国官方法规库',
    tagline: '10 个官方法律数据源（国家法律法规数据库等，无密钥本机 stdio MCP）',
    homepage: 'https://flk.npc.gov.cn',
    urlTemplate: 'stdio://cn-law-hub',
    authMode: 'none',
    transport: 'stdio',
    fields: [],
    servers: [
      {
        key: 'all',
        regName: 'cn-law-hub',
        label: '中国官方法规库（10 官方数据源，免密本机服务）',
        defaultOn: true,
        transport: 'stdio',
        command: 'node',
        args: ['juscite-bundled:cn-law-hub'],
      },
    ],
  }),
  makeRemotePlugin({
    id: 'wk',
    name: '威科先行',
    tagline: '法律法规、司法案例与法律引用核对（官方综合服务，支持 OAuth 授权登录）',
    homepage: 'https://mcp.wkinfo.com.cn/docs',
    urlTemplate: 'https://mcp.wkinfo.com.cn/mcp-servers/integrated/',
    authMode: 'oauth',
    oauth: { issuer: 'https://mcp.wkinfo.com.cn' },
    fields: [
      {
        key: 'token',
        label: 'Access Token（可选，推荐 OAuth 授权）',
        placeholder: '推荐使用 OAuth 授权登录；也可粘贴手动 Token',
        required: false,
        secret: true,
        help: '支持威科先行 OAuth 授权登录（凭据由 host.keychain 加密托管），也可手动粘贴 Bearer Token',
        applyUrl: 'https://mcp.wkinfo.com.cn/docs',
      },
    ],
    servers: [
      {
        key: 'integrated',
        regName: 'wk-integrated',
        label: '威科先行综合服务',
        defaultOn: true,
        url: 'https://mcp.wkinfo.com.cn/mcp-servers/integrated/',
      },
    ],
  }, { Accept: 'application/json, text/event-stream' }),
];
