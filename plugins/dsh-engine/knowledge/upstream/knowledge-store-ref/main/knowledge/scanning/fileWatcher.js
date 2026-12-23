/**
 * 文件监听器 - Story 1.4: 案件目录扫描与文件监听
 *
 * 负责：
 * - 监听案件目录的文件变化
 * - 去抖处理（合并短时间内的多次事件）
 * - 触发索引任务调度
 */
import { watch, statSync } from 'fs';
import { join, relative } from 'path';
import { existsSync } from 'fs';
import { DEFAULT_DEBOUNCE_CONFIG, isSupportedFile } from './scanTypes.js';
import { computeFileHash } from './startupScanner.js';
import { isExcludedPath } from './scanExclusion.shared.js';
import { isVideoReadableFile } from '../../../shared/knowledgeReadableTypes.shared.js';
import { computeDebounceDelay, mergeWatchEvent, selectLruVictim } from './fileWatcherState.shared.js';
import { findCaseFileDocumentByPath } from '../../services/knowledgeScanningService.js';
/**
 * 活跃监听上限。
 *
 * 正常使用只有当前打开的 1 个案件在监听（退出/切换/删案都会 stopScan），这个上限兜的是
 * 清理请求没送达时的残留：给泄漏一个天花板，并让越界第一次发生就有信号。
 * 与 workspaceService 的 MAX_ACTIVE_CASES 刻意不共用——那个数字管的是「活跃案件」这组
 * 组合资源（watcher + workspace DB + 索引调度），绑在一起会让两边互相绑架。
 */
