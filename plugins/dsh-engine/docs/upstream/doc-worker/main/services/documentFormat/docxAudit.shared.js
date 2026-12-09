/**
 * 格式检查引擎（Story fmt-1-2；AD-4 / FR-18）
 *
 * 语义唯一来源：upstream-doc-tools/skills/legal_document_formatting/scripts/audit_docx_format.py
 * —— 31 code 逐函数对照移植（severity / 正则 / 阈值 / 容差 1:1）+ 4 项【校准】扩展
 * （profile-line-spacing / profile-indent / field-complex / embedded-object）。
 * 档位数值一律读 formatProfiles.shared.ts 的 PROFILE_RULES（AD-1 单源，零数值复制）。
 *
 * 只读保证：全程不调用 updatePart / toDocxBuffer；不修改传入 buffer（测试以
 * SHA256 前后断言锁定）。损坏文件路径返回含 invalid-docx finding 的报告（不抛）。
 *
 * 纯模块纪律：不 import electron / fs / path——仅 docxPackage + formatProfiles，
 * 可被 node:test 直接加载。
 */
import { AUDIT_PROFILE_MAP, MARGIN_TOLERANCE_CM, PROFILE_RULES, SERIF_CJK, SERIF_LATIN, SIZE_TOLERANCE_PT } from './formatProfiles.shared.js';
import { readDocxParts, readXml } from './docxPackage.shared.js';
// ─────────────────────────────────────────────────────────────
// §2 常量（1:1 audit_docx_format.py）
// ─────────────────────────────────────────────────────────────
/** twip ↔ cm（DXA_PER_CM = 1440 / 2.54 ≈ 567，与脚本同源） */
const DXA_PER_CM = 1440 / 2.54;
/** A4 判定：21.0 × 29.7 cm ±0.2cm【审 non-a4】 */
const A4_TOLERANCE_CM = 0.2;
/** 空段推版阈值下限【审 empty-paragraphs：max(8, total*8%)】 */
const EMPTY_PARAGRAPH_MIN = 8;
const EMPTY_PARAGRAPH_RATIO = 0.08;
/** 白名单外字体检查适用的审计 profile（【审】unexpected-* 档位条件） */
const WHITELIST_AUDIT_PROFILES = new Set(['litigation', 'professional', 'contract', 'academic']);
/** 手打编号判定正则【审 fake-numbering 1:1】（1.3 复用：导出） */
export const FAKE_NUMBERING_RE = /^\s*(?:[一二三四五六七八九十]+、|（[一二三四五六七八九十]+）|\d+[.、]|[-•●○])/;
/** 空格对齐判定正则【审 space-alignment 1:1】 */
const SPACE_ALIGNMENT_RE = /[ \u3000]{3,}/;
/** 【校准】显式行距判定容差（相对偏差 ±20%） */
const LINE_SPACING_TOLERANCE = 0.2;
/** 【校准】首行缩进判定容差（±半字符，1 字符 ≈ 240 twip） */
const INDENT_TOLERANCE_CHARS = 0.5;
const TWIP_PER_INDENT_CHAR = 240;
/** 复杂域判定：TOC / PAGE 之外的域指令【校准】 */
const COMPLEX_FIELD_RE = /\b(REF|HYPERLINK|MERGEFIELD|IF)\b/;
// ─────────────────────────────────────────────────────────────
// §3 XML 工具
// ─────────────────────────────────────────────────────────────
/** 读属性值（xmldom 缺属性返回 ''，归一为 null；与 python .get(None) 语义对齐） */
function qval(el, name) {
    if (!el)
        return null;
    const value = el.getAttribute(name);
    return value === '' ? null : value;
}
/** 直接子元素（对齐 python findall('w:x') 直接子级语义） */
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
/** 段落文本 = 全部后代 w:t 拼接（1:1 text_of） */
function textOf(el) {
    const nodes = el.getElementsByTagName('w:t');
    let text = '';
    for (let i = 0; i < nodes.length; i++) {
        text += nodes[i].textContent ?? '';
    }
    return text;
}
function round2(value) {
    return Math.round(value * 100) / 100;
}
/**
 * 复刻 Python round(x, 1)：十进制正确舍入 + 平局取偶（1:1 脚本 dims 排序前的
 * round(width, 1)）。JS 的 Math.round 为 half-up，对 x.x5 平局点（如 20.75 /
 * 21.25 cm）会得出与脚本相反的 A4 判定。实现：toFixed(60) 给出 double 的精确
 * 十进制展开（纸张尺寸域内 ≤ 50 位小数），在其上做 half-to-even。
 */
