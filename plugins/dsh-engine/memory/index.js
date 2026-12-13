/**
 * P15-W01 律师记忆后端插件（A1005 / A0803 / K0252 / K0201 verify）。
 *
 * 按现 DSH 插件四件套写：name/inject/apply；用 upstream/MemOS 原 bootstrapMemoryCore 装配
 * （不挂原 index.ts 要求的 systemPrompt/llm，不订阅不存在的 session 事件）；注册本插件 G2
 * 路由（ctx.connection.fetch.register，形状照 plugins/dsh-engine/knowledge/client-api.mjs 同款）
 * 与四工具（defineTool→ctx.tools.register，语义沿 runtime/src/server/gui-tools.ts 的
 * MEMORY_TOOL_NAMES 四名）；末尾 ctx.effect(() => () => disposeAll())：dispose 先拒新工作、
 * 停 host-adapter 队列与信号，再对已持有句柄逐个调原 core.shutdown()——effect setup 必须同步
 * 返回清理函数（runtime/src/host/dsh/context.ts 的 effect 语义），不写 ctx.effect(async()=>...)。
 *
 * B1 装配固定：autoRecovery:false（MEM-LIFECYCLE-01）、lightweightMemory 沿原默认 true
 * （reward/L2/L3/skill 不挂）、embeddingProvider 传本地 loopback dense provider
 * （缺路由具名失败沿原 nullable 路径降级为关键词检索，不阻挂载）。
 *
 * @module @juscite/dsh-memory
 */

import { bootstrapMemoryCore } from './upstream/MemOS/dist/core/pipeline/memory-core.js';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { createScopedCoreResolver } from './scopes.js';
import { createLocalEmbeddingProvider, DENSE_DIMENSIONS, DENSE_MODEL_ID } from './embedding-provider.js';
import { createMemoryHostAdapter } from './host-adapter.js';
import { createNotesFace } from './notes.js';
import { mountMemoryPanel } from './memory-panel.js';
import { createLegalExperience, mountLegalExperience } from './legal-experience.js';

/** Stable plugin name（cordis.patch.yml 行 id=juscite-memory 对应）。 */
export const name = '@juscite/dsh-memory';

/** 注入面（施工单固定五键；modelText 由宿主惰性 callback 提供，缺模型调用时抛 model_unavailable）。 */
export const inject = ['tools', 'connection', 'events', 'keychain', 'modelText'];

/** 工具 EXACT-NAME 名单（与 runtime/src/server/gui-tools.ts MEMORY_TOOL_NAMES 对表）。 */
export const MEMORY_TOOL_NAMES = ['memory_search', 'memory_create', 'memory_update', 'memory_delete'];

