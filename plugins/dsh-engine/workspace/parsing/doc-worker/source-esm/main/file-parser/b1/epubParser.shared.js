// P02-W17 · doc-worker文档worker-Node接线实证 source-esm/main/file-parser/b1/epubParser.shared.js · 仅把 ESM 裸导入指向随包 vendor 原件。
/**
 * EPUB 解析（纯函数）：container.xml → OPF manifest/spine → 按 spine 顺序抽取章节正文。
 *
 * 口径（B1 验收 4）：
 * - 只读本地 ZIP，不申请 DRM 密钥；检测到正文被加密（encryption.xml 指向 xhtml/html）→ DRM_PROTECTED；
 * - ZIP 路径做穿越校验（拒绝绝对路径与 `..` 越界），防止恶意 EPUB 读取包外文件；
 * - 章节按 spine 顺序输出：chapter/heading 块 + 章内 line 块，anchor.chapterIndex 为 1 基；
 * - 章节标题优先首个 h1-h6，退化 `<title>`，再退化「第 N 章」；
 * - 空章节跳过并追加 SKIPPED_ITEM；全篇无正文 → EMPTY_CONTENT。
 */
import AdmZip from '../../../../../../vendor/doc-worker-worker/adm-zip/adm-zip.js';
import { DOMParser } from '../../../../../../vendor/doc-worker-worker/@xmldom/xmldom/lib/index.js';
import { B1DocumentBuilder, B1ParseError, B1_DEFAULT_MAX_CHARS } from './types.shared.js';
import { decodeTextBuffer, detectXmlCharset, normalizeCharset } from './textDecode.shared.js';
import { extractHtmlText, collapseWhitespace } from './htmlText.shared.js';
import { assertArchiveBudget } from './zipBudget.shared.js';
export const EPUB_MIME_TYPE = 'application/epub+zip';
/** 解析 ZIP 内相对路径；越界/绝对路径/协议 URL 返回 null */
export function resolveZipPath(baseDir, href) {
    const withoutFragment = href.split('#')[0]?.split('?')[0] ?? '';
    if (!withoutFragment)
        return null;
    if (withoutFragment.startsWith('/'))
        return null;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(withoutFragment))
        return null;
    let decoded = withoutFragment;
    try {
        decoded = decodeURIComponent(withoutFragment);
    }
    catch {
        // 保留原串：非法百分号编码按字面处理
    }
    const parts = baseDir ? baseDir.split('/').filter(Boolean) : [];
    for (const segment of decoded.split('/')) {
        if (!segment || segment === '.')
            continue;
        if (segment === '..') {
            if (parts.length === 0)
                return null;
            parts.pop();
            continue;
        }
        parts.push(segment);
    }
    return parts.length > 0 ? parts.join('/') : null;
}
function assertSafeEntryNames(zip, fileName) {
    for (const entry of zip.getEntries()) {
        const name = entry.entryName.replace(/\\/g, '/');
        const segments = name.split('/');
        if (name.startsWith('/') || segments.includes('..')) {
            throw new B1ParseError('UNSAFE_ARCHIVE_PATH', `EPUB 包含不安全路径: ${name}`, fileName);
        }
    }
}
function readEntryText(zip, name) {
    const entry = zip.getEntry(name);
    if (!entry || entry.isDirectory)
        return null;
    try {
        return entry.getData().toString('utf8');
    }
    catch {
        return null;
    }
}
function hasEncryptedContentDocument(zip) {
    const encryption = readEntryText(zip, 'META-INF/encryption.xml');
    if (!encryption)
        return false;
    const references = Array.from(encryption.matchAll(/<CipherReference[^>]*URI="([^"]+)"/gi)).map((match) => match[1]);
    return references.some((uri) => /\.x?html?(\b|$)/i.test(uri.split('?')[0] ?? ''));
}
function parseContainerRootPath(containerXml) {
    const match = containerXml.match(/<rootfile[^>]*full-path\s*=\s*["']([^"']+)["']/i);
    return match?.[1] ?? null;
}
function parseOpf(opfXml) {
    const doc = new DOMParser().parseFromString(opfXml, 'application/xml');
    if (!doc || !doc.documentElement) {
        throw new Error('OPF 解析失败');
    }
    const items = new Map();
    const itemNodes = doc.getElementsByTagName('item');
    for (let index = 0; index < itemNodes.length; index += 1) {
        const node = itemNodes[index];
        const id = node.getAttribute('id') ?? '';
        const href = node.getAttribute('href') ?? '';
        if (!id || !href)
            continue;
        items.set(id, {
            id,
            href,
            mediaType: node.getAttribute('media-type') ?? '',
            properties: node.getAttribute('properties') ?? ''
        });
    }
    const spine = [];
    const itemRefs = doc.getElementsByTagName('itemref');
    for (let index = 0; index < itemRefs.length; index += 1) {
        const idref = itemRefs[index].getAttribute('idref');
        if (idref)
            spine.push(idref);
    }
    const readText = (tagNames) => {
        for (const tagName of tagNames) {
            const nodes = doc.getElementsByTagName(tagName);
            if (nodes.length > 0) {
                const text = collapseWhitespace(nodes[0].textContent ?? '');
                if (text)
                    return text;
            }
        }
        return '';
    };
    return {
        items,
        spine,
        title: readText(['dc:title', 'title']),
        creator: readText(['dc:creator', 'creator']),
        language: readText(['dc:language', 'language'])
    };
}
export function parseEpubBuffer(buffer, fileName = '', maxChars = B1_DEFAULT_MAX_CHARS) {
    if (buffer.length === 0) {
        throw new B1ParseError('EMPTY_FILE', 'EPUB 文件为空', fileName);
    }
    let zip;
    try {
        zip = new AdmZip(buffer);
    }
    catch {
        throw new B1ParseError('CORRUPTED_FILE', 'EPUB 文件损坏或不是有效的 ZIP 包', fileName);
    }
    assertSafeEntryNames(zip, fileName);
    assertArchiveBudget(zip.getEntries(), fileName);
    if (hasEncryptedContentDocument(zip)) {
        throw new B1ParseError('DRM_PROTECTED', 'EPUB 正文受 DRM 保护，无法解析', fileName);
    }
    const containerXml = readEntryText(zip, 'META-INF/container.xml');
    if (!containerXml) {
        throw new B1ParseError('MALFORMED_FILE', 'EPUB 缺少 META-INF/container.xml', fileName);
    }
    const rootPath = parseContainerRootPath(containerXml);
    if (!rootPath) {
        throw new B1ParseError('MALFORMED_FILE', 'EPUB container.xml 缺少 rootfile', fileName);
    }
    const opfXml = readEntryText(zip, rootPath);
    if (!opfXml) {
        throw new B1ParseError('MALFORMED_FILE', `EPUB 缺少 OPF 文件: ${rootPath}`, fileName);
    }
    let opf;
    try {
        opf = parseOpf(opfXml);
    }
    catch {
        throw new B1ParseError('MALFORMED_FILE', 'EPUB OPF 内容无法解析', fileName);
    }
    const opfDir = rootPath.includes('/') ? rootPath.slice(0, rootPath.lastIndexOf('/')) : '';
    const title = opf.title || stripFileExtension(fileName);
    const builder = new B1DocumentBuilder('epub', EPUB_MIME_TYPE, maxChars);
    let chapterCount = 0;
    let processedSpine = 0;
    for (const idref of opf.spine) {
        const item = opf.items.get(idref);
        processedSpine += 1;
        if (!item || !/xhtml|html/i.test(item.mediaType)) {
            builder.addWarning('SKIPPED_ITEM', `spine 项 ${idref} 不是可解析的 XHTML，已跳过`);
            continue;
        }
        const entryPath = resolveZipPath(opfDir, item.href);
        if (!entryPath) {
            builder.addWarning('SKIPPED_ITEM', `spine 项 ${idref} 的路径不安全，已跳过`);
            continue;
        }
        const raw = zip.getEntry(entryPath)?.getData();
        if (!raw) {
            builder.addWarning('SKIPPED_ITEM', `spine 项 ${idref} 的文件不存在，已跳过`);
            continue;
        }
        const head = new TextDecoder('latin1').decode(raw.subarray(0, Math.min(raw.length, 512)));
        const xmlCharset = detectXmlCharset(head);
        const decoded = decodeTextBuffer(raw, xmlCharset ? normalizeCharset(xmlCharset) : null);
        const extracted = extractHtmlText(decoded.text, maxChars);
        if (extracted.lines.length === 0) {
            builder.addWarning('SKIPPED_ITEM', `章节 ${item.href} 没有可读正文，已跳过`);
            continue;
        }
        chapterCount += 1;
        const firstHeading = extracted.headings.find((heading) => heading.text.length > 0);
        const chapterTitle = firstHeading?.text || extracted.title || `第 ${chapterCount} 章`;
        const chapterIndex = chapterCount;
        let keepGoing = builder.addBlock('heading', chapterTitle, {
            chapterIndex,
            headingLevel: firstHeading?.level ?? 1,
            lineStart: 1,
            lineEnd: 1
        });
        if (!keepGoing)
            break;
        const headingLevels = new Map();
        for (const heading of extracted.headings) {
            if (heading.lineNumber !== null)
                headingLevels.set(heading.lineNumber, heading.level);
        }
        for (let index = 0; index < extracted.lines.length; index += 1) {
            const lineNumber = index + 1;
            const lineText = extracted.lines[index];
            if (lineNumber === firstHeading?.lineNumber)
                continue;
            const level = headingLevels.get(lineNumber);
            keepGoing = builder.addBlock(level ? 'heading' : 'line', lineText, {
                chapterIndex,
                lineStart: lineNumber,
                lineEnd: lineNumber,
                ...(level ? { headingLevel: level } : {})
            });
            if (!keepGoing)
                break;
        }
        if (!keepGoing)
            break;
    }
    if (chapterCount === 0 || builder.contentLength === 0) {
        throw new B1ParseError('EMPTY_CONTENT', 'EPUB 没有可导入的章节正文', fileName);
    }
    return builder.build({
        title,
        creator: opf.creator,
        language: opf.language,
        chapterCount,
        spineCount: processedSpine
    });
}
function stripFileExtension(fileName) {
    const slash = Math.max(fileName.lastIndexOf('/'), fileName.lastIndexOf('\\'));
    const base = slash >= 0 ? fileName.slice(slash + 1) : fileName;
    return base.replace(/\.[^.]+$/, '');
}
