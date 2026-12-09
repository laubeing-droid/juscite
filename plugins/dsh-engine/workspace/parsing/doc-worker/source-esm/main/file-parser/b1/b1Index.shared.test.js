/**
 * B1 入口与特性开关单测：扩展名分派、不支持类型、开关解析。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { B1_SUPPORTED_EXTENSIONS, isB1SupportedFile, parseB1Buffer, resolveB1Format } from './index.shared.js';
import { B1ParseError } from './types.shared.js';
import { parseB1ImportEnabled, serializeB1ImportEnabled } from '../../../shared/b1ImportSettings.js';
test('resolveB1Format 支持四种格式与 .htm，大小写不敏感', () => {
    assert.deepEqual([...B1_SUPPORTED_EXTENSIONS], ['.pptx', '.csv', '.html', '.htm', '.epub']);
    assert.equal(resolveB1Format('a.pptx'), 'pptx');
    assert.equal(resolveB1Format('A.CSV'), 'csv');
    assert.equal(resolveB1Format('a.html'), 'html');
    assert.equal(resolveB1Format('a.htm'), 'html');
    assert.equal(resolveB1Format('a.epub'), 'epub');
    assert.equal(resolveB1Format('a.pdf'), null);
    assert.equal(isB1SupportedFile('a.docx'), false);
});
test('parseB1Buffer 按扩展名分派到 CSV', () => {
    const result = parseB1Buffer(Buffer.from('a,b\n1,2\n', 'utf8'), 'x.csv');
    assert.equal(result.format, 'csv');
    assert.equal(result.metadata.hasHeader, true);
});
test('parseB1Buffer 不支持的类型抛 UNSUPPORTED_TYPE', () => {
    assert.throws(() => parseB1Buffer(Buffer.from('x'), 'x.pdf'), (error) => error instanceof B1ParseError && error.code === 'UNSUPPORTED_TYPE');
});
test('parseB1ImportEnabled 默认关闭，仅 1/true 开启', () => {
    assert.equal(parseB1ImportEnabled(null), false);
    assert.equal(parseB1ImportEnabled(undefined), false);
    assert.equal(parseB1ImportEnabled(''), false);
    assert.equal(parseB1ImportEnabled('0'), false);
    assert.equal(parseB1ImportEnabled('false'), false);
    assert.equal(parseB1ImportEnabled('garbage'), false);
    assert.equal(parseB1ImportEnabled('1'), true);
    assert.equal(parseB1ImportEnabled('true'), true);
    assert.equal(parseB1ImportEnabled(' TRUE '), true);
    assert.equal(serializeB1ImportEnabled(true), '1');
    assert.equal(serializeB1ImportEnabled(false), '0');
});
