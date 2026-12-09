/**
 * 按规范排版六步引擎（Story fmt-1-3；AD-5）
 *
 * 固定顺序：①安全校验 → ②docDefaults 重写 → ③全样式归一 → ④全部件段落/run 归一
 * → ⑤伪格式清理（docxPseudoClean）→ ⑥序列化回写。
 *
 * 语义来源：upstream-doc-tools/tools/docx_format_fix/Program.cs（NormalizeStyles /
 * NormalizeTextContainer / SetSongtiSmallFour / SetOnePointFiveSpacing 1:1），
 * 数值一律读 PROFILE_RULES[profileId]（AD-1 单源，禁止内嵌平行数值）。
 * 跳过即报告（AD-5 ⑦）：修订段 / 复杂域段整段不动，嵌入对象 run 不写 rPr。
 *
 * 输入 buffer 不被修改（内核从 buffer 新建 zip 实例，只读传入、产出新 buffer）；
 * 纯模块纪律：不 import electron / fs / path，可被 node:test 直接加载。
 */
import { PROFILE_RULES } from './formatProfiles.shared.js';
import { readDocxParts, readXml, toDocxBuffer, updatePart, walkTextContainers } from './docxPackage.shared.js';
import { applyPseudoClean } from './docxPseudoClean.shared.js';
// ─────────────────────────────────────────────────────────────
// §2 XML 工具（与 docxAudit / docxPseudoClean 同款实现，模块内自持）
// ─────────────────────────────────────────────────────────────
function qval(el, name) {
    if (!el)
        return null;
    const value = el.getAttribute(name);
    return value === '' ? null : value;
}
function directChildren(el, tagName) {
    const out = [];
    for (let i = 0; i < el.childNodes.length; i++) {
        const node = el.childNodes[i];
        if (node.nodeType === 1 && node.nodeName === tagName)
            out.push(node);
    }
    return out;
}
function firstDirectChild(el, tagName) {
    if (!el)
        return null;
    return directChildren(el, tagName)[0] ?? null;
}
/** 节点所属 Document（解析产物必有 ownerDocument；类型层收窄） */
function docOf(el) {
    return el.ownerDocument;
}
/** w:rPr 子元素 schema 顺序（rFonts / sz / szCs / lang 等插入定位） */
const RPR_ORDER = [
    'w:rStyle',
    'w:rFonts',
    'w:b',
    'w:bCs',
    'w:i',
    'w:iCs',
    'w:caps',
    'w:smallCaps',
    'w:strike',
    'w:dstrike',
    'w:outline',
    'w:shadow',
    'w:emboss',
    'w:imprint',
    'w:noProof',
    'w:snapToGrid',
    'w:vanish',
    'w:webHidden',
    'w:color',
    'w:spacing',
    'w:w',
    'w:kern',
    'w:position',
    'w:sz',
    'w:szCs',
    'w:highlight',
    'w:u',
    'w:effect',
    'w:bdr',
    'w:shd',
    'w:fitText',
    'w:vertAlign',
    'w:rtl',
    'w:cs',
    'w:em',
    'w:lang',
    'w:eastAsianLayout',
    'w:specVanish',
    'w:oMath'
];
/** w:pPr 子元素 schema 顺序（spacing / numPr 等插入定位） */
const PPR_ORDER = [
    'w:pStyle',
    'w:keepNext',
    'w:keepLines',
    'w:pageBreakBefore',
    'w:framePr',
    'w:widowControl',
    'w:numPr',
    'w:suppressLineNumbers',
    'w:pBdr',
    'w:shd',
    'w:tabs',
    'w:suppressAutoHyphens',
    'w:kinsoku',
    'w:wordWrap',
    'w:overflowPunct',
    'w:topLinePunct',
    'w:autoSpaceDE',
    'w:autoSpaceDN',
    'w:bidi',
    'w:adjustRightInd',
    'w:snapToGrid',
    'w:spacing',
    'w:ind',
    'w:contextualSpacing',
    'w:mirrorIndents',
    'w:suppressOverlap',
    'w:jc',
    'w:textDirection',
    'w:textAlignment',
    'w:textboxTightWrap',
    'w:outlineLvl',
    'w:divId',
    'w:cnfStyle',
    'w:rPr',
    'w:sectPr',
    'w:pPrChange'
];
/** w:style 子元素 schema 顺序（pPr / rPr 创建定位） */
const STYLE_ORDER = [
    'w:name',
    'w:aliases',
    'w:basedOn',
    'w:next',
    'w:link',
    'w:autoRedefine',
    'w:hidden',
    'w:uiPriority',
    'w:semiHidden',
    'w:unhideWhenUsed',
    'w:qFormat',
    'w:locked',
    'w:personal',
    'w:personalCompose',
    'w:personalReply',
    'w:rsid',
    'w:pPr',
    'w:rPr',
    'w:tblPr',
    'w:trPr',
    'w:tcPr',
    'w:tblStylePr'
];
/** 按 schema 顺序插入子元素 */
function insertInOrder(parent, child, order) {
    const childIdx = order.indexOf(child.nodeName);
    for (let i = 0; i < parent.childNodes.length; i++) {
        const node = parent.childNodes[i];
        if (node.nodeType !== 1)
            continue;
        const nodeIdx = order.indexOf(node.nodeName);
        if (childIdx !== -1 && nodeIdx !== -1 && nodeIdx > childIdx) {
            parent.insertBefore(child, node);
            return;
        }
    }
    parent.appendChild(child);
}
/** w:pPr 不存在则创建（w:p 首子元素） */
function ensurePPr(paragraph) {
    const existing = firstDirectChild(paragraph, 'w:pPr');
    if (existing)
        return existing;
    const ppr = docOf(paragraph).createElement('w:pPr');
    if (paragraph.firstChild) {
        paragraph.insertBefore(ppr, paragraph.firstChild);
    }
    else {
        paragraph.appendChild(ppr);
    }
    return ppr;
}
/** w:rPr 不存在则创建（w:r 首子元素） */
function ensureRPr(run) {
    const existing = firstDirectChild(run, 'w:rPr');
    if (existing)
        return existing;
    const rpr = docOf(run).createElement('w:rPr');
    if (run.firstChild) {
        run.insertBefore(rpr, run.firstChild);
    }
    else {
        run.appendChild(rpr);
    }
    return rpr;
}
/** 档位行距 → OOXML twip（multiple → round(240 × 倍数)/auto；fixed → 磅 × 20/exact） */
function resolveSpacing(rule) {
    if (rule.mode === 'fixed') {
        return { line: Math.round((rule.fixedPt ?? 0) * 20), lineRule: 'exact' };
    }
    const multiple = rule.multiple;
    const value = typeof multiple === 'number' ? multiple : multiple ? multiple.preferred : 1.5;
    return { line: Math.round(240 * value), lineRule: 'auto' };
}
/** rPr 写入档位字体 + 字号（rFonts 仅更新四属性、sz/szCs 更新 w:val——保其余属性） */
function setRunFontSize(rpr, font, sizeVal) {
    const doc = docOf(rpr);
    const rFonts = firstDirectChild(rpr, 'w:rFonts');
    if (rFonts) {
        rFonts.setAttribute('w:ascii', font.latin);
        rFonts.setAttribute('w:hAnsi', font.latin);
        rFonts.setAttribute('w:eastAsia', font.eastAsia);
        rFonts.setAttribute('w:cs', font.eastAsia);
    }
    else {
        const el = doc.createElement('w:rFonts');
        el.setAttribute('w:ascii', font.latin);
        el.setAttribute('w:hAnsi', font.latin);
        el.setAttribute('w:eastAsia', font.eastAsia);
        el.setAttribute('w:cs', font.eastAsia);
        insertInOrder(rpr, el, RPR_ORDER);
    }
    for (const tag of ['w:sz', 'w:szCs']) {
        const existing = firstDirectChild(rpr, tag);
        if (existing) {
            existing.setAttribute('w:val', sizeVal);
        }
        else {
            const el = doc.createElement(tag);
            el.setAttribute('w:val', sizeVal);
            insertInOrder(rpr, el, RPR_ORDER);
        }
    }
}
/** pPr 写入行距（保留 w:before/w:after/contextualSpacing 等其余属性） */
function setSpacing(ppr, spacing) {
    let el = firstDirectChild(ppr, 'w:spacing');
    if (!el) {
        el = docOf(ppr).createElement('w:spacing');
        insertInOrder(ppr, el, PPR_ORDER);
    }
    el.setAttribute('w:line', String(spacing.line));
    el.setAttribute('w:lineRule', spacing.lineRule);
}
// ─────────────────────────────────────────────────────────────
// §4 ② docDefaults 重写（1:1 Program.cs NormalizeStyles 前段）
// ─────────────────────────────────────────────────────────────
function rewriteDocDefaults(stylesRoot, font, sizeVal, spacing) {
    const doc = docOf(stylesRoot);
    const existing = firstDirectChild(stylesRoot, 'w:docDefaults');
    if (existing)
        stylesRoot.removeChild(existing);
    const defaults = doc.createElement('w:docDefaults');
    const rprDefault = doc.createElement('w:rPrDefault');
    const rpr = doc.createElement('w:rPr');
    const rFonts = doc.createElement('w:rFonts');
    rFonts.setAttribute('w:ascii', font.latin);
    rFonts.setAttribute('w:hAnsi', font.latin);
    rFonts.setAttribute('w:eastAsia', font.eastAsia);
    rFonts.setAttribute('w:cs', font.eastAsia);
    rpr.appendChild(rFonts);
    for (const tag of ['w:sz', 'w:szCs']) {
        const el = doc.createElement(tag);
        el.setAttribute('w:val', sizeVal);
        rpr.appendChild(el);
    }
    const lang = doc.createElement('w:lang');
    lang.setAttribute('w:val', 'zh-CN');
    lang.setAttribute('w:eastAsia', 'zh-CN');
    rpr.appendChild(lang);
    rprDefault.appendChild(rpr);
    defaults.appendChild(rprDefault);
    const pprDefault = doc.createElement('w:pPrDefault');
    const ppr = doc.createElement('w:pPr');
    const spacingEl = doc.createElement('w:spacing');
    spacingEl.setAttribute('w:line', String(spacing.line));
    spacingEl.setAttribute('w:lineRule', spacing.lineRule);
    ppr.appendChild(spacingEl);
    pprDefault.appendChild(ppr);
    defaults.appendChild(pprDefault);
    // 新建并插入为 w:styles 首个子元素
    if (stylesRoot.firstChild) {
        stylesRoot.insertBefore(defaults, stylesRoot.firstChild);
    }
    else {
        stylesRoot.appendChild(defaults);
    }
}
// ─────────────────────────────────────────────────────────────
// §5 ③ 全样式归一（1:1 Program.cs：Styles.Elements<Style>() 不分类型全量）
// ─────────────────────────────────────────────────────────────
function normalizeStyles(stylesRoot, font, sizeVal, spacing) {
    const styles = directChildren(stylesRoot, 'w:style');
    for (const style of styles) {
        if (qval(style, 'w:type') === 'paragraph') {
            let ppr = firstDirectChild(style, 'w:pPr');
            if (!ppr) {
                ppr = docOf(style).createElement('w:pPr');
                insertInOrder(style, ppr, STYLE_ORDER);
            }
            setSpacing(ppr, spacing);
        }
        let rpr = firstDirectChild(style, 'w:rPr');
        if (!rpr) {
            rpr = docOf(style).createElement('w:rPr');
            insertInOrder(style, rpr, STYLE_ORDER);
        }
        setRunFontSize(rpr, font, sizeVal);
    }
}
// ─────────────────────────────────────────────────────────────
// §6 ④ 全部件段落 / run 归一（1:1 Program.cs NormalizeTextContainer + 跳过护栏）
// ─────────────────────────────────────────────────────────────
/** 容器显示名（skipped location 用） */
function containerDisplayName(partName) {
    if (partName === 'word/document.xml')
        return '正文';
    let m = /^word\/header(\d*)\.xml$/.exec(partName);
    if (m)
        return `页眉 ${m[1] === '' ? 1 : Number(m[1])}`;
    m = /^word\/footer(\d*)\.xml$/.exec(partName);
    if (m)
        return `页脚 ${m[1] === '' ? 1 : Number(m[1])}`;
    if (partName === 'word/footnotes.xml')
        return '脚注';
    if (partName === 'word/endnotes.xml')
        return '尾注';
    if (partName === 'word/comments.xml')
        return '批注';
    return partName;
}
function hasEmbeddedObject(run) {
    return (run.getElementsByTagName('w:drawing').length > 0 ||
        run.getElementsByTagName('w:object').length > 0 ||
        run.getElementsByTagName('w:pict').length > 0);
}
/** run 是否位于被跳过的段落内（向上找 w:p 祖先） */
function isInsideSkippedParagraph(run, root, skippedParagraphs) {
    let node = run.parentNode;
    while (node && node !== root) {
        if (node.nodeType === 1 && node.nodeName === 'w:p' && skippedParagraphs.has(node)) {
            return true;
        }
        node = node.parentNode;
    }
    return false;
}
/** 最近的 w:p 祖先（run 级跳过以段落为 location 汇总） */
function nearestParagraph(run, root) {
    let node = run.parentNode;
    while (node && node !== root) {
        if (node.nodeType === 1 && node.nodeName === 'w:p')
            return node;
        node = node.parentNode;
    }
    return null;
}
function normalizeContainer(container, font, sizeVal, spacing, skipped) {
    const root = container.body;
    const displayName = containerDisplayName(container.name);
    // 段落：整段跳过（修订本体 / 复杂域）→ 只报告；否则 pPr/spacing + 段落标记 rPr（仅既有）
    const paragraphs = root.getElementsByTagName('w:p');
    const skippedParagraphs = new Set();
    const paragraphNumbers = new Map();
    for (let i = 0; i < paragraphs.length; i++) {
        const paragraph = paragraphs[i];
        const number = i + 1;
        paragraphNumbers.set(paragraph, number);
        const hasRevision = directChildren(paragraph, 'w:ins').length > 0 || directChildren(paragraph, 'w:del').length > 0;
        const hasComplexField = paragraph.getElementsByTagName('w:fldChar').length > 0 ||
            paragraph.getElementsByTagName('w:instrText').length > 0;
        if (hasRevision || hasComplexField) {
            skippedParagraphs.add(paragraph);
            skipped.push({
                code: 'normalize',
                location: `${displayName} · 第 ${number} 段`,
                reason: hasRevision ? '修订标记' : '复杂域（域代码）'
            });
            continue;
        }
        const ppr = ensurePPr(paragraph);
        setSpacing(ppr, spacing);
        const markRpr = firstDirectChild(ppr, 'w:rPr');
        if (markRpr)
            setRunFontSize(markRpr, font, sizeVal);
    }
    // run：跳过段落内不动；嵌入对象 run 不写 rPr（按段落汇总一条）；其余归一
    const runs = root.getElementsByTagName('w:r');
    const reportedParagraphs = new Set();
    for (let i = 0; i < runs.length; i++) {
        const run = runs[i];
        if (isInsideSkippedParagraph(run, root, skippedParagraphs))
            continue;
        if (hasEmbeddedObject(run)) {
            const owner = nearestParagraph(run, root);
            if (owner && !reportedParagraphs.has(owner)) {
                reportedParagraphs.add(owner);
                skipped.push({
                    code: 'normalize',
                    location: `${displayName} · 第 ${paragraphNumbers.get(owner) ?? 0} 段`,
                    reason: '嵌入对象（跳过格式归一）'
                });
            }
            continue;
        }
        setRunFontSize(ensureRPr(run), font, sizeVal);
    }
}
// ─────────────────────────────────────────────────────────────
// §7 主入口：六步固定顺序
// ─────────────────────────────────────────────────────────────
export function normalizeDocxBuffer(buffer, options) {
    // ① 安全校验：不产生任何输出（拒绝 = 调用方不落盘）
    const read = readDocxParts(buffer);
    if (!read.ok)
        return { ok: false, reason: 'invalid-zip' };
    const { parts } = read;
    if (parts.missingRequired.length > 0) {
        return { ok: false, reason: `missing-parts: ${parts.missingRequired.join(', ')}` };
    }
    const documentDoc = readXml(parts, 'word/document.xml');
    const stylesDoc = readXml(parts, 'word/styles.xml');
    const stylesRoot = stylesDoc?.documentElement;
    if (!documentDoc || documentDoc.documentElement?.nodeName !== 'w:document') {
        return { ok: false, reason: 'unparsable-document' };
    }
    if (!stylesDoc || !stylesRoot || stylesRoot.nodeName !== 'w:styles') {
        return { ok: false, reason: 'unparsable-styles' };
    }
    const rule = PROFILE_RULES[options.profileId];
    if (!rule)
        return { ok: false, reason: `unknown-profile: ${options.profileId}` };
    // 档位数值（AD-1 单源）
    const font = rule.bodyFont;
    const sizeVal = String(rule.bodySizePt * 2);
    const spacing = resolveSpacing(rule.lineSpacing);
    // ② docDefaults 重写 + ③ 全样式归一（styles.xml，一次回写）
    rewriteDocDefaults(stylesRoot, font, sizeVal, spacing);
    normalizeStyles(stylesRoot, font, sizeVal, spacing);
    updatePart(parts, 'word/styles.xml', stylesDoc);
    // ④ 全部件段落 / run 归一（document + 页眉页脚脚注尾注批注）
    const skipped = [];
    for (const container of walkTextContainers(parts)) {
        normalizeContainer(container, font, sizeVal, spacing, skipped);
        updatePart(parts, container.name, container.body.ownerDocument);
    }
    // ⑤ 伪格式清理（仅 body 直接子级；空数组 = 不清理）
    let applied = [];
    if (options.cleanups.length > 0) {
        const cleaned = applyPseudoClean(parts, options.cleanups);
        applied = cleaned.applied;
        skipped.push(...cleaned.skipped);
    }
    // ⑥ 序列化回写（产出新 buffer，原 buffer 不被修改）
    return { ok: true, buffer: toDocxBuffer(parts), applied, skipped };
}
