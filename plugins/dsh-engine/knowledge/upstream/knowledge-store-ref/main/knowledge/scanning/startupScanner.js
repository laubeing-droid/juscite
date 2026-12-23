/**
 * 启动扫描器 - Story 1.4: 案件目录扫描与文件监听
 *
 * 负责：
 * - 启动时扫描案件目录
 * - 递归扫描子目录
 * - 计算文件哈希（变更检测）
 * - 检测新增/修改/删除文件
 * - 注册新 Document 记录
 */
import { readdir, stat } from 'fs/promises';
import { join, relative, extname } from 'path';
import { existsSync } from 'fs';
import { createKnowledgeDocument, createKnowledgeDocumentsBatch, createKnowledgeIndexJobIfAbsent, findCaseFileDocumentByPath, listCaseFileDocuments, updateKnowledgeDocumentStatus } from '../../services/knowledgeScanningService.js';
import { estimateParsedTextChars, evaluateScanFile } from '../../services/admission.shared.js';
import { countCaseMaterials, sumCaseTextOccupancy } from '../../services/admissionProbes.js';
import { getFreeDiskBytes, getAvailableMemBytes } from '../../services/systemProbes.js';
import { isSupportedFile } from './scanTypes.js';
import { getHashPool } from './hashPool.js';
import { VIDEO_CONTAINER_MIME_TYPES } from '../../services/video/videoDigest.shared.js';
import { isExcludedName } from './scanExclusion.shared.js';
import { isVideoEnrolled } from './videoEnrollment.shared.js';
import { isVideoReadableFile } from '../../../shared/knowledgeReadableTypes.shared.js';
import { decideRevivals, isReviveCandidate } from './admissionRevive.shared.js';
import { getCase } from '../../services/caseService.js';
export async function computeFileHash(filePath) {
    // BUGFIX: 卸载到 worker_threads，主进程绝不读取大文件
    return getHashPool().submit(filePath);
}
export async function scanDirectory(directoryPath, options = {}, progressCallback) {
    const { recursive = true, maxDepth = 10, excludePatterns = [], videoPaths } = options;
    const files = new Map();
    let skippedCount = 0;
    if (!existsSync(directoryPath)) {
        return { files, skippedCount };
    }
    async function scanRecursive(currentPath, depth) {
        if (depth > maxDepth)
            return;
        try {
            const entries = await readdir(currentPath, { withFileTypes: true });
            for (const entry of entries) {
                const entryPath = join(currentPath, entry.name);
                if (isExcludedName(entry.name)) {
                    continue;
                }
                if (excludePatterns.some((pattern) => pattern.test(entry.name))) {
                    continue;
                }
                if (entry.isDirectory()) {
                    if (recursive) {
                        await scanRecursive(entryPath, depth + 1);
                    }
                    continue;
                }
                if (!entry.isFile()) {
                    continue;
                }
                if (isSupportedFile(entryPath)) {
                    const relativePath = relative(directoryPath, entryPath);
                    // 视频走点名制：没被本次操作点名的就不进扫描集（自动扫描一律不带）。
                    // 不计入 skippedCount——视频是支持的格式，只是还没被点名；
                    // 计进去会让「这个文件夹里没有可读材料」把「有视频但还没加入」说成「读不了」。
                    if (isVideoReadableFile(relativePath) && !isVideoEnrolled(relativePath, videoPaths)) {
                        continue;
                    }
                    files.set(relativePath, entryPath);
                }
                else {
                    skippedCount++;
                    console.info(`跳过不支持的文件: ${entryPath}`);
                }
            }
        }
        catch (error) {
            console.warn(`扫描目录失败: ${currentPath}`, error);
        }
    }
    progressCallback?.({
        caseId: '',
        stage: 'scanning_directory',
        progress: 0,
        processedFiles: 0,
        message: '开始扫描目录...'
    });
    await scanRecursive(directoryPath, 0);
    return { files, skippedCount };
}
export async function detectChanges(caseId, directoryPath, currentFiles, progressCallback) {
    const changes = [];
    const existingDocs = listCaseFileDocuments(caseId);
    const existingPathMap = new Map();
    for (const doc of existingDocs) {
        // deleted 记录不参与存在性判定：磁盘上文件重新出现时应按新增处理，走复活流程
        if (doc.sourceFilePath && doc.status !== 'deleted') {
            existingPathMap.set(doc.sourceFilePath, doc);
        }
    }
    progressCallback?.({
        caseId,
        stage: 'computing_hashes',
        progress: 20,
        processedFiles: 0,
        totalFiles: currentFiles.size,
        message: '正在计算文件哈希...'
    });
    const fileHashes = new Map();
    let processedCount = 0;
    const HASH_YIELD_INTERVAL = 10;
    for (const [relativePath, absolutePath] of currentFiles) {
        const existingDoc = existingPathMap.get(relativePath);
        if (!existingDoc) {
            // BUGFIX: 新文件跳过哈希计算，大幅减少首次扫描 I/O。
            // 哈希将在后续索引任务中计算并回填。
            changes.push({
                type: 'add',
                filePath: relativePath,
                absolutePath
            });
            processedCount++;
            // 仍定期让出事件循环
            if (processedCount % HASH_YIELD_INTERVAL === 0) {
                await new Promise((resolve) => setImmediate(resolve));
            }
            continue;
        }
        // BUGFIX: 用 mtime+size 预检，减少不必要的全文件哈希计算
        let skipHash = false;
        try {
            const fileStats = await stat(absolutePath);
            // 若文件大小未变且 mtime 早于或等于上次索引时间，视为未修改
            if (existingDoc.fileSize === fileStats.size &&
                existingDoc.indexedAt &&
                fileStats.mtime <= existingDoc.indexedAt) {
                skipHash = true;
                fileHashes.set(relativePath, existingDoc.fileHash || '');
            }
        }
        catch {
            // stat 失败时回退到完整哈希计算
        }
        if (!skipHash) {
            try {
                // BUGFIX: 通过 worker 线程池异步计算哈希，主进程不阻塞
                const hash = await getHashPool().submit(absolutePath);
                fileHashes.set(relativePath, hash);
            }
            catch (error) {
                console.warn(`计算文件哈希失败: ${absolutePath}`, error);
            }
        }
        processedCount++;
        // 每 10 个文件哈希计算后让出事件循环，防止长时间阻塞主线程
        if (processedCount % HASH_YIELD_INTERVAL === 0) {
            await new Promise((resolve) => setImmediate(resolve));
        }
        progressCallback?.({
            caseId,
            stage: 'computing_hashes',
            progress: currentFiles.size === 0 ? 50 : 20 + Math.floor((processedCount / currentFiles.size) * 30),
            processedFiles: processedCount,
            totalFiles: currentFiles.size,
            currentFile: relativePath,
            message: `正在计算文件哈希 (${processedCount}/${currentFiles.size})`
        });
    }
    progressCallback?.({
        caseId,
        stage: 'detecting_changes',
        progress: 50,
        processedFiles: currentFiles.size,
        message: '正在检测变更...'
    });
    for (const [relativePath, absolutePath] of currentFiles) {
        const existingDoc = existingPathMap.get(relativePath);
        const newHash = fileHashes.get(relativePath);
        if (!existingDoc) {
            // 新文件已在上方加入 changes，此处跳过（避免重复）
            continue;
        }
        else if (newHash && existingDoc.fileHash && existingDoc.fileHash !== newHash) {
            changes.push({
                type: 'change',
                filePath: relativePath,
                absolutePath,
                existingDocument: existingDoc,
                newHash
            });
        }
    }
    for (const [relativePath, existingDoc] of existingPathMap) {
        if (currentFiles.has(relativePath)) {
            continue;
        }
        // 文件还在磁盘上却不在本轮扫描集里：那是被扫描口径挡在门外的（视频没被点名），
        // 不是被删除。按删除处理会把用户已经读过的视频从库里抹掉——下次点开案件
        // 反而要重新读一遍，比一开始就不读更糟。
        if (existsSync(join(directoryPath, relativePath))) {
            continue;
        }
        changes.push({
            type: 'delete',
            filePath: relativePath,
            absolutePath: join(directoryPath, relativePath),
            existingDocument: existingDoc
        });
    }
    return changes;
}
export async function registerDocuments(caseId, directoryPath, changes, progressCallback) {
    const addChanges = changes.filter((c) => c.type === 'add');
    if (addChanges.length === 0)
        return;
    const now = new Date();
    progressCallback?.({
        caseId,
        stage: 'registering_documents',
        progress: 70,
        processedFiles: 0,
        totalFiles: addChanges.length,
        message: '正在注册新文件...'
    });
    // BUG9 优化：收集所有待创建文档，批量 INSERT，避免逐条 INSERT+SELECT 的 N+1 开销
    const pendingBatch = [];
    // A1 取数只做一次（避免每个文件都 statfs / 读可用内存 / 全表聚合）：
    // 份数与配额基数在整个批次内共用，批次内新登记的文件按顺序累加，
    // 后一份能看到前一份已占掉的配额与份数。
    // 份数两侧相加：只数 knowledge_documents 会漏掉导入的 case_files（见 Design Notes）。
    let caseDocumentCount = countCaseMaterials(caseId);
    const baseTextChars = sumCaseTextOccupancy(caseId, 0);
    const freeDiskBytes = getFreeDiskBytes(directoryPath);
    const freeMemBytes = getAvailableMemBytes();
    let projectedIncomingChars = 0;
    for (let i = 0; i < addChanges.length; i++) {
        const change = addChanges[i];
        // 防御性去重：如果该文件路径已有 Document 记录，则跳过
        const existingDoc = findCaseFileDocumentByPath(caseId, change.filePath);
        if (existingDoc) {
            // deleted 记录复活：磁盘上文件重新出现，置 stale 交由 scheduleReindex 重新索引
            // （newHash 为空时保留原哈希，索引任务会重新计算并回填）
            if (existingDoc.status === 'deleted') {
                updateKnowledgeDocumentStatus(existingDoc.id, 'stale', {
                    fileHash: change.newHash,
                    updatedAt: now
                });
            }
            else if (change.newHash && existingDoc.fileHash !== change.newHash) {
                // 哈希不同则更新为 stale，等待后续 scheduleReindex 处理
                updateKnowledgeDocumentStatus(existingDoc.id, 'stale', {
                    fileHash: change.newHash,
                    updatedAt: now
                });
            }
            continue;
        }
        const fileName = change.filePath.split(/[/\\]/).pop() || change.filePath;
        const ext = extname(change.filePath).toLowerCase();
        const mimeType = getMimeType(ext);
        let fileSize;
        try {
            const stats = await stat(change.absolutePath);
            fileSize = stats.size;
        }
        catch {
            // 忽略错误
        }
        // A1：注册前对单文件做大小 / 份数 / 内存 / 配额准入。
        // 磁盘余量已退出准入（余量偏低只在材料页提示一行），这里仍把它传进去只是
        // 让裁决层看到完整取数，不再据此拒绝任何文件。
        // 目录里的文件不能被「拒绝掉」（看不见等于静默丢弃），超限一律以
        // failed 文档 + 终态 job 留痕；配额超限则降级，由 A4 在 chunking 前跳过向量化。
        const admission = evaluateScanFile({
            fileName,
            fileSizeBytes: fileSize ?? null,
            caseFileCount: caseDocumentCount,
            occupiedTextChars: baseTextChars === null ? null : baseTextChars + projectedIncomingChars,
            freeDiskBytes,
            freeMemBytes
        });
        if (admission.kind === 'reject') {
            // 不哈希、不进解析、不进 pendingBatch：直接建成终态失败记录。
            // knowledge_documents 没有 error 字段，失败原因必须挂在 job 上才能被用户看见。
            const failedDoc = createKnowledgeDocument({
                caseId,
                title: fileName,
                sourceType: 'file',
                sourceFilePath: change.filePath,
                sourceFileName: fileName,
                fileHash: null,
                mimeType,
                status: 'failed',
                chunkCount: 0,
                fileSize,
                createdAt: now,
                updatedAt: now
            });
            createKnowledgeIndexJobIfAbsent({
                caseId,
                documentId: failedDoc.id,
                status: 'failed',
                progress: 0,
                progressMessage: admission.reason,
                errorCode: admission.code,
                errorMessage: admission.nextAction,
                completedAt: now,
                createdAt: now
            });
            if (caseDocumentCount !== null)
                caseDocumentCount += 1;
            console.warn('[scan-admission] 文件未纳入解析:', admission.code, change.filePath);
            continue;
        }
        if (admission.kind === 'degrade') {
            // 配额已满：正文照常入库，job 侧由 A4 记 TEXT_QUOTA_EXCEEDED 并跳过向量化
            console.warn('[scan-admission] 超出解析文本配额，降级为不建索引:', change.filePath);
        }
        if (baseTextChars !== null) {
            projectedIncomingChars += estimateParsedTextChars(fileName, fileSize ?? 0);
        }
        if (caseDocumentCount !== null)
            caseDocumentCount += 1;
        pendingBatch.push({
            caseId,
            title: fileName,
            sourceType: 'file',
            sourceFilePath: change.filePath,
            sourceFileName: fileName,
            fileHash: change.newHash || null,
            mimeType,
            status: 'pending',
            chunkCount: 0,
            fileSize,
            createdAt: now,
            updatedAt: now
        });
        progressCallback?.({
            caseId,
            stage: 'registering_documents',
            progress: 70 + Math.floor(((i + 1) / addChanges.length) * 20),
            processedFiles: i + 1,
            totalFiles: addChanges.length,
            currentFile: change.filePath,
            message: `正在注册文件 (${i + 1}/${addChanges.length})`
        });
    }
    // 批量写入数据库（单次 INSERT）
    if (pendingBatch.length > 0) {
        createKnowledgeDocumentsBatch(pendingBatch);
    }
}
export async function markDeletedDocuments(changes) {
    const deleteChanges = changes.filter((c) => c.type === 'delete' && c.existingDocument);
    if (deleteChanges.length === 0)
        return;
    const now = new Date();
    for (const change of deleteChanges) {
        updateKnowledgeDocumentStatus(change.existingDocument.id, 'deleted', {
            updatedAt: now
        });
    }
    // 视频文件已在盘上消失（软删）：识别缓存随之成了无主数据，按内容哈希清掉，
    // 与硬删（deleteDocumentAndCleanup）同口径——「停止阅读保留缓存供续跑」
    // 只对还在盘上的视频成立。动态 import 避免拖进扫描模块的静态图；
    // 失败 fail-soft 不阻断删除，残留最多等 30 天过期清理。
    const videoDocs = deleteChanges
        .map((change) => change.existingDocument)
        .filter((doc) => doc.sourceFilePath && isVideoReadableFile(doc.sourceFilePath) && doc.fileHash);
    if (videoDocs.length > 0) {
        try {
            const { removeVideoDigestCacheByHash } = await import('../../services/video/videoDigestCache.js');
            await Promise.all(videoDocs.map(async (doc) => {
                try {
                    await removeVideoDigestCacheByHash(doc.fileHash);
                }
                catch (e) {
                    console.warn('[startupScanner] 视频识别缓存清理失败（不阻断删除）:', e);
                }
            }));
        }
        catch (e) {
            console.warn('[startupScanner] 视频识别缓存清理模块加载失败（不阻断删除）:', e);
        }
    }
}
/**
 * 复活上次被准入拒绝、但文件仍在的文档。
 *
 * 被拒文档的 `fileHash` 恒为 null，而 `detectChanges` 只在「两侧哈希都存在且不同」时
 * 才发 change——它第二次扫描时不会产生任何变更，永远停在 failed。用户按 nextAction 里写的
 * 「拆分后重新扫描」操作，看到的却是毫无反应（重扫描是个空操作）。
 *
 * 所以每次扫描开始时把「failed 且从未算过哈希」的文档重新送进准入：条件转好就复活为
 * pending/stale（索引任务由调度器按 status 重建），仍超限则保持 failed 不动。
 *
 * 判定本身在 `admissionRevive.shared`（纯函数，有定向测试）；这里只负责取数、落库。
 */
