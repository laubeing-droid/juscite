/**
 * 视频材料档案化 · 拆解纯内核（spec-录屏转聊天台账 CAP-2/3/4/7/8）
 *
 * 只管算法，不碰 ffmpeg / OCR / 数据库：帧分组、行比对、并发度折算、
 * 档案 Markdown 渲染全部是纯函数，可被 node --test 直测（项目规则：核心逻辑抽
 * *.shared.ts）。消息级合并与说话人映射在 `chatMessages.shared.ts`。
 *
 * 参数与算法逐字对齐技术验证（`.verify-screen-ocr/stable-frames.mjs`，
 * tech-verification.md）：
 * - 帧间比对缩到 96px 宽算变化像素占比，阈值 5%（静止段噪声实测 ≤2.3%，
 *   滑动段 20~58%，中间空档）；不用 ffmpeg scene 检测（对缓慢滚动无效）。
 * - 孤立单帧组不整组丢弃（36 组中 31 组含真内容）。
 * - 过渡帧剔除只看帧分组结构，不看 OCR 置信度（滑动画面 conf 一样 0.94+）。
 */
import { MAX_VIDEO_DURATION_MS, MAX_VIDEO_FILE_BYTES } from '../../../shared/admissionLimits.js';
import { VIDEO_DIGEST_SUPPORTED_EXTS } from '../../../shared/videoContainer.shared.js';
import { VIDEO_FRAME_SPAN_MS } from '../../../shared/videoTimecode.shared.js';
import { isNoiseLine } from '../vision/chatMessages.shared.js';
import { countGapsByReason, totalGapMs } from '../vision/coverage.shared.js';
// ==================== 支持格式（CAP-1 明确拒绝口径） ====================
// 容器清单与 MIME 在 `shared/videoContainer.shared.ts`（主/渲染共用的单一来源）。
// 这里保留同名转出，既有调用方与测试不必改导入路径；
// 本文件内部只需要可拆解清单来拼「不支持的格式」提示。
export { VIDEO_DIGEST_SUPPORTED_EXTS, VIDEO_CONTAINER_MIME_TYPES, PLAYABLE_VIDEO_EXTS, isSupportedVideoExt, isPlayableVideoExt, videoMimeTypeOf } from '../../../shared/videoContainer.shared.js';
/** 不支持格式的用户可读提示（含格式清单） */
export function unsupportedVideoMessage(ext) {
    const list = VIDEO_DIGEST_SUPPORTED_EXTS.map((e) => e.slice(1)).join(' / ');
    return `暂不支持该视频格式（${ext || '未知'}），仅支持 ${list}`;
}
/** 视频附件大小上限（与音频同档：2GB，ffmpeg 本地读取不整读进内存）
 *
 * 数值单源在 `shared/admissionLimits.ts`：扫描准入与资料导入读同一份，
 * 这里只保留拆解通道沿用的名字，避免三处各写一个 2GB。
 */
export const MAX_VIDEO_FILE_SIZE_BYTES = MAX_VIDEO_FILE_BYTES;
/**
 * 拆解时长上限（6 小时）。
 * 2 fps 抽帧下 6 小时 ≈ 43200 帧，临时 JPEG 约 1.7GB；再长会让低配机器磁盘与
 * 内存同时吃紧，且不符合「律师端一份材料的实际形态」。超限明确拒绝而非静默降帧
 * （降帧会破坏识别完整性）。数值单源在 `shared/admissionLimits.ts`。
 */
export { MAX_VIDEO_DURATION_MS };
/**
 * 视觉判读是否开启：只有显式传 `false` 才关闭。
 *
 * 既有调用方（材料索引、AI 助手）不传这个字段，必须保持「默认开启」；
 * 台账提交时会把用户选择定格成布尔值传进来。把这条判定收在一处，
 * 避免在服务里写成 `=== true` 之类的反向默认。
 */
export function resolveVisualJudgeEnabled(value) {
    return value !== false;
}
/** 超时长上限的用户可读提示 */
export function videoTooLongMessage(durationMs) {
    return `视频时长 ${formatDuration(durationMs)} 超过 6 小时上限，暂不支持拆解`;
}
/** 超大小上限的用户可读提示（磁盘上的真实大小为准，不信任渲染层传值） */
export function videoTooLargeMessage(sizeBytes) {
    const gb = (sizeBytes / 1024 / 1024 / 1024).toFixed(1);
    return `视频文件 ${gb} GB 超过 2 GB 上限，请压缩或截取片段后重试`;
}
// ==================== 拆解参数（Constraints 硬约束） ====================
/**
 * 抽帧帧率：识别完整性优先（SPEC Constraints）。
 *
 * 由定位侧的 `VIDEO_FRAME_SPAN_MS` 推导，而不是两边各写一个数：
 * 帧率一变，正文时间码与「点过去看到哪一屏」的对应关系就会整体错位。
 */
