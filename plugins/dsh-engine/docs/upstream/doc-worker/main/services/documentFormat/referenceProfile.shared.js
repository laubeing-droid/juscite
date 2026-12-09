/**
 * 参考模板提取与套用引擎（Story fmt-2-4；FR-25 / FR-26；AD-10）
 *
 * 提取（extractReferenceProfile）：模板 DOCX → 白名单结构化摘要——样式链
 * （basedOn 继承至 docDefaults）与 sectPr 页面设置；白名单 by construction：
 * 只读白名单字段，不读取任何正文 / 案名 / 姓名 / 页眉页脚文字 / 批注 / 修订 /
 * 元数据（测试以产物 JSON 不含模板文字内容断言）。
 *
 * 套用（applyReferenceProfile）：仅改写目标文档对应样式定义与节页面设置；
 * 不创建 / 删除 / 修改任何 w:t 文本节点与段落结构；docDefaults 不触碰。
 *
 * 纯模块纪律：不 import electron / fs / path——仅 docxPackage 公共 API
 * （readDocxParts / readXml / updatePart / toDocxBuffer）+ @xmldom/xmldom 类型，
 * 可被 node:test 直接加载（tsconfig.tests.json 白名单登记）。
 * 单位纪律：摘要保持 OOXML 原值（twip / 半磅 / 倍数）；cm 与中文字号名换算
 * 仅存在于展示层（renderer referenceProfileDisplay.shared.ts）。
 */
