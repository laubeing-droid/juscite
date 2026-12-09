/**
 * 合同审查 HTML 路径导出后处理：中文字体与档位默认值补写（Story fmt-2-2；AD-2.5）
 *
 * 用途：@turbodocx/html-to-docx 产物中文字体支持有限（docDefaults.rFonts 走主题
 * 引用、run 级 rFonts 缺失）——本模块经 docxPackage 内核原语就地补写：
 * - docDefaults：rFonts 四属性显式化（缺失才补）+ sz/szCs 档位字号 + pPrDefault 行距
 * - 全部文字容器（document + 页眉页脚 + 脚注尾注批注，缺失自动跳过）：每个 run 补 rFonts
 *
 * 零回退边界（红线，刻意不触碰）：annotation 内联样式（color/strike/u 等 rPr 子元素）、
 * run 级 sz、表格（tblPr/tblW/tblGrid）、sectPr（A4/pgMar）——OnlyOffice 直通路径
 * 不经过本模块。补缺失、不覆盖已有显式字体属性（docDefaults 的 sz/行距为档位落值除外）。
 * 输出确定性：同输入两次调用产物逐字节相同（零回退红线依赖）。
 *
 * 输入 buffer 不被修改（内核从 buffer 新建 zip 实例，只读传入、产出新 buffer）；
 * 纯模块纪律：不 import electron / fs / path——仅 docxPackage + formatProfiles，
 * 可被 node:test 直接加载（tsconfig.tests.json 白名单登记）。
 */
