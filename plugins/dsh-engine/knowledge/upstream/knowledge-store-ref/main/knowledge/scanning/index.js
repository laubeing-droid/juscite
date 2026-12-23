/**
 * 扫描服务统一入口 - Story 1.4: 案件目录扫描与文件监听
 * Story 1.5: 索引任务调度与状态机
 *
 * 负责：
 * - 提供案件级扫描入口
 * - 协调启动扫描和文件监听
 * - 调度索引任务
 * - 推送扫描进度事件
 */
import { BrowserWindow } from 'electron';
import { stat } from 'fs/promises';
import { basename, relative, sep } from 'path';
import { isSupportedFile } from './scanTypes.js';
import { executeStartupScan, registerDocuments, markDeletedDocuments, markStaleDocuments, recheckRejectedDocuments, scanDirectory } from './startupScanner.js';
import { isExcludedName, isExcludedPath } from './scanExclusion.shared.js';
import { isVideoReadableFile } from '../../../shared/knowledgeReadableTypes.shared.js';
import { fileWatcherManager, startFileWatcher, stopFileWatcher, stopAllFileWatchers } from './fileWatcher.js';
import { getCaseDocumentStatusCounts, listDocumentsForReindex, listCaseFileDocuments, pruneKnowledgeIndexJobs, updateKnowledgeDocument } from '../../services/knowledgeScanningService.js';
import { getCaseIndexingStatus, isCaseIndexingPaused, listRegisteredCaseIds, pauseCaseIndexing, registerCaseDirectory, resumeCaseIndexing, setRecoveryReportSink, startIndexingScheduler, stopIndexingScheduler, unregisterCaseDirectory, wakeIndexingScheduler } from '../../indexing/jobScheduler.js';
import { recoverInterruptedIndexJobs } from '../../indexing/jobRecovery.js';
import { mergeRecoveryReport } from '../../indexing/jobRecovery.shared.js';
import { reconcileStuckDocuments } from '../../indexing/documentReconciliation.js';
import { findCaseOwningPath, getCase } from '../../services/caseService.js';
import { listKnowledgeDbs } from '../../services/knowledgeWorkspaceDb.js';
import { getEmbeddingReadiness } from '../../ai/embeddingReadiness.js';
const caseScanStates = new Map();
let indexingRuntimeInitialized = false;
// ── 恢复报告：只活在主进程内存里的会话事实 ──
// 按案件各存一份「本轮」报告（页面用它决定是否提示、按 revision 去重），
// 另有一份跨案件汇总（无参数查询用）。已恢复案件集合保证同一次运行内不会重复恢复。
const caseRecoveryReports = new Map();
const recoveredCaseIds = new Set();
let mergedRecoveryReport = null;
// 进度事件节流：记录每阶段最近发送时间，相同 stage 在 200ms 内仅发送一次
const lastProgressEmitTime = new Map();
const PROGRESS_THROTTLE_MS = 200;
const progressListeners = new Set();
export function initializeIndexingRuntime() {
    if (indexingRuntimeInitialized) {
        return;
    }
    // 启动时不做恢复：此刻还没有任何工作区库被 initWorkspaceDb，
    // listKnowledgeDbs() 无参形态必然为空集（BUG11 懒加载），恢复恒空转；
    // indexingRuntimeInitialized 守卫又会让它只跑一次。恢复改到案件入口按 caseId 执行，
    // 见 ensureCaseRecovered。运行期兜底（调度器僵尸自愈）的报告也从这里接线。
    setRecoveryReportSink(recordRecoveryReport);
    // 终态任务保留策略：运行时初始化时清理已打开工作区的历史终态任务（时间窗口 7 天 + 每案件上限 2000 条）
    pruneKnowledgeIndexJobs();
    startIndexingScheduler();
    indexingRuntimeInitialized = true;
}
/**
 * 把一轮恢复/自愈结果记入案件报告与汇总；无新增时不留痕、不动 revision。
 *
 * 这是调度器僵尸自愈的 sink 实现（`setRecoveryReportSink(recordRecoveryReport)`），
 * 也是「本轮恢复」与「运行期兜底」合流的地方：per-case 只存本轮计数，`revision` 逐轮自增，
 * 渲染层才能既不被重载重复打扰、又不吞掉同一案件的第二次中断。
 */
