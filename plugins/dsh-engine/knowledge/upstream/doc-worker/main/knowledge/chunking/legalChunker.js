import { ChunkingMode, DEFAULT_CHUNKING_OPTIONS, estimateTokenCount } from './chunkTypes.js';
const ARTICLE_HEAD = /^第\s*[零〇一二两三四五六七八九十百千0-9]+\s*[条條](?:\s*之\s*[零〇一二两三四五六七八九十百千0-9]+)?/u;
const CLAUSE_PATTERNS = [
    /第[一二三四五六七八九十百零〇]+条/,
    /第\d+条/,
    /^[一二三四五六七八九十]+、/m,
    /^\d+\.\s/m,
    /^\d+、/m,
    /^[（(][一二三四五六七八九十]+[)）]/m
];
const EVIDENCE_PATTERNS = [
    /^证据\s*[一二三四五六七八九十\d]*/m,
    /^证据清单/m,
    /^附\s*[一二三四五六七八九十\d]*\s*证据/m,
    /^证据目录/m
];
const ATTACHMENT_PATTERNS = [
    /^附件\s*[一二三四五六七八九十\d]*/m,
    /^附\s*[一二三四五六七八九十\d]*\s*件/m,
    /^附\s*一\s*[：:]/m
];
const TABLE_PATTERNS = [/^[┌┬┐├┼┤└┴┘─│]/m, /^\|.*\|.*\|/m, /^\+[-=+]+\+/m];
const HEADER_KEYWORDS = [
    '诉讼请求',
    '事实与理由',
    '本院认为',
    '判决如下',
    '案件结果',
    '争议焦点',
    '法律适用',
    '合同条款',
    '违约责任',
    '争议解决',
    '附则'
];
export class LegalChunker {
    options;
    constructor(options) {
        this.options = { ...DEFAULT_CHUNKING_OPTIONS, ...options };
    }
    chunk(doc) {
        try {
            if (!doc.content?.trim())
                return this.empty('文档内容为空');
            doc = { ...doc, content: doc.content.replace(/\r\n?/gu, '\n') };
            const sections = this.analyzeStructure(doc);
            const chunks = this.options.chunkingStrategy === 'parent_child'
                ? this.createParentChildChunks(doc, sections)
                : this.createFlatChunks(doc, sections);
            const offsets = new Map();
            for (const chunk of chunks) {
                const first = chunk.sourceBlocks[0];
                const last = chunk.sourceBlocks.at(-1);
                if (!Number.isSafeInteger(first?.charStart) || !Number.isSafeInteger(last?.charEnd)) continue;
                const key = `${first.charStart}:${last.charEnd}:${Boolean(chunk.isParent)}`;
                const start = doc.content.indexOf(chunk.content, offsets.get(key) ?? first.charStart);
                if (start < 0 || start + chunk.content.length > last.charEnd) continue;
                chunk.metadata.charStart = start;
                offsets.set(key, start + chunk.content.length);
            }
            this.linkChunks(chunks.filter((c) => !c.isParent || this.options.chunkingStrategy === 'flat'));
            return this.buildResult(chunks);
        }
        catch (error) {
            return this.empty(error instanceof Error ? error.message : '分块过程发生未知错误');
        }
    }
    empty(error) {
        return {
            success: false,
            chunks: [],
            error,
            stats: {
                totalChunks: 0,
                totalTokens: 0,
                avgChunkChars: 0,
                mode: ChunkingMode.LEGAL,
                parentChunkCount: 0,
                childChunkCount: 0
            }
        };
    }
    buildResult(chunks) {
        const totalTokens = chunks.reduce((sum, c) => sum + c.tokenCount, 0);
        const avgChunkChars = chunks.length
            ? Math.round(chunks.reduce((sum, c) => sum + c.content.length, 0) / chunks.length)
            : 0;
        const parentChunkCount = chunks.filter((c) => c.isParent).length;
        return {
            success: true,
            chunks,
            stats: {
                totalChunks: chunks.length,
                totalTokens,
                avgChunkChars,
                mode: ChunkingMode.LEGAL,
                parentChunkCount,
                childChunkCount: chunks.length - parentChunkCount
            }
        };
    }
    analyzeStructure(doc) {
        let offset = 0;
        const blocks = doc.contentBlocks?.length ? doc.contentBlocks : doc.content.split('\n').map((content, index) => {
            const charStart = offset;
            offset += content.length + 1;
            return { index, type: 'line', content, charStart, charEnd: offset - 1,
                positionRef: { lineStart: index, lineEnd: index } };
        });
        let headingPath = [];
        const sections = [];
        let current = null;
        for (let i = 0; i < blocks.length; i++) {
            const source = blocks[i];
            const text = source.content.trim();
            if (!text)
                continue;
            const markdown = /^(#{1,6})\s+(.+)$/u.exec(text);
            const section = /^第[零〇一二两三四五六七八九十百千0-9]+([编篇章节])\s*(.*)$/u.exec(text);
            const headingLevel = markdown ? markdown[1].length : section
                ? ({ 编: 1, 篇: 1, 章: 1, 节: 2 })[section[1]]
                : /^本院认为[：:]?$/u.test(text) ? 1 : 0;
            if (headingLevel) headingPath = [...headingPath.slice(0, headingLevel - 1), markdown?.[2] ?? text];
            const block = { ...source, headingPath: source.headingPath ?? headingPath };
            const articleMode = doc.articleMode === true;
            const articleId = block.articleNumber ?? block.articleId ?? doc.articleId;
            const clauseNumber = articleMode
                ? (articleId && articleId !== current?.clauseNumber ? articleId
                    : articleId ? null : text.match(ARTICLE_HEAD)?.[0] ?? null)
                : ARTICLE_HEAD.exec(text)?.[0] ?? this.matchClausePattern(text);
            const type = headingLevel ? 'header' : articleMode && current && !clauseNumber ? null : clauseNumber
                ? 'clause'
                : this.matchPattern(text, EVIDENCE_PATTERNS)
                    ? 'evidence'
                    : this.matchPattern(text, ATTACHMENT_PATTERNS)
                        ? 'attachment'
                        : this.matchPattern(text, TABLE_PATTERNS)
                            ? 'table'
                            : this.isPossibleHeader(text, blocks[i + 1]?.content.trim())
                                ? 'header'
                                : null;
            if (type) {
                if (current)
                    sections.push(current);
                current = { type, content: text, clauseNumber: clauseNumber ?? undefined, blocks: [block] };
            }
            else if (current) {
                current.content += `\n${text}`;
                current.blocks.push(block);
            }
            else {
                current = { type: 'content', content: text, blocks: [block] };
            }
        }
        if (current)
            sections.push(current);
        return sections;
    }
    matchClausePattern(line) {
        for (const pattern of CLAUSE_PATTERNS) {
            const match = line.match(pattern);
            if (match)
                return match[0];
        }
        return null;
    }
    matchPattern(line, patterns) {
        return patterns.some((p) => p.test(line));
    }
    isPossibleHeader(line, nextLine) {
        if (line.length >= 50)
            return false;
        if (HEADER_KEYWORDS.some((kw) => line.includes(kw)))
            return true;
        if (line.endsWith('：') || line.endsWith(':'))
            return true;
        return Boolean(nextLine && nextLine.trim());
    }
    createFlatChunks(doc, sections) {
        const chunks = [];
        let chunkIndex = 0;
        let pending = null;
        const flushPending = () => {
            if (!pending)
                return;
            chunks.push(this.createChunk(chunkIndex++, pending.content, pending.blocks, doc, this.toChunkType(pending.type), pending.clauseNumber, pending.type === 'table'));
            pending = null;
        };
        for (const section of sections) {
            if (pending && (doc.articleMode || section.clauseNumber ||
                JSON.stringify(pending.blocks[0].headingPath) !== JSON.stringify(section.blocks[0].headingPath))) flushPending();
            const forceSingle = section.type === 'header' || !doc.articleMode && ['evidence', 'attachment', 'table'].includes(section.type);
            if (forceSingle) {
                flushPending();
                chunks.push(this.createChunk(chunkIndex++, section.content, section.blocks, doc, this.toChunkType(section.type), section.clauseNumber, section.type === 'table'));
                continue;
            }
            if (section.content.length > this.options.maxChars) {
                flushPending();
                for (const piece of this.splitText(section.content, undefined, doc.articleMode)) {
                    chunks.push(this.createChunk(chunkIndex++, piece, section.blocks, doc, this.toChunkType(section.type), section.clauseNumber));
                }
                continue;
            }
            if (!pending)
                pending = { ...section, blocks: [...section.blocks] };
            else if (pending.content.length + section.content.length + 2 <= this.options.maxChars) {
                pending.content += `\n\n${section.content}`;
                pending.blocks.push(...section.blocks);
            }
            else {
                flushPending();
                pending = { ...section, blocks: [...section.blocks] };
            }
        }
        flushPending();
        return chunks;
    }
    createParentChildChunks(doc, sections) {
        const chunks = [];
        let childIndex = 0;
        sections.forEach((section, parentIndex) => {
            const parentTempId = `parent-${parentIndex}`;
            const parent = this.createChunk(10000 + parentIndex, section.content, section.blocks, doc, this.toChunkType(section.type), section.clauseNumber, section.type === 'table');
            parent.isParent = true;
            parent.parentChunkTempId = parentTempId;
            chunks.push(parent);
            for (const piece of this.splitText(section.content, this.options.targetChildChars, doc.articleMode)) {
                const child = this.createChunk(childIndex++, piece, section.blocks, doc, this.toChunkType(section.type), section.clauseNumber, section.type === 'table');
                child.isParent = false;
                child.parentChunkTempId = parentTempId;
                chunks.push(child);
            }
        });
        return chunks;
    }
    toChunkType(type) {
        if (type === 'clause')
            return 'clause';
        if (type === 'evidence')
            return 'evidence';
        if (type === 'header')
            return 'header';
        if (type === 'attachment')
            return 'attachment';
        return 'general';
    }
    splitText(text, limit = this.options.maxChars, articleMode) {
        if (articleMode) {
            const chars = [...text];
            const pieces = [];
            for (let i = 0; i < chars.length; i += limit) pieces.push(chars.slice(i, i + limit).join(''));
            return pieces;
        }
        const sentences = this.splitIntoSentences(text);
        const result = [];
        let current = '';
        for (const sentence of sentences) {
            if (!current || current.length + sentence.length + 1 <= limit)
                current += `${current ? ' ' : ''}${sentence}`;
            else {
                result.push(current);
                current = sentence;
            }
        }
        if (current.trim())
            result.push(current);
        return result.length ? result : [text];
    }
    splitIntoSentences(text) {
        const re = /(?<!\d)\.(?!\d)|[。！？；!?;]/g;
        const result = [];
        let lastIndex = 0;
        let match;
        while ((match = re.exec(text)) !== null) {
            const sentence = text.slice(lastIndex, match.index + match[0].length).trim();
            if (sentence)
                result.push(sentence);
            lastIndex = match.index + match[0].length;
        }
        const remaining = text.slice(lastIndex).trim();
        if (remaining)
            result.push(remaining);
        return result.length ? result : [text];
    }
    createChunk(chunkIndex, content, blocks, doc, chunkType = 'general', clauseNumber, isTable = false) {
        const metadata = {
            sourceFileName: doc.sourceFileName,
            chunkType: chunkType === 'clause' ? 'legal_clause' : isTable ? 'table' : chunkType,
            isHeader: chunkType === 'header',
            isEvidence: chunkType === 'evidence',
            isTable,
            sourceBlockIndices: blocks.map((b) => b.index),
            clauseNumber,
            headingPath: blocks[0]?.headingPath,
            articleNumber: clauseNumber?.match(ARTICLE_HEAD)?.[0] ?? null,
            ...(doc.articleMode ? { articleId: clauseNumber ?? null, authority: doc.authority ?? null } : {})
        };
        return {
            chunkIndex,
            content: content.trim(),
            chunkType: metadata.chunkType,
            tokenCount: estimateTokenCount(content.trim()),
            metadata,
            sourceBlocks: blocks
        };
    }
    linkChunks(chunks) {
        for (let i = 0; i < chunks.length; i++) {
            if (i > 0)
                chunks[i].prevChunkIndex = chunks[i - 1].chunkIndex;
            if (i < chunks.length - 1)
                chunks[i].nextChunkIndex = chunks[i + 1].chunkIndex;
        }
    }
}
export function createLegalChunker(options) {
    return new LegalChunker(options);
}