export const VIDEO_SAMPLE_FPS = 1000 / VIDEO_FRAME_SPAN_MS;
/**
 * 视觉判读预算：按视频时长给，只当保险丝，不参与日常分配。
 *
 * 密度不拍数字，直接取抽帧率：一帧最多产生一条新内容带，所以「全部都是新内容」
 * 就是物理上限，不可能更密。这样预算对任何视频都不会误伤——真实内容带数
 * （6 分钟录屏实测约 176）远小于帧数（约 774）。
 * 帧率一变预算自动跟随，不再有需要拍脑袋调参的魔法数。
 *
 * 撞上硬顶后停止判读，未轮到的画面退回「只有文字」，并由调用方逐段记 `vlm_budget`
 * 缺口——不再按时间做均匀牺牲：前段内容再密，也不会被匀掉额度。
 * 硬顶按「可接受等待」定：3000 次是最坏口径（每帧都算新内容）下 25 分钟录屏的帧数，
 * 2 路并发、单次约 2.7s 折算约 67 分钟；按实测密度（0.45 带/秒）折算实际能覆盖
 * 约 110 分钟，常态录屏完全用不到，2 小时以上才会停下并逐段声明。
 */
export const VLM_BAND_BUDGET_MIN = 60;
export const VLM_BAND_BUDGET_HARD_CAP = 3000;
export function resolveVlmBandBudget(durationMs) {
    if (!Number.isFinite(durationMs) || durationMs <= 0)
        return VLM_BAND_BUDGET_MIN;
    const byDuration = Math.ceil((durationMs / 1000) * VIDEO_SAMPLE_FPS);
    return Math.min(VLM_BAND_BUDGET_HARD_CAP, Math.max(VLM_BAND_BUDGET_MIN, byDuration));
}
/**
 * 送视觉模型的帧副本最大宽度（像素，只缩不放）。
 *
 * image_tokens 与像素面积成正比：1180 宽帧缩到 640 宽省 ~64%（probe-resize A/B 实测）。
 * 取 640 而非更低：三条判停线（scene/表格落格/聊天视觉事实）全 PASS 且表格零编造；
 * 560 宽出现户名真误读（安迈≠宏远，证据产品不可接受），480 宽已伤块对齐（rs480 实证），
 * 均否决。只缩送 VLM 的副本，OCR/定位/回看仍吃原帧；缩放实现与取值证据见
 * vision/frameResize.shared.ts 头注与 frameVision.downscaleForVlm。
 *
 * 位置说明同 resolveVlmBandBudget：本值参与 vlmFingerprint 的 r 分量，
 * 常量住纯内核层，由 service 与缓存组装根各自取用。
 */
export const VIDEO_VLM_MAX_WIDTH = 640;
/** 帧间比对采样宽度（像素）：够敏感又抗压缩噪声 */
export const FRAME_DIFF_SAMPLE_WIDTH = 96;
/** 单像素 RGB 欧氏距离阈值（> 该值才算「变化像素」） */
export const FRAME_PIXEL_DIFF_THRESHOLD = 8;
/** 变化像素占比低于该值视为「同一屏」（实测静止噪声 ≤2.3%，滑动 ≥20%） */
export const STABLE_SCREEN_DIFF_RATIO = 0.05;
/** 稳定屏判据：组内帧数 ≥ 该值（1 帧 = 孤立组，仍参与合并但不计为稳定屏） */
export const STABLE_SCREEN_MIN_FRAMES = 2;
/** 第 index 帧（0 基）对应的视频时间（毫秒） */
export function frameTimeMs(index, fps = VIDEO_SAMPLE_FPS) {
    return Math.round((index * 1000) / fps);
}
/**
 * 两帧变化像素占比（0~1）：RGB 三通道欧氏距离超过阈值即计为变化像素。
 * 尺寸不一致直接判为完全不同帧（缩放到同一采样宽后理论上不会发生）。
 */
export function computeFrameDiffRatio(a, b, pixelThreshold = FRAME_PIXEL_DIFF_THRESHOLD) {
    if (a.width !== b.width || a.height !== b.height)
        return 1;
    const count = a.width * a.height;
    if (count === 0)
        return 1;
    const limit = pixelThreshold * pixelThreshold * 3;
    let changed = 0;
    for (let i = 0; i < count; i += 1) {
        const offset = i * 4;
        const dr = a.data[offset] - b.data[offset];
        const dg = a.data[offset + 1] - b.data[offset + 1];
        const db = a.data[offset + 2] - b.data[offset + 2];
        if (dr * dr + dg * dg + db * db > limit)
            changed += 1;
    }
    return changed / count;
}
/**
 * 按相邻帧变化占比分组。
 *
 * @param diffs diffs[i] = 第 i 帧与第 i-1 帧的变化像素占比；diffs[0] 不参与判定
 * @param ratio 同屏阈值（默认 5%）
 */
