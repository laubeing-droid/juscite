/**
 * docxZeroChange.shared 单测（Story fmt-1-3 §9.1；AD-7 / SM-C1）
 *
 * 覆盖：流式差异对齐（顺序匹配 / 重复 before / 空段 \n\n / 排序无关 / 空 before /
 * 重复前缀错配回归 / 清单未落实 / 清单外多删）+ assertTextZeroChange 判定与差异描述 +
 * 端到端：normalize 全选清理 → mammoth 读回与预期差异全等 / 原件 SHA256 不变 /
 * 反向断言（applied 每项 before 游标单调可定位）/ 空 cleanups 文本不变 / 篡改检出。
 *
 * fixture 技法：AdmZip 手拼最小合规 docx；mammoth 沿用 createRequire 动态加载先例。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { assertTextZeroChange } from './docxZeroChange.shared.js';
import { normalizeDocxBuffer } from './docxNormalize.shared.js';
const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
const mammoth = require('mammoth');
// ─── fixture 组装（同 docxNormalize.shared.test.ts 最小合规口径） ────────────
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
function xmlDecl(content) {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${content}`;
}
const DEFAULT_STYLES = `<w:styles ${W_NS}>` +
    '<w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:ascii="楷体" w:hAnsi="楷体" w:eastAsia="楷体"/><w:sz w:val="21"/>' +
    '</w:rPr></w:rPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal">' +
    '<w:name w:val="Normal"/></w:style></w:styles>';
/** 脏文档：伪缩进 / 行尾空格 / 空段 / 手打编号 ×2（探针实测 mammoth 读回口径） */
const DIRTY_BODY = '<w:p><w:r><w:t>　　段首全角缩进段。</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>行尾空格段　</w:t></w:r></w:p>' +
    '<w:p/>' +
    '<w:p><w:r><w:t>1. 第一条</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>2. 第二条</w:t></w:r></w:p>';
/** 清洁正文 + 中间空段：全选清理仅 emptyParagraph 命中（误拒回归场景） */
const CLEAN_WITH_EMPTY_BODY = '<w:p><w:r><w:t>甲段</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>乙段</w:t></w:r></w:p>' +
    '<w:p/>' +
    '<w:p><w:r><w:t>丙段</w:t></w:r></w:p>';