function pythonRound1(x) {
    const negative = x < 0;
    const fixed = Math.abs(x).toFixed(60);
    const dot = fixed.indexOf('.');
    const whole = Number(fixed.slice(0, dot));
    const decimals = fixed.slice(dot + 1);
    const first = Number(decimals[0] ?? '0');
    const second = decimals[1] ?? '0';
    let up;
    if (second > '5')
        up = true;
    else if (second < '5')
        up = false;
    else
        up = /[1-9]/.test(decimals.slice(2)) || first % 2 === 1;
    const rounded = whole + (up ? first + 1 : first) / 10;
    return negative ? -rounded : rounded;
}
function cmFromTwip(twip) {
    return round2(twip / DXA_PER_CM);
}
function toNumber(value) {
    if (value === null)
        return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
}
export function isHeadingStyle(pStyle) {
    return !!pStyle && (pStyle.startsWith('Heading') || pStyle === 'Title');
}
/** 软警告集合锁定 = 恰两项（恒 soft: true） */
const SOFT_CODES = new Set(['profile-margins', 'profile-body-size']);
function pushFinding(findings, severity, code, message, location = '') {
    findings.push(SOFT_CODES.has(code)
        ? { severity, code, message, location, soft: true }
        : { severity, code, message, location });
}
function extractRunProps(rpr) {
    if (!rpr)
        return { eastAsia: null, ascii: null, sizePt: null };
    const fonts = firstDirectChild(rpr, 'w:rFonts');
    const halfPoints = toNumber(qval(firstDirectChild(rpr, 'w:sz'), 'w:val'));
    return {
        eastAsia: qval(fonts, 'w:eastAsia'),
        ascii: qval(fonts, 'w:ascii') ?? qval(fonts, 'w:hAnsi'),
        sizePt: halfPoints === null ? null : halfPoints / 2
    };
}
function firstRunProps(style) {
    if (!style)
        return { eastAsia: null, ascii: null, sizePt: null };
    return extractRunProps(firstDirectChild(style, 'w:rPr'));
}
function findNormalStyle(styles) {
    const styleNodes = directChildren(styles, 'w:style');
    for (const style of styleNodes) {
        if (style.getAttribute('w:type') !== 'paragraph')
            continue;
        const styleId = (style.getAttribute('w:styleId') || '').toLowerCase();
        const name = (qval(firstDirectChild(style, 'w:name'), 'w:val') || '').toLowerCase();
        if (styleId === 'normal' || name === 'normal' || name === '正文')
            return style;
    }
    return null;
}
/** 合并基线：docDefaults rPrDefault + Normal（Normal 优先，1:1 style_baseline） */
function resolveBaseline(stylesXml) {
    if (!stylesXml) {
        return {
            defaults: { eastAsia: null, ascii: null, sizePt: null },
            normal: { eastAsia: null, ascii: null, sizePt: null },
            effective: { eastAsia: null, ascii: null, sizePt: null },
            hasRprDefault: false
        };
    }
    const rprDefault = firstDirectChild(firstDirectChild(firstDirectChild(stylesXml, 'w:docDefaults'), 'w:rPrDefault'), 'w:rPr');
    const defaults = extractRunProps(rprDefault);
    const normal = firstRunProps(findNormalStyle(stylesXml));
    return {
        defaults,
        normal,
        effective: {
            eastAsia: normal.eastAsia ?? defaults.eastAsia,
            ascii: normal.ascii ?? defaults.ascii,
            sizePt: normal.sizePt ?? defaults.sizePt
        },
        hasRprDefault: rprDefault !== null
    };
}
function describeLineSpacingRule(rule) {
    if (rule.mode === 'fixed')
        return `固定 ${rule.fixedPt}pt`;
    if (typeof rule.multiple === 'number')
        return `${rule.multiple} 倍`;
    const range = rule.multiple;
    return `${range.min}–${range.max} 倍`;
}
/**
 * 【校准】显式行距偏离判定：仅检查显式设置（无 w:spacing/w:line 不报）。
 * multiple 档：w:lineRule auto（缺省视同 auto）→ 倍数 = line/240；
 * fixed 档：lineRule exact/atLeast → pt = line/20；形态不匹配即偏离。
 */
