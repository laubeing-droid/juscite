/**
 * 文件监听的可测试内核 - Story 3（CAP-4）
 *
 * 职责：把「事件合并」「去抖上界」「监听名额淘汰」三件判定从 FileWatcherManager 里抽出来，
 * 使它们脱离 Electron、worker 线程与真实文件系统即可单测。
 *
 * 约束：零 Electron / Node / DB 依赖，输入输出皆为普通值；本文件被 fileWatcher.ts 与
 * 同目录 .test.ts 共用，不得引入副作用。
 */
/**
 * 把单条事件并入批次。
 *
 * 语义与原先的数组实现逐条对齐：add 后的 change 忽略、add 后的 unlink 抵消、
 * 其余情况以新事件覆盖旧事件。区别只在容器——数组每条 findIndex 是 O(n)，
 * 整批就是 O(n²)；Map 的 get/set/delete 都是 O(1)，且 set 覆盖已有键时保留原插入序，
 * 与数组「原地覆盖」的顺序一致。
 */
export function mergeWatchEvent(batch, event) {
    const existing = batch.get(event.path);
    if (existing) {
        if (existing.type === 'add' && event.type === 'change') {
            return 'skipped';
        }
        if (existing.type === 'add' && event.type === 'unlink') {
            batch.delete(event.path);
            return 'annihilated';
        }
    }
    batch.set(event.path, event);
    return 'applied';
}
/**
 * 算出距下次 flush 还要等多久。
 *
 * 尾部去抖（每条事件都重置定时器）在持续写入时永远不触发，所以必须有上界：
 * 等待时间 = min(delay, maxWait - 已等待时长)，到上界立即放行。
 * `maxWait` 缺省或非正数时退化为纯 delay。
 */
export function computeDebounceDelay(config, firstEventAt, now) {
    const delay = Number.isFinite(config.delay) && config.delay > 0 ? config.delay : 0;
    const maxWait = config.maxWait;
    if (maxWait === undefined || !Number.isFinite(maxWait) || maxWait <= 0) {
        return delay;
    }
    const elapsed = Math.max(0, now - firstEventAt);
    return Math.max(0, Math.min(delay, maxWait - elapsed));
}
/**
 * 在名额已满时挑出该被释放的案件——最久未被访问的那个。
 *
 * 名额未满（或没有条目）返回 null，调用方据此跳过淘汰。
 * 单独成函数是为了让「上限是否生效」「淘汰谁」两件事都能被断言，
 * 而不是靠观察真实 FSWatcher 的打开数量。
 */
export function selectLruVictim(entries, limit) {
    let victim = null;
    let count = 0;
    for (const entry of entries) {
        count += 1;
        if (!victim || entry.lastAccessAt < victim.lastAccessAt) {
            victim = entry;
        }
    }
    if (!victim || count < limit) {
        return null;
    }
    return victim.caseId;
}
