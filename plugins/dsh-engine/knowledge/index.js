/**
 * Juscite knowledge — Host half（#121：托管 TencentDB-Agent-Memory MemoryKnowledge
 * sidecar 的 DSH 插件 + 律师记忆模块合入）。
 *
 * @module @juscite/dsh-knowledge
 */

import { defineTool } from '@deepseek-ai/dsh-tools';
import { knowledgeClientRoutes } from './client-api.mjs';
import { createImaResearch } from './ima-research.mjs';
import { KsHost, normalizeKsConfig } from './ks-host.mjs';
import { authorizeMaterialSearch, businessRequest, readOwnerMaterialPage } from './materials-owner.mjs';
import { createMaterialService } from './materials.mjs';
import { MEMORY_TOOL_NAMES, mountMemory } from './memory/index.js';
import { call, fail, library } from './qa/groups.js';
import { createQA } from './qa/service.js';
import { retrieve } from './qa/sources.js';
import { createReceiptService } from './receipts.mjs';
import { createRegulatoryWatch } from './regulatory-watch.js';
import { createResearchService } from './research.mjs';
import { reviewedRetrieval } from './retrieval-plan.mjs';
import { createSourceManager } from './sources.js';
import { knowledgeTools } from './tools.mjs';

export { MEMORY_TOOL_NAMES };
export const name = 'juscite-knowledge';
export const inject = ['tools', 'connection', 'events', 'keychain', 'modelText'];

async function assertRunningTurn(input, exec, hook, missingCode, mismatchCode) {
  if (!exec?.threadId || !exec.turnId) fail(missingCode, 403);
  const thread = await businessRequest('/v1/threads/' + encodeURIComponent(exec.threadId), undefined, hook.headers, hook.signal);
  if (thread.id !== exec.threadId || !thread.caseId || thread.caseId !== input.caseId
      || !thread.turns?.some((t) => t.id === exec.turnId && t.status === 'running' && !t.background)) fail(mismatchCode, 403);
}

function registerResearchAndMaterialTools(ctx, research, materials) {
  const descriptions = {
    start: '仅用本案明确所选材料建立研究计划，在知识库人工审阅后才调用模型。',
    status: '查看本人本案研究进度和预算。',
    cancel: '取消本人本案研究。',
    resume: '继续本人本案研究，仅可执行本人在界面已授权的单步。',
  };
  for (const action of ['start', 'status', 'cancel', 'resume']) {
    ctx.tools.register(defineTool({
      name: 'knowledge_research_' + action, policy: action === 'start' ? 'on-request' : 'auto', description: descriptions[action],
      parameters: {
        caseId: { type: 'string', required: true }, id: { type: 'string', required: action !== 'start' },
        ...(action === 'start' ? {
          question: { type: 'string', required: true }, stance: { type: 'string' }, asOf: { type: 'string' }, max_steps: { type: 'integer' },
          sources: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, required: ['documentId', 'revision'], properties: { documentId: { type: 'string' }, wiki_id: { type: 'string' }, revision: { description: '原件数字版或材料版本字符串', type: 'string' } } } },
        } : {}),
      },
      execute: (input, exec) => research.run(action, input, { signal: exec?.signal, headers: ctx.connection.requestHeaders(), exec }),
    }));
  }
  ctx.tools.register(defineTool({
    name: 'knowledge_materials_search', policy: 'auto',
    description: '检索本地已发布的材料，返回原始位置、来源版本和可用通路。',
    parameters: {
      query: { type: 'string', required: true, description: '检索词' }, caseId: { type: 'string', description: '当前案卷 ID' },
      scope: { type: 'string', description: 'current_case、legal、precedent 或用户明确选择的 all' },
      currentDocumentId: { type: 'string', description: '限定材料的索引 ID' }, topK: { type: 'integer', description: '结果上限' },
    },
    async execute(args, exec) {
      if (args.scope === 'all') throw new Error('materials_scope_requires_user: 全库范围须在工作台显式选择');
      return materials.search({ ...args, review: undefined, cancel: false }, { fromTool: true, signal: exec?.signal, headers: ctx.connection.requestHeaders?.() });
    },
  }));
}

function registerRetrievalAndGroupTools(ctx, ks, materials, current) {
  ctx.tools.register(defineTool({
    name: 'agent_current_case_retrieval', policy: 'auto',
    description: '仅在绑定的当前案卷内检索已发布的材料。返回候选和版本，不能据此断定法律效力。',
    parameters: {
      caseId: { type: 'string', required: true, description: '当前案卷 ID' }, query: { type: 'string', required: true, description: '关键词' },
      scope: { type: 'string', required: true, description: 'current_case 或 selected' }, documentIds: { type: 'array', items: { type: 'string' }, description: '选定索引 ID' },
    },
    async execute(input, exec) {
      const hook = current(exec);
      await assertRunningTurn(input, exec, hook, 'qa_thread_required', 'qa_case_denied');
      const { items, meta, degraded, query } = await retrieve(materials, input, hook);
      const texts = [input.caseId, input.query, query, ...items.flatMap((row) => [row.documentTitle, row.content])];
      const preview = await call('workspace/privacy/preflight', { texts }, hook);
      if (!preview.ok || preview.texts?.length !== texts.length) fail('privacy_unavailable', 503);
      const [caseLabel, question, expanded, ...sanitized] = preview.texts;
      return {
        caseLabel, question, expanded, review: 'unreviewed', routes: meta, degraded,
        items: items.map(({ documentId, revision, chunkId, page, positions }, i) => ({
          documentId, revision, chunkId, page, documentTitle: sanitized[2 * i], content: sanitized[2 * i + 1],
          positions: positions?.map(({ pageNumber, paragraphIndex, lineStart, lineEnd, bbox }) => ({ pageNumber, paragraphIndex, lineStart, lineEnd, bbox })),
        })),
      };
    },
  }));
  ctx.tools.register(defineTool({
    name: 'wiki_group', policy: 'auto', description: '在指定组内逐库检索当前可见资料。wiki 归纳不作原件。',
    parameters: { groupId: { type: 'string', required: true, description: '库组 ID' }, query: { type: 'string', required: true, description: '检索词' }, limit: { type: 'integer', description: '逐库上限' }, hop: { type: 'integer', description: '0 至 2 跳' } },
    async execute(input, exec) {
      if (!input.groupId) fail('wiki_group_required');
      const hook = current(exec);
      const result = await library(ks, input, hook, 'search');
      const slots = [];
      const visit = (value) => {
        for (const [key, item] of Object.entries(value)) {
          if (typeof item === 'string') slots.push([value, key]);
          else if (item && typeof item === 'object') visit(item);
        }
      };
      visit(result);
      const checked = await call('workspace/privacy/preflight', { texts: slots.map(([r, k]) => r[k]) }, hook);
      if (!checked.ok || checked.texts?.length !== slots.length) fail('privacy_unavailable', 503);
      slots.forEach(([row, key], i) => { row[key] = checked.texts[i]; });
      return { ...result, review: 'unreviewed' };
    },
  }));
}