export function groupFramesByStability(diffs, ratio = STABLE_SCREEN_DIFF_RATIO, fps = VIDEO_SAMPLE_FPS) {
    const groups = [];
    for (let i = 0; i < diffs.length; i += 1) {
        if (i === 0) {
            groups.push([0]);
            continue;
        }
        if (diffs[i] < ratio) {
            groups[groups.length - 1].push(i);
        }
        else {
            groups.push([i]);
        }
    }
    return groups.map((frameIndices) => {
        const last = frameIndices[frameIndices.length - 1];
        return {
            frameIndices,
            representativeIndex: frameIndices[Math.floor(frameIndices.length / 2)],
            stable: frameIndices.length >= STABLE_SCREEN_MIN_FRAMES,
            // 时间区间按「该组覆盖的采样时刻」算：首帧时刻 → 末帧时刻 + 一个采样间隔
            startMs: frameTimeMs(frameIndices[0], fps),
            endMs: frameTimeMs(last + 1, fps)
        };
    });
}
/** 稳定屏数量（CAP-2 success 指标） */
export function countStableScreens(groups) {
    return groups.reduce((n, g) => (g.stable ? n + 1 : n), 0);
}
// ==================== 行比对归一化 ====================
/** 行比对归一化：去空白与标点并转小写，吸收 OCR 噪声差异 */
export function normalizeLineForCompare(line) {
    return String(line ?? '')
        .toLowerCase()
        .replace(/[\s\p{P}]/gu, '');
}
/**
 * 同内容屏判定：两屏 OCR 行去噪归一后内容集合完全一致 → 同一屏内容，
 * 可沿用上一屏的视觉判读结构，省一次 VLM 调用。
 *
 * 典型场景：状态栏时钟跳字、光标闪烁、动画残影——像素 diff >5% 会开新组，
 * 但屏上文字根本没变，再调一次模型的结果也只会被跨屏去重吸收，纯烧预算。
 *
 * 只认「双向精确相等」，不认子集：当前屏多出一行就是新内容，必须真调模型；
 * 先前屏多出行（键盘遮住底部等）也不沿用——短文本屏可能跨会话撞车
 * （两个不同会话都只有「好的」「收到」），视觉事实（头像侧/气泡贴边）
 * 未必一致，宁可多调一次不可错复用。时间条/日期/纯符号行按 isNoiseLine
 * 过滤（时钟跳字正是要吸收的噪声），重复行按集合去重。
 */
export function isSameScreenText(previousLines, currentLines) {
    const keysOf = (lines) => {
        const keys = new Set();
        for (const line of lines) {
            if (isNoiseLine(line))
                continue;
            const key = normalizeLineForCompare(line);
            if (key)
                keys.add(key);
        }
        return keys;
    };
    const previous = keysOf(previousLines);
    const current = keysOf(currentLines);
    // 空屏不判同（没有内容可锚定）；size 不等直接否，省掉逐键比对
    if (previous.size === 0 || current.size === 0 || previous.size !== current.size)
        return false;
    for (const key of current) {
        if (!previous.has(key))
            return false;
    }
    return true;
}
/** 顶部标题带：只看屏幕上方这一比例（状态栏之下、第一条消息之上） */
const TITLE_BAND_RATIO = 0.18;
/** 标题行宽度上限（相对帧宽）：通栏的输入栏/状态栏不是会话标题 */
const TITLE_MAX_WIDTH_RATIO = 0.9;
/** 跨帧投票门槛：帧数够多时，同一句话至少两帧落在标题带 */
const TITLE_MIN_VOTES_WHEN_MANY = 2;
/** 帧数达到该值才开始要求多帧投票（单帧截图没有可投票的余地） */
const TITLE_MANY_FRAMES = 4;
/**
 * 顶部标题带文字（群名/会话名）：原来挂在几何校准里，几何判据拆除后独立成函数。
 *
 * 只认「屏幕上方 + 含汉字 + 非时间条形态 + 非通栏」的行，并做跨帧投票：
 * 界面标题跨帧恒定，而聊天正文会随滚动换掉。没有汉字或只有单帧样本时宁可不出，
 * 档案里那行是可选的辅助信息，不能靠猜。
 */
export function pickConversationTitle(frames) {
    const usable = frames.filter((f) => f.frameSize.height > 0 && f.positionedLines.length > 0);
    if (usable.length === 0)
        return undefined;
    const minVotes = usable.length >= TITLE_MANY_FRAMES ? TITLE_MIN_VOTES_WHEN_MANY : 1;
    const votes = new Map();
    for (const frame of usable) {
        const width = frame.frameSize.width > 0 ? frame.frameSize.width : 1;
        const bandBottom = frame.frameSize.height * TITLE_BAND_RATIO;
        const seenInFrame = new Set();
        for (const line of frame.positionedLines) {
            if (line.box.y + line.box.height > bandBottom)
                continue;
            if (line.box.width / width >= TITLE_MAX_WIDTH_RATIO)
                continue;
            if (isNoiseLine(line.text))
                continue;
            if ((line.text.match(/\p{Script=Han}/gu) ?? []).length < 2)
                continue;
            const key = normalizeLineForCompare(line.text);
            if (!key || seenInFrame.has(key))
                continue;
            seenInFrame.add(key);
            const entry = votes.get(key);
            if (entry)
                entry.count += 1;
            else {
                votes.set(key, {
                    text: line.text.trim(),
                    count: 1,
                    yRatio: line.box.y / frame.frameSize.height
                });
            }
        }
    }
    let best = null;
    for (const entry of votes.values()) {
        if (entry.count < minVotes)
            continue;
        if (!best ||
            entry.count > best.count ||
            (entry.count === best.count && entry.yRatio < best.yRatio)) {
            best = entry;
        }
    }
    return best?.text;
}
/**
 * 档案与台账共用的行前缀：无判定时不加前缀，不硬猜。
 */