export async function reviveRejectedDocuments(caseId, directoryPath, currentFiles) {
    return reviveRejectedDocumentsCore(caseId, directoryPath, (doc) => {
        const relativePath = doc.sourceFilePath;
        if (!relativePath || !currentFiles.has(relativePath))
            return null;
        return currentFiles.get(relativePath);
    });
}
/**
 * 同上，但没有「目录扫描结果」可用时（进入材料页那一刻）的版本。
 *
 * 页面入口不会重扫目录：用户清理完磁盘或关掉占内存的程序后，旧记录会一直是 failed，
 * 因为没有任何东西再去问一句「现在还不行吗」。这里按 `sourceFilePath` 拼出绝对路径重判一次，
 * 条件转好就原地复活。文件已经不在了则保持 failed——那不是资源问题，是文件没了。
 */
export async function recheckRejectedDocuments(caseId) {
    // `case.workspacePath` 就是案件根目录（扫描目录），不能拿 getWorkspacePath 再包一层
    const directoryPath = getCase(caseId)?.workspacePath ?? null;
    if (!directoryPath)
        return 0;
    return reviveRejectedDocumentsCore(caseId, directoryPath, (doc) => {
        if (!doc.sourceFilePath)
            return null;
        return join(directoryPath, doc.sourceFilePath);
    });
}
/**
 * 复活逻辑的 I/O 壳：取数 → 交给 `decideRevivals` 判定 → 落库。
 * 目录扫描与页面入口两条入口共用同一套判定，不会漂移。
 */
