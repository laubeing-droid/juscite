/**
 * 讯飞 LFASR（录音转写）provider 客户端（spec-音频转写云端ASR · 厂商 A）。
 *
 * 形态：REST 分片上传 + 轮询（本地无公网回调端点，默认轮询）。
 * 协议按官方 lf-async-transcription demo 回填：
 *   1) POST {host}/upload?appId          —— 创建订单 + 首片（multipart: param + fileblock）
 *   2) POST {host}/upload?appId&orderId&fileBlockId=n —— 后续分片（失败逐片重传）
 *   3) PUT  {host}/order?appId&orderId&function=update —— 全片就绪后提交转写任务
 *   4) GET  {host}/order?appId&orderId    —— 轮询任务状态（BEGIN/WAIT=排队，LAUNCH=转写中，SUCCESS/FAILED 终态）
 *   5) GET  {host}/result?appId&orderId&resultId=orderId —— 拉取归一化前原始结果 JSON
 * 鉴权：除 appId 外的全部出站 URL 以 APISecret 做 HMAC-SHA256(url) → base64 → urlencode 作 signature 参数。
 *
 * 红线落点：
 * - 说话人分离始终开启：param.role_num=0（自动识别并分离），不提供开关；
 * - 出站最小化：不携带用户原始文件名（可能含当事人/案号），统一以 audio{ext} 出站；
 * - HTTP 全经注入的 fetchImpl（单测 mock，零真实调用）。
 *
 * 本模块不 import electron，可被 node --test 直测；组装根见 transcriptionService.ts。
 */
import { createHmac } from 'node:crypto';
import { PROVIDER_LIMITS, TRANSCRIPTION_PROVIDER_LABELS, TranscriptionError, sleepAbortable, toNetworkError } from './transcriptionProvider.shared.js';
const PROVIDER_ID = 'xfyun-lfasr';
/** 官方 LFASR 服务域（demo 口径；接入实测复核项） */
export const XFYUN_LFASR_DEFAULT_HOST = 'https://dubhz-istorage-lfasr.iflyos.cn';
/** 分片大小（官方 demo 5MB；接入实测复核项） */
export const XFYUN_LFASR_BLOCK_BYTES = 5 * 1024 * 1024;
export const XFYUN_LFASR_DEFAULT_CONFIG = {
    host: XFYUN_LFASR_DEFAULT_HOST,
    blockBytes: XFYUN_LFASR_BLOCK_BYTES,
    pollIntervalMs: 5_000,
    // 客户端等待预算：官方有效任务 SLA ≤12h，桌面端 30 分钟未终态即 timeout（费用已产生的任务落袋语义由缓存侧承接）
    pollTimeoutMs: 30 * 60 * 1000,
    maxBlockRetries: 3
};
/** 出站 URL 签名：HMAC-SHA256(url)@APISecret → base64 → urlencode 追加 signature 参数 */
export function signXfyunUrl(url, apiSecret) {
    const digest = createHmac('sha256', apiSecret).update(url, 'utf8').digest('base64');
    const separator = url.includes('?') ? '&' : '?';
    return `${url}${separator}signature=${encodeURIComponent(digest)}`;
}
function assertNotAborted(signal) {
    if (signal.aborted) {
        throw new TranscriptionError('failed', '转写已取消', 'aborted');
    }
}
function readStringField(obj, key) {
    if (typeof obj !== 'object' || obj === null)
        return undefined;
    const v = obj[key];
    return typeof v === 'string' ? v : undefined;
}
/** 业务码判定：code '000000'/0 为成功；失败信息优先取 desc/eMsg/message */
function ensureXfyunOk(json, failPrefix) {
    const code = readStringField(json, 'code');
    const codeNum = typeof json === 'object' && json !== null ? json.code : undefined;
    const ok = code === '000000' || codeNum === 0 || code === undefined;
    if (!ok) {
        const detail = readStringField(json, 'desc') ??
            readStringField(json, 'eMsg') ??
            readStringField(json, 'message') ??
            `code=${code}`;
        throw new TranscriptionError('failed', `${failPrefix}：${detail}`);
    }
}
async function asJson(response, failPrefix) {
    const raw = await response.text();
    if (response.status === 401 || response.status === 403) {
        throw new TranscriptionError('failed', '凭证已失效，请重新配置', 'credential_invalid');
    }
    if (response.status < 200 || response.status >= 300) {
        throw new TranscriptionError('failed', `${failPrefix}（HTTP ${response.status}）`);
    }
    try {
        return JSON.parse(raw);
    }
    catch {
        throw new TranscriptionError('failed', `${failPrefix}（响应不是有效 JSON）`);
    }
}
/**
 * 结果归一化：官方段落结构逐段防御解析——
 * 文本优先 paragraph.text，缺失时拼接词级结构（lms[].cms[].wp_s/wp_t 或 word）；
 * 说话人 rm_id（分离开启时有值）；时间戳 start/end（毫秒）。
 * 结构细节为接入实测复核项，解析器保持宽松不因单段异常整体失败。
 */
