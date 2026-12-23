/**
 * 规范档 docx 渲染纯构建（Story fmt-2-1 §3；AC #1）
 *
 * 全部数值取自 PROFILE_RULES（AD-1 单源），零硬编码档位数值；
 * 输出直接可传 new Document({ styles, sections: [{ properties, footers: { default }, children }] })。
 *
 * 两根避雷线（docx 9.7.1 实测；Dev Notes §2）：
 * - Heading1..6 必须全量重定义并显式写 paragraph.outlineLevel（否则丢大纲级别 / 导航窗格）
 * - 各级 run 必须显式 color 000000（否则残留 DefaultStylesFactory 默认蓝 2E74B5 / 1F4D78）
 */
import { AlignmentType, Footer, HeadingLevel, LineRuleType, PageNumber, Paragraph, TextRun, convertMillimetersToTwip } from 'docx';
import { PROFILE_RULES } from './formatProfiles.shared.js';
// ── 内部换算 helper（不导出） ──────────────────────────────────────────────
/** NumRange 取值：number 直接用；区间取 preferred */
function resolveNum(v) {
    return typeof v === 'number' ? v : v.preferred;
}
/** cm → twip（一律经库函数，不自算四舍五入；实测 2.54→1440、3.18→1802） */
function cmToTwip(cm) {
    return convertMillimetersToTwip(cm * 10);
}
/** pt → twip（段间距 before/after = pt × 20） */
function ptToTwip(pt) {
    return pt * 20;
}
/** pt → half-point（字号单位） */
function halfPt(pt) {
    return pt * 2;
}
/** 档位对齐 → docx AlignmentType */
const ALIGN_MAP = {
    left: AlignmentType.LEFT,
    center: AlignmentType.CENTER,
    right: AlignmentType.RIGHT
};
/** 档位字体三分设（中 / 西分设；西文统一取正文 latin） */
function fontAttrsOf(rule, eastAsia) {
    return { ascii: rule.bodyFont.latin, hAnsi: rule.bodyFont.latin, eastAsia };
}
/** 标题 run 属性（样式层 / 大标题段落共用）：中西分设 + half-point + 显式 000000 */
function titleRunAttrs(rule, title) {
    return {
        font: fontAttrsOf(rule, title.fontEastAsia),
        size: halfPt(resolveNum(title.sizePt)),
        bold: title.bold,
        color: '000000'
    };
}
/** 标题段落间距（before/after；未定义则不写） */
function titleSpacingOf(title) {
    return {
        before: title.spaceBeforePt !== undefined ? ptToTwip(title.spaceBeforePt) : undefined,
        after: title.spaceAfterPt !== undefined ? ptToTwip(resolveNum(title.spaceAfterPt)) : undefined
    };
}
/** H1–H6 各级映射：1→h1、2→h2、3/4/5/6→h3（不发明阶梯） */
function headingRuleOf(rule, level) {
    if (level === 1)
        return rule.headings.h1;
    if (level === 2)
        return rule.headings.h2;
    return rule.headings.h3;
}
/** 正文行距：multiple → 倍×240 auto；fixed → 固定磅×20 exact */
function bodySpacingOf(rule) {
    const { lineSpacing } = rule;
    if (lineSpacing.mode === 'multiple' && lineSpacing.multiple !== undefined) {
        return { line: resolveNum(lineSpacing.multiple) * 240, lineRule: LineRuleType.AUTO };
    }
    if (lineSpacing.mode === 'fixed' && lineSpacing.fixedPt !== undefined) {
        return { line: ptToTwip(lineSpacing.fixedPt), lineRule: LineRuleType.EXACT };
    }
    // 规则数据完整性由 PROFILE_RULES 测试守护（六档均有行距数值），此分支不可达
    throw new Error(`档位「${rule.id}」行距规则不完整`);
}
/** 各级 Heading 样式（全量重定义 1..6；outlineLevel 防丢大纲、color 防默认蓝） */
function headingStyleOf(rule, level) {
    const title = headingRuleOf(rule, level);
    return {
        run: titleRunAttrs(rule, title),
        paragraph: {
            outlineLevel: level - 1,
            alignment: ALIGN_MAP[title.align],
            spacing: titleSpacingOf(title)
        }
    };
}
/** 页脚：单段页码（footer-center 居中 / footer-right 右对齐；六档统一生成） */
function buildFooter(rule) {
    return new Footer({
        children: [
            new Paragraph({
                alignment: rule.pageNumber.position === 'footer-right' ? AlignmentType.RIGHT : AlignmentType.CENTER,
                children: [
                    new TextRun({
                        font: fontAttrsOf(rule, rule.bodyFont.eastAsia),
                        size: halfPt(rule.pageNumber.fontPt),
                        children: [PageNumber.CURRENT]
                    })
                ]
            })
        ]
    });
}
// ── 导出构建 ────────────────────────────────────────────────────────────────
/** 构建档位渲染选项（纯函数；全部数值取自 PROFILE_RULES 单源） */
export function buildDocumentOptions(profileId) {
    const rule = PROFILE_RULES[profileId];
    const styles = {
        default: {
            document: {
                run: {
                    font: fontAttrsOf(rule, rule.bodyFont.eastAsia),
                    size: halfPt(rule.bodySizePt)
                },
                paragraph: { spacing: bodySpacingOf(rule) }
            },
            heading1: headingStyleOf(rule, 1),
            heading2: headingStyleOf(rule, 2),
            heading3: headingStyleOf(rule, 3),
            heading4: headingStyleOf(rule, 4),
            heading5: headingStyleOf(rule, 5),
            heading6: headingStyleOf(rule, 6)
        }
    };
    const sectionProperties = {
        page: {
            size: { width: rule.paper.widthTwip, height: rule.paper.heightTwip },
            margin: {
                top: cmToTwip(rule.margins.topCm),
                bottom: cmToTwip(rule.margins.bottomCm),
                left: cmToTwip(rule.margins.leftCm),
                right: cmToTwip(rule.margins.rightCm)
            }
        }
    };
    return { styles, sectionProperties, footer: buildFooter(rule) };
}
/** 落款段落（逐行右对齐 + 无首行缩进；字面 TextRun 零改动） */
export function buildSignatureParagraphs(lines) {
    return lines.map((line) => new Paragraph({
        alignment: AlignmentType.RIGHT,
        children: [new TextRun({ text: line })]
    }));
}
/** 文书大标题段落（首 H1）：Heading1 样式承载（导航窗格保留）+ 段落级档位覆盖 */
export function buildDocumentTitleParagraph(profileId, text) {
    const rule = PROFILE_RULES[profileId];
    const title = rule.headings.documentTitle;
    return new Paragraph({
        heading: HeadingLevel.HEADING_1,
        alignment: ALIGN_MAP[title.align],
        spacing: titleSpacingOf(title),
        children: [new TextRun({ text, ...titleRunAttrs(rule, title) })]
    });
}
