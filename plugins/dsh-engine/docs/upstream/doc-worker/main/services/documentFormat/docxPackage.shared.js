/**
 * OOXML 后处理内核（Story fmt-1-2；AD-3）
 *
 * 解包 + 部件 XML 读写五函数 + 1.3 复用的序列化出口。所有 IO（readFileSync /
 * writeFileSync）只在 documentFormatService.ts；本模块纯内存操作（Buffer 进出）。
 *
 * 纯模块纪律：不 import electron / fs / path——仅 adm-zip + @xmldom/xmldom，
 * 可被 node:test 直接加载（tsconfig.tests.json 白名单登记）。
 *
 * 单位说明：内核只做部件与 XML 层操作，不做 twip / cm 换算（属检查引擎职责）。
 * 既有 stripStrikethroughFromDocx（contractReview/exportService.ts）不替换、
 * 不重构、不被本内核调用（零回退）。
 */
import AdmZip from 'adm-zip';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
/** 必需部件（缺失即 invalid-docx；1.3 安全校验同源） */
export const REQUIRED_PARTS = [
    '[Content_Types].xml',
    'word/document.xml',
    'word/styles.xml'
];
/**
 * 解包 docx：仅 zip 解包失败时返回 { ok:false }——不抛。
 * 部件缺失不在此处失败，而是写入 missingRequired（检查引擎照脚本语义报
 * invalid-docx / missing-part；1.3 安全校验用 missingRequired.length > 0 拒绝处理）。
 */
export function readDocxParts(buffer) {
    let zip;
    let entryNames;
    try {
        zip = new AdmZip(buffer);
        entryNames = zip.getEntries().map((entry) => entry.entryName);
    }
    catch (error) {
        return {
            ok: false,
            reason: 'invalid-zip',
            detail: error instanceof Error ? error.message : String(error)
        };
    }
    const parts = {
        zip,
        documents: new Map(),
        texts: new Map(),
        missingRequired: REQUIRED_PARTS.filter((name) => !entryNames.includes(name)),
        entryNames
    };
    // 预解析核心两件（存在时）；解析失败不阻断（损伤由检查引擎按 code 报出）
    readXml(parts, 'word/document.xml');
    readXml(parts, 'word/styles.xml');
    return { ok: true, parts };
}
/**
 * 统一遍历文字容器，顺序固定：document body → header* → footer* → footnotes →
 * endnotes → comments（header / footer 按 entryName 排序保证确定性；缺失自动跳过）。
 * 返回各容器根元素，调用方用 .getElementsByTagName('w:p') 取段落。
 */
export function walkTextContainers(parts) {
    const containers = [];
    // body 在 document.xml 的 w:body（documentElement 是 w:document，不直接承载段落）
    const documentXml = readXml(parts, 'word/document.xml');
    const body = documentXml?.getElementsByTagName('w:body')[0];
    if (body) {
        containers.push({ name: 'word/document.xml', body });
    }
    const partNames = [
        ...parts.entryNames.filter((name) => /^word\/header\d*\.xml$/.test(name)).sort(),
        ...parts.entryNames.filter((name) => /^word\/footer\d*\.xml$/.test(name)).sort(),
        'word/footnotes.xml',
        'word/endnotes.xml',
        'word/comments.xml'
    ];
    for (const name of partNames) {
        const doc = readXml(parts, name);
        const root = doc?.documentElement;
        if (root) {
            containers.push({ name, body: root });
        }
    }
    return containers;
}
/**
 * 读取部件 XML：命中缓存直接返回；部件不存在返回 null（不抛）。
 * 解析错误静默——@xmldom/xmldom 0.9 的 errorHandler 对象形式已废弃（传对象会
 * 运行时抛 TypeError），改用 onError 空函数；结构问题由检查引擎按语义报出。
 */
export function readXml(parts, partName) {
    const cached = parts.documents.get(partName);
    if (cached)
        return cached;
    const entry = parts.zip.getEntry(partName);
    if (!entry)
        return null;
    let text;
    try {
        text = parts.zip.readAsText(entry, 'utf-8');
    }
    catch {
        return null;
    }
    parts.texts.set(partName, text);
    const doc = new DOMParser({ onError: () => { } }).parseFromString(text, 'text/xml');
    parts.documents.set(partName, doc);
    return doc;
}
/** XML Document → 字符串（与 exportService 先例同款 XMLSerializer） */
export function serializeXml(doc) {
    return new XMLSerializer().serializeToString(doc);
}
/**
 * 将修改后的 Document 写回部件：更新 zip 条目 + 同步 texts / documents 缓存
 * （调用方持有的 doc 即已更新内容）。不触碰原 buffer。
 */
export function updatePart(parts, partName, doc) {
    const xml = serializeXml(doc);
    parts.zip.updateFile(partName, Buffer.from(xml, 'utf-8'));
    parts.documents.set(partName, doc);
    parts.texts.set(partName, xml);
}
/** 1.3 用：把 updatePart 后的 parts 序列化为新 buffer（原 buffer 不被修改） */
export function toDocxBuffer(parts) {
    return parts.zip.toBuffer();
}
