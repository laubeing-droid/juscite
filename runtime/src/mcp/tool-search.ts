/**
 * BM25 MCP tool catalog (audit named-caliber-1.md §B5 ⑤; original
 * juscite-Kun版 dist/adapters/tool/mcp-tool-search.js).
 *
 * Same retrieval shape as the original:
 *   - tokenize: NFKC/lowercase, latin terms + Han 1..4-grams, stop words;
 *   - BM25 (k1=1.2, b=0.75 by default) + exact/action/parameter keyword boosts;
 *   - auto activation at >=24 indexed tools; topK default 5 / max 10;
 *   - minScore 0.15 drops weak matches (both BM25 and keyword evidence must
 *     exist - same filter as the original `score >= minScore && keywords.length > 0`).
 */
import type { McpSearchConfig } from './config.js';

export const MCP_SEARCH_TOOL_NAME = 'mcp_search';
export const MCP_DESCRIBE_TOOL_NAME = 'mcp_describe';
export const MCP_CALL_TOOL_NAME = 'mcp_call';
export const MCP_REFRESH_CATALOG_TOOL_NAME = 'mcp_refresh_catalog';

export const MCP_PROXY_TOOL_NAMES = [
  MCP_SEARCH_TOOL_NAME,
  MCP_DESCRIBE_TOOL_NAME,
  MCP_CALL_TOOL_NAME,
  MCP_REFRESH_CATALOG_TOOL_NAME,
] as const;

export interface McpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
  title?: string;
  [key: string]: unknown;
}

/** One indexed MCP tool (provider-side record; transport/client fields live in
 * the provider, never in this catalog projection). */
export interface McpCatalogRecord {
  exposure?: 'direct' | 'on_demand' | 'hidden';
  toolId: string;
  serverId: string;
  toolName: string;
  normalizedName: string;
  title?: string;
  description: string;
  inputSchema: unknown;
  annotations?: McpToolAnnotations;
  policy: 'auto' | 'on-request' | 'never';
  transport: string;
  trustScope: string;
}

export interface McpSearchResult {
  toolId: string;
  serverId: string;
  toolName: string;
  title?: string;
  description: string;
  score: number;
  matchedKeywords: string[];
  inputSummary: { required: string[]; parameters: Array<Record<string, unknown>> };
  policy: string;
  risk: { readOnly: boolean; destructive: boolean; openWorld: boolean };
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'into', 'about', 'there',
  'their', 'will', 'would', 'could', 'should', 'have', 'has', 'are', 'was', 'were',
  'been', 'not', 'but', 'you', 'your', 'our', 'can', 'then', 'when', 'what', 'how',
]);

const ACTION_SYNONYMS: Record<string, string[]> = {
  search: ['find', 'lookup', 'query', '查', '搜索', '检索', '找'],
  find: ['search', 'lookup', 'query', '查找'],
  list: ['show', 'enumerate', '列出', '列表'],
  get: ['read', 'fetch', 'retrieve', 'describe', '获取', '读取', '查看'],
  create: ['add', 'new', 'make', '创建', '新增'],
  update: ['edit', 'modify', 'set', 'change', '更新', '修改'],
  delete: ['remove', 'destroy', '删除', '移除'],
  send: ['post', 'publish', 'reply', 'comment', '发送', '回复', '评论'],
};

export function tokenizeMcpSearchText(text = ''): string[] {
  const source = String(text || '').normalize('NFKC').toLowerCase();
  const tokens: string[] = [];
  for (const term of source.match(/[a-z0-9][a-z0-9_-]{1,}/g) ?? []) {
    for (const part of term.split(/[_-]+/)) {
      if (tokenAllowed(part)) tokens.push(part);
    }
    if (tokenAllowed(term)) tokens.push(term);
  }
  for (const segment of source.match(/\p{Script=Han}+/gu) ?? []) {
    const chars = [...segment].slice(0, 80);
    if (chars.length === 1) {
      tokens.push(chars[0]!);
      continue;
    }
    for (let size = 2; size <= Math.min(4, chars.length); size += 1) {
      for (let index = 0; index <= chars.length - size; index += 1) {
        tokens.push(chars.slice(index, index + size).join(''));
      }
    }
  }
  return tokens;
}

