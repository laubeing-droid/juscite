import { joinLineTexts, normalizeForMatch } from './chatMessages.shared.js';
/**
 * 文档行的跨帧去重守卫：同 kind 才可比（heading↔heading、paragraph↔paragraph、
 * tableRow↔tableRow 且单元格数一致）。tableRow 还要求归一文本严格相等：
 * 相邻流水/台账行（金额差一位）字面几乎一样，只有严格相等才能保证不把不同
 * 数据行当重复吞掉。`dedupeAcrossFrames` 默认已是严格相等口径，这里保留为
 * tableRow 的独立数据守卫（结构不兼容或数据不同的行一律不互并）。
 */
export function docDedupeGuard(a, b) {
    if (a.kind !== b.kind)
        return false;
    if (a.kind === 'tableRow') {
        if (!a.cells !== !b.cells)
            return false;
        if (a.cells && b.cells && a.cells.length !== b.cells.length)
            return false;
        return normalizeForMatch(a.text) === normalizeForMatch(b.text);
    }
    return true;
}
/** 千分比 box → 像素 box（frameVision 已保证 x1<x2、y1<y2，此处只做换算） */
function boxToPixels(box, size) {
    const [x1, y1, x2, y2] = box;
    const px1 = (x1 / 1000) * size.width;
    const py1 = (y1 / 1000) * size.height;
    return {
        x: px1,
        y: py1,
        width: (x2 / 1000) * size.width - px1,
        height: (y2 / 1000) * size.height - py1
    };
}
/** 行中心落在框内即圈中（与 V0 eval 口径一致）；已消费的行不再圈入 */
function claimLinesByBox(boxPx, positioned, consumed) {
    const hit = [];
    for (let i = 0; i < positioned.length; i += 1) {
        if (consumed[i])
            continue;
        const line = positioned[i];
        const cy = line.box.y + line.box.height / 2;
        const cx = line.box.x + line.box.width / 2;
        if (cy >= boxPx.y &&
            cy <= boxPx.y + boxPx.height &&
            cx >= boxPx.x &&
            cx <= boxPx.x + boxPx.width) {
            hit.push(i);
        }
    }
    return hit;
}
/**
 * 单元格包含校验（数字词边界）：needle 已归一（无空白），haystack 传 OCR 行原文
 * （保留内部空白——表格行内空格本身就是列边界，也是数字边界）。命中片段若与
 * 相邻数字/千分位/小数点粘连，就不是独立单元格（如 200.00 命中 1,200.00），
 * 必须拒绝：字只信 OCR，宁置空进待核，不把截短/截头的数字当单元格。
 */
function includesAtWordBoundary(haystack, needle) {
    const startsDigit = /[0-9]/.test(needle.charAt(0));
    const endsDigit = /[0-9]/.test(needle.charAt(needle.length - 1));
    let from = 0;
    for (;;) {
        const at = haystack.indexOf(needle, from);
        if (at < 0)
            return false;
        const prev = at === 0 ? '' : haystack.charAt(at - 1);
        const next = haystack.charAt(at + needle.length);
        const badPrev = startsDigit && prev !== '' && /[0-9,.]/.test(prev);
        const badNext = endsDigit && next !== '' && /[0-9]/.test(next);
        if (!badPrev && !badNext)
            return true;
        from = at + 1;
    }
}
/**
 * 单元格落格校验：cell 归一后必须是锚定行原文的子串（字只信 OCR），
 * 且数字不得与相邻数字粘连（防 200.00 ⊂ 1,200.00 这类截短误收）。
 * 过不了的置空并计数；空单元格原样占位（保持与表头的列对应）。
 */
function landCellsAgainstLine(cells, lineText, dropped) {
    return cells.map((cell) => {
        const n = normalizeForMatch(cell);
        if (n.length === 0)
            return '';
        if (includesAtWordBoundary(lineText, n))
            return cell;
        dropped.count += 1;
        return '';
    });
}
/**
 * 退化路径的单元格校验：没有可锚定的行时放宽到全帧任意 OCR 行。
 * 字仍然只收 OCR 里存在的（宁缺毋编），但行归属不可信，调用方必须标记
 * needsReview；命中的行不消耗——原文交给兜底段落，避免结构行外漏字。
 */
function landCellsAgainstFrame(cells, lines, dropped) {
    const out = [];
    let firstHitAt = null;
    for (const cell of cells) {
        const n = normalizeForMatch(cell);
        if (n.length === 0) {
            out.push('');
            continue;
        }
        const hitAt = lines.findIndex((line) => includesAtWordBoundary(line, n));
        if (hitAt >= 0) {
            if (firstHitAt === null)
                firstHitAt = hitAt;
            out.push(cell);
        }
        else {
            dropped.count += 1;
            out.push('');
        }
    }
    return { cells: out, firstHitAt };
}
/**
 * 文档块对齐：块级顺序单调（文档版面从上到下），heading/paragraph 认领
 * 锚点覆盖的连续 OCR 行，table 按 bbox 圈行后与 rows 一一对应。
 * 未归属行兜底为段落（不丢字）；对齐失败的块静默放弃（结构由兜底可见）。
 */
