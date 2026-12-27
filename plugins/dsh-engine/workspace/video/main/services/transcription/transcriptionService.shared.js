/**
 * 云端转写编排内核（spec-音频转写云端ASR · 装配层消费的稳定入口，纯内核可直测）。
 *
 * 职责链（I/O 矩阵逐行落点）：
 * 1. 格式判定：仅 mp3/wav/m4a/aac/flac/ogg；视频容器明确「仅支持音频」拒绝；
 * 2. 厂商与凭证：未选厂商/未配凭证 → 可见错误（含设置指引），不静默丢附件；
 * 3. 限额客户端预检：大小恒检（stat 兜底），时长在渲染层探测成功时检查——
 *    超限在产生任何花费前拒绝（计费红线），边界统一「≤ 限额放行」；
 * 4. hash 缓存复用：命中直接返回（fromCache 提示「已复用上次转写结果」），读写异常降级为新转写；
 * 5. in-flight 去重：同 (provider,hash) 并发共享一个厂商任务，不并发重复提交；
 * 6. 取消语义（detached）：调用方 abort 仅摘除自己——未提交厂商时最后一个等待者触发内部
 *    abort（零费用完全终止）；已提交则任务继续跑完并写缓存（费用已产生，结果落袋），
 *    不再向已取消会话返回注入物；
 * 7. 空结果特例：转写成功但全文为空 → empty 标记（装配层注入「未识别到语音内容」说明块）。
 *
 * 本模块不 import electron；provider/凭证/缓存/文件工具全部注入（组装根见 transcriptionService.ts）。
 */