export function normalizeXfyunResult(json, orderId) {
    const root = (json ?? {});
    const content = (root.content ?? root);
    const paragraphsRaw = Array.isArray(content.paragraph) ? content.paragraph : [];
    const segments = [];
    const texts = [];
    for (const item of paragraphsRaw) {
        if (typeof item !== 'object' || item === null)
            continue;
        const p = item;
        let text = typeof p.text === 'string' ? p.text : typeof p.slt === 'string' ? p.slt : '';
        if (!text && Array.isArray(p.lms)) {
            const words = [];
            for (const lm of p.lms) {
                const cms = Array.isArray(lm?.cms)
                    ? lm.cms
                    : [];
                for (const cm of cms) {
                    const w = cm;
                    const word = typeof w.wp_s === 'string'
                        ? w.wp_s
                        : typeof w.word === 'string'
                            ? w.word
                            : typeof w.w === 'string'
                                ? w.w
                                : '';
                    if (word)
                        words.push(word);
                }
            }
            text = words.join('');
        }
        if (!text)
            continue;
        const startMs = Number(p.start ?? p.sta ?? 0) || 0;
        const endMs = Number(p.end ?? p.en ?? startMs) || startMs;
        const speakerRaw = p.rm_id ?? p.spk;
        const segment = {
            startMs,
            endMs,
            text
        };
        if (typeof speakerRaw === 'number' || typeof speakerRaw === 'string') {
            segment.speaker = speakerRaw;
        }
        const conf = Number(p.confidence ?? p.cr ?? NaN);
        if (Number.isFinite(conf))
            segment.confidence = conf;
        segments.push(segment);
        texts.push(text);
    }
    const fullText = texts.join('\n');
    return {
        provider: PROVIDER_ID,
        fullText,
        language: readStringField(content, 'language') ?? 'zh',
        segments,
        rawRef: orderId
    };
}
/** 订单状态解析（官方 BEGIN/WAIT/LAUNCH/SUCCESS/FAILED/CANCEL；未知非终态按排队处理） */
export function parseXfyunOrderState(json) {
    const root = (json ?? {});
    const content = (root.content ?? root);
    const orderInfo = (content.orderInfo ?? {});
    const raw = String((typeof content.state === 'string' ? content.state : undefined) ??
        (typeof root.state === 'string' ? root.state : undefined) ??
        (typeof orderInfo.state === 'string' ? orderInfo.state : undefined) ??
        'WAIT').toUpperCase();
    if (raw === 'SUCCESS')
        return { state: 'success' };
    if (raw === 'FAILED' || raw === 'CANCEL' || raw === 'CANCELLED') {
        const message = readStringField(content, 'errMsg') ??
            readStringField(orderInfo, 'failType') ??
            readStringField(root, 'message') ??
            `厂商任务未成功（state=${raw}）`;
        return { state: 'failed', message };
    }
    if (raw === 'LAUNCH' || raw === 'RUNNING' || raw === 'PROCESS')
        return { state: 'transcribing' };
    return { state: 'queued' };
}
/** 分片切块（纯函数，直测）：size/blockBytes 上取整，空文件单块 */
export function splitBlocks(totalBytes, blockBytes) {
    if (totalBytes <= 0)
        return 1;
    return Math.max(1, Math.ceil(totalBytes / blockBytes));
}
export function createXfyunLfasrProvider(deps) {
    const config = { ...XFYUN_LFASR_DEFAULT_CONFIG, ...deps.config };
    async function fetchSigned(urlWithoutSignature, apiSecret, init) {
        const signed = signXfyunUrl(urlWithoutSignature, apiSecret);
        try {
            return await deps.fetchImpl(signed, { redirect: 'manual', ...init });
        }
        catch (err) {
            if (err instanceof TranscriptionError)
                throw err;
            throw toNetworkError(err, `讯飞请求失败（${new URL(signed).pathname}）`);
        }
    }
    async function uploadBlockWithRetry(urlBase, apiSecret, body, blockIndex, signal) {
        let lastError;
        for (let attempt = 0; attempt <= config.maxBlockRetries; attempt++) {
            assertNotAborted(signal);
            try {
                const response = await fetchSigned(urlBase, apiSecret, { method: 'POST', body, signal });
                const json = await asJson(response, `分片 ${blockIndex} 上传失败`);
                ensureXfyunOk(json, `分片 ${blockIndex} 上传失败`);
                return;
            }
            catch (err) {
                if (err instanceof TranscriptionError && err.code === 'aborted')
                    throw err;
                lastError = err;
            }
        }
        if (lastError instanceof TranscriptionError)
            throw lastError;
        throw toNetworkError(lastError, `分片 ${blockIndex} 重传 ${config.maxBlockRetries} 次后仍失败`);
    }
    return {
        id: PROVIDER_ID,
        limits: PROVIDER_LIMITS[PROVIDER_ID],
        async transcribeFile(input) {
            const { host, blockBytes, pollIntervalMs, pollTimeoutMs } = config;
            const appId = deps.credentials.get(PROVIDER_ID, 'appId');
            const apiSecret = deps.credentials.get(PROVIDER_ID, 'apiSecret');
            const apiKey = deps.credentials.get(PROVIDER_ID, 'apiKey');
            if (!appId || !apiSecret || !apiKey) {
                throw new TranscriptionError('failed', `前往设置配置${TRANSCRIPTION_PROVIDER_LABELS[PROVIDER_ID]}凭证（APPID/APISecret/APIKey）`, 'credential_missing');
            }
            assertNotAborted(input.signal);
            input.onPhase?.('uploading');
            // 限额纵深防御（服务层已预检；provider 侧在任何读/出站前二次拦截，文案含数值）
            if (input.fileSizeBytes > PROVIDER_LIMITS[PROVIDER_ID].maxBytes) {
                throw new TranscriptionError('failed', `音频超过讯飞转写 500MB 限额（实际 ${(input.fileSizeBytes / 1024 / 1024).toFixed(1)}MB）`);
            }
            // 分片按需读（m-2 流式改造）：totalBytes 以服务层 statSize 预检的 fileSizeBytes 为准，
            // 逐片 readFileSlice 拉取（内存峰值=分片大小，不整读）；首片读取即文件存在性探针（失败归 file_missing）。
            const totalBytes = input.fileSizeBytes;
            const readBlock = async (offset) => {
                const length = Math.max(0, Math.min(blockBytes, totalBytes - offset));
                try {
                    return await deps.readFileSlice(input.filePath, offset, length);
                }
                catch {
                    if (input.signal.aborted)
                        throw new TranscriptionError('failed', '转写已取消', 'aborted');
                    throw new TranscriptionError('failed', '文件已移动或删除', 'file_missing');
                }
            };
            const blockTotal = splitBlocks(totalBytes, blockBytes);
            // 出站最小化：不携带用户原始文件名；时长未知按 0 出站（超长由厂商侧报错）
            const ext = (input.fileName.match(/\.[a-z0-9]+$/i)?.[0] ?? '.mp3').toLowerCase();
            const outFileName = `audio${ext}`;
            const durationMs = Math.max(0, Math.round(input.durationMs ?? 0));
            const param = JSON.stringify({
                duration: durationMs,
                // 说话人分离始终开启：0=自动识别说话人数量并分离（红线，不提供开关）
                role_num: 0,
                nlr: 0,
                language: 'autominor',
                onepassResult: '0',
                fileName: outFileName,
                fileBlockTotal: blockTotal
            });
            // 1) 创建订单 + 首片
            const createUrl = `${host}/upload?appId=${encodeURIComponent(appId)}`;
            const createBody = [
                { type: 'field', name: 'param', value: param },
                {
                    type: 'file',
                    name: 'fileblock',
                    filename: outFileName,
                    bytes: await readBlock(0)
                }
            ];
            const createResponse = await fetchSigned(createUrl, apiSecret, {
                method: 'POST',
                body: createBody,
                signal: input.signal
            });
            const created = await asJson(createResponse, '创建转写订单失败');
            ensureXfyunOk(created, '创建转写订单失败');
            const orderId = readStringField(created, 'orderId');
            if (!orderId) {
                throw new TranscriptionError('failed', '创建转写订单失败（响应缺少 orderId）');
            }
            // 2) 后续分片（逐片重传）
            for (let blockId = 1; blockId < blockTotal; blockId++) {
                assertNotAborted(input.signal);
                const blockUrl = `${host}/upload?appId=${encodeURIComponent(appId)}&orderId=${encodeURIComponent(orderId)}&fileBlockId=${blockId}`;
                const blockBody = [
                    {
                        type: 'file',
                        name: 'fileblock',
                        filename: outFileName,
                        bytes: await readBlock(blockId * blockBytes)
                    }
                ];
                await uploadBlockWithRetry(blockUrl, apiSecret, blockBody, blockId, input.signal);
            }
            // 3) 提交任务（此后费用开始产生——取消语义的「已提交」分界点由服务层经 onPhase('queued') 认定）
            assertNotAborted(input.signal);
            // commit 为原子点不带 signal（中断会造成费用可能已产生但结果不可得的不可知态）；
            // 提交成功后 onPhase('queued') 置位 submitted，服务层即保证不再 abort。
            const commitUrl = `${host}/order?appId=${encodeURIComponent(appId)}&orderId=${encodeURIComponent(orderId)}&function=update`;
            const commitResponse = await fetchSigned(commitUrl, apiSecret, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ param })
            });
            const committed = await asJson(commitResponse, '提交转写任务失败');
            ensureXfyunOk(committed, '提交转写任务失败');
            input.onPhase?.('queued');
            // 4) 轮询任务状态
            const queryUrl = `${host}/order?appId=${encodeURIComponent(appId)}&orderId=${encodeURIComponent(orderId)}`;
            const deadline = Date.now() + pollTimeoutMs;
            let sawTranscribing = false;
            for (;;) {
                assertNotAborted(input.signal);
                const polled = await asJson(await fetchSigned(queryUrl, apiSecret, { method: 'GET', signal: input.signal }), '查询转写订单失败');
                const { state, message } = parseXfyunOrderState(polled);
                if (state === 'success')
                    break;
                if (state === 'failed')
                    throw new TranscriptionError('failed', message ?? '厂商转写任务失败');
                if (!sawTranscribing && state === 'transcribing') {
                    sawTranscribing = true;
                    input.onPhase?.('transcribing');
                }
                if (Date.now() >= deadline) {
                    throw new TranscriptionError('timeout', `云端转写等待超过 ${Math.round(pollTimeoutMs / 60000)} 分钟（任务 ID ${orderId}，完成后结果仍可在厂商侧查看）`);
                }
                const alive = await sleepAbortable(pollIntervalMs, input.signal);
                if (!alive)
                    throw new TranscriptionError('failed', '转写已取消', 'aborted');
            }
            // 5) 拉取结果并归一化
            const resultUrl = `${host}/result?appId=${encodeURIComponent(appId)}&orderId=${encodeURIComponent(orderId)}&resultId=${encodeURIComponent(orderId)}`;
            const resultJson = await asJson(await fetchSigned(resultUrl, apiSecret, { method: 'GET', signal: input.signal }), '获取转写结果失败');
            return normalizeXfyunResult(resultJson, orderId);
        }
    };
}
