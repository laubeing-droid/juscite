/**
 * M08 法规库模块：强适配 lccc 唯一镜像，提供镜像快照、分面、检索、条文、沿革、
 * 研究记录、效力判定/引证闸与远端更新链。路由 I-1 前缀 /v1/juscite.law.library/。
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHost, ModuleHostError } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import { DATE8_RE, mountRouteTable, mountSingleModule } from '../shared/runtime-utils.js';
import {
  DOCS_CSV, MirrorAnchorStore, captureMirrorSnapshot, findDocumentById, findDocumentByKey,
  mirrorFingerprint, parseCsvLine, readCsvHead, type MirrorSnapshot,
} from './law-library/csv-mirror.js';
import {
  readMirrorArticles, readMirrorRelations, scanMirrorFacets, searchMirrorArticles, searchMirrorDocuments,
  splitSearchTerms, type FacetBucket, type LawArticleRow, type MirrorArticleHit, type MirrorFacets,
  type MirrorSearchHit, type MirrorSearchResult,
} from './law-library/search-facets.js';
import {
  EFFECT_CODES, REPLACEMENT_UNKNOWN_REASON, citationGateFromRow, resolveEffectivityFromRow,
  type CitationDecision, type CitationGateResult, type EffectivityCheck, type EffectivityResult,
} from './law-library/effectivity.js';
import { ResearchRecordStore, type ResearchRecord } from './law-library/research-records.js';
import {
  DEFAULT_MANIFEST_VERIFY_KEY_HEX, LCCC_MARKER, createLawUpdater, verifyLegalManifest,
  type LawUpdatePhase, type LawUpdateState, type SignedLegalManifest,
} from './law-library/updater.js';

export {
  MirrorAnchorStore, parseCsvLine, readCsvHead, findDocumentById, findDocumentByKey,
  scanMirrorFacets, splitSearchTerms, searchMirrorDocuments, searchMirrorArticles, readMirrorArticles, readMirrorRelations,
  EFFECT_CODES, REPLACEMENT_UNKNOWN_REASON, resolveEffectivityFromRow, citationGateFromRow,
  ResearchRecordStore, LCCC_MARKER, verifyLegalManifest,
  type MirrorSnapshot, type FacetBucket, type MirrorFacets, type MirrorSearchHit, type MirrorArticleHit,
  type MirrorSearchResult, type LawArticleRow, type EffectivityCheck, type EffectivityResult,
  type CitationDecision, type CitationGateResult, type ResearchRecord, type LawUpdatePhase,
  type LawUpdateState, type SignedLegalManifest,
};

export const LAW_MODULE_NAME = 'juscite.law.library';
const FACETS_STATUS_NOTE = 'lccc 镜像 documents CSV 无逐件效力状态列——技术储备原型 legal_document.status 分面在该形态具名缺省（GB/T 数据元语义不猜测）；SXX/FLFGDZWJFLDM 仅原码直方图不赋义';
const SEARCH_NOTE = 'lccc 唯一镜像形态：流式确定性子串检索（不建倒排副本）；scope=articles 为行序限量采集 ≤100 后确定性排序，文档元数据经 GET /documents/:id 组合';

export interface LawLibraryModuleHandle {
  module: RuntimeModule; anchors: MirrorAnchorStore;
  mirrorRoot(): string | undefined; setIsOffline(fn: (() => boolean) | undefined): void; updateState(): LawUpdateState;
}
type LawConfig = { mirrorRoot?: string; opsBase?: string; manifestVerifyKeyHex?: string; lcccReleaseBase?: string };
type LawDeps = LawConfig & { dbPath: string };

function parseAsOfParam(raw: string | null): string | null {
  if (raw === null || !raw.trim()) return null;
  const v = raw.trim();
  if (!DATE8_RE.test(v)) throw new RuntimeApiError('validation_error', `as_of must be YYYYMMDD (got: ${v.slice(0, 16)})`, 400);
  return v;
}

function applyLawConfig(cfg: LawConfig, state: { mirrorRoot?: string; opsBase?: string; lcccReleaseBase?: string; verifyKeyHex: string }): void {
  const checkStr = (k: 'mirrorRoot' | 'opsBase' | 'lcccReleaseBase', v: unknown) => {
    if (typeof v !== 'string' || !v.trim()) throw new ModuleHostError('module_config_invalid', `${LAW_MODULE_NAME}: ${k} must be a non-empty string when present`);
    return v;
  };
  if (cfg.mirrorRoot !== undefined) state.mirrorRoot = checkStr('mirrorRoot', cfg.mirrorRoot);
  if (cfg.opsBase !== undefined) state.opsBase = checkStr('opsBase', cfg.opsBase);
  if (cfg.manifestVerifyKeyHex !== undefined) {
    if (typeof cfg.manifestVerifyKeyHex !== 'string' || !/^[0-9a-f]+$/i.test(cfg.manifestVerifyKeyHex) || cfg.manifestVerifyKeyHex.length % 2 !== 0) {
      throw new ModuleHostError('module_config_invalid', `${LAW_MODULE_NAME}: manifestVerifyKeyHex must be an even-length hex string when present`);
    }
    state.verifyKeyHex = cfg.manifestVerifyKeyHex;
  }
  if (cfg.lcccReleaseBase !== undefined) state.lcccReleaseBase = checkStr('lcccReleaseBase', cfg.lcccReleaseBase).trim().replace(/\/+$/, '');
}

async function handleSearchRoute(root: string, query: URLSearchParams): Promise<MirrorSearchResult> {
  const q = (query.get('q') ?? '').trim();
  if (!q) throw new RuntimeApiError('validation_error', 'search needs a non-empty query (q)', 400);
  const limitRaw = Number(query.get('limit') ?? 20);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 100) : 20;
  const scopeRaw = query.get('scope') ?? 'documents';
  if (scopeRaw !== 'documents' && scopeRaw !== 'articles') throw new RuntimeApiError('validation_error', "search scope must be 'documents' | 'articles'", 400);
  const terms = splitSearchTerms(q);
  if (!terms.length) throw new RuntimeApiError('validation_error', 'query has no usable search terms (need letter/number runs of length >= 2)', 400);
  if (scopeRaw === 'documents') {
    const { matched, items } = await searchMirrorDocuments(root, terms, limit);
    return { q, scope: 'documents', limit, matched, items, note: SEARCH_NOTE };
  }
  const [docs, articles] = await Promise.all([searchMirrorDocuments(root, terms, limit), searchMirrorArticles(root, terms, limit)]);
  return { q, scope: 'articles', limit, matched: docs.matched, items: docs.items, articles: articles.items, articlesCollected: articles.collected, articlesCapped: articles.capped, note: SEARCH_NOTE };
}

async function handleArticlesRoute(root: string, rawId: string, query: URLSearchParams) {
  const key = decodeURIComponent(rawId);
  if (!key.trim()) throw new RuntimeApiError('validation_error', 'document key must be non-empty', 400);
  const doc = await findDocumentByKey(root, key);
  if (!doc) throw new RuntimeApiError('not_found', `law not found in lccc mirror (WJBS/title exact match): ${key.slice(-60)}`, 404);
  const wjbs = (doc.WJBS ?? '').trim();
  const codes = (query.get('codes') ?? '').split(/[,，、]/).map((c) => c.trim()).filter(Boolean);
  if (codes.length > 50) throw new RuntimeApiError('validation_error', 'at most 50 article codes per call', 400);
  const limitRaw = Number(query.get('limit') ?? 10);
  const result = await readMirrorArticles(root, wjbs, { ...(codes.length ? { codes } : {}), ...(Number.isFinite(limitRaw) ? { limit: limitRaw } : {}) });
  if (!codes.length && !result.articles.length) throw new RuntimeApiError('not_found', `no contents rows for law: ${wjbs}`, 404);
  return { WJBS: wjbs, BT: doc.BT ?? null, articles: result.articles, ...(codes.length ? { missing: result.missing } : {}), total: result.total, capped: result.capped };
}

function handlePatchResearchRecord(store: ResearchRecordStore, id: string, body: unknown): ResearchRecord {
  if (!body || typeof body !== 'object') throw new RuntimeApiError('validation_error', 'body must be an object', 400);
  const patch = body as Record<string, unknown>;
  const pp = patch.passagesPatch as { lawId?: unknown; title?: unknown; articles?: unknown } | undefined;
  if (pp !== undefined) {
    if (!pp || typeof pp.lawId !== 'string' || !pp.lawId.trim() || !Array.isArray(pp.articles)) {
      throw new RuntimeApiError('validation_error', 'passagesPatch must be {lawId: string, articles: [{contentCode,text}]}', 400);
    }
    store.savePassages(id, pp.lawId, typeof pp.title === 'string' ? pp.title : undefined,
      (pp.articles as { contentCode: unknown; text: unknown }[]).map((a) => ({ contentCode: typeof a?.contentCode === 'string' ? a.contentCode : '', text: typeof a?.text === 'string' ? a.text : '' })));
    const rest = { ...patch }; delete rest.passagesPatch;
    return Object.keys(rest).length === 0 ? store.get(id) : store.patch(id, rest);
  }
  return store.patch(id, patch);
}

function registerLawMirrorRoutes(
  ctx: ModuleContext, p: string, requireMirror: () => string,
  anchors: MirrorAnchorStore, updater: ReturnType<typeof createLawUpdater>,
): void {
  mountRouteTable(ctx, [
    ['GET', `${p}/mirror`, async () => { const snap = await captureMirrorSnapshot(requireMirror()); anchors.put(snap); return snap; }],
    ['GET', `${p}/documents`, async (_r, m) => {
      const limitRaw = Number(m.query.get('limit') ?? 20);
      const { header, rows } = await readCsvHead(requireMirror(), DOCS_CSV, Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 100) : 20);
      return { header, documents: rows, count: rows.length };
    }],
    ['GET', `${p}/documents/:id`, async (_r, m) => {
      const id = m.params.id ?? '';
      if (!id.trim()) throw new RuntimeApiError('validation_error', 'document id must be non-empty', 400);
      const doc = await findDocumentByKey(requireMirror(), id);
      if (!doc) throw new RuntimeApiError('not_found', `document not found in lccc mirror: ${id}`, 404);
      return doc;
    }],
    ['GET', `${p}/facets`, async () => {
      const root = requireMirror(), fp = await mirrorFingerprint(root), cached = anchors.getFacets(fp);
      if (cached) return { ...cached.facets, cached: true, statusNote: FACETS_STATUS_NOTE };
      const facets = await scanMirrorFacets(root); anchors.putFacets(facets);
      return { ...facets, cached: false, statusNote: FACETS_STATUS_NOTE };
    }],
    ['GET', `${p}/search`, (_r, m) => handleSearchRoute(requireMirror(), m.query)],
    ['GET', `${p}/update`, async () => updater.updateState()],
    ['POST', `${p}/update/check`, () => updater.checkForUpdate()],
    ['POST', `${p}/update/install`, () => updater.installUpdate()],
    ['GET', `${p}/documents/:id/articles`, (_r, m) => handleArticlesRoute(requireMirror(), m.params.id ?? '', m.query)],
    ['GET', `${p}/documents/:id/history`, async (_r, m) => {
      const root = requireMirror(), key = decodeURIComponent(m.params.id ?? '');
      if (!key.trim()) throw new RuntimeApiError('validation_error', 'document key must be non-empty', 400);
      const doc = await findDocumentByKey(root, key);
      if (!doc) throw new RuntimeApiError('not_found', `law not found in lccc mirror (WJBS/title exact match): ${key.slice(-60)}`, 404);
      const wjbs = (doc.WJBS ?? '').trim(), rel = await readMirrorRelations(root, wjbs);
      return { WJBS: wjbs, BT: doc.BT ?? null, header: rel.header, relations: rel.relations, count: rel.relations.length, capped: rel.capped, note: 'legal_relations.csv 现形态零数据行或未命中；GB/T 数据元语义不猜测（facets 同款纪律），匹配口径=行内任意单元格含 WJBS 子串' };
    }],
  ]);
}

function registerLawRoutes(
  ctx: ModuleContext, requireMirror: () => string, anchors: MirrorAnchorStore,
  researchRecords: ResearchRecordStore, updater: ReturnType<typeof createLawUpdater>,
): void {
  const p = '/v1/juscite.law.library';
  registerLawMirrorRoutes(ctx, p, requireMirror, anchors, updater);
  mountRouteTable(ctx, [
    ['POST', `${p}/research-records`, (_r, _m, body) => {
      const b = (body ?? {}) as Record<string, unknown>;
      if (b.question !== undefined && (typeof b.question !== 'string' || !b.question.trim())) throw new RuntimeApiError('validation_error', 'research record question must be a non-empty string when present', 400);
      return researchRecords.create(b);
    }],
    ['GET', `${p}/research-records/:id`, (_r, m) => {
      const id = m.params.id ?? '', record = researchRecords.get(id);
      const lawIds = (m.query.get('law_ids') ?? m.query.get('lawIds') ?? '').split(/[,，、]/).map((s) => s.trim()).filter(Boolean);
      const maxChars = Number(m.query.get('max_chars') ?? 40000), offset = Number(m.query.get('offset') ?? 0);
      const page = researchRecords.readArticles(id, { ...(lawIds.length ? { lawIds } : {}), ...(Number.isFinite(maxChars) ? { maxChars } : {}), ...(Number.isFinite(offset) ? { offset } : {}) });
      const { passages: _p, ...summary } = record;
      return { record: summary, ...page };
    }],
    ['PATCH', `${p}/research-records/:id`, (_r, m, body) => handlePatchResearchRecord(researchRecords, m.params.id ?? '', body)],
    ['POST', `${p}/research-records/:id/refine`, (_r, m, body) => {
      const b = (body ?? {}) as Record<string, unknown>;
      const queries = Array.isArray(b.queries) ? b.queries.map(String) : [];
      if (!queries.length) throw new RuntimeApiError('validation_error', 'refine needs a non-empty queries array', 400);
      return researchRecords.refine(m.params.id ?? '', queries, typeof b.topK === 'number' && Number.isFinite(b.topK) ? b.topK : 10);
    }],
    ['GET', `${p}/effectivity`, async (_r, m) => {
      const root = requireMirror(), wjbs = (m.query.get('wjbs') ?? '').trim();
      if (!wjbs) throw new RuntimeApiError('validation_error', 'effectivity needs wjbs (GB 编码)', 400);
      const asOf = parseAsOfParam(m.query.get('as_of')), doc = await findDocumentById(root, DOCS_CSV, wjbs);
      return doc ? resolveEffectivityFromRow(doc, asOf) : { identifier: wjbs, found: false, title: null, status_code: null, status_label: 'unknown', in_force_window: 'unknown', signs_current: false, replacement: 'unknown', replacement_reason: REPLACEMENT_UNKNOWN_REASON, text_permission: 'unknown', checks: [], reasons: ['NOT_FOUND_IN_LEGAL_DOCUMENTS'], timepoint_positioned: asOf !== null, note: 'lccc 镜像未命中=具名缺口不编造' };
    }],
    ['GET', `${p}/citation-gate`, async (_r, m) => {
      const root = requireMirror(), wjbs = (m.query.get('wjbs') ?? '').trim();
      if (!wjbs) throw new RuntimeApiError('validation_error', 'citation-gate needs wjbs (GB 编码)', 400);
      const asOf = parseAsOfParam(m.query.get('as_of')), doc = await findDocumentById(root, DOCS_CSV, wjbs);
      return doc ? citationGateFromRow(doc, asOf) : { identifier: wjbs, decision: 'UNKNOWN' as const, code: 'NOT_FOUND_UNKNOWN:LOCAL_FACE_NOT_FOUND', status_label: null, in_force_window: 'unknown', signs_current: false, replacement: 'unknown' as const, replacement_reason: REPLACEMENT_UNKNOWN_REASON, reasons: ['NOT_FOUND_IN_LEGAL_DOCUMENTS'] };
    }],
  ]);
}

export function createLawLibraryModule(deps: LawDeps): LawLibraryModuleHandle {
  const anchors = new MirrorAnchorStore(deps.dbPath);
  const cfgState = { mirrorRoot: deps.mirrorRoot, opsBase: deps.opsBase, lcccReleaseBase: deps.lcccReleaseBase?.trim().replace(/\/+$/, '') || undefined, verifyKeyHex: deps.manifestVerifyKeyHex ?? DEFAULT_MANIFEST_VERIFY_KEY_HEX };
  let isOffline: (() => boolean) | undefined;
  const updater = createLawUpdater({
    dbPath: deps.dbPath, getOpsBase: () => cfgState.opsBase, getLcccBase: () => cfgState.lcccReleaseBase,
    getVerifyKeyHex: () => cfgState.verifyKeyHex, isOffline: () => !!isOffline?.(), onMirrorSwitch: (dir) => { cfgState.mirrorRoot = dir; },
  });
  const requireMirror = (): string => {
    if (!cfgState.mirrorRoot || !existsSync(join(cfgState.mirrorRoot, DOCS_CSV))) {
      throw new RuntimeApiError('capability_unavailable', 'law library mirror is not configured or incomplete (lccc is the sole mirror entry; set Config.mirrorRoot)', 503);
    }
    return cfgState.mirrorRoot;
  };
  const module: RuntimeModule<LawConfig> = {
    name: LAW_MODULE_NAME, inject: [],
    Config: {
      type: 'object',
      properties: {
        mirrorRoot: { type: 'string', description: 'lccc 镜像根（唯一镜像入口）；缺省时模块 capability unavailable、各面 503 fail-closed' },
        opsBase: { type: 'string', description: '远端法规更新链出口（#97/#98）；缺省 = update 三面 503 fail-closed（lccc 唯一镜像不依赖远端链）' },
        manifestVerifyKeyHex: { type: 'string', description: '签名清单 Ed25519 验签公钥（SPKI DER hex）；缺省 = 技术储备原型 LICENSE_PUBLIC_KEY 同值' },
        lcccReleaseBase: { type: 'string', description: 'lccc 公库 dataset-latest Release 基址（四层哈希链核对）；设置后 update/check+install 走 lccc 发布件路径' },
      },
    },
    apply(ctx: ModuleContext, config: LawConfig): void {
      applyLawConfig(config, cfgState);
      const researchRecords = new ResearchRecordStore(join(dirname(deps.dbPath), LAW_MODULE_NAME, 'research-records'));
      ctx.capabilities.register({ id: 'juscite.law.library.mirror', title: 'Law library (lccc mirror)', executor: 'runtime', scope: 'ui', policy: 'auto', state: cfgState.mirrorRoot ? { status: 'available', enabled: true } : { status: 'unavailable', enabled: false } });
      registerLawRoutes(ctx, requireMirror, anchors, researchRecords, updater);
    },
  };
  return { module: module as RuntimeModule, anchors, mirrorRoot: () => cfgState.mirrorRoot, setIsOffline: (fn) => { isOffline = fn; }, updateState: updater.updateState };
}

export function mountLawLibraryModule(router: Router, deps: LawDeps): { host: ModuleHost; anchors: MirrorAnchorStore; handle: LawLibraryModuleHandle } {
  const handle = createLawLibraryModule(deps);
  return { host: mountSingleModule(router, handle.module, 'law library'), anchors: handle.anchors, handle };
}
