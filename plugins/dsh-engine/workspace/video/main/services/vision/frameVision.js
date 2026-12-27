/**
 * 帧级 VLM 调用：一屏截图 → `scene_type`（chat / document / other）三态路由 + 按型结构，
 * 并顺带问出「这张图在说什么」与「有没有印章/手写/签名/图表」（semantic / presence）。
 * 见 `_bmad-output/specs/spec-图片摄取与视觉语义/`。
 *
 * 硬约束（沿消息级管线先例，V0 已验证）：
 * - 不喂 OCR 行清单：模型只看图，任务保持「看图整理结构」这一件事。
 * - chat：只报 avatar / align / bubble 视觉事实，不报方向，身份由 chatMessages 本地映射。
 * - document：只报版面块骨架（kind / text 锚点 / box 千分比 / rows）；text 只当对齐锚点，
 *   产品侧文字一律由 OCR 供给——糊帧喂 VLM 会整表编造（rs220/l3 实证，eval-report §7）。
 * - semantic / presence 只是附加层：不带任何恢复的印文与手写文字，图表只做定性描述。
 * - 输出严格 JSON；解析失败一律 `ok: false`，由上层走退化链，绝不猜。
 * - 归一逻辑在 `frameSceneParse.shared.ts`（纯函数，可 `node --test` 直测）。
 */
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { createCanvas, loadImage } from '../../../canvas.js';
import { HumanMessage, SystemMessage } from '../../../adapters.js';
import { createSanitizedLlm, getEnabledLlmConfig } from '../../ai/llm.js';
import { normalizeFrameSceneOutput } from './frameSceneParse.shared.js';
import { FRAME_SCENE_SYSTEM_PROMPT } from './frameScenePrompt.shared.js';
import { resolveVlmResizeTarget } from './frameResize.shared.js';
import { evaluateVisionGate } from './visionGate.shared.js';
// 提示词单源在 frameScenePrompt.shared.ts（纯内核，探针与单测可直载）；
// 这里保留同名转出，既有导入路径不变。
export { FRAME_SCENE_SYSTEM_PROMPT, FRAME_SCENE_VIDEO_PROMPT } from './frameScenePrompt.shared.js';
/** 单帧解析预算：超时即放弃该帧（整段任务不因一帧卡住） */
const FRAME_VISION_TIMEOUT_MS = 60_000;
/** 帧文件上限：base64 膨胀 4/3，12MB 文件约 16MB 请求体，超过大概率被端点拒 */
const MAX_FRAME_FILE_BYTES = 12 * 1024 * 1024;
/**
 * 已被端点拒绝图片的模型名：记住后同进程内不再尝试。
 * 换模型（settings 里改启用项）会自动失效。
 */
import {videoContext} from '../../../context.js';
/**
 * 调用前先问一句能不能调：不能就用退化路径（文字全留、方向留 null）。
 * 判定本体在 `visionGate.shared.ts`（纯函数可直测）；这里只做取值转发。
 */
export function checkFrameChatParseAvailable() {
    const config=getEnabledLlmConfig();
    const {capabilities,visionKey}=videoContext();
    return evaluateVisionGate(config,capabilities?.get(visionKey)==='rejected'?config?.modelName:null);
}
/**
 * 判定「端点拒绝图片」：与 AI 助手同口径——API 的拒绝才是最终真相，
 * `supportsMultimodal` 标记可能不准。
 */
