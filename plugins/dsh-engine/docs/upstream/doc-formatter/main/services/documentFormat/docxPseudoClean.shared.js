/**
 * 伪格式清理引擎（Story fmt-1-3；AD-6）
 *
 * 四类清理（fakeIndent / trailingSpace / emptyParagraph / fakeNumbering）——
 * 判定口径与 1.2 collectBodyParagraphStats（docxAudit.shared.ts）逐条一致，
 * 复用其正则与判定件（FAKE_NUMBERING_RE / isHeadingStyle / isFakeIndentParagraph），
 * 保证弹窗计数（cleanupPreview）与执行清单（applied）同源一致。
 *
 * 清理范围 = body 直接子级 w:p（表格段落天然排除，1:1 1.2 遍历口径）；
 * location 序号 = 清理开始前 body 直接子级 1-based 序号（预扫固定，删除不漂移）。
 *
 * 纯模块纪律：不 import electron / fs / path——仅 docxPackage 内核 + docxAudit 判定件，
 * 可被 node:test 直接加载（tsconfig.tests.json 白名单登记）。
 */
import { DOMParser } from '@xmldom/xmldom';
import { FAKE_NUMBERING_RE, isFakeIndentParagraph, isHeadingStyle } from './docxAudit.shared.js';
import { readXml, serializeXml, updatePart } from './docxPackage.shared.js';
// ─────────────────────────────────────────────────────────────
// §2 XML 工具（与 docxAudit 既有私有工具同款实现，模块内自持）
// ─────────────────────────────────────────────────────────────
/** 读属性值（xmldom 缺属性返回 ''，归一为 null） */
function qval(el, name) {
    if (!el)
        return null;
    const value = el.getAttribute(name);
    return value === '' ? null : value;
}
/** 直接子元素（对齐 findall('w:x') 直接子级语义） */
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
/** 段落文本 = 全部后代 w:t 拼接（1:1 1.2 textOf） */
function paragraphText(el) {
    const nodes = el.getElementsByTagName('w:t');
    let text = '';
    for (let i = 0; i < nodes.length; i++) {
        text += nodes[i].textContent ?? '';
    }
    return text;
}
/** w:pPr 子元素 schema 顺序（插入定位用，与 docxNormalize 同表） */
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
/** 按 schema 顺序插入子元素（已有同名元素时不重复插入——调用方先更新） */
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
/** w:pPr 不存在则创建（w:p 首子元素，schema 要求） */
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
// ─────────────────────────────────────────────────────────────
// §3 文本层字符消耗（w:t 按文档序 / 逆序；data 与 nodeValue 双写——xmldom 0.9）
// ─────────────────────────────────────────────────────────────
/**
 * xmldom 0.9 文本节点：`.data` 与 `.nodeValue` 是两个独立存储——
 * 序列化器（XMLSerializer）读 `.data`，而 `textContent` / 后续阶段重读
 * （paragraphText 系）读 `.nodeValue`。仅写 `.data` 会让阶段间重读到陈旧
 * 文本（前缀提取长度与真实剩余文本错位，造成过度消耗），必须双写同步。
 */
