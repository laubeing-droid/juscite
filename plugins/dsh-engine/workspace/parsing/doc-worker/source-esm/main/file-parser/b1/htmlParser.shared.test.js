/**
 * B1 HTML 解析器单测：标题、脚本/样式剔除、标题级别与行号、实体、GBK meta、截断、空正文。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHtmlBuffer } from './htmlParser.shared.js';
import { B1ParseError } from './types.shared.js';
import { decodeHtmlEntities, extractHtmlText } from './htmlText.shared.js';
test('decodeHtmlEntities 支持命名实体与数字码点', () => {
    assert.equal(decodeHtmlEntities('A&amp;B&nbsp;C&#39;D&#x4E2D;'), "A&B C'D中");
});
test('extractHtmlText 剔除脚本样式并保留标题/heading/行号', () => {
    const html = '<html><head><title>测试文档</title><script>bad()</script><style>.x{}</style></head>' +
        '<body><h1>第一章</h1><p>第一段&nbsp;内容&amp;更多</p><h2>小节</h2><p>第二段</p></body></html>';
    const result = extractHtmlText(html, 1000);
    assert.equal(result.title, '测试文档');
    assert.deepEqual(result.lines, ['第一章', '第一段 内容&更多', '小节', '第二段']);
    assert.deepEqual(result.headings.map((heading) => ({ level: heading.level, text: heading.text, line: heading.lineNumber })), [
        { level: 1, text: '第一章', line: 1 },
        { level: 2, text: '小节', line: 3 }
    ]);
    assert.ok(!result.lines.join('').includes('bad()'));
});
test('parseHtmlBuffer 输出 heading 块与 line 块', () => {
    const html = '<html><head><title>裁判文书</title></head><body>' +
        '<h1>判决主文</h1><p>被告应支付货款。</p></body></html>';
    const result = parseHtmlBuffer(Buffer.from(html, 'utf8'), 'judgment.html');
    assert.equal(result.metadata.title, '裁判文书');
    assert.equal(result.metadata.lineCount, 2);
    assert.equal(result.metadata.headingCount, 1);
    assert.equal(result.blocks[0].type, 'heading');
    assert.equal(result.blocks[0].anchor.headingLevel, 1);
    assert.equal(result.blocks[0].anchor.lineStart, 1);
    assert.equal(result.blocks[1].type, 'line');
});
test('parseHtmlBuffer 兼容 GBK meta 声明', () => {
    const prefix = Buffer.from('<html><head><meta charset="gbk"><title>', 'ascii');
    const title = Buffer.from([0xd6, 0xd0, 0xce, 0xc4]); // 中文
    const middle = Buffer.from('</title></head><body><p>', 'ascii');
    const body = Buffer.from([0xd5, 0xfd, 0xce, 0xc4]); // 正文
    const suffix = Buffer.from('</p></body></html>', 'ascii');
    const buffer = Buffer.concat([prefix, title, middle, body, suffix]);
    const result = parseHtmlBuffer(buffer, 'gbk.html');
    assert.equal(result.metadata.title, '中文');
    assert.equal(result.metadata.encoding, 'gb18030');
    assert.equal(result.metadata.fallbackEncoding, false);
    assert.ok(result.content.includes('正文'));
});
test('parseHtmlBuffer 标题缺失时退化文件名', () => {
    const result = parseHtmlBuffer(Buffer.from('<html><body><p>只有正文。</p></body></html>', 'utf8'), 'chapter-one.htm');
    assert.equal(result.metadata.title, 'chapter-one');
});
test('parseHtmlBuffer 超限截断并追加 TRUNCATED', () => {
    const result = parseHtmlBuffer(Buffer.from(`<html><body><p>${'甲'.repeat(100)}</p></body></html>`, 'utf8'), 'long.html', 30);
    assert.ok(result.charCount <= 30);
    assert.ok(result.warnings.some((warning) => warning.code === 'TRUNCATED'));
});
test('parseHtmlBuffer 空正文报 EMPTY_CONTENT', () => {
    assert.throws(() => parseHtmlBuffer(Buffer.from('<html><body><script>x()</script></body></html>', 'utf8'), 'empty.html'), (error) => error instanceof B1ParseError && error.code === 'EMPTY_CONTENT');
});