function pushFallbackTableRow(row, ctx) {
    const landed = landCellsAgainstFrame(row, ctx.lines, ctx.dropped);
    const kept = landed.cells.filter((cell) => cell.length > 0);
    if (kept.length === 0)
        return;
    ctx.lastAt += 0.5;
    ctx.stats.tableRowsLanded += 1;
    ctx.slots.push({
        at: landed.firstHitAt ?? ctx.lastAt,
        order: ctx.order++,
        line: { kind: 'tableRow', text: joinLineTexts(kept), cells: landed.cells, needsReview: true }
    });
}
function alignTableBlock(block, ctx) {
    ctx.stats.tables += 1;
    const hit = block.box && ctx.positioned && ctx.frameSize
        ? claimLinesByBox(boxToPixels(block.box, ctx.frameSize), ctx.positioned, ctx.consumed)
        : [];
    const rows = block.rows ?? [];
    if (rows.length === 0)
        return;
    if (hit.length === 0) {
        for (const row of rows)
            pushFallbackTableRow(row, ctx);
        return;
    }
    let blockConsumed = 0;
    for (let r = 0; r < rows.length; r += 1) {
        const row = rows[r];
        if (r >= hit.length) {
            pushFallbackTableRow(row, ctx);
            continue;
        }
        const lineIdx = hit[r];
        const landed = landCellsAgainstLine(row, ctx.lines[lineIdx], ctx.dropped);
        if (landed.every((cell) => cell.length === 0))
            continue;
        ctx.consumed[lineIdx] = true;
        blockConsumed += 1;
        ctx.stats.tableRowsLanded += 1;
        const hasMissing = landed.some((cell, j) => cell.length === 0 && normalizeForMatch(row[j] ?? '').length > 0);
        ctx.slots.push({
            at: lineIdx,
            order: ctx.order++,
            line: { kind: 'tableRow', text: ctx.lines[lineIdx], cells: landed, ...(hasMissing ? { needsReview: true } : {}) }
        });
    }
    if (blockConsumed > 0) {
        ctx.stats.alignedBlocks += 1;
        ctx.stats.claimedLines += blockConsumed;
    }
}
function alignTextBlock(block, ctx) {
    const anchor = block.text ? normalizeForMatch(block.text) : '';
    if (!anchor)
        return;
    let first = -1;
    for (let i = ctx.cursor; i < ctx.lines.length; i += 1) {
        if (!ctx.consumed[i] && ctx.norms[i] && anchor.includes(ctx.norms[i])) {
            first = i;
            break;
        }
    }
    if (first < 0)
        return;
    const hit = [];
    for (let i = first; i < ctx.lines.length; i += 1) {
        if (ctx.consumed[i])
            break;
        const line = ctx.norms[i];
        if (!line || !anchor.includes(line) || (line.length === 1 && !ctx.consumed[i - 1]))
            break;
        ctx.consumed[i] = true;
        hit.push(ctx.lines[i]);
    }
    if (hit.length === 0)
        return;
    ctx.stats.claimedLines += hit.length;
    ctx.stats.alignedBlocks += 1;
    ctx.cursor = first + hit.length;
    ctx.slots.push({ at: first, order: ctx.order++, line: { kind: block.kind, text: joinLineTexts(hit) } });
}
function appendOrphanDocRuns(ctx) {
    let runStart = -1;
    for (let i = 0; i <= ctx.lines.length; i += 1) {
        const usable = i < ctx.lines.length && !ctx.consumed[i];
        if (usable && runStart < 0)
            runStart = i;
        if (!usable && runStart >= 0) {
            ctx.stats.orphanLines += i - runStart;
            ctx.slots.push({
                at: runStart,
                order: Number.MAX_SAFE_INTEGER,
                line: { kind: 'paragraph', text: joinLineTexts(ctx.lines.slice(runStart, i)), needsReview: true }
            });
            runStart = -1;
        }
    }
}
export function mergeFrameDocBlocks(input) {
    const stats = {
        totalLines: 0, claimedLines: 0, orphanLines: 0, blocks: 0,
        alignedBlocks: 0, tables: 0, tableRowsLanded: 0, tableCellsDropped: 0
    };
    const lines = input.ocrLineTexts.filter((text) => text.trim().length > 0);
    stats.totalLines = lines.length;
    if (lines.length === 0)
        return { lines: [], stats };
    const ctx = {
        lines,
        norms: lines.map((line) => normalizeForMatch(line)),
        consumed: new Array(lines.length).fill(false),
        dropped: { count: 0 },
        slots: [],
        stats,
        order: 0,
        cursor: 0,
        lastAt: -0.5,
        frameSize: input.frameSize,
        positioned: input.positionedLines?.length === lines.length ? input.positionedLines : undefined
    };
    for (const block of input.docBlocks) {
        stats.blocks += 1;
        if (block.kind === 'table')
            alignTableBlock(block, ctx);
        else
            alignTextBlock(block, ctx);
    }
    appendOrphanDocRuns(ctx);
    ctx.slots.sort((a, b) => (a.at === b.at ? a.order - b.order : a.at - b.at));
    stats.tableCellsDropped = ctx.dropped.count;
    return { lines: ctx.slots.map((slot) => slot.line), stats };
}