function isVisionRejection(err) {
    const message = err instanceof Error ? err.message : String(err);
    return (/vision|image|multimodal|image_url/iu.test(message) &&
        /(400|422|not support|unsupported|invalid)/iu.test(message));
}
function mimeOf(framePath) {
    const ext = extname(framePath).toLowerCase();
    // 与 IMAGE_OCR_EXTENSIONS 同口径：jpg/jpeg 之外还有 png/gif/bmp/webp，未知扩展名兜底 jpeg
    if (ext === '.png')
        return 'image/png';
    if (ext === '.webp')
        return 'image/webp';
    if (ext === '.gif')
        return 'image/gif';
    if (ext === '.bmp')
        return 'image/bmp';
    return 'image/jpeg';
}
/**
 * 送 VLM 前把副本缩到 maxWidth 宽（只缩不放，JPEG q90），省 image_tokens。
 * 只动送模型的副本：磁盘原帧不动，OCR/定位/回看仍吃原图。
 * 缩放失败回退原图：省钱优化不该把一帧判死（与读文件失败不同，这里无退化链可走）。
 * 宽度取值与判停证据见 frameResize.shared.ts 头注（probe-resize A/B）。
 * 注意三个 @napi-rs/canvas 实测坑（探针验证，详见 probe-resize）：
 * 1. JPEG quality 是 0~100 制（不是 0~1）：传 0.9 会被钉在最低质量把图压成糊帧，
 *    模型会整表编造（rs220 教训重演）。
 * 2. drawImage 默认 imageSmoothingQuality='low'：抹糊表格小字；必须显式设 high。
 * 3. 即便 high，一次性双线性降采样仍误读表格（640 宽实测编造 5 格，sharp 同宽零编造）；
 *    逐步减半插值链修复（640 宽零编造），与探针 canvas-halving 臂逐字同款。
 */
async function downscaleForVlm(bytes, maxWidth) {
    try {
        const image = await loadImage(bytes);
        const target = resolveVlmResizeTarget(image.width, image.height, maxWidth);
        if (!target)
            return { bytes, mime: null };
        const draw = (src, w, h) => {
            const c = createCanvas(w, h);
            const ctx = c.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(src, 0, 0, w, h);
            return c;
        };
        let cur = image;
        let cw = image.width;
        let ch = image.height;
        while (cw / 2 >= target.width) {
            cw = Math.round(cw / 2);
            ch = Math.round(ch / 2);
            cur = draw(cur, cw, ch);
        }
        const out = draw(cur, target.width, target.height);
        return { bytes: out.toBuffer('image/jpeg', 90), mime: 'image/jpeg' };
    }
    catch {
        return { bytes, mime: null };
    }
}
/** 从模型输出里抠出 JSON：容忍代码块围栏与前后解释文字 */
function extractJsonObject(text) {
    const trimmed = text.trim();
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start < 0 || end <= start)
        return null;
    try {
        return JSON.parse(trimmed.slice(start, end + 1));
    }
    catch {
        return null;
    }
}
function textOfResponse(content) {
    if (typeof content === 'string')
        return content;
    if (Array.isArray(content)) {
        const parts = [];
        for (const block of content) {
            if (block && typeof block === 'object') {
                const b = block;
                if (b.type === 'text' && typeof b.text === 'string')
                    parts.push(b.text);
            }
        }
        return parts.join('');
    }
    return '';
}
/**
 * 清晰度守卫抽在 `frameOcrGuard.shared.ts`（纯函数，脱离 LLM 依赖链可被 node --test
 * 直测）；这里保留同名转出，服务层与测试的既有导入路径不变。
 */
export { FRAME_OCR_GUARD_THRESHOLD, isFrameBelowOcrConfidence } from './frameOcrGuard.shared.js';
/**
 * 解析单帧：返回场景类型与按型结构（视觉事实，无身份）。
 * 失败不抛错——上层据此走退化链（文字全留、结构放弃）。
 */
