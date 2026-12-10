import { stat } from 'fs/promises';
import { join, extname, basename } from 'path';
import { and, eq } from 'drizzle-orm';
import { getCase } from '../services/caseService.js';
import { getKnowledgeDbForCaseId } from '../services/knowledgeWorkspaceDb.js';
import { chooseTextStorageNotice, readPdfTruncation } from '../services/admission.shared.js';
import { sumCaseTextOccupancy, sumDocumentChunkChars } from '../services/admissionProbes.js';
import { MAX_CASE_TEXT_CHARS } from '../../shared/admissionLimits.js';
import { knowledgeChunks } from '../db/schema/index.js';
import { generateEmbeddings } from '../ai/embeddings.js';
import { createLanceDBAdapter } from '../vectorStore/lancedb.js';
import { encodeSparseForChunk } from './sparseEmbedding.js';
import { buildVectorUpsertItem } from './sparseEmbedding.shared.js';
import { chunkBySize, EMBEDDING_BATCH_SIZE, mapEmbeddingBatches } from './embeddingBatch.shared.js';
import { createKnowledgeIndexJobIfAbsent, findActiveIndexJobByDocumentId, getCaseIndexJobSummary, getKnowledgeDocument, getKnowledgeIndexJob, listDocumentsForReindex, listPendingIndexJobs, listRunningIndexJobs, markRecoverableJobsFailed, updateKnowledgeDocument, updateKnowledgeIndexJob } from '../services/knowledgeScanningService.js';
import { activateStagedDocumentChunks, discardStagedDocumentChunks, stageDocumentChunks } from '../services/chunkingService.js';
import { parseAndNormalize } from '../knowledge/parsers/index.js';
import { computeFileHash } from '../knowledge/scanning/startupScanner.js';
import { generateId } from '../utils/id.js';
import { MAX_CONCURRENT_JOBS, createSchedulerSnapshot, pickSchedulableJobs, isDeadlockForActiveCases } from './jobScheduler.shared.js';
import { buildChunkVersionTransitionPlan } from './chunkVersioning.shared.js';
import { mergeProgressMessage, summarizeFailedPages, PROGRESS_MESSAGE_MAX_LENGTH, VIDEO_STAGE_PROGRESS } from './taskProgress.shared.js';
import { buildRecoveryReport } from './jobRecovery.shared.js';
import { pruneDocumentVersionVectors, pruneOrphanVectors } from './chunkVectorCleanup.js';
import { isImageFile } from '../knowledge-engine/parsing/index.js';
import { isVideoReadableFile } from '../../shared/knowledgeReadableTypes.shared.js';
import { READING_DOCUMENT_STATUSES } from '../../shared/readProgressStatus.shared.js';
import { getOnnxInferenceClient } from '../knowledge-engine/worker/onnxWorkerClient.js';
import { getGlobalModelManager } from '../knowledge-engine/index.js';
import { getOrCreateKnowledgeEngine } from '../services/knowledgeIntegrationService.js';
import { enrichChunks as enrichChunkLabels } from '../knowledge/chunking/chunkLabelEnricher.js';
import { ocrImageDocument, ocrPdfAndMerge } from './jobExecutor/jobOcr.js';
import { digestVideoForIndexing } from './jobExecutor/jobVideo.js';
import { updateDocumentMetadataAfterParsing } from './jobExecutor/jobMetadata.js';
import { tryImportLegacyFinancialSheets, persistSpreadsheetTables } from './jobExecutor/jobSpreadsheet.js';
import { persistPausedState, loadPausedStateForCase } from './indexingPausedState.js';
import { evaluateIndexingCompletion, emitIndexingCompletedNotification } from './indexingCompletionNotifier.js';
const STAGE_PROGRESS = {
    hashing: 5,
    // parsing 的 15 与 normalizing 的 30 之间（15..29）被 OCR 页进度占用：
    // 区间映射见 taskProgress.shared.ts 的 pageProgressValue，两处改一处必须改另一处
    parsing: 15,
    normalizing: 30,
    chunking: 50,
    anchoring: 65,
    embedding: 80,
    fts: 90,
    finalizing: 100
};
const STAGE_DOCUMENT_STATUS = {
    hashing: 'parsing',
    parsing: 'parsing',
    normalizing: 'parsing',
    chunking: 'chunking',
    anchoring: 'indexing',
    embedding: 'indexing',
    fts: 'indexing',
    finalizing: 'indexing'
};
const runningJobs = new Map();
const knownCaseDirectories = new Map();
const pausedCases = new Set();
const activeIndexedCases = new Set();
const completionNotifiedCases = new Set();
let schedulerStarted = false;
let activeQueryCount = 0;
let pumpScheduled = false;
const JOB_CREATION_BATCH_SIZE = 20;
// ─── P05-W09 (a)：BrowserWindow 广播改为本插件轮询面 ─────────────────────────
// 状态变更不再 webContents.send，写入内存快照+递增版本号；
// 消费方是本插件的轮询面（materials.status() 计数 / HTTP 路由），删全部 window 依赖。
const documentStatusSnapshot = new Map();
let uiSnapshotRevision = 0;
function publishDocumentStatus(documentId, status, extra = {}) {
    uiSnapshotRevision += 1;
    documentStatusSnapshot.set(String(documentId), {
        status,
        progress: extra.progress ?? documentStatusSnapshot.get(String(documentId))?.progress ?? null,
        progressMessage: extra.progressMessage ?? documentStatusSnapshot.get(String(documentId))?.progressMessage ?? null,
        updatedAt: Date.now()
    });
}
/** 轮询面：快照版本号（消费方据此判断有无新变更） */
export function getIndexingUiSnapshotRevision() {
    return uiSnapshotRevision;
}
/** 轮询面：读全量文档状态快照（materials.status() 计数消费） */
export function listDocumentStatusSnapshot() {
    return Object.fromEntries(documentStatusSnapshot);
}
// ─── P05-W09 (b)：parse worker 注入点（P05-W15 材料解析 worker）──────────────
// 未注入时具名跳过解析阶段，不建假任务（不继续 chunking/embedding/fts）。
let parseWorker = null;
export function setParseWorker(worker) {
    parseWorker = worker;
}
/**
 * 按需创建一批索引任务（流式调度核心）。
 * 每次从待索引文档列表头部取 batchSize 个创建 job；列表按文档状态过滤会动态缩短，
 * 不可用游标记住"上次取到哪"（越界游标会让剩余文档永不建任务，曾致批次交界处调度空转）。
 * 重复创建由 DB 部分唯一索引拒绝，天然幂等，多扫几份已在途的文档也无副作用。
 */
