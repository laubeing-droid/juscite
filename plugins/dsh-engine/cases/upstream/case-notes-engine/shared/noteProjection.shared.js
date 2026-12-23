/**
 * v0.3 笔记 Markdown 投影序列化器（T1；技术文档 §3.1.1 / R13 / GX seq=830 六点）。
 *
 * 单一实现、纯函数、零依赖（主进程保存事务与渲染层契约回归共用；契约 §9-2
 * 「形状校验 = 主进程 zod + shared 纯函数单一实现」中的纯函数侧）。
 *
 * 铁律：
 * 1. `[[` `]]` **原样输出、不转义** —— 双链/FTS/知识库导入全吃投影，
 *    序列化器一改写引用语法，链接就静默漂移（F7 根治点）；
 * 2. 投影是派生值不是第二真源：写路径只收 contentJson，content 由本模块生成；
 * 3. 形状非法即抛错（BAD_REQUEST 口径），不静默丢内容 —— 丢一段正文比拒收更伤用户。
 *
 * 支持的最小富文本节点/标记（超出即视为非法形状，T3 schema 若有增减先报再改）：
 * 节点 doc / paragraph / heading(1-6) / blockquote / bulletList / orderedList /
 * listItem / codeBlock / hardBreak / text；
 * 标记 bold / italic / strike / code / link(href)。
 */
/** 投影（Markdown）字符上限：真源口径（GX seq=882 第 2 点），与 noteLinks.shared 的 NOTE_CONTENT_MAX_CHARS 同值 */
export const NOTE_PROJECTION_MAX_CHARS = 200_000;
/** contentJson 字符上限：由投影上限反推（ProseMirror JSON 开销 ≈ 2x，contract-1 §0 写死值） */
export const NOTE_CONTENT_JSON_MAX_CHARS = 400_000;
/** 嵌套深度上限：防构造深 JSON 打爆递归（合法富文本远达不到） */
const MAX_DEPTH = 64;
/**
 * message 恒为 GP 文案终版逐字（`v0.3-笔记重构-用户可见文案终版-GP-20261029.md` §2），
 * 形状细节只进 `detail`（cause 只进日志，不外泄给用户，GX 974 noteErrorMessage 口径）。
 */
export const NOTE_PROJECTION_USER_MESSAGES = {
    invalid_json: '笔记内容格式不正确，这次没有保存。你的文字还留在本机，可以再试一次。',
    invalid_shape: '笔记内容格式不正确，这次没有保存。你的文字还留在本机，可以再试一次。',
    too_large: '这篇笔记太长了，最多约 20 万字。请拆成几篇再保存。'
};
export class NoteProjectionError extends Error {
    code;
    detail;
    constructor(code, detail) {
        super(NOTE_PROJECTION_USER_MESSAGES[code]);
        this.code = code;
        this.detail = detail;
        this.name = 'NoteProjectionError';
    }
}
const INLINE_TYPES = new Set(['text', 'hardBreak']);
const MARK_TYPES = new Set(['bold', 'italic', 'strike', 'code', 'link']);
function badShape(detail) {
    return new NoteProjectionError('invalid_shape', detail);
}
function asNode(value, where) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw badShape(`${where} 不是对象节点`);
    }
    return value;
}
function childrenOf(node, where) {
    if (node.content === undefined || node.content === null)
        return [];
    if (!Array.isArray(node.content))
        throw badShape(`${where}.content 不是数组`);
    return node.content.map((child, i) => asNode(child, `${where}.content[${i}]`));
}
function marksOf(node, where) {
    if (node.marks === undefined || node.marks === null)
        return [];
    if (!Array.isArray(node.marks))
        throw badShape(`${where}.marks 不是数组`);
    return node.marks.map((value, i) => {
        const mark = asNode(value, `${where}.marks[${i}]`);
        if (typeof mark.type !== 'string' || !MARK_TYPES.has(mark.type)) {
            throw badShape(`未知标记 ${String(mark.type)}`);
        }
        return { type: mark.type, attrs: (mark.attrs ?? null) };
    });
}
/**
 * 行内序列化：code 最内层（保护 [[ ]] 与其余标记字面），随后 bold/italic/strike/link。
 * link 投影为 `[文字](href)` —— 不影响 [[ ]] 解析（引用整体在文字里）。
 */
