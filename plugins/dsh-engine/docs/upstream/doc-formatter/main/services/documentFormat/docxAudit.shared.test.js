/**
 * docxAudit.shared 单测（Story fmt-1-2 §9.2）
 *
 * fixture 技法：AdmZip 手拼最小合规 docx（数值数据驱动自 PROFILE_RULES['litigation']，
 * 零硬编码），逐用例变异注入缺陷。覆盖：合规基线 / 17 个 severity+soft 代表用例 /
 * contract 档数据驱动 / 仅 info 合规 / 损坏不崩溃 / SHA256 只读 / summary 一致性 /
 * 结构快照 / markdown 输出。
 *
 * adm-zip 为无类型声明的 CJS 包，测试内沿用 createRequire 动态加载
 * （同 markdownToDocx.test.ts / exportService.test.ts 先例）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { auditReportToMarkdown, collectCleanupPreview, inspectDocxBuffer } from './docxAudit.shared.js';
import { readDocxParts, readXml } from './docxPackage.shared.js';
import { PROFILE_RULES } from './formatProfiles.shared.js';
const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
// ─── fixture 组装（数值一律读 PROFILE_RULES，AD-1 零数值复制） ────────────────
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
function xmlDecl(content) {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${content}`;
}
/** cm → twip（与引擎 DXA_PER_CM 同源换算；round 保证 twip→cm 往返无损） */
function cmToTwip(cm) {
    return Math.round((cm * 1440) / 2.54);
}
const LITIGATION = PROFILE_RULES.litigation;
/** docDefaults rPr：字体 / 字号取档位数值（sz 半点 = pt × 2） */
function defaultDocDefaultsRpr() {
    return (`<w:rFonts w:ascii="${LITIGATION.bodyFont.latin}" w:hAnsi="${LITIGATION.bodyFont.latin}"` +
        ` w:eastAsia="${LITIGATION.bodyFont.eastAsia}"/>` +
        `<w:sz w:val="${LITIGATION.bodySizePt * 2}"/>`);
}
function pgMarOf(margins, overrides = {}) {
    const top = overrides.top ?? cmToTwip(margins.topCm);
    const right = overrides.right ?? cmToTwip(margins.rightCm);
    const bottom = overrides.bottom ?? cmToTwip(margins.bottomCm);
    const left = overrides.left ?? cmToTwip(margins.leftCm);
    return (`<w:pgMar w:top="${top}" w:right="${right}" w:bottom="${bottom}" w:left="${left}"` +
        ' w:header="851" w:footer="992" w:gutter="0"/>');
}
/** A4 节属性（纸张 / 边距取档位数值） */
function defaultSectPr() {
    return (`<w:sectPr><w:pgSz w:w="${LITIGATION.paper.widthTwip}" w:h="${LITIGATION.paper.heightTwip}"/>` +
        `${pgMarOf(LITIGATION.margins)}</w:sectPr>`);
}
const COMPLIANT_BODY_PARAGRAPHS = '<w:p><w:r><w:t>原告：张三，男，汉族。</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>被告：李四，男，汉族。</w:t></w:r></w:p>';
/** 清理预览注入样本：伪缩进 / 行尾空格 / 空段 / 手打编号 各 1 */
const CLEANUP_SAMPLE_BODY = '<w:p><w:r><w:t>　　段首全角缩进段。</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>行尾空格段　</w:t></w:r></w:p>' +
    '<w:p/>' +
    '<w:p><w:r><w:t>1. 手打编号段</w:t></w:r></w:p>';