function createPendingJobsBatch(batchSize, activeCaseIds) {
    // P05-W09 (c)：删除原「embedding 未就绪一律不建 job」的门控（原 77–83 行）——
    // 那会导致连正文 FTS 也建不了。解析/位置/FTS 完成即可建任务可查；
    // embedding/sparse 未就绪不阻断，状态分开显示（向量缺失由各阶段降级并具名提示）。
    const activeCaseIdSet = new Set(activeCaseIds);
    const docsToIndex = listDocumentsForReindex().filter((doc) => activeCaseIdSet.has(doc.caseId));
    if (docsToIndex.length === 0) {
        return 0;
    }
    let createdCount = 0;
    for (const doc of docsToIndex.slice(0, batchSize)) {
        // 防重竞态收口：多 pump/多进程并发下重复创建由 DB 部分唯一索引拒绝（changes===0），
        // 无需先读后判的非原子窗口，从源头消除重复 job
        const created = createKnowledgeIndexJobIfAbsent({
            caseId: doc.caseId,
            documentId: doc.id,
            status: 'pending',
            fileHash: doc.fileHash,
            progress: 0,
            // 状态分开显示：向量模型未就绪时先建可查的解析/FTS 索引，向量后补
            progressMessage: '等待调度（向量模型未就绪时先建全文索引，向量后补）',
            createdAt: new Date()
        });
        if (created) {
            createdCount++;
        }
    }
    if (createdCount > 0) {
        console.info(`[jobScheduler] 按需创建 ${createdCount}/${docsToIndex.length} 个索引任务`);
    }
    return createdCount;
}
export function registerCaseDirectory(caseId, directoryPath) {
    knownCaseDirectories.set(caseId, directoryPath);
    if (loadPausedStateForCase(caseId, directoryPath)) {
        pausedCases.add(caseId);
    }
    else {
        pausedCases.delete(caseId);
    }
}
/** 案件目录是否已注册（= 用户已打开该案件）：重试的 `caseActive` 判据直接复用调度器事实 */
export function isCaseDirectoryRegistered(caseId) {
    return knownCaseDirectories.has(caseId);
}
/**
 * 当前活跃（已注册）的案件列表。
 *
 * 供「Embedding 配好后回头补读」用：未配置阅读模型期间 scheduleReindex 一律被门控
 * 挡回 0，这些库的待索引状态原封不动留在库里；配置落地后按这份名单重新排一次即可接上。
 * 只返回内存里的活跃案件，不做任何持久化枚举——不在名单里的库不应因一次保存动作被惊动。
 */
export function listRegisteredCaseIds() {
    return Array.from(knownCaseDirectories.keys());
}
let recoveryReportSink = null;
export function setRecoveryReportSink(sink) {
    recoveryReportSink = sink;
}
/**
 * 僵尸自愈结果上报。
 *
 * 一次 sweep 可能跨案件（`listRunningIndexJobs()` 无参时看所有已初始化的库），
 * 所以逐案上报：per-case 条目只该带本案件的份数，否则案件页会提示别的案件的数字。
 */
function reportZombieRecovery(zombieJobs) {
    for (const caseId of new Set(zombieJobs.map((job) => job.caseId))) {
        recoveryReportSink?.(buildRecoveryReport(zombieJobs.filter((job) => job.caseId === caseId)));
    }
}
export function unregisterCaseDirectory(caseId) {
    knownCaseDirectories.delete(caseId);
    // 执行权绑定案件打开状态：退出案件即中止运行中任务。视频拆解响应信号后
    // 归一 cancelled → 回 pending，再进案件按断点续跑缓存恢复；OCR 等短任务
    // 不响应 abort，由 stopCaseScan 等其落定后再关库，不会写出报错。
    // 刻意不放进 pauseCaseIndexing：用户手动暂停只停调度、不打断运行中任务（LEAK-2 口径）
    for (const running of runningJobs.values()) {
        if (running.caseId === caseId) {
            running.abort.abort();
        }
    }
}
/**
 * 等待某案件全部运行中任务落定（无论成败）。
 *
 * 退出案件关 workspace DB 前必须先等：被中止的任务还要写一次「回 pending」
 * 终态，先关库会让这次写回失败、留下僵尸 running。
 */
export function waitForCaseJobsToSettle(caseId) {
    const jobs = Array.from(runningJobs.values()).filter((job) => job.caseId === caseId);
    return Promise.allSettled(jobs.map((job) => job.promise)).then(() => undefined);
}
export async function cancelCaseIndexing(caseId) {
    pausedCases.add(caseId);
    completionNotifiedCases.delete(caseId);
    activeIndexedCases.delete(caseId);
    // P05-W09 (d)：原顺序「先 await promise 后 unregister→abort」是反的——
    // 等进程自己跑完不算取消。改为：先逐本 case running 作业 abort，
    // 再 await waitForCaseJobsToSettle 等落定，然后把 DB 中仍 running 的作业持久标
    // cancelled/interrupted（非视频 parse/OCR/embedding 全传同一 signal）。
    for (const running of runningJobs.values()) {
        if (running.caseId === caseId) {
            running.abort.abort();
        }
    }
    await waitForCaseJobsToSettle(caseId);
    // 持久标终态：settle 后 DB 里仍 running 的作业（执行器已不在）标 cancelled/interrupted
    for (const job of listRunningIndexJobs(caseId)) {
        if (!runningJobs.has(job.id)) {
            updateKnowledgeIndexJob(job.id, {
                status: 'cancelled',
                progressMessage: '已取消（中断）',
                completedAt: new Date(),
                errorCode: 'INTERRUPTED',
                errorMessage: null
            });
        }
    }
    unregisterCaseDirectory(caseId);
    pausedCases.delete(caseId);
}
export function startIndexingScheduler() {
    schedulerStarted = true;
    wakeIndexingScheduler();
}
export function stopIndexingScheduler() {
    schedulerStarted = false;
}
export function wakeIndexingScheduler() {
    if (!schedulerStarted || pumpScheduled) {
        return;
    }
    console.log('[jobScheduler] wakeIndexingScheduler 触发');
    pumpScheduled = true;
    setImmediate(() => {
        pumpScheduled = false;
        void pumpScheduler();
    });
}
export function notifyKnowledgeQueryStarted() {
    activeQueryCount += 1;
}
export function notifyKnowledgeQueryFinished() {
    activeQueryCount = Math.max(0, activeQueryCount - 1);
    wakeIndexingScheduler();
}
export function getIndexingSchedulerSnapshot() {
    return createSchedulerSnapshot({
        isStarted: schedulerStarted,
        activeQueryCount,
        runningJobIds: Array.from(runningJobs.keys()),
        runningCaseIds: Array.from(new Set(Array.from(runningJobs.values()).map((job) => job.caseId))),
        pausedCaseIds: Array.from(pausedCases)
    });
}
/**
 * 暂停案件索引调度。
 *
 * @param caseId - 案件 ID
 * @param persist - 是否持久化暂停状态（跨会话保留）。
 *   仅用户手动暂停应传 true；退出/切换案件等生命周期暂停传 false，
 *   否则再次进入案件会被误恢复为暂停状态。
 */
export function pauseCaseIndexing(caseId, persist = true) {
    pausedCases.add(caseId);
    if (persist) {
        persistPausedState(caseId, true, resolvePausedStateDirectory(caseId), 'user');
    }
}
export function resumeCaseIndexing(caseId) {
    const hadPause = pausedCases.delete(caseId);
    persistPausedState(caseId, false, resolvePausedStateDirectory(caseId));
    if (hadPause) {
        wakeIndexingScheduler();
    }
}
export function isCaseIndexingPaused(caseId) {
    return pausedCases.has(caseId);
}
export function getCaseIndexingStatus(caseId) {
    return {
        ...getCaseIndexJobSummary(caseId),
        scheduler: getIndexingSchedulerSnapshot()
    };
}
export function getRunningIndexJobs(caseId) {
    return listRunningIndexJobs(caseId);
}
/**
 * 用户手动停止阅读（右键「停止阅读」，仅视频）。
 *
 * 双路径：
 * - 运行中：标记用户停止意图 + abort。digestVideo 归一 cancelled 后由
 *   runIndexJob 把已读部分落库并写 stopped 终态（与生命周期暂停分流）；
 * - 排队中（pending job）：直接写终态，调度器不再领取。
 *
 * 无在途阅读任务时回 not_reading（幂等，不报错）。视频 guard 由 API 层负责。
 * 拆解已完成、管线只剩分块/嵌入时回 finishing：abort 已无监听点，如实告知
 * 「内容已识别完成，正在保存」，不让停止意图静默丢失。
 *
 * @param abortOnly - 仅删除文档等场景：只中断执行，不标记用户停止。
 *   否则拆解会把部分成果按「用户停止」落库，而文档行随即被删，只会插入孤儿数据。
 */
