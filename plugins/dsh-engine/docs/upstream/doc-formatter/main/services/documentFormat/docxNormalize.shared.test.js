/**
 * docxNormalize.shared 单测（Story fmt-1-3 §9.1）
 *
 * 覆盖：安全校验五拒绝（不产生输出）/ 输入 SHA256 只读 / ② docDefaults 重写 /
 * ③ 全样式归一（含 govdoc 档数据驱动）/ ④ 全部件段落-run 归一与三类跳过护栏 /
 * ⑤ 清理计数与检查 cleanupPreview 同源一致。
 *
 * fixture 技法：AdmZip 手拼最小合规 docx；数值一律读 PROFILE_RULES（AD-1 零硬编码）。
 * adm-zip 为无类型声明的 CJS 包，测试内沿用 createRequire 动态加载先例。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { normalizeDocxBuffer } from './docxNormalize.shared.js';
import { inspectDocxBuffer } from './docxAudit.shared.js';
import { readDocxParts, readXml } from './docxPackage.shared.js';
import { PROFILE_RULES } from './formatProfiles.shared.js';
const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
// ─── fixture 组装 ────────────────────────────────────────────────────────────
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const LITIGATION = PROFILE_RULES.litigation;
const GOVDOC = PROFILE_RULES.govdoc;
function xmlDecl(content) {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${content}`;
}
/** 脏基线样式：docDefaults 楷体 + sz 21（归一目标 = 档位宋体 + sz 24） */
const DEFAULT_STYLES = `<w:styles ${W_NS}>` +
    '<w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:ascii="楷体" w:hAnsi="楷体" w:eastAsia="楷体"/>' +
    '<w:sz w:val="21"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal">' +
    '<w:name w:val="Normal"/></w:style></w:styles>';
