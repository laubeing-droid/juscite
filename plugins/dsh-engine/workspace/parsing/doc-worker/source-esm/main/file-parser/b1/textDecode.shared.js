/**
 * B1 文本解码（纯函数）：BOM → 显式 charset → UTF-8 严格解码 → GB18030 回退。
 *
 * 本地导入文件没有 HTTP 响应头，编码只能靠 BOM / HTML meta / 内容探测：
 * - 先认 BOM（UTF-8 / UTF-16LE / UTF-16BE），认到就按 BOM 解码并剥掉 BOM；
 * - 有 charset 提示（HTML meta）时优先按提示解码；
 * - 无提示时先做 UTF-8 严格解码（`fatal: true`），失败再回退 GB18030（兼容 gb2312/gbk）；
 * - 回退成功会标记 `fallbackUsed`，由调用方追加 ENCODING_FALLBACK 警告。
 *
 * 不引入 iconv-lite：Node/Electron 自带 ICU 的 TextDecoder 已覆盖 gb18030。
 */
/** 把常见别名归一为 TextDecoder 支持的标签 */
export function normalizeCharset(charset) {
    const value = charset.trim().toLowerCase();
    if (value === 'utf8' || value === 'utf-8' || value === 'unicode-1-1-utf-8')
        return 'utf-8';
    if (value === 'gbk' || value === 'gb2312' || value === 'gb18030' || value === 'x-gbk') {
        return 'gb18030';
    }
    return value;
}
function decodeWith(label, bytes) {
    try {
        return new TextDecoder(label).decode(bytes);
    }
    catch {
        return null;
    }
}
function decodeStrictUtf8(bytes) {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }
    catch {
        return null;
    }
}
/**
 * 解码字节流。
 *
 * @param buffer 原始字节
 * @param charsetHint 显式编码提示（HTML meta / XML 声明）；可为空
 */
export function decodeTextBuffer(buffer, charsetHint) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    // 1. BOM 优先
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
        const text = decodeWith('utf-8', bytes.subarray(3)) ?? '';
        return { text, encoding: 'utf-8', fallbackUsed: false };
    }
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        const text = decodeWith('utf-16le', bytes.subarray(2)) ?? '';
        return { text, encoding: 'utf-16le', fallbackUsed: false };
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        const text = decodeWith('utf-16be', bytes.subarray(2)) ?? '';
        return { text, encoding: 'utf-16be', fallbackUsed: false };
    }
    // 2. 显式 charset 提示
    const hinted = charsetHint ? normalizeCharset(charsetHint) : '';
    if (hinted && hinted !== 'utf-8') {
        const text = decodeWith(hinted, bytes);
        if (text !== null)
            return { text, encoding: hinted, fallbackUsed: false };
    }
    // 3. UTF-8 严格解码 → GB18030 回退
    const utf8 = decodeStrictUtf8(bytes);
    if (utf8 !== null)
        return { text: utf8, encoding: 'utf-8', fallbackUsed: false };
    const gb = decodeWith('gb18030', bytes);
    if (gb !== null)
        return { text: gb, encoding: 'gb18030', fallbackUsed: true };
    // 4. 最后的兜底：非严格 UTF-8（替换非法字节而不是抛错）
    return { text: new TextDecoder('utf-8').decode(bytes), encoding: 'utf-8', fallbackUsed: true };
}
/** 从 HTML 头部（前 4KB）读取 meta charset 提示 */
export function detectHtmlCharset(buffer) {
    const head = new TextDecoder('latin1').decode(buffer.subarray(0, Math.min(buffer.length, 4096)));
    const meta = head.match(/<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i);
    return meta?.[1] ?? null;
}
/** 从 XML 声明读取编码（`<?xml version="1.0" encoding="UTF-8"?>`） */
export function detectXmlCharset(textHead) {
    const declaration = textHead.match(/<\?xml[^>]*encoding\s*=\s*["']([\w-]+)["']/i);
    return declaration?.[1] ?? null;
}