function makeDocx(bodyChildren) {
    const zip = new AdmZip();
    zip.addFile('[Content_Types].xml', Buffer.from(xmlDecl('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'), 'utf-8'));
    zip.addFile('_rels/.rels', Buffer.from(xmlDecl('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>'), 'utf-8'));
    zip.addFile('word/document.xml', Buffer.from(xmlDecl(`<w:document ${W_NS}><w:body>${bodyChildren}</w:body></w:document>`), 'utf-8'));
    zip.addFile('word/styles.xml', Buffer.from(xmlDecl(DEFAULT_STYLES), 'utf-8'));
    return zip.toBuffer();
}
function sha256(buffer) {
    return createHash('sha256').update(buffer).digest('hex');
}
async function rawTextOf(buffer) {
    const result = await mammoth.extractRawText({ buffer });
    return result.value;
}
function item(before, location = '第 1 段', after = '') {
    return { code: 'trailingSpace', location, before, after };
}
// ─── assertTextZeroChange：流式差异对齐 ─────────────────────────────────────
test('同段多 before 依传入相对顺序消耗（假缩进 + 编号前缀）', () => {
    const original = '　　一、同段段首。\n\n';
    const applied = [item('　　', '第 1 段'), item('一、', '第 1 段')];
    assert.deepEqual(assertTextZeroChange(original, '同段段首。\n\n', applied), { ok: true });
});
test('重复 before 依文档序消费：两段相同文本各删一次', () => {
    const original = 'X\n\nX\n\nY\n\n';
    const applied = [item('X\n\n', '第 1 段'), item('X\n\n', '第 2 段')];
    assert.deepEqual(assertTextZeroChange(original, 'Y\n\n', applied), { ok: true });
});
test('空段 before="\\n\\n"：中间空段 / 首段空段 / 连续空段均通过', () => {
    assert.deepEqual(assertTextZeroChange('A\n\nB\n\n\n\nC\n\n', 'A\n\nB\n\nC\n\n', [item('\n\n', '第 3 段')]), { ok: true });
    assert.deepEqual(assertTextZeroChange('\n\nA\n\n', 'A\n\n', [item('\n\n', '第 1 段')]), {
        ok: true
    });
    assert.deepEqual(assertTextZeroChange('A\n\n\n\n\n\nB\n\n', 'A\n\nB\n\n', [
        item('\n\n', '第 2 段'),
        item('\n\n', '第 3 段')
    ]), { ok: true });
});
test('乱序传入等价：按段落号稳定排序后与顺序传入一致', () => {
    const original = '一、A\n\n二、B\n\n';
    const copy = 'A\n\nB\n\n';
    const inOrder = [item('一、', '第 1 段'), item('二、', '第 2 段')];
    const reversed = [item('二、', '第 2 段'), item('一、', '第 1 段')];
    assert.deepEqual(assertTextZeroChange(original, copy, reversed), { ok: true });
    assert.deepEqual(assertTextZeroChange(original, copy, inOrder), { ok: true });
});
test('回归（2026-10-09 实报告错配）：前文存在未清理同名前缀时，后段清理产物不被误拒', () => {
    // 文档 "1." 共 4 处：前 2 处未入清单（孤例保留）、后 2 处为序列项；
    // 旧「游标剔除」实现把清单首项错配到文档首个 "1."，合法副本被误拒落盘。
    const original = '报告\n\n1. 定位\n\n1. 材料\n\n1. 收条认定；\n\n1. 时效中断；\n\n结论\n\n';
    const copy = '报告\n\n1. 定位\n\n1. 材料\n\n 收条认定；\n\n 时效中断；\n\n结论\n\n';
    const applied = [item('1.', '第 4 段'), item('1.', '第 5 段')];
    assert.deepEqual(assertTextZeroChange(original, copy, applied), { ok: true });
    // 同型：全角括号编号「（一）」——前文第 2 段为未清理孤例（保留），
    // 第 4 段「（一）材料来源」入清单被删；旧实现 indexOf 会把删除错配到第 2 段。
    const original2 = '三、争点\n\n（一）倾向\n\n（二）条件\n\n（一）材料来源\n\n尾\n\n';
    const copy2 = '三、争点\n\n（一）倾向\n\n（二）条件\n\n材料来源\n\n尾\n\n';
    assert.deepEqual(assertTextZeroChange(original2, copy2, [item('（一）', '第 4 段')]), { ok: true });
});
test('清单未落实（声称删而未删）→ 失败', () => {
    const original = '甲\n\n乙\n\n';
    const failed = assertTextZeroChange(original, original, [item('乙', '第 2 段')]);
    assert.equal(failed.ok, false);
    assert.ok(failed.message?.includes('预期'));
    assert.ok(failed.message?.includes('实际'));
});
test('清单外多删（超出声明）→ 失败', () => {
    const original = '一、A\n\n一、B\n\n';
    // 两处 '一、' 都被删，但清单只声明第 2 段一项（第 2 处差异无法由清单解释）
    const failed = assertTextZeroChange(original, 'A\n\nB\n\n', [item('一、', '第 2 段')]);
    assert.equal(failed.ok, false);
});
test('空 before 跳过：before="" 不影响判定', () => {
    assert.deepEqual(assertTextZeroChange('甲\n\n', '甲\n\n', [item('')]), { ok: true });
});
// ─── assertTextZeroChange ───────────────────────────────────────────────────
test('全等 → ok:true；篡改 → ok:false 且 message 含预期与实际对照', () => {
    const original = '　　甲段。\n\n乙段\n\n';
    const applied = [item('　　', '第 1 段')];
    assert.deepEqual(assertTextZeroChange(original, '甲段。\n\n乙段\n\n', applied), { ok: true });
    const tampered = '甲段。\n\n丙段\n\n';
    const failed = assertTextZeroChange(original, tampered, applied);
    assert.equal(failed.ok, false);
    assert.ok(failed.message?.includes('预期'));
    assert.ok(failed.message?.includes('实际'));
});
// ─── 端到端：normalize → mammoth 读回 → 零改动断言 ──────────────────────────
test('端到端：全选清理后副本 mammoth 读回 == 预期差异；原件 SHA256 不变；时长 < 3s', async () => {
    const originalBuffer = makeDocx(DIRTY_BODY);
    const beforeSha = sha256(originalBuffer);
    const originalRaw = await rawTextOf(originalBuffer);
    // 探针实测口径：每段 tail '\n\n'；空段为额外 '\n\n'
    assert.equal(originalRaw, '　　段首全角缩进段。\n\n行尾空格段　\n\n\n\n1. 第一条\n\n2. 第二条\n\n');
    const startedAt = Date.now();
    const outcome = normalizeDocxBuffer(originalBuffer, {
        profileId: 'litigation',
        cleanups: ['fakeIndent', 'trailingSpace', 'emptyParagraph', 'fakeNumbering']
    });
    const elapsed = Date.now() - startedAt;
    if (!outcome.ok)
        assert.fail(`normalize 应成功：${outcome.reason}`);
    assert.ok(elapsed < 3000, `normalize 时长应 < 3s，实际 ${elapsed}ms`);
    // 原件只读红线
    assert.equal(sha256(originalBuffer), beforeSha);
    const copyRaw = await rawTextOf(outcome.buffer);
    assert.deepEqual(assertTextZeroChange(originalRaw, copyRaw, outcome.applied), { ok: true });
    // 净差异抽查：全角缩进与行尾空格已清、编号前缀已消耗（'1.' 后空格保留）
    assert.ok(!copyRaw.includes('　　'));
    assert.ok(copyRaw.includes('段首全角缩进段。'));
    assert.ok(!copyRaw.includes('行尾空格段　'));
    assert.ok(!copyRaw.includes('1.'));
    assert.ok(copyRaw.includes('第一条'));
});
test('端到端：清洁正文 + 单个空段（仅 emptyParagraph 命中）→ 预测与实际全等、不误拒', async () => {
    const originalBuffer = makeDocx(CLEAN_WITH_EMPTY_BODY);
    const originalRaw = await rawTextOf(originalBuffer);
    assert.equal(originalRaw, '甲段\n\n乙段\n\n\n\n丙段\n\n');
    const outcome = normalizeDocxBuffer(originalBuffer, {
        profileId: 'litigation',
        cleanups: ['fakeIndent', 'trailingSpace', 'emptyParagraph', 'fakeNumbering']
    });
    if (!outcome.ok)
        assert.fail(`normalize 应成功：${outcome.reason}`);
    assert.deepEqual(outcome.applied, [
        { code: 'emptyParagraph', location: '第 3 段', before: '\n\n', after: '' }
    ]);
    const copyRaw = await rawTextOf(outcome.buffer);
    assert.equal(copyRaw, '甲段\n\n乙段\n\n丙段\n\n');
    assert.deepEqual(assertTextZeroChange(originalRaw, copyRaw, outcome.applied), { ok: true });
});
test('端到端反向断言：applied 每项 before 从游标单调可定位（独立实现复核）', async () => {
    const originalBuffer = makeDocx(DIRTY_BODY);
    const originalRaw = await rawTextOf(originalBuffer);
    const outcome = normalizeDocxBuffer(originalBuffer, {
        profileId: 'litigation',
        cleanups: ['fakeIndent', 'trailingSpace', 'emptyParagraph', 'fakeNumbering']
    });
    if (!outcome.ok)
        assert.fail(`normalize 应成功：${outcome.reason}`);
    const paragraphNumberOf = (location) => {
        const m = /第\s*(\d+)\s*段/.exec(location);
        return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
    };
    const ordered = outcome.applied
        .slice()
        .sort((a, b) => paragraphNumberOf(a.location) - paragraphNumberOf(b.location));
    let cursor = 0;
    for (const appliedItem of ordered) {
        if (!appliedItem.before)
            continue;
        const idx = originalRaw.indexOf(appliedItem.before, cursor);
        assert.ok(idx !== -1, `before 应可从游标定位：${JSON.stringify(appliedItem)}`);
        cursor = idx + appliedItem.before.length;
    }
});
test('端到端：cleanups=[] 仅规范版式，mammoth 读回与原件逐字符全等', async () => {
    const originalBuffer = makeDocx(DIRTY_BODY);
    const originalRaw = await rawTextOf(originalBuffer);
    const outcome = normalizeDocxBuffer(originalBuffer, { profileId: 'litigation', cleanups: [] });
    if (!outcome.ok)
        assert.fail(`normalize 应成功：${outcome.reason}`);
    assert.equal(outcome.applied.length, 0);
    const copyRaw = await rawTextOf(outcome.buffer);
    assert.equal(copyRaw, originalRaw);
    assert.deepEqual(assertTextZeroChange(originalRaw, copyRaw, []), { ok: true });
});
test('端到端：副本被篡改一个字符 → 零改动断言失败（拒绝落盘的判据）', async () => {
    const originalBuffer = makeDocx(DIRTY_BODY);
    const originalRaw = await rawTextOf(originalBuffer);
    const outcome = normalizeDocxBuffer(originalBuffer, {
        profileId: 'litigation',
        cleanups: ['fakeIndent', 'trailingSpace', 'emptyParagraph', 'fakeNumbering']
    });
    if (!outcome.ok)
        assert.fail(`normalize 应成功：${outcome.reason}`);
    const copyRaw = await rawTextOf(outcome.buffer);
    const tampered = copyRaw.replace('第一条', '弟一条');
    assert.notEqual(tampered, copyRaw);
    const failed = assertTextZeroChange(originalRaw, tampered, outcome.applied);
    assert.equal(failed.ok, false);
    assert.ok(failed.message?.includes('预期'));
});
