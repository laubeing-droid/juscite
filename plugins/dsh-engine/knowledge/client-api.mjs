/**
 * 知识库壳 UI 出线面（#121 批6；壳 client bundle 的后端通道）。
 *
 * 六条 G2 connection 路由（ctx.connection.fetch.register → /v1/dsh/plugin-api
 * 表尾分派，#122 步3 既有链；ks-host.mjs 头注钉定「对外服务面走 G2 plugin-api
 * 分派不直连端口」）：壳 client bundle（client/knowledge-client.js）经壳 IPC
 * 代理（window.dsGui.runtimeRequest → runtime HTTP）打到本面，本面 1:1 代理
 * KS HTTP（同 tools.mjs 六工具语义，同一 KsHost 实例——不含任何第二 KS 通道）。
 *
 * 路由形状按池内既有惯例（cases/docs/skills/workspace index.js apiRoute 同款）：
 * path=/api/juscite-knowledge/*、methods 闭集 ['POST']、requestBody='buffered'
 * （JSON 总量上限=宿主既有面）、handler(request: Request) → Response(json)。
 * 错误统一 {ok:false, error} 400 具名回带（KS 具名错误原文透传：模型/壳可见
 * fail-closed 同语义，不静默降级）。
 *
 * 零路由表回归：全部挂 G2 柜台，I-1 真表仅 /v1/dsh/plugin-api/* 一条既有
 * catch-all（http-server.ts 批4-01/#122 具名位），本文件零新增宿主路由。
 *
 * @module @juscite/dsh-knowledge/client-api
 */

import { DEFAULT_WIKI_NAME } from './ks-host.mjs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = '/api/juscite-knowledge';

/** 池内 json 同款（路由状态映射用；no-store 防 UI 陈旧读）。 */
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** 池内 apiRoute catch 同款：KS 具名错误原文透传（knowledge_unreachable:* /
 * ks_http_NNN:*），400 + {ok:false,error}，不静默降级。 */
const guard = (handler) => async (request) => {
  try {
    return await handler(request);
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400);
  }
};