import { readDocxParts, readXml, toDocxBuffer, updatePart } from './docxPackage.shared.js';
// ─────────────────────────────────────────────────────────────
// §2 常量与 XML 工具（自含；模式对齐 docxAudit.shared.ts §3-§4，不 import 其私有函数）
// ─────────────────────────────────────────────────────────────
/** 白名单样式键序（applied / skipped 输出序；mockup 行序同源） */
const STYLE_KEY_ORDER = [
    'title',
    'heading1',
    'heading2',
    'heading3',
    'heading4',
    'normal'
];
/** 显示名表（skipped 文案用） */
const STYLE_DISPLAY_NAMES = {
    title: 'Title',
    heading1: 'Heading 1',
    heading2: 'Heading 2',
    heading3: 'Heading 3',
    heading4: 'Heading 4',
    normal: '正文'
};
/** basedOn 链最大深度（防环；超限即止不崩） */
const MAX_STYLE_CHAIN_DEPTH = 12;
/** 读属性值（xmldom 缺属性返回 ''，归一为 null；对齐 docxAudit qval 语义） */
function qval(el, name) {
    if (!el)
        return null;
    const value = el.getAttribute(name);
    return value === '' ? null : value;
}
/** 直接子元素（对齐 docxAudit directChildren 直接子级语义） */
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
function toNumber(value) {
    if (value === null)
        return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
}
/** w:b / w:i 属性解析：存在且 val ∈ {'0','false','off'} → false；否则 true（无 val 或 ∈ {'1','true','on'}） */
function booleanFlag(el) {
    if (!el)
        return null;
    const raw = el.getAttribute('w:val');
    if (raw === '0' || raw === 'false' || raw === 'off')
        return false;
    return true;
}
// ─────────────────────────────────────────────────────────────
// §3 白名单样式双通道匹配（styleId / w:name，大小写不敏感；对齐 findNormalStyle 先例口径）
// ─────────────────────────────────────────────────────────────
/** 单个样式元素 → 白名单键（仅 w:type="paragraph" 参与；不匹配返回 null） */
function matchStyleKey(style) {
    if (style.getAttribute('w:type') !== 'paragraph')
        return null;
    const styleId = (style.getAttribute('w:styleId') || '').toLowerCase();
    const name = (qval(firstDirectChild(style, 'w:name'), 'w:val') || '').toLowerCase();
    if (styleId === 'title' || name === 'title' || name === '标题')
        return 'title';
    for (let n = 1; n <= 4; n++) {
        if (styleId === `heading${n}` || styleId === String(n))
            return `heading${n}`;
        if (name === `heading ${n}` ||
            name === `heading${n}` ||
            name === `标题 ${n}` ||
            name === `标题${n}`) {
            return `heading${n}`;
        }
    }
    if (styleId === 'normal' || name === 'normal' || name === '正文')
        return 'normal';
    return null;
}
/** 在 styles.xml 中按双通道匹配查找某个白名单键（首个命中；未匹配 → null） */
function findStyleForKey(stylesRoot, key) {
    for (const style of directChildren(stylesRoot, 'w:style')) {
        if (matchStyleKey(style) === key)
            return style;
    }
    return null;
}
// ─────────────────────────────────────────────────────────────
// §4 样式链 effective 合并（basedOn ≤12 层防环 → docDefaults 缺省）
// ─────────────────────────────────────────────────────────────
function emptyReferenceStyleFormat() {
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
        rightTwip: null
    };
}
function hasAnyFormatField(format) {
    return (format.fontEastAsia !== null ||
        format.fontAscii !== null ||
        format.fontHAnsi !== null ||
        format.bold !== null ||
        format.italic !== null ||
        format.sizeHalfPt !== null ||
        format.lineTwip !== null ||
        format.lineRule !== null ||
        format.alignment !== null ||
        format.firstLineChars !== null ||
        format.firstLineTwip !== null ||
        format.leftChars !== null ||
        format.leftTwip !== null ||
        format.rightChars !== null ||
        format.rightTwip !== null);
}
/** 子样式显式值优先的字段级合并（仅填充 null；false 是有效显式值） */
function mergeRunFormat(format, rpr) {
    if (!rpr)
        return;
    const fonts = firstDirectChild(rpr, 'w:rFonts');
    if (fonts) {
        if (format.fontAscii === null)
            format.fontAscii = qval(fonts, 'w:ascii');
        if (format.fontHAnsi === null)
            format.fontHAnsi = qval(fonts, 'w:hAnsi');
        if (format.fontEastAsia === null)
            format.fontEastAsia = qval(fonts, 'w:eastAsia');
    }
    if (format.sizeHalfPt === null) {
        format.sizeHalfPt = toNumber(qval(firstDirectChild(rpr, 'w:sz'), 'w:val'));
    }
    if (format.bold === null)
        format.bold = booleanFlag(firstDirectChild(rpr, 'w:b'));
    if (format.italic === null)
        format.italic = booleanFlag(firstDirectChild(rpr, 'w:i'));
}
function mergeParagraphFormat(format, ppr) {
    if (!ppr)
        return;
    const spacing = firstDirectChild(ppr, 'w:spacing');
    if (spacing) {
        const line = toNumber(qval(spacing, 'w:line'));
        if (line !== null) {
            if (format.lineTwip === null)
                format.lineTwip = line;
            if (format.lineRule === null) {
                const rawRule = qval(spacing, 'w:lineRule');
                format.lineRule =
                    rawRule === 'exact' || rawRule === 'atLeast' || rawRule === 'auto' ? rawRule : 'auto';
            }
        }
    }
    if (format.alignment === null)
        format.alignment = qval(firstDirectChild(ppr, 'w:jc'), 'w:val');
    const ind = firstDirectChild(ppr, 'w:ind');
    if (ind) {
        if (format.firstLineChars === null) {
            format.firstLineChars = toNumber(qval(ind, 'w:firstLineChars'));
        }
        if (format.firstLineTwip === null)
            format.firstLineTwip = toNumber(qval(ind, 'w:firstLine'));
        if (format.leftChars === null)
            format.leftChars = toNumber(qval(ind, 'w:leftChars'));
        if (format.leftTwip === null)
            format.leftTwip = toNumber(qval(ind, 'w:left'));
        if (format.rightChars === null)
            format.rightChars = toNumber(qval(ind, 'w:rightChars'));
        if (format.rightTwip === null)
            format.rightTwip = toNumber(qval(ind, 'w:right'));
    }
}
function buildStyleIndex(stylesRoot) {
    const exact = new Map();
    const lower = new Map();
    for (const style of directChildren(stylesRoot, 'w:style')) {
        const styleId = style.getAttribute('w:styleId') || '';
        if (!styleId)
            continue;
        if (!exact.has(styleId))
            exact.set(styleId, style);
        const key = styleId.toLowerCase();
        if (!lower.has(key))
            lower.set(key, style);
    }
    return { exact, lower };
}
function lookupStyle(index, styleId) {
    return index.exact.get(styleId) ?? index.lower.get(styleId.toLowerCase()) ?? null;
}
/**
 * 从匹配样式出发沿 basedOn 向上合并（子样式显式值优先；visited 防环 +
 * 最大深度 12 层），链尾统一补 docDefaults（rPrDefault + pPrDefault）。
 * 全链零字段 → null（键不写入，不伪造）。
 */
