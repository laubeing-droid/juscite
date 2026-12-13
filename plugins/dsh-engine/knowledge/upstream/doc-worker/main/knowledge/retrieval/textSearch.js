import { buildFtsQuery, segmentCjkForFts } from './textSearch.shared.js';
import { FTS_TABLE } from './ftsSchema.shared.js';
import { ACTIVE, FROM } from './retrievalFilter.shared.js';

const COLUMNS = `kc.id AS chunkId,kc.document_id AS documentId,kd.title AS documentTitle,
    kc.case_id AS caseId,kd.source_type AS sourceType,kc.index_version AS indexVersion,
    kc.content,kc.parent_chunk_id AS parentChunkId,kc.prev_chunk_id AS prevChunkId,
    kc.next_chunk_id AS nextChunkId,kc.chunk_index AS chunkIndex,kd.source_document_id AS sourceDocumentId,
    kd.source_revision AS sourceRevision,kd.document_category AS documentCategory,
    kd.document_date AS documentDate,kd.parties,kc.metadata`;
const idsJson = ids => JSON.stringify([...ids]);
export function listChunksInScope(db, scope) {
    return db.prepare(`SELECT ${COLUMNS} ${FROM} WHERE ${scope.where}`).all(...scope.params);
}
export function listChunksByIds(db, ids) {
    if (!ids.size) return [];
    return db.prepare(`SELECT ${COLUMNS} ${FROM} WHERE ${ACTIVE}
        AND kc.id IN (SELECT value FROM json_each(?))`).all(idsJson(ids));
}
export function listChunkPositions(db, ids) {
    const positions = new Map();
    if (!ids.size) return positions;
    const rows = db.prepare(`SELECT kp.* ${FROM}
        JOIN knowledge_chunk_positions kp ON kp.chunk_id=kc.id AND kp.document_id=kc.document_id
        WHERE ${ACTIVE} AND kp.index_version=kd.current_index_version
          AND kc.id IN (SELECT value FROM json_each(?))
        ORDER BY kp.page_number,kp.paragraph_index,kp.line_start,kp.id`).all(idsJson(ids));
    for (const row of rows) {
        const position = { id: row.id, chunkId: row.chunk_id, documentId: row.document_id,
            locatorType: row.locator_type, pageNumber: row.page_number, paragraphIndex: row.paragraph_index,
            lineStart: row.line_start, lineEnd: row.line_end, sheetName: row.sheet_name,
            cellRange: row.cell_range, anchorText: row.anchor_text, previewText: row.preview_text,
            bbox: row.bbox, contentSource: row.content_source, processingMode: row.processing_mode,
            degradationReason: row.degradation_reason, capabilitySummary: parseCapabilitySummary(row.capability_summary) };
        const entries = positions.get(row.chunk_id) ?? [];
        entries.push(position);
        positions.set(row.chunk_id, entries);
    }
    return positions;
}
function parseCapabilitySummary(text) {
    if (!text) return null;
    try { return JSON.parse(text); } catch { return null; }
}
export function searchTextChunks(db, input, eligible, topK) {
    const match = buildFtsQuery(input.query, { cjkSplit: true });
    if (!eligible.size) return [];
    // Field queries and canonical exact constraints can match alternate textual spelling.
    if (input.field || input.constraintsOnly) {
        return [...eligible].slice(0, topK).map(chunkId => ({ chunkId, score: 1 }));
    }
    if (!segmentCjkForFts(input.query)) return [];
    const rows = db.prepare(`SELECT kc.id AS chunkId,bm25(${FTS_TABLE}) AS score ${FROM}
        JOIN ${FTS_TABLE} ON ${FTS_TABLE}.chunk_id=kc.id
            AND ${FTS_TABLE}.case_id=kc.case_id AND ${FTS_TABLE}.document_id=kc.document_id
        WHERE ${FTS_TABLE} MATCH ? AND ${ACTIVE}
          AND kc.id IN (SELECT value FROM json_each(?))
        ORDER BY bm25(${FTS_TABLE}),kc.chunk_index,kc.id LIMIT ?`).all(match, idsJson(eligible), topK);
    return rows.map(({chunkId, score}) => ({chunkId, score: 1 / (1 + Math.abs(score))}));
}
