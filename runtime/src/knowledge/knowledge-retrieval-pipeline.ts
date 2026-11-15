/**
 * Auto-retrieval pipeline (port of the original knowledge-retrieval-pipeline.js):
 * multi-query planning -> store search -> deterministic RRF fusion (K=60) ->
 * .meta.json sidecar expiry/deprecation filtering -> badge-annotated context
 * block (8000 chars / 12 sources default) + GB/T 7714 citations/bibliography.
 * Legal queries are exempt from automatic pyramid layer routing.
 */
import { readFileSync, existsSync } from 'node:fs';
import { DEFAULT_KNOWLEDGE_META, parseKnowledgeMeta, type KnowledgeContextRecord, type KnowledgeLayer, type KnowledgeMeta, type KnowledgeRetrievalResult, type KnowledgeSearchHit } from './contracts.js';
import { fieldsFromKnowledgeMeta, formatGbt7714, buildBibliography, type CitationFields } from './citation-engine.js';
import { LAYER_LABEL, route, type RouteResult } from './pyramid-router.js';
import { buildKnowledgeRetrievalQueries } from './query-planner.js';
import type { FileKnowledgeStore } from './knowledge-store.js';

const MAX_CONTEXT_CHARS = 8_000;
const MAX_SOURCES = 12;
const RRF_K = 60;

export interface RetrieveOptions {
  maxChars?: number;
  excludeExpired?: boolean;
  pathPrefix?: string;
  layer?: KnowledgeLayer;
  layers?: KnowledgeLayer[];
}

export class KnowledgeRetrievalPipeline {
  constructor(private store: FileKnowledgeStore) {}

  /** Run the full retrieval pipeline for a user query. */
  async retrieve(query: string, options?: RetrieveOptions): Promise<KnowledgeRetrievalResult> {
    const startedAt = Date.now();
    const maxChars = options?.maxChars ?? MAX_CONTEXT_CHARS;
    const excludeExpired = options?.excludeExpired ?? true;
    // The L1-L5 pyramid is a software/engineering abstraction taxonomy. For
    // ordinary legal queries, auto-routing terms such as "如何" or "规范" can
    // point at the wrong engineering layer and suppress relevant labelled
    // documents. Explicit layer selections are still respected; legal queries
    // simply default to all layers.
    const routeResult = route(query);
    const autoLayers: KnowledgeLayer[] = isLegalQuery(query) ? [] : routeResult.targetLayers;
    const targetLayers = options?.layers ?? (options?.layer ? [options.layer] : undefined) ?? autoLayers;
    const retrievalQueries = buildKnowledgeRetrievalQueries(query);
    const hitGroups: KnowledgeSearchHit[][] = [];
    for (const retrievalQuery of retrievalQueries) {
      hitGroups.push(await this.store.search({
        query: retrievalQuery,
        limit: MAX_SOURCES,
        includeContent: true,
        ...(options?.pathPrefix ? { pathPrefix: options.pathPrefix } : {}),
        ...(targetLayers.length > 0 ? { layers: targetLayers } : {}),
      }));
    }
    const hits = fuseKnowledgeHits(hitGroups).slice(0, MAX_SOURCES);
    const filtered = excludeExpired
      ? await this.filterExpired(hits.map((h) => h.path))
      : new Set<string>();
    const records: KnowledgeContextRecord[] = [];
    const contextEntries: string[] = [];
    const bibliographyEntries: CitationFields[] = [];
    for (const hit of hits) {
      if (filtered.has(hit.path)) continue;
      const meta = this.readMetadata(hit.path);
      const citation = this.buildCitationWithMeta(hit.title, hit.relativePath, meta);
      const confidenceTag = meta.confidence === 'high' ? 'high_confidence' : meta.confidence === 'deprecated' ? 'deprecated' : '';
      const tags = [...meta.tags];
      if (meta.deprecated) tags.push('deprecated');
      if (meta.expiresAt) tags.push('has_expiry');
      if (confidenceTag) tags.push(confidenceTag);
      const citationFields = fieldsFromKnowledgeMeta(
        hit.title,
        hit.relativePath,
        { source: meta.source, author: meta.author, category: meta.category, tags: meta.tags, confidence: meta.confidence },
        hit.category,
        hit.content,
      );
      const gbt7714Citation = formatGbt7714(citationFields);
      const record: KnowledgeContextRecord = {
        path: hit.relativePath,
        title: hit.title,
        relevanceScore: Math.min(1, hit.score / 30),
        excerpt: hit.snippet,
        citation,
        tags,
        sourceKind: 'local',
        gbt7714Citation,
        authors: citationFields.authors ?? [],
        publicationYear: citationFields.year,
        publicationName: citationFields.journalName,
        doi: citationFields.doi,
        layer: hit.layer,
      };
      // Only expose a source to callers/model if its excerpt actually fits in
      // the context block (no "source metadata without evidence").
      const entry = this.formatEntry(record);
      const candidateEntries = [...contextEntries, entry];
      if (this.formatContextText(candidateEntries, routeResult, targetLayers.length > 0).length <= maxChars) {
        records.push(record);
        bibliographyEntries.push(citationFields);
        contextEntries.push(entry);
      }
    }
    const contextText = this.formatContextText(contextEntries, routeResult, targetLayers.length > 0);
    const bibliography = buildBibliography(bibliographyEntries);
    return {
      contextText,
      sources: records,
      consultedExternal: false,
      latencyMs: Date.now() - startedAt,
      bibliography,
      citations: bibliographyEntries.map((entry) => formatGbt7714(entry)),
    };
  }

