/**
 * B1 CSV 解析器单测：分隔符识别、引号/换行、表头、行锚点、GBK 回退、空文件。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { detectCsvDelimiter, looksLikeCsvHeader, parseCsvBuffer, parseCsvRecords } from './csvParser.shared.js';
import { B1ParseError } from './types.shared.js';
test('detectCsvDelimiter 在引号外统计并选择出现最多的分隔符', () => {
    assert.equal(detectCsvDelimiter('a,b,c\n1,2,3\n'), ',');
    assert.equal(detectCsvDelimiter('a;b;c\n1;2;3\n'), ';');
    assert.equal(detectCsvDelimiter('a\tb\tc\n1\t2\t3\n'), '\t');
    assert.equal(detectCsvDelimiter('a,b\n"x,y";z\n'), ',');
});
test('parseCsvRecords 处理引号内逗号/换行与双引号转义', () => {
    const rows = parseCsvRecords('name,note\n"张,三","第一行\n第二行"\n"说""明",ok\n', ',');
    assert.equal(rows.length, 3);
    assert.deepEqual(rows[0], ['name', 'note']);
    assert.deepEqual(rows[1], ['张,三', '第一行\n第二行']);
    assert.deepEqual(rows[2], ['说"明', 'ok']);
});
test('looksLikeCsvHeader 排除全数字首行', () => {
    assert.equal(looksLikeCsvHeader([
        ['姓名', '年龄'],
        ['张三', '30']
    ]), true);
    assert.equal(looksLikeCsvHeader([
        ['1', '2'],
        ['3', '4']
    ]), false);
});
test('parseCsvBuffer 输出表头行与数据行锚点', () => {
    const buffer = Buffer.from('姓名,年龄\n张三,30\n李四,25\n', 'utf8');
    const result = parseCsvBuffer(buffer, 'people.csv');
    assert.equal(result.metadata.hasHeader, true);
    assert.deepEqual(result.metadata.headers, ['姓名', '年龄']);
    assert.equal(result.metadata.rowCount, 2);
    assert.equal(result.metadata.delimiter, ',');
    assert.equal(result.content, '姓名\t年龄\n张三\t30\n李四\t25');
    const dataBlocks = result.blocks.filter((block) => block.type === 'table_row');
    assert.deepEqual(dataBlocks.map((block) => block.anchor.rowNumber), [2, 3]);
});
test('parseCsvBuffer 兼容 GBK 编码并给 ENCODING_FALLBACK 警告', () => {
    // GBK: 姓名,年龄 / 张三,30 / 李四,25
    const gbk = Buffer.from([
        0xd0, 0xd5, 0xc3, 0xfb, 0x2c, 0xc4, 0xea, 0xc1, 0xe4, 0x0a, 0xd5, 0xc5, 0xc8, 0xfd, 0x2c,
        0x33, 0x30, 0x0a, 0xc0, 0xee, 0xcb, 0xc4, 0x2c, 0x32, 0x35, 0x0a
    ]);
    const result = parseCsvBuffer(gbk, 'gbk.csv');
    assert.equal(result.metadata.encoding, 'gb18030');
    assert.equal(result.metadata.fallbackEncoding, true);
    assert.deepEqual(result.metadata.headers, ['姓名', '年龄']);
    assert.ok(result.content.includes('张三\t30'));
    assert.ok(result.warnings.some((warning) => warning.code === 'ENCODING_FALLBACK'));
});
test('parseCsvBuffer 分号分隔与无表头', () => {
    const result = parseCsvBuffer(Buffer.from('1;2\n3;4\n', 'utf8'), 'nums.csv');
    assert.equal(result.metadata.delimiter, ';');
    assert.equal(result.metadata.hasHeader, false);
    assert.equal(result.metadata.rowCount, 2);
    assert.deepEqual(result.blocks.map((block) => block.anchor.rowNumber), [1, 2]);
});
test('parseCsvBuffer 空文件/只有表头时报错', () => {
    assert.throws(() => parseCsvBuffer(Buffer.alloc(0), 'empty.csv'), (error) => error instanceof B1ParseError && error.code === 'EMPTY_FILE');
    assert.throws(() => parseCsvBuffer(Buffer.from('姓名,年龄\n', 'utf8'), 'header.csv'), (error) => error instanceof B1ParseError && error.code === 'EMPTY_CONTENT');
});
test('parseCsvBuffer 超限截断并追加 TRUNCATED', () => {
    const rows = ['a,b'];
    for (let index = 0; index < 50; index += 1)
        rows.push(`行${index},值${index}`);
    const result = parseCsvBuffer(Buffer.from(rows.join('\n'), 'utf8'), 'long.csv', 40);
    assert.ok(result.charCount <= 40);
    assert.ok(result.warnings.some((warning) => warning.code === 'TRUNCATED'));
});
