/**
 * 视频材料档案化 · 档案 Markdown 渲染、台账投影与落盘路径（CAP-8 / AD-7）
 *
 * 从 videoDigest.shared.js 拆分出来的纯函数子模块，仍由 videoDigest.shared.js 完整转出。
 */
import { VIDEO_FRAME_SPAN_MS } from '../../../shared/videoTimecode.shared.js';
import { countGapsByReason, totalGapMs } from '../vision/coverage.shared.js';
/**
 * 抽帧帧率：识别完整性优先（SPEC Constraints）。
 * 由定位侧的 `VIDEO_FRAME_SPAN_MS` 推导，避免两边各写一个数导致时间码错位。
 */
export const VIDEO_SAMPLE_FPS = 1000 / VIDEO_FRAME_SPAN_MS;
const CHAT_SIDE_PREFIX = { recordist: '[录屏者]', system: '[系统]', counterpart: '[对方]' };
/** 档案与台账共用的行前缀：无判定时不加前缀，不硬猜 */
export function formatChatLinePrefix(side) {
    return CHAT_SIDE_PREFIX[side] ?? '';
}
function pad2(n) {
    return String(n).padStart(2, '0');
}
/** 时间码：hh:mm:ss（画面文字流按秒级足够，帧号另列） */
export function formatTimecode(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}
/** 持续时间可读化（含一位小数秒）：36.3 秒 → `36.3 秒`；≥60 秒 → `12 分 5 秒` */
export function formatDuration(ms) {
    const clamped = Math.max(0, ms);
    if (clamped < 60_000)
        return `${(clamped / 1000).toFixed(1)} 秒`;
    // 先整体四舍五入到整秒再拆分：否则 3599999ms 会被拆成「59 分 60 秒」
    const totalSeconds = Math.round(clamped / 1000);
    return `${Math.floor(totalSeconds / 60)} 分 ${totalSeconds % 60} 秒`;
}
/** 帧号显示：0 基序号 → `#0012`（台账来源帧号列同口径） */
export function formatFrameRef(frameIndex) {
    return `#${String(frameIndex + 1).padStart(4, '0')}`;
}
function isDocLine(line) {
    return line.kind !== undefined;
}
function hasRenderableCells(line) {
    return !!line.cells && line.cells.some((cell) => cell.length > 0);
}
/** 连续 tableRow → Markdown 表格（首行表头 + 分隔行；列数取各行最大，短行补空） */
function renderMarkdownTable(out, rows) {
    const table = rows.filter(hasRenderableCells);
    if (table.length === 0)
        return;
    const cols = Math.max(...table.map((row) => row.cells.length));
    const renderRow = (cells) => `| ${Array.from({ length: cols }, (_, i) => (cells[i] ?? '').trim()).join(' | ')} |`;
    out.push(renderRow(table[0].cells));
    out.push(`| ${Array.from({ length: cols }, () => '---').join(' | ')} |`);
    for (let i = 1; i < table.length; i += 1)
        out.push(renderRow(table[i].cells));
    out.push('');
}
function appendDocRun(out, run) {
    const heading = run.find((l) => l.kind === 'heading' && l.text.trim().length > 0);
    out.push('', `#### 文档画面｜${formatTimecode(run[0].timeMs)}｜代表帧 ${formatFrameRef(run[0].frameIndex)}${heading ? `：${heading.text.trim()}` : ''}`, '');
    for (let r = 0; r < run.length; r += 1) {
        const docLine = run[r];
        if (docLine === heading)
            continue;
        if (docLine.kind === 'heading') {
            out.push(`**${docLine.text.trim()}**`, '');
            continue;
        }
        if (docLine.kind === 'tableRow' && hasRenderableCells(docLine)) {
            const tableStart = r;
            while (r < run.length && run[r].kind === 'tableRow' && hasRenderableCells(run[r]))
                r += 1;
            renderMarkdownTable(out, run.slice(tableStart, r));
            r -= 1;
            continue;
        }
        out.push(`${docLine.text}${docLine.needsReview ? '（待核）' : ''}`, '');
    }
}
function appendMergedLines(out, mergedLines) {
    let index = 0;
    while (index < mergedLines.length) {
        const line = mergedLines[index];
        if (!isDocLine(line)) {
            const prefix = line.timeLine ? '[时间]' : formatChatLinePrefix(line.side);
            out.push(`- [${formatTimecode(line.timeMs)}] ${formatFrameRef(line.frameIndex)}${prefix ? ` ${prefix}` : ''} ${line.text}`);
            index += 1;
            continue;
        }
        const runStart = index;
        while (index < mergedLines.length && isDocLine(mergedLines[index]))
            index += 1;
        appendDocRun(out, mergedLines.slice(runStart, index));
    }
}
function formatAudioMeta(audio) {
    if (audio.status === 'none')
        return '无音轨';
    if (audio.status === 'silent')
        return '全程静音（未采集到声音，未送云端转写）';
    if (audio.status === 'disabled')
        return '未解析（本次没开 AI 判断）';
    if (audio.status === 'not_configured')
        return audio.provider === 'local-whisper' ? '未解析（本机转写尚未就绪）' : '未解析（未配置云端转写）';
    if (audio.status === 'error')
        return `转写失败（${audio.message}），需人工对照原视频`;
    return `${audio.segments.length} 句（${audio.provider === 'local-whisper' ? '本机转写' : '云端转写'}）`;
}
function appendArchiveMetadata(lines, input) {
    const stableCount = input.groups.reduce((n, g) => (g.stable ? n + 1 : n), 0);
    const timeLineCount = input.mergedLines.filter((line) => line.timeLine).length;
    lines.push(
        `# 视频档案：${input.fileName}`,
        '',
        input.privacyNotice ?? (input.audio.status === 'disabled'
            ? '> 本档案由 DocRef 在本机拆解视频生成：本次没开 AI 判断，画面文字与音轨均未外发。'
            : '> 本档案由 DocRef 在本机拆解视频生成：画面文字全程本机 OCR，未外发；音轨仅在已配置云端转写且检测到人声时送云端。'),
        '',
        '## 元数据',
        '',
        `- 源文件：${input.fileName}（${(input.fileSizeBytes / (1024 * 1024)).toFixed(1)} MB）`,
        `- 时长：${formatDuration(input.durationMs)}（${formatTimecode(input.durationMs)}）`,
        `- 抽帧：${VIDEO_SAMPLE_FPS} fps → ${input.frameCount} 帧 / ${input.groups.length} 组（稳定屏 ${stableCount}；孤立单帧组 ${input.groups.length - stableCount}）`,
        `- OCR：代表帧 ${input.ocrFrameCount} 张，失败 ${input.ocrFailureCount} 张`,
        `- 画面文字：${input.mergedLines.length} 行（消息级合并，仅在文字完全相同时去重）${timeLineCount > 0 ? `，其中 [时间] ${timeLineCount} 行` : ''}`
    );
    if (input.gaps && input.gaps.length > 0)
        lines.push(`- 未覆盖：${input.gaps.length} 段，共 ${formatDuration(totalGapMs(input.gaps))}。明细见「未覆盖与待补录」`);
    if (input.conversationTitle)
        lines.push(`- 顶部标题带文字（画面识别，可能有误）：${input.conversationTitle}`);
    lines.push(`- 音轨：${formatAudioMeta(input.audio)}`, '');
}
function appendReadingGuide(lines, mergedLines) {
    lines.push(
        '## 阅读口径（重要）',
        '',
        '- 画面文字流按时间顺序合并自全部帧组（含孤立单帧组）；跨屏重复只在文字完全相同时合并，仅个别字有差异的行会各自保留（宁可留重复，也不把不同内容并成一条）。',
        '- 微信在消息之间插入的时间/日期条（如「10月23日 14:58」）单独成行并标 [时间]，与系统事件（如「您已添加对方为好友」）的 [系统] 区分开。时间条只表示「这一组消息不早于这个时刻」，不是某条消息的发送时间：两条消息之间可能隔好几天，而微信不会再插一条时间条。仍会保留少量识别噪声：界面图标或缩略图内的大字碎片（如 1F / 01 / 02）、个别乱码字符。这些行不是视频内容，采用前必须清洗。',
        '- 帧号形如 #0012，对应首次产出该行文字的代表帧，可用于精确定位回看原视频；时间戳是该行文字最早出现画面段的起点（同一消息跨屏重复时，可能比帧号所指的代表帧早 1~2 秒）。',
        '- 行首方括号标记（[录屏者] / [对方] / [系统]）来自画面上的头像位置与气泡贴合方向（视觉模型只看图，身份由本地按固定顺序映射），不是从文字内容推断；没有标记的行表示无法判定（没有头像与气泡可依据、画面不是聊天界面、或这段画面未做视觉判读）。录屏者未必是委托方本人；「对方」侧可能有多名成员，本期不区分昵称。[时间] 不属于身份标记，它是画面上的时间条本身，见上一条。'
    );
    if (mergedLines.some((line) => isDocLine(line))) {
        lines.push('- 文档画面段：整屏文档版面（判决书、银行流水、通知书等）按画面结构整理——小节标题「：」后的文字为文档标题、加粗行为其余标题、平铺行为段落、`| a | b |` 行为画面表格的行列化。单元格文字一律来自本机 OCR，视觉模型只供结构与对齐锚点；画面过糊的帧不整理结构，只保留纯文字行。');
    }
    lines.push('');
}
function formatStableScreenLine(text, meta) {
    if (meta?.timeLine)
        return `- [时间] ${text}`;
    if (meta?.kind === 'heading')
        return `- 【标题】${text}`;
    if (meta?.kind === 'tableRow' && meta.cells && meta.cells.some((c) => c.length > 0))
        return `- | ${meta.cells.join(' | ')} |`;
    const prefix = formatChatLinePrefix(meta?.side);
    return `- ${prefix ? `${prefix} ` : ''}${text}`;
}
function appendStableScreens(lines, stableScreens) {
    lines.push('## 一、稳定屏清单（画面文字主干）', '');
    if (stableScreens.length === 0) {
        lines.push('（未筛出稳定屏，画面文字见下文文字流）');
        return;
    }
    for (const screen of stableScreens) {
        lines.push(`### 稳定屏 ${screen.ordinal}｜${formatTimecode(screen.startMs)}–${formatTimecode(screen.endMs)}｜代表帧 ${formatFrameRef(screen.representativeFrameIndex)}`, '');
        if (screen.lines.length === 0) {
            lines.push('（该屏没有可留存的文字：非会话界面，或未识别出文字）');
        }
        else {
            for (let i = 0; i < screen.lines.length; i += 1)
                lines.push(formatStableScreenLine(screen.lines[i], screen.lineMetas?.[i]));
        }
        lines.push('');
    }
}
function appendAudioSection(lines, audio) {
    lines.push('## 三、音轨文字（句级时间戳）', '');
    if (audio.status === 'none')
        lines.push('无音轨（该视频没有声音，画面文字为唯一信息来源）。');
    else if (audio.status === 'silent')
        lines.push('音轨全程静音（未采集到系统声音或麦克风声音）。画面文字为唯一信息来源，无需对照音轨。');
    else if (audio.status === 'disabled')
        lines.push('本次没开 AI 判断（画面判读与语音转写都未调用）：画面文字仍在本机识别，音轨未送云端，语音内容未解析。如需语音内容，把 AI 判断打开后重新拖入视频即可。');
    else if (audio.status === 'not_configured') {
        lines.push(audio.provider === 'local-whisper'
            ? `本机语音转写尚未就绪（${audio.message}）。画面成果已保留；修复本机环境后可重试。`
            : `未配置云端转写（${audio.message}），本次只解析了画面文字，音轨未送云端。如需转写语音，配置后重新拖入视频即可。`);
    }
    else if (audio.status === 'error')
        lines.push(`音轨转写失败：${audio.message}。此处需人工对照原视频。`);
    else if (audio.segments.length === 0)
        lines.push('音轨未识别到语音内容（可能为环境声或静音）。');
    else {
        for (const seg of audio.segments) {
            const speaker = seg.speaker !== undefined && seg.speaker !== '' ? `说话人${seg.speaker}：` : '';
            lines.push(`- [${formatTimecode(seg.startMs)}–${formatTimecode(seg.endMs)}] ${speaker}${seg.text}`);
        }
    }
    lines.push('');
}
function appendPendingChecklist(lines, input) {
    lines.push('## 四、待核清单', '');
    const pending = [];
    if (input.ocrFailureCount > 0)
        pending.push(`${input.ocrFailureCount} 张代表帧 OCR 失败，对应时间段的画面文字缺失。`);
    if (input.audio.status === 'error')
        pending.push('音轨转写失败，说话内容缺失。');
    if (input.mergedLines.length === 0 && input.audio.status !== 'transcribed')
        pending.push('整段视频未提取到任何文字，需人工回看。');
    const reviewLines = input.mergedLines.filter((line) => line.needsReview === true);
    if (reviewLines.length > 0) {
        pending.push(`${reviewLines.length} 行画面文字结构不可信（块级兜底或表格落格退化），原文如下，采用前需对照原画面：`);
        for (const line of reviewLines)
            pending.push(`[${formatTimecode(line.timeMs)}] ${line.text}`);
    }
    if (pending.length === 0)
        lines.push('（无）');
    else
        for (const item of pending)
            lines.push(`- ${item}`);
    lines.push('');
}
const GAP_REASON_TEXT = {
    blind_jump: '画面在这里跳转，中间的内容可能没读到',
    fullscreen_viewer: '画面被全屏查看器遮住，会话内容看不到',
    ocr_failed: '这几屏没有读出文字',
    blur_guard: '画面过糊，只读出了文字、没有说话人方向',
    vlm_budget: '这段只读出了文字、没有说话人方向',
    vlm_disabled: '没开 AI 判断，这段没有说话人方向'
};
/** 缺口原因 → 用户能看懂的一句话（实现词一律不出现） */
function describeCoverageGap(gap) {
    const head = GAP_REASON_TEXT[gap.reason] ?? '这段画面没有识别出文字';
    return gap.detail ? `${head}（${gap.detail}）` : head;
}
function appendCoverageGapsSection(lines, gaps) {
    if (!gaps || gaps.length === 0)
        return;
    lines.push('## 五、未覆盖与待补录', '', '下面这些时间段没有读到完整内容。列出来不是免责，是让你知道该回看哪里：对照原视频补录后，台账才是完整的。', '');
    for (const gap of gaps) {
        const span = `${formatTimecode(gap.startMs)}–${formatTimecode(gap.endMs)}`;
        const scale = gap.count && gap.count > 1 ? `（连续 ${gap.count} 屏画面）` : '';
        lines.push(`- [${span}] ${describeCoverageGap(gap)}${scale}`);
    }
    lines.push('');
}
/** 组装视频档案 Markdown（落案件知识库的正文，结构见 CAP-8） */
export function buildVideoArchiveMarkdown(input) {
    const lines = [];
    appendArchiveMetadata(lines, input);
    appendReadingGuide(lines, input.mergedLines);
    appendStableScreens(lines, input.stableScreens);
    lines.push('## 二、画面文字流（按时间顺序，含来源帧号）', '');
    if (input.mergedLines.length === 0)
        lines.push('（未识别出画面文字）');
    else
        appendMergedLines(lines, input.mergedLines);
    lines.push('');
    appendAudioSection(lines, input.audio);
    appendPendingChecklist(lines, input);
    appendCoverageGapsSection(lines, input.gaps);
    return lines.join('\n');
}
/**
 * 消息脊 → 台账视图（AD-7）。台账与未覆盖表只有这一个投射入口。
 * 排序键固定为「首现代表帧 frameIndex 升序」，同帧内保持投影时的屏内纵向顺序。
 */