function checkLineSpacingDeviation(rule, ppr) {
    const spacing = ppr ? firstDirectChild(ppr, 'w:spacing') : null;
    const line = toNumber(qval(spacing, 'w:line'));
    if (line === null || line <= 0)
        return null;
    const lineRule = qval(spacing, 'w:lineRule') ?? 'auto';
    const isFixedShape = lineRule === 'exact' || lineRule === 'atLeast';
    const expected = describeLineSpacingRule(rule);
    if (rule.mode === 'fixed') {
        const fixedPt = rule.fixedPt;
        if (isFixedShape) {
            const pt = line / 20;
            return Math.abs(pt - fixedPt) > fixedPt * LINE_SPACING_TOLERANCE
                ? { current: `固定 ${round2(pt)}pt`, expected }
                : null;
        }
        return { current: `${round2(line / 240)} 倍`, expected };
    }
    if (isFixedShape)
        return { current: `固定 ${round2(line / 20)}pt`, expected };
    const multiple = line / 240;
    const bounds = typeof rule.multiple === 'number'
        ? {
            min: rule.multiple * (1 - LINE_SPACING_TOLERANCE),
            max: rule.multiple * (1 + LINE_SPACING_TOLERANCE)
        }
        : rule.multiple;
    return multiple < bounds.min || multiple > bounds.max
        ? { current: `${round2(multiple)} 倍`, expected }
        : null;
}
/** 【校准】显式首行缩进偏离判定：优先 w:firstLineChars（1/100 字符），否则 twip/240 */
function checkIndentDeviation(expectedChars, ppr) {
    if (expectedChars === null)
        return null;
    const ind = ppr ? firstDirectChild(ppr, 'w:ind') : null;
    if (!ind)
        return null;
    const expected = `${expectedChars} 字符`;
    const firstLineChars = toNumber(qval(ind, 'w:firstLineChars'));
    if (firstLineChars !== null) {
        const chars = firstLineChars / 100;
        return Math.abs(chars - expectedChars) > INDENT_TOLERANCE_CHARS
            ? { current: `${round2(chars)} 字符`, expected }
            : null;
    }
    const firstLine = toNumber(qval(ind, 'w:firstLine'));
    if (firstLine === null)
        return null;
    const chars = firstLine / TWIP_PER_INDENT_CHAR;
    return Math.abs(chars - expectedChars) > INDENT_TOLERANCE_CHARS
        ? { current: `${round2(chars)} 字符`, expected }
        : null;
}
/** 伪缩进：段首连续 ≥2 个空格/全角空格 且无显式首行缩进（【校准】cleanupPreview 口径）（1.3 复用：导出） */
export function isFakeIndentParagraph(text, ppr) {
    if (!/^[ \u3000]{2,}/.test(text))
        return false;
    const ind = ppr ? firstDirectChild(ppr, 'w:ind') : null;
    if (qval(ind, 'w:firstLine') !== null || qval(ind, 'w:firstLineChars') !== null)
        return false;
    return true;
}
/**
 * body 段落统计（单遍扫描）。仅遍历 w:body 直接子级 w:p
 * （表格单元格段落不入统计，1:1 python findall('.//w:body/w:p')）。
 */
