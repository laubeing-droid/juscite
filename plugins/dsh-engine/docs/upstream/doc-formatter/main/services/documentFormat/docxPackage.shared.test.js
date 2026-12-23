/**
 * docxPackage.shared 单测（Story fmt-1-2 §9.1）
 *
 * fixture 技法：AdmZip 手拼最小 docx（全字段可控），覆盖解包 / 惰性解析 /
 * 遍历顺序确定性 / 序列化往返 / 原位改写只读语义。
 *
 * adm-zip 为无类型声明的 CJS 包，测试内沿用 createRequire 动态加载
 * （同 markdownToDocx.test.ts / exportService.test.ts 先例）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { REQUIRED_PARTS, readDocxParts, readXml, serializeXml, toDocxBuffer, updatePart, walkTextContainers } from './docxPackage.shared.js';
const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
// ─── fixture 组装 ────────────────────────────────────────────────────────────
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
function xmlDecl(content) {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${content}`;
}
const TWO_PARAGRAPH_BODY = '<w:p><w:r><w:t>第一段正文。</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>第二段正文。</w:t></w:r></w:p>' +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>';
function minimalEntries() {
    return [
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
            content: xmlDecl(`<w:document ${W_NS}><w:body>${TWO_PARAGRAPH_BODY}</w:body></w:document>`)
        },
        {
            name: 'word/styles.xml',
            content: xmlDecl(`<w:styles ${W_NS}><w:style w:type="paragraph" w:default="1" w:styleId="Normal">` +
                '<w:name w:val="Normal"/></w:style></w:styles>')
        }
    ];
}
function buildDocxBuffer(entries) {
    const zip = new AdmZip();
    for (const entry of entries) {
        zip.addFile(entry.name, Buffer.from(entry.content, 'utf-8'));
    }
    return zip.toBuffer();
}
function headerPart(suffix) {
    return {
        name: `word/header${suffix}.xml`,
        content: xmlDecl(`<w:hdr ${W_NS}><w:p><w:r><w:t>页眉</w:t></w:r></w:p></w:hdr>`)
    };
}
function footerPart(suffix) {
    return {
        name: `word/footer${suffix}.xml`,
        content: xmlDecl(`<w:ftr ${W_NS}><w:p><w:r><w:t>页脚</w:t></w:r></w:p></w:ftr>`)
    };
}
const FOOTNOTES_PART = {
    name: 'word/footnotes.xml',
    content: xmlDecl(`<w:footnotes ${W_NS}/>`)
};
const ENDNOTES_PART = {
    name: 'word/endnotes.xml',
    content: xmlDecl(`<w:endnotes ${W_NS}/>`)
};
const COMMENTS_PART = {
    name: 'word/comments.xml',
    content: xmlDecl(`<w:comments ${W_NS}><w:comment w:id="1" w:author="甲" w:date="2026-01-01T00:00:00Z">` +
        '<w:p><w:r><w:t>批注内容</w:t></w:r></w:p></w:comment></w:comments>')
};
// ─── readDocxParts ───────────────────────────────────────────────────────────
test('readDocxParts 合法 fixture：ok + 无缺失 + 必需部件在列', () => {
    const result = readDocxParts(buildDocxBuffer(minimalEntries()));
    if (!result.ok)
        throw new Error('fixture 应合法');
    assert.deepEqual(result.parts.missingRequired, []);
    for (const name of REQUIRED_PARTS) {
        assert.ok(result.parts.entryNames.includes(name));
    }
});
test('readDocxParts 缺必需部件：不抛且 missingRequired 记录缺失', () => {
    const entries = minimalEntries().filter((entry) => entry.name !== '[Content_Types].xml');
    const result = readDocxParts(buildDocxBuffer(entries));
    if (!result.ok)
        throw new Error('fixture 应合法');
    assert.deepEqual(result.parts.missingRequired, ['[Content_Types].xml']);
});
test('readDocxParts 非 zip Buffer：invalid-zip 不抛', () => {
    const result = readDocxParts(Buffer.from('this is definitely not a zip archive'));
    assert.ok(!result.ok);
    if (!result.ok) {
        assert.equal(result.reason, 'invalid-zip');
        assert.ok(result.detail.length > 0);
    }
});
test('readDocxParts 空 Buffer：invalid-zip 不抛', () => {
    const result = readDocxParts(Buffer.alloc(0));
    assert.ok(!result.ok);
    if (!result.ok) {
        assert.equal(result.reason, 'invalid-zip');
    }
});
// ─── walkTextContainers ──────────────────────────────────────────────────────
test('walkTextContainers：body 段落可取且容器顺序确定（header 排序 → footer → 注脚 → 尾注 → 批注）', () => {
    const entries = [
        ...minimalEntries(),
        headerPart('2'),
        headerPart('1'),
        footerPart('1'),
        FOOTNOTES_PART,
        ENDNOTES_PART,
        COMMENTS_PART
    ];
    const result = readDocxParts(buildDocxBuffer(entries));
    if (!result.ok)
        throw new Error('fixture 应合法');
    const containers = walkTextContainers(result.parts);
    assert.deepEqual(containers.map((container) => container.name), [
        'word/document.xml',
        'word/header1.xml',
        'word/header2.xml',
        'word/footer1.xml',
        'word/footnotes.xml',
        'word/endnotes.xml',
        'word/comments.xml'
    ]);
    // document 容器承载 body：2 段可取
    assert.equal(containers[0]?.body.getElementsByTagName('w:p').length, 2);
});
test('walkTextContainers：缺失部件自动跳过，不产生空容器', () => {
    const result = readDocxParts(buildDocxBuffer(minimalEntries()));
    if (!result.ok)
        throw new Error('fixture 应合法');
    const containers = walkTextContainers(result.parts);
    assert.deepEqual(containers.map((container) => container.name), ['word/document.xml']);
});
// ─── readXml / serializeXml ──────────────────────────────────────────────────
test('readXml：存在部件返回 Document，不存在部件返回 null 不抛', () => {
    const result = readDocxParts(buildDocxBuffer(minimalEntries()));
    if (!result.ok)
        throw new Error('fixture 应合法');
    const doc = readXml(result.parts, 'word/document.xml');
    if (!doc)
        throw new Error('document.xml 应可解析');
    assert.equal(doc.documentElement?.nodeName, 'w:document');
    assert.equal(readXml(result.parts, 'word/no-such-part.xml'), null);
});
test('serializeXml 往返保留关键节点', () => {
    const result = readDocxParts(buildDocxBuffer(minimalEntries()));
    if (!result.ok)
        throw new Error('fixture 应合法');
    const doc = readXml(result.parts, 'word/document.xml');
    if (!doc)
        throw new Error('document.xml 应可解析');
    const xml = serializeXml(doc);
    assert.ok(xml.includes('w:sectPr'));
    assert.ok(xml.includes('w:pgSz'));
});
// ─── updatePart + toDocxBuffer ───────────────────────────────────────────────
test('updatePart + toDocxBuffer：新 buffer 含修改、旧 buffer 不变、texts 缓存一致', () => {
    const original = buildDocxBuffer(minimalEntries());
    const result = readDocxParts(original);
    if (!result.ok)
        throw new Error('fixture 应合法');
    const doc = readXml(result.parts, 'word/document.xml');
    if (!doc)
        throw new Error('document.xml 应可解析');
    const textNode = doc.getElementsByTagName('w:t')[0]?.firstChild;
    if (!textNode)
        throw new Error('w:t 应有文本子节点');
    // @xmldom/xmldom 0.9 实证：nodeValue setter 不反映到序列化，必须用 data setter；
    // 修改后 textContent getter 读旧值，断言也须用 .data
    textNode.data = '已修改的正文';
    updatePart(result.parts, 'word/document.xml', doc);
    assert.ok(result.parts.texts.get('word/document.xml')?.includes('已修改的正文'));
    const nextBuffer = toDocxBuffer(result.parts);
    const reread = readDocxParts(nextBuffer);
    if (!reread.ok)
        throw new Error('改写后应可重新解包');
    const nextDoc = readXml(reread.parts, 'word/document.xml');
    if (!nextDoc)
        throw new Error('改写后 document.xml 应可解析');
    const nextText = nextDoc.getElementsByTagName('w:t')[0]?.firstChild;
    assert.equal(nextText?.data, '已修改的正文');
    // 原 buffer 只读语义：重读原 buffer 仍为原文本
    const again = readDocxParts(original);
    if (!again.ok)
        throw new Error('原 buffer 应可重新解包');
    const againDoc = readXml(again.parts, 'word/document.xml');
    if (!againDoc)
        throw new Error('原 buffer document.xml 应可解析');
    const againText = againDoc.getElementsByTagName('w:t')[0]?.firstChild;
    assert.equal(againText?.data, '第一段正文。');
});
