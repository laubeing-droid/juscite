/** scene 截断长度：只用于人读的上下文，不参与判定 */
const MAX_SCENE_CHARS = 200;
/** 单帧最多接受的消息条数（防模型输出失控的长列表） */
const MAX_MESSAGES_PER_FRAME = 200;
/** 单帧最多接受的文档块条数（同 messages 截断口径，防模型输出失控） */
const MAX_DOC_BLOCKS_PER_FRAME = 100;
/** 表格块行/列上限：同截断口径 */
const MAX_DOC_TABLE_ROWS = 200;
const MAX_DOC_TABLE_COLS = 20;
/**
 * 语义说明截断长度（200 字）：这是硬上限，防模型输出失控；prompt 里的「不超过 100 字」
 * 是软要求。两者不矛盾：超长说明只会稀释检索信号，故截断而不是拒绝。
 */
const MAX_SEMANTIC_CHARS = 200;
const AVATARS = new Set(['left', 'right', 'none']);
const ALIGNS = new Set(['left', 'right', 'center', 'full']);
const BUBBLES = new Set(['green', 'white', 'gray', 'other', 'none']);
const DOC_KINDS = new Set(['heading', 'paragraph', 'table']);
const SCENE_TYPES = new Set(['chat', 'document', 'other']);
function pickWhitelisted(value, allowed) {
    return typeof value === 'string' && allowed.has(value) ? value : undefined;
}
/** 白名单归一：模型多写的字段一律丢弃，枚举值不在表内一律退回 undefined */
function toVlmMessage(raw) {
    if (!raw || typeof raw !== 'object')
        return null;
    const m = raw;
    const text = typeof m.text === 'string' ? m.text.trim() : null;
    const avatar = pickWhitelisted(m.avatar, AVATARS);
    const align = pickWhitelisted(m.align, ALIGNS);
    const bubble = pickWhitelisted(m.bubble, BUBBLES);
    if (avatar === undefined && align === undefined && bubble === undefined && !text)
        return null;
    return {
        ...(avatar ? { avatar } : {}),
        ...(align ? { align } : {}),
        ...(bubble ? { bubble } : {}),
        ...(typeof m.type === 'string' ? { type: m.type.trim().toLowerCase() } : {}),
        text: text && text.length > 0 ? text : null
    };
}
/** box 千分比归一：夹取 0~1000 并保证 x1<x2、y1<y2；非 4 数值数组返回 null */
function toBoxPair(raw) {
    if (!Array.isArray(raw) || raw.length !== 4)
        return null;
    const nums = raw.map((v) => (typeof v === 'number' ? v : Number(v)));
    if (nums.some((v) => !Number.isFinite(v)))
        return null;
    const clamp = (v) => Math.min(1000, Math.max(0, v));
    return [
        clamp(Math.min(nums[0], nums[2])),
        clamp(Math.min(nums[1], nums[3])),
        clamp(Math.max(nums[0], nums[2])),
        clamp(Math.max(nums[1], nums[3]))
    ];
}
/** rows 字符串矩阵归一：单元格一律转字符串，超限截断；空矩阵返回 null */
function toDocRows(raw) {
    if (!Array.isArray(raw))
        return null;
    const rows = [];
    for (const row of raw.slice(0, MAX_DOC_TABLE_ROWS)) {
        if (!Array.isArray(row))
            continue;
        rows.push(row.slice(0, MAX_DOC_TABLE_COLS).map((cell) => (typeof cell === 'string' ? cell.trim() : '')));
    }
    return rows.length > 0 ? rows : null;
}
/** 白名单归一文档块：kind 不在枚举内整块丢弃；text/box/rows 三者全缺也丢弃 */
function toDocBlock(raw) {
    if (!raw || typeof raw !== 'object')
        return null;
    const b = raw;
    const kind = pickWhitelisted(b.kind, DOC_KINDS);
    if (!kind)
        return null;
    const text = typeof b.text === 'string' && b.text.trim().length > 0 ? b.text.trim() : null;
    const box = toBoxPair(b.box);
    const rows = kind === 'table' ? toDocRows(b.rows) : undefined;
    if (!text && !box && !rows)
        return null;
    return { kind, text, box, ...(rows ? { rows } : {}) };
}
/**
 * 语义说明归一：非字符串或空白 = 没给；超长截断。
 * 不做任何「补一句」的兜底——没给就不产块，比编一句更安全。
 */
function toSemantic(raw) {
    if (typeof raw !== 'string')
        return undefined;
    const text = raw.trim();
    if (text.length === 0)
        return undefined;
    // 按码点截断（不按 UTF-16 码元）：emoji/生僻字落在边界上时不会劈出一个半字符进索引
    return Array.from(text).slice(0, MAX_SEMANTIC_CHARS).join('');
}
/**
 * 存在性归一：只认布尔 true，`"true"` / `1` / `"yes"` 一律 false（不做真值推断）。
 * 整体不是对象 = 未报（undefined）；是对象但全 false 也返回四 false 对象，
 * 由投影层按「无命中」处理。
 */
function toPresence(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return undefined;
    const p = raw;
    return {
        handwriting: p.handwriting === true,
        seal: p.seal === true,
        signature: p.signature === true,
        chart: p.chart === true
    };
}
/**
 * 归一模型输出：非法 JSON / 缺 scene_type / chat 无消息都返回 `ok: false`，不猜。
 * `semantic` / `presence` 缺失或畸形不降级判型结果——它们只是附加层，
 * 判型本身成立就照样 `ok: true`（缺什么就不产什么块）。
 */
export function normalizeFrameSceneOutput(raw) {
    if (!raw || typeof raw !== 'object')
        return { ok: false, reason: '模型输出不是 JSON 对象' };
    const obj = raw;
    const sceneType = pickWhitelisted(obj.scene_type, SCENE_TYPES);
    if (!sceneType)
        return { ok: false, reason: '模型输出缺少合法的 scene_type' };
    const scene = typeof obj.scene === 'string' ? obj.scene.trim().slice(0, MAX_SCENE_CHARS) : '';
    const semantic = toSemantic(obj.semantic);
    const presence = toPresence(obj.presence);
    const extras = {
        ...(semantic ? { semantic } : {}),
        ...(presence ? { presence } : {})
    };
    if (sceneType === 'document') {
        const docBlocks = [];
        if (Array.isArray(obj.blocks)) {
            for (const item of obj.blocks.slice(0, MAX_DOC_BLOCKS_PER_FRAME)) {
                const block = toDocBlock(item);
                if (block)
                    docBlocks.push(block);
            }
        }
        return { ok: true, sceneType, scene, messages: [], docBlocks, ...extras };
    }
    if (sceneType === 'other') {
        return { ok: true, sceneType, scene, messages: [], docBlocks: [], ...extras };
    }
    if (!Array.isArray(obj.messages))
        return { ok: false, reason: '模型输出缺少 messages 数组' };
    const messages = [];
    for (const item of obj.messages.slice(0, MAX_MESSAGES_PER_FRAME)) {
        const message = toVlmMessage(item);
        if (message)
            messages.push(message);
    }
    // scene_type=chat 却一条消息都没有：按非会话处理，不制造空屏（沿用旧口径）
    if (messages.length === 0) {
        return { ok: true, sceneType: 'other', scene, messages: [], docBlocks: [], ...extras };
    }
    return { ok: true, sceneType, scene, messages, docBlocks: [], ...extras };
}