import { extname } from 'node:path';
import { PROVIDER_LIMITS, TRANSCRIPTION_PROVIDER_LABELS, TranscriptionError, isAudioExtension, unsupportedAudioMessage } from './transcriptionProvider.shared.js';
/** 格式判定（纯函数，直测）：audio→放行 / video→仅支持音频 / 其他→格式清单 */
export function resolveAudioFormatVerdict(fileName, filePath) {
    const ext = (extname(filePath) || extname(fileName)).toLowerCase();
    if (isAudioExtension(ext))
        return null;
    return unsupportedAudioMessage(ext);
}
/** 限额预检（纯函数，直测）：大小恒检；时长仅在探测成功时检查；边界 ≤ 放行 */
export function resolveLimitViolation(providerId, sizeBytes, durationMs) {
    const limits = PROVIDER_LIMITS[providerId];
    const label = TRANSCRIPTION_PROVIDER_LABELS[providerId];
    if (sizeBytes > limits.maxBytes) {
        return `${label}转写大小限额 ${(limits.maxBytes / 1024 / 1024).toFixed(0)}MB，音频实际 ${(sizeBytes / 1024 / 1024).toFixed(1)}MB，已超限，未发起上传`;
    }
    if (durationMs != null && durationMs > limits.maxDurationMs) {
        const hours = (limits.maxDurationMs / 3600000).toFixed(0);
        const actualHours = (durationMs / 3600000).toFixed(1);
        return `${label}转写时长限额 ${hours} 小时，音频实际约 ${actualHours} 小时，已超限，未发起上传`;
    }
    return null;
}
function failOutcome(message, code, kind = 'failed') {
    return { status: 'error', kind, message, ...(code ? { code } : {}) };
}
function errorOutcome(err) {
    if (err instanceof TranscriptionError) {
        if (err.code === 'aborted')
            return { status: 'cancelled' };
        const kind = err.kind === 'queued' ? 'failed' : err.kind;
        const mapped = kind === 'timeout' ? 'timeout' : kind === 'network' ? 'network' : 'failed';
        return failOutcome(err.message, err.code, mapped);
    }
    return failOutcome(err instanceof Error ? err.message : String(err));
}
async function preflightRequest(deps, request) {
    const formatError = resolveAudioFormatVerdict(request.fileName, request.filePath);
    if (formatError)
        return { outcome: failOutcome(formatError, 'unsupported_format') };
    const providerId = deps.settings.getProvider();
    if (!providerId)
        return { outcome: failOutcome('前往设置选择云端转写厂商（讯飞云 / 阿里百炼）', 'provider_not_selected') };
    if (!deps.credentials.isComplete(providerId))
        return { outcome: failOutcome(`前往设置配置${TRANSCRIPTION_PROVIDER_LABELS[providerId]}凭证`, 'credential_missing') };
    const sizeBytes = request.fileSizeBytes != null && request.fileSizeBytes > 0
        ? request.fileSizeBytes
        : await deps.statSize(request.filePath);
    if (sizeBytes == null)
        return { outcome: failOutcome('文件已移动或删除', 'file_missing') };
    const limitError = resolveLimitViolation(providerId, sizeBytes, request.durationMs);
    if (limitError)
        return { outcome: failOutcome(limitError, 'over_limit') };
    if (request.signal.aborted)
        return { outcome: { status: 'cancelled' } };
    return { providerId, sizeBytes };
}
async function hashAudioFile(deps, filePath) {
    try {
        return { hash: await deps.hashFile(filePath) };
    }
    catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (/no such file|enoent|eacces|eperm|ebusy/i.test(message))
            return { outcome: failOutcome('文件已移动或删除', 'file_missing') };
        return { outcome: failOutcome(`读取音频文件失败：${message}`, 'file_missing') };
    }
}
function readCacheSafe(cache, hash, providerId) {
    try {
        return cache.get(hash, providerId);
    }
    catch {
        return null;
    }
}
/** 等待厂商任务；调用方 signal 先置位则返回 aborted（任务本体不受影响） */
async function raceSettledOrAbort(entry, signal) {
    if (signal.aborted)
        return 'aborted';
    const abortWait = new Promise((resolve) => {
        signal.addEventListener('abort', () => resolve('aborted'), { once: true });
    });
    return Promise.race([entry.settled.then(() => 'settled'), abortWait]);
}
/** 调用方摘除：最后一个等待者且未提交厂商 → 内部 abort（零费用完全终止）；已提交则任务继续跑完写缓存 */
function detachWaiter(inflight, entry, key, listener) {
    if (listener)
        entry.listeners.delete(listener);
    entry.waiterCount = Math.max(0, entry.waiterCount - 1);
    if (entry.waiterCount === 0 && !entry.submitted) {
        entry.controller.abort();
        if (inflight.get(key) === entry)
            inflight.delete(key);
    }
}
function getOrStartInflight(deps, inflight, key, providerId, hash, request, sizeBytes) {
    const existing = inflight.get(key);
    if (existing)
        return existing;
    const provider = deps.getProviderClient(providerId);
    const created = {
        settled: Promise.resolve({ ok: false, err: new TranscriptionError('failed', 'not started') }),
        controller: new AbortController(),
        submitted: false,
        listeners: new Set(),
        waiterCount: 0
    };
    created.settled = provider
        .transcribeFile({
        filePath: request.filePath,
        fileName: request.fileName,
        fileSizeBytes: sizeBytes,
        durationMs: request.durationMs,
        signal: created.controller.signal,
        onPhase: (phase) => {
            // 排队/转写中出现过即已提交厂商（费用已开始产生；讯飞=commit 后、阿里=任务受理后）
            if (phase !== 'uploading')
                created.submitted = true;
            for (const listener of created.listeners) {
                try {
                    listener(phase);
                }
                catch {
                    // 阶段回调仅做进度透出，异常不影响任务
                }
            }
        }
    })
        .then((result) => {
        try {
            deps.cache.put(hash, providerId, result);
        }
        catch {
            // 缓存写失败静默降级：转写结果本身已产生，不得反噬
        }
        inflight.delete(key);
        return { ok: true, result };
    }, (err) => {
        inflight.delete(key);
        return { ok: false, err };
    });
    inflight.set(key, created);
    return created;
}
async function awaitInflightEntry(inflight, key, entry, request) {
    const listener = request.onPhase;
    if (listener)
        entry.listeners.add(listener);
    entry.waiterCount += 1;
    try {
        if (await raceSettledOrAbort(entry, request.signal) === 'aborted') {
            detachWaiter(inflight, entry, key, listener);
            return { status: 'cancelled' };
        }
        const settled = await entry.settled;
        if (listener)
            entry.listeners.delete(listener);
        if (!settled.ok) {
            if (settled.err instanceof TranscriptionError && settled.err.code === 'aborted')
                return { status: 'cancelled' };
            return errorOutcome(settled.err);
        }
        return { status: 'done', result: settled.result, fromCache: false, empty: settled.result.fullText.trim() === '' };
    }
    catch (err) {
        detachWaiter(inflight, entry, key, listener);
        return errorOutcome(err);
    }
}
export function createTranscriptionServiceKernel(deps) {
    const inflight = new Map();
    async function transcribeForChat(request) {
        const pre = await preflightRequest(deps, request);
        if (pre.outcome)
            return pre.outcome;
        const hashed = await hashAudioFile(deps, request.filePath);
        if (hashed.outcome)
            return hashed.outcome;
        const cached = readCacheSafe(deps.cache, hashed.hash, pre.providerId);
        if (cached)
            return { status: 'done', result: cached, fromCache: true, empty: cached.fullText.trim() === '' };
        const key = `${pre.providerId}|${hashed.hash}`;
        const entry = getOrStartInflight(deps, inflight, key, pre.providerId, hashed.hash, request, pre.sizeBytes);
        return awaitInflightEntry(inflight, key, entry, request);
    }
    return { transcribeForChat };
}