import { PROFILE_RULES } from './formatProfiles.shared.js';
import { readDocxParts, readXml, toDocxBuffer, updatePart, walkTextContainers } from './docxPackage.shared.js';
// ─────────────────────────────────────────────────────────────
// §2 XML 工具（docxNormalize 同思路，模块内自持——其内部 helper 未导出）
// ─────────────────────────────────────────────────────────────
/** w:rPr 子元素 schema 顺序（rFonts / sz 插入定位） */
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
/** w:pPr 子元素 schema 顺序（spacing 插入定位） */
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
function firstDirectChild(el, tagName) {
    if (!el)
        return null;
    for (let i = 0; i < el.childNodes.length; i++) {
        const node = el.childNodes[i];
        if (node.nodeType === 1 && node.nodeName === tagName)
            return node;
    }
    return null;
}
/** 属性值：缺失与空串均视为缺失（getAttribute 空串 = 无值） */
function qattr(el, name) {
    const value = el.getAttribute(name);
    return value === '' ? null : value;
}
/** 缺失才写（已有显式属性绝不覆盖） */
function upsertAttr(el, name, value) {
    if (qattr(el, name) === null)
        el.setAttribute(name, value);
}
/** 按 schema 顺序插入子元素（仅移动已有节点、不创建节点——本函数不依赖 ownerDocument） */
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
/** NumRange 取值：number 直接用；区间取 preferred（与 docxRender 同口径） */
function resolveNum(v) {
    return typeof v === 'number' ? v : v.preferred;
}
/** w:rPr 不存在则创建（w:r 首子元素；同 ensureRPr 先例） */
function ensureRPr(run) {
    const existing = firstDirectChild(run, 'w:rPr');
    if (existing)
        return existing;
    const rpr = run.ownerDocument.createElement('w:rPr');
    if (run.firstChild) {
        run.insertBefore(rpr, run.firstChild);
    }
    else {
        run.appendChild(rpr);
    }
    return rpr;
}
/** w:rFonts 不存在则按 schema 序创建（rPr 首位区域） */
function ensureRFonts(rpr) {
    const existing = firstDirectChild(rpr, 'w:rFonts');
    if (existing)
        return existing;
    const el = rpr.ownerDocument.createElement('w:rFonts');
    insertInOrder(rpr, el, RPR_ORDER);
    return el;
}
/** 档位字体四属性补写（缺失才补；theme 引用属性保留——显式属性优先） */
function fillFontAttrs(rFonts, font) {
    upsertAttr(rFonts, 'w:ascii', font.latin);
    upsertAttr(rFonts, 'w:hAnsi', font.latin);
    upsertAttr(rFonts, 'w:eastAsia', font.eastAsia);
    upsertAttr(rFonts, 'w:cs', font.eastAsia);
}
/** 档位行距 → OOXML twip（multiple → preferred × 240 / auto；fixed → pt × 20 / exact） */
function resolveSpacing(rule) {
    if (rule.mode === 'fixed') {
        return { line: Math.round((rule.fixedPt ?? 0) * 20), lineRule: 'exact' };
    }
    const multiple = rule.multiple;
    const value = multiple === undefined ? 1.5 : resolveNum(multiple);
    return { line: Math.round(240 * value), lineRule: 'auto' };
}
function applyDocDefaults(stylesRoot, font, sizeVal, spacing) {
    const doc = stylesRoot.ownerDocument;
    let defaults = firstDirectChild(stylesRoot, 'w:docDefaults');
    if (!defaults) {
        defaults = doc.createElement('w:docDefaults');
        if (stylesRoot.firstChild) {
            stylesRoot.insertBefore(defaults, stylesRoot.firstChild);
        }
        else {
            stylesRoot.appendChild(defaults);
        }
    }
    let rprDefault = firstDirectChild(defaults, 'w:rPrDefault');
    if (!rprDefault) {
        rprDefault = doc.createElement('w:rPrDefault');
        if (defaults.firstChild) {
            defaults.insertBefore(rprDefault, defaults.firstChild);
        }
        else {
            defaults.appendChild(rprDefault);
        }
    }
    let rpr = firstDirectChild(rprDefault, 'w:rPr');
    if (!rpr) {
        rpr = doc.createElement('w:rPr');
        rprDefault.appendChild(rpr);
    }
    fillFontAttrs(ensureRFonts(rpr), font);
    // sz / szCs：档位字号落值（存在即改写——docDefaults 为全篇继承默认值）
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
    let pprDefault = firstDirectChild(defaults, 'w:pPrDefault');
    if (!pprDefault) {
        pprDefault = doc.createElement('w:pPrDefault');
        defaults.appendChild(pprDefault); // schema 序：rPrDefault 之后
    }
    let ppr = firstDirectChild(pprDefault, 'w:pPr');
    if (!ppr) {
        ppr = doc.createElement('w:pPr');
        pprDefault.appendChild(ppr);
    }
    let spacingEl = firstDirectChild(ppr, 'w:spacing');
    if (!spacingEl) {
        spacingEl = doc.createElement('w:spacing');
        insertInOrder(ppr, spacingEl, PPR_ORDER);
    }
    // 行距落值；w:after 等其余属性原样保留
    spacingEl.setAttribute('w:line', String(spacing.line));
    spacingEl.setAttribute('w:lineRule', spacing.lineRule);
}
// ─────────────────────────────────────────────────────────────
// §4 全 run rFonts 补写（rPr 其余子元素一律不动）
// ─────────────────────────────────────────────────────────────
function fillContainerRunFonts(root, font) {
    const runs = root.getElementsByTagName('w:r');
    for (let i = 0; i < runs.length; i++) {
        const run = runs[i];
        fillFontAttrs(ensureRFonts(ensureRPr(run)), font);
    }
}
// ─────────────────────────────────────────────────────────────
// §5 主入口（固定顺序：安全校验 → docDefaults → 全 run → 序列化回写）
// ─────────────────────────────────────────────────────────────
export function applyChineseFontDefaults(buffer, profileId) {
    // ① 安全校验（与 docxNormalize 同族口径；拒绝 = 调用方不落盘）
    const read = readDocxParts(buffer);
    if (!read.ok)
        return { ok: false, reason: 'invalid-zip' };
    const { parts } = read;
    if (parts.missingRequired.length > 0) {
        return { ok: false, reason: `missing-parts: ${parts.missingRequired.join(', ')}` };
    }
    const rule = PROFILE_RULES[profileId];
    if (!rule)
        return { ok: false, reason: `unknown-profile: ${profileId}` };
    // ② styles.xml：docDefaults 就地最小修改（一次回写）
    const stylesDoc = readXml(parts, 'word/styles.xml');
    const stylesRoot = stylesDoc?.documentElement;
    if (!stylesDoc || !stylesRoot || stylesRoot.nodeName !== 'w:styles') {
        return { ok: false, reason: 'unparsable-styles' };
    }
    applyDocDefaults(stylesRoot, rule.bodyFont, String(rule.bodySizePt * 2), resolveSpacing(rule.lineSpacing));
    updatePart(parts, 'word/styles.xml', stylesDoc);
    // ③ 全文字容器 run 级 rFonts 补写（document + 页眉页脚 + 脚注尾注批注）
    for (const container of walkTextContainers(parts)) {
        fillContainerRunFonts(container.body, rule.bodyFont);
        updatePart(parts, container.name, container.body.ownerDocument);
    }
    // ④ 序列化回写（产出新 buffer，原 buffer 不被修改）
    return { ok: true, buffer: toDocxBuffer(parts) };
}