function resolveEffectiveFormat(stylesRoot, matched, index) {
    const format = emptyReferenceStyleFormat();
    const visited = new Set();
    let current = matched;
    while (current && !visited.has(current) && visited.size < MAX_STYLE_CHAIN_DEPTH) {
        visited.add(current);
        mergeRunFormat(format, firstDirectChild(current, 'w:rPr'));
        mergeParagraphFormat(format, firstDirectChild(current, 'w:pPr'));
        const basedOn = qval(firstDirectChild(current, 'w:basedOn'), 'w:val');
        current = basedOn ? lookupStyle(index, basedOn) : null;
    }
    const docDefaults = firstDirectChild(stylesRoot, 'w:docDefaults');
    mergeRunFormat(format, firstDirectChild(firstDirectChild(docDefaults, 'w:rPrDefault'), 'w:rPr'));
    mergeParagraphFormat(format, firstDirectChild(firstDirectChild(docDefaults, 'w:pPrDefault'), 'w:pPr'));
    return hasAnyFormatField(format) ? format : null;
}
// ─────────────────────────────────────────────────────────────
// §5 页面设置提取（body 级 sectPr 优先；无则文档序首个 sectPr）
// ─────────────────────────────────────────────────────────────
function extractPageSetup(documentRoot) {
    const page = {
        widthTwip: null,
        heightTwip: null,
        topTwip: null,
        bottomTwip: null,
        leftTwip: null,
        rightTwip: null,
        headerTwip: null,
        footerTwip: null
    };
    if (!documentRoot)
        return page;
    const body = documentRoot.getElementsByTagName('w:body')[0];
    let sectPr = firstDirectChild(body, 'w:sectPr');
    if (!sectPr) {
        const all = documentRoot.getElementsByTagName('w:sectPr');
        sectPr = all.length > 0 ? all[0] : null;
    }
    if (!sectPr)
        return page;
    const pgSz = firstDirectChild(sectPr, 'w:pgSz');
    const pgMar = firstDirectChild(sectPr, 'w:pgMar');
    page.widthTwip = toNumber(qval(pgSz, 'w:w'));
    page.heightTwip = toNumber(qval(pgSz, 'w:h'));
    page.topTwip = toNumber(qval(pgMar, 'w:top'));
    page.bottomTwip = toNumber(qval(pgMar, 'w:bottom'));
    page.leftTwip = toNumber(qval(pgMar, 'w:left'));
    page.rightTwip = toNumber(qval(pgMar, 'w:right'));
    page.headerTwip = toNumber(qval(pgMar, 'w:header'));
    page.footerTwip = toNumber(qval(pgMar, 'w:footer'));
    return page;
}
// ─────────────────────────────────────────────────────────────
// §6 提取主入口（只读；白名单 by construction）
// ─────────────────────────────────────────────────────────────
export function extractReferenceProfile(buffer) {
    const unpacked = readDocxParts(buffer);
    if (!unpacked.ok)
        return { ok: false, reason: 'unreadable' };
    const parts = unpacked.parts;
    const documentRoot = readXml(parts, 'word/document.xml')?.documentElement ?? null;
    const stylesRoot = readXml(parts, 'word/styles.xml')?.documentElement ?? null;
    const page = extractPageSetup(documentRoot);
    const styles = {};
    if (stylesRoot) {
        const index = buildStyleIndex(stylesRoot);
        for (const key of STYLE_KEY_ORDER) {
            const matched = findStyleForKey(stylesRoot, key);
            if (!matched)
                continue;
            const format = resolveEffectiveFormat(stylesRoot, matched, index);
            if (format)
                styles[key] = format;
        }
    }
    // 无可用样式：六个键全部缺失（页面全 null 不判失败）
    if (Object.keys(styles).length === 0)
        return { ok: false, reason: 'no-usable-styles' };
    return { ok: true, summary: { page, styles } };
}
// ─────────────────────────────────────────────────────────────
// §7 套用：样式改写工具（CT_RPr / CT_PPr / CT_Style 序列插入定位）
// ─────────────────────────────────────────────────────────────
/** w:rPr 子元素 schema 顺序（与 docxNormalize RPR_ORDER 同源表） */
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
/** w:pPr 子元素 schema 顺序 */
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
/** CT_SectPr 序列（w:pgSz / w:pgMar 起及之后；新建 pgSz / pgMar 插入定位用） */
const SECTPR_TAIL_ORDER = [
    'w:pgSz',
    'w:pgMar',
    'w:paperSrc',
    'w:pgBorders',
    'w:lnNumType',
    'w:pgNumType',
    'w:cols',
    'w:formProt',
    'w:vAlign',
    'w:noEndnote',
    'w:titlePg',
    'w:textDirection',
    'w:bidi',
    'w:rtlGutter',
    'w:docGrid',
    'w:printerSettings'
];
/** 按 schema 顺序插入子元素（未知元素保守跳过、置其后） */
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
/** 非 null → setAttribute；null → removeAttribute（其余属性保留） */
function setOrRemoveAttribute(el, name, value) {
    if (value !== null)
        el.setAttribute(name, value);
    else
        el.removeAttribute(name);
}
/** rPr 字段级 materialize（§4 规则表：非 null 写显式值 / null 删显式残留 / sz 与 szCs 同步） */
function materializeRunFormat(owner, rpr, format) {
    const docNode = owner.ownerDocument;
    // w:rFonts：逐属性（保留 w:cs / w:hint 等其他属性）
    const needFonts = format.fontAscii !== null || format.fontHAnsi !== null || format.fontEastAsia !== null;
    let fonts = firstDirectChild(rpr, 'w:rFonts');
    if (!fonts && needFonts) {
        fonts = docNode.createElement('w:rFonts');
        insertInOrder(rpr, fonts, RPR_ORDER);
    }
    if (fonts) {
        setOrRemoveAttribute(fonts, 'w:ascii', format.fontAscii);
        setOrRemoveAttribute(fonts, 'w:hAnsi', format.fontHAnsi);
        setOrRemoveAttribute(fonts, 'w:eastAsia', format.fontEastAsia);
    }
    // w:sz / w:szCs：非 null 双写同值；null 删除两个元素
    let sz = firstDirectChild(rpr, 'w:sz');
    let szCs = firstDirectChild(rpr, 'w:szCs');
    if (format.sizeHalfPt !== null) {
        if (!sz) {
            sz = docNode.createElement('w:sz');
            insertInOrder(rpr, sz, RPR_ORDER);
        }
        if (!szCs) {
            szCs = docNode.createElement('w:szCs');
            insertInOrder(rpr, szCs, RPR_ORDER);
        }
        sz.setAttribute('w:val', String(format.sizeHalfPt));
        szCs.setAttribute('w:val', String(format.sizeHalfPt));
    }
    else {
        if (sz)
            rpr.removeChild(sz);
        if (szCs)
            rpr.removeChild(szCs);
    }
    // w:b / w:i：true → 无 val；false → val="0"；null 删除元素
    applyFlagElement(docNode, rpr, 'w:b', format.bold);
    applyFlagElement(docNode, rpr, 'w:i', format.italic);
}
function applyFlagElement(docNode, rpr, tag, value) {
    let el = firstDirectChild(rpr, tag);
    if (value === null) {
        if (el)
            rpr.removeChild(el);
        return;
    }
    if (!el) {
        el = docNode.createElement(tag);
        insertInOrder(rpr, el, RPR_ORDER);
    }
    if (value)
        el.removeAttribute('w:val');
    else
        el.setAttribute('w:val', '0');
}
/** pPr 字段级 materialize（spacing / jc / ind 三组；ind 缩进组互斥清理） */
function materializeParagraphFormat(owner, ppr, format) {
    const docNode = owner.ownerDocument;
    // w:spacing：line / lineRule 成对（lineRule 缺失补 'auto'）；null 清两属性（保留 before / after）
    let spacing = firstDirectChild(ppr, 'w:spacing');
    if (format.lineTwip !== null) {
        if (!spacing) {
            spacing = docNode.createElement('w:spacing');
            insertInOrder(ppr, spacing, PPR_ORDER);
        }
        spacing.setAttribute('w:line', String(format.lineTwip));
        spacing.setAttribute('w:lineRule', format.lineRule ?? 'auto');
    }
    else if (spacing) {
        spacing.removeAttribute('w:line');
        spacing.removeAttribute('w:lineRule');
    }
    // w:jc：非 null set；null 删除元素
    let jc = firstDirectChild(ppr, 'w:jc');
    if (format.alignment !== null) {
        if (!jc) {
            jc = docNode.createElement('w:jc');
            insertInOrder(ppr, jc, PPR_ORDER);
        }
        jc.setAttribute('w:val', format.alignment);
    }
    else if (jc) {
        ppr.removeChild(jc);
    }
    // w:ind 缩进组互斥清理（write/remove 规则见 §4；组内全删且无剩余属性 → 删元素）
    const needInd = format.firstLineChars !== null ||
        format.firstLineTwip !== null ||
        format.leftChars !== null ||
        format.leftTwip !== null ||
        format.rightChars !== null ||
        format.rightTwip !== null;
    let ind = firstDirectChild(ppr, 'w:ind');
    if (!ind && needInd) {
        ind = docNode.createElement('w:ind');
        insertInOrder(ppr, ind, PPR_ORDER);
    }
    if (ind) {
        // 首行组：firstLineChars 优先于 firstLineTwip；写一删三
        if (format.firstLineChars !== null) {
            ind.setAttribute('w:firstLineChars', String(format.firstLineChars));
            ind.removeAttribute('w:firstLine');
            ind.removeAttribute('w:hanging');
            ind.removeAttribute('w:hangingChars');
        }
        else if (format.firstLineTwip !== null) {
            ind.setAttribute('w:firstLine', String(format.firstLineTwip));
            ind.removeAttribute('w:firstLineChars');
            ind.removeAttribute('w:hanging');
            ind.removeAttribute('w:hangingChars');
        }
        else {
            ind.removeAttribute('w:firstLineChars');
            ind.removeAttribute('w:firstLine');
            ind.removeAttribute('w:hanging');
            ind.removeAttribute('w:hangingChars');
        }
        // 左组
        if (format.leftChars !== null) {
            ind.setAttribute('w:leftChars', String(format.leftChars));
            ind.removeAttribute('w:left');
        }
        else if (format.leftTwip !== null) {
            ind.setAttribute('w:left', String(format.leftTwip));
            ind.removeAttribute('w:leftChars');
        }
        else {
            ind.removeAttribute('w:leftChars');
            ind.removeAttribute('w:left');
        }
        // 右组
        if (format.rightChars !== null) {
            ind.setAttribute('w:rightChars', String(format.rightChars));
            ind.removeAttribute('w:right');
        }
        else if (format.rightTwip !== null) {
            ind.setAttribute('w:right', String(format.rightTwip));
            ind.removeAttribute('w:rightChars');
        }
        else {
            ind.removeAttribute('w:rightChars');
            ind.removeAttribute('w:right');
        }
        if (ind.attributes.length === 0) {
            ppr.removeChild(ind);
        }
    }
}
/** 白名单样式 materialize（保留 styleId / name / basedOn / outlineLvl 等结构语义与白名单外元素） */
function materializeStyle(style, format) {
    const needRpr = format.fontEastAsia !== null ||
        format.fontAscii !== null ||
        format.fontHAnsi !== null ||
        format.bold !== null ||
        format.italic !== null ||
        format.sizeHalfPt !== null;
    let rpr = firstDirectChild(style, 'w:rPr');
    if (!rpr && needRpr) {
        rpr = style.ownerDocument.createElement('w:rPr');
        insertInOrder(style, rpr, STYLE_ORDER);
    }
    if (rpr)
        materializeRunFormat(style, rpr, format);
    const needPpr = format.lineTwip !== null ||
        format.alignment !== null ||
        format.firstLineChars !== null ||
        format.firstLineTwip !== null ||
        format.leftChars !== null ||
        format.leftTwip !== null ||
        format.rightChars !== null ||
        format.rightTwip !== null;
    let ppr = firstDirectChild(style, 'w:pPr');
    if (!ppr && needPpr) {
        ppr = style.ownerDocument.createElement('w:pPr');
        insertInOrder(style, ppr, STYLE_ORDER);
    }
    if (ppr)
        materializeParagraphFormat(style, ppr, format);
}
// ─────────────────────────────────────────────────────────────
// §8 套用：节页面设置改写（全部 sectPr：body 级 + 段落级）
// ─────────────────────────────────────────────────────────────
/**
 * 单个 sectPr 页面字段改写：pgSz / pgMar 属性以摘要为准（null → 保留目标原值）；
 * 元素缺失且摘要有值 → 按 CT_SectPr 序列创建（pgSz 在 pgMar 前 / 两者在
 * headerReference / footerReference / type 之后）。返回是否写入至少一个字段。
 */