const COMMENTS_PART = {
    name: 'word/comments.xml',
    content: xmlDecl(`<w:comments ${W_NS}><w:comment w:id="1" w:author="甲" w:date="2026-01-01T00:00:00Z">` +
        '<w:p><w:r><w:t>请核对金额</w:t></w:r></w:p></w:comment></w:comments>')
};
const CORE_PART = {
    name: 'docProps/core.xml',
    content: xmlDecl('<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
        'xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>张三</dc:creator></cp:coreProperties>')
};
function makeCompliantDocx(options = {}) {
    const zip = new AdmZip();
    zip.addFile('[Content_Types].xml', Buffer.from(xmlDecl('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'), 'utf-8'));
    zip.addFile('_rels/.rels', Buffer.from(xmlDecl('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>'), 'utf-8'));
    const bodyChildren = options.bodyChildren ?? COMPLIANT_BODY_PARAGRAPHS + defaultSectPr();
    zip.addFile('word/document.xml', Buffer.from(xmlDecl(`<w:document ${W_NS}><w:body>${bodyChildren}</w:body></w:document>`), 'utf-8'));
    if (!options.omitStyles) {
        const stylesContent = options.stylesContent ??
            `<w:styles ${W_NS}><w:docDefaults><w:rPrDefault><w:rPr>${options.docDefaultsRpr ?? defaultDocDefaultsRpr()}</w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>` +
                '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>';
        zip.addFile('word/styles.xml', Buffer.from(xmlDecl(stylesContent), 'utf-8'));
    }
    for (const part of options.extraParts ?? []) {
        zip.addFile(part.name, Buffer.from(part.content, 'utf-8'));
    }
    return zip.toBuffer();
}
// ─── 断言 helper ─────────────────────────────────────────────────────────────
function findingOf(report, code) {
    const finding = report.findings.find((item) => item.code === code);
    if (!finding) {
        throw new Error(`缺少 finding：${code}；实际 codes：${report.findings.map((item) => item.code).join(',')}`);
    }
    return finding;
}
function assertSummaryConsistent(report) {
    let error = 0;
    let warning = 0;
    let info = 0;
    for (const item of report.findings) {
        if (item.severity === 'error')
            error += 1;
        else if (item.severity === 'warning')
            warning += 1;
        else
            info += 1;
    }
    assert.equal(report.summary.error, error);
    assert.equal(report.summary.warning, warning);
    assert.equal(report.summary.info, info);
    assert.equal(report.summary.compliant, error === 0 && warning === 0);
}
// ─── 合规基线 ────────────────────────────────────────────────────────────────
test('合规基线：litigation 档数值构造 → compliant 且零 findings', () => {
    const report = inspectDocxBuffer(makeCompliantDocx(), 'litigation');
    assert.equal(report.summary.compliant, true);
    assert.equal(report.findings.length, 0);
});
// ─── severity / soft 代表用例（每断言 code + severity + soft） ───────────────
test('缺 styles.xml → missing-styles error', () => {
    const report = inspectDocxBuffer(makeCompliantDocx({ omitStyles: true }), 'litigation');
    const finding = findingOf(report, 'missing-styles');
    assert.equal(finding.severity, 'error');
    assert.ok(!finding.soft);
});
test('rPrDefault 存在但空 → 不早退 missing-normal-style，逐项报三缺（1:1 脚本 if not baseline）', () => {
    const buffer = makeCompliantDocx({
        stylesContent: `<w:styles ${W_NS}><w:docDefaults><w:rPrDefault><w:rPr/></w:rPrDefault></w:docDefaults></w:styles>`
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    assert.ok(!report.findings.some((f) => f.code === 'missing-normal-style'));
    assert.equal(findingOf(report, 'missing-cjk-font').severity, 'warning');
    findingOf(report, 'missing-latin-font');
    findingOf(report, 'missing-body-size');
});
test('无 docDefaults 且无 Normal → missing-normal-style 单项早退', () => {
    const buffer = makeCompliantDocx({ stylesContent: `<w:styles ${W_NS}/>` });
    const report = inspectDocxBuffer(buffer, 'litigation');
    assert.equal(findingOf(report, 'missing-normal-style').severity, 'warning');
    assert.ok(!report.findings.some((f) => f.code === 'missing-cjk-font'));
});
test('节无 pgSz → missing-page-size error', () => {
    const buffer = makeCompliantDocx({
        bodyChildren: COMPLIANT_BODY_PARAGRAPHS + `<w:sectPr>${pgMarOf(LITIGATION.margins)}</w:sectPr>`
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    const finding = findingOf(report, 'missing-page-size');
    assert.equal(finding.severity, 'error');
    assert.ok(finding.location.includes('第 1 节'));
});
test('Letter 纸张 → non-a4 warning', () => {
    const buffer = makeCompliantDocx({
        bodyChildren: COMPLIANT_BODY_PARAGRAPHS +
            '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/>' +
            `${pgMarOf(LITIGATION.margins)}</w:sectPr>`
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    const finding = findingOf(report, 'non-a4');
    assert.equal(finding.severity, 'warning');
    assert.ok(finding.message.includes('A4'));
});
test('A4 临界带 20.75 cm：round(x,1) 半取偶进位 20.8 → 不误报 non-a4', () => {
    const buffer = makeCompliantDocx({
        bodyChildren: COMPLIANT_BODY_PARAGRAPHS +
            `<w:sectPr><w:pgSz w:w="${cmToTwip(20.75)}" w:h="${LITIGATION.paper.heightTwip}"/>` +
            `${pgMarOf(LITIGATION.margins)}</w:sectPr>`
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    assert.ok(!report.findings.some((f) => f.code === 'non-a4'));
});
test('A4 临界带 21.25 cm：round(x,1) 半取偶不进位 21.2 → 不误报 non-a4', () => {
    const buffer = makeCompliantDocx({
        bodyChildren: COMPLIANT_BODY_PARAGRAPHS +
            `<w:sectPr><w:pgSz w:w="${cmToTwip(21.25)}" w:h="${LITIGATION.paper.heightTwip}"/>` +
            `${pgMarOf(LITIGATION.margins)}</w:sectPr>`
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    assert.ok(!report.findings.some((f) => f.code === 'non-a4'));
});
test('页边距偏离档位 1cm → profile-margins warning + soft', () => {
    const buffer = makeCompliantDocx({
        bodyChildren: COMPLIANT_BODY_PARAGRAPHS +
            `<w:sectPr><w:pgSz w:w="${LITIGATION.paper.widthTwip}" w:h="${LITIGATION.paper.heightTwip}"/>` +
            `${pgMarOf(LITIGATION.margins, { top: cmToTwip(LITIGATION.margins.topCm + 1) })}</w:sectPr>`
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    const finding = findingOf(report, 'profile-margins');
    assert.equal(finding.severity, 'warning');
    assert.equal(finding.soft, true);
    // 软警告不构成不合规的反面：error/warning 存在即不合规
    assert.equal(report.summary.compliant, false);
});
test('docDefaults 无 eastAsia → missing-cjk-font warning', () => {
    const buffer = makeCompliantDocx({
        docDefaultsRpr: `<w:rFonts w:ascii="${LITIGATION.bodyFont.latin}" w:hAnsi="${LITIGATION.bodyFont.latin}"/>` +
            `<w:sz w:val="${LITIGATION.bodySizePt * 2}"/>`
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    const finding = findingOf(report, 'missing-cjk-font');
    assert.equal(finding.severity, 'warning');
});
test('正文楷体（白名单外）→ unexpected-cjk-font warning', () => {
    const buffer = makeCompliantDocx({
        docDefaultsRpr: `<w:rFonts w:ascii="${LITIGATION.bodyFont.latin}" w:hAnsi="${LITIGATION.bodyFont.latin}" w:eastAsia="楷体"/>` +
            `<w:sz w:val="${LITIGATION.bodySizePt * 2}"/>`
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    const finding = findingOf(report, 'unexpected-cjk-font');
    assert.equal(finding.severity, 'warning');
    assert.ok(finding.message.includes('楷体'));
});
test('正文 16pt → profile-body-size warning + soft', () => {
    const buffer = makeCompliantDocx({
        docDefaultsRpr: `<w:rFonts w:ascii="${LITIGATION.bodyFont.latin}" w:hAnsi="${LITIGATION.bodyFont.latin}"` +
            ` w:eastAsia="${LITIGATION.bodyFont.eastAsia}"/><w:sz w:val="32"/>`
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    const finding = findingOf(report, 'profile-body-size');
    assert.equal(finding.severity, 'warning');
    assert.equal(finding.soft, true);
});
test('12 段全空（超阈值）→ empty-paragraphs warning', () => {
    const buffer = makeCompliantDocx({ bodyChildren: '<w:p/>'.repeat(12) + defaultSectPr() });
    const report = inspectDocxBuffer(buffer, 'litigation');
    const finding = findingOf(report, 'empty-paragraphs');
    assert.equal(finding.severity, 'warning');
    assert.equal(report.paragraphs.emptyParagraphCount, 12);
});
test('w:vanish → hidden-text warning', () => {
    const buffer = makeCompliantDocx({
        bodyChildren: '<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>含隐藏文字的段落</w:t></w:r></w:p>' +
            defaultSectPr()
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    const finding = findingOf(report, 'hidden-text');
    assert.equal(finding.severity, 'warning');
});
test('w:ins 修订 → tracked-changes warning', () => {
    const buffer = makeCompliantDocx({
        bodyChildren: '<w:p><w:ins w:id="1" w:author="甲" w:date="2026-01-01T00:00:00Z">' +
            '<w:r><w:t>插入内容</w:t></w:r></w:ins></w:p>' +
            defaultSectPr()
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    const finding = findingOf(report, 'tracked-changes');
    assert.equal(finding.severity, 'warning');
});
test('comments.xml 1 条批注 → comments warning（readXml 惰性解析路径）', () => {
    const buffer = makeCompliantDocx({ extraParts: [COMMENTS_PART] });
    const report = inspectDocxBuffer(buffer, 'litigation');
    const finding = findingOf(report, 'comments');
    assert.equal(finding.severity, 'warning');
    assert.ok(finding.message.includes('1 条批注'));
});
test('连续 3 个全角空格 → space-alignment info', () => {
    const buffer = makeCompliantDocx({
        bodyChildren: '<w:p><w:r><w:t>左　　　右</w:t></w:r></w:p>' + defaultSectPr()
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    const finding = findingOf(report, 'space-alignment');
    assert.equal(finding.severity, 'info');
});
test('「一、」开头无 numPr → fake-numbering info', () => {
    const buffer = makeCompliantDocx({
        bodyChildren: '<w:p><w:r><w:t>一、诉讼请求</w:t></w:r></w:p>' + defaultSectPr()
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    const finding = findingOf(report, 'fake-numbering');
    assert.equal(finding.severity, 'info');
});
test('core.xml 含 creator → metadata info', () => {
    const buffer = makeCompliantDocx({ extraParts: [CORE_PART] });
    const report = inspectDocxBuffer(buffer, 'litigation');
    const finding = findingOf(report, 'metadata');
    assert.equal(finding.severity, 'info');
});
test('显式 w:line 240（1 倍，偏离 1.5 档）→ profile-line-spacing warning', () => {
    const buffer = makeCompliantDocx({
        bodyChildren: '<w:p><w:pPr><w:spacing w:line="240" w:lineRule="auto"/></w:pPr>' +
            '<w:r><w:t>行距偏小的段落</w:t></w:r></w:p>' +
            defaultSectPr()
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    const finding = findingOf(report, 'profile-line-spacing');
    assert.equal(finding.severity, 'warning');
    assert.ok(finding.message.includes('第 1 段'));
});
test('显式 firstLineChars 400（4 字符，偏离 2 字符档）→ profile-indent warning', () => {
    const buffer = makeCompliantDocx({
        bodyChildren: '<w:p><w:pPr><w:ind w:firstLineChars="400"/></w:pPr>' +
            '<w:r><w:t>缩进偏大的段落</w:t></w:r></w:p>' +
            defaultSectPr()
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    const finding = findingOf(report, 'profile-indent');
    assert.equal(finding.severity, 'warning');
});
test('w:object 嵌入对象 → embedded-object info', () => {
    const buffer = makeCompliantDocx({
        bodyChildren: '<w:p><w:r><w:object/></w:r></w:p>' + defaultSectPr()
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    const finding = findingOf(report, 'embedded-object');
    assert.equal(finding.severity, 'info');
});
// ─── 数据驱动（防数值硬编码） ────────────────────────────────────────────────
test('contract 档页边距偏离：期望值读 PROFILE_RULES（改档位数据即改断言口径）', () => {
    const ruleSet = PROFILE_RULES.contract;
    const sectPr = `<w:sectPr><w:pgSz w:w="${ruleSet.paper.widthTwip}" w:h="${ruleSet.paper.heightTwip}"/>` +
        `${pgMarOf(ruleSet.margins, { top: cmToTwip(ruleSet.margins.topCm + 1) })}</w:sectPr>`;
    const buffer = makeCompliantDocx({ bodyChildren: COMPLIANT_BODY_PARAGRAPHS + sectPr });
    const report = inspectDocxBuffer(buffer, 'contract');
    const finding = findingOf(report, 'profile-margins');
    assert.equal(finding.severity, 'warning');
    assert.equal(finding.soft, true);
    // message 的期望值来自档位数据本身
    assert.ok(finding.message.includes(String(ruleSet.margins.topCm)));
});
// ─── 合规判定 / 损坏 / 只读 / 一致性 ─────────────────────────────────────────
test('仅 info 的样本 → compliant true 且 info > 0', () => {
    const buffer = makeCompliantDocx({
        bodyChildren: '<w:p><w:r><w:t>一、诉讼请求</w:t></w:r></w:p>' + defaultSectPr()
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    assert.equal(report.summary.compliant, true);
    assert.ok(report.summary.info > 0);
    assert.equal(report.summary.error, 0);
    assert.equal(report.summary.warning, 0);
});
test('损坏 buffer 不崩溃：invalid-docx error 且 compliant false', () => {
    const report = inspectDocxBuffer(Buffer.from('definitely not a zip archive'), 'litigation');
    assert.equal(report.findings[0]?.code, 'invalid-docx');
    assert.equal(report.findings[0]?.severity, 'error');
    assert.equal(report.summary.compliant, false);
    assertSummaryConsistent(report);
});
test('只读红线：检查前后 buffer SHA256 全等', () => {
    const buffer = makeCompliantDocx({ extraParts: [COMMENTS_PART, CORE_PART] });
    const before = createHash('sha256').update(buffer).digest('hex');
    inspectDocxBuffer(buffer, 'litigation');
    const after = createHash('sha256').update(buffer).digest('hex');
    assert.equal(after, before);
});
test('summary 一致性：error/warning/info 计数等于 findings 分组计数', () => {
    const compliant = inspectDocxBuffer(makeCompliantDocx(), 'litigation');
    assertSummaryConsistent(compliant);
    const contractRuleSet = PROFILE_RULES.contract;
    const deviated = `<w:sectPr><w:pgSz w:w="${contractRuleSet.paper.widthTwip}" w:h="${contractRuleSet.paper.heightTwip}"/>` +
        `${pgMarOf(contractRuleSet.margins, { top: cmToTwip(contractRuleSet.margins.topCm + 2) })}</w:sectPr>`;
    const marginsDeviated = inspectDocxBuffer(makeCompliantDocx({ bodyChildren: COMPLIANT_BODY_PARAGRAPHS + deviated }), 'contract');
    assertSummaryConsistent(marginsDeviated);
    const broken = inspectDocxBuffer(Buffer.from('broken'), 'litigation');
    assertSummaryConsistent(broken);
});
// ─── 结构快照 ────────────────────────────────────────────────────────────────
test('结构快照：sections 数值 / styleUsage 计数 / cleanupPreview 四类计数', () => {
    const buffer = makeCompliantDocx({ bodyChildren: CLEANUP_SAMPLE_BODY + defaultSectPr() });
    const report = inspectDocxBuffer(buffer, 'litigation');
    assert.equal(report.sections.length, 1);
    const section = report.sections[0];
    if (!section)
        throw new Error('应有 1 个节');
    assert.equal(section.pageWidthCm, 21);
    assert.equal(section.pageHeightCm, 29.7);
    assert.deepEqual(section.marginsCm, {
        top: LITIGATION.margins.topCm,
        bottom: LITIGATION.margins.bottomCm,
        left: LITIGATION.margins.leftCm,
        right: LITIGATION.margins.rightCm
    });
    assert.equal(report.paragraphs.total, 4);
    assert.deepEqual(report.paragraphs.styleUsage, [{ styleId: '(none)', styleName: '', count: 4 }]);
    assert.equal(report.paragraphs.fakeIndentCount, 1);
    assert.equal(report.paragraphs.trailingSpaceCount, 1);
    assert.equal(report.paragraphs.emptyParagraphCount, 1);
    assert.equal(report.paragraphs.fakeNumberingCount, 1);
    assert.equal(report.paragraphs.spaceAlignmentCount, 0);
    assert.deepEqual(report.cleanupPreview, {
        fakeIndent: 1,
        trailingSpace: 1,
        emptyParagraph: 1,
        fakeNumbering: 1
    });
});
test('伪缩进口径：Heading / Title 段首空格不计，普通段计（非标题排除）', () => {
    const headingFakeIndent = '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>　　标题段首全角缩进</w:t></w:r></w:p>' +
        '<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>　　题名段首全角缩进</w:t></w:r></w:p>';
    const plainFakeIndent = '<w:p><w:r><w:t>　　正文段首全角缩进</w:t></w:r></w:p>';
    const buffer = makeCompliantDocx({
        bodyChildren: headingFakeIndent + plainFakeIndent + defaultSectPr()
    });
    const report = inspectDocxBuffer(buffer, 'litigation');
    assert.equal(report.paragraphs.fakeIndentCount, 1);
    assert.equal(report.cleanupPreview.fakeIndent, 1);
});
test('collectCleanupPreview：独立导出与 report.cleanupPreview 同口径', () => {
    const result = readDocxParts(makeCompliantDocx({ bodyChildren: CLEANUP_SAMPLE_BODY + defaultSectPr() }));
    if (!result.ok)
        throw new Error('fixture 应合法');
    const doc = readXml(result.parts, 'word/document.xml');
    if (!doc)
        throw new Error('document.xml 应可解析');
    const body = doc.getElementsByTagName('w:body')[0];
    if (!body)
        throw new Error('body 应存在');
    assert.deepEqual(collectCleanupPreview(body), {
        fakeIndent: 1,
        trailingSpace: 1,
        emptyParagraph: 1,
        fakeNumbering: 1
    });
});
// ─── auditReportToMarkdown ───────────────────────────────────────────────────
test('auditReportToMarkdown：三分组 checkbox / soft 标注 / 清理预览四行 / 落款', () => {
    const report = {
        baseline: {
            defaultFontEastAsia: '宋体',
            defaultFontLatin: 'Times New Roman',
            normalFontEastAsia: null,
            normalFontLatin: null,
            bodySizePt: 12
        },
        sections: [
            {
                index: 1,
                pageWidthCm: 21,
                pageHeightCm: 29.7,
                marginsCm: { top: 2.54, bottom: 2.54, left: 3.18, right: 3.18 }
            }
        ],
        paragraphs: {
            total: 2,
            styleUsage: [],
            fakeIndentCount: 1,
            trailingSpaceCount: 2,
            emptyParagraphCount: 3,
            fakeNumberingCount: 4,
            spaceAlignmentCount: 0
        },
        tables: [],
        findings: [
            {
                severity: 'error',
                code: 'missing-page-size',
                message: '节未显式设置纸张尺寸。',
                location: 'word/document.xml · 第 1 节'
            },
            {
                severity: 'warning',
                code: 'profile-margins',
                message: '页边距偏离档位规范值。',
                location: 'word/document.xml · 第 1 节',
                soft: true
            },
            {
                severity: 'info',
                code: 'metadata',
                message: '文档包含作者/最后修改者元数据；对外交付时检查是否需要清理。',
                location: ''
            }
        ],
        summary: { error: 1, warning: 1, info: 1, compliant: false },
        cleanupPreview: { fakeIndent: 1, trailingSpace: 2, emptyParagraph: 3, fakeNumbering: 4 }
    };
    const markdown = auditReportToMarkdown(report, {
        fileName: '起诉状.docx',
        profileName: '诉讼文书档',
        profileState: '自动匹配',
        savedAt: '2026-10-06 10:00:00'
    });
    assert.ok(markdown.includes('# 格式检查报告：起诉状.docx'));
    assert.ok(markdown.includes('- 排版规范：诉讼文书档（自动匹配）'));
    assert.ok(markdown.includes('- 检查时间：2026-10-06 10:00:00'));
    assert.ok(markdown.includes('- 结论：检查完成：3 项差异（错误 1 / 警告 1 / 提示 1）'));
    assert.ok(markdown.includes('## 错误（1）'));
    assert.ok(markdown.includes('## 警告（1）'));
    assert.ok(markdown.includes('## 提示（1）'));
    assert.ok(markdown.includes('- [ ] 节未显式设置纸张尺寸。（word/document.xml · 第 1 节）'));
    assert.ok(markdown.includes('（按模板排版可忽略）'));
    assert.ok(markdown.includes('## 排版清理清单'));
    assert.ok(markdown.includes('- 段首空格（伪缩进）：1 处'));
    assert.ok(markdown.includes('- 行尾空格：2 处'));
    assert.ok(markdown.includes('- 纯空段：3 处'));
    assert.ok(markdown.includes('- 手打编号：4 处'));
    assert.ok(markdown.includes('本报告为只读检查结论，原件未改动。'));
});
test('auditReportToMarkdown：合规报告为合规文案且空分组不输出', () => {
    const compliant = inspectDocxBuffer(makeCompliantDocx(), 'litigation');
    const markdown = auditReportToMarkdown(compliant, {
        fileName: '答辩状.docx',
        profileName: '诉讼文书档',
        profileState: '自动匹配',
        savedAt: '2026-10-06 10:00:00'
    });
    assert.ok(markdown.includes('# 格式检查报告：答辩状.docx'));
    assert.ok(markdown.includes('- 结论：已合规：未发现需处理的格式差异'));
    assert.ok(!markdown.includes('## 错误'));
    assert.ok(!markdown.includes('## 警告'));
    assert.ok(!markdown.includes('## 提示'));
    assert.ok(!markdown.includes('## 不可安全处理'));
    assert.ok(markdown.includes('## 排版清理清单'));
    assert.ok(markdown.includes('本报告为只读检查结论，原件未改动。'));
});
test('auditReportToMarkdown：不可安全处理区 v2 标题与聚合行', () => {
    const report = {
        baseline: {
            defaultFontEastAsia: '宋体',
            defaultFontLatin: 'Times New Roman',
            normalFontEastAsia: null,
            normalFontLatin: null,
            bodySizePt: 12
        },
        sections: [],
        paragraphs: {
            total: 0,
            styleUsage: [],
            fakeIndentCount: 0,
            trailingSpaceCount: 0,
            emptyParagraphCount: 0,
            fakeNumberingCount: 0,
            spaceAlignmentCount: 0
        },
        tables: [],
        findings: [
            {
                severity: 'warning',
                code: 'tracked-changes',
                message: '文档包含修订痕迹。',
                location: ''
            },
            {
                severity: 'warning',
                code: 'comments',
                message: '文档包含批注。',
                location: ''
            },
            {
                severity: 'info',
                code: 'field-complex',
                message: '检测到复杂域（TOC/PAGE 之外）；按规范排版不处理。',
                location: ''
            }
        ],
        summary: { error: 0, warning: 2, info: 1, compliant: false },
        cleanupPreview: { fakeIndent: 0, trailingSpace: 0, emptyParagraph: 0, fakeNumbering: 0 }
    };
    const markdown = auditReportToMarkdown(report, {
        fileName: '代理词.docx',
        profileName: '诉讼文书档',
        profileState: '已手动',
        savedAt: '2026-10-07 09:00:00'
    });
    assert.ok(markdown.includes('## 不可安全处理 · 共 3 处'));
    assert.ok(markdown.includes('- 修订痕迹：1 处'));
    assert.ok(markdown.includes('- 批注：1 处'));
    assert.ok(markdown.includes('- 其他自动字段：1 处'));
    assert.ok(markdown.includes('## 排版清理清单'));
});