export function requestStopDocumentReading(documentId, abortOnly = false) {
    for (const running of runningJobs.values()) {
        if (running.documentId === documentId) {
            if (running.digestCompleted) {
                // 正文已完整识别：此时中止没有落点，只能等管线写完。
                // 不标记 userStopRequested，避免终态被误分流成 stopped 而丢掉完整内容
                return { outcome: 'finishing' };
            }
            if (!abortOnly) {
                running.stopIntent.userStopRequested = true;
            }
            running.abort.abort();
            // 拆解响应 abort 还要几秒（杀 ffmpeg / 落缓存），先给行尾悬停一句人话
            if (!abortOnly) {
                updateKnowledgeIndexJob(running.jobId, { progressMessage: '正在停止阅读…' });
            }
            return { outcome: 'stopping' };
        }
    }
    // 仅中断场景不碰文档/job 状态：调用方（删除流程）随后会把它们整体移除
    if (abortOnly) {
        return { outcome: 'not_reading' };
    }
    // 排队中（pending job）或僵尸 running（DB 有执行记录但本进程无执行器）：
    // 直接写终态，调度器不再领取
    const activeJob = findActiveIndexJobByDocumentId(documentId);
    if (activeJob) {
        updateKnowledgeIndexJob(activeJob.id, {
            status: 'cancelled',
            progressMessage: '已停止阅读',
            completedAt: new Date(),
            errorCode: null,
            errorMessage: null
        });
        updateKnowledgeDocument(documentId, { status: 'stopped', updatedAt: new Date() });
        emitDocumentStatusChanged(documentId, 'stopped');
        return { outcome: 'stopped' };
    }
    // 还在阅读态但 job 尚未按需创建（流式调度分批建 job）：直接写文档终态，
    // createPendingJobsBatch 只拾 pending/stale，stopped 不会再被建 job
    const doc = getKnowledgeDocument(documentId);
    if (doc && READING_DOCUMENT_STATUSES.has(doc.status)) {
        updateKnowledgeDocument(documentId, { status: 'stopped', updatedAt: new Date() });
        emitDocumentStatusChanged(documentId, 'stopped');
        return { outcome: 'stopped' };
    }
    return { outcome: 'not_reading' };
}
/**
 * 启动单个索引任务的执行（线程安全校验 + 运行状态记录）。
 */
