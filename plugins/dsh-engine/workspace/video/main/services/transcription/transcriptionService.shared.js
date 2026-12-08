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
function errorOutcome(err) {
    if (err instanceof TranscriptionError) {
        if (err.code === 'aborted')
            return { status: 'cancelled' };
        const kind = err.kind === 'queued' ? 'failed' : err.kind;
        return {
            status: 'error',
            // 错误四态透出（spec 分类契约）：timeout/network 各自保留，queued 归并 failed
            kind: kind === 'timeout' ? 'timeout' : kind === 'network' ? 'network' : 'failed',
            message: err.message,
            ...(err.code ? { code: err.code } : {})
        };
    }
    return {
        status: 'error',
        kind: 'failed',
        message: err instanceof Error ? err.message : String(err)
    };
}
export function createTranscriptionServiceKernel(deps) {
    const inflight = new Map();
    async function transcribeForChat(request) {
        // 1) 格式判定（上传前拒绝，零花费）
        const formatError = resolveAudioFormatVerdict(request.fileName, request.filePath);
        if (formatError) {
            return { status: 'error', kind: 'failed', message: formatError, code: 'unsupported_format' };
        }
        // 2) 厂商选择
        const providerId = deps.settings.getProvider();
        if (!providerId) {
            return {
                status: 'error',
                kind: 'failed',
                message: '前往设置选择云端转写厂商（讯飞云 / 阿里百炼）',
                code: 'provider_not_selected'
            };
        }
        // 3) 凭证完整性（BYOK；不完整不发起任何出站）
        if (!deps.credentials.isComplete(providerId)) {
            return {
                status: 'error',
                kind: 'failed',
                message: `前往设置配置${TRANSCRIPTION_PROVIDER_LABELS[providerId]}凭证`,
                code: 'credential_missing'
            };
        }
        // 4) 大小/时长预检（计费红线：花费产生前拦截）
        const sizeBytes = request.fileSizeBytes != null && request.fileSizeBytes > 0
            ? request.fileSizeBytes
            : await deps.statSize(request.filePath);
        if (sizeBytes == null) {
            return {
                status: 'error',
                kind: 'failed',
                message: '文件已移动或删除',
                code: 'file_missing'
            };
        }
        const limitError = resolveLimitViolation(providerId, sizeBytes, request.durationMs);
        if (limitError) {
            return { status: 'error', kind: 'failed', message: limitError, code: 'over_limit' };
        }
        if (request.signal.aborted)
            return { status: 'cancelled' };
        // 5) hash（缓存与 in-flight 的键；文件不可读归 file_missing）
        let hash;
        try {
            hash = await deps.hashFile(request.filePath);
        }
        catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            if (/no such file|enoent|eacces|eperm|ebusy|enoent/i.test(message)) {
                return {
                    status: 'error',
                    kind: 'failed',
                    message: '文件已移动或删除',
                    code: 'file_missing'
                };
            }
            return {
                status: 'error',
                kind: 'failed',
                message: `读取音频文件失败：${message}`,
                code: 'file_missing'
            };
        }
        // 6) 缓存复用（命中不发起新转写、不重复计费）；异常双向降级——内核自身已兜底，此处再防御一层
        let cached = null;
        try {
            cached = deps.cache.get(hash, providerId);
        }
        catch {
            cached = null;
        }
        if (cached) {
            return {
                status: 'done',
                result: cached,
                fromCache: true,
                empty: cached.fullText.trim() === ''
            };
        }
        const key = `${providerId}|${hash}`;
        let entry = inflight.get(key);
        if (!entry) {
            const provider = deps.getProviderClient(providerId);
            const created = {
                settled: Promise.resolve({
                    ok: false,
                    err: new TranscriptionError('failed', 'not started')
                }),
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
                // 结果落袋：无论等待者是否已因取消摘除，都写缓存（含空结果——静音重发同样防重复计费）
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
            entry = created;
            inflight.set(key, created);
        }
        const activeEntry = entry;
        // 当前调用方登记为等待者（无阶段监听的调用方同样计数——取消摘除判定依赖等待者总数）
        const listener = request.onPhase;
        if (listener)
            activeEntry.listeners.add(listener);
        activeEntry.waiterCount += 1;
        try {
            const raced = await raceSettledOrAbort(activeEntry, request.signal);
            if (raced === 'aborted') {
                detach(activeEntry, key, listener);
                return { status: 'cancelled' };
            }
            const settled = await activeEntry.settled;
            detachListenerOnly(activeEntry, listener);
            if (!settled.ok) {
                if (settled.err instanceof TranscriptionError && settled.err.code === 'aborted') {
                    return { status: 'cancelled' };
                }
                return errorOutcome(settled.err);
            }
            return {
                status: 'done',
                result: settled.result,
                // in-flight 加入者共享的是进行中任务而非历史缓存——不复用提示语义
                fromCache: false,
                empty: settled.result.fullText.trim() === ''
            };
        }
        catch (err) {
            detach(activeEntry, key, listener);
            return errorOutcome(err);
        }
    }
    /** 等待厂商任务；调用方 signal 先置位则返回 aborted（任务本体不受影响） */
    async function raceSettledOrAbort(entry, signal) {
        if (signal.aborted)
            return 'aborted';
        const abortWait = new Promise((resolve) => {
            signal.addEventListener('abort', () => resolve('aborted'), { once: true });
        });
        const raced = await Promise.race([entry.settled.then(() => 'settled'), abortWait]);
        return raced;
    }
    /** 任务已出结果：仅摘除监听引用（等待者计数随调用返回自然失效，entry 已从 inflight 移除） */
    function detachListenerOnly(entry, listener) {
        if (listener)
            entry.listeners.delete(listener);
    }
    /** 调用方摘除：最后一个等待者且未提交厂商 → 内部 abort（零费用完全终止）；已提交则任务继续跑完写缓存 */
    function detach(entry, key, listener) {
        if (listener)
            entry.listeners.delete(listener);
        entry.waiterCount = Math.max(0, entry.waiterCount - 1);
        if (entry.waiterCount === 0 && !entry.submitted) {
            entry.controller.abort();
            if (inflight.get(key) === entry)
                inflight.delete(key);
        }
    }
    return { transcribeForChat };
}
