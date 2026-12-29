/**
 * P15-W01 律师记忆后端模块装配（A1005 / A0803 / K0252 / K0201 verify）。
 * 装配 MemOS bootstrapMemoryCore、G2 路由与四工具（memory_search/create/update/delete）。
 *
 * @module @juscite/dsh-memory
 */

import { defineTool } from '@deepseek-ai/dsh-tools';
import { DENSE_DIMENSIONS, DENSE_MODEL_ID, MEMORY_CATEGORIES, MEMORY_TOOL_NAMES } from '../lib/shared.js';
import { memosRoot } from './memos-root.js';
import { createLocalEmbeddingProvider } from './embedding-provider.js';
import { createMemoryHostAdapter } from './host-adapter.js';
import { createLegalExperience, mountLegalExperience } from './legal-experience.js';
import { mountMemoryPanel } from './memory-panel.js';
import { createScopedCoreResolver } from './scopes.js';

const { bootstrapMemoryCore } = await import(new URL('dist/core/pipeline/memory-core.js', memosRoot));

export { MEMORY_TOOL_NAMES };

function buildMemoryTools(legacy, noteRequestHeaders) {
  const wrap = (fn) => async (args, exec) => { noteRequestHeaders(exec?.requestHeaders); return fn(args); };
  return [
    defineTool({
      name: 'memory_search', policy: 'auto',
      description: '检索律师已保存的记忆（个人偏好/本案背景）。未绑定线程只召回已采纳个人偏好；禁用/删除的记忆不会返回。',
      parameters: { query: { type: 'string', required: true, description: '检索词。' }, limit: { type: 'number', description: '返回条数上限（缺省 8）。' } },
      execute: wrap(async (args) => {
        const page = await legacy.list({ query: String(args.query ?? ''), limit: Number.isInteger(args.limit) ? args.limit : 8, includeInactive: false });
        return { ok: true, query: page.query, total: page.total, memories: page.memories };
      }),
    }),
    defineTool({
      name: 'memory_create', policy: 'on-request',
      description: '在律师确认后保存一条记忆（正文过敏感内容闸；自动写入未启用，仅显式确认来源）。',
      parameters: {
        content: { type: 'string', required: true, description: '记忆正文。' },
        scope: { type: 'string', description: 'user|workspace|project（缺省 user）。' },
        category: { type: 'string', description: `${MEMORY_CATEGORIES.join('|')}。` },
      },
      execute: wrap(async (args) => ({
        ok: true,
        memory: await legacy.create({
          content: String(args.content ?? ''), scope: args.scope ? String(args.scope) : undefined,
          category: args.category ? String(args.category) : undefined,
        }),
      })),
    }),
    defineTool({
      name: 'memory_update', policy: 'on-request',
      description: '更正一条已保存记忆（CAS：须带 expectedRevision；版本不等返回 memory_revision_conflict，不覆盖新值）。',
      parameters: {
        id: { type: 'string', required: true, description: '记忆 id。' }, expectedRevision: { type: 'number', required: true, description: '当前读取版本号。' },
        content: { type: 'string', description: '更正后正文（可选）。' }, disabled: { type: 'boolean', description: 'true=禁用该条。' }, restore: { type: 'boolean', description: 'true=恢复为启用。' },
      },
      execute: wrap(async (args) => ({
        ok: true,
        memory: await legacy.update(String(args.id ?? ''), {
          expectedRevision: args.expectedRevision, content: args.content === undefined ? undefined : String(args.content),
          disabled: typeof args.disabled === 'boolean' ? args.disabled : undefined, restore: args.restore === true ? true : undefined,
        }),
      })),
    }),
    defineTool({
      name: 'memory_delete', policy: 'on-request',
      description: '删除一条记忆（CAS：须带 expectedRevision；普通删除保留历史可恢复，purge=true 才硬删）。',
      parameters: {
        id: { type: 'string', required: true, description: '记忆 id。' }, expectedRevision: { type: 'number', required: true, description: '当前读取版本号。' },
        purge: { type: 'boolean', description: 'true=永久删除（不可恢复）。' },
      },
      execute: wrap(async (args) => ({ ok: true, ...(await legacy.remove(String(args.id ?? ''), { expectedRevision: args.expectedRevision, purge: args.purge === true })) })),
    }),
  ];
}

export async function mountMemory(ctx, config) {
  let latestHeaders;
  const noteRequestHeaders = (headers) => { latestHeaders = headers; };
  const embeddingProvider = createLocalEmbeddingProvider({ getHeaders: () => latestHeaders });
  const resolver = createScopedCoreResolver({
    bootstrap: async (home) => bootstrapMemoryCore({
      agent: 'juscite', home, autoRecovery: false, initLogging: false,
      embeddingProvider, embeddingDimensions: DENSE_DIMENSIONS, embeddingModelId: DENSE_MODEL_ID,
    }),
    onIdle: async (core) => { await core.shutdown(); },
  });
  let experience;
  const adapter = createMemoryHostAdapter({
    acquire: resolver.acquire,
    recallApproved: (...args) => experience.recallApproved(...args),
    onRecordChanged: (id) => experience.withdrawStaleMethods(id),
    onCaptureError: (err) => console.error(`[juscite-memory-capture] ${err instanceof Error ? err.message : String(err)}`),
  });
  ctx.on('compaction_started', (_event, threadId) => adapter.invalidateSnapshot(threadId));
  for (const route of adapter.routes) ctx.effect(() => ctx.connection.fetch.register(route));
  mountMemoryPanel(ctx, { scopes: resolver, records: adapter.legacy });
  experience = createLegalExperience({ scopes: resolver, records: adapter.legacy });
  const fixture = config?.syntheticFormatObservations === true
    && process.env.JUSCITE_SKIP_LOCAL_ENV === '1' && process.env.JUSCITE_RUNTIME_TOKEN === 'synthetic-abs';
  mountLegalExperience(ctx, experience, fixture);
  for (const tool of buildMemoryTools(adapter.legacy, noteRequestHeaders)) ctx.tools.register(tool);
  ctx.effect(() => () => {
    adapter.dispose();
    return resolver.disposeAll().finally(() => embeddingProvider.close().catch(() => {}));
  });
}