export function formatChatLinePrefix(side) {
    if (side === 'recordist')
        return '[录屏者]';
    if (side === 'system')
        return '[系统]';
    if (side === 'counterpart')
        return '[对方]';
    return '';
}
/**
 * 无字消息 → 台账占位文案。
 *
 * 只有一份实现：档案渲染、台账投影、页面展示都从这里取，避免三处各写一个
 * 说法（「图片」「图片消息」「[图片]」混着出现，用户对不上）。
 */
export function formatMessagePlaceholder(kind) {
    switch (kind) {
        case 'image':
            return '[图片]';
        case 'voice':
            return '[语音]';
        case 'video':
            return '[视频]';
        case 'file':
            return '[文件]';
        case 'transfer':
            return '[转账]';
        case 'card':
            return '[名片或链接]';
        case 'sticker':
            return '[表情]';
        case 'time':
            return '[时间标记]';
        case 'system':
            return '[系统提示]';
        case 'unknown':
            return '[一条消息]';
    }
}
// ==================== OCR 吞吐分档（CAP-11：限 2 路封顶 + 三道保险丝） ====================
/**
 * OCR 并发硬上限：**2 路封顶**（SPEC Constraints「并发边界」/ decision-log §9）。
 *
 * 历史口径「1~4 路自适应」是 worker 池解冻前的估算；探针 2（小段）给过 550MB/700MB，
 * 探针 4（60 帧长任务）实测每路峰值 1.24~1.49GB——3~4 路在任何常见内存盘上都站不住。
 * codebase 里不再保留 3/4 路分支，`resolveOcrLanePlan` 也引用本常量做封顶判定。
 */
export const MAX_OCR_CONCURRENCY = 2;
/** 第二路的最低配置门槛：≥4 核且 ≥8GB，其余一律单路（低配机不能因为「提速」被拖死） */
const DUO_LANE_MIN_CPU = 4;
const DUO_LANE_MIN_MEMORY_GB = 8;
/** 回滚阀门：强制单路（不是用户选项，是出事时的一行环境变量） */
export const OCR_LANES_ENV_KEY = 'doc-worker_VIDEO_OCR_LANES';
/**
 * 按设备 CPU 与内存折算 OCR 路数（只有 1 / 2 两档）。
 *
 * 纯函数：**不自己读 `process.env`**，由调用方显式传 `env`（测试才能注入）。
 * 异常输入（0 核 / 0 内存）按单路处理——宁可慢，不可炸。
 *
 * 实测提醒（performance-probes 探针 4，2026-11-18）：未限制 intra-op 线程数时，
 * 两个 session 各按物理核数开线程 → 叠加超订，2 路反而比 1 路慢 20~28%。
 * 本函数的分档是产品口径，不因该实测改判；发布前用 `doc-worker_VIDEO_OCR_LANES=1` 回滚
 * 单路，待每路线程数按「核数 / 路数」限制并复测后再开。
 */
export function resolveOcrLanePlan(input) {
    if (input.env[OCR_LANES_ENV_KEY] === '1')
        return { lanes: 1, reason: 'forced-single' };
    const cpu = Math.max(1, Math.floor(input.cpuCount) || 1);
    const memoryGb = input.totalMemoryBytes / (1024 * 1024 * 1024);
    if (cpu >= DUO_LANE_MIN_CPU && memoryGb >= DUO_LANE_MIN_MEMORY_GB && MAX_OCR_CONCURRENCY >= 2) {
        return { lanes: 2, reason: 'duo-lane' };
    }
    return { lanes: 1, reason: 'insufficient-spec' };
}
/**
 * 兼容旧签名：返回路数（= `resolveOcrLanePlan(...).lanes`）。
 * 分档只有一个真值来源，不要再在调用方叠第二层 `Math.min(2, ...)`。
 */
export function resolveOcrConcurrency(input) {
    return resolveOcrLanePlan(input).lanes;
}
/**
 * 单帧 OCR 预算（**含 worker 排队**）。
 *
 * ocrParser 的 withTimeout 从「发送 RPC」起算；单路时请求在本进程内严格串行，
 * 后排帧要把前一帧的识别时间一起等进去——30s 覆盖「排队 + 单帧 1~3s + 索引抢占余量」。
 * 2 路时队列长度近似减半，20s 已足够；继续给 30s 只会让真失败多拖 10s。
 */