function tokenAllowed(token: string): boolean {
  if (!token || STOP_WORDS.has(token)) return false;
  if (/^\d+$/.test(token)) return false;
  return token.length >= 2;
}

export function normalizeMcpToolName(serverId: string, toolName: string): string {
  return `mcp_${slug(serverId)}_${slug(toolName)}`;
}

function slug(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'tool';
}

export function shouldUseMcpSearch(config: McpSearchConfig, toolCount: number): boolean {
  if (!config.enabled) return false;
  if (config.mode === 'direct') return false;
  if (config.mode === 'search') return true;
  return toolCount >= config.autoThresholdToolCount;
}

export function clampTopK(value: unknown, config: McpSearchConfig): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return config.topKDefault;
  return Math.min(Math.floor(value), config.topKMax);
}

interface IndexedTool {
  record: McpCatalogRecord;
  tokens: string[];
  termFrequency: Map<string, number>;
  exactTokens: Set<string>;
  actionTokens: Set<string>;
  paramTokens: Set<string>;
}

interface Query {
  terms: string[];
  weights: Map<string, number>;
}

function buildIndex(records: readonly McpCatalogRecord[]): {
  tools: IndexedTool[];
  documentFrequency: Map<string, number>;
  averageLength: number;
} {
  const tools = records.map(indexRecord);
  const documentFrequency = new Map<string, number>();
  let tokenCount = 0;
  for (const tool of tools) {
    tokenCount += tool.tokens.length;
    for (const token of new Set(tool.tokens)) {
      documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    }
  }
  return { tools, documentFrequency, averageLength: tools.length > 0 ? tokenCount / tools.length : 1 };
}

function indexRecord(record: McpCatalogRecord): IndexedTool {
  const paramText = extractSchemaText(record.inputSchema);
  const exact = [record.serverId, record.toolName, record.title, record.normalizedName, record.toolId]
    .filter(Boolean)
    .join(' ');
  const action = actionWords(record.toolName);
  const semantic = [record.description, record.title].filter(Boolean).join(' ');
  const risk = [
    record.annotations?.readOnlyHint ? 'read read-only readonly safe' : '',
    record.annotations?.destructiveHint ? 'delete destructive dangerous high-risk' : '',
    record.annotations?.openWorldHint ? 'external network open-world' : '',
  ].join(' ');
  const server = [record.serverId, record.transport, record.trustScope].join(' ');
  const exactTokens = new Set(tokenizeMcpSearchText(exact));
  const actionTokens = new Set(tokenizeMcpSearchText(action));
  const paramTokens = new Set(tokenizeMcpSearchText(paramText));
  const tokens = [
    ...repeatTokens(exactTokens, 5),
    ...repeatTokens(actionTokens, 3),
    ...repeatTokens(paramTokens, 2),
    ...tokenizeMcpSearchText(semantic),
    ...tokenizeMcpSearchText(server),
    ...tokenizeMcpSearchText(risk),
  ];
  return { record, tokens, termFrequency: termFrequency(tokens), exactTokens, actionTokens, paramTokens };
}

function buildQuery(text: string): Query {
  const weights = new Map<string, number>();
  for (const token of expandQueryTokens(tokenizeMcpSearchText(text))) {
    weights.set(token, (weights.get(token) ?? 0) + 1);
  }
  return { terms: [...weights.keys()].slice(0, 48), weights };
}

