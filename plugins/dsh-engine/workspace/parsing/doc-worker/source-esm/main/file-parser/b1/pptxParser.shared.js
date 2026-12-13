// P02-W17 · doc-worker文档worker-Node接线实证 source-esm/main/file-parser/b1/pptxParser.shared.js · ESM 导入指向随包 vendor，按关系表重排幻灯片并定位物理页备注。
/**
 * PPTX 解析（纯函数）：解包 → 按页码读取 slide XML 的 DrawingML 文本 → 备注页。
 *
 * 口径（B1 验收 1）：
 * - 只提取可读文本（`<a:t>`），图片/图表不做 OCR，检测到 `<p:pic>` 时追加 IMAGES_NOT_OCR；
 * - slide 按页码数字排序（slide2 < slide10），每页一个 `slide` 块，anchor.slideNumber 为页码；
 * - 备注页文本以 `备注：` 前缀追加为 line 块，anchor 仍指向所在页；
 * - 正文为空或明显偏少时追加 LOW_TEXT_CONTENT，由导入层展示「可提取文本量」；
 * - 超过字符上限由构建器统一截断并标记 TRUNCATED。
 */
import {DOMParser} from '../../../../../../vendor/doc-worker-worker/@xmldom/xmldom/lib/index.js';
import AdmZip from '../../../../../../vendor/doc-worker-worker/adm-zip/adm-zip.js';
import { B1DocumentBuilder, B1ParseError, B1_DEFAULT_MAX_CHARS } from './types.shared.js';
import { decodeHtmlEntities } from './htmlText.shared.js';
import { assertArchiveBudget } from './zipBudget.shared.js';
export const PPTX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
/** 提取一页内的段落文本（按 `<a:p>` 聚合 run；无段落时退化为全部 `<a:t>`） */
export function extractPptxParagraphs(xml) {
    const paragraphs = [];
    const paragraphPattern = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
    let paragraphMatch;
    while ((paragraphMatch = paragraphPattern.exec(xml)) !== null) {
        const runs = [];
        const textPattern = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g;
        let textMatch;
        while ((textMatch = textPattern.exec(paragraphMatch[1])) !== null) {
            runs.push(decodeHtmlEntities(textMatch[1]));
        }
        const text = runs.join('').replace(/\s+/g, ' ').trim();
        if (text)
            paragraphs.push(text);
    }
    if (paragraphs.length === 0) {
        const runs = [];
        const textPattern = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g;
        let textMatch;
        while ((textMatch = textPattern.exec(xml)) !== null) {
            runs.push(decodeHtmlEntities(textMatch[1]));
        }
        const joined = runs.join(' ').replace(/\s+/g, ' ').trim();
        if (joined)
            paragraphs.push(joined);
    }
    return paragraphs;
}
function listSlideGroups(zip) {
    const slides = [];
    for (const entry of zip.getEntries()) {
        if (entry.isDirectory)
            continue;
        const name = entry.entryName.replace(/\\/g, '/');
        const match = name.match(/^ppt\/slides\/slide(\d+)\.xml$/);
        if (!match)
            continue;
        slides.push({
            slideNumber: Number.parseInt(match[1], 10),
            xml: entry.getData().toString('utf8')
        });
    }
    const presentation = readEntryText(zip, 'ppt/presentation.xml');
    if (!presentation) return slides.sort((left, right) => left.slideNumber - right.slideNumber);
    const relations = readEntryText(zip, 'ppt/_rels/presentation.xml.rels');
    const elements = (xml, name) => Array.from(new DOMParser().parseFromString(xml,'application/xml').getElementsByTagNameNS('*',name));
    const order = elements(presentation,'sldId');
    if (!order.length || !relations) throw new B1ParseError('MALFORMED_FILE','PPTX 幻灯片顺序信息缺失');
    const targets = new Map();
    for (const node of elements(relations,'Relationship')) {
        const match = node.getAttribute('Target')?.match(/^(?:\/ppt\/)?slides\/slide(\d+)\.xml$/);
        if (match && node.getAttribute('TargetMode')!=='External') targets.set(node.getAttribute('Id'),Number(match[1]));
    }
    const byNumber = new Map(slides.map(slide=>[slide.slideNumber,slide]));
    return order.map((node,index)=>{
        const physical=targets.get(node.getAttribute('r:id'));
        const slide=byNumber.get(physical);
        if(!slide)throw new B1ParseError('MALFORMED_FILE','PPTX 页序所引用的页面缺失');
        return {...slide,physical,slideNumber:index+1};
    });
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
/** 通过 slide 的关系文件定位备注页；缺失时回退同名号备注页 */
function resolveNotesEntry(zip, slideNumber) {
    const rels = readEntryText(zip, `ppt/slides/_rels/slide${slideNumber}.xml.rels`);
    if (rels) {
        const target = rels.match(/Target="([^"]*notesSlide\d+\.xml)"/i)?.[1];
        const fileName = target?.split('/').pop();
        if (fileName) {
            const name = `ppt/notesSlides/${fileName}`;
            if (zip.getEntry(name))
                return name;
        }
    }
    const fallback = `ppt/notesSlides/notesSlide${slideNumber}.xml`;
    return zip.getEntry(fallback) ? fallback : null;
}
function countImages(slideXmls) {
    let count = 0;
    for (const xml of slideXmls) {
        const matches = xml.match(/<p:pic\b/g);
        count += matches?.length ?? 0;
    }
    return count;
}
export function parsePptxBuffer(buffer, fileName = '', maxChars = B1_DEFAULT_MAX_CHARS) {
    if (buffer.length === 0) {
        throw new B1ParseError('EMPTY_FILE', 'PPTX 文件为空', fileName);
    }
    let zip;
    try {
        zip = new AdmZip(buffer);
    }
    catch {
        throw new B1ParseError('CORRUPTED_FILE', 'PPTX 文件损坏或不是有效的 ZIP 包', fileName);
    }
    let slides;
    try {
        assertArchiveBudget(zip.getEntries(), fileName);
        slides = listSlideGroups(zip);
    }
    catch (error) {
        if (error instanceof B1ParseError)
            throw error;
        throw new B1ParseError('CORRUPTED_FILE', 'PPTX 文件损坏，无法读取幻灯片', fileName);
    }
    if (slides.length === 0) {
        throw new B1ParseError('MALFORMED_FILE', 'PPTX 缺少 ppt/slides 幻灯片内容', fileName);
    }
    const builder = new B1DocumentBuilder('pptx', PPTX_MIME_TYPE, maxChars);
    let slidesWithText = 0;
    let notesCount = 0;
    for (const slide of slides) {
        const paragraphs = extractPptxParagraphs(slide.xml);
        if (paragraphs.length > 0) {
            slidesWithText += 1;
            const keepGoing = builder.addBlock('slide', paragraphs.join('\n'), {
                slideNumber: slide.slideNumber
            });
            if (!keepGoing)
                break;
        }
        const notesEntry = resolveNotesEntry(zip, slide.physical ?? slide.slideNumber);
        if (notesEntry) {
            const notesParagraphs = extractPptxParagraphs(readEntryText(zip, notesEntry) ?? '');
            if (notesParagraphs.length > 0) {
                notesCount += 1;
                const keepGoing = builder.addBlock('line', `备注：${notesParagraphs.join('\n')}`, {
                    slideNumber: slide.slideNumber
                });
                if (!keepGoing)
                    break;
            }
        }
    }
    const imageCount = countImages(slides.map((slide) => slide.xml));
    if (imageCount > 0) {
        builder.addWarning('IMAGES_NOT_OCR', `PPTX 含 ${imageCount} 处图片/图表，v0.2 不提取图片文字，仅索引可读文本`);
    }
    if (builder.contentLength === 0) {
        builder.addWarning('LOW_TEXT_CONTENT', '未提取到可读文本，该 PPTX 可能为图片版');
    }
    else if (builder.contentLength < slides.length * 10) {
        builder.addWarning('LOW_TEXT_CONTENT', `可提取文本较少（约 ${Math.round(builder.contentLength / slides.length)} 字/页），可能含图片或图表`);
    }
    return builder.build({
        slideCount: slides.length,
        slidesWithText,
        notesCount,
        imageCount
    });
}