export function recordRecoveryReport(report) {
    if (report.recoveredCount === 0) {
        return;
    }
    for (const caseId of report.caseIds) {
        const previous = caseRecoveryReports.get(caseId);
        caseRecoveryReports.set(caseId, {
            ...report,
            caseIds: [caseId],
            revision: (previous?.revision ?? 0) + 1
        });
    }
    mergedRecoveryReport = mergeRecoveryReport(mergedRecoveryReport, report);
}
/**
 * 确保某个案件的「恢复 + 对账」已经跑过（幂等）。
 *
 * 步骤固定为 recover → reconcile → 记账，且三步之间不得 await：
 * 中间一旦让出事件循环，pumpScheduler 会先看到同一批 running 并归为僵尸，两份报告就重叠了。
 *
 * 恢复本身没有中断任务时返回 null（不提示、不记失败日志），但对账仍会执行。
 */
export function ensureCaseRecovered(caseId) {
    if (recoveredCaseIds.has(caseId)) {
        return caseRecoveryReports.get(caseId) ?? null;
    }
    // 标记先落：recover/reconcile 都是同步 DB 操作，但异常路径下也不应反复重跑
    recoveredCaseIds.add(caseId);
    try {
        const report = recoverInterruptedIndexJobs(caseId);
        reconcileStuckDocuments(caseId);
        if (!report) {
            // 本案件可能已被运行期兜底（pump 的僵尸自愈，sweep 无 caseId、跨所有已初始化库）
            // 先一步清理并记入报告：此时恢复已无残留可取，丢掉缓存会让首次拉取看不到提示，
            // 用户得再进一次案件页才见到「有 N 份材料上次未读完」。
            return caseRecoveryReports.get(caseId) ?? null;
        }
        recordRecoveryReport(report);
        return caseRecoveryReports.get(caseId) ?? null;
    }
    catch (error) {
        // 失败必须撤销幂等标记：否则一次异常会让该案件整个会话都不再恢复、不再对账、也不再提示
        recoveredCaseIds.delete(caseId);
        console.warn(`案件 ${caseId} 的索引恢复/对账失败：`, error);
        return null;
    }
}
/** 只读最近一次结果，不触发恢复（调试与内部复用） */
export function getLastRecoveryReport(caseId) {
    if (caseId) {
        return caseRecoveryReports.get(caseId) ?? null;
    }
    return mergedRecoveryReport;
}
/**
 * 取报告：带 `caseId` 时自身幂等触发一次恢复（拉取即触发，时序窗口不存在），
 * 不带 `caseId` 时返回跨案件汇总（启动阶段恒为 null）。
 */
export function getOrRecoverReport(caseId) {
    if (caseId) {
        return ensureCaseRecovered(caseId);
    }
    return mergedRecoveryReport;
}
export function stopIndexingRuntime() {
    stopIndexingScheduler();
    indexingRuntimeInitialized = false;
}
export function addProgressListener(listener) {
    progressListeners.add(listener);
    return () => progressListeners.delete(listener);
}
function emitProgressEvent(event) {
    // 进度事件节流：相同 stage 在 200ms 内仅发送最近一次事件
    // completed 阶段不节流，保证完成通知即时送达
    if (event.stage !== 'completed') {
        const now = Date.now();
        const lastTime = lastProgressEmitTime.get(event.stage);
        if (lastTime !== undefined && now - lastTime < PROGRESS_THROTTLE_MS) {
            return;
        }
        lastProgressEmitTime.set(event.stage, now);
    }
    for (const listener of progressListeners) {
        try {
            listener(event);
        }
        catch (error) {
            console.error('进度事件监听器错误:', error);
        }
    }
    try {
        const windows = BrowserWindow.getAllWindows();
        for (const win of windows) {
            if (!win.isDestroyed()) {
                win.webContents.send('scan-progress', event);
            }
        }
    }
    catch {
        // 忽略窗口通信错误
    }
}
export function getCaseScanState(caseId) {
    return caseScanStates.get(caseId);
}
export function getAllScanStates() {
    return Array.from(caseScanStates.values());
}
const applyQueues = new Map();
/**
 * 按案件串行落地变更。
 *
 * 文件监听与写入侧登记是两个独立入口，`registerDocuments` 的「先查后插」挡不住并发
 * （knowledge_documents 没有 (case_id, source_file_path) 唯一约束），撞上就是同一份
 * 材料两条记录：OCR 两遍、向量两份。串行化成本远低于补一条带存量清洗的迁移。
 */