function collectBodyParagraphStats(body, ruleSet) {
    const stats = {
        total: 0,
        styleUsage: new Map(),
        spaceAlignmentCount: 0,
        fakeNumberingCount: 0,
        emptyParagraphCount: 0,
        fakeIndentCount: 0,
        trailingSpaceCount: 0,
        lineSpacingDeviations: [],
        indentDeviations: []
    };
    const paragraphs = directChildren(body, 'w:p');
    for (let i = 0; i < paragraphs.length; i++) {
        const paragraph = paragraphs[i];
        const text = textOf(paragraph);
        const ppr = firstDirectChild(paragraph, 'w:pPr');
        const pStyle = qval(firstDirectChild(ppr, 'w:pStyle'), 'w:val');
        stats.total += 1;
        stats.styleUsage.set(pStyle ?? '(none)', (stats.styleUsage.get(pStyle ?? '(none)') ?? 0) + 1);
        if (SPACE_ALIGNMENT_RE.test(text))
            stats.spaceAlignmentCount += 1;
        // 标题（Heading1-3 / Title）带编号前缀是合法层级，不算手打编号
        const numPr = ppr ? firstDirectChild(ppr, 'w:numPr') : null;
        if (!isHeadingStyle(pStyle) && FAKE_NUMBERING_RE.test(text) && !numPr) {
            stats.fakeNumberingCount += 1;
        }
        if (!text && paragraph.getElementsByTagName('w:drawing').length === 0) {
            stats.emptyParagraphCount += 1;
        }
        // 【校准】伪缩进口径：非 Heading/Title 段（标题层级首行空格不算伪缩进；表格段落
        // 已由 body 直接子级遍历天然排除）
        if (!isHeadingStyle(pStyle) && isFakeIndentParagraph(text, ppr)) {
            stats.fakeIndentCount += 1;
        }
        // 行尾空格：非纯空段且尾部含空格/全角空格
        if (text.trim().length > 0 && /[ \u3000]$/.test(text))
            stats.trailingSpaceCount += 1;
        // 标题段不参与正文行距 / 缩进档位对比
        if (isHeadingStyle(pStyle))
            continue;
        const spacingDeviation = checkLineSpacingDeviation(ruleSet.lineSpacing, ppr);
        if (spacingDeviation)
            stats.lineSpacingDeviations.push({ ...spacingDeviation, index: i + 1 });
        const indentDeviation = checkIndentDeviation(ruleSet.firstLineIndentChars, ppr);
        if (indentDeviation)
            stats.indentDeviations.push({ ...indentDeviation, index: i + 1 });
    }
    return stats;
}
/** 清理预览四类计数（AD-6 探测语义；1.2 只计数，1.3 执行） */
export function collectCleanupPreview(body) {
    const stats = collectBodyParagraphStats(body, PROFILE_RULES.litigation // 行距 / 缩进偏离不参与计数；档位仅影响那两项，取值不影响四类计数
    );
    return {
        fakeIndent: stats.fakeIndentCount,
        trailingSpace: stats.trailingSpaceCount,
        emptyParagraph: stats.emptyParagraphCount,
        fakeNumbering: stats.fakeNumberingCount
    };
}
// ─────────────────────────────────────────────────────────────
// §6 检查项实现（1:1 audit_sections / audit_styles / audit_tables / audit_package）
// ─────────────────────────────────────────────────────────────
function auditSections(document, profileId, findings) {
    const sections = [];
    const sectPrs = Array.from(document.getElementsByTagName('w:sectPr'));
    if (sectPrs.length === 0) {
        pushFinding(findings, 'error', 'missing-section', '文档没有可识别的节属性。');
        return sections;
    }
    const marginsRule = PROFILE_RULES[profileId].margins;
    const expectedMargins = [
        marginsRule.topCm,
        marginsRule.bottomCm,
        marginsRule.leftCm,
        marginsRule.rightCm
    ];
    sectPrs.forEach((sect, idx) => {
        const index = idx + 1;
        const location = `word/document.xml · 第 ${index} 节`;
        const page = firstDirectChild(sect, 'w:pgSz');
        const margins = firstDirectChild(sect, 'w:pgMar');
        const widthTwip = toNumber(qval(page, 'w:w'));
        const heightTwip = toNumber(qval(page, 'w:h'));
        const width = widthTwip === null ? null : cmFromTwip(widthTwip);
        const height = heightTwip === null ? null : cmFromTwip(heightTwip);
        const top = toNumber(qval(margins, 'w:top'));
        const bottom = toNumber(qval(margins, 'w:bottom'));
        const left = toNumber(qval(margins, 'w:left'));
        const right = toNumber(qval(margins, 'w:right'));
        const marginsCm = top === null || bottom === null || left === null || right === null
            ? null
            : {
                top: cmFromTwip(top),
                bottom: cmFromTwip(bottom),
                left: cmFromTwip(left),
                right: cmFromTwip(right)
            };
        sections.push({ index, pageWidthCm: width, pageHeightCm: height, marginsCm });
        if (width === null || height === null) {
            pushFinding(findings, 'error', 'missing-page-size', '节未显式设置纸张尺寸。', location);
        }
        else {
            // 1:1 脚本：round(x, 1)（十进制正确舍入 + 平局取偶）后排序与 21.0 × 29.7 对比（容忍横版）
            const dims = [pythonRound1(width), pythonRound1(height)].sort((a, b) => a - b);
            const isA4 = Math.abs(dims[0] - 21.0) <= A4_TOLERANCE_CM && Math.abs(dims[1] - 29.7) <= A4_TOLERANCE_CM;
            if (!isA4) {
                pushFinding(findings, 'warning', 'non-a4', `纸张尺寸为 ${width} × ${height} cm，不是 A4 → A4（21.0 × 29.7 cm）`, location);
            }
        }
        if (marginsCm === null) {
            pushFinding(findings, 'error', 'missing-margins', '节未完整显式设置四周页边距。', location);
        }
        else {
            const actual = [marginsCm.top, marginsCm.bottom, marginsCm.left, marginsCm.right];
            const deviation = expectedMargins.some((target, i) => Math.abs(actual[i] - target) > MARGIN_TOLERANCE_CM);
            if (deviation) {
                pushFinding(findings, 'warning', 'profile-margins', `页边距 上 ${actual[0]} / 下 ${actual[1]} / 左 ${actual[2]} / 右 ${actual[3]} cm → 上 ${expectedMargins[0]} / 下 ${expectedMargins[1]} / 左 ${expectedMargins[2]} / 右 ${expectedMargins[3]} cm`, location);
            }
        }
    });
    return sections;
}
function auditStyles(stylesXml, profileId, findings) {
    const baseline = resolveBaseline(stylesXml);
    if (!stylesXml) {
        pushFinding(findings, 'error', 'missing-styles', '缺少 styles.xml。');
        return baseline;
    }
    // 1:1 脚本 `if not baseline:`：baseline 为空 ⟺ rPrDefault 不存在且 Normal 无有效值
    // （rPrDefault 存在时即使属性全空也继续逐项检查，不早退报 missing-normal-style）
    if (!baseline.hasRprDefault &&
        baseline.normal.eastAsia === null &&
        baseline.normal.ascii === null &&
        baseline.normal.sizePt === null) {
        pushFinding(findings, 'warning', 'missing-normal-style', '未识别到正文/Normal 样式基线。');
        return baseline;
    }
    const ruleSet = PROFILE_RULES[profileId];
    const auditProfile = AUDIT_PROFILE_MAP[profileId];
    const cjk = (baseline.effective.eastAsia ?? '').trim();
    const latin = (baseline.effective.ascii ?? '').trim();
    if (!cjk) {
        pushFinding(findings, 'warning', 'missing-cjk-font', '正文样式未显式设置东亚字体。');
    }
    else if (!SERIF_CJK.includes(cjk.toLowerCase()) && WHITELIST_AUDIT_PROFILES.has(auditProfile)) {
        pushFinding(findings, 'warning', 'unexpected-cjk-font', `正文东亚字体 ${cjk} → ${ruleSet.bodyFont.eastAsia}（白名单内）`);
    }
    if (!latin) {
        pushFinding(findings, 'warning', 'missing-latin-font', '正文样式未显式设置西文字体。');
    }
    else if (!SERIF_LATIN.includes(latin.toLowerCase()) &&
        WHITELIST_AUDIT_PROFILES.has(auditProfile)) {
        pushFinding(findings, 'warning', 'unexpected-latin-font', `正文西文字体 ${latin} → ${ruleSet.bodyFont.latin}（白名单内）`);
    }
    const size = baseline.effective.sizePt;
    if (size === null) {
        pushFinding(findings, 'warning', 'missing-body-size', '正文样式未显式设置字号。');
    }
    else if (Math.abs(size - ruleSet.bodySizePt) > SIZE_TOLERANCE_PT) {
        pushFinding(findings, 'warning', 'profile-body-size', `正文字号 ${round2(size)}pt → ${ruleSet.bodySizePt}pt`);
    }
    // heading-outline：标题样式缺 w:outlineLvl（1:1 audit_styles 尾段）
    const styleNodes = directChildren(stylesXml, 'w:style');
    let headingCount = 0;
    let missingOutline = 0;
    for (const style of styleNodes) {
        if (style.getAttribute('w:type') !== 'paragraph')
            continue;
        const styleId = style.getAttribute('w:styleId') || '';
        const name = qval(firstDirectChild(style, 'w:name'), 'w:val') || '';
        if (/(heading|标题)\s*[1-9一二三四五六七八九]/i.test(`${styleId} ${name}`)) {
            headingCount += 1;
            const outlineLvl = firstDirectChild(firstDirectChild(style, 'w:pPr'), 'w:outlineLvl');
            if (!outlineLvl)
                missingOutline += 1;
        }
    }
    if (headingCount > 0 && missingOutline > 0) {
        pushFinding(findings, 'warning', 'heading-outline', `${missingOutline}/${headingCount} 个标题样式没有显式大纲级别 → 补充 w:outlineLvl（目录和导航可能失效）`);
    }
    return baseline;
}
function auditTables(document, profileId, findings) {
    const tables = Array.from(document.getElementsByTagName('w:tbl'));
    const ruleSet = PROFILE_RULES[profileId];
    if (ruleSet.table.structuredRequired && tables.length === 0) {
        pushFinding(findings, 'error', 'table-required', `${ruleSet.displayName}要求至少包含一个结构化表格。`);
    }
    const infos = [];
    let missingGrid = 0;
    let missingWidth = 0;
    let missingHeader = 0;
    let exactRows = 0;
    tables.forEach((table, idx) => {
        const grid = firstDirectChild(table, 'w:tblGrid');
        const gridCols = grid ? directChildren(grid, 'w:gridCol').length : 0;
        // 网格列一致性：gridCol 数 vs 首行单元格数（【校准】扩展：列数不一致视同缺网格）
        const firstRow = directChildren(table, 'w:tr')[0] ?? null;
        const firstRowCells = firstRow ? directChildren(firstRow, 'w:tc').length : 0;
        const hasGrid = !!grid && (firstRowCells === 0 || gridCols === firstRowCells);
        if (!hasGrid)
            missingGrid += 1;
        const tblW = firstDirectChild(firstDirectChild(table, 'w:tblPr'), 'w:tblW');
        const widthVal = qval(tblW, 'w:w');
        // 1:1 脚本查 tblW 存在性；【校准】按 FR 口径放宽到 pct 100%（'100%' 或 5000 五十分之一）
        const fullWidth = !!tblW && qval(tblW, 'w:type') === 'pct' && (widthVal === '100%' || widthVal === '5000');
        if (!fullWidth)
            missingWidth += 1;
        const rows = directChildren(table, 'w:tr');
        const headerRow = rows[0] ?? null;
        const repeatHeader = !!headerRow && !!firstDirectChild(firstDirectChild(headerRow, 'w:trPr'), 'w:tblHeader');
        if (rows.length > 0 && !repeatHeader)
            missingHeader += 1;
        let fixedRowHeight = false;
        for (const row of rows) {
            const height = firstDirectChild(firstDirectChild(row, 'w:trPr'), 'w:trHeight');
            if (height && qval(height, 'w:hRule') === 'exact') {
                exactRows += 1;
                fixedRowHeight = true;
            }
        }
        infos.push({ index: idx + 1, hasGrid, fullWidth, repeatHeader, fixedRowHeight });
    });
    if (missingGrid > 0) {
        pushFinding(findings, 'warning', 'table-grid', `${missingGrid} 个表格缺少显式 tblGrid 或网格列不一致 → 显式 tblGrid 且列数一致`);
    }
    if (missingWidth > 0) {
        pushFinding(findings, 'warning', 'table-width', `${missingWidth} 个表格缺少显式表宽 → w:tblW pct 100%`);
    }
    if (missingHeader > 0 && tables.length > 0) {
        pushFinding(findings, 'warning', 'repeat-header', `${missingHeader} 个表格首行未设置重复表头 → w:tblHeader`);
    }
    if (exactRows > 0) {
        pushFinding(findings, 'warning', 'exact-row-height', `${exactRows} 行使用固定行高，可能截断文字 → 自动行高`);
    }
    return infos;
}
// ─────────────────────────────────────────────────────────────
// §7 检查主入口
// ─────────────────────────────────────────────────────────────
const EMPTY_BASELINE = {
    defaultFontEastAsia: null,
    defaultFontLatin: null,
    normalFontEastAsia: null,
    normalFontLatin: null,
    bodySizePt: null
};
const EMPTY_CLEANUP = {
    fakeIndent: 0,
    trailingSpace: 0,
    emptyParagraph: 0,
    fakeNumbering: 0
};
function summarize(findings) {
    let error = 0;
    let warning = 0;
    let info = 0;
    for (const finding of findings) {
        if (finding.severity === 'error')
            error += 1;
        else if (finding.severity === 'warning')
            warning += 1;
        else
            info += 1;
    }
    return { error, warning, info, compliant: error === 0 && warning === 0 };
}
function emptyReport(findings) {
    return {
        baseline: { ...EMPTY_BASELINE },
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
        findings,
        summary: summarize(findings),
        cleanupPreview: { ...EMPTY_CLEANUP }
    };
}
function toStyleNameMap(stylesXml) {
    const map = new Map();
    if (!stylesXml)
        return map;
    for (const style of directChildren(stylesXml, 'w:style')) {
        const styleId = style.getAttribute('w:styleId') || '';
        const name = qval(firstDirectChild(style, 'w:name'), 'w:val') || '';
        if (styleId)
            map.set(styleId, name);
    }
    return map;
}
/**
 * 对 .docx Buffer 做只读格式检查（FR-18 / AD-4）。
 * 损坏 / 结构不完整不抛异常，返回含 invalid-docx finding 的报告（脚本语义 1:1）。
 */