function serializeMarked(plain, marks) {
    let out = plain;
    if (marks.some((m) => m.type === 'code')) {
        const ticks = out.includes('``') ? '``' : '`';
        const pad = out.startsWith('`') || out.endsWith('`') ? ' ' : '';
        out = `${ticks}${pad}${out}${pad}${ticks}`;
    }
    if (marks.some((m) => m.type === 'bold'))
        out = `**${out}**`;
    if (marks.some((m) => m.type === 'italic'))
        out = `*${out}*`;
    if (marks.some((m) => m.type === 'strike'))
        out = `~~${out}~~`;
    const link = marks.find((m) => m.type === 'link');
    if (link) {
        const href = link.attrs?.href;
        if (typeof href !== 'string' || href.length === 0)
            throw badShape('link 标记缺少 href');
        if (/[\s()]/.test(href))
            throw badShape('link href 含非法字符');
        out = `[${out}](${href})`;
    }
    return out;
}
function serializeInline(nodes, where, depth) {
    let out = '';
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const at = `${where}[${i}]`;
        if (typeof node.type !== 'string')
            throw badShape(`${at} 缺少 type`);
        if (node.type === 'hardBreak') {
            if (depth > MAX_DEPTH)
                throw badShape('嵌套过深');
            out += '  \n';
            continue;
        }
        if (node.type !== 'text')
            throw badShape(`行内位置出现块节点 ${node.type}`);
        if (typeof node.text !== 'string')
            throw badShape(`${at}.text 不是字符串`);
        // 唯一不做的事：不碰 [[ ]]，不做任何反斜杠转义（铁律 1）
        out += serializeMarked(node.text, marksOf(node, at));
    }
    return out;
}
function serializeBlock(node, depth, listOrdinal) {
    if (depth > MAX_DEPTH)
        throw badShape('嵌套过深');
    if (typeof node.type !== 'string')
        throw badShape('节点缺少 type');
    switch (node.type) {
        case 'paragraph':
            return serializeInline(childrenOf(node, 'paragraph'), 'paragraph.content', depth + 1);
        case 'heading': {
            const attrs = (node.attrs ?? {});
            const level = attrs.level === undefined ? 1 : Number(attrs.level);
            if (!Number.isInteger(level) || level < 1 || level > 6)
                throw badShape(`heading level 非法 ${String(attrs.level)}`);
            const text = serializeInline(childrenOf(node, 'heading'), 'heading.content', depth + 1);
            return `${'#'.repeat(level)} ${text}`;
        }
        case 'blockquote': {
            const inner = childrenOf(node, 'blockquote')
                .map((child) => serializeBlock(child, depth + 1, null))
                .join('\n\n');
            return inner
                .split('\n')
                .map((line) => (line.length > 0 ? `> ${line}` : '>'))
                .join('\n');
        }
        case 'bulletList':
        case 'orderedList': {
            const items = childrenOf(node, node.type);
            for (const item of items) {
                if (item.type !== 'listItem')
                    throw badShape(`${node.type} 的子节点必须是 listItem`);
            }
            return items
                .map((item, i) => {
                const body = childrenOf(item, 'listItem')
                    .map((child) => serializeBlock(child, depth + 1, node.type === 'orderedList' ? i + 1 : null))
                    .join('\n');
                const bullet = node.type === 'orderedList' ? `${i + 1}. ` : '- ';
                return `${bullet}${body.split('\n').join('\n')}`;
            })
                .join('\n');
        }
        case 'listItem': {
            // 直接收到 listItem 以外位置（如 doc 下）也按内容拍平，保持可读
            const body = childrenOf(node, 'listItem')
                .map((child) => serializeBlock(child, depth + 1, listOrdinal))
                .join('\n\n');
            return body;
        }
        case 'codeBlock': {
            // ProseMirror codeBlock 文本在子 text 节点（不套标记）
            const collect = (nodes) => nodes
                .map((n) => {
                if (n.type === 'text')
                    return typeof n.text === 'string' ? n.text : '';
                return collect(childrenOf(n, 'codeBlock'));
            })
                .join('');
            const body = collect(childrenOf(node, 'codeBlock'));
            const fence = body.includes('```') ? '````' : '```';
            return `${fence}\n${body}\n${fence}`;
        }
        default:
            if (INLINE_TYPES.has(node.type))
                throw badShape(`行内节点 ${node.type} 出现在块位置`);
            if (node.type === 'doc')
                throw badShape('doc 只能作为根节点');
            throw badShape(`未知节点类型 ${node.type}`);
    }
}
/**
 * contentJson（ProseMirror doc JSON 字符串）→ Markdown 投影。
 * 非法 JSON/形状/超限抛 NoteProjectionError；调用方（主进程保存事务）映射 BAD_REQUEST。
 */
export function serializeNoteProjection(contentJson) {
    if (contentJson.length > NOTE_CONTENT_JSON_MAX_CHARS) {
        throw new NoteProjectionError('too_large', `contentJson ${contentJson.length} > ${NOTE_CONTENT_JSON_MAX_CHARS}`);
    }
    let root;
    try {
        root = JSON.parse(contentJson);
    }
    catch {
        throw new NoteProjectionError('invalid_json', 'contentJson 不是合法 JSON');
    }
    const doc = asNode(root, 'doc');
    if (doc.type !== 'doc')
        throw badShape('根节点必须是 doc');
    const blocks = childrenOf(doc, 'doc');
    if (blocks.length === 0) {
        // 空 doc 合法：投影空串（新建未输入的笔记）
        return '';
    }
    const projection = blocks
        .map((block) => serializeBlock(block, 1, null))
        .join('\n\n')
        .trimEnd();
    if (Array.from(projection).length > NOTE_PROJECTION_MAX_CHARS) {
        throw new NoteProjectionError('too_large', `投影 ${Array.from(projection).length} > ${NOTE_PROJECTION_MAX_CHARS}`);
    }
    return projection;
}
/**
 * 旧行升级辅助（契约 §4.4：旧 text/markdown 首次富文本保存由**渲染层按段落切分**
 * 转成 doc JSON；本函数固化「段落切分」口径，保证前端/后端/夹具三处同一实现）。
 * 空串 → 单空段落（doc 至少一个 paragraph 才可编辑）。
 */
export function legacyTextToJson(text) {
    const normalized = text.replace(/\r\n/g, '\n');
    const paragraphs = normalized.length === 0 ? [''] : normalized.split(/\n{2,}/);
    const content = paragraphs.map((p) => JSON.stringify({
        type: 'paragraph',
        content: p.length > 0 ? [{ type: 'text', text: p }] : undefined
    }));
    return `{"type":"doc","content":[${content.join(',')}]}`;
}