function runExclusivePerCase(caseId, task) {
    const previous = applyQueues.get(caseId) ?? Promise.resolve();
    const next = previous.then(task, task);
    const tail = next.catch(() => undefined);
    applyQueues.set(caseId, tail);
    void tail.then(() => {
        if (applyQueues.get(caseId) === tail)
            applyQueues.delete(caseId);
    });
    return next;
}
/**
 * 变更集落地：登记 → 标记删除 → 标记过期 → 调度索引 → 广播完成。
 *
 * 文件监听与写入侧登记共用这一条序列：两处各写一份，改一边忘一边就是下一次事故。
 * 返回本轮调度到的待索引文档数。
 */
async function applyFileChanges(caseId, directoryPath, changes) {
    await registerDocuments(caseId, directoryPath, changes, (event) => {
        emitProgressEvent(event);
    });
    await markDeletedDocuments(changes);
    await markStaleDocuments(changes);
    const scheduledCount = await scheduleReindex(caseId);
    const addedCount = changes.filter((c) => c.type === 'add').length;
    const changedCount = changes.filter((c) => c.type === 'change').length;
    const deletedCount = changes.filter((c) => c.type === 'delete').length;
    emitProgressEvent({
        caseId,
        stage: 'completed',
        progress: 100,
        processedFiles: changes.length,
        message: `文件变更处理完成：新增 ${addedCount}，修改 ${changedCount}，删除 ${deletedCount}，已调度 ${scheduledCount} 个索引任务`
    });
    return scheduledCount;
}
const handleFileChanges = async (changes, caseId) => {
    const state = caseScanStates.get(caseId);
    if (!state)
        return;
    // 验证案件仍存在于数据库，防止案件已删除时外键约束失败
    const caseRecord = getCase(caseId);
    if (!caseRecord) {
        console.warn(`案件 ${caseId} 已不存在于数据库，停止文件监听并清理状态`);
        stopScanForCase(caseId);
        return;
    }
    console.info(`处理案件 ${caseId} 的 ${changes.length} 个文件变更`);
    try {
        await runExclusivePerCase(caseId, () => applyFileChanges(caseId, state.directoryPath, changes));
    }
    catch (error) {
        console.error(`处理文件变更失败: ${caseId}`, error);
    }
};
/**
 * 写入侧主动登记：应用自己把文件写进案件目录后，由写入方直接告知路径。
 *
 * 为什么不能只靠 fs.watch：Windows 下批量写入（拖入文件夹 = 同步递归复制）会整批
 * 丢掉 add 事件，变更集为空时既不登记也不阅读。监听退回兜底「外部工具的写入」这个角色。
 */
export async function ingestWrittenPaths(writtenPaths) {
    const collected = new Map();
    for (const writtenPath of writtenPaths) {
        // 展开的根目录自身不受 scanDirectory 内层排除规则约束，必须与监听同口径先拦一次
        if (isExcludedName(basename(writtenPath)))
            continue;
        const owner = findCaseOwningPath(writtenPath);
        if (!owner)
            continue;
        // 展开：目录复用扫描口径（排除规则 / 扩展名白名单 / 深度），单文件只看扩展名
        let absolutePaths = [];
        try {
            const stats = await stat(writtenPath);
            if (stats.isDirectory()) {
                const { files } = await scanDirectory(writtenPath);
                absolutePaths = Array.from(files.values());
            }
            else if (stats.isFile() &&
                isSupportedFile(writtenPath) &&
                // 写入侧登记是「应用自己落盘」的自动通道，同样不接视频：
                // 视频只在用户点名时读，不能因为某个功能把文件写进案卷目录就顺手读掉
                !isVideoReadableFile(writtenPath)) {
                absolutePaths = [writtenPath];
            }
        }
        catch {
            // 路径已被移走或删除：交回文件监听与手动扫描兜底
            continue;
        }
        const bucket = collected.get(owner.id) ?? {
            directoryPath: owner.workspacePath,
            changes: []
        };
        collected.set(owner.id, bucket);
        const seen = new Set(bucket.changes.map((change) => change.filePath));
        for (const absolutePath of absolutePaths) {
            const filePath = relative(owner.workspacePath, absolutePath);
            if (!filePath || filePath === '..' || filePath.startsWith(`..${sep}`))
                continue;
            if (isExcludedPath(filePath) || seen.has(filePath))
                continue;
            seen.add(filePath);
            bucket.changes.push({ type: 'add', filePath, absolutePath });
        }
    }
    const result = { fileCount: 0, scheduledCount: 0 };
    for (const [caseId, bucket] of collected) {
        if (bucket.changes.length === 0)
            continue;
        if (!getCase(caseId))
            continue;
        console.info(`写入侧登记案件 ${caseId} 的 ${bucket.changes.length} 个文件`);
        try {
            result.scheduledCount += await runExclusivePerCase(caseId, () => applyFileChanges(caseId, bucket.directoryPath, bucket.changes));
            result.fileCount += bucket.changes.length;
        }
        catch (error) {
            console.error(`写入侧登记失败: ${caseId}`, error);
        }
    }
    return result;
}
let watcherBindingsReady = false;
/**
 * 把文件监听的变更/淘汰回调接到扫描状态上。
 *
 * 必须在第一次启动监听之前完成，因此不放在模块顶层：fileWatcher → knowledgeScanningService
 * → caseService → scanService → scanning/index 是一条真实存在的循环，当 fileWatcher 先被加载时，
 * 顶层调用会撞上 fileWatcherManager 的 TDZ（Cannot access before initialization），主进程直接起不来。
 * 延迟到首次启动扫描时绑定，此时两者都已初始化完成。
 */