export function inspectDocxBuffer(buffer, profileId) {
    const unpacked = readDocxParts(buffer);
    if (!unpacked.ok) {
        return emptyReport([
            {
                severity: 'error',
                code: 'invalid-docx',
                message: `无法打开 DOCX：${unpacked.detail}`,
                location: ''
            }
        ]);
    }
    const parts = unpacked.parts;
    const findings = [];
    // 部件缺失：逐部件报 missing-part（styles 缺失走 missing-styles）+ 聚合 invalid-docx
    for (const missing of parts.missingRequired) {
        if (missing === 'word/styles.xml')
            continue;
        pushFinding(findings, 'error', 'missing-part', `缺少 OOXML 部件：${missing}`);
    }
    if (parts.missingRequired.length > 0) {
        pushFinding(findings, 'error', 'invalid-docx', `结构不完整：缺少必需部件 ${parts.missingRequired.join('、')}`, '');
    }
    const documentXml = parts.documents.get('word/document.xml') ?? null;
    const documentRoot = documentXml?.documentElement ?? null;
    const stylesXml = parts.documents.get('word/styles.xml') ?? null;
    const stylesRoot = stylesXml?.documentElement ?? null;
    let baseline = { ...EMPTY_BASELINE };
    let sections = [];
    let tables = [];
    const paragraphs = {
        total: 0,
        styleUsage: [],
        fakeIndentCount: 0,
        trailingSpaceCount: 0,
        emptyParagraphCount: 0,
        fakeNumberingCount: 0,
        spaceAlignmentCount: 0
    };
    let cleanupPreview = { ...EMPTY_CLEANUP };
    if (!documentRoot) {
        pushFinding(findings, 'error', 'missing-document', '无法解析 word/document.xml。');
    }
    else {
        const body = documentRoot.getElementsByTagName('w:body')[0];
        if (!body) {
            pushFinding(findings, 'error', 'missing-document', '无法解析 word/document.xml。');
        }
        else {
            const ruleSet = PROFILE_RULES[profileId];
            sections = auditSections(documentRoot, profileId, findings);
            const styleBaseline = auditStyles(stylesRoot, profileId, findings);
            baseline = {
                defaultFontEastAsia: styleBaseline.defaults.eastAsia,
                defaultFontLatin: styleBaseline.defaults.ascii,
                normalFontEastAsia: styleBaseline.normal.eastAsia,
                normalFontLatin: styleBaseline.normal.ascii,
                bodySizePt: styleBaseline.effective.sizePt
            };
            tables = auditTables(documentRoot, profileId, findings);
            const stats = collectBodyParagraphStats(body, ruleSet);
            cleanupPreview = {
                fakeIndent: stats.fakeIndentCount,
                trailingSpace: stats.trailingSpaceCount,
                emptyParagraph: stats.emptyParagraphCount,
                fakeNumbering: stats.fakeNumberingCount
            };
            const styleNameMap = toStyleNameMap(stylesRoot);
            const usage = Array.from(stats.styleUsage.entries())
                .map(([styleId, count]) => ({
                styleId,
                styleName: styleId === '(none)' ? '' : (styleNameMap.get(styleId) ?? ''),
                count
            }))
                // 稳定输出（测试可断言）：先按计数降序，再按 styleId 字典序
                .sort((a, b) => b.count - a.count || (a.styleId < b.styleId ? -1 : 1));
            paragraphs.total = stats.total;
            paragraphs.styleUsage = usage;
            paragraphs.fakeIndentCount = stats.fakeIndentCount;
            paragraphs.trailingSpaceCount = stats.trailingSpaceCount;
            paragraphs.emptyParagraphCount = stats.emptyParagraphCount;
            paragraphs.fakeNumberingCount = stats.fakeNumberingCount;
            paragraphs.spaceAlignmentCount = stats.spaceAlignmentCount;
            if (stats.spaceAlignmentCount > 0) {
                pushFinding(findings, 'info', 'space-alignment', `${stats.spaceAlignmentCount} 个正文段落疑似用连续空格对齐。`);
            }
            if (stats.fakeNumberingCount > 0) {
                pushFinding(findings, 'info', 'fake-numbering', `${stats.fakeNumberingCount} 个段落疑似手打编号或项目符号。`);
            }
            const emptyThreshold = Math.max(EMPTY_PARAGRAPH_MIN, Math.trunc(stats.total * EMPTY_PARAGRAPH_RATIO));
            if (stats.emptyParagraphCount > emptyThreshold) {
                pushFinding(findings, 'warning', 'empty-paragraphs', `正文有 ${stats.emptyParagraphCount} 个空段落，疑似空段推版 → 删除多余空段`);
            }
            for (const deviation of stats.lineSpacingDeviations) {
                pushFinding(findings, 'warning', 'profile-line-spacing', `第 ${deviation.index} 段行距 ${deviation.current} → ${deviation.expected}`, `word/document.xml · 第 ${deviation.index} 段`);
            }
            for (const deviation of stats.indentDeviations) {
                pushFinding(findings, 'warning', 'profile-indent', `第 ${deviation.index} 段首行缩进 ${deviation.current} → ${deviation.expected}`, `word/document.xml · 第 ${deviation.index} 段`);
            }
            // 域指令（1:1 audit_package；instrText 全文拼接）
            const instructions = Array.from(documentRoot.getElementsByTagName('w:instrText'))
                .map((node) => node.textContent ?? '')
                .join(' ');
            if (/\bTOC\b/i.test(instructions)) {
                pushFinding(findings, 'info', 'toc-field', '检测到自动目录字段。');
            }
            if (/\bPAGE\b/i.test(instructions)) {
                pushFinding(findings, 'info', 'page-field', '检测到页码字段。');
            }
            const complexFields = instructions.match(COMPLEX_FIELD_RE);
            if (complexFields) {
                pushFinding(findings, 'info', 'field-complex', `检测到复杂域（${Array.from(new Set(complexFields)).join('/')}）；按规范排版不处理。`);
            }
            // 隐藏文字 / 修订（1:1：document 范围内查找）
            if (documentRoot.getElementsByTagName('w:hidden').length > 0 ||
                documentRoot.getElementsByTagName('w:vanish').length > 0) {
                pushFinding(findings, 'warning', 'hidden-text', '文档包含隐藏文字。');
            }
            if (documentRoot.getElementsByTagName('w:ins').length > 0 ||
                documentRoot.getElementsByTagName('w:del').length > 0) {
                pushFinding(findings, 'warning', 'tracked-changes', '文档包含修订记录；交付前确认保留或清理策略。');
            }
            // 嵌入对象（【校准】扩展：OLE 对象 / 公式）
            if (documentRoot.getElementsByTagName('w:object').length > 0 ||
                documentRoot.getElementsByTagName('m:oMath').length > 0) {
                pushFinding(findings, 'info', 'embedded-object', '检测到嵌入对象（OLE 对象或公式）；按规范排版不处理。');
            }
        }
    }
    // 批注（parts 级检查，1:1 audit_package）
    const commentsXml = walkTextContainersCommentCount(parts);
    if (commentsXml > 0) {
        pushFinding(findings, 'warning', 'comments', `文档包含 ${commentsXml} 条批注。`);
    }
    // 元数据（docProps/core.xml）
    const coreXml = parts.zip.getEntry('docProps/core.xml');
    if (coreXml) {
        const coreText = readCoreText(parts, 'docProps/core.xml');
        if (coreText && hasNonEmptyMetadata(coreText)) {
            pushFinding(findings, 'info', 'metadata', '文档包含作者/最后修改者元数据；对外交付时检查是否需要清理。');
        }
    }
    return {
        baseline,
        sections,
        paragraphs,
        tables,
        findings,
        summary: summarize(findings),
        cleanupPreview
    };
}
/** 批注计数（word/comments.xml 的 w:comment 数；部件缺失 → 0）。
 *  走 readXml 惰性解析——comments.xml 不在 readDocxParts 预解析两件内，
 *  直接读 documents 缓存会恒为 null 导致批注永远检不出。 */
