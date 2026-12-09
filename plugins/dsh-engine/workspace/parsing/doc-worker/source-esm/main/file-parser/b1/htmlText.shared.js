/**
 * HTML 文本抽取（纯函数，零 DOM 依赖）：HTML 本地文件与 EPUB XHTML 章节共用。
 *
 * 口径：
 * - 只剔除脚本/样式/内嵌页/模板/注释，不删 header/footer/nav（本地文档可能是文书正文）；
 * - 标题优先 `<title>`，退化 `og:title`；正文按块级闭合标签与 `<br>` 切行；
 * - 每个非空行生成一个 line 锚点；heading 额外记录级别与行号，便于引用定位；
 * - 实体解码后折叠行内空白，丢弃空行；超过字符上限截断并标记。
 */
const NAMED_ENTITIES = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    ndash: '–',
    mdash: '—',
    hellip: '…',
    copy: '©',
    reg: '®',
    ldquo: '“',
    rdquo: '”',
    lsquo: '‘',
    rsquo: '’',
    middot: '·',
    bull: '•',
    deg: '°',
    plusmn: '±',
    times: '×',
    divide: '÷',
    laquo: '«',
    raquo: '»',
    ensp: ' ',
    emsp: ' ',
    thinsp: ' ',
    zwnj: '',
    zwj: ''
};
/** 解码 HTML/XML 实体（命名实体白名单 + 十进制/十六进制码点） */
export function decodeHtmlEntities(text) {
    return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);/g, (whole, body) => {
        if (body.startsWith('#x') || body.startsWith('#X')) {
            const code = Number.parseInt(body.slice(2), 16);
            return Number.isFinite(code) ? safeFromCodePoint(code) : whole;
        }
        if (body.startsWith('#')) {
            const code = Number.parseInt(body.slice(1), 10);
            return Number.isFinite(code) ? safeFromCodePoint(code) : whole;
        }
        return NAMED_ENTITIES[body] ?? whole;
    });
}
function safeFromCodePoint(code) {
    if (!Number.isInteger(code) || code < 0 || code > 0x10ffff)
        return '';
    try {
        return String.fromCodePoint(code);
    }
    catch {
        return '';
    }
}
/** 折叠空白（含换行/制表/不换行空格）并 trim */
export function collapseWhitespace(text) {
    return text.replace(/[\s\u00a0]+/g, ' ').trim();
}
/** 从 HTML 源串提取标题（不依赖 DOM） */
export function extractHtmlTitle(html) {
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const rawTitle = titleMatch?.[1] ?? '';
    if (rawTitle.trim())
        return collapseWhitespace(decodeHtmlEntities(rawTitle)).slice(0, 200);
    const ogMatch = html.match(/<meta[^>]*property\s*=\s*["']og:title["'][^>]*>/i);
    const ogContent = ogMatch?.[0]?.match(/content\s*=\s*["']([^"']*)["']/i)?.[1] ?? '';
    return collapseWhitespace(decodeHtmlEntities(ogContent)).slice(0, 200);
}
/**
 * 提取 HTML 正文行与标题。
 *
 * @param html 原始 HTML/XHTML 源串
 * @param maxChars 正文字符上限（超出截断）
 */
export function extractHtmlText(html, maxChars) {
    const title = extractHtmlTitle(html);
    const cleaned = html
        .replace(/<!doctype[\s\S]*?>/gi, ' ')
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<template[\s\S]*?<\/template>/gi, ' ')
        .replace(/<iframe[\s\S]*?<\/iframe>/gi, ' ')
        .replace(/<head[\s\S]*?<\/head>/gi, ' ');
    const headings = [];
    const headingPattern = /<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi;
    let headingMatch;
    while ((headingMatch = headingPattern.exec(cleaned)) !== null) {
        const level = Number.parseInt(headingMatch[1].slice(1), 10);
        const text = collapseWhitespace(decodeHtmlEntities(headingMatch[2].replace(/<[^>]*>/g, ' ')));
        if (text)
            headings.push({ level, text });
    }
    const withBreaks = cleaned
        .replace(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, __, inner) => `\n${inner}\n`)
        .replace(/<\/(td|th)>/gi, '\t')
        .replace(/<\/(p|div|li|tr|blockquote|pre|section|article|table|ul|ol|dl|dd|dt|figure|figcaption)>/gi, '\n')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<hr\b[^>]*\/?>/gi, '\n');
    const plain = decodeHtmlEntities(withBreaks.replace(/<\/?[a-zA-Z][^>]*>/g, ' '));
    const lines = [];
    let total = 0;
    let truncated = false;
    for (const rawLine of plain.split('\n')) {
        const line = collapseWhitespace(rawLine);
        if (!line)
            continue;
        const separator = lines.length > 0 ? 1 : 0;
        if (total + separator + line.length > maxChars) {
            const budget = Math.max(0, maxChars - total - separator);
            if (budget > 0)
                lines.push(line.slice(0, budget));
            truncated = true;
            break;
        }
        lines.push(line);
        total += separator + line.length;
    }
    let headingCursor = 0;
    const mappedHeadings = headings.map((heading) => {
        const lineNumber = findLineNumber(lines, heading.text, headingCursor);
        if (lineNumber !== null)
            headingCursor = lineNumber;
        return { ...heading, lineNumber };
    });
    return { title, lines, headings: mappedHeadings, truncated };
}
function findLineNumber(lines, text, fromIndex) {
    for (let index = fromIndex; index < lines.length; index += 1) {
        if (lines[index] === text)
            return index + 1;
    }
    return null;
}