function applySectPrPageSetup(sectPr, page) {
    const docNode = sectPr.ownerDocument;
    let written = false;
    if (page.widthTwip !== null || page.heightTwip !== null) {
        let pgSz = firstDirectChild(sectPr, 'w:pgSz');
        if (!pgSz) {
            pgSz = docNode.createElement('w:pgSz');
            const pgMar = firstDirectChild(sectPr, 'w:pgMar');
            if (pgMar) {
                sectPr.insertBefore(pgSz, pgMar);
            }
            else {
                insertInOrder(sectPr, pgSz, SECTPR_TAIL_ORDER);
            }
        }
        if (page.widthTwip !== null) {
            pgSz.setAttribute('w:w', String(page.widthTwip));
            written = true;
        }
        if (page.heightTwip !== null) {
            pgSz.setAttribute('w:h', String(page.heightTwip));
            written = true;
        }
    }
    const marginFields = [
        ['w:top', page.topTwip],
        ['w:bottom', page.bottomTwip],
        ['w:left', page.leftTwip],
        ['w:right', page.rightTwip],
        ['w:header', page.headerTwip],
        ['w:footer', page.footerTwip]
    ];
    if (marginFields.some(([, value]) => value !== null)) {
        let pgMar = firstDirectChild(sectPr, 'w:pgMar');
        if (!pgMar) {
            pgMar = docNode.createElement('w:pgMar');
            insertInOrder(sectPr, pgMar, SECTPR_TAIL_ORDER);
        }
        for (const [name, value] of marginFields) {
            if (value !== null) {
                pgMar.setAttribute(name, String(value));
                written = true;
            }
        }
    }
    return written;
}
/** 摘要是否含任一非 null 页面字段（决定无 sectPr 目标是否需要创建节） */
function hasAnyPageField(page) {
    return (page.widthTwip !== null ||
        page.heightTwip !== null ||
        page.topTwip !== null ||
        page.bottomTwip !== null ||
        page.leftTwip !== null ||
        page.rightTwip !== null ||
        page.headerTwip !== null ||
        page.footerTwip !== null);
}
/**
 * document.xml 全部 sectPr（body 级 + 段落级，文档序）页面设置改写；
 * 无任何 sectPr 且摘要有页面字段 → 创建 body 级 sectPr（须为 body 末元素；
 * 架构师裁定 D2 2026-10-07：HITL 已确认的页面意图须兑现；无 w:body 降级为跳过）。
 */