function walkTextContainersCommentCount(parts) {
    const commentsXml = readXml(parts, 'word/comments.xml');
    const root = commentsXml?.documentElement;
    if (!root)
        return 0;
    return root.getElementsByTagName('w:comment').length;
}
/** core.xml 文本（不走 documents 缓存：非 wordprocessingml 主部件） */
function readCoreText(parts, partName) {
    const entry = parts.zip.getEntry(partName);
    if (!entry)
        return null;
    try {
        return parts.zip.readAsText(entry, 'utf-8');
    }
    catch {
        return null;
    }
}
/** dc:creator / cp:lastModifiedBy 是否存在非空值（轻量正则，避免再引 DOMParser） */
function hasNonEmptyMetadata(coreXmlText) {
    const tagText = (tag) => {
        const match = coreXmlText.match(new RegExp(`<(?:\\w+:)?${tag}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`));
        return match ? (match[1] ?? '').trim() : null;
    };
    const creator = tagText('creator');
    const lastModifiedBy = tagText('lastModifiedBy');
    return (!!creator && creator.length > 0) || (!!lastModifiedBy && lastModifiedBy.length > 0);
}
/** 不可安全处理 code → 展示标签（与渲染层 auditFindingMeta 同语义） */
const UNSAFE_CODE_LABELS = {
    'hidden-text': '隐藏文字',
    'tracked-changes': '修订痕迹',
    comments: '批注',
    'field-complex': '其他自动字段',
    'embedded-object': '嵌入对象'
};
/**
 * 报告 → Markdown（1:1 Story §4 模板；空分组不输出；soft 项附「按模板排版可忽略」）。
 */