function expandQueryTokens(tokens: readonly string[]): string[] {
  const out = [...tokens];
  for (const token of tokens) {
    const synonyms = ACTION_SYNONYMS[token];
    if (synonyms) out.push(...synonyms);
    for (const [action, values] of Object.entries(ACTION_SYNONYMS)) {
      if (values.includes(token)) out.push(action);
    }
  }
  return out;
}

function bm25Score(tool: IndexedTool, index: ReturnType<typeof buildIndex>, query: Query, config: McpSearchConfig): number {
  const totalDocs = Math.max(index.tools.length, 1);
  const averageLength = Math.max(index.averageLength, 1);
  const { k1, b } = config.bm25;
  let score = 0;
  for (const term of query.terms) {
    const tf = tool.termFrequency.get(term) ?? 0;
    if (!tf) continue;
    const df = index.documentFrequency.get(term) ?? 0;
    const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5));
    const normalized = (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (tool.tokens.length / averageLength)));
    score += (query.weights.get(term) ?? 1) * idf * normalized;
  }
  return score;
}

function keywordScore(tool: IndexedTool, query: Query): { score: number; keywords: string[] } {
  let score = 0;
  const keywords: string[] = [];
  for (const term of query.terms) {
    if (!tool.termFrequency.has(term)) continue;
    keywords.push(term);
    const weight = query.weights.get(term) ?? 1;
    if (tool.exactTokens.has(term)) score += 0.8 * weight;
    if (tool.actionTokens.has(term)) score += 0.45 * weight;
    if (tool.paramTokens.has(term)) score += 0.35 * weight;
  }
  if (keywords.length > 0) score += Math.sqrt(keywords.length) * 0.2;
  return { score, keywords: keywords.slice(0, 10) };
}

/** Rank catalog records for a natural-language query. */
export function searchMcpTools(
  records: readonly McpCatalogRecord[],
  queryText: string,
  topK: number,
  config: McpSearchConfig,
): McpSearchResult[] {
  const query = buildQuery(queryText);
  if (query.terms.length === 0) return [];
  const index = buildIndex(records);
  return index.tools
    .map((tool) => {
      const keyword = keywordScore(tool, query);
      return {
        record: tool.record,
        score: bm25Score(tool, index, query, config) + keyword.score,
        keywords: keyword.keywords,
      };
    })
    .filter((result) => result.score >= config.minScore && result.keywords.length > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, topK)
    .map((result) => formatSearchResult(result.record, result.score, result.keywords));
}

export function formatSearchResult(record: McpCatalogRecord, score: number, keywords: string[]): McpSearchResult {
  return {
    toolId: record.toolId,
    serverId: record.serverId,
    toolName: record.toolName,
    ...(record.title ? { title: record.title } : {}),
    description: record.description ?? '',
    score: Number(score.toFixed(3)),
    matchedKeywords: keywords,
    inputSummary: summarizeSchema(record.inputSchema),
    policy: record.policy,
    risk: {
      readOnly: record.annotations?.readOnlyHint === true,
      destructive: record.annotations?.destructiveHint === true,
      openWorld: record.annotations?.openWorldHint === true,
    },
  };
}

export function describeCatalogRecord(record: McpCatalogRecord): Record<string, unknown> {
  return {
    toolId: record.toolId,
    serverId: record.serverId,
    toolName: record.toolName,
    normalizedName: record.normalizedName,
    ...(record.title ? { title: record.title } : {}),
    description: record.description ?? '',
    inputSchema: record.inputSchema ?? { type: 'object' },
    ...(record.annotations ? { annotations: record.annotations } : {}),
    policy: record.policy,
  };
}

function extractSchemaText(schema: unknown): string {
  if (!schema || typeof schema !== 'object') return '';
  const pieces: string[] = [];
  const visit = (value: any, keyHint = ''): void => {
    if (!value || typeof value !== 'object') return;
    if (keyHint) pieces.push(keyHint);
    if (typeof value.title === 'string') pieces.push(value.title);
    if (typeof value.description === 'string') pieces.push(value.description);
    if (Array.isArray(value.enum)) pieces.push(value.enum.filter((item: unknown) => typeof item === 'string').join(' '));
    if (value.properties && typeof value.properties === 'object' && !Array.isArray(value.properties)) {
      for (const [key, child] of Object.entries(value.properties)) {
        pieces.push(key);
        visit(child, key);
      }
    }
  };
  visit(schema);
  return pieces.join(' ');
}