function setTextNodeValue(textNode, next) {
    textNode.data = next;
    textNode.nodeValue = next;
}
/** 从段首消耗 count 个字符（前缀可能跨多个 run/w:t） */
function consumeLeadingChars(paragraph, count) {
    if (count <= 0)
        return;
    const texts = paragraph.getElementsByTagName('w:t');
    let remaining = count;
    for (let i = 0; i < texts.length && remaining > 0; i++) {
        const textNode = texts[i].firstChild;
        if (!textNode || typeof textNode.data !== 'string' || textNode.data.length === 0)
            continue;
        const take = Math.min(remaining, textNode.data.length);
        setTextNodeValue(textNode, textNode.data.slice(take));
        remaining -= take;
    }
}
/** 从段尾消耗 count 个字符（行尾空格的净差异） */
function consumeTrailingChars(paragraph, count) {
    if (count <= 0)
        return;
    const texts = paragraph.getElementsByTagName('w:t');
    let remaining = count;
    for (let i = texts.length - 1; i >= 0 && remaining > 0; i--) {
        const textNode = texts[i].firstChild;
        if (!textNode || typeof textNode.data !== 'string' || textNode.data.length === 0)
            continue;
        const take = Math.min(remaining, textNode.data.length);
        setTextNodeValue(textNode, textNode.data.slice(0, textNode.data.length - take));
        remaining -= take;
    }
}
// ─────────────────────────────────────────────────────────────
// §4 空段保留判定（EPIC：紧邻分节 / 分页 / 表格边界的保留并标注跳过）
// ─────────────────────────────────────────────────────────────
function hasPageBreak(paragraph) {
    const brs = paragraph.getElementsByTagName('w:br');
    for (let i = 0; i < brs.length; i++) {
        if (qval(brs[i], 'w:type') === 'page')
            return true;
    }
    return paragraph.getElementsByTagName('w:lastRenderedPageBreak').length > 0;
}
function hasAnchorLike(paragraph) {
    const tags = [
        'w:bookmarkStart',
        'w:bookmarkEnd',
        'w:commentRangeStart',
        'w:commentRangeEnd',
        'w:fldChar',
        'w:instrText'
    ];
    for (const tag of tags) {
        if (paragraph.getElementsByTagName(tag).length > 0)
            return true;
    }
    return false;
}
/** 语义保留原因（null = 可删除）；优先级：分节符 → 分页符 → 表格边界 → 锚点 */
function emptyParagraphPreserveReason(paragraph) {
    const ppr = firstDirectChild(paragraph, 'w:pPr');
    if (ppr && firstDirectChild(ppr, 'w:sectPr'))
        return '分节符';
    if (hasPageBreak(paragraph))
        return '分页符';
    const prev = paragraph.previousSibling;
    if (prev && prev.nodeType === 1 && prev.nodeName === 'w:tbl')
        return '表格边界';
    const next = paragraph.nextSibling;
    if (next && next.nodeType === 1 && next.nodeName === 'w:tbl')
        return '表格边界';
    if (hasAnchorLike(paragraph))
        return '锚点或域';
    return null;
}
/** 五类布局（含 decimal 顿号变体——lvlText 区分；bullet 不解析数值） */
const NUMBERING_LAYOUTS = {
    'chinese-dun': { numFmt: 'chineseCounting', lvlText: '%1、' },
    'chinese-paren': { numFmt: 'chineseCounting', lvlText: '（%1）' },
    'decimal-dot': { numFmt: 'decimal', lvlText: '%1.' },
    'decimal-dun': { numFmt: 'decimal', lvlText: '%1、' },
    bullet: { numFmt: 'bullet', lvlText: '•' }
};
const CN_DIGITS = {
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9
};
/** 中文数值解析（一~九十九；不在此范围返回 null） */
function parseChineseNumber(s) {
    if (s === '十')
        return 10;
    if (s.length === 1)
        return CN_DIGITS[s] ?? null;
    if (s[0] === '十') {
        const ones = CN_DIGITS[s[1]];
        return s.length === 2 && ones ? 10 + ones : null;
    }
    if (s[1] === '十') {
        const tens = CN_DIGITS[s[0]];
        if (!tens)
            return null;
        if (s.length === 2)
            return tens * 10;
        const ones = CN_DIGITS[s[2]];
        return s.length === 3 && ones ? tens * 10 + ones : null;
    }
    return null;
}
/** 前缀分类（在 FAKE_NUMBERING_RE 命中后提取；返回 null = 形态不可解析） */
function classifyPrefix(prefix) {
    let m = /^\s*([一二三四五六七八九十]+)、/.exec(prefix);
    if (m)
        return { key: 'chinese-dun', value: parseChineseNumber(m[1]) };
    m = /^\s*（([一二三四五六七八九十]+)）/.exec(prefix);
    if (m)
        return { key: 'chinese-paren', value: parseChineseNumber(m[1]) };
    m = /^\s*(\d+)([.、])/.exec(prefix);
    if (m)
        return { key: m[2] === '.' ? 'decimal-dot' : 'decimal-dun', value: Number(m[1]) };
    m = /^\s*([-•●○])/.exec(prefix);
    if (m)
        return { key: 'bullet', value: null };
    return null;
}
/** 序列认定：原序号相邻 + 同类（+ 数字类数值严格 +1 递增；bullet 无值要求） */
function groupRuns(candidates) {
    const runs = [];
    let current = [];
    for (const candidate of candidates) {
        const last = current[current.length - 1];
        const joins = last !== undefined &&
            candidate.index === last.index + 1 &&
            candidate.key === last.key &&
            (candidate.key === 'bullet' ||
                (candidate.value !== null && last.value !== null && candidate.value === last.value + 1));
        if (joins) {
            current.push(candidate);
        }
        else {
            if (current.length > 0)
                runs.push(current);
            current = [candidate];
        }
    }
    if (current.length > 0)
        runs.push(current);
    return runs;
}
// ─────────────────────────────────────────────────────────────
// §6 numbering.xml 构建与注册（新建部件经 putPart 落 zip）
// ─────────────────────────────────────────────────────────────
const NUMBERING_PART = 'word/numbering.xml';
const NUMBERING_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const RELS_PART = 'word/_rels/document.xml.rels';
const RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CONTENT_TYPES_PART = '[Content_Types].xml';
const NUMBERING_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml';
const NUMBERING_REL_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering';
/** 部件写回：已存在 → updatePart；新建 → addFile + 同步缓存（避免 numbering/rels 新建抛错） */
function putPart(parts, name, doc) {
    if (parts.entryNames.includes(name)) {
        updatePart(parts, name, doc);
        return;
    }
    const xml = serializeXml(doc);
    parts.zip.addFile(name, Buffer.from(xml, 'utf-8'));
    parts.entryNames.push(name);
    parts.documents.set(name, doc);
    parts.texts.set(name, xml);
}
function maxNumericAttr(root, tag, attr, fallback) {
    let max = fallback;
    const nodes = root.getElementsByTagName(tag);
    for (let i = 0; i < nodes.length; i++) {
        const v = qval(nodes[i], attr);
        if (v === null)
            continue;
        const n = Number(v);
        if (Number.isFinite(n))
            max = Math.max(max, n);
    }
    return max;
}
function createElWithVal(doc, tag, attr, value) {
    const el = doc.createElement(tag);
    el.setAttribute(attr, value);
    return el;
}
/**
 * 建立编号注册器：numbering.xml 不存在则新建；存在但不可解析 → 返回 null
 * （安全优先：宁可不挂接，不覆盖既有编号定义）。
 */