export function selectFrameOcrTimeoutMs(lanes) {
    return lanes === 2 ? 20_000 : 30_000;
}
// ==================== 档案 Markdown（CAP-8） ====================
/** 时间码：hh:mm:ss（画面文字流按秒级足够，帧号另列） */
export function formatTimecode(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}
function pad2(n) {
    return String(n).padStart(2, '0');
}
/** 持续时间可读化（含一位小数秒）：36.3 秒 → `36.3 秒`；≥60 秒 → `12 分 5 秒` */
export function formatDuration(ms) {
    const clamped = Math.max(0, ms);
    if (clamped < 60_000)
        return `${(clamped / 1000).toFixed(1)} 秒`;
    // 先整体四舍五入到整秒再拆分：否则 3599999ms 会被拆成「59 分 60 秒」
    const totalSeconds = Math.round(clamped / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    return `${minutes} 分 ${totalSeconds % 60} 秒`;
}
/**
 * 音轨处理模式（纯函数，便于在不驱动 ffmpeg 的情况下验证隐私开关）。
 *
 * 顺序就是语义：没音轨 > 用户关掉 AI 判断 > 没配转写 > 正常转写。
 * `disabled` 必须排在 `not_configured` 之前——用户关掉开关时，提示应是
 * 「把开关打开」而不是「去配置云端转写」。
 */
export function resolveAudioTranscriptionMode(input) {
    if (!input.hasAudio)
        return 'none';
    if (!input.visualJudge)
        return 'disabled';
    if (input.asrNotReadyReason)
        return 'not_configured';
    return 'transcribe';
}
/** 帧号显示：0 基序号 → `#0012`（台账来源帧号列同口径） */
export function formatFrameRef(frameIndex) {
    return `#${String(frameIndex + 1).padStart(4, '0')}`;
}
/** 是否文档画面行（kind 三态；不写 kind = 聊天消息行） */
function isDocLine(line) {
    return line.kind !== undefined;
}
/** 表格行有可渲染单元格（cells 全空退化为段落平铺） */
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
/**
 * 画面文字流分段渲染：聊天段沿用行清单口径逐字节不变；文档段开「文档画面」
 * 小节（时间码 + 代表帧 + 段内首个标题），heading 加粗、段落平铺、连续
 * tableRow 渲染 Markdown 表格。结构不可信的段落行尾标「（待核）」。
 */
function appendMergedLines(out, mergedLines) {
    let index = 0;
    while (index < mergedLines.length) {
        const line = mergedLines[index];
        if (!isDocLine(line)) {
            /**
             * 时间条走 `[时间]` 而不是 `[系统]`：它确实系统产生，但 `[系统]` 也铺
             * “您已添加对方为好友”这类真实提示，两者在台账里必须能分开。
             * 消息行本身不挂「不早于 X」——同一组消息上下会重复 60 遍同样的时刻，
             * 只会把正文顶出屏幕（口径见 06-SPEC 3.3）。
             */
            const prefix = line.timeLine ? '[时间]' : formatChatLinePrefix(line.side);
            out.push(`- [${formatTimecode(line.timeMs)}] ${formatFrameRef(line.frameIndex)}${prefix ? ` ${prefix}` : ''} ${line.text}`);
            index += 1;
            continue;
        }
        // 收集连续文档行（跨帧去重后同一份文档的行彼此相邻）
        const runStart = index;
        while (index < mergedLines.length && isDocLine(mergedLines[index]))
            index += 1;
        const run = mergedLines.slice(runStart, index);
        const heading = run.find((l) => l.kind === 'heading' && l.text.trim().length > 0);
        out.push('');
        out.push(`#### 文档画面｜${formatTimecode(run[0].timeMs)}｜代表帧 ${formatFrameRef(run[0].frameIndex)}${heading ? `：${heading.text.trim()}` : ''}`);
        out.push('');
        for (let r = 0; r < run.length; r += 1) {
            const docLine = run[r];
            if (docLine === heading)
                continue; // 已并进小节标题，不重复渲染
            if (docLine.kind === 'heading') {
                out.push(`**${docLine.text.trim()}**`);
                out.push('');
                continue;
            }
            if (docLine.kind === 'tableRow' && hasRenderableCells(docLine)) {
                const tableStart = r;
                while (r < run.length && run[r].kind === 'tableRow' && hasRenderableCells(run[r]))
                    r += 1;
                renderMarkdownTable(out, run.slice(tableStart, r));
                r -= 1; // 外层 for 再 +1
                continue;
            }
            out.push(`${docLine.text}${docLine.needsReview ? '（待核）' : ''}`);
            out.push('');
        }
    }
}
/**
 * 组装视频档案 Markdown（落案件知识库的正文）。
 *
 * 结构（CAP-8）：元数据 → 阅读口径 → 稳定屏清单（时间区间）→ 画面文字流（带帧号；
 * 聊天段行清单口径逐字节不变，文档画面按「文档画面」小节结构渲染）→ 音轨文字
 * （句级时间戳）→ 待核清单。
 * 两个文字清单各带时间戳、不做帧级精确对齐（对齐归 AI 整理按需，SPEC Constraints）。
 * 时间条/日期等界面行中未被识别成消息的按文本规则过滤（isNoiseLine），不进文字流；图标碎片与乱码字符
 * 仍原样保留，由下游 AI 整理阶段清洗——档案内显式写明口径。
 */
export function buildVideoArchiveMarkdown(input) {
    const stableCount = countStableScreens(input.groups);
    const lines = [];
    lines.push(`# 视频档案：${input.fileName}`);
    lines.push('');
    lines.push(input.privacyNotice ?? (input.audio.status === 'disabled'
        ? '> 本档案由 doc-worker 在本机拆解视频生成：本次没开 AI 判断，画面文字与音轨均未外发。'
        : '> 本档案由 doc-worker 在本机拆解视频生成：画面文字全程本机 OCR，未外发；音轨仅在已配置云端转写且检测到人声时送云端。'));
    lines.push('');
    lines.push('## 元数据');
    lines.push('');
    lines.push(`- 源文件：${input.fileName}（${(input.fileSizeBytes / (1024 * 1024)).toFixed(1)} MB）`);
    lines.push(`- 时长：${formatDuration(input.durationMs)}（${formatTimecode(input.durationMs)}）`);
    lines.push(`- 抽帧：${VIDEO_SAMPLE_FPS} fps → ${input.frameCount} 帧 / ${input.groups.length} 组（稳定屏 ${stableCount}；孤立单帧组 ${input.groups.length - stableCount}）`);
    lines.push(`- OCR：代表帧 ${input.ocrFrameCount} 张，失败 ${input.ocrFailureCount} 张`);
    const timeLineCount = input.mergedLines.filter((line) => line.timeLine).length;
    lines.push(`- 画面文字：${input.mergedLines.length} 行（消息级合并，仅在文字完全相同时去重）${
    // 不标注的话 80 行会被读成 80 条消息——220p 实测其中 18 行是时间条
    timeLineCount > 0 ? `，其中 [时间] ${timeLineCount} 行` : ''}`);
    if (input.gaps && input.gaps.length > 0) {
        // 未覆盖只报事实与建议，不报内部步骤（文案纪律：不出现帧/抽帧/识别引擎）
        lines.push(`- 未覆盖：${input.gaps.length} 段，共 ${formatDuration(totalGapMs(input.gaps))}。明细见「未覆盖与待补录」`);
    }
    if (input.conversationTitle) {
        // 措辞按产品原则中性化（2026-11-15 审查裁定）：「会话名」预设聊天场景，
        // 提取只依据顶部带位置 + 跨帧投票，改用纯几何事实描述
        lines.push(`- 顶部标题带文字（画面识别，可能有误）：${input.conversationTitle}`);
    }
    lines.push(`- 音轨：${input.audio.status === 'none'
        ? '无音轨'
        : input.audio.status === 'silent'
            ? '全程静音（未采集到声音，未送云端转写）'
            : input.audio.status === 'disabled'
                ? '未解析（本次没开 AI 判断）'
                : input.audio.status === 'not_configured'
                    ? (input.audio.provider === 'local-whisper' ? '未解析（本机转写尚未就绪）' : '未解析（未配置云端转写）')
                    : input.audio.status === 'error'
                        ? `转写失败（${input.audio.message}），需人工对照原视频`
                        : `${input.audio.segments.length} 句（${input.audio.provider === 'local-whisper' ? '本机转写' : '云端转写'}）`}`);
    lines.push('');
    lines.push('## 阅读口径（重要）');
    lines.push('');
    lines.push('- 画面文字流按时间顺序合并自全部帧组（含孤立单帧组）；跨屏重复只在文字完全相同时合并，仅个别字有差异的行会各自保留（宁可留重复，也不把不同内容并成一条）。');
    lines.push('- 微信在消息之间插入的时间/日期条（如「10月23日 14:58」）单独成行并标 [时间]，与系统事件（如「您已添加对方为好友」）的 [系统] 区分开。时间条只表示「这一组消息不早于这个时刻」，不是某条消息的发送时间：两条消息之间可能隔好几天，而微信不会再插一条时间条。仍会保留少量识别噪声：界面图标或缩略图内的大字碎片（如 1F / 01 / 02）、个别乱码字符。这些行不是视频内容，采用前必须清洗。');
    lines.push('- 帧号形如 #0012，对应首次产出该行文字的代表帧，可用于精确定位回看原视频；时间戳是该行文字最早出现画面段的起点（同一消息跨屏重复时，可能比帧号所指的代表帧早 1~2 秒）。');
    lines.push('- 行首方括号标记（[录屏者] / [对方] / [系统]）来自画面上的头像位置与气泡贴合方向（视觉模型只看图，身份由本地按固定顺序映射），不是从文字内容推断；没有标记的行表示无法判定（没有头像与气泡可依据、画面不是聊天界面、或这段画面未做视觉判读）。录屏者未必是委托方本人；「对方」侧可能有多名成员，本期不区分昵称。[时间] 不属于身份标记，它是画面上的时间条本身，见上一条。');
    // 文档段口径只在确有文档行时追加：纯聊天档案逐字节不变
    if (input.mergedLines.some((line) => isDocLine(line))) {
        lines.push('- 文档画面段：整屏文档版面（判决书、银行流水、通知书等）按画面结构整理——小节标题「：」后的文字为文档标题、加粗行为其余标题、平铺行为段落、`| a | b |` 行为画面表格的行列化。单元格文字一律来自本机 OCR，视觉模型只供结构与对齐锚点；画面过糊的帧不整理结构，只保留纯文字行。');
    }
    lines.push('');
    lines.push('## 一、稳定屏清单（画面文字主干）');
    lines.push('');
    if (input.stableScreens.length === 0) {
        lines.push('（未筛出稳定屏，画面文字见下文文字流）');
    }
    else {
        for (const screen of input.stableScreens) {
            lines.push(`### 稳定屏 ${screen.ordinal}｜${formatTimecode(screen.startMs)}–${formatTimecode(screen.endMs)}｜代表帧 ${formatFrameRef(screen.representativeFrameIndex)}`);
            lines.push('');
            if (screen.lines.length === 0) {
                lines.push('（该屏没有可留存的文字：非会话界面，或未识别出文字）');
            }
            else {
                for (let index = 0; index < screen.lines.length; index += 1) {
                    const meta = screen.lineMetas?.[index];
                    // 文档画面行按可检索形态渲染（与索引正文同口径）；无 kind 行旧行为逐字节不变
                    if (meta?.timeLine) {
                        // 与文字流同口径：时间条必须一眼能认出来，不能混在 [系统] 里
                        lines.push(`- [时间] ${screen.lines[index]}`);
                        continue;
                    }
                    if (meta?.kind === 'heading') {
                        lines.push(`- 【标题】${screen.lines[index]}`);
                        continue;
                    }
                    if (meta?.kind === 'tableRow' && meta.cells && meta.cells.some((c) => c.length > 0)) {
                        lines.push(`- | ${meta.cells.join(' | ')} |`);
                        continue;
                    }
                    const prefix = formatChatLinePrefix(meta?.side);
                    lines.push(`- ${prefix ? `${prefix} ` : ''}${screen.lines[index]}`);
                }
            }
            lines.push('');
        }
    }
    lines.push('## 二、画面文字流（按时间顺序，含来源帧号）');
    lines.push('');
    if (input.mergedLines.length === 0) {
        lines.push('（未识别出画面文字）');
    }
    else {
        appendMergedLines(lines, input.mergedLines);
    }
    lines.push('');
    lines.push('## 三、音轨文字（句级时间戳）');
    lines.push('');
    if (input.audio.status === 'none') {
        lines.push('无音轨（该视频没有声音，画面文字为唯一信息来源）。');
    }
    else if (input.audio.status === 'silent') {
        lines.push('音轨全程静音（未采集到系统声音或麦克风声音）。画面文字为唯一信息来源，无需对照音轨。');
    }
    else if (input.audio.status === 'disabled') {
        lines.push('本次没开 AI 判断（画面判读与语音转写都未调用）：画面文字仍在本机识别，音轨未送云端，语音内容未解析。如需语音内容，把 AI 判断打开后重新拖入视频即可。');
    }
    else if (input.audio.status === 'not_configured') {
        lines.push(input.audio.provider === 'local-whisper' ? `本机语音转写尚未就绪（${input.audio.message}）。画面成果已保留；修复本机环境后可重试。` : `未配置云端转写（${input.audio.message}），本次只解析了画面文字，音轨未送云端。如需转写语音，配置后重新拖入视频即可。`);
    }
    else if (input.audio.status === 'error') {
        lines.push(`音轨转写失败：${input.audio.message}。此处需人工对照原视频。`);
    }
    else if (input.audio.segments.length === 0) {
        lines.push('音轨未识别到语音内容（可能为环境声或静音）。');
    }
    else {
        for (const segment of input.audio.segments) {
            const speaker = segment.speaker !== undefined && segment.speaker !== '' ? `说话人${segment.speaker}：` : '';
            lines.push(`- [${formatTimecode(segment.startMs)}–${formatTimecode(segment.endMs)}] ${speaker}${segment.text}`);
        }
    }
    lines.push('');
    lines.push('## 四、待核清单');
    lines.push('');
    const pending = [];
    if (input.ocrFailureCount > 0) {
        pending.push(`${input.ocrFailureCount} 张代表帧 OCR 失败，对应时间段的画面文字缺失。`);
    }
    if (input.audio.status === 'error') {
        pending.push('音轨转写失败，说话内容缺失。');
    }
    if (input.mergedLines.length === 0 && input.audio.status !== 'transcribed') {
        pending.push('整段视频未提取到任何文字，需人工回看。');
    }
    // 结构不可信的行逐条列出原文：表格行渲染只展示行列化单元格（可能有置空格），
    // 原文必须可回读，否则「任何一级不丢字」在档案层面破口
    const reviewLines = input.mergedLines.filter((line) => line.needsReview === true);
    if (reviewLines.length > 0) {
        pending.push(`${reviewLines.length} 行画面文字结构不可信（块级兜底或表格落格退化），原文如下，采用前需对照原画面：`);
        for (const line of reviewLines) {
            pending.push(`[${formatTimecode(line.timeMs)}] ${line.text}`);
        }
    }
    if (pending.length === 0) {
        lines.push('（无）');
    }
    else {
        for (const item of pending)
            lines.push(`- ${item}`);
    }
    lines.push('');
    // 未覆盖表与台账同源：两边都来自同一次投影（AD-7），这里只负责渲染。
    // 没有缺口时整节省略——空表比“（无）”更容易被误认为是真的没漏。
    if (input.gaps && input.gaps.length > 0) {
        lines.push('## 五、未覆盖与待补录');
        lines.push('');
        lines.push('下面这些时间段没有读到完整内容。列出来不是免责，是让你知道该回看哪里：对照原视频补录后，台账才是完整的。');
        lines.push('');
        for (const gap of input.gaps) {
            const span = `${formatTimecode(gap.startMs)}–${formatTimecode(gap.endMs)}`;
            const scale = gap.count && gap.count > 1 ? `（连续 ${gap.count} 屏画面）` : '';
            lines.push(`- [${span}] ${describeCoverageGap(gap)}${scale}`);
        }
        lines.push('');
    }
    return lines.join('\n');
}
/** 缺口原因 → 用户能看懂的一句话（实现词一律不出现） */
function describeCoverageGap(gap) {
    const head = gap.reason === 'blind_jump'
        ? '画面在这里跳转，中间的内容可能没读到'
        : gap.reason === 'fullscreen_viewer'
            ? '画面被全屏查看器遮住，会话内容看不到'
            : gap.reason === 'ocr_failed'
                ? '这几屏没有读出文字'
                : gap.reason === 'blur_guard'
                    ? '画面过糊，只读出了文字、没有说话人方向'
                    : gap.reason === 'vlm_budget'
                        ? '这段只读出了文字、没有说话人方向'
                        : gap.reason === 'vlm_disabled'
                            ? '没开 AI 判断，这段没有说话人方向'
                            : '这段画面没有识别出文字';
    return gap.detail ? `${head}（${gap.detail}）` : head;
}
// ==================== 台账投影（AD-7：台账与未覆盖表同源） ====================
/**
 * 行/统计/投影的类型定义已迁到 `shared/ledgerProjection.shared.ts`（文件头有 re-export）。
 * 这里只留投射本身：排序与计数口径不变，Story 2.2 只多带一个「消息类型」。
 */
/**
 * 消息脊 → 台账视图（AD-7）。**台账与未覆盖表只有这一个投射入口。**
 *
 * `gaps` 必须已过 `mergeCoverageGaps()`（AD-4 的唯合并入口），本函数不再合并，
 * 也不做任何二次过滤、补行或重新排序——消费侧（页面 / 导出）同理。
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
        // 只是透传消息形态；不写 = 旧投影，消费侧按占位文本反推
        ...(line.messageType ? { messageType: line.messageType } : {})
    }));
    const accounted = new Set();
    for (const row of rows)
        accounted.add(row.frameIndex);
    for (const gap of gaps) {
        if (gap.frameIndex !== undefined)
            accounted.add(gap.frameIndex);
    }
    const silentFrames = input.frameIndexes
        ? input.frameIndexes.filter((index) => !accounted.has(index)).length
        : 0;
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
// ==================== 档案落盘路径（CAP-8） ====================
/**
 * 档案目录名（案件根下）。
 * 不用 dot 前缀：档案本身就是案件材料，必须被扫描收录与检索；
 * 同时本模块会显式建文档行 + 唤醒调度，不依赖扫描器发现。
 */
export const VIDEO_ARCHIVE_DIR = '视频档案';
/** 文件名主体长度上限（Windows 路径总长有限，中文占 3 字节） */
const ARCHIVE_BASE_MAX_LENGTH = 60;
/**
 * 视频文件名 → 档案文件名主体：去扩展名、换掉 Windows 非法字符、压空白、限长。
 * 例：`微信聊天记录 2026-11-14.mp4` → `微信聊天记录 2026-11-14`
 */
export function sanitizeArchiveFileBase(fileName) {
    const dot = fileName.lastIndexOf('.');
    const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
    // Windows 文件名不允许 <>:"/\\|?* 与控制字符（\u0000-\u001f）；控制字符正是要剔除的对象，
    // 不属于误用，因此对 no-control-regex 单独豁免。
    // eslint-disable-next-line no-control-regex
    const unsafeChars = /[<>:"/\\|?*\u0000-\u001f]/g;
    const cleaned = stem
        .replace(unsafeChars, '_')
        .replace(/\s+/g, ' ')
        .replace(/^[\s.]+/, '')
        .slice(0, ARCHIVE_BASE_MAX_LENGTH)
        .replace(/[\s.]+$/, '');
    return cleaned || '视频档案';
}
/**
 * 档案相对案件根的路径（POSIX 分隔符，与知识库 sourceFilePath 口径一致）。
 * 带秒级时间戳：同一视频反复拆解不互相覆盖，旧档案可逐份追溯。
 */
export function buildVideoArchiveRelativePath(fileName, at) {
    const stamp = `${at.getFullYear()}${pad2(at.getMonth() + 1)}${pad2(at.getDate())}` +
        `-${pad2(at.getHours())}${pad2(at.getMinutes())}${pad2(at.getSeconds())}`;
    return `${VIDEO_ARCHIVE_DIR}/${sanitizeArchiveFileBase(fileName)}-${stamp}.md`;
}