export function summarizeSchema(schema: unknown): McpSearchResult['inputSummary'] {
  if (!schema || typeof schema !== 'object') return { required: [], parameters: [] };
  const obj = schema as any;
  const properties = obj.properties && typeof obj.properties === 'object' && !Array.isArray(obj.properties) ? obj.properties : {};
  const required: string[] = Array.isArray(obj.required) ? obj.required.filter((item: unknown): item is string => typeof item === 'string') : [];
  return {
    required,
    parameters: Object.entries(properties).slice(0, 12).map(([name, raw]: [string, any]) => {
      const property = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
      return {
        name,
        required: required.includes(name),
        ...(typeof property.type === 'string' ? { type: property.type } : {}),
        ...(Array.isArray(property.enum) ? { enum: property.enum.slice(0, 12) } : {}),
        ...(typeof property.description === 'string' ? { description: property.description.slice(0, 240) } : {}),
      };
    }),
  };
}

/** Validate required parameters before calling an external MCP tool (same
 * hard/soft split as the original: missing required or a totally empty search
 * request is a hard block; loose server schemas are not second-guessed). */
export function validateMcpArguments(value: Record<string, unknown>, schema: unknown): string[] {
  if (!schema || !isObjectSchema(schema)) return [];
  const issues: string[] = [];
  const properties = (schema as any).properties && typeof (schema as any).properties === 'object' && !Array.isArray((schema as any).properties)
    ? (schema as any).properties
    : {};
  const required: string[] = Array.isArray((schema as any).required)
    ? (schema as any).required.filter((item: unknown): item is string => typeof item === 'string')
    : [];
  for (const name of required) {
    if (!(name in value) || value[name] === undefined || value[name] === null || value[name] === '') {
      issues.push(`missing required parameter: ${name}`);
    }
  }
  if ((schema as any).additionalProperties === false) {
    for (const name of Object.keys(value)) {
      if (!(name in properties)) issues.push(`[soft] unknown parameter: ${name}`);
    }
  }
  return issues.slice(0, 20);
}

export function validateSearchArguments(toolName: string, value: Record<string, unknown>): string[] {
  if (!/(?:search|query|find|lookup|retrieve|检索|查询|查找)/i.test(toolName)) return [];
  return Object.values(value).some(hasMeaningfulArgument)
    ? []
    : ['search request must contain at least one non-empty query or filter parameter'];
}

function hasMeaningfulArgument(value: unknown): boolean {
  if (typeof value === 'string') return value.trim().length > 0;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'boolean') return true;
  if (Array.isArray(value)) return value.some(hasMeaningfulArgument);
  if (value && typeof value === 'object') return Object.values(value).some(hasMeaningfulArgument);
  return false;
}

function isObjectSchema(schema: any): boolean {
  if (schema.type === undefined) return Boolean(schema.properties) || Array.isArray(schema.required);
  if (schema.type === 'object') return true;
  return Array.isArray(schema.type) && schema.type.includes('object');
}

function actionWords(name: string): string {
  return expandQueryTokens(tokenizeMcpSearchText(name.replace(/[._:/-]+/g, ' '))).join(' ');
}

function repeatTokens(tokens: Iterable<string>, count: number): string[] {
  const out: string[] = [];
  for (const token of tokens) {
    for (let index = 0; index < count; index += 1) out.push(token);
  }
  return out;
}

function termFrequency(tokens: readonly string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const token of tokens) map.set(token, (map.get(token) ?? 0) + 1);
  return map;
}