function makeSourceToolHandler(sources, current) {
  return async (input, exec) => {
    const hook = current(exec);
    if (!exec?.threadId) fail('source_thread_required', 403);
    await assertRunningTurn(input, exec, hook, 'source_thread_required', 'source_thread_mismatch');
    const result = await sources.run(input, hook);
    if (input.action === 'search' && result.items.length) {
      const checked = await call('workspace/privacy/preflight', { texts: result.items.map((r) => r.quote) }, hook);
      if (!checked.ok || checked.texts?.length !== result.items.length) fail('privacy_unavailable', 503);
      result.items = result.items.map(({ source_id, source_revision, id, paragraph_offset, page_offset, source_kind }, i) => ({
        source_id, source_revision, id, paragraph_offset, page_offset, source_kind, quote: checked.texts[i],
      }));
      result.review = 'unreviewed';
    }
    if (input.action === 'status') result.items = result.items.map(({ sourceId, revision, state, reason, quality }) => ({ sourceId, revision, state, reason, quality }));
    return result;
  };
}

export async function apply(ctx, config) {
  console.error(`[juscite-knowledge-phase] apply-enter at=${Date.now()} pid=${process.pid}`);
  const ksConfig = normalizeKsConfig(config);
  const ks = new KsHost(ksConfig, (domain) => ctx.connection.assertOutbound(domain));
  console.error(`[juscite-knowledge-phase] start-before at=${Date.now()} pid=${process.pid}`);
  await ks.start();
  ctx.effect(() => () => ks.stop());
  let sources;
  const materials = createMaterialService({
    ...ksConfig, embeddingModelDir: config?.materialEmbedding?.modelDir,
    reviewedRetrieval: reviewedRetrieval({
      config: { ...config?.knowledgeRetrieval, model: config?.knowledgeRetrieval?.model || config?.llm?.model },
      complete: (input) => ctx.modelText.complete(input),
      assertOutbound: (domain) => ctx.connection.assertOutbound(domain),
    }),
    authorizeSearch: authorizeMaterialSearch, readSourcePage: readOwnerMaterialPage,
    checkPublished: (row, hook) => (row.id.startsWith('scan-') ? sources.check(row, hook) : readOwnerMaterialPage({ ...row, page: 1, citationAction: 'check' }, hook)),
  });
  ctx.effect(() => () => materials.close());
  sources = createSourceManager({ ks, materials });
  ctx.effect(() => () => sources.close());
  const research = createResearchService({ ctx, ks, materials, sources, model: config?.knowledgeRetrieval?.model || config?.llm?.model });
  ctx.effect(() => () => research.close());
  const qa = createQA(ctx, ks, materials);
  const current = (exec) => ({ signal: exec?.signal, headers: ctx.connection.requestHeaders() });
  registerResearchAndMaterialTools(ctx, research, materials);
  registerRetrievalAndGroupTools(ctx, ks, materials, current);
  const watch = createRegulatoryWatch({
    dataDir: ksConfig.dataDir, assertOutbound: (domain) => ctx.connection.assertOutbound(domain),
    ingestOriginal: async ({ caseId, documentId, filename, content }) => {
      const wiki_id = await ks.ensureWiki();
      const res = await ks.call('/raw/chunk/write', { caseId, wiki_id, documentId, revision: 1, source_kind: 'original', filename, content });
      return { ok: true, quality: res?.quality ?? null };
    },
  });
  ctx.effect(() => () => watch.close());
  for (const tool of knowledgeTools(ks, makeSourceToolHandler(sources, current), watch, current)) ctx.tools.register(tool);
  const receipts = createReceiptService(ks, ksConfig.dbPath);
  ctx.effect(() => () => receipts.close());
  const ima = createImaResearch({ ctx, ks, materials });
  ctx.effect(() => () => ima.close());
  const brandingOptions = {
    assertOutbound: (domain) => ctx.connection.assertOutbound(domain),
    aiImage: config?.image && typeof config.image === 'object' ? config.image : undefined,
  };
  for (const route of knowledgeClientRoutes(ks, materials, qa, receipts, sources, research, ima, watch, brandingOptions)) {
    ctx.effect(() => ctx.connection.fetch.register(route));
  }
  if (config?.memory?.disabled !== true) await mountMemory(ctx, config?.memory ?? config);
}