export function projectLedger(input) {
    const gaps = input.gaps ?? [];
    const ordered = input.mergedLines
        .map((line, order) => ({ line, order }))
        .sort((a, b) => a.line.frameIndex - b.line.frameIndex || a.order - b.order)
        .map((entry) => entry.line);
    const rows = ordered.map((line, index) => ({
        ordinal: index + 1,
        state: line.placeholder ? 'placeholder' : line.needsReview ? 'needs_review' : 'text',
        text: line.text,
        frameIndex: line.frameIndex,
        frameRef: formatFrameRef(line.frameIndex),
        timeMs: line.timeMs,
        ...(line.side ? { side: line.side } : {}),
        ...(line.timeLine ? { timeLine: true } : {}),
        ...(line.afterTime ? { afterTime: line.afterTime } : {}),
        ...(line.messageType ? { messageType: line.messageType } : {})
    }));
    const accounted = new Set(rows.map((row) => row.frameIndex));
    for (const gap of gaps) {
        if (gap.frameIndex !== undefined)
            accounted.add(gap.frameIndex);
    }
    const silentFrames = input.frameIndexes ? input.frameIndexes.filter((index) => !accounted.has(index)).length : 0;
    return {
        rows,
        gaps,
        stats: {
            rowCount: rows.length,
            timeLineRows: rows.filter((row) => row.timeLine).length,
            placeholderRows: rows.filter((row) => row.state === 'placeholder').length,
            needsReviewRows: rows.filter((row) => row.state === 'needs_review').length,
            gapCount: gaps.length,
            gapMs: totalGapMs(gaps),
            gapByReason: countGapsByReason(gaps),
            silentFrames
        }
    };
}
/** 档案目录名（案件根下） */
export const VIDEO_ARCHIVE_DIR = '视频档案';
/** 文件名主体长度上限（Windows 路径总长有限，中文占 3 字节） */
const ARCHIVE_BASE_MAX_LENGTH = 60;
/** 视频文件名 → 档案文件名主体：去扩展名、换掉 Windows 非法字符、压空白、限长 */
export function sanitizeArchiveFileBase(fileName) {
    const dot = fileName.lastIndexOf('.');
    const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
    // eslint-disable-next-line no-control-regex
    const cleaned = stem
        .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
        .replace(/\s+/g, ' ')
        .replace(/^[\s.]+/, '')
        .slice(0, ARCHIVE_BASE_MAX_LENGTH)
        .replace(/[\s.]+$/, '');
    return cleaned || '视频档案';
}
/** 档案相对案件根的路径（POSIX 分隔符，带秒级时间戳） */
export function buildVideoArchiveRelativePath(fileName, at) {
    const stamp = `${at.getFullYear()}${pad2(at.getMonth() + 1)}${pad2(at.getDate())}` +
        `-${pad2(at.getHours())}${pad2(at.getMinutes())}${pad2(at.getSeconds())}`;
    return `${VIDEO_ARCHIVE_DIR}/${sanitizeArchiveFileBase(fileName)}-${stamp}.md`;
}
