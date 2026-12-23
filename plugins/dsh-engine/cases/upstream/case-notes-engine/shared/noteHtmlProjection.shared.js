/**
 * v0.3 笔记导出 HTML 投影序列化器（笔记导出 Markdown/PDF 功能，2026-10-29）
 *
 * 与 `noteProjection.shared.ts`（Markdown 投影）同一形状口径、同一套铁律：
 * 单一实现、纯函数、零依赖，只认保存事务放行的最小富文本形状；
 * 形状非法即抛 NoteProjectionError（不静默丢内容）。
 *
 * 差异：输出为**已转义的正文 HTML 片段**（不含文档壳），供导出 PDF 的
 * 隐藏窗口渲染页直接拼壳；文本一律过 escapeHtml，`[[ ]]` 原样保留不转义。
 *
 * 支持的形状（与 noteProjection.shared 逐项一致）：
 * 节点 doc / paragraph / heading(1-6) / blockquote / bulletList / orderedList /
 * listItem / codeBlock / hardBreak / text；
 * 标记 bold / italic / strike / code / link(href)。
 */
import { NoteProjectionError, NOTE_CONTENT_JSON_MAX_CHARS } from './noteProjection.shared.js';
/** 嵌套深度上限：与 noteProjection.shared 同值（防构造深 JSON 打爆递归） */
const MAX_DEPTH = 64;
const INLINE_TYPES = new Set(['text', 'hardBreak']);
const MARK_TYPES = new Set(['bold', 'italic', 'strike', 'code', 'link']);
/** HTML 实体转义（正文/标题唯一入口，防内容注入进打印页） */
export function escapeNoteHtml(text) {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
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
/** 行内序列化：code 最内层（与 markdown 投影同层级），随后 bold/italic/strike/link */
function serializeMarked(escaped, marks) {
    let out = escaped;
    if (marks.some((m) => m.type === 'code'))
        out = `<code>${out}</code>`;
    if (marks.some((m) => m.type === 'bold'))
        out = `<strong>${out}</strong>`;
    if (marks.some((m) => m.type === 'italic'))
        out = `<em>${out}</em>`;
    if (marks.some((m) => m.type === 'strike'))
        out = `<del>${out}</del>`;
    const link = marks.find((m) => m.type === 'link');
    if (link) {
        const href = link.attrs?.href;
        if (typeof href !== 'string' || href.length === 0)
            throw badShape('link 标记缺少 href');
        if (/[\s()]/.test(href))
            throw badShape('link href 含非法字符');
        out = `<a href="${escapeNoteHtml(href)}">${out}</a>`;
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
            out += '<br>';
            continue;
        }
        if (node.type !== 'text')
            throw badShape(`行内位置出现块节点 ${node.type}`);
        if (typeof node.text !== 'string')
            throw badShape(`${at}.text 不是字符串`);
        out += serializeMarked(escapeNoteHtml(node.text), marksOf(node, at));
    }
    return out;
}
function serializeBlock(node, depth) {
    if (depth > MAX_DEPTH)
        throw badShape('嵌套过深');
    if (typeof node.type !== 'string')
        throw badShape('节点缺少 type');
    switch (node.type) {
        case 'paragraph':
            return `<p>${serializeInline(childrenOf(node, 'paragraph'), 'paragraph.content', depth + 1)}</p>`;
        case 'heading': {
            const attrs = (node.attrs ?? {});
            const level = attrs.level === undefined ? 1 : Number(attrs.level);
            if (!Number.isInteger(level) || level < 1 || level > 6) {
                throw badShape(`heading level 非法 ${String(attrs.level)}`);
            }
            const text = serializeInline(childrenOf(node, 'heading'), 'heading.content', depth + 1);
            return `<h${level}>${text}</h${level}>`;
        }
        case 'blockquote': {
            const inner = childrenOf(node, 'blockquote')
                .map((child) => serializeBlock(child, depth + 1))
                .join('');
            return `<blockquote>${inner}</blockquote>`;
        }
        case 'bulletList':
        case 'orderedList': {
            const tag = node.type === 'orderedList' ? 'ol' : 'ul';
            const items = childrenOf(node, node.type);
            for (const item of items) {
                if (item.type !== 'listItem')
                    throw badShape(`${node.type} 的子节点必须是 listItem`);
            }
            const body = items
                .map((item) => `<li>${childrenOf(item, 'listItem')
                .map((c) => serializeBlock(c, depth + 1))
                .join('')}</li>`)
                .join('');
            return `<${tag}>${body}</${tag}>`;
        }
        case 'listItem': {
            // 直接收到 listItem 以外位置（如 doc 下）也按内容拍平，与 markdown 投影同宽容度
            return childrenOf(node, 'listItem')
                .map((child) => serializeBlock(child, depth + 1))
                .join('');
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
            return `<pre><code>${escapeNoteHtml(collect(childrenOf(node, 'codeBlock')))}</code></pre>`;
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
 * contentJson（ProseMirror doc JSON 字符串）→ 正文 HTML 片段（不含文档壳）。
 * 非法 JSON/形状/超限抛 NoteProjectionError；调用方（导出服务）原样透传用户文案。
 */
export function serializeNoteHtml(contentJson) {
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
    if (blocks.length === 0)
        return '';
    return blocks.map((block) => serializeBlock(block, 1)).join('');
}
/**
 * 旧行（text 格式，无 contentJson）→ 正文 HTML：按空行切段落、段内换行转 <br>，
 * 全文转义。与 legacyTextToJson 的「段落切分」口径一致（契约 §4.4）。
 */
export function legacyTextToHtml(text) {
    const normalized = text.replace(/\r\n/g, '\n');
    if (normalized.trim().length === 0)
        return '';
    return normalized
        .split(/\n{2,}/)
        .filter((part) => part.length > 0)
        .map((part) => `<p>${escapeNoteHtml(part).split('\n').join('<br>')}</p>`)
        .join('');
}