export function auditReportToMarkdown(report, meta) {
    const { summary } = report;
    const conclusion = summary.compliant
        ? '已合规：未发现需处理的格式差异'
        : `检查完成：${summary.error + summary.warning + summary.info} 项差异（错误 ${summary.error} / 警告 ${summary.warning} / 提示 ${summary.info}）`;
    const lines = [
        `# 格式检查报告：${meta.fileName}`,
        '',
        `- 排版规范：${meta.profileName}（${meta.profileState}）`,
        `- 检查时间：${meta.savedAt}`,
        `- 结论：${conclusion}`,
        ''
    ];
    const group = (title, severity) => {
        const items = report.findings.filter((f) => f.severity === severity);
        if (items.length === 0)
            return;
        lines.push(`## ${title}（${items.length}）`, '');
        for (const item of items) {
            const location = item.location ? `（${item.location}）` : '';
            const softNote = item.soft ? '（按模板排版可忽略）' : '';
            lines.push(`- [ ] ${item.message}${location}${softNote}`);
        }
        lines.push('');
    };
    group('错误', 'error');
    group('警告', 'warning');
    group('提示', 'info');
    // 不可安全处理（由 findings 聚合生成；全为 0 不输出）
    const unsafeCounts = new Map();
    for (const finding of report.findings) {
        if (UNSAFE_CODE_LABELS[finding.code]) {
            unsafeCounts.set(finding.code, (unsafeCounts.get(finding.code) ?? 0) + 1);
        }
    }
    if (unsafeCounts.size > 0) {
        const total = Array.from(unsafeCounts.values()).reduce((sum, n) => sum + n, 0);
        lines.push(`## 不可安全处理 · 共 ${total} 处`, '');
        for (const [code, count] of Array.from(unsafeCounts.entries())) {
            lines.push(`- ${UNSAFE_CODE_LABELS[code]}：${count} 处`);
        }
        lines.push('');
    }
    lines.push('## 排版清理清单', '', `- 段首空格（伪缩进）：${report.cleanupPreview.fakeIndent} 处`, `- 行尾空格：${report.cleanupPreview.trailingSpace} 处`, `- 纯空段：${report.cleanupPreview.emptyParagraph} 处`, `- 手打编号：${report.cleanupPreview.fakeNumbering} 处`, '', '---', '', '本报告为只读检查结论，原件未改动。');
    return lines.join('\n');
}