function startJobExecution(jobId) {
    const job = getKnowledgeIndexJob(jobId);
    if (!job ||
        // 排队中被用户停止的 job 已写 cancelled：pump 的旧快照可能还选中它，这里拦住
        job.status !== 'pending' ||
        runningJobs.has(jobId) ||
        findActiveIndexJobByDocumentId(job.documentId, ['running'])?.id === jobId) {
        return;
    }
    activeIndexedCases.add(job.caseId);
    const abort = new AbortController();
    const stopIntent = { userStopRequested: false };
    const promise = runIndexJob(jobId, abort, stopIntent)
        .catch((error) => {
        console.error('[jobScheduler] pumpScheduler 未捕获异常', {
            jobId,
            error: error instanceof Error
                ? {
                    name: error.name,
                    message: error.message,
                    stack: error.stack?.split('\n').slice(0, 5).join('\n')
                }
                : String(error)
        });
        console.error(`索引任务执行失败: ${jobId}`, error);
    })
        .finally(() => {
        runningJobs.delete(jobId);
        maybeNotifyIndexingCompleted(job.caseId);
        wakeIndexingScheduler();
    });
    runningJobs.set(jobId, {
        jobId,
        caseId: job.caseId,
        documentId: job.documentId,
        promise,
        abort,
        stopIntent,
        digestCompleted: false
    });
}
async function pumpScheduler() {
    console.log('[jobScheduler] pumpScheduler 被调用', {
        schedulerStarted,
        activeQueryCount,
        runningJobsCount: runningJobs.size
    });
    if (!schedulerStarted || activeQueryCount > 0) {
        console.log('[jobScheduler] 调度器跳过', { schedulerStarted, activeQueryCount });
        return;
    }
    // 僵尸任务自愈：DB 中 running 但本进程无对应执行器的任务（异常路径残留）会
    // 永久命中 findActiveIndexJobByDocumentId 去重检查，导致文档无法重新索引
    const zombieJobs = listRunningIndexJobs().filter((job) => !runningJobs.has(job.id));
    if (zombieJobs.length > 0) {
        const recovered = markRecoverableJobsFailed(zombieJobs, 'INTERRUPTED', '任务执行器已不存在（僵尸任务），自动标记失败以便重试');
        console.warn(`[jobScheduler] 僵尸任务自愈：已清理 ${recovered} 个僵尸任务`);
        // 报告不能建立在返回值上：markRecoverableJobsFailed 只回条数，
        // 案件与文档清单必须取自同一批 zombieJobs
        reportZombieRecovery(zombieJobs);
    }
    const availableSlots = MAX_CONCURRENT_JOBS - runningJobs.size;
    if (availableSlots <= 0) {
        console.log('[jobScheduler] 无可用槽位', { availableSlots, runningJobsCount: runningJobs.size });
        return;
    }
    const pendingJobs = listPendingIndexJobs();
    console.log('[jobScheduler] 待处理任务', {
        pendingCount: pendingJobs.length,
        pendingJobIds: pendingJobs.slice(0, 5).map((j) => j.id)
    });
    // BUG8: 活跃案件 = 用户已打开且目录已注册的案件
    const activeCaseIds = Array.from(knownCaseDirectories.keys());
    // 流式调度：无 pending 任务时按需创建一批，避免一次性创建所有 job 阻塞主线程
    if (pendingJobs.length === 0) {
        const createdCount = createPendingJobsBatch(JOB_CREATION_BATCH_SIZE, activeCaseIds);
        if (createdCount > 0) {
            // 新创建了 job，重新查询 pending 列表
            const refreshedJobs = listPendingIndexJobs();
            if (refreshedJobs.length === 0) {
                console.log('[jobScheduler] 按需创建了任务但未查询到 pending 任务，可能已被消费');
                return;
            }
            // 用刷新后的列表继续调度逻辑
            const selected2 = pickSchedulableJobs({
                pendingJobs: refreshedJobs,
                runningCaseIds: Array.from(new Set(Array.from(runningJobs.values()).map((job) => job.caseId))),
                pausedCaseIds: Array.from(pausedCases),
                activeCaseIds,
                availableSlots
            });
            console.log('[jobScheduler] 流式调度选中任务', {
                selectedCount: selected2.length,
                selectedJobIds: selected2
            });
            for (const jobId of selected2) {
                startJobExecution(jobId);
            }
            return;
        }
    }
    const selected = pickSchedulableJobs({
        pendingJobs,
        runningCaseIds: Array.from(new Set(Array.from(runningJobs.values()).map((job) => job.caseId))),
        pausedCaseIds: Array.from(pausedCases),
        activeCaseIds,
        availableSlots
    });
    console.log('[jobScheduler] 选中任务', {
        selectedCount: selected.length,
        selectedJobIds: selected
    });
    // BUG: 死锁检测 —— 存在 pending job 但全来自非活跃案件时，回退为活跃案件创建新 job
    if (selected.length === 0 && isDeadlockForActiveCases(pendingJobs, activeCaseIds)) {
        console.log('[jobScheduler] 死锁检测：有 pending 但无活跃案件匹配，回退创建');
        const createdCount = createPendingJobsBatch(JOB_CREATION_BATCH_SIZE, activeCaseIds);
        if (createdCount > 0) {
            const refreshedJobs = listPendingIndexJobs();
            if (refreshedJobs.length > 0) {
                const selected2 = pickSchedulableJobs({
                    pendingJobs: refreshedJobs,
                    runningCaseIds: Array.from(new Set(Array.from(runningJobs.values()).map((job) => job.caseId))),
                    pausedCaseIds: Array.from(pausedCases),
                    activeCaseIds,
                    availableSlots
                });
                console.log('[jobScheduler] 死锁恢复选中任务', {
                    selectedCount: selected2.length,
                    selectedJobIds: selected2
                });
                for (const jobId of selected2) {
                    startJobExecution(jobId);
                }
            }
        }
        return;
    }
    for (const jobId of selected) {
        startJobExecution(jobId);
    }
}
async function runIndexJob(jobId, abort, stopIntent) {
    console.log('[jobScheduler] runIndexJob 开始', { jobId });
    const job = getKnowledgeIndexJob(jobId);
    if (!job) {
        console.warn('[jobScheduler] 任务不存在，跳过', { jobId });
        return;
    }
    let currentStage = job.stage ?? 'hashing';
    let stagedIndexVersion = null;
    // 用户停止且已产出部分成果：走完整管线落库，但终态分流为 stopped/cancelled；
    // 声明在 try 外：catch 里也要用它决定文档归位（不能回 stale 被自动续读）
    let stoppedPartial = false;
    const document = getKnowledgeDocument(job.documentId);
    if (!document) {
        console.warn('[jobScheduler] 关联文档不存在', { jobId, documentId: job.documentId });
        updateKnowledgeIndexJob(jobId, buildFailureUpdate('DOCUMENT_NOT_FOUND', '关联文档不存在'));
        return;
    }
    // stopped 只能由用户显式「继续阅读」触发（retryDocument 会先把状态归位 stale/pending）。
    // 元数据编辑等旁路若误建了 job，在这里拦下，防止违背停止意图自动重读整段视频
    if (document.status === 'stopped') {
        updateKnowledgeIndexJob(jobId, {
            status: 'cancelled',
            progressMessage: '已停止阅读',
            completedAt: new Date(),
            errorCode: null,
            errorMessage: null
        });
        return;
    }
    console.log('[jobScheduler] 文档信息', {
        jobId,
        documentId: document.id,
        caseId: document.caseId,
        sourceFilePath: document.sourceFilePath,
        status: document.status,
        knownCaseDirectories: Array.from(knownCaseDirectories.entries()).reduce((acc, [k, v]) => ({ ...acc, [k]: v }), {})
    });
    // 诊断信息：记录当前 ONNX Runtime 和模型管理器状态
    try {
        const onnxStatus = getOnnxInferenceClient().getStatus();
        const modelManager = getGlobalModelManager();
        const modelStatuses = modelManager?.getModelDownloadStatuses() ?? [];
        console.log('[jobScheduler] 引擎状态快照', {
            jobId,
            onnxRuntimeStatus: onnxStatus.status,
            onnxDegradedCapabilities: onnxStatus.degradedCapabilities,
            onnxInitError: onnxStatus.initializationError,
            onnxAvailableModels: onnxStatus.availableModels,
            modelStatuses: modelStatuses.map((m) => ({
                modelId: m.modelId,
                modelKind: m.modelKind,
                status: m.status
            }))
        });
    }
    catch (diagErr) {
        console.warn('[jobScheduler] 引擎状态获取失败（不影响索引）', {
            jobId,
            diagError: diagErr instanceof Error ? diagErr.message : String(diagErr)
        });
    }
    const previousIndexVersion = document.currentIndexVersion ?? null;
    const absolutePath = resolveDocumentPath(document.caseId, document.sourceFilePath);
    if (!absolutePath) {
        console.warn('[jobScheduler] 无法解析文档路径', {
            jobId,
            caseId: document.caseId,
            sourceFilePath: document.sourceFilePath,
            knownCaseDirectoriesCount: knownCaseDirectories.size,
            knownCaseDirectories: Array.from(knownCaseDirectories.entries()).reduce((acc, [k, v]) => ({ ...acc, [k]: v }), {}),
            caseWorkspacePath: getCase(document.caseId)?.workspacePath ?? null
        });
        updateKnowledgeIndexJob(jobId, buildFailureUpdate('CASE_DIRECTORY_MISSING', '案件目录尚未加载，暂无法执行索引'));
        updateKnowledgeDocument(document.id, { status: 'stale' });
        emitDocumentStatusChanged(document.id, 'stale');
        return;
    }
    console.log('[jobScheduler] 文档绝对路径已解析', { jobId, absolutePath });
    // 视频任务全程用它切「视频阶梯」与用户文案：拆解不在案件目录落任何档案文件，
    // sourceFilePath 仍指向视频本体（否则材料页会出现「视频 + 档案.md」两条重复）
    const isVideoDocument = isVideoReadableFile(absolutePath);
    try {
        const startedAt = new Date();
        updateKnowledgeIndexJob(jobId, {
            status: 'running',
            stage: 'hashing',
            progress: STAGE_PROGRESS.hashing,
            progressMessage: isVideoDocument ? '正在读取视频' : '正在校验文件哈希',
            startedAt,
            completedAt: null,
            errorCode: null,
            errorMessage: null
        });
        currentStage = 'hashing';
        updateDocumentForStage(document.id, 'hashing');
        const latestHash = await computeFileHash(absolutePath);
        // 与哈希同批取 size：从这里到解析之间还要等知识引擎初始化（可达秒级），
        // 归一化时用它核对文件是否已被改写，避免哈希与正文来自两个版本
        const hashedSize = (await stat(absolutePath)).size;
        // 确保知识引擎已完成初始化（OCR 模型、ONNX Runtime 等），
        // 避免调度器在引擎未就绪时就开始执行需要 OCR 的索引任务。
        // initialize() 是幂等的：已初始化时直接返回，不会重复执行。
        try {
            await getOrCreateKnowledgeEngine().initialize();
        }
        catch (engineInitErr) {
            console.warn('[jobScheduler] 知识引擎初始化未完成，OCR 可能降级', {
                jobId,
                error: engineInitErr instanceof Error ? engineInitErr.message : String(engineInitErr)
            });
            console.warn('[indexing] 知识引擎初始化未完成，OCR 功能可能降级:', engineInitErr);
        }
        await advanceStage(jobId, 'parsing', isVideoDocument ? '正在打开视频' : '正在解析文件', isVideoDocument ? VIDEO_STAGE_PROGRESS.parsing : undefined);
        currentStage = 'parsing';
        updateDocumentForStage(document.id, 'parsing', { fileHash: latestHash });
        let normalizedDoc;
        let parsedDocumentForSpreadsheetStorage;
        // 慢页与失败页诊断：pipeline 只返回数据，落库只发生在下面的成功终态写入点
        let ocrSlowPages;
        let ocrFailedPages;
        if (isVideoDocument) {
            // ── 视频文件路径：先拆解成「画面文字 + 说话内容」，再走既有 chunk/embedding ──
            // 限制与失败判定全在 digestVideo 内部完成；这里只负责状态回写与终态
            const videoOutcome = await digestVideoForIndexing({
                absolutePath,
                fileHash: latestHash,
                jobId,
                // 执行权绑定案件打开状态：退出案件时调度器经此控制器中止拆解，
                // 拆解归一 cancelled 后回 pending，再进案件按断点续跑缓存恢复
                signal: abort.signal,
                onProgressPersisted: (snapshot) => emitDocumentProgressChanged(document.id, snapshot.percent, snapshot.message)
            });
            if (videoOutcome.status === 'cancelled') {
                if (!stopIntent.userStopRequested) {
                    // 生命周期暂停（退出/切换案件）：交回队列重来，不把中断记成永久失败。
                    // 文档状态按 retryDocument 同口径归位，材料行不能停在「解析中」
                    const pausedStatus = document.currentIndexVersion ? 'stale' : 'pending';
                    updateKnowledgeDocument(document.id, { status: pausedStatus, updatedAt: new Date() });
                    emitDocumentStatusChanged(document.id, pausedStatus);
                    updateKnowledgeIndexJob(jobId, {
                        status: 'pending',
                        stage: 'parsing',
                        progress: VIDEO_STAGE_PROGRESS.hashing,
                        progressMessage: '等待重新开始'
                    });
                    return;
                }
                // 用户手动停止：已读部分不能白丢。有成果→走既有管线落库（终态分流
                // stopped/cancelled）；没成果→直接写 stopped，不自动续读，等用户「继续阅读」
                if (!videoOutcome.partial) {
                    updateKnowledgeDocument(document.id, { status: 'stopped', updatedAt: new Date() });
                    emitDocumentStatusChanged(document.id, 'stopped');
                    updateKnowledgeIndexJob(jobId, {
                        status: 'cancelled',
                        stage: 'parsing',
                        progressMessage: '已停止阅读',
                        completedAt: new Date(),
                        errorCode: null,
                        errorMessage: null
                    });
                    return;
                }
                normalizedDoc = videoOutcome.partial;
                stoppedPartial = true;
            }
            else if (videoOutcome.status === 'error') {
                const failedStatus = videoOutcome.missingFile ? 'deleted' : 'failed';
                updateKnowledgeDocument(document.id, { status: failedStatus, updatedAt: new Date() });
                emitDocumentStatusChanged(document.id, failedStatus);
                // 永久失败：扫描只拾 pending/stale，写 failed 后不会被自动重试
                updateKnowledgeIndexJob(jobId, buildFailureUpdate(videoOutcome.code, videoOutcome.message, currentStage));
                console.warn('[jobScheduler] 视频阅读失败', {
                    jobId,
                    documentId: document.id,
                    code: videoOutcome.code
                });
                return;
            }
            else {
                normalizedDoc = videoOutcome.document;
                // 拆解已完成：内容已完整识别，此后的停止请求不再打断（见 requestStopDocumentReading）
                const running = runningJobs.get(jobId);
                if (running)
                    running.digestCompleted = true;
            }
        }
        else if (isImageFile(absolutePath)) {
            // ── 图片文件路径：直接 OCR 识别，结果即为文档全文 ──
            // OCR 内部负责失败决策、状态回写与异常日志；此处仅处理失败终态
            const imageOcrResult = await ocrImageDocument({
                absolutePath,
                documentId: document.id,
                jobId
            });
            if (imageOcrResult.ocrStatus === 'failed') {
                console.error('[jobScheduler] 图片 OCR 返回失败状态', {
                    jobId,
                    absolutePath,
                    ocrStatus: imageOcrResult.ocrStatus
                });
                updateKnowledgeDocument(document.id, { status: 'failed', updatedAt: new Date() });
                emitDocumentStatusChanged(document.id, 'failed');
                updateKnowledgeIndexJob(jobId, buildFailureUpdate('OCR_FAILED', '图片 OCR 识别失败，请确认 OCR 引擎已就绪', currentStage));
                return;
            }
            // 从 OCR 结果构建归一化文档
            const ocrContent = imageOcrResult.contentBlocks.map((b) => b.content).join('\n');
            const fileStats = await stat(absolutePath);
            const fileExt = extname(absolutePath).toLowerCase();
            const imageMimeTypes = {
                '.jpg': 'image/jpeg',
                '.jpeg': 'image/jpeg',
                '.png': 'image/png',
                '.gif': 'image/gif',
                '.bmp': 'image/bmp',
                '.webp': 'image/webp'
            };
            normalizedDoc = {
                id: latestHash,
                sourceFilePath: absolutePath,
                sourceFileName: basename(absolutePath),
                mimeType: imageMimeTypes[fileExt] || 'application/octet-stream',
                fileSize: fileStats.size,
                fileHash: latestHash,
                content: ocrContent,
                charCount: ocrContent.length,
                contentBlocks: imageOcrResult.contentBlocks,
                normalizedAt: new Date()
            };
        }
        else {
            // ── 常规文件路径：解析 + 归一化 ──
            console.info(`[jobScheduler] 开始解析常规文件: ${absolutePath}`);
            // P05-W09 (b)：解析阶段接注入参数 parseWorker（P05-W15 材料解析 worker）；
            // 未注入时具名跳过解析阶段，不建假任务（不继续 chunking/embedding/fts）。
            // 非 video/OCR 链路同传本作业的 abort signal（取消真实解析而非「等进程跑完」）。
            let parseResult;
            if (!parseWorker) {
                parseResult = {
                    success: false,
                    errorCode: 'PARSE_WORKER_NOT_WIRED',
                    errorMessage: '材料解析 worker 未注入（P05-W15 未接线），具名跳过解析阶段'
                };
            }
            else {
                parseResult = await parseWorker.parse(absolutePath, latestHash, hashedSize, { signal: abort.signal });
            }
            if (!parseResult.success || !parseResult.document) {
                console.error('[jobScheduler] 文档解析失败', {
                    jobId,
                    absolutePath,
                    errorCode: parseResult.errorCode,
                    errorMessage: parseResult.errorMessage
                });
                console.error(`[jobScheduler] 解析失败 [${parseResult.errorCode}]: ${parseResult.errorMessage}, 文件: ${absolutePath}`);
                // UNSUPPORTED_TYPE 属于永久性失败（例如 .doc 格式），直接设为 failed，不触发重试
                if (parseResult.errorCode === 'UNSUPPORTED_TYPE') {
                    updateKnowledgeDocument(document.id, { status: 'failed', updatedAt: new Date() });
                    emitDocumentStatusChanged(document.id, 'failed');
                    updateKnowledgeIndexJob(jobId, buildFailureUpdate('UNSUPPORTED_TYPE', parseResult.errorMessage ?? '不支持此文件格式，请将 .doc 转换为 .docx', currentStage));
                    return;
                }
                throw new Error(parseResult.errorMessage || '文档解析失败');
            }
            normalizedDoc = parseResult.document;
            parsedDocumentForSpreadsheetStorage = parseResult.parsedDocument;
            // Legacy 兼容路径：旧 financial_sheets 导入仅保留历史结构化表能力，
            // Excel Knowledge Pipeline 2.0 MVP 不依赖 detectFinancialSheet() 作为新能力入口。
            if (parseResult.parsedDocument) {
                await tryImportLegacyFinancialSheets(document.caseId, document.id, parseResult.parsedDocument);
            }
            // parsing 阶段成功后，对 PDF 文件单独启动 OCR 状态追踪（不影响主索引流程）
            // OCR 内部处理失败降级与状态回写，异常不中断索引
            if (absolutePath.toLowerCase().endsWith('.pdf')) {
                const ocrMerged = await ocrPdfAndMerge({
                    absolutePath,
                    documentId: document.id,
                    normalizedDoc,
                    jobId
                });
                normalizedDoc = ocrMerged.document;
                ocrSlowPages = ocrMerged.slowPages;
                ocrFailedPages = ocrMerged.failedPages;
            }
        }
        await advanceStage(jobId, 'normalizing', isVideoDocument ? '正在整理文字' : '正在归一化文档结构', isVideoDocument ? VIDEO_STAGE_PROGRESS.normalizing : undefined);
        currentStage = 'normalizing';
        updateDocumentForStage(document.id, 'normalizing', { fileHash: latestHash });
        await updateDocumentMetadataAfterParsing(document.id, document.title, normalizedDoc);
        // 空文档（如无内容的 Excel）直接标记为已索引，避免进入 chunking 阶段抛出
        // "文档内容为空" 错误后文档状态回退为 stale 导致无限重试
        if (!normalizedDoc.content?.trim()) {
            const emptyCompletedAt = new Date();
            updateKnowledgeDocument(document.id, {
                status: 'indexed',
                fileHash: latestHash,
                currentIndexVersion: previousIndexVersion,
                chunkCount: 0,
                indexedAt: emptyCompletedAt,
                updatedAt: emptyCompletedAt
            });
            emitDocumentStatusChanged(document.id, 'indexed');
            updateKnowledgeIndexJob(jobId, {
                status: 'success',
                stage: 'normalizing',
                progress: 100,
                // 空正文也要带上缺页/慢页摘要：整份扫描件逐页 OCR 全失败时走的正是这条终态，
                // 只写「空文档」会把「哪几页没识别」吞掉，材料行就只剩一句看不懂的结论。
                progressMessage: mergeProgressMessage(isVideoDocument ? '视频里没有可读的文字，已跳过' : '空文档，无需索引', ocrSlowPages, PROGRESS_MESSAGE_MAX_LENGTH, summarizeFailedPages(ocrFailedPages)),
                fileHash: latestHash,
                chunkCount: 0,
                completedAt: emptyCompletedAt,
                errorCode: null,
                errorMessage: null
            });
            console.log('[jobScheduler] 空文档跳过索引', {
                jobId,
                documentId: document.id,
                caseId: document.caseId,
                sourceFilePath: document.sourceFilePath
            });
            return;
        }
        // ── A4：chunking 之前的配额与截断判定 ──
        // 配额口径 = 已入库 chunks 正文 + `case_files.parsed_text` + 本次待入库正文。
        // 导入与扫描是两套平行文件集却吃同一份 200MB 预算，chunking 之前新正文两侧都还不在，
        // 所以必须显式加上本次长度（见 story 7 的 Design Notes）。
        const incomingChars = normalizedDoc.content.length;
        // 重索引时本文件上一版的 chunks 还在库里，却马上会被新版本整体替换：
        // 不扣掉就等于把同一份正文算两遍（本案 120MB、其中某件 110MB → 120 + 110 > 200 误判超配额）
        const ownPreviousChars = sumDocumentChunkChars(document.id, document.caseId);
        const caseOccupancy = sumCaseTextOccupancy(document.caseId, incomingChars);
        const occupiedChars = caseOccupancy === null || ownPreviousChars === null
            ? null
            : Math.max(0, caseOccupancy - ownPreviousChars);
        const overTextQuota = occupiedChars !== null && occupiedChars > MAX_CASE_TEXT_CHARS;
        // 页数截断与字符截断分开留痕；两者都不影响「正文可用部分照常入库并索引」
        const { pageTruncated, textTruncated } = readPdfTruncation(parsedDocumentForSpreadsheetStorage?.metadata);
        // 降级阶梯只降不升：既超配额又截断时，先记「没建索引」（向量化才是真正没做的事）。
        // 具体记哪个码由 `admission.shared` 统一裁定，调度器只负责取数与执行。
        const quotaNotice = chooseTextStorageNotice({ overTextQuota, pageTruncated, textTruncated });
        // 文字版 PDF 从不进 OCR 管线，`pdfTextQuality` 在它身上永远是 null：不写的话
        // 「文本不完整」徽标永远不出现，截断只在 job 文案里能看到（见 story 7 的 AC）。
        // 截断属文本层质量问题，按 Design Notes 选定的载体写 insufficient（扫描件由 OCR 自己写）。
        if ((pageTruncated || textTruncated) && document.ocrStatus !== 'completed') {
            updateKnowledgeDocument(document.id, { pdfTextQuality: 'insufficient' });
        }
        if (overTextQuota) {
            console.warn('[jobScheduler] 超出单案解析文本配额，跳过向量化（正文仍入库）', {
                jobId,
                documentId: document.id,
                caseId: document.caseId,
                occupiedChars,
                incomingChars,
                limit: MAX_CASE_TEXT_CHARS
            });
        }
        await advanceStage(jobId, 'chunking', isVideoDocument ? '正在整理段落' : '正在生成知识块', isVideoDocument ? VIDEO_STAGE_PROGRESS.chunking : undefined);
        currentStage = 'chunking';
        updateDocumentForStage(document.id, 'chunking', { fileHash: latestHash });
        stagedIndexVersion = generateId();
        const chunkingResult = stageDocumentChunks(normalizedDoc, document.caseId, document.id, stagedIndexVersion, document.documentType ?? undefined);
        // BUG9: chunking 是同步 CPU 密集操作，大文件可能产生数百 chunk，
        // 让出事件循环防止长时间阻塞主线程
        await new Promise((resolve) => setImmediate(resolve));
        if (!chunkingResult.success) {
            throw new Error(chunkingResult.error || '文档分块失败');
        }
        await persistSpreadsheetTables(document.caseId, document.id, parsedDocumentForSpreadsheetStorage);
        await advanceStage(jobId, 'anchoring', isVideoDocument ? '正在定位原文' : '正在构建位置锚点', isVideoDocument ? VIDEO_STAGE_PROGRESS.anchoring : undefined);
        currentStage = 'anchoring';
        updateDocumentForStage(document.id, 'anchoring', { fileHash: latestHash });
        await advanceStage(jobId, 'embedding', overTextQuota
            ? isVideoDocument
                ? '只保存文字，暂不建立检索'
                : '跳过向量化（超出单案解析文本配额）'
            : isVideoDocument
                ? '正在建立检索'
                : '正在生成向量嵌入', isVideoDocument ? VIDEO_STAGE_PROGRESS.embedding : undefined);
        currentStage = 'embedding';
        updateDocumentForStage(document.id, 'embedding', { fileHash: latestHash });
        // 查询本次暂存的所有 chunks，逐个生成向量后批量写入 LanceDB
        // 超配额时整体跳过：正文仍在 SQLite（FTS 可检索），只是不建向量索引
        const db = getKnowledgeDbForCaseId(document.caseId);
        let stagedChunks = [];
        if (!overTextQuota) {
            stagedChunks = db
                .select({
                id: knowledgeChunks.id,
                content: knowledgeChunks.content,
                isParent: knowledgeChunks.isParent
            })
                .from(knowledgeChunks)
                .where(and(eq(knowledgeChunks.documentId, document.id), eq(knowledgeChunks.indexVersion, stagedIndexVersion), eq(knowledgeChunks.isParent, false)))
                .all();
        }
        console.log('[jobScheduler] embedding 阶段', { jobId, stagedChunksCount: stagedChunks.length });
        if (stagedChunks.length > 0) {
            const embeddingWorkspacePath = knownCaseDirectories.get(document.caseId) ?? getCase(document.caseId)?.workspacePath;
            if (!embeddingWorkspacePath) {
                console.warn('[jobScheduler] 无法获取案件工作区路径，跳过向量写入', {
                    jobId,
                    caseId: document.caseId
                });
                console.warn('[indexing/embedding] 无法获取案件工作区路径，跳过向量写入，文档仍可全文检索');
            }
            else {
                const adapter = createLanceDBAdapter();
                try {
                    console.log('[jobScheduler] LanceDB 初始化开始', {
                        jobId,
                        caseId: document.caseId,
                        workspacePath: embeddingWorkspacePath
                    });
                    await adapter.initialize(document.caseId, embeddingWorkspacePath);
                    const vectorItems = [];
                    // perf-1-5：按批生成，dense 走远端批量接口（批内一次往返），
                    // sparse 是本地推理；同一批两者并行，批与批之间串行。
                    for (const batch of chunkBySize(stagedChunks, EMBEDDING_BATCH_SIZE)) {
                        const [vectors, sparseResults] = await Promise.all([
                            mapEmbeddingBatches(batch.map((chunk) => chunk.content), generateEmbeddings),
                            Promise.all(batch.map((chunk) => encodeSparseForChunk(chunk.content, {
                                documentId: document.id,
                                chunkId: chunk.id,
                                // P05-W09 (d)：embedding 与 parse/OCR 同传本作业 abort signal
                                signal: abort.signal
                            })))
                        ]);
                        // mapEmbeddingBatches 保序，因此 vectors[i] 对应 batch[i]
                        for (let index = 0; index < batch.length; index++) {
                            const chunk = batch[index];
                            const sparseResult = sparseResults[index];
                            if (!sparseResult.available) {
                                console.warn('[jobScheduler] sparse 编码不可用，仅写 dense', {
                                    jobId,
                                    documentId: document.id,
                                    chunkId: chunk.id
                                });
                                console.warn(`[indexing/embedding] sparse 编码不可用（降级），仅写 dense，` +
                                    `文档: ${document.id}，块: ${chunk.id}`);
                            }
                            vectorItems.push(buildVectorUpsertItem(chunk.id, vectors[index], sparseResult, {
                                documentId: document.id,
                                caseId: document.caseId
                            }));
                        }
                        // 每批之后让出事件循环，防止批量嵌入长时间阻塞主线程
                        await new Promise((resolve) => setImmediate(resolve));
                    }
                    await adapter.batchUpsert(vectorItems);
                    console.info('[indexing/embedding] 向量写入完成，数量：', vectorItems.length);
                }
                catch (embeddingError) {
                    console.warn('[jobScheduler] embedding 阶段异常（降级，文档仍可全文检索）', {
                        jobId,
                        chunksCount: stagedChunks.length,
                        error: embeddingError instanceof Error
                            ? {
                                name: embeddingError.name,
                                message: embeddingError.message,
                                stack: embeddingError.stack?.split('\n').slice(0, 8).join('\n')
                            }
                            : String(embeddingError)
                    });
                    console.warn('[indexing/embedding] 向量嵌入失败（跳过），文档仍可全文检索，错误：', embeddingError);
                }
                // 此处刻意不关闭 LanceDB 适配器：连接按 workspace 复用（_dbConnections 以
                // workspacePath 为键、_tables 以 caseId 为键），由 closeLanceDBForWorkspace 在
                // 案件删除/工作区关闭时统一回收。全局 close 会关闭其他案件的连接并清空表句柄，
                // 使其他案件的下一次检索需要重新建连并重开表；缓存规模由「用户打开过的案件数」
                // 约束，不需要在每个索引任务结束时释放。
            }
        }
        await advanceStage(jobId, 'fts', isVideoDocument ? '正在建立检索' : '正在准备全文索引', isVideoDocument ? VIDEO_STAGE_PROGRESS.fts : undefined);
        currentStage = 'fts';
        updateDocumentForStage(document.id, 'fts', { fileHash: latestHash });
        await advanceStage(jobId, 'finalizing', isVideoDocument ? '正在收尾' : '正在完成索引', isVideoDocument ? VIDEO_STAGE_PROGRESS.finalizing : undefined);
        currentStage = 'finalizing';
        updateDocumentForStage(document.id, 'finalizing', { fileHash: latestHash });
        const transition = buildChunkVersionTransitionPlan({
            previousIndexVersion,
            stagedIndexVersion,
            succeeded: true
        });
        if (transition.previousVersionToDelete) {
            // 先清旧版本向量再删 SQLite 行：activate 之后这些 chunkId 就查不到了，
            // 而 batchUpsert 只按新 chunkId 删除，覆盖不到它们（会残留成孤儿行）
            await pruneDocumentVersionVectors(document.id, transition.previousVersionToDelete, document.caseId);
            activateStagedDocumentChunks(document.id, stagedIndexVersion, transition.previousVersionToDelete, document.caseId);
        }
        const completedAt = new Date();
        // 用户停止的部分落库：状态写 stopped（可检索但不自动续读），job 写 cancelled；
        // ocrStatus=incomplete 与「部分成功」口径对齐（已读部分入库，缺的部分继续阅读补）
        // 反向覆盖口径（2026-11 产品确认）：已读完的视频「重新阅读」中途停止时，
        // 部分档案整体替换旧完整版本；旧内容不保留，继续阅读完成后补全
        const finalDocStatus = stoppedPartial ? 'stopped' : 'indexed';
        updateKnowledgeDocument(document.id, {
            status: finalDocStatus,
            fileHash: latestHash,
            currentIndexVersion: transition.nextCurrentIndexVersion,
            chunkCount: chunkingResult.chunkCount,
            indexedAt: completedAt,
            updatedAt: completedAt,
            ...(stoppedPartial ? { ocrStatus: 'incomplete' } : {}),
            // 视频续读完成：清掉停止时留下的 incomplete 标记，否则「部分成功」徽标永久残留
            ...(!stoppedPartial && isVideoDocument ? { ocrStatus: null } : {})
        });
        emitDocumentStatusChanged(document.id, finalDocStatus);
        updateKnowledgeIndexJob(jobId, {
            status: stoppedPartial ? 'cancelled' : 'success',
            stage: 'finalizing',
            progress: 100,
            // 成功率态是唯一活到终态的人工可读写入点：失败页与慢页摘要只能在这里合成一次
            // 顺序固定为失败页在前：它是「缺了什么」的主证，超长时慢页样本先被丢弃
            progressMessage: stoppedPartial
                ? '已停止阅读，已读部分已保存'
                : mergeProgressMessage(quotaNotice?.progressMessage ?? (isVideoDocument ? '视频已读完' : '索引完成'), ocrSlowPages, PROGRESS_MESSAGE_MAX_LENGTH, summarizeFailedPages(ocrFailedPages)),
            fileHash: latestHash,
            chunkCount: chunkingResult.chunkCount,
            completedAt,
            errorCode: stoppedPartial ? null : (quotaNotice?.errorCode ?? null),
            errorMessage: null
        });
        console.log('[jobScheduler] 索引任务完成', {
            jobId,
            documentId: document.id,
            caseId: document.caseId,
            sourceFilePath: document.sourceFilePath,
            chunkCount: chunkingResult.chunkCount,
            durationMs: completedAt.getTime() - startedAt.getTime()
        });
        void enrichChunkLabels(document.id, { caseId: document.caseId }).catch((error) => {
            console.warn('Chunk 标签提取异步失败', {
                documentId: document.id,
                error: String(error)
            });
        });
    }
    catch (error) {
        if (stagedIndexVersion) {
            const transition = buildChunkVersionTransitionPlan({
                previousIndexVersion,
                stagedIndexVersion,
                succeeded: false
            });
            if (transition.stagedVersionToDiscard) {
                try {
                    // 已写入 LanceDB 的暂存版本向量同样要回收，否则失败重试会留下孤儿
                    await pruneDocumentVersionVectors(document.id, transition.stagedVersionToDiscard, document.caseId);
                    discardStagedDocumentChunks(document.id, transition.stagedVersionToDiscard, document.caseId);
                }
                catch (cleanupError) {
                    console.error(`清理暂存索引失败: ${document.id}`, cleanupError);
                }
            }
        }
        const message = error instanceof Error ? error.message : '索引过程发生未知错误';
        console.error('[jobScheduler] 索引任务异常', { jobId, currentStage, message, error });
        const isMissingFile = message.includes('ENOENT') || message.includes('不存在');
        const failedTransition = stagedIndexVersion == null
            ? { nextCurrentIndexVersion: previousIndexVersion, stagedVersionToDiscard: null }
            : buildChunkVersionTransitionPlan({
                previousIndexVersion,
                stagedIndexVersion,
                succeeded: false
            });
        // FILE_MISSING：文件确实不在磁盘上，置 deleted（UI 显示未加入阅读）；
        // 配合扫描复活机制，文件重新出现时会按 add 重新注册并索引，避免“有更新”徽标误导
        // 用户停止的部分落库中途异常：仍写 stopped（不能回 stale 被自动续读，
        // 违背用户停止意图）；旧版本正文若有则保留可检索，继续阅读时整体替换
        const catchDocStatus = isMissingFile ? 'deleted' : stoppedPartial ? 'stopped' : 'stale';
        updateKnowledgeDocument(document.id, {
            status: catchDocStatus,
            currentIndexVersion: failedTransition.nextCurrentIndexVersion,
            updatedAt: new Date()
        });
        emitDocumentStatusChanged(document.id, catchDocStatus);
        // 用户停止的部分落库中途异常：doc 已是 stopped，任务面板不能报「失败」，
        // 否则同一件材料两处说法打架；技术原因只留上面的日志
        updateKnowledgeIndexJob(jobId, stoppedPartial && !isMissingFile
            ? {
                status: 'cancelled',
                stage: currentStage,
                progressMessage: '已停止阅读（已读部分保存失败）',
                completedAt: new Date(),
                errorCode: null,
                errorMessage: null
            }
            : buildFailureUpdate(isMissingFile ? 'FILE_MISSING' : 'INDEX_FAILED', message, currentStage));
    }
}
/**
 * 推进阶段并写库。
 *
 * `progressOverride` 给视频任务用：视频后段必须走 `VIDEO_STAGE_PROGRESS`（82/86/90/94/97），
 * 否则会从拆解的 80 跌回全局阶梯的 30，破坏「progress 单调」的承诺。
 */
