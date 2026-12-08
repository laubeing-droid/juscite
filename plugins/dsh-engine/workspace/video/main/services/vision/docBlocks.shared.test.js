/**
 * 文档块对齐测试（spec-通用帧解析场景路由 1.2/1.4）。
 *
 * 覆盖三条红线的机械部分：
 * 1. 文字唯一来源 = OCR：锚点对不上的块静默放弃、单元格对不上置空（不拿模型的话顶替）；
 * 2. 任何一级不丢字：未归属行兜底为段落（含日期/金额行），退化表格行原文由兜底保留；
 * 3. 跨帧去重 guard：结构不兼容的文档行不互并；聊天默认行为逐字节回归（dedupeAcrossFrames 不传 guard）。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { docDedupeGuard, mergeFrameDocBlocks } from './docBlocks.shared.js';
import { dedupeAcrossFrames } from './chatMessages.shared.js';
// ==================== 测试辅助 ====================
const FRAME_1000 = { width: 1000, height: 1000 };
/** 构造 OCR 定位行（box 像素坐标；默认高置信） */
function ocrLine(text, box, confidence = 0.97) {
    return { text, box, confidence };
}
/** 构造聊天消息（dedupe 默认行为回归用） */
function chatMessage(overrides = {}) {
    return {
        speaker: null,
        type: 'text',
        text: '明天见面',
        timeRange: { startMs: 0, endMs: 500 },
        frameIndex: 0,
        frameRef: '#0001',
        source: 'ocr',
        ...overrides
    };
}
// ==================== heading / paragraph 锚点对齐 ====================
describe('mergeFrameDocBlocks · heading/paragraph 锚点对齐', () => {
    it('heading 认领锚点覆盖的连续 OCR 行（中文直接拼）', () => {
        const { lines, stats } = mergeFrameDocBlocks({
            docBlocks: [{ kind: 'heading', text: '本院认为被告的行为构成违约', box: null }],
            ocrLineTexts: ['本院认为', '被告的行为', '构成违约']
        });
        assert.deepEqual(lines, [{ kind: 'heading', text: '本院认为被告的行为构成违约' }]);
        assert.equal(stats.alignedBlocks, 1);
        assert.equal(stats.claimedLines, 3);
        assert.equal(stats.orphanLines, 0);
    });
    it('段落顺序单调认领；锚点之外的行兜底为段落（日期行不丢字）', () => {
        const { lines, stats } = mergeFrameDocBlocks({
            docBlocks: [
                { kind: 'paragraph', text: '第一条甲应付款', box: null },
                { kind: 'paragraph', text: '第二条乙应交货', box: null }
            ],
            ocrLineTexts: ['第一条 甲应付款', '2026年1月1日', '第二条 乙应交货']
        });
        assert.deepEqual(lines, [
            { kind: 'paragraph', text: '第一条 甲应付款' },
            { kind: 'paragraph', text: '2026年1月1日', needsReview: true },
            { kind: 'paragraph', text: '第二条 乙应交货' }
        ]);
        assert.equal(stats.claimedLines, 2);
        assert.equal(stats.orphanLines, 1);
    });
    it('对不上锚点的块静默放弃，行由兜底接住（不制造结构）', () => {
        const { lines, stats } = mergeFrameDocBlocks({
            docBlocks: [{ kind: 'heading', text: '根本不存在的标题文字', box: null }],
            ocrLineTexts: ['别的正文一行']
        });
        assert.deepEqual(lines, [{ kind: 'paragraph', text: '别的正文一行', needsReview: true }]);
        assert.equal(stats.alignedBlocks, 0);
        assert.equal(stats.orphanLines, 1);
    });
    it('首条命中即单字符且前无已认领行：单字符守卫拦下整块', () => {
        const { lines, stats } = mergeFrameDocBlocks({
            docBlocks: [{ kind: 'paragraph', text: '合同编号', box: null }],
            ocrLineTexts: ['合', '本合同编号为甲一号']
        });
        // 「合」抢到 first 但守卫拦下 → 块放弃，两行兜底成一条（不丢字）
        assert.deepEqual(lines, [
            { kind: 'paragraph', text: '合本合同编号为甲一号', needsReview: true }
        ]);
        assert.equal(stats.alignedBlocks, 0);
        assert.equal(stats.orphanLines, 2);
    });
});
// ==================== 表格 bbox 落格 ====================
describe('mergeFrameDocBlocks · 表格 bbox 落格', () => {
    /** 三行表格的 OCR 行（行中心 y=115/165/215，x 中心 250） */
    function tableLines() {
        return [
            ocrLine('户名 张三', { x: 50, y: 100, width: 400, height: 30 }),
            ocrLine('金额 100元', { x: 50, y: 150, width: 400, height: 30 }),
            ocrLine('币种 人民币', { x: 50, y: 200, width: 400, height: 30 })
        ];
    }
    it('bbox 圈行后 rows 与 OCR 行一一对应，text 取 OCR 行原文', () => {
        const { lines, stats } = mergeFrameDocBlocks({
            docBlocks: [
                {
                    kind: 'table',
                    text: null,
                    box: [0, 90, 1000, 230],
                    rows: [
                        ['户名', '张三'],
                        ['金额', '100元'],
                        ['币种', '人民币']
                    ]
                }
            ],
            ocrLineTexts: ['户名 张三', '金额 100元', '币种 人民币'],
            positionedLines: tableLines(),
            frameSize: FRAME_1000
        });
        assert.deepEqual(lines, [
            { kind: 'tableRow', text: '户名 张三', cells: ['户名', '张三'] },
            { kind: 'tableRow', text: '金额 100元', cells: ['金额', '100元'] },
            { kind: 'tableRow', text: '币种 人民币', cells: ['币种', '人民币'] }
        ]);
        assert.equal(stats.tables, 1);
        assert.equal(stats.alignedBlocks, 1);
        assert.equal(stats.claimedLines, 3);
        assert.equal(stats.tableRowsLanded, 3);
        assert.equal(stats.tableCellsDropped, 0);
        assert.equal(stats.orphanLines, 0);
    });
    it('单元格对不上 OCR → 置空 + 行级待核（不拿模型的话顶替）', () => {
        const { lines, stats } = mergeFrameDocBlocks({
            docBlocks: [
                {
                    kind: 'table',
                    text: null,
                    box: [0, 90, 1000, 230],
                    rows: [
                        ['户名', '张三'],
                        ['金额', '九百元'],
                        ['币种', '人民币']
                    ]
                }
            ],
            ocrLineTexts: ['户名 张三', '金额 100元', '币种 人民币'],
            positionedLines: tableLines(),
            frameSize: FRAME_1000
        });
        assert.deepEqual(lines[1], {
            kind: 'tableRow',
            text: '金额 100元',
            cells: ['金额', ''],
            needsReview: true
        });
        assert.equal(stats.tableCellsDropped, 1);
        assert.equal(stats.tableRowsLanded, 3);
    });
    it('全空单元格的行不 consume：留给兜底段落，不制造空结构', () => {
        const { lines, stats } = mergeFrameDocBlocks({
            docBlocks: [
                {
                    kind: 'table',
                    text: null,
                    box: [0, 90, 1000, 230],
                    rows: [
                        ['', ''],
                        ['金额', '100元'],
                        ['币种', '人民币']
                    ]
                }
            ],
            ocrLineTexts: ['户名 张三', '金额 100元', '币种 人民币'],
            positionedLines: tableLines(),
            frameSize: FRAME_1000
        });
        // 第一行留给兜底（needsReview），第二三行正常落格
        assert.deepEqual(lines, [
            { kind: 'paragraph', text: '户名 张三', needsReview: true },
            { kind: 'tableRow', text: '金额 100元', cells: ['金额', '100元'] },
            { kind: 'tableRow', text: '币种 人民币', cells: ['币种', '人民币'] }
        ]);
        assert.equal(stats.tableRowsLanded, 2);
        assert.equal(stats.claimedLines, 2);
        assert.equal(stats.orphanLines, 1);
    });
    it('VLM 行数多于 bbox 圈行：多出的行走全帧校验（needsReview，行原文由兜底保留）', () => {
        const { lines, stats } = mergeFrameDocBlocks({
            docBlocks: [
                {
                    kind: 'table',
                    text: null,
                    box: [0, 90, 1000, 180], // 只圈住前两行（y 90~180）
                    rows: [
                        ['户名', '张三'],
                        ['金额', '100元'],
                        ['币种', '人民币']
                    ]
                }
            ],
            ocrLineTexts: ['户名 张三', '金额 100元', '币种 人民币'],
            positionedLines: tableLines(),
            frameSize: FRAME_1000
        });
        // 第三行：结构行（全帧校验，needsReview）+ 兜底段落（原文保留，不 consume）
        assert.deepEqual(lines[2], {
            kind: 'tableRow',
            text: '币种人民币',
            cells: ['币种', '人民币'],
            needsReview: true
        });
        assert.deepEqual(lines[3], { kind: 'paragraph', text: '币种 人民币', needsReview: true });
        assert.equal(stats.tableRowsLanded, 3);
        assert.equal(stats.claimedLines, 2);
        assert.equal(stats.orphanLines, 1);
    });
    it('bbox 圈不到任何行：整表退化全帧校验（结构行 needsReview + 兜底保字）', () => {
        const { lines, stats } = mergeFrameDocBlocks({
            docBlocks: [
                {
                    kind: 'table',
                    text: null,
                    box: [900, 950, 1000, 1000], // 右下角空地，圈不到行
                    rows: [
                        ['户名', '张三'],
                        ['金额', '100元']
                    ]
                }
            ],
            ocrLineTexts: ['户名 张三', '金额 100元', '币种 人民币'],
            positionedLines: tableLines(),
            frameSize: FRAME_1000
        });
        // 结构行按全帧首命中位排序；原文行由兜底保留（cell 校验仍只收 OCR 里存在的字）
        assert.equal(stats.tables, 1);
        assert.equal(stats.alignedBlocks, 0);
        assert.equal(stats.tableRowsLanded, 2);
        assert.equal(stats.tableCellsDropped, 0);
        assert.equal(stats.orphanLines, 3);
        const tableRows = lines.filter((line) => line.kind === 'tableRow');
        assert.equal(tableRows.length, 2);
        for (const row of tableRows)
            assert.equal(row.needsReview, true);
        const paragraphs = lines.filter((line) => line.kind === 'paragraph');
        assert.equal(paragraphs.length, 1);
        assert.match(paragraphs[0].text, /户名 张三/);
        assert.match(paragraphs[0].text, /金额 100元/);
        assert.match(paragraphs[0].text, /币种 人民币/);
    });
    it('表格没报行列：bbox 圈到的行留给兜底，不制造空结构', () => {
        const { lines, stats } = mergeFrameDocBlocks({
            docBlocks: [{ kind: 'table', text: null, box: [0, 90, 1000, 230] }],
            ocrLineTexts: ['户名 张三', '金额 100元', '币种 人民币'],
            positionedLines: tableLines(),
            frameSize: FRAME_1000
        });
        assert.deepEqual(lines, [
            { kind: 'paragraph', text: '户名 张三金额 100元币种 人民币', needsReview: true }
        ]);
        assert.equal(stats.tables, 1);
        assert.equal(stats.tableRowsLanded, 0);
        assert.equal(stats.orphanLines, 3);
    });
    it('数字词边界：200.00 不得命中 1,200.00（截短数字不当作单元格）', () => {
        const { lines, stats } = mergeFrameDocBlocks({
            docBlocks: [
                {
                    kind: 'table',
                    text: null,
                    box: [0, 90, 1000, 230],
                    rows: [
                        ['日期', '金额'],
                        ['2026-01-02', '200.00']
                    ]
                }
            ],
            ocrLineTexts: ['日期 金额', '2026-01-02 1,200.00'],
            positionedLines: [
                ocrLine('日期 金额', { x: 50, y: 100, width: 400, height: 30 }),
                ocrLine('2026-01-02 1,200.00', { x: 50, y: 150, width: 400, height: 30 })
            ],
            frameSize: FRAME_1000
        });
        // 模型报的 200.00 是原文 1,200.00 的截短：置空 + 行级待核，不拿模型数字顶替
        assert.deepEqual(lines[1], {
            kind: 'tableRow',
            text: '2026-01-02 1,200.00',
            cells: ['2026-01-02', ''],
            needsReview: true
        });
        assert.equal(stats.tableCellsDropped, 1);
    });
    it('数字词边界不误伤：列间空格分隔的日期/金额正常落格', () => {
        const { lines, stats } = mergeFrameDocBlocks({
            docBlocks: [
                {
                    kind: 'table',
                    text: null,
                    box: [0, 90, 1000, 230],
                    rows: [
                        ['日期', '金额'],
                        ['2026-01-02', '1,200.00']
                    ]
                }
            ],
            ocrLineTexts: ['日期 金额', '2026-01-02 1,200.00'],
            positionedLines: [
                ocrLine('日期 金额', { x: 50, y: 100, width: 400, height: 30 }),
                ocrLine('2026-01-02 1,200.00', { x: 50, y: 150, width: 400, height: 30 })
            ],
            frameSize: FRAME_1000
        });
        assert.deepEqual(lines[1], {
            kind: 'tableRow',
            text: '2026-01-02 1,200.00',
            cells: ['2026-01-02', '1,200.00']
        });
        assert.equal(stats.tableCellsDropped, 0);
    });
    it('表格已消费的行不被后续块重复认领（块顺序错位不产生重复正文）', () => {
        const { lines, stats } = mergeFrameDocBlocks({
            docBlocks: [
                {
                    kind: 'table',
                    text: null,
                    box: [0, 90, 1000, 230],
                    rows: [
                        ['户名', '张三'],
                        ['金额', '100元']
                    ]
                },
                { kind: 'paragraph', text: '户名 张三 金额 100元', box: null }
            ],
            ocrLineTexts: ['户名 张三', '金额 100元'],
            positionedLines: [
                ocrLine('户名 张三', { x: 50, y: 100, width: 400, height: 30 }),
                ocrLine('金额 100元', { x: 50, y: 150, width: 400, height: 30 })
            ],
            frameSize: FRAME_1000
        });
        // 行已被表格消费：段落块放弃认领，不产生重复正文
        assert.equal(lines.length, 2);
        assert.equal(stats.claimedLines, 2);
        assert.equal(stats.alignedBlocks, 1);
        assert.equal(stats.orphanLines, 0);
    });
});
// ==================== 跨帧去重 guard ====================
describe('docDedupeGuard（跨帧去重前置校验）', () => {
    it('同 kind 可比；heading 与 paragraph 同文不同 kind 不互并', () => {
        const heading = { kind: 'heading', text: '本院认为' };
        const paragraph = { kind: 'paragraph', text: '本院认为' };
        assert.equal(docDedupeGuard(heading, { kind: 'heading', text: '本院认为' }), true);
        assert.equal(docDedupeGuard(paragraph, { kind: 'paragraph', text: '本院认为' }), true);
        assert.equal(docDedupeGuard(heading, paragraph), false);
    });
    it('tableRow 要求 cells 同存同长（表头与数据行、宽窄表不互并）', () => {
        const a = { kind: 'tableRow', text: '户名 张三', cells: ['户名', '张三'] };
        const b = { kind: 'tableRow', text: '户名 张三', cells: ['户名', '张三'] };
        const wide = { kind: 'tableRow', text: '户名 张三', cells: ['户名', '张三', ''] };
        const bare = { kind: 'tableRow', text: '户名 张三' };
        assert.equal(docDedupeGuard(a, b), true);
        assert.equal(docDedupeGuard(a, wide), false);
        assert.equal(docDedupeGuard(a, bare), false);
    });
    it('tableRow 数据不同不互并：金额/日期差一位也各自保留（防按相似度吞数据行）', () => {
        const a = {
            kind: 'tableRow',
            text: '2026-01-02 转账 12,000.00',
            cells: ['2026-01-02', '转账', '12,000.00']
        };
        const b = {
            kind: 'tableRow',
            text: '2026-01-02 转账 21,000.00',
            cells: ['2026-01-02', '转账', '21,000.00']
        };
        const same = {
            kind: 'tableRow',
            text: '2026-01-02 转账 12,000.00',
            cells: ['2026-01-02', '转账', '12,000.00']
        };
        assert.equal(docDedupeGuard(a, b), false);
        assert.equal(docDedupeGuard(a, same), true);
    });
});
describe('dedupeAcrossFrames · guard 参数', () => {
    it('默认（不传 guard）：聊天行为逐字节回归——合并、区间并集、方向补齐', () => {
        const { messages, stats } = dedupeAcrossFrames([
            {
                timeRange: { startMs: 0, endMs: 500 },
                messages: [chatMessage()]
            },
            {
                timeRange: { startMs: 500, endMs: 1000 },
                messages: [
                    chatMessage({
                        speaker: 'self',
                        timeRange: { startMs: 500, endMs: 1000 },
                        frameIndex: 1,
                        frameRef: '#0002',
                        source: 'ocr+vlm'
                    })
                ]
            }
        ]);
        assert.equal(messages.length, 1);
        assert.equal(stats.merged, 1);
        assert.equal(messages[0].speaker, 'self');
        assert.deepEqual(messages[0].timeRange, { startMs: 0, endMs: 1000 });
        assert.equal(messages[0].frameIndex, 0);
    });
    it('文档流传 docDedupeGuard：同 kind 同文合并，异 kind 不合并', () => {
        const frame = (lines, startMs, endMs, frameIndex) => ({
            timeRange: { startMs, endMs },
            messages: lines.map((line) => ({
                ...line,
                timeRange: { startMs, endMs },
                frameIndex
            }))
        });
        // heading 与 paragraph 同文：guard 拦下，两条都保留
        const blocked = dedupeAcrossFrames([
            frame([{ kind: 'heading', text: '民事判决书' }], 0, 500, 0),
            frame([{ kind: 'paragraph', text: '民事判决书' }], 500, 1000, 1)
        ], { guard: docDedupeGuard });
        assert.equal(blocked.messages.length, 2);
        assert.equal(blocked.stats.merged, 0);
        // 同 kind 同文：正常合并（严格相等/lookback 同一套），区间并集，保留先出现那条
        const merged = dedupeAcrossFrames([
            frame([{ kind: 'heading', text: '民事判决书' }], 0, 500, 0),
            frame([{ kind: 'heading', text: '民事判决书' }], 500, 1000, 1)
        ], { guard: docDedupeGuard });
        assert.equal(merged.messages.length, 1);
        assert.equal(merged.stats.merged, 1);
        assert.deepEqual(merged.messages[0].timeRange, { startMs: 0, endMs: 1000 });
        assert.equal(merged.messages[0].frameIndex, 0);
        // 差一字的段落各自保留：严格相等口径下不再按相似度合并（宁重复不误删）
        const different = dedupeAcrossFrames([
            frame([{ kind: 'paragraph', text: '被告应于本判决生效之日起十日内付款' }], 0, 500, 0),
            frame([{ kind: 'paragraph', text: '被告应于本判决生效之日起十日内付清' }], 500, 1000, 1)
        ], { guard: docDedupeGuard });
        assert.equal(different.messages.length, 2);
        assert.equal(different.stats.merged, 0);
    });
});
