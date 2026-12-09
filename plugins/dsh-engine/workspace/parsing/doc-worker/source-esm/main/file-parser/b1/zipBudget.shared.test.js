/**
 * ZIP 预算守卫单测：条目数上限、解压体积上限、正常包放行。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertArchiveBudget, B1_MAX_ARCHIVE_ENTRIES, B1_MAX_UNCOMPRESSED_BYTES } from './zipBudget.shared.js';
import { B1ParseError } from './types.shared.js';
test('assertArchiveBudget 正常包放行', () => {
    assert.doesNotThrow(() => assertArchiveBudget([
        { entryName: 'a.xml', header: { size: 100 } },
        { entryName: 'b.xml', header: { size: 200 } }
    ], 'ok.pptx'));
});
test('assertArchiveBudget 条目数超限拒绝', () => {
    const entries = Array.from({ length: B1_MAX_ARCHIVE_ENTRIES + 1 }, (_, index) => ({
        entryName: `e${index}`,
        header: { size: 1 }
    }));
    assert.throws(() => assertArchiveBudget(entries, 'bomb.pptx'), (error) => error instanceof B1ParseError && error.code === 'MALFORMED_FILE');
});
test('assertArchiveBudget 解压体积超限拒绝', () => {
    assert.throws(() => assertArchiveBudget([{ entryName: 'big.xml', header: { size: B1_MAX_UNCOMPRESSED_BYTES + 1 } }], 'bomb.epub'), (error) => error instanceof B1ParseError && error.code === 'MALFORMED_FILE');
});
