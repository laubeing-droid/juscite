/**
 * docxRender 纯构建单测（Story fmt-2-1 §8.1）
 *
 * 覆盖：六档 docDefaults（eastAsia 字体 / 中西分设 / 字号 / 行距）、
 * H1–H6 全量重定义（outlineLevel 防丢大纲 / color 000000 防蓝色残留）、
 * 标题字体白名单并集（NFR 不崩版）、节属性（A4 11906×16838 + 档位页边距 cm→twip）、
 * 页脚（Footer + 单段）、落款与大标题段落构建。
 *
 * 全部期望值由 PROFILE_RULES 单源数据推导，不复制档位数值。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Footer, Paragraph, convertMillimetersToTwip } from 'docx';
import { FANGSONG_CJK, FORMAT_PROFILE_IDS, HEI_CJK, KAI_CJK, PROFILE_RULES, SERIF_CJK, XIAOBIAOSONG_CJK } from './formatProfiles.shared.js';
import { buildDocumentOptions, buildDocumentTitleParagraph, buildSignatureParagraphs } from './docxRender.shared.js';
// ── 测试工具 ────────────────────────────────────────────────────────────────
/** NumRange 取值复算（与实现同语义、独立推导）：number 直接用，区间取 preferred */
function resolveNum(v) {
    return typeof v === 'number' ? v : v.preferred;
}
/** H1–H6 各级标题规则：1→h1、2→h2、3/4/5/6→h3（不发明阶梯） */
function headingRuleOf(rule, level) {
    if (level === 1)
        return rule.headings.h1;
    if (level === 2)
        return rule.headings.h2;
    return rule.headings.h3;
}
function defaultsOf(profileId) {
    const defaults = buildDocumentOptions(profileId).styles.default;
    assert.ok(defaults, `${profileId}: styles.default 必须存在`);
    return defaults;
}
function docDefaultsOf(profileId) {
    const defaults = defaultsOf(profileId).document;
    assert.ok(defaults, `${profileId}: docDefaults 必须存在`);
    return defaults;
}
/** font 必须为 { ascii, hAnsi, eastAsia } 结构（中西分设契约） */
function fontAttrsOf(holder) {
    const font = holder?.font;
    assert.ok(font && typeof font === 'object', 'font 必须是 { ascii, hAnsi, eastAsia } 结构');
    return font;
}
// ── A. docDefaults 与行距 ───────────────────────────────────────────────────
test('A. 六档 docDefaults：eastAsia 中西分设 + 字号 half-point', () => {
    for (const profileId of FORMAT_PROFILE_IDS) {
        const rule = PROFILE_RULES[profileId];
        const run = docDefaultsOf(profileId).run;
        assert.ok(run, `${profileId}: docDefaults.run 必须存在`);
        const font = fontAttrsOf(run);
        assert.equal(font.eastAsia, rule.bodyFont.eastAsia, `${profileId} eastAsia`);
        assert.equal(font.ascii, rule.bodyFont.latin, `${profileId} ascii`);
        assert.equal(font.hAnsi, rule.bodyFont.latin, `${profileId} hAnsi`);
        assert.equal(run.size, rule.bodySizePt * 2, `${profileId} size = bodySizePt × 2`);
    }
});
test('A. 六档 docDefaults 行距：multiple→auto（×240）、fixed→exact（×20）', () => {
    for (const profileId of FORMAT_PROFILE_IDS) {
        const rule = PROFILE_RULES[profileId];
        const spacing = docDefaultsOf(profileId).paragraph?.spacing;
        assert.ok(spacing, `${profileId}: docDefaults 段落 spacing 必须存在`);
        if (rule.lineSpacing.mode === 'multiple') {
            assert.ok(rule.lineSpacing.multiple !== undefined, `${profileId}: multiple 必须定义`);
            assert.equal(spacing.line, resolveNum(rule.lineSpacing.multiple) * 240, `${profileId} 行距倍数`);
            assert.equal(spacing.lineRule, 'auto', `${profileId} 行距规则 auto`);
        }
        else {
            assert.ok(rule.lineSpacing.fixedPt !== undefined, `${profileId}: fixedPt 必须定义`);
            assert.equal(spacing.line, rule.lineSpacing.fixedPt * 20, `${profileId} 固定行距`);
            assert.equal(spacing.lineRule, 'exact', `${profileId} 行距规则 exact`);
        }
    }
});
// ── B. H1–H6 全量重定义（两根避雷线） ───────────────────────────────────────
const HEADING_KEYS = [
    'heading1',
    'heading2',
    'heading3',
    'heading4',
    'heading5',
    'heading6'
];
test('B. 六档 H1–H6 全量重定义：outlineLevel 0..5 + color 000000 + 档位字形字号', () => {
    for (const profileId of FORMAT_PROFILE_IDS) {
        const rule = PROFILE_RULES[profileId];
        const defaults = defaultsOf(profileId);
        HEADING_KEYS.forEach((key, idx) => {
            const level = idx + 1;
            const expected = headingRuleOf(rule, level);
            const style = defaults[key];
            assert.ok(style, `${profileId}: ${key} 必须重定义（防默认蓝色残留）`);
            // 陷阱一：不写 outlineLevel 则丢大纲级别 / 导航窗格
            assert.equal(style.paragraph?.outlineLevel, idx, `${profileId} ${key} outlineLevel=${idx}`);
            assert.equal(style.paragraph?.alignment, expected.align, `${profileId} ${key} alignment`);
            const run = style.run;
            assert.ok(run, `${profileId}: ${key} run 必须存在`);
            // 陷阱二：显式 000000 覆盖 DefaultStylesFactory 默认蓝
            assert.equal(run.color, '000000', `${profileId} ${key} color`);
            assert.equal(run.bold, expected.bold, `${profileId} ${key} bold`);
            assert.equal(run.size, resolveNum(expected.sizePt) * 2, `${profileId} ${key} size`);
            const font = fontAttrsOf(run);
            assert.equal(font.eastAsia, expected.fontEastAsia, `${profileId} ${key} eastAsia`);
            assert.equal(font.ascii, rule.bodyFont.latin, `${profileId} ${key} ascii`);
            assert.equal(font.hAnsi, rule.bodyFont.latin, `${profileId} ${key} hAnsi`);
            const spacing = style.paragraph?.spacing;
            if (expected.spaceBeforePt !== undefined) {
                assert.equal(spacing?.before, expected.spaceBeforePt * 20, `${profileId} ${key} before`);
            }
            if (expected.spaceAfterPt !== undefined) {
                assert.equal(spacing?.after, resolveNum(expected.spaceAfterPt) * 20, `${profileId} ${key} after`);
            }
        });
    }
});
// ── C. 字体白名单并集（NFR-2 不崩版） ───────────────────────────────────────
const CJK_FONT_WHITELIST = new Set([...HEI_CJK, ...KAI_CJK, ...SERIF_CJK, ...FANGSONG_CJK, ...XIAOBIAOSONG_CJK].map((f) => f.toLowerCase()));
test('C. 六档正文 / 标题 / 备选字体全部命中白名单并集（大小写归一）', () => {
    for (const profileId of FORMAT_PROFILE_IDS) {
        const rule = PROFILE_RULES[profileId];
        const candidates = [
            ['bodyFont', rule.bodyFont.eastAsia],
            ['documentTitle', rule.headings.documentTitle.fontEastAsia],
            ...(rule.headings.documentTitle.alternates ?? []).map((a, i) => [
                `documentTitle.alternates[${i}]`,
                a.fontEastAsia
            ]),
            ['h1', rule.headings.h1.fontEastAsia],
            ['h2', rule.headings.h2.fontEastAsia],
            ...(rule.headings.h2.alternates ?? []).map((a, i) => [
                `h2.alternates[${i}]`,
                a.fontEastAsia
            ]),
            ['h3', rule.headings.h3.fontEastAsia]
        ];
        for (const [label, font] of candidates) {
            assert.ok(CJK_FONT_WHITELIST.has(font.toLowerCase()), `${profileId}.${label} 字体「${font}」不在白名单并集`);
        }
    }
});
// ── D. 节属性（A4 + 页边距） ────────────────────────────────────────────────
test('D. litigation 节属性：A4 11906×16838 + 页边距 1440/1440/1802/1802（探针实测值）', () => {
    const { page } = buildDocumentOptions('litigation').sectionProperties;
    assert.equal(page.size.width, 11906);
    assert.equal(page.size.height, 16838);
    assert.deepEqual(page.margin, { top: 1440, bottom: 1440, left: 1802, right: 1802 });
});
test('D. 六档纸张与页边距由 paper / margins 单源经 convertMillimetersToTwip 派生', () => {
    for (const profileId of FORMAT_PROFILE_IDS) {
        const rule = PROFILE_RULES[profileId];
        const { page } = buildDocumentOptions(profileId).sectionProperties;
        assert.equal(page.size.width, rule.paper.widthTwip, `${profileId} widthTwip`);
        assert.equal(page.size.height, rule.paper.heightTwip, `${profileId} heightTwip`);
        assert.deepEqual(page.margin, {
            top: convertMillimetersToTwip(rule.margins.topCm * 10),
            bottom: convertMillimetersToTwip(rule.margins.bottomCm * 10),
            left: convertMillimetersToTwip(rule.margins.leftCm * 10),
            right: convertMillimetersToTwip(rule.margins.rightCm * 10)
        }, `${profileId} page.margin`);
    }
});
// ── E. 页脚 ─────────────────────────────────────────────────────────────────
test('E. 六档页脚：Footer 实例 + 恰好一个段落（PageNumber.CURRENT 承载处）', () => {
    for (const profileId of FORMAT_PROFILE_IDS) {
        const options = buildDocumentOptions(profileId);
        assert.ok(options.footer instanceof Footer, `${profileId} footer 应为 Footer 实例`);
        const children = options.footer.options.children;
        assert.equal(children.length, 1, `${profileId} 页脚应恰好一个段落`);
        assert.ok(children[0] instanceof Paragraph, `${profileId} 页脚子元素应为 Paragraph`);
    }
});
// ── F. 落款与大标题段落构建 ─────────────────────────────────────────────────
test('F. buildSignatureParagraphs：逐行一段（含空行）、空输入空输出', () => {
    const paras = buildSignatureParagraphs(['XX律师事务所', '律师：张三', '二〇二六年十月五日']);
    assert.equal(paras.length, 3);
    for (const para of paras) {
        assert.ok(para instanceof Paragraph, '每行应为独立 Paragraph');
    }
    // 落款块内空行（`> ` 行）保留为独立段落
    const withBlank = buildSignatureParagraphs(['律所', '', '律师：李四']);
    assert.equal(withBlank.length, 3);
    // 命中但无块体 → 渲染端不输出段落
    assert.deepEqual(buildSignatureParagraphs([]), []);
});
test('F. buildDocumentTitleParagraph：六档均产出单段落（字面标题）', () => {
    for (const profileId of FORMAT_PROFILE_IDS) {
        const para = buildDocumentTitleParagraph(profileId, '民事起诉状');
        assert.ok(para instanceof Paragraph, `${profileId} 应产出 Paragraph`);
    }
});