function ensureWatcherBindings() {
    if (watcherBindingsReady)
        return;
    watcherBindingsReady = true;
    fileWatcherManager.setChangeHandler(handleFileChanges);
    // 监听名额淘汰：句柄在 fileWatcherManager 里被释放时，把结果写回对外状态。
    // 不写回的话，被淘汰案件会一直显示 isWatching=true，用户看得到“在扫描”、实际已停。
    fileWatcherManager.setEvictionHandler((caseId, reason) => {
        const state = caseScanStates.get(caseId);
        if (!state)
            return;
        state.isWatching = false;
        state.watchError = reason;
        state.status = 'idle';
        console.warn(`案件 ${caseId} 的文件监听已被释放: ${reason}`);
    });
}
export async function initiateScanForCase(caseId, directoryPath, options = {}) {
    initializeIndexingRuntime();
    ensureWatcherBindings();
    registerCaseDirectory(caseId, directoryPath);
    // 恢复与对账必须在库可用之后、且在让出事件循环之前完成：
    // 这里到 ensureCaseRecovered 返回之间没有 await（详见 Design Notes）
    ensureCaseRecovered(caseId);
    console.info(`开始初始化案件扫描: ${caseId}`);
    caseScanStates.set(caseId, {
        caseId,
        directoryPath,
        status: 'scanning',
        isWatching: false
    });
    const result = await executeStartupScan(caseId, directoryPath, options, (event) => {
        emitProgressEvent(event);
    });
    const scheduledCount = await scheduleReindex(caseId);
    if (scheduledCount > 0) {
        console.info(`案件 ${caseId} 启动扫描后调度了 ${scheduledCount} 个索引任务`);
    }
    // 终态任务保留策略：启动扫描时顺带清理该案件的历史终态任务，避免无界膨胀
    pruneKnowledgeIndexJobs(caseId);
    const state = caseScanStates.get(caseId);
    if (!state) {
        // 扫描期间渲染进程已重建（stopAllScans 清空了状态）：这批结果连同监听一起作废。
        // 若在这里照旧建监听，会留下一个 handleFileChanges 永远早退、却仍占着句柄的 watcher，
        // 等到被 LRU 淘汰之前全程无信号，正是本故事要消灭的症状。
        console.info(`案件 ${caseId} 的启动扫描结果已作废（会话已结束），跳过文件监听建立`);
        return result;
    }
    state.status = 'watching';
    state.lastScannedAt = result.finishedAt;
    state.lastScanResult = result;
    const watchStarted = startFileWatcher(caseId, directoryPath);
    state.isWatching = watchStarted;
    if (!watchStarted) {
        state.watchError = '文件监听启动失败';
    }
    return result;
}
export async function triggerManualScan(caseId, directoryPath, options = {}) {
    initializeIndexingRuntime();
    registerCaseDirectory(caseId, directoryPath);
    // 恢复与对账要早于「正在扫描中」早退：手动扫描被挡下时也不能跳过恢复
    ensureCaseRecovered(caseId);
    const state = caseScanStates.get(caseId);
    if (state?.status === 'scanning') {
        return {
            caseId,
            startedAt: new Date(),
            finishedAt: new Date(),
            addedCount: 0,
            changedCount: 0,
            deletedCount: 0,
            skippedCount: 0,
            scannedFileCount: 0,
            errorCount: 1,
            changes: [],
            errors: [{ filePath: directoryPath, error: '正在扫描中，请稍候' }]
        };
    }
    caseScanStates.set(caseId, {
        caseId,
        directoryPath,
        status: 'scanning',
        isWatching: state?.isWatching ?? false
    });
    const result = await executeStartupScan(caseId, directoryPath, options, (event) => {
        emitProgressEvent(event);
    });
    const scheduledCount = await scheduleReindex(caseId);
    if (scheduledCount > 0) {
        console.info(`案件 ${caseId} 手动扫描后调度了 ${scheduledCount} 个索引任务`);
    }
    // 终态任务保留策略：手动扫描时顺带清理该案件的历史终态任务，避免无界膨胀
    pruneKnowledgeIndexJobs(caseId);
    const currentState = caseScanStates.get(caseId);
    if (currentState) {
        currentState.status = currentState.isWatching ? 'watching' : 'idle';
        currentState.lastScannedAt = result.finishedAt;
        currentState.lastScanResult = result;
    }
    return result;
}
export function stopScanForCase(caseId) {
    stopFileWatcher(caseId);
    unregisterCaseDirectory(caseId);
    caseScanStates.delete(caseId);
}
/**
 * 全局清理：当前只有单窗口使用（渲染层未调用 window.createNew），因此按全局处理。
 * 若接入多窗口，需要改为按 webContents 维度清理，否则主窗口重载会连带清掉
 * 其他窗口正在监听的案件，那边界面仍显示“在监听”，又回到两边分叉。
 */