export const MAX_ACTIVE_WATCHERS = 3;
/** 单批事件里同时进行的哈希计算数：喂饱 hashPool（池大小 = CPU-1），又不抢 OCR 的核 */
const HASH_CONCURRENCY = 4;
class FileWatcherManager {
    watchers = new Map();
    pendingEvents = new Map();
    debounceTimers = new Map();
    /** 每个案件首条待处理事件的时间，用于 maxWait 上界 */
    firstEventAt = new Map();
    /** 正在 flush 的案件，保证同一案件的 handleFileChanges 不并发 */
    processing = new Set();
    changeHandler = null;
    evictionHandler = null;
    debounceConfig = DEFAULT_DEBOUNCE_CONFIG;
    setChangeHandler(handler) {
        this.changeHandler = handler;
    }
    /** 淘汰回调：由上层把「这个案件的监听被释放了」写回对外状态 */
    setEvictionHandler(handler) {
        this.evictionHandler = handler;
    }
    /** 当前活跃监听数量（只读，供测试与状态自检使用） */
    getActiveWatcherCount() {
        return this.watchers.size;
    }
    setDebounceConfig(config) {
        this.debounceConfig = { ...this.debounceConfig, ...config };
    }
    startWatching(caseId, directoryPath) {
        const existing = this.watchers.get(caseId);
        if (existing?.isRunning) {
            // 重复打开同一案件＝一次访问，刷新活跃度，免得它先被淘汰
            existing.lastAccessAt = Date.now();
            console.info(`案件 ${caseId} 已在监听中`);
            return true;
        }
        if (!existsSync(directoryPath)) {
            console.error(`案件目录不存在: ${directoryPath}`);
            return false;
        }
        // 先腾名额再建句柄：目录不存在时上面已返回，不会白占名额
        this.enforceWatchLimit(caseId);
        try {
            const isWindows = process.platform === 'win32';
            const isMac = process.platform === 'darwin';
            const watcher = watch(directoryPath, {
                recursive: isWindows || isMac,
                encoding: 'utf8',
                persistent: true
            }, (eventType, filename) => {
                if (!filename)
                    return;
                this.handleFsEvent(caseId, directoryPath, eventType, filename);
            });
            watcher.on('error', (error) => {
                console.error(`案件 ${caseId} 文件监听错误:`, error);
                const state = this.watchers.get(caseId);
                if (state) {
                    state.lastError = error.message;
                }
            });
            this.watchers.set(caseId, {
                caseId,
                directoryPath,
                watcher,
                isRunning: true,
                lastAccessAt: Date.now()
            });
            console.info(`开始监听案件目录: ${caseId} -> ${directoryPath}`);
            return true;
        }
        catch (error) {
            console.error(`启动文件监听失败: ${caseId}`, error);
            return false;
        }
    }
    stopWatching(caseId) {
        const state = this.watchers.get(caseId);
        if (!state)
            return;
        if (state.watcher) {
            state.watcher.close();
        }
        const timer = this.debounceTimers.get(caseId);
        if (timer) {
            clearTimeout(timer);
            this.debounceTimers.delete(caseId);
        }
        this.pendingEvents.delete(caseId);
        this.firstEventAt.delete(caseId);
        this.watchers.delete(caseId);
        console.info(`停止监听案件目录: ${caseId}`);
    }
    /**
     * 名额已满时释放最久未访问的案件。
     *
     * 复用 stopWatching（关句柄 + 清定时器 + 丢批次），并回调上层写回状态，
     * 让「越界」这件事在第一次发生时就可查，而不是等第 6 个案件撞上业务层淘汰。
     */
    enforceWatchLimit(incomingCaseId) {
        while (this.watchers.size >= MAX_ACTIVE_WATCHERS) {
            const victim = selectLruVictim(this.watchers.values(), MAX_ACTIVE_WATCHERS);
            if (!victim || victim === incomingCaseId) {
                break;
            }
            this.stopWatching(victim);
            const reason = `活跃监听已达上限 ${MAX_ACTIVE_WATCHERS}，已释放最久未访问的案件监听`;
            console.warn(`[fileWatcher] ${reason}: ${victim}`);
            this.evictionHandler?.(victim, reason);
        }
    }
    stopAll() {
        for (const [caseId] of this.watchers) {
            this.stopWatching(caseId);
        }
    }
    getWatchStatus(caseId) {
        const state = this.watchers.get(caseId);
        if (!state) {
            return { isWatching: false };
        }
        return { isWatching: state.isRunning, error: state.lastError };
    }
    handleFsEvent(caseId, directoryPath, eventType, filename) {
        // 检查完整相对路径的每一级分段，确保排除目录（如 .doc_worker-workspace）下的文件不被索引
        if (isExcludedPath(filename)) {
            return;
        }
        const absolutePath = join(directoryPath, filename);
        const relativePath = relative(directoryPath, absolutePath);
        let watchEventType;
        if (eventType === 'rename') {
            if (existsSync(absolutePath)) {
                try {
                    const stats = statSync(absolutePath);
                    watchEventType = stats.isDirectory() ? 'addDir' : 'add';
                }
                catch {
                    return;
                }
            }
            else {
                watchEventType = 'unlink';
            }
        }
        else if (eventType === 'change') {
            watchEventType = 'change';
        }
        else {
            return;
        }
        const event = {
            type: watchEventType,
            path: relativePath,
            timestamp: Date.now()
        };
        this.addPendingEvent(caseId, event);
    }
    addPendingEvent(caseId, event) {
        if (event.type !== 'addDir' && event.type !== 'unlinkDir') {
            if (!isSupportedFile(event.path)) {
                return;
            }
            // 视频不进自动阅读：新出现、被改动都不自动登记（要读得由用户在文件树点名）。
            // unlink 仍要送进变更集：删除不读任何东西，却能清掉库里指向它的记录。
            if (event.type !== 'unlink' && isVideoReadableFile(event.path)) {
                return;
            }
        }
        let batch = this.pendingEvents.get(caseId);
        if (!batch) {
            batch = new Map();
            this.pendingEvents.set(caseId, batch);
        }
        const outcome = mergeWatchEvent(batch, event);
        if (outcome !== 'applied') {
            return;
        }
        if (!this.firstEventAt.has(caseId)) {
            this.firstEventAt.set(caseId, Date.now());
        }
        this.scheduleDebounce(caseId);
    }
    scheduleDebounce(caseId) {
        const existingTimer = this.debounceTimers.get(caseId);
        if (existingTimer) {
            clearTimeout(existingTimer);
        }
        // 尾部去抖 + 首事件起算的硬上界：目录一直在写也不会无限期推迟
        const firstEventAt = this.firstEventAt.get(caseId) ?? Date.now();
        const delay = computeDebounceDelay(this.debounceConfig, firstEventAt, Date.now());
        // 定时器只删自己：drainPending 可能已经开下一轮、并挂上了新定时器，
        // 回调里无条件 delete 会把那个还活着的句柄从表里抹掉，stopWatching 就再也 clear 不到它。
        const timer = setTimeout(() => {
            if (this.debounceTimers.get(caseId) === timer) {
                this.debounceTimers.delete(caseId);
            }
            void this.processEvents(caseId);
        }, delay);
        this.debounceTimers.set(caseId, timer);
    }
    /** 清掉该案件挂着的去抖定时器：只删条目会留下一个仍在计时的孤儿定时器 */
    clearDebounceTimer(caseId) {
        const timer = this.debounceTimers.get(caseId);
        if (!timer)
            return;
        clearTimeout(timer);
        this.debounceTimers.delete(caseId);
    }
    async processEvents(caseId) {
        // 单飞：上一轮还没写完库时不再开一轮，事件留在 pending 里由 finally 续跑
        if (this.processing.has(caseId)) {
            return;
        }
        const batch = this.pendingEvents.get(caseId);
        if (!batch || batch.size === 0) {
            this.pendingEvents.delete(caseId);
            this.firstEventAt.delete(caseId);
            this.clearDebounceTimer(caseId);
            return;
        }
        const events = Array.from(batch.values());
        this.pendingEvents.delete(caseId);
        this.firstEventAt.delete(caseId);
        this.clearDebounceTimer(caseId);
        const state = this.watchers.get(caseId);
        if (!state) {
            return;
        }
        this.processing.add(caseId);
        console.info(`处理案件 ${caseId} 的 ${events.length} 个文件变更事件`);
        try {
            const changes = await this.convertEventsToChanges(caseId, state.directoryPath, events);
            if (changes.length > 0 && this.changeHandler) {
                await this.changeHandler(changes, caseId);
            }
        }
        catch (error) {
            console.error(`处理文件变更事件失败: ${caseId}`, error);
        }
        finally {
            this.processing.delete(caseId);
            this.drainPending(caseId);
        }
    }
    /** 本轮 flush 期间攒下的事件：本轮结束后立刻接着处理，不让它们等下一次去抖 */
    drainPending(caseId) {
        const batch = this.pendingEvents.get(caseId);
        if (!batch || batch.size === 0 || !this.watchers.has(caseId)) {
            return;
        }
        void this.processEvents(caseId);
    }
    async convertEventsToChanges(caseId, directoryPath, events) {
        // 两趟：先同步收集候选与已有记录，再有界并发算哈希，最后按原顺序产出变更。
        // 单趟逐条 await 哈希在 2000 文件时会串成 4 秒，而哈希本身并不跑在主线程。
        const candidates = [];
        for (const event of events) {
            if (event.type === 'addDir' || event.type === 'unlinkDir') {
                continue;
            }
            candidates.push({
                event,
                absolutePath: join(directoryPath, event.path),
                // 先查是否已有 Document 记录，统一去重
                existingDocument: findCaseFileDocumentByPath(caseId, event.path)
            });
        }
        const hashByIndex = await this.computeHashesBounded(candidates);
        const changes = [];
        for (let index = 0; index < candidates.length; index += 1) {
            const { event, absolutePath, existingDocument } = candidates[index];
            if (event.type === 'add') {
                const newHash = hashByIndex.get(index);
                // 文件已存在且哈希相同 → 跳过（无需重复索引）
                // deleted 记录除外：文件重新出现需产出 change，走 markStaleDocuments 复活
                if (existingDocument &&
                    existingDocument.status !== 'deleted' &&
                    newHash &&
                    existingDocument.fileHash === newHash) {
                    continue;
                }
                // 文件已存在但哈希不同 → 按修改处理
                if (existingDocument) {
                    changes.push({
                        type: 'change',
                        filePath: event.path,
                        absolutePath,
                        existingDocument,
                        newHash
                    });
                }
                else {
                    changes.push({
                        type: 'add',
                        filePath: event.path,
                        absolutePath,
                        newHash
                    });
                }
                continue;
            }
            if (event.type === 'change') {
                const newHash = hashByIndex.get(index);
                if (existingDocument &&
                    existingDocument.status !== 'deleted' &&
                    newHash &&
                    existingDocument.fileHash === newHash) {
                    continue;
                }
                changes.push({
                    type: existingDocument ? 'change' : 'add',
                    filePath: event.path,
                    absolutePath,
                    existingDocument: existingDocument || undefined,
                    newHash
                });
                continue;
            }
            if (existingDocument) {
                changes.push({
                    type: 'delete',
                    filePath: event.path,
                    absolutePath,
                    existingDocument
                });
            }
        }
        return changes;
    }
    /**
     * 有界并发算哈希：批内按索引取用，最多 HASH_CONCURRENCY 个在途。
     * 单个文件失败只丢这一条的哈希（与原先逐条 try/catch 的效果一致），不影响整批。
     */
    async computeHashesBounded(candidates) {
        const hashByIndex = new Map();
        const tasks = [];
        for (let index = 0; index < candidates.length; index += 1) {
            // unlink 不需要哈希
            if (candidates[index].event.type !== 'unlink') {
                tasks.push({ index, absolutePath: candidates[index].absolutePath });
            }
        }
        let cursor = 0;
        const worker = async () => {
            while (cursor < tasks.length) {
                const task = tasks[cursor];
                cursor += 1;
                try {
                    hashByIndex.set(task.index, await computeFileHash(task.absolutePath));
                }
                catch {
                    console.warn(`计算文件哈希失败: ${task.absolutePath}`);
                }
            }
        };
        const width = Math.min(HASH_CONCURRENCY, tasks.length);
        await Promise.all(Array.from({ length: width }, () => worker()));
        return hashByIndex;
    }
}
export const fileWatcherManager = new FileWatcherManager();
export function startFileWatcher(caseId, directoryPath) {
    return fileWatcherManager.startWatching(caseId, directoryPath);
}
export function stopFileWatcher(caseId) {
    fileWatcherManager.stopWatching(caseId);
}
export function stopAllFileWatchers() {
    fileWatcherManager.stopAll();
}
export function setWatcherEvictionHandler(handler) {
    fileWatcherManager.setEvictionHandler(handler);
}
export function getActiveWatcherCount() {
    return fileWatcherManager.getActiveWatcherCount();
}
export function getFileWatcherStatus(caseId) {
    return fileWatcherManager.getWatchStatus(caseId);
}
