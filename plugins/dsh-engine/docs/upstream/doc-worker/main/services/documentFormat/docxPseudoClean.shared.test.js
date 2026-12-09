/**
 * docxPseudoClean.shared 单测（Story fmt-1-3 §9.1）
 *
 * 覆盖：四类清理逐类行为与不命中条件 / 空段语义保留五类跳过 / 手打编号
 * 序列认定与 numbering.xml 挂接（abstractNum 共享、每 run 独立 num、startOverride）/
 * bullet 免 override / 孤例与断裂跳过 / 子集选择 / 跨 run 前缀消耗 / 同段双命中顺序。
 *
 * fixture 技法：AdmZip 手拼最小 docx；断言一律经 readDocxParts 读回校验。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { applyPseudoClean } from './docxPseudoClean.shared.js';
import { readDocxParts, readXml } from './docxPackage.shared.js';
const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
// ─── fixture 组装 ────────────────────────────────────────────────────────────
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
function xmlDecl(content) {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${content}`;
}
function makeDocx(bodyChildren) {
    const zip = new AdmZip();
    zip.addFile('[Content_Types].xml', Buffer.from(xmlDecl('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'), 'utf-8'));
    zip.addFile('_rels/.rels', Buffer.from(xmlDecl('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>'), 'utf-8'));
    zip.addFile('word/document.xml', Buffer.from(xmlDecl(`<w:document ${W_NS}><w:body>${bodyChildren}</w:body></w:document>`), 'utf-8'));
    zip.addFile('word/styles.xml', Buffer.from(xmlDecl(`<w:styles ${W_NS}><w:style w:type="paragraph" w:styleId="Normal"/></w:styles>`), 'utf-8'));
    return zip.toBuffer();
}
function setupParts(bodyChildren) {
    const read = readDocxParts(makeDocx(bodyChildren));
    if (!read.ok)
        throw new Error('fixture 应合法 zip');
    return read.parts;
}
// ─── 读回 helper ─────────────────────────────────────────────────────────────
function directChildren(el, tag) {
    const out = [];
    for (let i = 0; i < el.childNodes.length; i++) {
        const node = el.childNodes[i];
        if (node.nodeType === 1 && node.nodeName === tag)
            out.push(node);
    }
    return out;
}
function firstOf(root, tag) {
    const el = root.getElementsByTagName(tag)[0];
    if (!el)
        throw new Error(`缺少元素：${tag}`);
    return el;
}
function directChild(parent, tag) {
    if (!parent)
        return null;
    for (let i = 0; i < parent.childNodes.length; i++) {
        const node = parent.childNodes[i];
        if (node.nodeType === 1 && node.nodeName === tag)
            return node;
    }
    return null;
}
function attr(el, name) {
    if (!el)
        return null;
    const value = el.getAttribute(name);
    return value === '' ? null : value;
}
function bodyOf(parts) {
    const doc = readXml(parts, 'word/document.xml');
    const body = doc?.getElementsByTagName('w:body')[0];
    if (!body)
        throw new Error('body 应存在');
    return body;
}
function bodyParagraphs(parts) {
    return directChildren(bodyOf(parts), 'w:p');
}
/** 段落聚合文本（w:t 文档序拼接） */
function textOfP(p) {
    const nodes = p.getElementsByTagName('w:t');
    let text = '';
    for (let i = 0; i < nodes.length; i++)
        text += nodes[i].textContent ?? '';
    return text;
}
function numIdOf(p) {
    const ppr = directChild(p, 'w:pPr');
    return attr(directChild(directChild(ppr, 'w:numPr'), 'w:numId'), 'w:val');
}
function numberingRoot(parts) {
    const doc = readXml(parts, 'word/numbering.xml');
    const root = doc?.documentElement;
    if (!root)
        throw new Error('numbering.xml 应存在');
    return root;
}
// ─── ① fakeIndent ────────────────────────────────────────────────────────────
test('fakeIndent：命中 1（全角前缀）且不命中显式缩进 / 标题 / 表格内三类', () => {
    const parts = setupParts('<w:p><w:r><w:t>　　命中伪缩进段。</w:t></w:r></w:p>' +
        '<w:p><w:pPr><w:ind w:firstLine="480"/></w:pPr><w:r><w:t>　　显式缩进不命中。</w:t></w:r></w:p>' +
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>　　标题段不命中。</w:t></w:r></w:p>' +
        '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>　　表格内不命中。</w:t></w:r></w:p></w:tc></w:tr></w:tbl>');
    const result = applyPseudoClean(parts, ['fakeIndent']);
    assert.deepEqual(result.applied, [
        { code: 'fakeIndent', location: '第 1 段', before: '　　', after: '' }
    ]);
    assert.equal(result.skipped.length, 0);
    const paras = bodyParagraphs(parts);
    assert.equal(textOfP(paras[0]), '命中伪缩进段。');
    assert.equal(textOfP(paras[1]), '　　显式缩进不命中。');
    assert.equal(textOfP(paras[2]), '　　标题段不命中。');
});
// ─── ② trailingSpace ────────────────────────────────────────────────────────
test('trailingSpace：全角 / 半角行尾空格各命中，纯空白段不命中', () => {
    const parts = setupParts('<w:p><w:r><w:t>行尾全角空格段　</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>行尾半角空格段 </w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>　　</w:t></w:r></w:p>');
    const result = applyPseudoClean(parts, ['trailingSpace']);
    assert.deepEqual(result.applied, [
        { code: 'trailingSpace', location: '第 1 段', before: '　', after: '' },
        { code: 'trailingSpace', location: '第 2 段', before: ' ', after: '' }
    ]);
    const paras = bodyParagraphs(parts);
    assert.equal(textOfP(paras[0]), '行尾全角空格段');
    assert.equal(textOfP(paras[1]), '行尾半角空格段');
    assert.equal(textOfP(paras[2]), '　　');
});
// ─── ③ emptyParagraph ───────────────────────────────────────────────────────
test('emptyParagraph：可删 1；分节符 / 分页符 / 表格边界 ×2 / 锚点五类语义保留跳过', () => {
    const parts = setupParts('<w:p/>' +
        '<w:p><w:pPr><w:sectPr/></w:pPr></w:p>' +
        '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' +
        '<w:p/>' +
        '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>格</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
        '<w:p/>' +
        '<w:p><w:bookmarkStart w:id="1" w:name="a"/></w:p>');
    const result = applyPseudoClean(parts, ['emptyParagraph']);
    assert.deepEqual(result.applied, [
        { code: 'emptyParagraph', location: '第 1 段', before: '\n\n', after: '' }
    ]);
    assert.deepEqual(result.skipped.map((item) => ({ location: item.location, reason: item.reason })), [
        { location: '第 2 段', reason: '承担排版语义（分节符）' },
        { location: '第 3 段', reason: '承担排版语义（分页符）' },
        { location: '第 4 段', reason: '承担排版语义（表格边界）' },
        { location: '第 5 段', reason: '承担排版语义（表格边界）' },
        { location: '第 6 段', reason: '承担排版语义（锚点或域）' }
    ]);
    // 删除后 body 直接子级 w:p 6 → 5（表格非 w:p 不参与序号）
    assert.equal(bodyParagraphs(parts).length, 5);
});
// ─── ④ fakeNumbering：序列认定与 numbering.xml 挂接 ─────────────────────────
const CHINESE_SEQ = '<w:p><w:r><w:t>一、第一条</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>二、第二条</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>三、第三条</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>五、第五条</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>六、第六条</w:t></w:r></w:p>';
test('fakeNumbering：一~三 / 五~六 两段序列（序号断裂拆分）：applied 5 / abstractNum 1 / num 2 / startOverride 1 与 5', () => {
    const parts = setupParts(CHINESE_SEQ);
    const result = applyPseudoClean(parts, ['fakeNumbering']);
    assert.deepEqual(result.applied.map((item) => ({ location: item.location, before: item.before })), [
        { location: '第 1 段', before: '一、' },
        { location: '第 2 段', before: '二、' },
        { location: '第 3 段', before: '三、' },
        { location: '第 4 段', before: '五、' },
        { location: '第 5 段', before: '六、' }
    ]);
    assert.ok(result.applied.every((item) => item.code === 'fakeNumbering' && item.after === ''));
    assert.equal(result.skipped.length, 0);
    // 文本前缀移除
    const paras = bodyParagraphs(parts);
    assert.equal(textOfP(paras[0]), '第一条');
    assert.equal(textOfP(paras[3]), '第五条');
    // 同 run 段落共享同一 numId；不同 run 不同 numId
    assert.equal(numIdOf(paras[0]), numIdOf(paras[1]));
    assert.equal(numIdOf(paras[0]), numIdOf(paras[2]));
    assert.equal(numIdOf(paras[3]), numIdOf(paras[4]));
    assert.notEqual(numIdOf(paras[0]), numIdOf(paras[3]));
    // numbering.xml：1 个 abstractNum（chineseCounting / '%1、'）+ 2 个 num
    const root = numberingRoot(parts);
    const abstracts = root.getElementsByTagName('w:abstractNum');
    assert.equal(abstracts.length, 1);
    const lvl = firstOf(abstracts[0], 'w:lvl');
    assert.equal(attr(firstOf(lvl, 'w:numFmt'), 'w:val'), 'chineseCounting');
    assert.equal(attr(firstOf(lvl, 'w:lvlText'), 'w:val'), '%1、');
    // 编号布局：suff nothing（编号后文本紧跟，渲染编号 == 被移除前缀）+ 缩进归零（与顶格正文一致，不产生左缩进）
    assert.equal(attr(firstOf(lvl, 'w:suff'), 'w:val'), 'nothing');
    const lvlInd = firstOf(lvl, 'w:ind');
    assert.equal(attr(lvlInd, 'w:left'), '0');
    assert.equal(attr(lvlInd, 'w:hanging'), '0');
    const nums = root.getElementsByTagName('w:num');
    assert.equal(nums.length, 2);
    const num0 = nums[0];
    const num1 = nums[1];
    assert.equal(attr(directChild(directChild(num0, 'w:lvlOverride'), 'w:startOverride'), 'w:val'), '1');
    assert.equal(attr(directChild(directChild(num1, 'w:lvlOverride'), 'w:startOverride'), 'w:val'), '5');
    // rels 与 Content_Types 注册
    assert.ok(parts.entryNames.includes('word/_rels/document.xml.rels'));
    assert.ok(parts.texts.get('word/_rels/document.xml.rels')?.includes('numbering.xml'));
    assert.ok(parts.texts.get('[Content_Types].xml')?.includes('/word/numbering.xml'));
});
test('fakeNumbering：bullet 连续两条免 startOverride，numFmt bullet / lvlText •', () => {
    const parts = setupParts('<w:p><w:r><w:t>- 项目一</w:t></w:r></w:p>' + '<w:p><w:r><w:t>- 项目二</w:t></w:r></w:p>');
    const result = applyPseudoClean(parts, ['fakeNumbering']);
    // 正则 1:1 只消耗标记符本身（- 后的空格保留）
    assert.deepEqual(result.applied.map((item) => item.before), ['-', '-']);
    const root = numberingRoot(parts);
    const lvl = firstOf(firstOf(root, 'w:abstractNum'), 'w:lvl');
    assert.equal(attr(firstOf(lvl, 'w:numFmt'), 'w:val'), 'bullet');
    assert.equal(attr(firstOf(lvl, 'w:lvlText'), 'w:val'), '•');
    const nums = root.getElementsByTagName('w:num');
    // 单个 run 仅分配一个 w:num（每 run 一个，非每段一个）
    assert.equal(nums.length, 1);
    assert.equal(directChild(nums[0], 'w:lvlOverride'), null);
    const paras = bodyParagraphs(parts);
    assert.equal(numIdOf(paras[0]), numIdOf(paras[1]));
    assert.equal(textOfP(paras[0]), ' 项目一');
});
test('fakeNumbering：孤例跳过（reason 孤例/序列断裂）且不创建 numbering.xml', () => {
    const parts = setupParts('<w:p><w:r><w:t>一、孤例</w:t></w:r></w:p>');
    const result = applyPseudoClean(parts, ['fakeNumbering']);
    assert.equal(result.applied.length, 0);
    assert.deepEqual(result.skipped, [
        { code: 'fakeNumbering', location: '第 1 段', reason: '孤例/序列断裂' }
    ]);
    assert.equal(parts.entryNames.includes('word/numbering.xml'), false);
    assert.equal(textOfP(bodyParagraphs(parts)[0]), '一、孤例');
});
test('fakeNumbering：1. 2. 4. → 前两段挂接、第三段断裂跳过', () => {
    const parts = setupParts('<w:p><w:r><w:t>1. 第一条</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>2. 第二条</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>4. 第四条</w:t></w:r></w:p>');
    const result = applyPseudoClean(parts, ['fakeNumbering']);
    assert.deepEqual(result.applied.map((item) => item.location), ['第 1 段', '第 2 段']);
    assert.deepEqual(result.skipped, [
        { code: 'fakeNumbering', location: '第 3 段', reason: '孤例/序列断裂' }
    ]);
    assert.equal(textOfP(bodyParagraphs(parts)[2]), '4. 第四条');
});
test('fakeNumbering：Heading 段与既有 numPr 段不命中（候选为空）', () => {
    const parts = setupParts('<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>一、标题</w:t></w:r></w:p>' +
        '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr>' +
        '<w:r><w:t>二、已编号段</w:t></w:r></w:p>');
    const result = applyPseudoClean(parts, ['fakeNumbering']);
    assert.equal(result.applied.length, 0);
    assert.equal(result.skipped.length, 0);
    const paras = bodyParagraphs(parts);
    assert.equal(textOfP(paras[0]), '一、标题');
    assert.equal(textOfP(paras[1]), '二、已编号段');
});
test('fakeNumbering：跨 run 前缀消耗（一 + 、跨 run 各据一段）', () => {
    const parts = setupParts('<w:p><w:r><w:t>一</w:t></w:r><w:r><w:t>、跨 run 第一条</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>二、跨 run 第二条</w:t></w:r></w:p>');
    const result = applyPseudoClean(parts, ['fakeNumbering']);
    assert.deepEqual(result.applied.map((item) => item.before), ['一、', '二、']);
    const paras = bodyParagraphs(parts);
    assert.equal(textOfP(paras[0]), '跨 run 第一条');
    assert.equal(textOfP(paras[1]), '跨 run 第二条');
});
// ─── 组合 / 子集 / 顺序 ──────────────────────────────────────────────────────
test('空数组：全 0 且文本零改动', () => {
    const parts = setupParts(CHINESE_SEQ);
    const before = bodyParagraphs(parts).map(textOfP);
    const result = applyPseudoClean(parts, []);
    assert.equal(result.applied.length, 0);
    assert.equal(result.skipped.length, 0);
    assert.deepEqual(bodyParagraphs(parts).map(textOfP), before);
});
test('子集选择：仅 trailingSpace 时只清行尾，段首缩进与编号前缀保留', () => {
    const parts = setupParts('<w:p><w:r><w:t>　　一、段首保留　</w:t></w:r></w:p>');
    const result = applyPseudoClean(parts, ['trailingSpace']);
    assert.deepEqual(result.applied, [
        { code: 'trailingSpace', location: '第 1 段', before: '　', after: '' }
    ]);
    assert.equal(textOfP(bodyParagraphs(parts)[0]), '　　一、段首保留');
});
test('同段双命中：fakeIndent 与 fakeNumbering 协同，applied 顺序固定（缩进→编号）', () => {
    const parts = setupParts('<w:p><w:r><w:t>　　一、同段双命中</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>二、第二段</w:t></w:r></w:p>');
    const cleanups = ['fakeIndent', 'trailingSpace', 'emptyParagraph', 'fakeNumbering'];
    const result = applyPseudoClean(parts, cleanups);
    assert.deepEqual(result.applied.map((item) => ({
        code: item.code,
        location: item.location,
        before: item.before
    })), [
        { code: 'fakeIndent', location: '第 1 段', before: '　　' },
        { code: 'fakeNumbering', location: '第 1 段', before: '一、' },
        { code: 'fakeNumbering', location: '第 2 段', before: '二、' }
    ]);
    const paras = bodyParagraphs(parts);
    assert.equal(textOfP(paras[0]), '同段双命中');
    assert.equal(textOfP(paras[1]), '第二段');
});
