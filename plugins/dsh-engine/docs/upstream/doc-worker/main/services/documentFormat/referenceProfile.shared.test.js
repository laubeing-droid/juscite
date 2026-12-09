/**
 * referenceProfile.shared 单测（Story fmt-2-4 §10；AC #1 #3 #4）
 *
 * fixture 技法：AdmZip 手拼最小 docx（对齐 docxPackage.shared.test.ts L27-70），
 * 全字段可控；断言按实测序列化口径固化（先探针后固化，2.2/2.3 教训）——
 * 确定性断言走 DOM 属性值 / 结构序，不做全字节比较。
 *
 * A 组 = 提取（白名单 by construction / basedOn 链 / 防环 / 失败口径）；
 * B 组 = 套用（页面改写与创建定位 / 样式 materialize / 双向 skipped /
 * 文字零改动 / 空摘要边界 / unreadable）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readDocxParts, readXml } from './docxPackage.shared.js';
import { applyReferenceProfile, extractReferenceProfile } from './referenceProfile.shared.js';
const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
// ─── fixture 组装 ────────────────────────────────────────────────────────────
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
function xmlDecl(content) {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${content}`;
}
function buildDocxBuffer(entries) {
    const zip = new AdmZip();
    for (const entry of entries) {
        zip.addFile(entry.name, Buffer.from(entry.content, 'utf-8'));
    }
    return zip.toBuffer();
}
/** 最小合法 docx：必需四部件（[Content_Types] / rels / document / styles） */
function buildFixture(bodyXml, stylesXml) {
    return buildDocxBuffer([
        {
            name: '[Content_Types].xml',
            content: xmlDecl('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
        },
        {
            name: '_rels/.rels',
            content: xmlDecl('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>')
        },
        {
            name: 'word/document.xml',
            content: xmlDecl(`<w:document ${W_NS}><w:body>${bodyXml}</w:body></w:document>`)
        },
        {
            name: 'word/styles.xml',
            content: xmlDecl(`<w:styles ${W_NS}>${stylesXml}</w:styles>`)
        }
    ]);
}
// ─── 摘要构造工具 ─────────────────────────────────────────────────────────────
/** 全 null 基线（与引擎 emptyReferenceStyleFormat 同形；深比较用） */
function styleFormat(overrides = {}) {
    return {
        fontEastAsia: null,
        fontAscii: null,
        fontHAnsi: null,
        bold: null,
        italic: null,
        sizeHalfPt: null,
        lineTwip: null,
        lineRule: null,
        alignment: null,
        firstLineChars: null,
        firstLineTwip: null,
        leftChars: null,
        leftTwip: null,
        rightChars: null,
        rightTwip: null,
        ...overrides
    };
}
const EMPTY_PAGE = {
    widthTwip: null,
    heightTwip: null,
    topTwip: null,
    bottomTwip: null,
    leftTwip: null,
    rightTwip: null,
    headerTwip: null,
    footerTwip: null
};
/** mockup key-reference-summary 语义页面值（A4 + 上 3.0 / 下 2.5 / 左 2.8 / 右 2.6 cm） */
const MOCK_PAGE = {
    widthTwip: 11906,
    heightTwip: 16838,
    topTwip: 1701,
    bottomTwip: 1417,
    leftTwip: 1588,
    rightTwip: 1474,
    headerTwip: 851,
    footerTwip: 992
};
function requireSummaryOk(result) {
    if (!result.ok)
        throw new Error(`提取应成功，实际失败：${result.reason}`);
    return result.summary;
}
// ─── DOM 检查工具 ────────────────────────────────────────────────────────────
function childElementNames(el) {
    const names = [];
    for (let i = 0; i < el.childNodes.length; i++) {
        const node = el.childNodes[i];
        if (node.nodeType === 1)
            names.push(node.nodeName);
    }
    return names;
}
function childByName(el, name) {
    for (let i = 0; i < el.childNodes.length; i++) {
        const node = el.childNodes[i];
        if (node.nodeType === 1 && node.nodeName === name)
            return node;
    }
    return null;
}
function findStyleById(stylesRoot, styleId) {
    for (let i = 0; i < stylesRoot.childNodes.length; i++) {
        const node = stylesRoot.childNodes[i];
        if (node.nodeType === 1 && node.nodeName === 'w:style') {
            const el = node;
            if (el.getAttribute('w:styleId') === styleId)
                return el;
        }
    }
    return null;
}
/** 套用产物解包 → document / styles 根（断言前必需部件检查） */
function unpackResultBuffer(buffer) {
    const out = readDocxParts(buffer);
    if (!out.ok)
        throw new Error('产物应可解包');
    const documentRoot = readXml(out.parts, 'word/document.xml')?.documentElement;
    const stylesRoot = readXml(out.parts, 'word/styles.xml')?.documentElement;
    if (!documentRoot || !stylesRoot)
        throw new Error('产物应含 document / styles 部件');
    return { documentRoot, stylesRoot };
}
// ─── A 组：提取（extractReferenceProfile） ───────────────────────────────────
/** A 组模板：mockup 语义值；Heading 1 走 basedOn 链（Heading1 → HeadingBase → Normal → docDefaults） */
const SAMPLE_BODY = '<w:p><w:r><w:t>模板正文。</w:t></w:r></w:p>' +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>` +
    '<w:pgMar w:top="1701" w:bottom="1417" w:left="1588" w:right="1474" w:header="851" w:footer="992"/>' +
    '</w:sectPr>';
const SAMPLE_STYLES = '<w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:eastAsia="仿宋_GB2312"/><w:sz w:val="21"/>' +
    '</w:rPr></w:rPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/>' +
    '<w:pPr><w:spacing w:line="560" w:lineRule="exact"/><w:ind w:firstLineChars="200"/></w:pPr>' +
    '<w:rPr><w:rFonts w:eastAsia="仿宋_GB2312"/><w:sz w:val="32"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="HeadingBase"><w:name w:val="Heading Base"/>' +
    '<w:basedOn w:val="Normal"/>' +
    '<w:rPr><w:rFonts w:eastAsia="黑体"/><w:sz w:val="40"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/>' +
    '<w:basedOn w:val="HeadingBase"/>' +
    '<w:rPr><w:sz w:val="32"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="标题 2"/>' +
    '<w:rPr><w:rFonts w:eastAsia="楷体_GB2312"/><w:sz w:val="32"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="标题3"/>' +
    '<w:rPr><w:rFonts w:eastAsia="仿宋_GB2312"/><w:b/><w:sz w:val="32"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/>' +
    '<w:pPr><w:jc w:val="center"/></w:pPr>' +
    '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="方正小标宋简体"/><w:sz w:val="44"/></w:rPr></w:style>';
test('A1 完整模板：页面六项 twip + 六键 effective 合并（basedOn 链继承与显式覆盖）', () => {
    const result = extractReferenceProfile(buildFixture(SAMPLE_BODY, SAMPLE_STYLES));
    const summary = requireSummaryOk(result);
    assert.deepEqual(summary.page, MOCK_PAGE);
    // 正文：仿宋_GB2312 三号（32 半磅）固定值 28pt（560 twip）首行 2 字符
    assert.deepEqual(summary.styles.normal, styleFormat({
        fontEastAsia: '仿宋_GB2312',
        sizeHalfPt: 32,
        lineTwip: 560,
        lineRule: 'exact',
        firstLineChars: 200
    }));
    // Heading 1：字号显式覆盖链上 40（子优先）；字体 / 行距 / 首行从链上继承
    assert.deepEqual(summary.styles.heading1, styleFormat({
        fontEastAsia: '黑体',
        sizeHalfPt: 32,
        lineTwip: 560,
        lineRule: 'exact',
        firstLineChars: 200
    }));
    // Heading 2：中文名通道（'标题 2'）；无 basedOn → 仅自身 + docDefaults
    assert.deepEqual(summary.styles.heading2, styleFormat({ fontEastAsia: '楷体_GB2312', sizeHalfPt: 32 }));
    // Heading 3：中文名通道（'标题3'）+ w:b 无 val → bold true
    assert.deepEqual(summary.styles.heading3, styleFormat({ fontEastAsia: '仿宋_GB2312', bold: true, sizeHalfPt: 32 }));
    // Title：方正小标宋简体 二号 居中；ascii / hAnsi 通道独立
    assert.deepEqual(summary.styles.title, styleFormat({
        fontEastAsia: '方正小标宋简体',
        fontAscii: 'Times New Roman',
        fontHAnsi: 'Times New Roman',
        sizeHalfPt: 44,
        alignment: 'center'
    }));
    // 模板无 Heading 4 定义 → 键缺失（不伪造）
    assert.equal(summary.styles.heading4, undefined);
});
test('A2 缺失样式键：模板仅 Normal → title / heading1-4 均 undefined', () => {
    const stylesXml = '<w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/>' +
        '<w:rPr><w:sz w:val="24"/></w:rPr></w:style>';
    const result = extractReferenceProfile(buildFixture('<w:p><w:r><w:t>正文</w:t></w:r></w:p>', stylesXml));
    const summary = requireSummaryOk(result);
    assert.deepEqual(Object.keys(summary.styles), ['normal']);
    assert.equal(summary.styles.title, undefined);
    assert.equal(summary.styles.heading4, undefined);
});
test('A3 缺省继承：样式无 rPr 取 docDefaults；basedOn 指向不存在 styleId → 跳层不崩', () => {
    const stylesXml = '<w:docDefaults><w:rPrDefault><w:rPr>' +
        '<w:rFonts w:eastAsia="仿宋_GB2312"/><w:sz w:val="21"/>' +
        '</w:rPr></w:rPrDefault></w:docDefaults>' +
        '<w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/>' +
        '<w:basedOn w:val="GhostBase"/></w:style>';
    const result = extractReferenceProfile(buildFixture('<w:p><w:r><w:t>正文</w:t></w:r></w:p>', stylesXml));
    const summary = requireSummaryOk(result);
    assert.deepEqual(summary.styles.normal, styleFormat({ fontEastAsia: '仿宋_GB2312', sizeHalfPt: 21 }));
});
test('A4 防环：basedOn 循环（Heading1 → Heading2 → Heading1）解析终止且各取链上值', () => {
    const stylesXml = '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/>' +
        '<w:basedOn w:val="Heading2"/><w:rPr><w:sz w:val="32"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/>' +
        '<w:basedOn w:val="Heading1"/><w:rPr><w:rFonts w:eastAsia="黑体"/></w:rPr></w:style>';
    const result = extractReferenceProfile(buildFixture('<w:p><w:r><w:t>正文</w:t></w:r></w:p>', stylesXml));
    const summary = requireSummaryOk(result);
    assert.deepEqual(summary.styles.heading1, styleFormat({ fontEastAsia: '黑体', sizeHalfPt: 32 }));
    assert.deepEqual(summary.styles.heading2, styleFormat({ fontEastAsia: '黑体', sizeHalfPt: 32 }));
});
test('A5 白名单 by construction：产物 JSON 不含模板任何文字内容', () => {
    const body = '<w:p><w:r><w:t>张某某民间借贷案起诉状</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>页眉机密</w:t></w:r></w:p>';
    const stylesXml = '<w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/>' +
        '<w:rPr><w:sz w:val="24"/></w:rPr></w:style>' +
        '<w:style w:type="character" w:styleId="SecretChar"><w:name w:val="页眉机密"/></w:style>';
    const result = extractReferenceProfile(buildFixture(body, stylesXml));
    const summary = requireSummaryOk(result);
    const serialized = JSON.stringify(summary);
    assert.ok(!serialized.includes('张某某'), '产物不得含案名文字');
    assert.ok(!serialized.includes('民间借贷'), '产物不得含正文文字');
    assert.ok(!serialized.includes('页眉机密'), '产物不得含页眉文字');
    assert.ok(summary.styles.normal, '白名单样式键应正常解析');
});
test('A6 不可读：非 zip buffer → unreadable', () => {
    const result = extractReferenceProfile(Buffer.from('这不是一个 zip 文件', 'utf-8'));
    assert.deepEqual(result, { ok: false, reason: 'unreadable' });
});
test('A7 无可用样式：styles.xml 无任何白名单段落样式 → no-usable-styles', () => {
    const stylesXml = '<w:style w:type="character" w:styleId="Char"><w:name w:val="Char"/></w:style>';
    const result = extractReferenceProfile(buildFixture('<w:p><w:r><w:t>正文</w:t></w:r></w:p>', stylesXml));
    assert.deepEqual(result, { ok: false, reason: 'no-usable-styles' });
});
// ─── B 组：套用（applyReferenceProfile） ─────────────────────────────────────
/** B 组目标：A4 目标 + Normal（宋体小四）+ Heading 1（自定义值 + 段落级 sectPr + w:ins） */
const TARGET_BODY = '<w:p><w:r><w:t>正文一。</w:t></w:r></w:p>' +
    '<w:p><w:ins w:id="5" w:author="甲" w:date="2026-01-01T00:00:00Z"><w:r><w:t>修订文字</w:t></w:r></w:ins></w:p>' +
    '<w:p><w:pPr><w:sectPr><w:pgMar w:top="1440"/><w:cols w:space="425"/></w:sectPr></w:pPr>' +
    '<w:r><w:t>分节段落。</w:t></w:r></w:p>' +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:cols w:num="2"/></w:sectPr>';
const TARGET_STYLES = '<w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:eastAsia="宋体"/><w:sz w:val="21"/>' +
    '</w:rPr></w:rPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/>' +
    '<w:pPr><w:spacing w:line="360"/><w:ind w:firstLine="480" w:hanging="200"/></w:pPr>' +
    '<w:rPr><w:rFonts w:ascii="宋体" w:eastAsia="宋体" w:cs="宋体"/><w:sz w:val="24"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/>' +
    '<w:basedOn w:val="Normal"/>' +
    '<w:pPr><w:spacing w:line="360" w:before="120"/><w:ind w:firstLine="480" w:hanging="200"/><w:outlineLvl w:val="0"/></w:pPr>' +
    '<w:rPr><w:sz w:val="28"/></w:rPr></w:style>';
/** 全量摘要（页面 + 正文样式；B1/B4 用） */
const MOCK_SUMMARY = {
    page: MOCK_PAGE,
    styles: {
        normal: styleFormat({
            fontEastAsia: '仿宋_GB2312',
            fontAscii: '仿宋_GB2312',
            sizeHalfPt: 32,
            lineTwip: 560,
            lineRule: 'exact',
            firstLineChars: 200
        })
    }
};
test('B1 页面设置：双 sectPr 全字段改写 + 缺元素创建定位（pgSz 前于 pgMar）+ 其他字段保留', () => {
    const result = applyReferenceProfile(buildFixture(TARGET_BODY, TARGET_STYLES), MOCK_SUMMARY);
    if (!result.ok)
        throw new Error('套用应成功');
    assert.deepEqual(result.applied, ['页面设置', '正文']);
    const { documentRoot } = unpackResultBuffer(result.buffer);
    const sectPrs = Array.from(documentRoot.getElementsByTagName('w:sectPr'));
    assert.equal(sectPrs.length, 2);
    // 段落级：原仅 pgMar（缺 pgSz → 创建于 pgMar 前）；body 级：原仅 pgSz（缺 pgMar → 创建于 pgSz 后）
    for (const sectPr of sectPrs) {
        assert.deepEqual(childElementNames(sectPr), ['w:pgSz', 'w:pgMar', 'w:cols']);
        const pgSz = childByName(sectPr, 'w:pgSz');
        const pgMar = childByName(sectPr, 'w:pgMar');
        assert.equal(pgSz?.getAttribute('w:w'), '11906');
        assert.equal(pgSz?.getAttribute('w:h'), '16838');
        assert.equal(pgMar?.getAttribute('w:top'), '1701');
        assert.equal(pgMar?.getAttribute('w:bottom'), '1417');
        assert.equal(pgMar?.getAttribute('w:left'), '1588');
        assert.equal(pgMar?.getAttribute('w:right'), '1474');
        assert.equal(pgMar?.getAttribute('w:header'), '851');
        assert.equal(pgMar?.getAttribute('w:footer'), '992');
    }
    // 目标其他字段保留
    assert.equal(childByName(sectPrs[0], 'w:cols')?.getAttribute('w:space'), '425');
    assert.equal(childByName(sectPrs[1], 'w:cols')?.getAttribute('w:num'), '2');
});
test('B2 样式 materialize：rFonts 逐属性 / sz+szCs 同步 / 互斥清理 / 结构语义保留', () => {
    const summary = {
        page: EMPTY_PAGE,
        styles: {
            normal: styleFormat({
                fontEastAsia: '仿宋_GB2312',
                fontAscii: '仿宋_GB2312',
                sizeHalfPt: 32,
                lineTwip: 560,
                lineRule: 'exact',
                firstLineChars: 200
            }),
            heading1: styleFormat({
                sizeHalfPt: 32,
                lineTwip: 560,
                lineRule: 'exact',
                alignment: 'center',
                firstLineChars: 200
            })
        }
    };
    const result = applyReferenceProfile(buildFixture(TARGET_BODY, TARGET_STYLES), summary);
    if (!result.ok)
        throw new Error('套用应成功');
    assert.deepEqual(result.applied, ['Heading 1', '正文']);
    const { stylesRoot } = unpackResultBuffer(result.buffer);
    const normal = findStyleById(stylesRoot, 'Normal');
    const heading1 = findStyleById(stylesRoot, 'Heading1');
    if (!normal || !heading1)
        throw new Error('白名单样式应存在');
    // Normal rPr：ascii / eastAsia 重写；w:cs 属性保留；sz 改写 + szCs 创建（sz 在前）
    const normalRpr = childByName(normal, 'w:rPr');
    if (!normalRpr)
        throw new Error('Normal 应有 rPr');
    const fonts = childByName(normalRpr, 'w:rFonts');
    assert.equal(fonts?.getAttribute('w:ascii'), '仿宋_GB2312');
    assert.equal(fonts?.getAttribute('w:eastAsia'), '仿宋_GB2312');
    assert.equal(fonts?.getAttribute('w:cs'), '宋体');
    assert.equal(childByName(normalRpr, 'w:sz')?.getAttribute('w:val'), '32');
    assert.equal(childByName(normalRpr, 'w:szCs')?.getAttribute('w:val'), '32');
    const normalRprNames = childElementNames(normalRpr);
    assert.ok(normalRprNames.indexOf('w:sz') < normalRprNames.indexOf('w:szCs'));
    // Normal pPr：spacing 成对写入；首行组互斥清理（firstLineChars 写、firstLine/hanging 删）
    const normalPpr = childByName(normal, 'w:pPr');
    if (!normalPpr)
        throw new Error('Normal 应有 pPr');
    const normalSpacing = childByName(normalPpr, 'w:spacing');
    assert.equal(normalSpacing?.getAttribute('w:line'), '560');
    assert.equal(normalSpacing?.getAttribute('w:lineRule'), 'exact');
    const normalInd = childByName(normalPpr, 'w:ind');
    assert.equal(normalInd?.getAttribute('w:firstLineChars'), '200');
    assert.equal(normalInd?.hasAttribute('w:firstLine'), false);
    assert.equal(normalInd?.hasAttribute('w:hanging'), false);
    // Heading 1：basedOn / name / outlineLvl 保留；spacing before 保留 + line 改写；
    // jc 创建且落位 ind 之后、outlineLvl 之前；缩进互斥清理
    assert.equal(childByName(heading1, 'w:basedOn')?.getAttribute('w:val'), 'Normal');
    assert.equal(childByName(heading1, 'w:name')?.getAttribute('w:val'), 'heading 1');
    const headingPpr = childByName(heading1, 'w:pPr');
    if (!headingPpr)
        throw new Error('Heading 1 应有 pPr');
    const headingSpacing = childByName(headingPpr, 'w:spacing');
    assert.equal(headingSpacing?.getAttribute('w:line'), '560');
    assert.equal(headingSpacing?.getAttribute('w:lineRule'), 'exact');
    assert.equal(headingSpacing?.getAttribute('w:before'), '120');
    assert.equal(childByName(headingPpr, 'w:jc')?.getAttribute('w:val'), 'center');
    assert.equal(childByName(headingPpr, 'w:outlineLvl')?.getAttribute('w:val'), '0');
    assert.deepEqual(childElementNames(headingPpr), ['w:spacing', 'w:ind', 'w:jc', 'w:outlineLvl']);
    const headingInd = childByName(headingPpr, 'w:ind');
    assert.equal(headingInd?.getAttribute('w:firstLineChars'), '200');
    assert.equal(headingInd?.hasAttribute('w:firstLine'), false);
    assert.equal(headingInd?.hasAttribute('w:hanging'), false);
    // Heading 1 rPr：sz 改写 + szCs 创建
    const headingRpr = childByName(heading1, 'w:rPr');
    assert.equal(childByName(headingRpr, 'w:sz')?.getAttribute('w:val'), '32');
    assert.equal(childByName(headingRpr, 'w:szCs')?.getAttribute('w:val'), '32');
});
test('B3 双向缺失：模板缺键 / 目标缺键 → skipped 文案精确且目标不新增样式', () => {
    const summary = {
        page: EMPTY_PAGE,
        styles: {
            title: styleFormat({ sizeHalfPt: 44 }),
            heading4: styleFormat({ sizeHalfPt: 32 }),
            normal: styleFormat({ sizeHalfPt: 32 })
        }
    };
    const result = applyReferenceProfile(buildFixture(TARGET_BODY, TARGET_STYLES), summary);
    if (!result.ok)
        throw new Error('套用应成功');
    assert.deepEqual(result.applied, ['正文']);
    assert.deepEqual(result.skipped, [
        '「Title」：目标文档未定义该样式，已跳过',
        '「Heading 1」：模板未包含该样式，已跳过',
        '「Heading 2」：模板未包含该样式，已跳过',
        '「Heading 3」：模板未包含该样式，已跳过',
        '「Heading 4」：目标文档未定义该样式，已跳过'
    ]);
    // 目标 styles.xml 未新增 Title 元素
    const { stylesRoot } = unpackResultBuffer(result.buffer);
    assert.equal(findStyleById(stylesRoot, 'Title'), null);
});
test('B4 文字零改动：全部 w:t 文本序全等；w:ins 修订节点原样保留', () => {
    const result = applyReferenceProfile(buildFixture(TARGET_BODY, TARGET_STYLES), MOCK_SUMMARY);
    if (!result.ok)
        throw new Error('套用应成功');
    const { documentRoot } = unpackResultBuffer(result.buffer);
    const texts = Array.from(documentRoot.getElementsByTagName('w:t')).map((node) => node.textContent);
    assert.deepEqual(texts, ['正文一。', '修订文字', '分节段落。']);
    const insList = Array.from(documentRoot.getElementsByTagName('w:ins'));
    assert.equal(insList.length, 1);
    assert.equal(insList[0].getAttribute('w:id'), '5');
    assert.equal(insList[0].getAttribute('w:author'), '甲');
});
test('B5 空摘要边界：page 全 null → 仅样式改写，applied 不含「页面设置」', () => {
    const summary = {
        page: EMPTY_PAGE,
        styles: { normal: styleFormat({ sizeHalfPt: 32 }) }
    };
    const result = applyReferenceProfile(buildFixture(TARGET_BODY, TARGET_STYLES), summary);
    if (!result.ok)
        throw new Error('套用应成功');
    assert.deepEqual(result.applied, ['正文']);
    const { documentRoot, stylesRoot } = unpackResultBuffer(result.buffer);
    // document.xml 未改写：段落级 sectPr 保持原样（pgMar 仅 top、无 pgSz）
    const sectPrs = Array.from(documentRoot.getElementsByTagName('w:sectPr'));
    assert.deepEqual(childElementNames(sectPrs[0]), ['w:pgMar', 'w:cols']);
    assert.equal(childByName(sectPrs[0], 'w:pgMar')?.getAttribute('w:top'), '1440');
    // 样式改写生效
    const normal = findStyleById(stylesRoot, 'Normal');
    assert.equal(childByName(childByName(normal, 'w:rPr'), 'w:sz')?.getAttribute('w:val'), '32');
});
test('B6 不可读：非 zip 目标 buffer → unreadable', () => {
    const result = applyReferenceProfile(Buffer.from('这不是一个 docx', 'utf-8'), MOCK_SUMMARY);
    assert.deepEqual(result, { ok: false, reason: 'unreadable' });
});
test('B7 无 sectPr 目标：创建 body 级 sectPr（末元素）并写入页面字段，applied 含「页面设置」', () => {
    const bodyNoSectPr = '<w:p><w:r><w:t>无节文档。</w:t></w:r></w:p>';
    const result = applyReferenceProfile(buildFixture(bodyNoSectPr, TARGET_STYLES), MOCK_SUMMARY);
    if (!result.ok)
        throw new Error('套用应成功');
    assert.deepEqual(result.applied, ['页面设置', '正文']);
    const { documentRoot } = unpackResultBuffer(result.buffer);
    const body = documentRoot.getElementsByTagName('w:body')[0];
    assert.deepEqual(childElementNames(body), ['w:p', 'w:sectPr']); // 创建为 body 末元素
    const sectPr = childByName(body, 'w:sectPr');
    if (!sectPr)
        throw new Error('应创建 body 级 sectPr');
    assert.deepEqual(childElementNames(sectPr), ['w:pgSz', 'w:pgMar']);
    assert.equal(childByName(sectPr, 'w:pgSz')?.getAttribute('w:w'), '11906');
    assert.equal(childByName(sectPr, 'w:pgSz')?.getAttribute('w:h'), '16838');
    assert.equal(childByName(sectPr, 'w:pgMar')?.getAttribute('w:top'), '1701');
    assert.equal(childByName(sectPr, 'w:pgMar')?.getAttribute('w:bottom'), '1417');
    // 文字零改动
    const texts = Array.from(documentRoot.getElementsByTagName('w:t')).map((node) => node.textContent);
    assert.deepEqual(texts, ['无节文档。']);
});
test('B8 无 sectPr 且空摘要：不创建节点（零结构新增）', () => {
    const bodyNoSectPr = '<w:p><w:r><w:t>无节文档。</w:t></w:r></w:p>';
    const summary = {
        page: EMPTY_PAGE,
        styles: { normal: styleFormat({ sizeHalfPt: 32 }) }
    };
    const result = applyReferenceProfile(buildFixture(bodyNoSectPr, TARGET_STYLES), summary);
    if (!result.ok)
        throw new Error('套用应成功');
    assert.deepEqual(result.applied, ['正文']);
    const { documentRoot } = unpackResultBuffer(result.buffer);
    const body = documentRoot.getElementsByTagName('w:body')[0];
    assert.deepEqual(childElementNames(body), ['w:p']); // page 全 null → 不创建
});