export function stopAllScans() {
    stopAllFileWatchers();
    for (const caseId of caseScanStates.keys()) {
        unregisterCaseDirectory(caseId);
    }
    caseScanStates.clear();
}
export async function scheduleReindex(caseId, force = false) {
    initializeIndexingRuntime();
    // Embedding 门控（主闸）：没有可用的阅读模型时整条索引链路空转。
    // 否则文字索引照常成功（解析→分块→FTS5），只有向量索引在 job 内被 try/catch 吞掉，
    // 用户看到「材料已读完」，库里却没有一条向量。返回 0 让上层
    // `已调度 N 个索引任务` 如实变 0，不伪造进度；也刻意不注册活跃案件，
    // 免得 pump 的 activeCaseIds 把该库捞进建 job 的范围。
    const embeddingReadiness = getEmbeddingReadiness();
    if (!embeddingReadiness.ready) {
        console.info(`[scanning] 未配置可用的 Embedding 模型（${embeddingReadiness.reason}），跳过索引调度`);
        return 0;
    }
    // P1-R：「重新阅读」（indexing.scheduleReindex → enqueueReindex）不经过扫描入口，
    // 全新进程里该库从未被 registerCaseDirectory 注册，pump 的 activeCaseIds 为空，
    // createPendingJobsBatch 会把全部候选过滤掉（日志统计到待索引文档但 job 恒 0）。
    // 因此在调度前显式注册该库工作区——与扫描入口同口径，幂等。
    // 不改 createPendingJobsBatch 的活跃案件口径（那是调度器的既有语义）。
    if (caseId) {
        const workspaceDirectory = getCase(caseId)?.workspacePath;
        if (workspaceDirectory) {
            registerCaseDirectory(caseId, workspaceDirectory);
        }
    }
    if (force && caseId) {
        const caseDocuments = listCaseFileDocuments(caseId).filter((doc) => doc.status !== 'deleted');
        for (const doc of caseDocuments) {
            // 视频不进「全部重新阅读」：一次视频阅读是几十分钟起步的本机开销，
            // 只能由用户逐个点「加入阅读」发起，不能混在批量动作里顺手重跑。
            if (isVideoReadableFile(doc.sourceFilePath ?? doc.sourceFileName ?? ''))
                continue;
            updateKnowledgeDocument(doc.id, {
                status: doc.currentIndexVersion ? 'stale' : 'pending',
                updatedAt: new Date()
            });
        }
    }
    // 流式调度：不再一次性创建所有 job，仅统计待索引文档数量。
    // job 的创建交由 pumpScheduler → createPendingJobsBatch 按需完成。
    const docsToIndex = listDocumentsForReindex(caseId);
    const scheduledCount = docsToIndex.length;
    if (scheduledCount > 0) {
        wakeIndexingScheduler();
    }
    console.info(`已统计 ${scheduledCount} 个待索引文档（job 将在调度器运行时按需创建）`);
    return scheduledCount;
}
/**
 * Embedding 配置落地后回头补读（自愈）。
 *
 * 为什么需要：没有阅读模型时 `scheduleReindex` 被主闸一律挡回 0，材料一直停在待索引；
 * 用户后来配好了模型却没人再排一次，就变成「配好了也不读」的必经阻塞。
 *
 * 唤醒范围只取「用户已经打开过」的库：
 * - 调度器已注册的活跃案件（扫描入口/重排入口注册过）；
 * - 已初始化过的工作区库（`listKnowledgeDbs` 只返回 hasWorkspaceDb 的库，不会为全量案件建库）。
 * 两者取并集是为了覆盖「主闸先于 registerCaseDirectory 返回」的情形——主闸不注册案件，
 * 只靠注册名单会漏掉「导入文件但从未扫描」的库。
 *
 * `scheduleReindex` 自带注册、统计与 `wakeIndexingScheduler`，逐个案件幂等；
 * 单个案件失败只 warn，不打断保存动作。
 */