async function reviveRejectedDocumentsCore(caseId, directoryPath, resolveAbsolutePath) {
    const candidates = listCaseFileDocuments(caseId).filter(isReviveCandidate);
    if (candidates.length === 0)
        return 0;
    const decisions = await decideRevivals(candidates, {
        resolveAbsolutePath,
        probeFileSize: async (absolutePath) => {
            try {
                return (await stat(absolutePath)).size;
            }
            catch {
                // 文件已不在原处：不是资源问题，保持 failed 等用户处理
                return null;
            }
        },
        // 被拒文档已经在 knowledge_documents 里，复活前后份数不变，不需要累加
        materialCount: countCaseMaterials(caseId),
        occupiedTextChars: sumCaseTextOccupancy(caseId, 0),
        // 磁盘余量已退出准入，仍传进去只为让裁决层看到完整取数
        freeDiskBytes: getFreeDiskBytes(directoryPath),
        freeMemBytes: getAvailableMemBytes()
    });
    if (decisions.length === 0)
        return 0;
    const now = new Date();
    for (const decision of decisions) {
        updateKnowledgeDocumentStatus(decision.id, decision.nextStatus, { updatedAt: now });
    }
    console.info(`[scan-admission] ${decisions.length} 份上次被拒的文件已重新进入待索引队列`);
    return decisions.length;
}
export async function markStaleDocuments(changes) {
    const changeChanges = changes.filter((c) => c.type === 'change' && c.existingDocument);
    if (changeChanges.length === 0)
        return;
    const now = new Date();
    for (const change of changeChanges) {
        updateKnowledgeDocumentStatus(change.existingDocument.id, 'stale', {
            fileHash: change.newHash || undefined,
            updatedAt: now
        });
    }
}
export async function executeStartupScan(caseId, directoryPath, options = {}, progressCallback) {
    const startedAt = new Date();
    const errors = [];
    try {
        progressCallback?.({
            caseId,
            stage: 'scanning_directory',
            progress: 0,
            processedFiles: 0,
            message: '正在扫描目录...'
        });
        const { files: currentFiles, skippedCount } = await scanDirectory(directoryPath, options, progressCallback);
        // 上次被拒的文件没有 fileHash，变更检测永远看不见它：重扫描（nextAction 的承诺）
        // 必须先把它重新送进准入，否则拒绝就是永久状态
        await reviveRejectedDocuments(caseId, directoryPath, currentFiles);
        const changes = await detectChanges(caseId, directoryPath, currentFiles, progressCallback);
        await registerDocuments(caseId, directoryPath, changes, progressCallback);
        await markDeletedDocuments(changes);
        await markStaleDocuments(changes);
        const finishedAt = new Date();
        const addedCount = changes.filter((c) => c.type === 'add').length;
        const changedCount = changes.filter((c) => c.type === 'change').length;
        const deletedCount = changes.filter((c) => c.type === 'delete').length;
        progressCallback?.({
            caseId,
            stage: 'completed',
            progress: 100,
            processedFiles: currentFiles.size,
            message: `扫描完成：新增 ${addedCount}，修改 ${changedCount}，删除 ${deletedCount}，跳过 ${skippedCount}`
        });
        return {
            caseId,
            startedAt,
            finishedAt,
            addedCount,
            changedCount,
            deletedCount,
            skippedCount,
            scannedFileCount: currentFiles.size,
            errorCount: errors.length,
            changes,
            errors
        };
    }
    catch (error) {
        const finishedAt = new Date();
        return {
            caseId,
            startedAt,
            finishedAt,
            addedCount: 0,
            changedCount: 0,
            deletedCount: 0,
            skippedCount: 0,
            scannedFileCount: 0,
            errorCount: 1,
            changes: [],
            errors: [
                { filePath: directoryPath, error: error instanceof Error ? error.message : '未知错误' }
            ]
        };
    }
}
function getMimeType(ext) {
    const mimeTypes = {
        '.pdf': 'application/pdf',
        '.doc': 'application/msword',
        '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.txt': 'text/plain',
        '.csv': 'text/csv',
        '.md': 'text/markdown',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.gif': 'image/gif',
        '.bmp': 'image/bmp',
        '.webp': 'image/webp'
    };
    // 视频容器从拆解模块的单源表取：扫描登记与正文的 mimeType 不能两套口径
    return mimeTypes[ext] || VIDEO_CONTAINER_MIME_TYPES[ext] || 'application/octet-stream';
}
