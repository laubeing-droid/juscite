/**
 * 知识库壳 UI 出线面（#121 批6；壳 client bundle 的后端通道）。
 * 聚合 lib/api-{core,ops,wiki}-routes.mjs，对外保持全部 /api/juscite-knowledge/* 路由不变。
 *
 * @module @juscite/dsh-knowledge/client-api
 */

import { join } from 'node:path';
import { createSourceHistoryService } from './source-history.mjs';
import { buildCoreRoutes } from './lib/api-core-routes.mjs';
import { buildOpsRoutes } from './lib/api-ops-routes.mjs';
import { buildWikiRoutes } from './lib/api-wiki-routes.mjs';

export function knowledgeClientRoutes(ks, materials, qa, receipts, sources, research, ima, watch, options = {}) {
  let sourceHistorySvc = null;
  const getSourceHistory = () => (sourceHistorySvc ??= createSourceHistoryService({
    dataDir: ks.cfg?.dataDir || join(process.cwd(), '.knowledge-data'),
    dbPath: ks.cfg?.dbPath || undefined,
  }));

  return [
    ...buildCoreRoutes({ ks, materials, qa, receipts, sources, research, ima, getSourceHistory }),
    ...buildOpsRoutes({ ks, watch, options }),
    ...buildWikiRoutes({ ks, materials, options, getSourceHistory }),
  ];
}
