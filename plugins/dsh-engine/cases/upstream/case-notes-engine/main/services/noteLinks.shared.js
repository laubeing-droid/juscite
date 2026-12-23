/**
 * B-B2-02 双链解析与校验纯函数（契约增量 §1/§3）。
 *
 * 解析语法 `[[目标]]`：NFC + trim；空或超 100 字符视为普通文本（不报错）。
 * 解析规则：ULID 形状按 id、其余按 title 在同案件候选内精确匹配；
 * 同名 title 取 createdAt 最早者；解析不到 → 断链（toNoteId=null，raw 留原文）。
 * 本模块不触库：候选列表由仓储按 case_id 谓词取出，跨案件隔离在调用方物理保证。
 *
 * v0.3（T1/0011，R13）：`'rich'` 加入建链口径 —— 富文本笔记按 **Markdown 投影**
 * 走与 markdown 完全相同的解析（解析规则零改动）；`'text'` 仍不建链。
 * v0.2 的 case_notes 写路径在服务层已限 `validateNoteFormat`（text|markdown），
 * 不会传入 'rich'，既有行为与 55 条双链测试零影响。
 */
export const NOTE_TITLE_MAX_CHARS = 100;
export const NOTE_CONTENT_MAX_CHARS = 200_000;
export const NOTE_LINK_TARGET_MAX_CHARS = 100;
/** 与 generateId() 的 ULID 形状一致（Crockford 大写 26 位） */
const NOTE_ID_PATTERN = /^[0-9A-Z]{26}$/;
const WIKI_LINK_PATTERN = /\[\[([^\[\]]{0,300})\]\]/g;
export function normalizeLinkTarget(raw) {
    const normalized = raw.normalize('NFC').trim();
    if (normalized.length === 0)
        return null;
    if (Array.from(normalized).length > NOTE_LINK_TARGET_MAX_CHARS)
        return null;
    return normalized;
}
/** 按正文出现顺序提取归一化目标；非法目标（空/超长）作为普通文本跳过 */
export function parseWikiLinkTargets(content) {
    const targets = [];
    for (const match of content.matchAll(WIKI_LINK_PATTERN)) {
        const normalized = normalizeLinkTarget(match[1] ?? '');
        if (normalized !== null)
            targets.push(normalized);
    }
    return targets;
}
/** 同名 title 的胜出者：createdAt 最早（并列取 id 字典序小者，保证确定性） */
function earliestByCreatedAt(candidates) {
    return candidates.reduce((best, item) => {
        if (item.createdAt.getTime() < best.createdAt.getTime())
            return item;
        if (item.createdAt.getTime() === best.createdAt.getTime()) {
            return item.id < best.id ? item : best;
        }
        return best;
    }, candidates[0]);
}
export function resolveLinkTargets(targets, candidates) {
    const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
    const titleWinners = new Map();
    for (const candidate of candidates) {
        if (candidate.title.length === 0)
            continue;
        const existing = titleWinners.get(candidate.title);
        if (!existing) {
            titleWinners.set(candidate.title, candidate);
            continue;
        }
        titleWinners.set(candidate.title, earliestByCreatedAt([existing, candidate]));
    }
    return targets.map((raw) => {
        if (NOTE_ID_PATTERN.test(raw)) {
            const byIdHit = byId.get(raw);
            return { raw, toNoteId: byIdHit ? byIdHit.id : null };
        }
        const byTitle = titleWinners.get(raw);
        return { raw, toNoteId: byTitle ? byTitle.id : null };
    });
}
export class NoteValidationError extends Error {
    field;
    constructor(field, message) {
        super(message);
        this.field = field;
        this.name = 'NoteValidationError';
    }
}
export function validateNoteTitle(title) {
    const normalized = (title ?? '').normalize('NFC').trim();
    if (Array.from(normalized).length > NOTE_TITLE_MAX_CHARS) {
        throw new NoteValidationError('title', `笔记标题不能超过 ${NOTE_TITLE_MAX_CHARS} 个字符`);
    }
    return normalized;
}
export function validateNoteContent(content) {
    const value = content ?? '';
    if (Array.from(value).length > NOTE_CONTENT_MAX_CHARS) {
        throw new NoteValidationError('content', `笔记正文不能超过 ${NOTE_CONTENT_MAX_CHARS} 个字符`);
    }
    return value;
}
export function validateNoteFormat(format) {
    const value = format ?? 'text';
    if (value !== 'text' && value !== 'markdown') {
        throw new NoteValidationError('format', '笔记格式仅支持 text 或 markdown');
    }
    return value;
}
/**
 * v0.3 写入路径的格式判定（noteService v2 用）：只接受规范富文本 'rich'。
 * 旧行 text/markdown 的升级发生在首次保存 —— 保存即以 contentJson 落 rich，
 * 不接受调用方自报 format（契约 §4.3「由服务端决定」）。
 */
export function validateRichFormat(format) {
    if (format !== 'rich') {
        throw new NoteValidationError('format', 'v0.3 富文本笔记格式必须为 rich');
    }
    return 'rich';
}
/**
 * 出链行构造（保存事务内使用）：text 笔记不建链（契约 §3.4）；
 * markdown 与 v0.3 的 rich 一视同仁，都按传入 content 解析 —— v0.3 传的是
 * Markdown 投影（`noteProjection.shared.serialize` 生成，[[ ]] 原样），
 * 因此富文本与双链/FTS 消费同一份投影，不会出现「JSON 已存、链接未更新」的中间态。
 */
export function buildNoteLinkRows(input) {
    if (input.format === 'text')
        return [];
    const resolved = resolveLinkTargets(parseWikiLinkTargets(input.content), input.candidates);
    return resolved.map((target, index) => ({
        id: input.newId(),
        caseId: input.caseId,
        fromNoteId: input.noteId,
        toNoteId: target.toNoteId,
        raw: target.raw,
        orderIndex: index,
        createdAt: input.now
    }));
}