export async function apply(ctx, config) {
  // 每回合冻结的请求头（cookie 经 loopback 转给 dense 路由；无请求时无凭据）。
  let latestHeaders = undefined;
  const noteRequestHeaders = (headers) => {
    latestHeaders = headers;
  };
  const embeddingProvider = createLocalEmbeddingProvider({ getHeaders: () => latestHeaders });

  const resolver = createScopedCoreResolver({
    bootstrap: async (home) => bootstrapMemoryCore({
      agent: 'juscite',
      home,
      autoRecovery: false,
      initLogging: false,
      embeddingProvider,
      embeddingDimensions: DENSE_DIMENSIONS,
      embeddingModelId: DENSE_MODEL_ID,
    }),
    onIdle: async (core) => {
      // 最后在途操作结束后不保闲置 Core，按原 shutdown 收口（含 15s flush grace / 4s abort wait）。
      await core.shutdown();
    },
  });

  const kvAt = {
    getMeta: (core, key) => core.kvGet(key, null),
    setMeta: (core, key, value) => core.kvSet(key, value),
    delMeta: (core, key) => core.kvDel(key),
  };

  let experience;
  const adapter = createMemoryHostAdapter({
    acquire: resolver.acquire,
    kvAt,
    recallApproved: (...args) => experience.recallApproved(...args),
    onRecordChanged: (id) => experience.withdrawStaleMethods(id),
    onCaptureError: (error) => {
      console.error(`[juscite-memory-capture] ${error instanceof Error ? error.message : String(error)}`);
    },
  });
  ctx.on('compaction_started', (_event, threadId) => adapter.invalidateSnapshot(threadId));
  const notes = createNotesFace({ acquire: resolver.acquire, kvAt });

  for (const route of adapter.routes) {
    ctx.effect(() => ctx.connection.fetch.register(route));
  }

  // P15-W02：面板页面向（审计视图/动作代理/三作用域列表/绑定读与解绑）——
  // 在 P15-W01 基础路由之后合入，除此之外不改原装配。
  mountMemoryPanel(ctx, { scopes: resolver, records: adapter.legacy });
  experience = createLegalExperience({ scopes: resolver, records: adapter.legacy });
  const fixture = config?.syntheticFormatObservations === true && process.env.JUSCITE_SKIP_LOCAL_ENV === '1'
    && process.env.JUSCITE_RUNTIME_TOKEN === 'synthetic-abs';
  mountLegalExperience(ctx, experience, fixture);

  const tools = [
    defineTool({
      name: 'memory_search',
      policy: 'auto',
      description: '检索律师已保存的记忆（个人偏好/本案背景）。未绑定线程只召回已采纳个人偏好；禁用/删除的记忆不会返回。',
      parameters: {
        query: { type: 'string', required: true, description: '检索词。' },
        limit: { type: 'number', description: '返回条数上限（缺省 8）。' },
      },
      async execute(args, exec) {
        noteRequestHeaders(exec?.requestHeaders);
        const page = await adapter.legacy.list({
          query: String(args.query ?? ''),
          limit: Number.isInteger(args.limit) ? args.limit : 8,
          includeInactive: false,
        });
        return { ok: true, query: page.query, total: page.total, memories: page.memories };
      },
    }),
    defineTool({
      name: 'memory_create',
      policy: 'on-request',
      description: '在律师确认后保存一条记忆（正文过敏感内容闸；自动写入未启用，仅显式确认来源）。',
      parameters: {
        content: { type: 'string', required: true, description: '记忆正文。' },
        scope: { type: 'string', description: "user|workspace|project（缺省 user）。" },
        category: { type: 'string', description: 'profile|preference|workflow|project|interest|matter|other。' },
      },
      async execute(args, exec) {
        noteRequestHeaders(exec?.requestHeaders);
        const record = await adapter.legacy.create({
          content: String(args.content ?? ''),
          scope: args.scope ? String(args.scope) : undefined,
          category: args.category ? String(args.category) : undefined,
        });
        return { ok: true, memory: record };
      },
    }),
    defineTool({
      name: 'memory_update',
      policy: 'on-request',
      description: '更正一条已保存记忆（CAS：须带 expectedRevision；版本不等返回 memory_revision_conflict，不覆盖新值）。',
      parameters: {
        id: { type: 'string', required: true, description: '记忆 id。' },
        expectedRevision: { type: 'number', required: true, description: '当前读取版本号。' },
        content: { type: 'string', description: '更正后正文（可选）。' },
        disabled: { type: 'boolean', description: 'true=禁用该条。' },
        restore: { type: 'boolean', description: 'true=恢复为启用。' },
      },
      async execute(args, exec) {
        noteRequestHeaders(exec?.requestHeaders);
        const record = await adapter.legacy.update(String(args.id ?? ''), {
          expectedRevision: args.expectedRevision,
          content: args.content === undefined ? undefined : String(args.content),
          disabled: typeof args.disabled === 'boolean' ? args.disabled : undefined,
          restore: args.restore === true ? true : undefined,
        });
        return { ok: true, memory: record };
      },
    }),
    defineTool({
      name: 'memory_delete',
      policy: 'on-request',
      description: '删除一条记忆（CAS：须带 expectedRevision；普通删除保留历史可恢复，purge=true 才硬删）。',
      parameters: {
        id: { type: 'string', required: true, description: '记忆 id。' },
        expectedRevision: { type: 'number', required: true, description: '当前读取版本号。' },
        purge: { type: 'boolean', description: 'true=永久删除（不可恢复）。' },
      },
      async execute(args, exec) {
        noteRequestHeaders(exec?.requestHeaders);
        const result = await adapter.legacy.remove(String(args.id ?? ''), {
          expectedRevision: args.expectedRevision,
          purge: args.purge === true,
        });
        return { ok: true, ...result };
      },
    }),
  ];
  for (const tool of tools) ctx.tools.register(tool);

  ctx.effect(() => () => disposeAll());

  async function disposeAll() {
    // 先拒新工作（队列/去重清空、路由不再接单），再对已持有句柄逐个 shutdown。
    adapter.dispose();
    await resolver.disposeAll();
    await embeddingProvider.close().catch(() => { /* 关闭失败不掩盖后续收口 */ });
  }
}
