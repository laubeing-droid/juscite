const CATEGORY_ALIASES = {
    judgment: 'judgment',
    判决: 'judgment',
    判决书: 'judgment',
    裁判文书: 'judgment',
    民事判决书: 'judgment',
    刑事判决书: 'judgment',
    行政判决书: 'judgment',
    contract: 'contract',
    合同: 'contract',
    协议: 'contract',
    evidence: 'evidence',
    证据: 'evidence',
    证据材料: 'evidence',
    complaint: 'complaint',
    起诉状: 'complaint',
    起诉书: 'complaint',
    民事起诉状: 'complaint',
    other: 'other',
    其他: 'other'
};
const MIN_AUTO_CONFIRM_CONFIDENCE = 70;
export function normalizeDocumentCategory(input) {
    if (typeof input !== 'string')
        return null;
    const value = input.trim().toLowerCase();
    if (!value)
        return null;
    return CATEGORY_ALIASES[value] ?? CATEGORY_ALIASES[input.trim()] ?? null;
}
export function normalizeParties(input) {
    const values = Array.isArray(input)
        ? input
        : typeof input === 'string'
            ? input.split(/[\n,，;；、]/)
            : [];
    const seen = new Set();
    const normalized = [];
    for (const item of values) {
        if (typeof item !== 'string')
            continue;
        const trimmed = item.trim();
        if (!trimmed || seen.has(trimmed))
            continue;
        seen.add(trimmed);
        normalized.push(trimmed);
    }
    return normalized;
}
export function parseDocumentDate(input) {
    if (input instanceof Date) {
        return Number.isNaN(input.getTime()) ? null : input;
    }
    if (typeof input === 'number') {
        const date = new Date(input);
        return Number.isNaN(date.getTime()) ? null : date;
    }
    if (typeof input !== 'string')
        return null;
    const value = input.trim();
    if (!value)
        return null;
    const match = value.match(/^(\d{4})(?:-|\/|年)(\d{1,2})(?:-|\/|月)(\d{1,2})日?$/);
    if (!match)
        return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31)
        return null;
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
        return null;
    }
    return date;
}
export function serializeParties(parties) {
    return JSON.stringify(normalizeParties(parties));
}
export function deserializeParties(value) {
    if (!value)
        return [];
    try {
        const parsed = JSON.parse(value);
        return normalizeParties(parsed);
    }
    catch {
        console.warn('[documentMetadata] parties 列 JSON 解析失败，返回空数组，原始值:', value);
        return [];
    }
}
export function shouldAcceptMetadata(result) {
    if (result.metadataConfidence == null ||
        result.metadataConfidence < MIN_AUTO_CONFIRM_CONFIDENCE) {
        return false;
    }
    return Boolean(result.documentCategory || result.documentDate || result.parties.length > 0);
}
export function normalizeExtractedMetadata(raw) {
    const documentCategory = normalizeDocumentCategory(raw.documentCategory);
    const documentDate = parseDocumentDate(raw.documentDate);
    const parties = normalizeParties(raw.parties);
    const metadataConfidence = normalizeConfidence(raw.confidence);
    const normalized = {
        documentCategory,
        documentDate,
        parties,
        metadataConfidence
    };
    return {
        ...normalized,
        metadataStatus: shouldAcceptMetadata(normalized) ? 'confirmed' : 'needs_review',
        reason: shouldAcceptMetadata(normalized) ? undefined : '元数据缺失、冲突或置信度不足'
    };
}
export function emptyMetadataResult(metadataStatus, reason) {
    return {
        documentCategory: null,
        documentDate: null,
        parties: [],
        metadataStatus,
        metadataConfidence: null,
        reason
    };
}
function normalizeConfidence(input) {
    if (typeof input !== 'number' || !Number.isFinite(input))
        return null;
    return Math.max(0, Math.min(100, Math.round(input)));
}