async function loadFrameDataUrl(framePath, options) {
    let bytes;
    try {
        bytes = await readFile(framePath);
    }
    catch (err) {
        // fs 读取失败同样不抛错：OCR 刚成功读过同一文件时这里极少发生，
        // 但一旦抛出会沿并发池击穿 digestVideo 的外层 catch，把整段拆解判成失败
        if (options.signal?.aborted)
            return { ok: false, reason: '任务已取消' };
        return { ok: false, reason: err instanceof Error ? err.message : '帧文件读取失败' };
    }
    if (bytes.length === 0)
        return { ok: false, reason: '帧文件为空' };
    if (bytes.length > MAX_FRAME_FILE_BYTES)
        return { ok: false, reason: '帧文件过大' };
    let payload = bytes;
    let mime = mimeOf(framePath);
    if (options.maxWidth) {
        const scaled = await downscaleForVlm(bytes, options.maxWidth);
        payload = scaled.bytes;
        if (scaled.mime)
            mime = scaled.mime;
    }
    if (options.signal?.aborted)
        return { ok: false, reason: '任务已取消' };
    return { ok: true, dataUrl: `data:${mime};base64,${payload.toString('base64')}` };
}
function classifyVisionError(err, options, controller) {
    if (options.signal?.aborted)
        return { ok: false, reason: '任务已取消' };
    if (controller.signal.aborted)
        return { ok: false, reason: '单帧解析超时' };
    if (isVisionRejection(err)) {
        const { capabilities, visionKey } = videoContext();
        capabilities?.set(visionKey, 'rejected');
        return { ok: false, reason: '当前模型不接受图片输入', unavailable: true };
    }
    return { ok: false, reason: err instanceof Error ? err.message : '模型调用失败' };
}
export async function parseFrameChatFile(framePath, options = {}) {
    const available = checkFrameChatParseAvailable();
    if (!available.ok)
        return { ok: false, reason: available.reason ?? '模型不可用', unavailable: true };
    if (options.signal?.aborted)
        return { ok: false, reason: '任务已取消' };
    const loaded = await loadFrameDataUrl(framePath, options);
    if (!loaded.ok)
        return loaded;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? FRAME_VISION_TIMEOUT_MS);
    const forwardAbort = () => controller.abort();
    options.signal?.addEventListener('abort', forwardAbort, { once: true });
    try {
        // temperature=0：结构化抽取要可复现。createSanitizedLlm 不接受该参数，
        // 每次调用都是新实例，在这里设一次不影响其他链路。
        // thinking 由调用方随任务定格传入：不传时跟随模型默认（判读层长期现状是开思考）。
        const llm = createSanitizedLlm(options.thinking ? { thinking: options.thinking } : {});
        llm.temperature = 0;
        const response = await llm.invoke([
            new SystemMessage(options.systemPrompt ?? FRAME_SCENE_SYSTEM_PROMPT),
            new HumanMessage({
                content: [
                    { type: 'text', text: '这是截图，按系统提示整理输出 JSON。' },
                    { type: 'image_url', image_url: { url: loaded.dataUrl } }
                ]
            })
        ], { signal: controller.signal });
        controller.signal.throwIfAborted();
        return normalizeFrameSceneOutput(extractJsonObject(textOfResponse(response.content)));
    }
    catch (err) {
        return classifyVisionError(err, options, controller);
    }
    finally {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', forwardAbort);
    }
}
/**
 * 视觉判读提示词 / 解析口径的版本号。
 *
 * 只用一个显式整数，**不**去 hash 提示词全文：改一个错字不该作废整份断点续跑缓存。
 * 改了提示词或 `normalizeFrameSceneOutput` 的归一规则（会改变对同一帧的判读结果）时必须 +1，
 * 旧缓存里的结构化段会自动失效并重判（文本段不受影响，见 videoDigestCache.shared.ts）。
 *
 * v2：视频链路改用精简版 FRAME_SCENE_VIDEO_PROMPT（删 scene/evidence/semantic/presence
 * 四个视频不消费的产出要求，省输出 token）；图片摄取仍用全量版，逐字未动。
 * 本版本只参与视频缓存指纹（resolveVlmFingerprint），图片链路无缓存不受牵连。
 * 送 VLM 前的降分辨率不占本版本号：它由指纹的 r 分量（VIDEO_VLM_MAX_WIDTH）独立失效，
 * 改宽度不该与改提示词互相牵连。
 */
export const FRAME_VISION_PROMPT_VERSION = 2;