const DEFAULT_BODY = '<w:p><w:r><w:t>正文段。</w:t></w:r></w:p>';
function makeDocx(options = {}) {
    const zip = new AdmZip();
    zip.addFile('[Content_Types].xml', Buffer.from(xmlDecl('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'), 'utf-8'));
    zip.addFile('_rels/.rels', Buffer.from(xmlDecl('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>'), 'utf-8'));
    zip.addFile('word/document.xml', Buffer.from(xmlDecl(options.documentContent ??
        `<w:document ${W_NS}><w:body>${options.bodyChildren ?? DEFAULT_BODY}</w:body></w:document>`), 'utf-8'));
    if (!options.omitStyles) {
        zip.addFile('word/styles.xml', Buffer.from(xmlDecl(options.stylesContent ?? DEFAULT_STYLES), 'utf-8'));
    }
    for (const part of options.extraParts ?? []) {
        zip.addFile(part.name, Buffer.from(part.content, 'utf-8'));
    }
    return zip.toBuffer();
}
// ─── 断言 helper ─────────────────────────────────────────────────────────────
function sha256(buffer) {
    return createHash('sha256').update(buffer).digest('hex');
}
function normalizeOk(buffer, options) {
    const outcome = normalizeDocxBuffer(buffer, options);
    if (!outcome.ok)
        assert.fail(`normalize 应成功，实际失败：${outcome.reason}`);
    return outcome;
}
function xmlOf(buffer, name) {
    const read = readDocxParts(buffer);
    if (!read.ok)
        throw new Error('产出应为合法 zip');
    const doc = readXml(read.parts, name);
    const root = doc?.documentElement;
    if (!root)
        throw new Error(`部件缺失：${name}`);
    return root;
}
/** 第一个元素子节点（跳过文本 / 注释节点） */
function firstElementChild(el) {
    for (let i = 0; i < el.childNodes.length; i++) {
        const node = el.childNodes[i];
        if (node.nodeType === 1)
            return node;
    }
    return null;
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
function firstOf(root, tag) {
    const el = root.getElementsByTagName(tag)[0];
    if (!el)
        throw new Error(`缺少元素：${tag}`);
    return el;
}
function attr(el, name) {
    if (!el)
        return null;
    const value = el.getAttribute(name);
    return value === '' ? null : value;
}
function styleById(stylesRoot, id) {
    const styles = stylesRoot.getElementsByTagName('w:style');
    for (let i = 0; i < styles.length; i++) {
        if (attr(styles[i], 'w:styleId') === id)
            return styles[i];
    }
    throw new Error(`缺少样式：${id}`);
}
/** 档位行距 → 期望 twip（与引擎 resolveSpacing 同源换算） */
function expectedSpacing(rule) {
    if (rule.mode === 'fixed') {
        return { line: String(Math.round((rule.fixedPt ?? 0) * 20)), lineRule: 'exact' };
    }
    const multiple = typeof rule.multiple === 'number' ? rule.multiple : (rule.multiple?.preferred ?? 1.5);
    return { line: String(Math.round(240 * multiple)), lineRule: 'auto' };
}
const LIT_SPACING = expectedSpacing(LITIGATION.lineSpacing);
// ─── ① 安全校验：五拒绝均不产生输出 ─────────────────────────────────────────
test('非 zip 输入 → invalid-zip；输入 buffer SHA256 不变', () => {
    const buffer = Buffer.from('definitely not a zip archive');
    const before = sha256(buffer);
    const outcome = normalizeDocxBuffer(buffer, { profileId: 'litigation', cleanups: [] });
    assert.equal(outcome.ok, false);
    if (outcome.ok)
        return;
    assert.equal(outcome.reason, 'invalid-zip');
    assert.equal(sha256(buffer), before);
});
test('缺 styles.xml → missing-parts 拒绝且列出部件名', () => {
    const outcome = normalizeDocxBuffer(makeDocx({ omitStyles: true }), {
        profileId: 'litigation',
        cleanups: []
    });
    assert.equal(outcome.ok, false);
    if (outcome.ok)
        return;
    assert.ok(outcome.reason.startsWith('missing-parts:'));
    assert.ok(outcome.reason.includes('word/styles.xml'));
});
test('document.xml 根元素非 w:document → unparsable-document', () => {
    const outcome = normalizeDocxBuffer(makeDocx({ documentContent: `<w:not-document ${W_NS}/>` }), {
        profileId: 'litigation',
        cleanups: []
    });
    assert.equal(outcome.ok, false);
    if (outcome.ok)
        return;
    assert.equal(outcome.reason, 'unparsable-document');
});
test('styles.xml 根元素非 w:styles → unparsable-styles', () => {
    const outcome = normalizeDocxBuffer(makeDocx({ stylesContent: `<w:not-styles ${W_NS}/>` }), {
        profileId: 'litigation',
        cleanups: []
    });
    assert.equal(outcome.ok, false);
    if (outcome.ok)
        return;
    assert.equal(outcome.reason, 'unparsable-styles');
});
test('未知档位 → unknown-profile 拒绝', () => {
    const outcome = normalizeDocxBuffer(makeDocx(), {
        profileId: 'mystery',
        cleanups: []
    });
    assert.equal(outcome.ok, false);
    if (outcome.ok)
        return;
    assert.equal(outcome.reason, 'unknown-profile: mystery');
});
test('合法输入：SHA256 红线（原 buffer 不变，产出新 buffer）', () => {
    const buffer = makeDocx();
    const before = sha256(buffer);
    const result = normalizeOk(buffer, { profileId: 'litigation', cleanups: [] });
    assert.equal(sha256(buffer), before);
    assert.notEqual(sha256(result.buffer), before);
});
// ─── ② docDefaults 重写（首子元素 / 唯一 / 档位数值） ────────────────────────
test('② docDefaults：旧脏基线被移除、新值首子元素且唯一、字体字号 lang 行距全为档位值', () => {
    const result = normalizeOk(makeDocx(), { profileId: 'litigation', cleanups: [] });
    const stylesRoot = xmlOf(result.buffer, 'word/styles.xml');
    const defaults = stylesRoot.getElementsByTagName('w:docDefaults');
    assert.equal(defaults.length, 1);
    const firstEl = firstElementChild(stylesRoot);
    assert.equal(firstEl?.nodeName, 'w:docDefaults');
    const rpr = firstOf(defaults[0], 'w:rPr');
    const rFonts = directChild(rpr, 'w:rFonts');
    assert.equal(attr(rFonts, 'w:ascii'), LITIGATION.bodyFont.latin);
    assert.equal(attr(rFonts, 'w:hAnsi'), LITIGATION.bodyFont.latin);
    assert.equal(attr(rFonts, 'w:eastAsia'), LITIGATION.bodyFont.eastAsia);
    assert.equal(attr(rFonts, 'w:cs'), LITIGATION.bodyFont.eastAsia);
    const expectedSize = String(LITIGATION.bodySizePt * 2);
    assert.equal(attr(directChild(rpr, 'w:sz'), 'w:val'), expectedSize);
    assert.equal(attr(directChild(rpr, 'w:szCs'), 'w:val'), expectedSize);
    const lang = directChild(rpr, 'w:lang');
    assert.equal(attr(lang, 'w:val'), 'zh-CN');
    assert.equal(attr(lang, 'w:eastAsia'), 'zh-CN');
    const pprDefault = firstOf(defaults[0], 'w:pPrDefault');
    const spacing = firstOf(pprDefault, 'w:spacing');
    assert.equal(attr(spacing, 'w:line'), LIT_SPACING.line);
    assert.equal(attr(spacing, 'w:lineRule'), LIT_SPACING.lineRule);
});
// ─── ③ 全样式归一（pPr / rPr / 类型差异 / 保留扩展属性） ─────────────────────
const STYLES_WITH_CUSTOM = `<w:styles ${W_NS}>` +
    '<w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:ascii="楷体" w:hAnsi="楷体" w:eastAsia="楷体"/><w:sz w:val="21"/>' +
    '</w:rPr></w:rPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/>' +
    '<w:pPr><w:outlineLvl w:val="0"/></w:pPr>' +
    '<w:rPr><w:b/><w:i/><w:color w:val="FF0000"/></w:rPr></w:style>' +
    '<w:style w:type="character" w:styleId="Strong"><w:name w:val="Strong"/>' +
    '<w:rPr><w:b/></w:rPr></w:style>' +
    '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/></w:style>' +
    '</w:styles>';
test('③ 段落样式：pPr 补 spacing 且保留既有 outlineLvl；rPr 扩展属性 b/i/color 保留、rFonts 前置插入', () => {
    const result = normalizeOk(makeDocx({ stylesContent: STYLES_WITH_CUSTOM }), {
        profileId: 'litigation',
        cleanups: []
    });
    const stylesRoot = xmlOf(result.buffer, 'word/styles.xml');
    const heading = styleById(stylesRoot, 'Heading1');
    const ppr = directChild(heading, 'w:pPr');
    if (!ppr)
        throw new Error('Heading1 应有 pPr');
    const spacing = directChild(ppr, 'w:spacing');
    assert.equal(attr(spacing, 'w:line'), LIT_SPACING.line);
    assert.equal(attr(spacing, 'w:lineRule'), LIT_SPACING.lineRule);
    assert.equal(attr(directChild(ppr, 'w:outlineLvl'), 'w:val'), '0');
    const rpr = directChild(heading, 'w:rPr');
    if (!rpr)
        throw new Error('Heading1 应有 rPr');
    assert.notEqual(directChild(rpr, 'w:b'), null);
    assert.notEqual(directChild(rpr, 'w:i'), null);
    assert.equal(attr(directChild(rpr, 'w:color'), 'w:val'), 'FF0000');
    assert.equal(firstElementChild(rpr)?.nodeName, 'w:rFonts');
    assert.equal(attr(directChild(rpr, 'w:rFonts'), 'w:eastAsia'), LITIGATION.bodyFont.eastAsia);
});
test('③ 字符 / 表格样式：不创建 pPr；rPr 缺失时创建并写入字体字号', () => {
    const result = normalizeOk(makeDocx({ stylesContent: STYLES_WITH_CUSTOM }), {
        profileId: 'litigation',
        cleanups: []
    });
    const stylesRoot = xmlOf(result.buffer, 'word/styles.xml');
    const expectedSize = String(LITIGATION.bodySizePt * 2);
    const strong = styleById(stylesRoot, 'Strong');
    assert.equal(directChild(strong, 'w:pPr'), null);
    const strongRpr = directChild(strong, 'w:rPr');
    if (!strongRpr)
        throw new Error('Strong 应有 rPr');
    assert.notEqual(directChild(strongRpr, 'w:b'), null);
    assert.equal(attr(directChild(strongRpr, 'w:rFonts'), 'w:eastAsia'), LITIGATION.bodyFont.eastAsia);
    assert.equal(attr(directChild(strongRpr, 'w:sz'), 'w:val'), expectedSize);
    const tableGrid = styleById(stylesRoot, 'TableGrid');
    assert.equal(directChild(tableGrid, 'w:pPr'), null);
    const tableRpr = directChild(tableGrid, 'w:rPr');
    if (!tableRpr)
        throw new Error('TableGrid 应被创建 rPr');
    assert.equal(attr(directChild(tableRpr, 'w:rFonts'), 'w:ascii'), LITIGATION.bodyFont.latin);
});
test('③ govdoc 档数据驱动：仿宋_GB2312 / sz 32 / 固定行距 560 exact', () => {
    const result = normalizeOk(makeDocx(), { profileId: 'govdoc', cleanups: [] });
    const stylesRoot = xmlOf(result.buffer, 'word/styles.xml');
    const expected = expectedSpacing(GOVDOC.lineSpacing);
    const defaults = firstOf(stylesRoot, 'w:docDefaults');
    const rpr = firstOf(defaults, 'w:rPr');
    assert.equal(attr(directChild(rpr, 'w:rFonts'), 'w:eastAsia'), GOVDOC.bodyFont.eastAsia);
    assert.equal(attr(directChild(rpr, 'w:sz'), 'w:val'), String(GOVDOC.bodySizePt * 2));
    const spacing = firstOf(firstOf(defaults, 'w:pPrDefault'), 'w:spacing');
    assert.equal(attr(spacing, 'w:line'), expected.line);
    assert.equal(attr(spacing, 'w:lineRule'), expected.lineRule);
    assert.equal(expected.line, '560');
    assert.equal(expected.lineRule, 'exact');
});
// ─── ④ 容器归一：五容器覆盖（document / header / footer / footnotes / endnotes / comments） ─
test('④ 容器归一：标记 rPr 仅更新既有、普通 run 全部补 rPr、无标记段落不创建标记', () => {
    const result = normalizeOk(makeDocx({
        bodyChildren: '<w:p><w:pPr><w:rPr><w:sz w:val="21"/></w:rPr></w:pPr>' +
            '<w:r><w:t>正文带段落标记。</w:t></w:r></w:p>',
        extraParts: [
            {
                name: 'word/header1.xml',
                content: xmlDecl(`<w:hdr ${W_NS}><w:p><w:pPr><w:rPr><w:sz w:val="21"/></w:rPr></w:pPr>` +
                    '<w:r><w:t>页眉文字</w:t></w:r></w:p></w:hdr>')
            },
            {
                name: 'word/footer1.xml',
                content: xmlDecl(`<w:ftr ${W_NS}><w:p><w:r><w:t>页脚文字</w:t></w:r></w:p></w:ftr>`)
            },
            {
                name: 'word/footnotes.xml',
                content: xmlDecl(`<w:footnotes ${W_NS}><w:footnote w:id="1"><w:p><w:r>` +
                    '<w:t>脚注</w:t></w:r></w:p></w:footnote></w:footnotes>')
            },
            {
                name: 'word/endnotes.xml',
                content: xmlDecl(`<w:endnotes ${W_NS}><w:endnote w:id="1"><w:p><w:r>` +
                    '<w:t>尾注</w:t></w:r></w:p></w:endnote></w:endnotes>')
            },
            {
                name: 'word/comments.xml',
                content: xmlDecl(`<w:comments ${W_NS}><w:comment w:id="1" w:author="甲"><w:p><w:r>` +
                    '<w:t>批注</w:t></w:r></w:p></w:comment></w:comments>')
            }
        ]
    }), { profileId: 'litigation', cleanups: [] });
    const expectedSize = String(LITIGATION.bodySizePt * 2);
    // 正文：标记 rPr 更新（21 → 24）+ 普通 run 补 rPr + pPr spacing
    const body = xmlOf(result.buffer, 'word/document.xml').getElementsByTagName('w:body')[0];
    const bodyPara = firstOf(body, 'w:p');
    const bodyPpr = directChild(bodyPara, 'w:pPr');
    if (!bodyPpr)
        throw new Error('正文段应有 pPr');
    assert.equal(attr(directChild(bodyPpr, 'w:spacing'), 'w:line'), LIT_SPACING.line);
    assert.equal(attr(directChild(directChild(bodyPpr, 'w:rPr'), 'w:sz'), 'w:val'), expectedSize);
    const bodyRun = firstOf(bodyPara, 'w:r');
    const bodyRunRpr = directChild(bodyRun, 'w:rPr');
    if (!bodyRunRpr)
        throw new Error('正文 run 应补 rPr');
    assert.equal(attr(directChild(bodyRunRpr, 'w:rFonts'), 'w:eastAsia'), LITIGATION.bodyFont.eastAsia);
    // 页眉：标记 rPr 更新 + spacing
    const headerRoot = xmlOf(result.buffer, 'word/header1.xml');
    const headerPpr = directChild(firstOf(headerRoot, 'w:p'), 'w:pPr');
    if (!headerPpr)
        throw new Error('页眉段应有 pPr');
    assert.equal(attr(directChild(headerPpr, 'w:spacing'), 'w:line'), LIT_SPACING.line);
    assert.equal(attr(directChild(directChild(headerPpr, 'w:rPr'), 'w:sz'), 'w:val'), expectedSize);
    // 页脚 / 脚注 / 尾注 / 批注：pPr 自动创建；无标记段落不创建 pPr/rPr 标记；run 补 rPr
    const footerPara = firstOf(xmlOf(result.buffer, 'word/footer1.xml'), 'w:p');
    const footerPpr = directChild(footerPara, 'w:pPr');
    if (!footerPpr)
        throw new Error('页脚段应创建 pPr');
    assert.equal(attr(directChild(footerPpr, 'w:spacing'), 'w:line'), LIT_SPACING.line);
    assert.equal(directChild(footerPpr, 'w:rPr'), null);
    for (const name of ['word/footnotes.xml', 'word/endnotes.xml', 'word/comments.xml']) {
        const run = firstOf(xmlOf(result.buffer, name), 'w:r');
        const rpr = directChild(run, 'w:rPr');
        if (!rpr)
            throw new Error(`${name} 的 run 应补 rPr`);
        assert.equal(attr(directChild(rpr, 'w:rFonts'), 'w:ascii'), LITIGATION.bodyFont.latin);
    }
});
test('④ 修订 / 复杂域段落整段跳过：skipped 两条、段内 run 与 pPr 零改动、其余段正常归一', () => {
    const bodyChildren = '<w:p><w:ins w:id="1" w:author="甲" w:date="2026-01-01T00:00:00Z">' +
        '<w:r><w:t>插入内容</w:t></w:r></w:ins></w:p>' +
        '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:t>字段</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>正常段。</w:t></w:r></w:p>';
    const result = normalizeOk(makeDocx({ bodyChildren }), {
        profileId: 'litigation',
        cleanups: []
    });
    const normalizeSkips = result.skipped.filter((item) => item.code === 'normalize');
    assert.deepEqual(normalizeSkips.map((item) => ({ location: item.location, reason: item.reason })), [
        { location: '正文 · 第 1 段', reason: '修订标记' },
        { location: '正文 · 第 2 段', reason: '复杂域（域代码）' }
    ]);
    const body = xmlOf(result.buffer, 'word/document.xml').getElementsByTagName('w:body')[0];
    const paras = body.getElementsByTagName('w:p');
    assert.equal(directChild(paras[0], 'w:pPr'), null);
    assert.equal(directChild(firstOf(paras[0], 'w:r'), 'w:rPr'), null);
    assert.equal(directChild(paras[1], 'w:pPr'), null);
    assert.equal(directChild(firstOf(paras[1], 'w:r'), 'w:rPr'), null);
    assert.notEqual(directChild(paras[2], 'w:pPr'), null);
    assert.notEqual(directChild(firstOf(paras[2], 'w:r'), 'w:rPr'), null);
});
test('④ 嵌入对象 run 不写 rPr 且按段落汇总一条跳过；同段普通 run 正常归一', () => {
    const bodyChildren = '<w:p><w:r><w:drawing/></w:r><w:r><w:t>图注</w:t></w:r></w:p>';
    const result = normalizeOk(makeDocx({ bodyChildren }), {
        profileId: 'litigation',
        cleanups: []
    });
    const normalizeSkips = result.skipped.filter((item) => item.code === 'normalize');
    assert.deepEqual(normalizeSkips.map((item) => ({ location: item.location, reason: item.reason })), [{ location: '正文 · 第 1 段', reason: '嵌入对象（跳过格式归一）' }]);
    const body = xmlOf(result.buffer, 'word/document.xml').getElementsByTagName('w:body')[0];
    const para = firstOf(body, 'w:p');
    const runs = para.getElementsByTagName('w:r');
    assert.equal(directChild(runs[0], 'w:rPr'), null);
    assert.notEqual(directChild(runs[1], 'w:rPr'), null);
    // 段落本身仍归一（pPr + spacing）
    const ppr = directChild(para, 'w:pPr');
    assert.equal(attr(directChild(ppr, 'w:spacing'), 'w:line'), LIT_SPACING.line);
});
test('④ 表格内嵌套段落归一：单元格段落 run 补 rPr', () => {
    const bodyChildren = '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>单元格</w:t></w:r></w:p></w:tc></w:tr></w:tbl>';
    const result = normalizeOk(makeDocx({ bodyChildren }), {
        profileId: 'litigation',
        cleanups: []
    });
    const body = xmlOf(result.buffer, 'word/document.xml').getElementsByTagName('w:body')[0];
    const run = firstOf(firstOf(body, 'w:p'), 'w:r');
    assert.notEqual(directChild(run, 'w:rPr'), null);
});
// ─── ⑤ 清理与检查同源：cleanupPreview 计数 == applied 计数 ───────────────────
const CLEANUP_BODY = '<w:p><w:r><w:t>　　段首全角缩进段。</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>行尾空格段　</w:t></w:r></w:p>' +
    '<w:p/>' +
    '<w:p><w:r><w:t>1. 第一条</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>2. 第二条</w:t></w:r></w:p>';
test('⑤ 同源一致：cleanupPreview 四类计数与 applied 计数逐类相等', () => {
    const fixture = makeDocx({ bodyChildren: CLEANUP_BODY });
    const preview = inspectDocxBuffer(fixture, 'litigation').cleanupPreview;
    assert.deepEqual(preview, {
        fakeIndent: 1,
        trailingSpace: 1,
        emptyParagraph: 1,
        fakeNumbering: 2
    });
    const result = normalizeOk(fixture, {
        profileId: 'litigation',
        cleanups: ['fakeIndent', 'trailingSpace', 'emptyParagraph', 'fakeNumbering']
    });
    const countOf = (code) => result.applied.filter((item) => item.code === code).length;
    assert.equal(countOf('fakeIndent'), preview.fakeIndent);
    assert.equal(countOf('trailingSpace'), preview.trailingSpace);
    assert.equal(countOf('emptyParagraph'), preview.emptyParagraph);
    assert.equal(countOf('fakeNumbering'), preview.fakeNumbering);
    // 文本层净差异口径：伪缩进 before 为段首空格串；空段 before 为 '\n\n'
    assert.deepEqual(result.applied.filter((item) => item.code === 'fakeIndent').map((item) => item.before), ['　　']);
    assert.deepEqual(result.applied.filter((item) => item.code === 'emptyParagraph').map((item) => item.before), ['\n\n']);
    // 空段已删除：body 直接子级 w:p 5 → 4
    const body = xmlOf(result.buffer, 'word/document.xml').getElementsByTagName('w:body')[0];
    assert.equal(body.getElementsByTagName('w:p').length, 4);
});
test('⑤ 空 cleanups：仅规范版式，applied 为空数组且文本层零清理', () => {
    const result = normalizeOk(makeDocx({ bodyChildren: CLEANUP_BODY }), {
        profileId: 'litigation',
        cleanups: []
    });
    assert.equal(result.applied.length, 0);
    const body = xmlOf(result.buffer, 'word/document.xml').getElementsByTagName('w:body')[0];
    assert.equal(body.getElementsByTagName('w:p').length, 5);
    assert.equal(firstOf(firstOf(body, 'w:p'), 'w:t').textContent, '　　段首全角缩进段。');
});
