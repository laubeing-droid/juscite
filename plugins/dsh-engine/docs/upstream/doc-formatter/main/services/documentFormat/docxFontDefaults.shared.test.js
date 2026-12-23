/**
 * docxFontDefaults.shared 单测（Story fmt-2-2 §6-A；AC #2 #4）
 *
 * 覆盖：docDefaults 补写（rFonts 缺失才补 + sz/行距档位落值 + 其余属性原样）/
 * run 补写四场景 / annotation 属性零触碰 / 幂等性 / 确定性（原 buffer 只读）/
 * 拒绝路径 / 页脚容器遍历。
 *
 * fixture 技法（1.2/1.3 先例）：AdmZip 手拼最小合规 docx；数值一律读
 * PROFILE_RULES（AD-1 零硬编码）；adm-zip 为无类型声明 CJS 包，沿用
 * createRequire 动态加载先例。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { applyChineseFontDefaults } from './docxFontDefaults.shared.js';
import { readDocxParts, readXml } from './docxPackage.shared.js';
import { PROFILE_RULES } from './formatProfiles.shared.js';
const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
// ─── fixture 组装 ────────────────────────────────────────────────────────────
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const CONTRACT = PROFILE_RULES.contract;
const EXPECTED_SIZE = String(CONTRACT.bodySizePt * 2);
/** 档位行距 → 期望 twip（与模块 resolveSpacing 同源换算，零硬编码） */
function expectedSpacing(rule) {
    if (rule.mode === 'fixed') {
        return { line: String(Math.round((rule.fixedPt ?? 0) * 20)), lineRule: 'exact' };
    }
    const multiple = typeof rule.multiple === 'number' ? rule.multiple : (rule.multiple?.preferred ?? 1.5);
    return { line: String(Math.round(240 * multiple)), lineRule: 'auto' };
}
const CONTRACT_SPACING = expectedSpacing(CONTRACT.lineSpacing);
function xmlDecl(content) {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${content}`;
}
/** turbodocx 实测形态基线：docDefaults 主题引用 rFonts + sz 22 + pPrDefault after/atLeast */
const THEMED_STYLES = `<w:styles ${W_NS}>` +
    '<w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:ascii="Times New Roman" w:eastAsiaTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi" w:cstheme="minorBidi"/>' +
    '<w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault>' +
    '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="240" w:lineRule="atLeast"/></w:pPr></w:pPrDefault>' +
    '</w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
    '</w:styles>';
const DEFAULT_BODY = '<w:p><w:r><w:t>正文段。</w:t></w:r></w:p>';
function makeDocx(options = {}) {
    const zip = new AdmZip();
    zip.addFile('[Content_Types].xml', Buffer.from(xmlDecl('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'), 'utf-8'));
    zip.addFile('word/document.xml', Buffer.from(xmlDecl(`<w:document ${W_NS}><w:body>${options.bodyChildren ?? DEFAULT_BODY}</w:body></w:document>`), 'utf-8'));
    if (!options.omitStyles) {
        zip.addFile('word/styles.xml', Buffer.from(xmlDecl(options.stylesContent ?? THEMED_STYLES), 'utf-8'));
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
function applyOk(buffer) {
    const outcome = applyChineseFontDefaults(buffer, 'contract');
    if (!outcome.ok)
        assert.fail(`后处理应成功，实际失败：${outcome.reason}`);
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
function bodyOf(buffer) {
    const body = xmlOf(buffer, 'word/document.xml').getElementsByTagName('w:body')[0];
    if (!body)
        throw new Error('缺少 w:body');
    return body;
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
/** 从段落取该段首个 run 的直接子 rPr（不存在则抛错，供断言前置） */
function rprOfParagraph(body, paragraphIndex) {
    const paras = body.getElementsByTagName('w:p');
    const run = firstOf(paras[paragraphIndex], 'w:r');
    const rpr = directChild(run, 'w:rPr');
    if (!rpr)
        throw new Error(`第 ${paragraphIndex + 1} 段 run 应有 rPr`);
    return rpr;
}
// ─── ① docDefaults 补写 ─────────────────────────────────────────────────────
test('docDefaults：rFonts 缺失属性才补、theme 引用保留、sz/行距档位落值、after 原样', () => {
    const result = applyOk(makeDocx());
    const stylesRoot = xmlOf(result.buffer, 'word/styles.xml');
    const defaults = firstOf(stylesRoot, 'w:docDefaults');
    const rpr = firstOf(defaults, 'w:rPr');
    const rFonts = directChild(rpr, 'w:rFonts');
    // 已有显式 ascii 不覆盖；缺失的 hAnsi/eastAsia/cs 补档位值
    assert.equal(attr(rFonts, 'w:ascii'), 'Times New Roman');
    assert.equal(attr(rFonts, 'w:hAnsi'), CONTRACT.bodyFont.latin);
    assert.equal(attr(rFonts, 'w:eastAsia'), CONTRACT.bodyFont.eastAsia);
    assert.equal(attr(rFonts, 'w:cs'), CONTRACT.bodyFont.eastAsia);
    // theme 引用属性保留（显式属性优先，无需删除 theme）
    assert.equal(attr(rFonts, 'w:eastAsiaTheme'), 'minorHAnsi');
    // sz / szCs 存在即改写为档位字号（22 → 24）
    assert.equal(attr(directChild(rpr, 'w:sz'), 'w:val'), EXPECTED_SIZE);
    assert.equal(attr(directChild(rpr, 'w:szCs'), 'w:val'), EXPECTED_SIZE);
    // 行距落值；w:after 等其余属性原样
    const spacing = firstOf(firstOf(defaults, 'w:pPrDefault'), 'w:spacing');
    assert.equal(attr(spacing, 'w:line'), CONTRACT_SPACING.line);
    assert.equal(attr(spacing, 'w:lineRule'), CONTRACT_SPACING.lineRule);
    assert.equal(attr(spacing, 'w:after'), '120');
});
// ─── ② run 补写四场景 ───────────────────────────────────────────────────────
const RUNS_BODY = '<w:p><w:r><w:t>无 rPr</w:t></w:r></w:p>' +
    '<w:p><w:r><w:rPr/><w:t>空 rPr</w:t></w:r></w:p>' +
    '<w:p><w:r><w:rPr><w:rFonts w:ascii="Arial"/></w:rPr><w:t>部分 rFonts</w:t></w:r></w:p>' +
    '<w:p><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="楷体" w:cs="楷体"/></w:rPr><w:t>完整显式</w:t></w:r></w:p>';
test('run 四场景：无 rPr 创建 / 空 rPr 插入 / 部分 rFonts 仅补缺失 / 完整显式零改动', () => {
    const result = applyOk(makeDocx({ bodyChildren: RUNS_BODY }));
    const body = bodyOf(result.buffer);
    // 1) 无 rPr → 创建 rPr + rFonts 四属性
    const rpr1 = rprOfParagraph(body, 0);
    const rf1 = directChild(rpr1, 'w:rFonts');
    assert.equal(attr(rf1, 'w:ascii'), CONTRACT.bodyFont.latin);
    assert.equal(attr(rf1, 'w:hAnsi'), CONTRACT.bodyFont.latin);
    assert.equal(attr(rf1, 'w:eastAsia'), CONTRACT.bodyFont.eastAsia);
    assert.equal(attr(rf1, 'w:cs'), CONTRACT.bodyFont.eastAsia);
    // 2) 空 <w:rPr/> → rFonts 插入为该 rPr 首元素
    const rpr2 = rprOfParagraph(body, 1);
    assert.equal(firstElementChild(rpr2)?.nodeName, 'w:rFonts');
    // 3) 部分 rFonts：已有显式 ascii 保持，仅补缺失项
    const rpr3 = rprOfParagraph(body, 2);
    const rf3 = directChild(rpr3, 'w:rFonts');
    assert.equal(attr(rf3, 'w:ascii'), 'Arial');
    assert.equal(attr(rf3, 'w:hAnsi'), CONTRACT.bodyFont.latin);
    assert.equal(attr(rf3, 'w:eastAsia'), CONTRACT.bodyFont.eastAsia);
    assert.equal(attr(rf3, 'w:cs'), CONTRACT.bodyFont.eastAsia);
    // 4) 完整显式 rFonts（eastAsia=楷体）→ 完全不动
    const rpr4 = rprOfParagraph(body, 3);
    const rf4 = directChild(rpr4, 'w:rFonts');
    assert.equal(attr(rf4, 'w:ascii'), 'Times New Roman');
    assert.equal(attr(rf4, 'w:eastAsia'), '楷体');
    assert.equal(attr(rf4, 'w:cs'), '楷体');
});
// ─── ③ annotation 零触碰 ────────────────────────────────────────────────────
const ANNOTATION_BODY = '<w:p><w:r><w:rPr><w:color w:val="c62828"/><w:strike w:val="true"/></w:rPr><w:t>旧文本</w:t></w:r></w:p>' +
    '<w:p><w:r><w:rPr><w:color w:val="16a34a"/><w:u w:val="single" w:color="000000"/></w:rPr><w:t>新文本</w:t></w:r></w:p>';
test('annotation 零触碰：color/strike/u 原样保留，rFonts 前置补写共存', () => {
    const result = applyOk(makeDocx({ bodyChildren: ANNOTATION_BODY }));
    const body = bodyOf(result.buffer);
    // 删除线 run：c62828 + strike 保留；rFonts 位于 color 之前
    const rpr1 = rprOfParagraph(body, 0);
    assert.equal(attr(directChild(rpr1, 'w:color'), 'w:val'), 'c62828');
    assert.equal(attr(directChild(rpr1, 'w:strike'), 'w:val'), 'true');
    assert.equal(firstElementChild(rpr1)?.nodeName, 'w:rFonts');
    assert.equal(attr(directChild(rpr1, 'w:rFonts'), 'w:eastAsia'), CONTRACT.bodyFont.eastAsia);
    // 下划线 run：16a34a + u(single/000000) 保留
    const rpr2 = rprOfParagraph(body, 1);
    assert.equal(attr(directChild(rpr2, 'w:color'), 'w:val'), '16a34a');
    const u = directChild(rpr2, 'w:u');
    assert.equal(attr(u, 'w:val'), 'single');
    assert.equal(attr(u, 'w:color'), '000000');
    assert.equal(attr(directChild(rpr2, 'w:rFonts'), 'w:eastAsia'), CONTRACT.bodyFont.eastAsia);
});
// ─── ④ 幂等性 / ⑤ 确定性 ────────────────────────────────────────────────────
test('幂等性：对输出二次调用，产物与第一次输出逐字节相同', () => {
    const input = makeDocx({ bodyChildren: ANNOTATION_BODY });
    const first = applyOk(input);
    const second = applyChineseFontDefaults(first.buffer, 'contract');
    assert.equal(second.ok, true);
    if (!second.ok)
        return;
    assert.ok(first.buffer.equals(second.buffer), '二次调用产物应与第一次逐字节相同');
});
test('确定性：同输入两次调用逐字节相同，且原 buffer 不被修改', () => {
    const input = makeDocx({ bodyChildren: ANNOTATION_BODY });
    const before = sha256(input);
    const a = applyOk(input);
    const b = applyOk(input);
    assert.ok(a.buffer.equals(b.buffer), '同输入两次调用产物应逐字节相同');
    assert.equal(sha256(input), before, '原 buffer 不应被修改');
});
// ─── ⑥ 拒绝路径 ─────────────────────────────────────────────────────────────
test('拒绝路径：非 zip → invalid-zip；缺 styles.xml → missing-parts；未知档位 → unknown-profile', () => {
    const notZip = applyChineseFontDefaults(Buffer.from('definitely not a zip archive'), 'contract');
    assert.equal(notZip.ok, false);
    if (!notZip.ok)
        assert.equal(notZip.reason, 'invalid-zip');
    const noStyles = applyChineseFontDefaults(makeDocx({ omitStyles: true }), 'contract');
    assert.equal(noStyles.ok, false);
    if (!noStyles.ok) {
        assert.ok(noStyles.reason.startsWith('missing-parts:'));
        assert.ok(noStyles.reason.includes('word/styles.xml'));
    }
    const unknown = applyChineseFontDefaults(makeDocx(), 'mystery');
    assert.equal(unknown.ok, false);
    if (!unknown.ok)
        assert.equal(unknown.reason, 'unknown-profile: mystery');
});
// ─── ⑦ 页脚容器遍历 ─────────────────────────────────────────────────────────
test('页脚容器遍历：footer1.xml 内 run 同样补写 rFonts', () => {
    const result = applyOk(makeDocx({
        extraParts: [
            {
                name: 'word/footer1.xml',
                content: xmlDecl(`<w:ftr ${W_NS}><w:p><w:r><w:t>页脚文字</w:t></w:r></w:p></w:ftr>`)
            }
        ]
    }));
    const run = firstOf(xmlOf(result.buffer, 'word/footer1.xml'), 'w:r');
    const rpr = directChild(run, 'w:rPr');
    if (!rpr)
        throw new Error('页脚 run 应补 rPr');
    assert.equal(attr(directChild(rpr, 'w:rFonts'), 'w:eastAsia'), CONTRACT.bodyFont.eastAsia);
    assert.equal(attr(directChild(rpr, 'w:rFonts'), 'w:ascii'), CONTRACT.bodyFont.latin);
});