function createNumberingRegistry(parts) {
    const existing = readXml(parts, NUMBERING_PART);
    if (!existing && parts.entryNames.includes(NUMBERING_PART))
        return null;
    const doc = existing ??
        new DOMParser({ onError: () => { } }).parseFromString(`<w:numbering xmlns:w="${NUMBERING_NS}"/>`, 'text/xml');
    const root = doc.documentElement;
    if (!root)
        return null;
    let nextAbstractNumId = maxNumericAttr(root, 'w:abstractNum', 'w:abstractNumId', -1) + 1;
    let nextNumId = Math.max(maxNumericAttr(root, 'w:num', 'w:numId', 0), 0) + 1;
    const abstractIds = new Map();
    const insertAbstractNum = (el) => {
        const nums = directChildren(root, 'w:num');
        if (nums.length > 0) {
            root.insertBefore(el, nums[0]);
        }
        else {
            root.appendChild(el);
        }
    };
    const appendNum = (el) => {
        const cleanupMarker = firstDirectChild(root, 'w:numIdMacAtCleanup');
        if (cleanupMarker) {
            root.insertBefore(el, cleanupMarker);
        }
        else {
            root.appendChild(el);
        }
    };
    return {
        allocate(key, startValue) {
            let abstractNumId = abstractIds.get(key);
            if (abstractNumId === undefined) {
                abstractNumId = nextAbstractNumId++;
                const abstractNum = doc.createElement('w:abstractNum');
                abstractNum.setAttribute('w:abstractNumId', String(abstractNumId));
                abstractNum.appendChild(createElWithVal(doc, 'w:multiLevelType', 'w:val', 'singleLevel'));
                const lvl = doc.createElement('w:lvl');
                lvl.setAttribute('w:ilvl', '0');
                lvl.appendChild(createElWithVal(doc, 'w:start', 'w:val', '1'));
                lvl.appendChild(createElWithVal(doc, 'w:numFmt', 'w:val', NUMBERING_LAYOUTS[key].numFmt));
                // suff nothing：编号后文本紧跟（默认 tab 会在编号后引入不可控制表位空隙）
                const suff = doc.createElement('w:suff');
                suff.setAttribute('w:val', 'nothing');
                lvl.appendChild(suff);
                lvl.appendChild(createElWithVal(doc, 'w:lvlText', 'w:val', NUMBERING_LAYOUTS[key].lvlText));
                lvl.appendChild(createElWithVal(doc, 'w:lvlJc', 'w:val', 'left'));
                // 缩进归零（left+hanging 成对 = 无缩进）：左缩进 480 会使编号段落整体右移
                // 2 字符，与 fakeIndent 清理后的顶格正文不一致，渲染出「条目不应有的左缩进」
                const lvlPpr = doc.createElement('w:pPr');
                const ind = doc.createElement('w:ind');
                ind.setAttribute('w:left', '0');
                ind.setAttribute('w:hanging', '0');
                lvlPpr.appendChild(ind);
                lvl.appendChild(lvlPpr);
                abstractNum.appendChild(lvl);
                insertAbstractNum(abstractNum);
                abstractIds.set(key, abstractNumId);
            }
            const numId = nextNumId++;
            const num = doc.createElement('w:num');
            num.setAttribute('w:numId', String(numId));
            num.appendChild(createElWithVal(doc, 'w:abstractNumId', 'w:val', String(abstractNumId)));
            if (key !== 'bullet' && startValue !== null) {
                const override = doc.createElement('w:lvlOverride');
                override.setAttribute('w:ilvl', '0');
                override.appendChild(createElWithVal(doc, 'w:startOverride', 'w:val', String(startValue)));
                num.appendChild(override);
            }
            appendNum(num);
            return numId;
        },
        flush() {
            putPart(parts, NUMBERING_PART, doc);
            // document.xml.rels 注册（缺失则新建部件；已有同 Target 关系则跳过）
            let relsDoc = readXml(parts, RELS_PART);
            if (!relsDoc) {
                relsDoc = new DOMParser({ onError: () => { } }).parseFromString(`<Relationships xmlns="${RELS_NS}"/>`, 'text/xml');
            }
            const relsRoot = relsDoc.documentElement;
            if (relsRoot) {
                const relationships = relsRoot.getElementsByTagName('Relationship');
                let hasNumberingRel = false;
                let maxRid = 0;
                for (let i = 0; i < relationships.length; i++) {
                    const rel = relationships[i];
                    const target = rel.getAttribute('Target') ?? '';
                    if (target.endsWith('numbering.xml'))
                        hasNumberingRel = true;
                    const m = /^rId(\d+)$/.exec(rel.getAttribute('Id') ?? '');
                    if (m)
                        maxRid = Math.max(maxRid, Number(m[1]));
                }
                if (!hasNumberingRel) {
                    const rel = relsDoc.createElement('Relationship');
                    rel.setAttribute('Id', `rId${maxRid + 1}`);
                    rel.setAttribute('Type', NUMBERING_REL_TYPE);
                    rel.setAttribute('Target', 'numbering.xml');
                    relsRoot.appendChild(rel);
                }
                putPart(parts, RELS_PART, relsDoc);
            }
            // [Content_Types].xml 注册（不可解析则跳过——不阻断其余成果）
            const ctDoc = readXml(parts, CONTENT_TYPES_PART);
            if (!ctDoc)
                return;
            const ctRoot = ctDoc.documentElement;
            if (!ctRoot)
                return;
            const overrides = ctRoot.getElementsByTagName('Override');
            let hasOverride = false;
            for (let i = 0; i < overrides.length; i++) {
                if (overrides[i].getAttribute('PartName') === '/word/numbering.xml') {
                    hasOverride = true;
                    break;
                }
            }
            if (!hasOverride) {
                const override = ctDoc.createElement('Override');
                override.setAttribute('PartName', '/word/numbering.xml');
                override.setAttribute('ContentType', NUMBERING_CONTENT_TYPE);
                ctRoot.appendChild(override);
            }
            putPart(parts, CONTENT_TYPES_PART, ctDoc);
        }
    };
}
export function applyPseudoClean(parts, cleanups) {
    const applied = [];
    const skipped = [];
    const codes = new Set(cleanups);
    const documentDoc = readXml(parts, 'word/document.xml');
    const body = documentDoc?.getElementsByTagName('w:body')[0];
    if (!body)
        return { applied, skipped };
    // 预扫：原序号 + 元素引用 + 原始文本（后续阶段一律引用预扫结果，序号不漂移）
    const scanned = directChildren(body, 'w:p').map((el, i) => ({
        index: i + 1,
        el,
        originalText: paragraphText(el)
    }));
    // ⑤-1 段首假缩进
    if (codes.has('fakeIndent')) {
        for (const item of scanned) {
            const ppr = firstDirectChild(item.el, 'w:pPr');
            const pStyle = qval(firstDirectChild(ppr, 'w:pStyle'), 'w:val');
            if (isHeadingStyle(pStyle))
                continue;
            if (!isFakeIndentParagraph(item.originalText, ppr))
                continue;
            const m = /^[ \u3000]+/.exec(item.originalText);
            if (!m)
                continue;
            consumeLeadingChars(item.el, m[0].length);
            applied.push({
                code: 'fakeIndent',
                location: `第 ${item.index} 段`,
                before: m[0],
                after: ''
            });
        }
    }
    // ⑤-2 行尾空格
    if (codes.has('trailingSpace')) {
        for (const item of scanned) {
            if (item.originalText.trim().length === 0)
                continue;
            const m = /[ \u3000]+$/.exec(item.originalText);
            if (!m)
                continue;
            consumeTrailingChars(item.el, m[0].length);
            applied.push({
                code: 'trailingSpace',
                location: `第 ${item.index} 段`,
                before: m[0],
                after: ''
            });
        }
    }
    // ⑤-3 纯空段落（命中 = 原始文本为空且无 w:drawing；语义保留 → 只报告不删）
    if (codes.has('emptyParagraph')) {
        const toDelete = [];
        for (const item of scanned) {
            if (item.originalText !== '')
                continue;
            if (item.el.getElementsByTagName('w:drawing').length > 0)
                continue;
            const reason = emptyParagraphPreserveReason(item.el);
            if (reason) {
                skipped.push({
                    code: 'emptyParagraph',
                    location: `第 ${item.index} 段`,
                    reason: `承担排版语义（${reason}）`
                });
                continue;
            }
            toDelete.push(item);
        }
        for (const item of toDelete) {
            applied.push({
                code: 'emptyParagraph',
                location: `第 ${item.index} 段`,
                before: '\n\n',
                after: ''
            });
        }
        // 批量删除从后往前（预扫引用不受影响；applied 保持文档序）
        for (let i = toDelete.length - 1; i >= 0; i--) {
            toDelete[i].el.parentNode?.removeChild(toDelete[i].el);
        }
    }
    // ⑤-4 手打编号（候选基于原始文本 1:1 判定；前缀在当前文本上提取与消耗）
    if (codes.has('fakeNumbering')) {
        const candidates = [];
        for (const item of scanned) {
            if (item.el.parentNode === null)
                continue;
            const ppr = firstDirectChild(item.el, 'w:pPr');
            const pStyle = qval(firstDirectChild(ppr, 'w:pStyle'), 'w:val');
            if (isHeadingStyle(pStyle))
                continue;
            if (!FAKE_NUMBERING_RE.test(item.originalText))
                continue;
            if (ppr && firstDirectChild(ppr, 'w:numPr'))
                continue;
            const current = paragraphText(item.el);
            const m = FAKE_NUMBERING_RE.exec(current);
            if (!m)
                continue;
            const classified = classifyPrefix(m[0]);
            if (!classified)
                continue;
            candidates.push({
                index: item.index,
                el: item.el,
                prefix: m[0],
                key: classified.key,
                value: classified.value
            });
        }
        const runs = groupRuns(candidates);
        let registry = null;
        let registryReady = false;
        for (const run of runs) {
            if (run.length < 2) {
                for (const candidate of run) {
                    skipped.push({
                        code: 'fakeNumbering',
                        location: `第 ${candidate.index} 段`,
                        reason: '孤例/序列断裂'
                    });
                }
                continue;
            }
            if (!registryReady) {
                registry = createNumberingRegistry(parts);
                registryReady = true;
            }
            if (!registry) {
                for (const candidate of run) {
                    skipped.push({
                        code: 'fakeNumbering',
                        location: `第 ${candidate.index} 段`,
                        reason: '编号定义部件不可解析，未处理'
                    });
                }
                continue;
            }
            const numId = registry.allocate(run[0].key, run[0].value);
            for (const candidate of run) {
                const ppr = ensurePPr(candidate.el);
                const candidateDoc = docOf(candidate.el);
                const numPr = candidateDoc.createElement('w:numPr');
                numPr.appendChild(createElWithVal(candidateDoc, 'w:ilvl', 'w:val', '0'));
                numPr.appendChild(createElWithVal(candidateDoc, 'w:numId', 'w:val', String(numId)));
                insertInOrder(ppr, numPr, PPR_ORDER);
                consumeLeadingChars(candidate.el, candidate.prefix.length);
                applied.push({
                    code: 'fakeNumbering',
                    location: `第 ${candidate.index} 段`,
                    before: candidate.prefix,
                    after: ''
                });
            }
        }
        if (registry)
            registry.flush();
    }
    updatePart(parts, 'word/document.xml', documentDoc);
    return { applied, skipped };
}