function applyPageSetup(documentRoot, page) {
    let sectPrs = Array.from(documentRoot.getElementsByTagName('w:sectPr'));
    if (sectPrs.length === 0 && hasAnyPageField(page)) {
        const body = documentRoot.getElementsByTagName('w:body')[0];
        if (body) {
            const sectPr = body.ownerDocument.createElement('w:sectPr');
            body.appendChild(sectPr);
            sectPrs = [sectPr];
        }
    }
    let written = false;
    for (const sectPr of sectPrs) {
        if (applySectPrPageSetup(sectPr, page))
            written = true;
    }
    return written;
}
// ─────────────────────────────────────────────────────────────
// §9 套用主入口（写操作；不触碰任何 w:t 文本节点与段落结构）
// ─────────────────────────────────────────────────────────────
/**
 * 将模板摘要应用到目标文档：① 节页面设置（全部 sectPr）② 白名单样式字段级
 * materialize（双向覆盖判定：模板键缺失 / 目标未定义 → skipped 记因）。
 * docDefaults 不触碰；返回 { ok, buffer, applied, skipped }（原 buffer 不被修改）。
 */
export function applyReferenceProfile(targetBuffer, summary) {
    const unpacked = readDocxParts(targetBuffer);
    if (!unpacked.ok)
        return { ok: false, reason: 'unreadable' };
    const parts = unpacked.parts;
    // ① 页面设置（document.xml 缺失部件时跳过该部分）
    let pageWritten = false;
    if (!parts.missingRequired.includes('word/document.xml')) {
        const documentDoc = readXml(parts, 'word/document.xml');
        const documentRoot = documentDoc?.documentElement;
        if (documentDoc && documentRoot) {
            pageWritten = applyPageSetup(documentRoot, summary.page);
            if (pageWritten)
                updatePart(parts, 'word/document.xml', documentDoc);
        }
    }
    // ② 样式（styles.xml 缺失部件时目标不可匹配 → 逐键 target-missing）
    const applied = [];
    const skipped = [];
    const stylesDoc = parts.missingRequired.includes('word/styles.xml')
        ? null
        : readXml(parts, 'word/styles.xml');
    const stylesRoot = stylesDoc?.documentElement ?? null;
    let stylesWritten = false;
    for (const key of STYLE_KEY_ORDER) {
        const display = STYLE_DISPLAY_NAMES[key];
        const format = summary.styles[key];
        if (!format) {
            skipped.push(`「${display}」：模板未包含该样式，已跳过`);
            continue;
        }
        const targetStyle = stylesRoot ? findStyleForKey(stylesRoot, key) : null;
        if (!targetStyle) {
            skipped.push(`「${display}」：目标文档未定义该样式，已跳过`);
            continue;
        }
        materializeStyle(targetStyle, format);
        applied.push(display);
        stylesWritten = true;
    }
    if (stylesWritten && stylesDoc)
        updatePart(parts, 'word/styles.xml', stylesDoc);
    // applied 顺序 = '页面设置'（若有）+ 白名单键序
    if (pageWritten)
        applied.unshift('页面设置');
    return { ok: true, buffer: toDocxBuffer(parts), applied, skipped };
}
