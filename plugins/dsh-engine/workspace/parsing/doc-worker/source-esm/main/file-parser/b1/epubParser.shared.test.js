// P02-W17 · doc-worker文档worker-Node接线实证 source-esm/main/file-parser/b1/epubParser.shared.test.js · 仅把 ESM 裸导入指向随包 vendor 原件。
/**
 * B1 EPUB 解析器单测：spine 顺序、章节标题、DRM、缺 container、路径穿越、空章节。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import AdmZip from '../../../../../../vendor/doc-worker-worker/adm-zip/adm-zip.js';
import { parseEpubBuffer, resolveZipPath } from './epubParser.shared.js';
import { B1ParseError } from './types.shared.js';
function buildEpub(files) {
    const zip = new AdmZip();
    zip.addFile('mimetype', Buffer.from('application/epub+zip', 'ascii'));
    for (const [name, content] of Object.entries(files)) {
        zip.addFile(name, Buffer.from(content, 'utf8'));
    }
    return zip.toBuffer();
}
const CONTAINER = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
const OPF = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>测试书</dc:title>
    <dc:creator>作者甲</dc:creator>
    <dc:language>zh</dc:language>
  </metadata>
  <manifest>
    <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="css" href="style.css" media-type="text/css"/>
  </manifest>
  <spine>
    <itemref idref="c2"/>
    <itemref idref="c1"/>
  </spine>
</package>`;
const CH1 = `<html><head><title>第一章</title></head><body>
<h1>第一章 起点</h1><p>第一段。</p><p>第二段。</p></body></html>`;
const CH2 = `<html><body><h2>第二章 终点</h2><p>内容二。</p></body></html>`;
test('parseEpubBuffer 按 spine 顺序输出章节与锚点', () => {
    const buffer = buildEpub({
        'META-INF/container.xml': CONTAINER,
        'OEBPS/content.opf': OPF,
        'OEBPS/ch1.xhtml': CH1,
        'OEBPS/ch2.xhtml': CH2
    });
    const result = parseEpubBuffer(buffer, 'sample.epub');
    assert.equal(result.format, 'epub');
    assert.equal(result.metadata.title, '测试书');
    assert.equal(result.metadata.creator, '作者甲');
    assert.equal(result.metadata.language, 'zh');
    assert.equal(result.metadata.chapterCount, 2);
    assert.equal(result.metadata.spineCount, 2);
    const headings = result.blocks.filter((block) => block.type === 'heading' && block.anchor.chapterIndex);
    assert.deepEqual(headings.map((block) => ({ index: block.anchor.chapterIndex, text: block.text })), [
        { index: 1, text: '第二章 终点' },
        { index: 2, text: '第一章 起点' }
    ]);
    assert.ok(result.content.startsWith('第二章 终点'));
    assert.ok(result.content.includes('内容二。'));
    assert.ok(result.content.includes('第二段。'));
});
test('parseEpubBuffer 正文加密报 DRM_PROTECTED', () => {
    const buffer = buildEpub({
        'META-INF/container.xml': CONTAINER,
        'META-INF/encryption.xml': '<encryption><EncryptedData><CipherData><CipherReference URI="OEBPS/ch1.xhtml"/></CipherData></EncryptedData></encryption>',
        'OEBPS/content.opf': OPF,
        'OEBPS/ch1.xhtml': CH1,
        'OEBPS/ch2.xhtml': CH2
    });
    assert.throws(() => parseEpubBuffer(buffer, 'drm.epub'), (error) => error instanceof B1ParseError && error.code === 'DRM_PROTECTED');
});
test('parseEpubBuffer 缺 container.xml 报 MALFORMED_FILE', () => {
    const buffer = buildEpub({ 'OEBPS/content.opf': OPF });
    assert.throws(() => parseEpubBuffer(buffer, 'bad.epub'), (error) => error instanceof B1ParseError && error.code === 'MALFORMED_FILE');
});
test('parseEpubBuffer 空章节报 EMPTY_CONTENT', () => {
    const buffer = buildEpub({
        'META-INF/container.xml': CONTAINER,
        'OEBPS/content.opf': OPF,
        'OEBPS/ch1.xhtml': '<html><body></body></html>',
        'OEBPS/ch2.xhtml': '<html><body><script>x()</script></body></html>'
    });
    assert.throws(() => parseEpubBuffer(buffer, 'empty.epub'), (error) => error instanceof B1ParseError && error.code === 'EMPTY_CONTENT');
});
test('resolveZipPath 拒绝越界与绝对路径', () => {
    assert.equal(resolveZipPath('OEBPS', 'ch1.xhtml'), 'OEBPS/ch1.xhtml');
    assert.equal(resolveZipPath('OEBPS/text', '../images/a.png'), 'OEBPS/images/a.png');
    assert.equal(resolveZipPath('OEBPS', '../../etc/passwd'), null);
    assert.equal(resolveZipPath('OEBPS', '/etc/passwd'), null);
    assert.equal(resolveZipPath('OEBPS', 'https://example.com/a.xhtml'), null);
    assert.equal(resolveZipPath('OEBPS', 'ch1.xhtml#anchor'), 'OEBPS/ch1.xhtml');
});