export async function resumeIndexingAfterEmbeddingConfigured() {
    if (!getEmbeddingReadiness().ready) {
        return 0;
    }
    const caseIds = new Set(listRegisteredCaseIds());
    try {
        for (const entry of listKnowledgeDbs()) {
            caseIds.add(entry.caseId);
        }
    }
    catch (error) {
        // 主库不可用（未登录/尚未初始化）时只依赖已注册名单，不影响保存
        console.warn('[scanning] 枚举已打开工作区失败，仅按已注册案件补读：', error);
    }
    let scheduledTotal = 0;
    let resumedCaseCount = 0;
    for (const caseId of caseIds) {
        try {
            const count = await scheduleReindex(caseId);
            if (count > 0) {
                resumedCaseCount += 1;
                scheduledTotal += count;
            }
        }
        catch (error) {
            // 单个案件失败（库损坏/文件缺失）不得影响其它案件与配置保存本身
            console.warn(`[scanning] 案件 ${caseId} 的索引补读失败：`, error);
        }
    }
    if (resumedCaseCount > 0) {
        console.info(`[scanning] 已配置 Embedding，重新排入 ${resumedCaseCount} 个案件的索引（共 ${scheduledTotal} 份材料）`);
    }
    return scheduledTotal;
}
export function getScanStatusSummary(caseId) {
    const state = caseScanStates.get(caseId);
    if (!state)
        return null;
    return {
        status: state.status,
        lastScannedAt: state.lastScannedAt,
        documentCounts: getCaseDocumentStatusCounts(caseId)
    };
}
export function getCaseIndexStatusSummary(caseId) {
    return getCaseIndexingStatus(caseId);
}
/**
 * 进入材料页时的复核：上次被挡住的记录是「那一刻资源不够」的快照，而磁盘余量与
 * 可用内存都会自己变好。这里重新判一次，条件满足就重新排队，用户不需要去点「重新阅读
 * 全部材料」来修一个已经消失的问题。
 *
 * 无论本轮复活份数是否为 0，都走一次调度：库里可能还躺着 pending/stale 但所在库未
 * 激活的孤儿文档（历史遗留、切库时目录被注销等），它们不是复活候选（复核只认 failed），
 * 却同样需要目录被注册 + 调度器被唤醒才会被 pump 建 job。`scheduleReindex` 自身幂等：
 * 先注册该库目录，仅当确有待索引文档时才重置游标并唤醒，清单为空即空转返回 0。
 *
 * 返回复活份数（供调用方按需提示），调度是否发生不以此返回值门控。
 */
export async function recheckAdmissionFailures(caseId) {
    const revived = await recheckRejectedDocuments(caseId);
    await scheduleReindex(caseId);
    return revived;
}
export function pauseCaseIndexingByCaseId(caseId, persist = true) {
    pauseCaseIndexing(caseId, persist);
    return { paused: isCaseIndexingPaused(caseId) };
}
export function resumeCaseIndexingByCaseId(caseId) {
    resumeCaseIndexing(caseId);
    return { paused: isCaseIndexingPaused(caseId) };
}
export { isSupportedFile, SUPPORTED_EXTENSIONS } from './scanTypes.js';
export { computeFileHash, executeStartupScan, scanDirectory } from './startupScanner.js';
export { startFileWatcher, stopFileWatcher, stopAllFileWatchers } from './fileWatcher.js';
