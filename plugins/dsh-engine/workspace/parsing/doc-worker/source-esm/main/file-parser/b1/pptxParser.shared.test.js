// P02-W17 · doc-worker文档worker-Node接线实证 source-esm/main/file-parser/b1/pptxParser.shared.test.js · 仅把 ESM 裸导入指向随包 vendor 原件。
/**
 * B1 PPTX 解析器单测：页码排序、段落/备注提取、图片提示、空文本提示、损坏包。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import AdmZip from '../../../../../../vendor/doc-worker-worker/adm-zip/adm-zip.js';
import { parsePptxBuffer, extractPptxParagraphs } from './pptxParser.shared.js';
import { B1ParseError } from './types.shared.js';
const SLIDE_NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
function slideXml(paragraphs) {
    const body = paragraphs
        .map((text) => `<a:p><a:r><a:t>${text}</a:t></a:r></a:p>`)
        .join('');
    return `<p:sld ${SLIDE_NS}><p:cSld><p:spTree><p:sp><p:txBody>${body}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
}
function buildPptx(files) {
    const zip = new AdmZip();
    for (const [name, content] of Object.entries(files)) {
        zip.addFile(name, Buffer.from(content, 'utf8'));
    }
    return zip.toBuffer();
}
test('extractPptxParagraphs 按段落聚合 run 并解码实体', () => {
    const xml = `<p:sld ${SLIDE_NS}><a:p><a:r><a:t>第一</a:t></a:r><a:r><a:t>段</a:t></a:r></a:p><a:p><a:r><a:t>第二段&amp;续</a:t></a:r></a:p></p:sld>`;
    assert.deepEqual(extractPptxParagraphs(xml), ['第一段', '第二段&续']);
});
test('parsePptxBuffer 按页码数字排序并提取备注', () => {
    const buffer = buildPptx({
        'ppt/slides/slide2.xml': slideXml(['第二页']),
        'ppt/slides/slide10.xml': slideXml(['第十页']),
        'ppt/slides/slide1.xml': slideXml(['第一页标题', '第一页正文']) + '<p:pic/>',
        'ppt/slides/_rels/slide1.xml.rels': `<Relationships Target="../notesSlides/notesSlide1.xml"/>`,
        'ppt/notesSlides/notesSlide1.xml': slideXml(['备注内容'])
    });
    const result = parsePptxBuffer(buffer, 'sample.pptx');
    assert.equal(result.format, 'pptx');
    assert.equal(result.metadata.slideCount, 3);
    assert.equal(result.metadata.slidesWithText, 3);
    assert.equal(result.metadata.notesCount, 1);
    assert.equal(result.metadata.imageCount, 1);
    const slideBlocks = result.blocks.filter((block) => block.type === 'slide');
    assert.deepEqual(slideBlocks.map((block) => block.anchor.slideNumber), [1, 2, 10]);
    assert.equal(slideBlocks[0].text, '第一页标题\n第一页正文');
    const notesBlock = result.blocks.find((block) => block.text.startsWith('备注：'));
    assert.ok(notesBlock);
    assert.equal(notesBlock?.anchor.slideNumber, 1);
    assert.ok(result.warnings.some((warning) => warning.code === 'IMAGES_NOT_OCR'));
});
test('parsePptxBuffer 无文本时给 LOW_TEXT_CONTENT 而不是静默空文档', () => {
    const buffer = buildPptx({ 'ppt/slides/slide1.xml': slideXml([]) });
    const result = parsePptxBuffer(buffer, 'empty.pptx');
    assert.equal(result.charCount, 0);
    assert.ok(result.warnings.some((warning) => warning.code === 'LOW_TEXT_CONTENT'));
});
test('parsePptxBuffer 缺少 slides 视为结构异常', () => {
    const buffer = buildPptx({ 'docProps/core.xml': '<core/>' });
    assert.throws(() => parsePptxBuffer(buffer, 'bad.pptx'), (error) => error instanceof B1ParseError && error.code === 'MALFORMED_FILE');
});
test('parsePptxBuffer 非 ZIP 内容报 CORRUPTED_FILE', () => {
    assert.throws(() => parsePptxBuffer(Buffer.from('not a zip'), 'bad.pptx'), (error) => error instanceof B1ParseError && error.code === 'CORRUPTED_FILE');
});