async function advanceStage(jobId, stage, message, progressOverride) {
    const updates = {
        status: 'running',
        stage,
        progress: progressOverride ?? STAGE_PROGRESS[stage],
        progressMessage: message
    };
    updateKnowledgeIndexJob(jobId, updates);
    await Promise.resolve();
}
function buildFailureUpdate(errorCode, errorMessage, stage = 'finalizing') {
    return {
        status: 'failed',
        stage,
        progressMessage: errorMessage,
        errorCode,
        errorMessage,
        completedAt: new Date()
    };
}
/**
 * 记录文档状态变更到本插件轮询面快照（P05-W09 (a)）。
 *
 * 原 BrowserWindow 广播（'document-status-changed'）删除——改为写内存快照
 * （publishDocumentStatus），由本插件轮询面（materials.status() 计数 / HTTP 路由）
 * 消费；文件树等 UI 改经轮询接口取状态，不再依赖 window 事件。
 */
function emitDocumentStatusChanged(documentId, status) {
    publishDocumentStatus(documentId, status);
}
/**
 * 记录阅读进度到轮询面快照（原 'document-progress-changed' 广播删除）。
 *
 * 百分比只给视频用——图片/PDF 的页进度被故意夹在 15–29，长期停在同一数字会像卡死。
 */
