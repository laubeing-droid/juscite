/**
 * 元数据过滤共享模块（KE 6.4）
 *
 * 提供检索 filter 的归一化、文档匹配判定等纯函数，供 SQL/DB 过滤和三路召回复用。
 * 不依赖 DB 连接或 IO，可直接在主进程测试中覆盖。
 */
import { deserializeParties, parseDocumentDate, normalizeDocumentCategory } from '../../knowledge-engine/parsing/documentMetadata.shared.js';
import { EVIDENCE_TYPES } from '../chunking/chunkLabelTypes.js';
const EVENT_DATE_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
/**
 * 归一化用户传入的 KnowledgeSearchFilter
 */
export function normalizeKnowledgeSearchFilter(filter) {
    if (!filter)
        return undefined;
    const documentIds = normalizeDocumentIds(filter.documentIds);
    const category = normalizeCategoryList(filter.documentCategory);
    const parties = normalizeFilterParties(filter.parties);
    const dateFrom = normalizeDateBound(filter.documentDateFrom);
    const dateTo = normalizeDateBound(filter.documentDateTo);
    const chunkEvidenceType = normalizeChunkEvidenceTypes(filter.chunkEvidenceType);
    const chunkEventDateFrom = normalizeChunkEventDate(filter.chunkEventDateFrom);
    const chunkEventDateTo = normalizeChunkEventDate(filter.chunkEventDateTo);
    if (!documentIds &&
        !category &&
        !parties &&
        !dateFrom &&
        !dateTo &&
        !chunkEvidenceType &&
        !chunkEventDateFrom &&
        !chunkEventDateTo) {
        return undefined;
    }
    return {
        documentIds,
        documentCategory: category,
        documentDateFrom: dateFrom,
        documentDateTo: dateTo,
        parties,
        chunkEvidenceType,
        chunkEventDateFrom,
        chunkEventDateTo
    };
}
/**
 * 判断文档元数据是否满足过滤条件（纯函数，用于 TS 侧精确匹配）
 */
export function matchesDocumentMetadataFilter(doc, filter) {
    if (!filter)
        return true;
    if (filter.documentCategory && filter.documentCategory.length > 0) {
        const docCategory = normalizeDocumentCategory(doc.documentCategory);
        if (!docCategory || !filter.documentCategory.includes(docCategory)) {
            return false;
        }
    }
    if (filter.documentDateFrom || filter.documentDateTo) {
        const docDate = parseDocumentDate(doc.documentDate);
        if (!docDate)
            return false;
        if (filter.documentDateFrom && docDate < filter.documentDateFrom)
            return false;
        if (filter.documentDateTo && docDate > filter.documentDateTo)
            return false;
    }
    if (filter.parties && filter.parties.length > 0) {
        const docParties = deserializeParties(doc.parties);
        if (docParties.length === 0)
            return false;
        const hasMatch = filter.parties.some((fp) => docParties.some((dp) => dp.trim() === fp));
        if (!hasMatch)
            return false;
    }
    if ((filter.chunkEvidenceType && filter.chunkEvidenceType.length > 0) ||
        filter.chunkEventDateFrom ||
        filter.chunkEventDateTo) {
        const chunkLabels = parseChunkLabels(doc.metadata);
        if (!chunkLabels) {
            return true;
        }
        if (filter.chunkEvidenceType && filter.chunkEvidenceType.length > 0) {
            const evidenceType = normalizeEvidenceType(chunkLabels.evidenceType);
            if (evidenceType && !filter.chunkEvidenceType.includes(evidenceType)) {
                return false;
            }
        }
        if (filter.chunkEventDateFrom || filter.chunkEventDateTo) {
            const eventDate = normalizeChunkEventDate(chunkLabels.eventDate);
            if (!eventDate) {
                return true;
            }
            if (filter.chunkEventDateFrom && eventDate < filter.chunkEventDateFrom) {
                return false;
            }
            if (filter.chunkEventDateTo && eventDate > filter.chunkEventDateTo) {
                return false;
            }
        }
    }
    return true;
}
function normalizeDocumentIds(input) {
    // 注意：空数组不返回 undefined。调用方明确说「这 0 份」时必须得到空结果，
    // 若退化为「无过滤」会越权返回全案材料。
    if (!Array.isArray(input))
        return undefined;
    const seen = new Set();
    const result = [];
    for (const item of input) {
        if (typeof item !== 'string')
            continue;
        const trimmed = item.trim();
        if (trimmed && !seen.has(trimmed)) {
            seen.add(trimmed);
            result.push(trimmed);
        }
    }
    return result;
}
function normalizeCategoryList(input) {
    if (!input || !Array.isArray(input) || input.length === 0)
        return undefined;
    const seen = new Set();
    const result = [];
    for (const item of input) {
        const normalized = normalizeDocumentCategory(item);
        if (normalized && !seen.has(normalized)) {
            seen.add(normalized);
            result.push(normalized);
        }
    }
    return result.length > 0 ? result : undefined;
}
function normalizeFilterParties(input) {
    if (!input || !Array.isArray(input) || input.length === 0)
        return undefined;
    const seen = new Set();
    const result = [];
    for (const item of input) {
        if (typeof item !== 'string')
            continue;
        const trimmed = item.trim();
        if (trimmed && !seen.has(trimmed)) {
            seen.add(trimmed);
            result.push(trimmed);
        }
    }
    return result.length > 0 ? result : undefined;
}
function normalizeDateBound(input) {
    if (input == null)
        return null;
    if (input instanceof Date) {
        return Number.isNaN(input.getTime()) ? null : input;
    }
    if (typeof input === 'number') {
        const date = new Date(input);
        return Number.isNaN(date.getTime()) ? null : date;
    }
    return null;
}
function normalizeChunkEvidenceTypes(input) {
    if (!input || !Array.isArray(input) || input.length === 0)
        return undefined;
    const seen = new Set();
    const result = [];
    for (const item of input) {
        const normalized = normalizeEvidenceType(item);
        if (normalized && !seen.has(normalized)) {
            seen.add(normalized);
            result.push(normalized);
        }
    }
    return result.length > 0 ? result : undefined;
}
function normalizeEvidenceType(value) {
    if (typeof value !== 'string') {
        return null;
    }
    return EVIDENCE_TYPES.includes(value) ? value : null;
}
function normalizeChunkEventDate(value) {
    if (typeof value !== 'string') {
        return null;
    }
    const trimmed = value.trim();
    return EVENT_DATE_REGEX.test(trimmed) ? trimmed : null;
}
function parseChunkLabels(metadata) {
    if (!metadata) {
        return null;
    }
    try {
        const parsed = JSON.parse(metadata);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return null;
        }
        const labels = parsed.chunk_labels;
        if (!labels || typeof labels !== 'object' || Array.isArray(labels)) {
            return null;
        }
        return labels;
    }
    catch {
        return null;
    }
}
