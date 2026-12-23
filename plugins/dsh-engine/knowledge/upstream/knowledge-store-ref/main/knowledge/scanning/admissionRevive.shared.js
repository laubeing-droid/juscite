/**
 * 被准入拒绝的材料的「复活」判定（纯逻辑：不碰库、不碰 fs）。
 *
 * 背景：拒绝原因写在扫描注册那一刻的 job 上，而 `detectChanges` 只在「两侧哈希都存在
 * 且不同」时才发 change，被拒文档永远等不到重判。于是「清理完磁盘/关掉占内存的程序后
 * 重新扫描」是个空操作，材料卡在 failed。
 *
 * 判定只有三条容易写错的地方，所以整段从 I/O 里抽出来：
 * ① 谁该被复核（failed 且从未算过哈希——哈希在解析前回填，有哈希就不是准入拒绝）；
 * ② 文件已不在原处时不动它（那不是资源问题，是文件没了）；
 * ③ 复活后的落点（有旧索引走 stale，可被重排且不丢现有索引；全新材料走 pending）。
 */
import { evaluateScanFile } from '../../services/admission.shared.js';
/** 只复核「准入拒绝过」的材料：failed 且从未算过哈希 */
export function isReviveCandidate(doc) {
    return doc.status === 'failed' && !doc.fileHash && !!doc.sourceFilePath;
}
/** 复活后的落点：有旧索引走 stale（重排即可，不丢现有索引），否则 pending */
export function nextStatusAfterRevive(doc) {
    return doc.currentIndexVersion ? 'stale' : 'pending';
}
/**
 * 逐份重判，返回「可以复活」的决策（调用方负责落库与唤醒调度器）。
 *
 * 条件没转好的保持 failed 不动——准入是当时的结论，资源条件变了才需要改。
 */
export async function decideRevivals(docs, ctx) {
    const decisions = [];
    for (const doc of docs) {
        if (!isReviveCandidate(doc))
            continue;
        const absolutePath = ctx.resolveAbsolutePath(doc);
        if (!absolutePath)
            continue;
        const fileSize = await ctx.probeFileSize(absolutePath);
        // 文件已不在原处：不是资源问题，保持 failed 等用户处理
        if (fileSize === null)
            continue;
        const admission = evaluateScanFile({
            fileName: doc.sourceFileName ?? doc.sourceFilePath,
            fileSizeBytes: fileSize,
            caseFileCount: ctx.materialCount,
            occupiedTextChars: ctx.occupiedTextChars,
            freeDiskBytes: ctx.freeDiskBytes,
            freeMemBytes: ctx.freeMemBytes
        });
        if (admission.kind === 'reject')
            continue;
        decisions.push({ id: doc.id, nextStatus: nextStatusAfterRevive(doc) });
    }
    return decisions;
}
