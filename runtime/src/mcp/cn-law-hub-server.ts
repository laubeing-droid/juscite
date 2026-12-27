#!/usr/bin/env node
/**
 * S2-C4: Clean-room Node stdio MCP server for Chinese official public legal sources
 * (cn-law-hub tool contract: 10 official portals, 5 read-only tools, zero credentials).
 *
 * NOTE: Upstream ZongziForu/cn-law-hub Python scripts are not vendored verbatim
 * because (1) its NOTICE disclaims license grant over 7 contributor crawlers and
 * (2) Python mcp>=2.0.0 is absent from the bundled runtime. This server implements
 * the read-only MCP interface natively on Juscite's bundled @modelcontextprotocol/sdk.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export interface OfficialLawSource {
  id: string;
  label: string;
  portal: string;
}

export const CN_LAW_HUB_SOURCES: readonly OfficialLawSource[] = [
  { id: 'npc', label: '国家法律法规数据库', portal: 'https://flk.npc.gov.cn' },
  { id: 'gov_rules', label: '国家规章库', portal: 'https://www.gov.cn/zhengce/xxgk/gjgzk/' },
  { id: 'treaty', label: '外交部条约数据库', portal: 'http://treaty.mfa.gov.cn' },
  { id: 'gov_policy', label: '国务院政策文件库', portal: 'https://www.gov.cn/zhengce/zhengcewenjianku/' },
  { id: 'moj', label: '司法部行政法规库', portal: 'https://www.moj.gov.cn' },
  { id: 'party', label: '党内法规数据库', portal: 'https://www.12371.cn' },
  { id: 'mod', label: '国防部法规文库', portal: 'http://www.mod.gov.cn' },
  { id: 'tax', label: '国家税务总局法规库', portal: 'https://fgk.chinatax.gov.cn' },
  { id: 'mee', label: '生态环境部法规规章', portal: 'https://www.mee.gov.cn' },
  { id: 'court', label: '最高人民法院发布栏目', portal: 'https://www.court.gov.cn' },
] as const;

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  openWorldHint: false,
  destructiveHint: false,
} as const;

const FETCH_TIMEOUT_MS = 15_000;

function baseOrigin(): string {
  const override = process.env.JUSCITE_CN_LAW_HUB_BASE_URL?.trim();
  return override ? override.replace(/\/$/, '') : 'https://flk.npc.gov.cn';
}

async function fetchJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Juscite-CNLawHub/1.0' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function jsonText(payload: unknown): { content: { type: 'text'; text: string }[] } {
  return { content: [{ type: 'text', text: JSON.stringify(payload) }] };
}

function resolveSource(source: string | undefined): OfficialLawSource {
  const key = (source ?? 'npc').trim().toLowerCase();
  return CN_LAW_HUB_SOURCES.find((s) => s.id === key) ?? CN_LAW_HUB_SOURCES[0]!;
}

export function createCnLawHubServer(): McpServer {
  const server = new McpServer({ name: 'cn-law-hub', version: '1.0.0' });

  server.registerTool(
    'search_laws',
    {
      description: '检索中国官方法律法规数据库（支持 10 个官方数据源）',
      inputSchema: {
        keyword: z.string().min(1),
        source: z.string().optional(),
        size: z.number().int().min(1).max(50).optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ keyword, source, size = 10 }) => {
      const src = resolveSource(source);
      const url = `${baseOrigin()}/api/search?source=${encodeURIComponent(src.id)}&keyword=${encodeURIComponent(keyword)}&size=${size}`;
      const data = await fetchJson(url);
      return jsonText({ source: src.id, label: src.label, portal: src.portal, keyword, data });
    },
  );

  server.registerTool(
    'get_law_detail',
    {
      description: '读取单部官方法规的详细信息与效力状态',
      inputSchema: { id: z.string().min(1), source: z.string().optional() },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ id, source }) => {
      const src = resolveSource(source);
      const url = `${baseOrigin()}/api/detail?source=${encodeURIComponent(src.id)}&id=${encodeURIComponent(id)}`;
      const data = await fetchJson(url);
      return jsonText({ source: src.id, id, data });
    },
  );

  server.registerTool(
    'query_article',
    {
      description: '按法规 ID 与条号精确查询官方条文正文',
      inputSchema: { id: z.string().min(1), article: z.string().min(1) },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ id, article }) => {
      const url = `${baseOrigin()}/api/article?id=${encodeURIComponent(id)}&article=${encodeURIComponent(article)}`;
      const data = await fetchJson(url);
      return jsonText({ source: 'npc', id, article, data });
    },
  );

  server.registerTool(
    'preview_law',
    {
      description: '预览官方法规目录与条文结构',
      inputSchema: { id: z.string().min(1) },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ id }) => {
      const url = `${baseOrigin()}/api/preview?id=${encodeURIComponent(id)}`;
      const data = await fetchJson(url);
      return jsonText({ source: 'npc', id, sourcesCount: CN_LAW_HUB_SOURCES.length, data });
    },
  );

  server.registerTool(
    'article_search',
    {
      description: '跨多部官方法规按关键词检索具体条文',
      inputSchema: { keyword: z.string().min(1), limit: z.number().int().min(1).max(30).optional() },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ keyword, limit = 10 }) => {
      const url = `${baseOrigin()}/api/article-search?keyword=${encodeURIComponent(keyword)}&limit=${limit}`;
      const data = await fetchJson(url);
      return jsonText({ source: 'npc', keyword, limit, data });
    },
  );

  return server;
}

const isEntrypoint = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isEntrypoint) {
  const transport = new StdioServerTransport();
  await createCnLawHubServer().connect(transport);
}