/** JSON 体读面（buffered 分派臂已解析重建 Request body；非 JSON = 具名 400）。 */
async function readBody(request) {
  let parsed = null;
  try {
    parsed = await request.json();
  } catch {
    throw new Error('knowledge_client_api: request body must be JSON');
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('knowledge_client_api: request body must be a JSON object');
  return parsed;
}

/**
 * 构造六条 G2 路由（index.js apply 内逐条 ctx.effect(() =>
 * ctx.connection.fetch.register(route))——disposer 即退役，宿主 disposeAll
 * /挂载失败回滚统一消费）。ks = 与六工具同一个 KsHost 实例（index.js 闭包）。
 * @param {import('./ks-host.mjs').KsHost} ks KS sidecar 托管柄。
 * @returns {Array<{path: string, methods: string[], requestBody: 'buffered', fetch: (request: Request) => Promise<Response>}>}
 */
export function knowledgeClientRoutes(ks) {
  /** 上传（≤10 文件/批，KS raw/write 服务上限同款）：raw/write + ingest 一次触发。 */
  const upload = guard(async (request) => {
    const body = await readBody(request);
    const files = Array.isArray(body.files) ? body.files : [];
    if (files.length === 0) return json({ ok: false, error: 'knowledge_client_api: files 需为非空数组' }, 400);
    if (files.length > 10) return json({ ok: false, error: `knowledge_client_api: 单批 ≤10 文件（got ${files.length}）；请分批` }, 400);
    const wikiId = await ks.ensureWiki(typeof body.wiki_id === 'string' ? body.wiki_id : undefined);
    await ks.call('/wiki/raw/write', {
      team_id: 'local',
      wiki_id: wikiId,
      files: files.map((f) => ({
        filename: String(f?.filename ?? ''),
        content: String(f?.content ?? ''),
        encoding: f?.encoding === 'base64' ? 'base64' : 'utf8',
      })),
    });
    const queued = await ks.call('/wiki/ingest', { team_id: 'local', wiki_id: wikiId });
    return json({
      ok: true,
      wiki_id: wikiId,
      uploaded: files.length,
      files: files.map((f) => ({ filename: String(f?.filename ?? ''), ok: true })),
      status: queued.status ?? null,
      queued: queued.queued === true,
      note: '蒸馏为异步任务：status 路由轮询 wiki.status=ready 后可检索。',
    });
  });

  /** BM25 + 图多跳检索（语义同 knowledge_search 工具）。 */
  const search = guard(async (request) => {
    const body = await readBody(request);
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    if (!query) return json({ ok: false, error: 'knowledge_client_api: query 必填' }, 400);
    const wikiId = await ks.ensureWiki(typeof body.wiki_id === 'string' ? body.wiki_id : undefined);
    const ksBody = { team_id: 'local', wiki_id: wikiId, query };
    if (Number.isInteger(body.limit)) ksBody.limit = body.limit;
    if (Number.isInteger(body.hop)) ksBody.hop = body.hop;
    const data = await ks.call('/wiki/search', ksBody);
    return json({ ok: true, query, wiki_id: wikiId, count: data.count ?? (data.results?.length ?? 0), results: data.results ?? [], links: data.links ?? [] });
  });

  /** 读 wiki 页全文（语义同 knowledge_read_page 工具；refs=search 结果 path）。 */
  const pagesRead = guard(async (request) => {
    const body = await readBody(request);
    const refs = Array.isArray(body.refs) ? body.refs.map(String) : [];
    if (refs.length === 0) return json({ ok: false, error: 'knowledge_client_api: refs 需为非空字符串数组' }, 400);
    const wikiId = await ks.ensureWiki(typeof body.wiki_id === 'string' ? body.wiki_id : undefined);
    const data = await ks.call('/wiki/page/read', { team_id: 'local', wiki_id: wikiId, refs });
    return json({ ok: true, wiki_id: wikiId, count: data.items?.length ?? 0, items: data.items ?? [] });
  });

  /** 列页面清单（语义同 knowledge_list_pages 工具）。 */
  const pagesList = guard(async (request) => {
    const body = await readBody(request);
    const wikiId = await ks.ensureWiki(typeof body.wiki_id === 'string' ? body.wiki_id : undefined);
    const data = await ks.call('/wiki/page/ls', { team_id: 'local', wiki_id: wikiId });
    return json({ ok: true, wiki_id: wikiId, count: data.items?.length ?? 0, items: data.items ?? [] });
  });

  /** 读原始源文件（[来源 N] 跳转原文面；语义同 KS /wiki/raw/read）。 */
  const rawRead = guard(async (request) => {
    const body = await readBody(request);
    const filenames = Array.isArray(body.filenames) ? body.filenames.map(String) : [];
    if (filenames.length === 0) return json({ ok: false, error: 'knowledge_client_api: filenames 需为非空字符串数组' }, 400);
    const wikiId = await ks.ensureWiki(typeof body.wiki_id === 'string' ? body.wiki_id : undefined);
    const data = await ks.call('/wiki/raw/read', { team_id: 'local', wiki_id: wikiId, filenames });
    return json({ ok: true, wiki_id: wikiId, count: data.items?.length ?? 0, items: data.items ?? [] });
  });

  /** KS 存活/库状态/摄取进度（语义同 knowledge_status 工具）。 */
  const status = guard(async (request) => {
    await readBody(request).catch(() => ({}));
    const sidecar = await ks.probe();
    let wiki = null;
    if (sidecar.ok) {
      const list = await ks.call('/wiki/list', { team_id: 'local', limit: 100 });
      const row = (list.items ?? []).find((w) => w.name === DEFAULT_WIKI_NAME);
      wiki = row ? {
        wiki_id: row.wiki_id,
        name: row.name,
        status: row.status,
        page_count: row.page_count ?? null,
        ...(row.sync_error ? { error: row.sync_error } : {}),
      } : null;
    }
    return json({ ok: true, ks: sidecar, wiki });
  });

  const route = (suffix, handler) => ({
    path: `${BASE}${suffix}`,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: handler,
  });

  return [
    {
      path: `${BASE}/backup-scope`, methods: ['GET', 'HEAD'], requestBody: 'buffered',
      fetch: async () => {
        // Match the existing KS child cwd and its expandHome path semantics.
        const absolute = value => resolve(fileURLToPath(new URL('./ks/', import.meta.url)),
          value.startsWith('~/') || value.startsWith('~\\') ? join(homedir(), value.slice(2)) : value);
        return json({ ok: true, dataDir: absolute(ks.cfg.dataDir), dbPath: absolute(ks.cfg.dbPath),
          privateDirectories: [absolute(process.env.KNOWLEDGE_SSH_KEY_DIR || join(ks.cfg.dataDir, 'ssh-keys'))],
          credentialTables: ['knowledge_source_credential', 'llm_binding'], nestedDatabaseNames: ['index.db'],
          pid: (await ks.probe()).pid });
      },
    },
    route('/upload', upload),
    route('/search', search),
    route('/pages/read', pagesRead),
    route('/pages/list', pagesList),
    route('/raw/read', rawRead),
    route('/status', status),
  ];
}