  /** Read sidecar metadata file if present (path.meta.json next to the doc). */
  readMetadata(filePath: string): KnowledgeMeta {
    const metaPath = filePath.replace(/\.\w+$/, '.meta.json');
    if (existsSync(metaPath)) {
      try {
        const raw = readFileSync(metaPath, 'utf8');
        return parseKnowledgeMeta(JSON.parse(raw));
      } catch {
        // Fall through to default
      }
    }
    return { ...DEFAULT_KNOWLEDGE_META };
  }

  private buildCitationWithMeta(title: string, relativePath: string, meta: KnowledgeMeta): string {
    const parts = relativePath.replace(/\\/g, '/').split('/').filter(Boolean);
    const folder = parts.slice(0, -1).join(' › ');
    const fileName = parts.at(-1)?.replace(/\.[^/.]+$/, '') ?? title;
    const base = folder ? `${folder} › ${fileName}` : fileName;
    if (meta.category) return `[${meta.category}] ${base}`;
    return base;
  }

  private formatEntry(record: KnowledgeContextRecord): string {
    const badges: string[] = [];
    if (record.layer) badges.push(LAYER_LABEL[record.layer]);
    if (record.tags.includes('has_expiry')) badges.push('⚠️ 有时效性');
    if (record.tags.includes('deprecated')) badges.push('⚠️ 已废弃');
    if (record.tags.includes('high_confidence')) badges.push('可信度高');
    if (record.tags.includes('经验分享')) badges.push('经验分享');
    const badgeStr = badges.length ? ` [${badges.join('][')}]` : '';
    return `[${record.citation}]${badgeStr}\n${record.excerpt.slice(0, 600)}\n\n`;
  }

  private formatContextText(entries: string[], routeResult: RouteResult, layerFilterApplied: boolean): string {
    if (!entries.length) return '';
    let header = `【知识库检索结果】\n匹配 ${entries.length} 个来源`;
    if (layerFilterApplied && routeResult.primaryLabel) {
      header += `\n主要检索层级：${routeResult.primaryLabel}`;
    }
    header += '\n\n';
    return header + entries.join('\n\n');
  }

  /** Check which documents are expired/deprecated using sidecar metadata. */
  private async filterExpired(filePaths: string[]): Promise<Set<string>> {
    const expired = new Set<string>();
    const now = Date.now();
    for (const filePath of filePaths) {
      const meta = this.readMetadata(filePath);
      if (meta.deprecated) {
        expired.add(filePath);
        continue;
      }
      if (meta.expiresAt) {
        try {
          const expiresAt = new Date(meta.expiresAt).getTime();
          if (now > expiresAt) expired.add(filePath);
        } catch {
          // Invalid date string, skip
        }
      }
    }
    return expired;
  }
}

interface FusedEntry {
  hit: KnowledgeSearchHit;
  rrf: number;
  appearances: number;
  bestRank: number;
}

/** Deterministic reciprocal-rank fusion across query result groups; a long
 * document contributes ONE source per group (length cannot inflate RRF). */
export function fuseKnowledgeHits(groups: KnowledgeSearchHit[][]): KnowledgeSearchHit[] {
  const fused = new Map<string, FusedEntry>();
  for (const group of groups) {
    const seenInGroup = new Set<string>();
    let uniqueRank = 0;
    group.forEach((hit) => {
      const key = hit.relativePath || hit.documentId;
      if (seenInGroup.has(key)) return;
      seenInGroup.add(key);
      const rank = uniqueRank;
      uniqueRank += 1;
      const contribution = 1 / (RRF_K + rank + 1);
      const existing = fused.get(key);
      if (!existing) {
        fused.set(key, { hit, rrf: contribution, appearances: 1, bestRank: rank });
        return;
      }
      existing.rrf += contribution;
      existing.appearances += 1;
      existing.bestRank = Math.min(existing.bestRank, rank);
      if (hit.score > existing.hit.score) existing.hit = hit;
    });
  }
  return [...fused.values()]
    .sort((left, right) =>
      right.rrf - left.rrf ||
      right.appearances - left.appearances ||
      left.bestRank - right.bestRank ||
      right.hit.score - left.hit.score ||
      left.hit.relativePath.localeCompare(right.hit.relativePath))
    .map((entry) => entry.hit);
}

/** Detect if a query likely relates to legal/time-sensitive information. */
export function isLegalQuery(query: string): boolean {
  const legalTerms = [
    '法', '法规', '条例', '规定', '办法', '通知', '公告',
    '合同', '协议', '条款', '违约', '责任', '赔偿',
    '诉讼', '仲裁', '判决', '裁定', '案例',
    '合规', '尽调', '审查',
    '民法典', '公司法', '劳动法', '刑法', '行政',
    '最高法', '最高检', '司法',
    '废止', '失效', '修改',
    '裁判', '要旨', '规则',
  ];
  const lower = query.toLowerCase();
  return legalTerms.some((term) => lower.includes(term));
}