function emitDocumentProgressChanged(documentId, progress, progressMessage) {
    publishDocumentStatus(documentId, documentStatusSnapshot.get(String(documentId))?.status ?? 'running', { progress, progressMessage });
}
function updateDocumentForStage(documentId, stage, updates = {}) {
    updateKnowledgeDocument(documentId, {
        status: STAGE_DOCUMENT_STATUS[stage],
        fileHash: updates.fileHash,
        updatedAt: new Date()
    });
    emitDocumentStatusChanged(documentId, STAGE_DOCUMENT_STATUS[stage]);
}
function resolveDocumentPath(caseId, sourceFilePath) {
    if (!sourceFilePath)
        return null;
    const knownDirectory = knownCaseDirectories.get(caseId);
    if (knownDirectory) {
        return join(knownDirectory, sourceFilePath);
    }
    const caseRecord = getCase(caseId);
    if (caseRecord?.workspacePath) {
        return join(caseRecord.workspacePath, sourceFilePath);
    }
    return null;
}
function maybeNotifyIndexingCompleted(caseId) {
    const decision = evaluateIndexingCompletion({
        runningCount: listRunningIndexJobs(caseId).length,
        pendingCount: listPendingIndexJobs(caseId).length,
        awaitingJobCreationCount: listDocumentsForReindex(caseId).length,
        isPaused: pausedCases.has(caseId),
        isActive: activeIndexedCases.has(caseId),
        alreadyNotified: completionNotifiedCases.has(caseId)
    });
    if (decision === 'notify') {
        completionNotifiedCases.add(caseId);
        activeIndexedCases.delete(caseId);
        emitIndexingCompletedNotification();
        // 整案索引结束的时机做一次低开销孤儿回收：既清历史残留，也补齐
        // 任何因向量删除失败而漏掉的旧版本行（只 select 主键列，不阻塞通知）
        void pruneOrphanVectors(caseId).catch((error) => {
            console.warn('[jobScheduler] 孤儿向量回收异常', { caseId, error: String(error) });
        });
    }
    else if (decision === 'reset_notified') {
        completionNotifiedCases.delete(caseId);
    }
}
/** 解析案件目录（暂停状态持久化用）：注册目录优先，回退案件记录工作区 */
function resolvePausedStateDirectory(caseId) {
    return knownCaseDirectories.get(caseId) ?? getCase(caseId)?.workspacePath ?? null;
}
