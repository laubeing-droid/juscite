/**
 * 通用「键 → JSON 值」缓存内核。
 *
 * 只承担四件容易抄错的事：
 * 1. 读失败 → 返回 null（未命中），绝不抛；
 * 2. 坏 JSON / 坏结构 → 各告警一次并视为未命中；
 * 3. 写失败 → 返回 false，绝不反噬已成功的业务结果（可选一次性停用缓存）；
 * 4. `now` / `onError` 注入，便于直测与静音。
 *
 * 明确不做：TTL 清理、版本/指纹比对、落盘节流、存储实现——这些都属于域内的 store 或 key 构造，
 * 塞进内核只会长出一堆可选参数。参见 spec-录屏转聊天台账/reuse-decisions.md 裁定 2。
 *
 * 纯逻辑，不 import electron / node:fs / db，可用 `node --test` 直接引用。
 */
function describeError(error) {
    return error instanceof Error ? error.message : String(error);
}
export function createKeyedCacheKernel(options) {
    const now = options.now ?? (() => Date.now());
    const onError = options.onError ?? ((message) => console.warn(message));
    const disableOnWriteFailure = options.disableOnWriteFailure === true;
    let enabled = true;
    function get(key) {
        try {
            const raw = options.store.getRaw(key);
            if (!raw)
                return null;
            let parsed;
            try {
                parsed = JSON.parse(raw);
            }
            catch (error) {
                // 与「结构非法」分两条路径：既有转写缓存测试按次数断言告警条数，合并会改变计数
                onError(`[cache] JSON 解析失败，视为未命中：${key}（${describeError(error)}）`);
                return null;
            }
            if (!options.guard(parsed)) {
                onError(`[cache] 值结构非法，视为未命中：${key}`);
                return null;
            }
            return parsed;
        }
        catch (error) {
            onError(`[cache] 读取失败，视为未命中：${describeError(error)}`);
            return null;
        }
    }
    function put(key, value) {
        if (!enabled)
            return false;
        try {
            options.store.putRaw(key, JSON.stringify(value), now());
            return true;
        }
        catch (error) {
            if (disableOnWriteFailure)
                enabled = false;
            const suffix = disableOnWriteFailure ? '，本次批次停用缓存' : '';
            onError(`[cache] 写入失败（结果已返回调用方${suffix}）：${describeError(error)}`);
            return false;
        }
    }
    return {
        get,
        put,
        get enabled() {
            return enabled;
        }
    };
}
