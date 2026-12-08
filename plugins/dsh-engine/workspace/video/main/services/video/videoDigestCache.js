/**
 * 视频拆解 · 断点续跑缓存的组装根（spec-录屏转聊天台账 CAP-9）
 *
 * 纯内核在 `videoDigestCache.shared.ts`（版本/相容/结构守卫/节流，可 node --test 直测）；
 * 本文件只做它不该做的三件事：
 *   1. 目录定位与落盘（fs，含临时文件 + 原子 rename）；
 *   2. 内容哈希与两类指纹（electron / 模型管理器 / 模型配置）；
 *   3. 30 天过期目录清理。
 *
 * 缓存住在 `userData/cache/video-digest/<视频内容 SHA-256>/`：
 * 不进 `tmpdir()`，也不并入临时帧目录的两小时清理——那里会被整目录 rm。
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { rm, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from '../../../adapters.js';
import { getEnabledLlmConfig } from '../../ai/llm.js';
import { getGlobalModelManager } from '../../knowledge-engine/index.js';
import { getHashPool } from '../../knowledge/scanning/hashPool.js';
import log from '../logger.js';
import { FRAME_OCR_GUARD_VERSION } from '../vision/frameOcrGuard.shared.js';
import { FRAME_VISION_PROMPT_VERSION } from '../vision/frameVision.js';
import { VIDEO_VLM_MAX_WIDTH } from './videoDigest.shared.js';
import { VIDEO_OCR_ALGORITHM_VERSION, VIDEO_OCR_FINGERPRINT_UNKNOWN, createVideoOcrCacheSession, selectExpiredVideoDigestCacheDirs } from './videoDigestCache.shared.js';
/** 快照文件名（目录内唯一文件） */
const SNAPSHOT_FILE = 'frames.json';
/** 只处理名字形如内容哈希的目录，避免误删同层将来可能出现的其它文件 */
const CONTENT_HASH_DIR_PATTERN = /^[0-9a-f]{64}$/;
// ==================== 目录与哈希 ====================
/** 缓存根目录；拿不到 userData（未初始化 / 测试环境）时返回 null，整条链路不缓存 */
export function resolveVideoDigestCacheRoot() {
    try {
        return join(app.getPath('userData'), 'cache', 'video-digest');
    }
    catch (err) {
        log.warn('[videoDigest] 拿不到用户数据目录，本次不启用断点续跑缓存', err);
        return null;
    }
}
/**
 * 视频内容 SHA-256（64 位 hex）。
 *
 * 走既有的 `hashPool`（worker_threads 流式读取）：主进程绝不整读大文件。
 * 与 `jobScheduler` 的 `computeFileHash` 同算法，索引路径传进来的哈希可直接复用，
 * 不会为同一个视频产生第二个缓存目录。
 */
export async function hashVideoContent(filePath) {
    try {
        return await getHashPool().submit(filePath);
    }
    catch (err) {
        // 哈希失败只让本次「每次都重跑」，不影响拆解本身
        log.warn('[videoDigest] 视频内容哈希失败，本次不启用断点续跑缓存', err);
        return null;
    }
}
// ==================== 指纹 ====================
/**
 * OCR 模型指纹：模型文件 `size + mtimeMs` 的短哈希。
 *
 * 不 hash 模型文件本体（百 MB 级，且与「换个模型」这件事无关紧要——size+mtime
 * 足以区分「换过」与「没换过」）。不可解析时返回 `unknown`：内核把它当放行，
 * 避免「不知道模型是什么」把缓存做成永久未命中。
 */
export function resolveOcrModelFingerprint() {
    try {
        const modelPath = getGlobalModelManager()?.getModelPath('pp-ocrv6-ch');
        if (!modelPath)
            return VIDEO_OCR_FINGERPRINT_UNKNOWN;
        const info = statSync(modelPath);
        return createHash('sha256')
            .update(`${info.size}:${Math.round(info.mtimeMs)}`)
            .digest('hex')
            .slice(0, 16);
    }
    catch {
        return VIDEO_OCR_FINGERPRINT_UNKNOWN;
    }
}
/**
 * 视觉判读指纹：模型 id + 提示词/解析版本 + 清晰度守卫版本 + 送 VLM 副本宽度 + 思考档位。
 *
 * 与 OCR 模型指纹**分开**：两者失效节奏不同，合并会让换 VLM 模型白白丢掉几百帧
 * OCR 劳动。任一取不到时返回 `unknown`（不视为失效）。
 * r 分量：降分辨率改变同一帧的判读输入，改宽度必须重判结构段；独立成分量，
 * 不与提示词版本（p）互相牵连。
 * t 分量：思考档位改变同一帧的判读产出（reasoning 影响结构判断，且思考模式下
 * temperature 被忽略）——换档位必须重判结构段，不得沿用旧档位的结果
 * （提交定格语义：用户开慢档不能拿到快档的旧判读）。独立成分量，不与 p 牵连；
 * 新增本分量会让旧缓存（无 t）不命中，属一次性重判。
 *
 * 不再含帧数上限（图的 m 分量）：预算只决定「哪几帧送去判」，不改变「已判的那帧
 * 得出什么」；把它写进指纹会让「调整预算规则」变成「全片结构重判」，是无意义失效。
 */
export function resolveVlmFingerprint(options = {}) {
    const modelName = getEnabledLlmConfig()?.modelName?.trim();
    if (!modelName)
        return VIDEO_OCR_FINGERPRINT_UNKNOWN;
    return [
        modelName,
        `p${FRAME_VISION_PROMPT_VERSION}`,
        `g${FRAME_OCR_GUARD_VERSION}`,
        `r${VIDEO_VLM_MAX_WIDTH}`,
        `t${options.thinkingEnabled ? 1 : 0}`
    ].join('|');
}
// ==================== 快照存储面（fs） ====================
/**
 * 目录快照存储：读 / 原子写 / 整份删除。
 *
 * 临时文件名必须唯一：同一个视频可能被「加入阅读」与「聊天」两条路径同时拆解，
 * 共用 `frames.json.tmp` 会互相截断。写失败一律抛出，由内核转成
 * 「停用本次缓存 + 告警一次」——这里不做降级。
 */
export function createFsVideoOcrCacheStore(params) {
    const dir = params.dir;
    const target = join(dir, SNAPSHOT_FILE);
    return {
        readSnapshot() {
            try {
                return readFileSync(target, 'utf8');
            }
            catch (err) {
                // 第一次拆解没有快照是常态，不当故障；其余读取异常抛给内核降级
                if (err.code === 'ENOENT')
                    return null;
                throw err;
            }
        },
        writeSnapshot(json) {
            mkdirSync(dir, { recursive: true });
            const tmp = join(dir, `${SNAPSHOT_FILE}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`);
            writeFileSync(tmp, json, 'utf8');
            renameSync(tmp, target);
        },
        removeSnapshot() {
            // 整份作废是清理动作，不是缓存契约：删不掉只影响下次命中率，不影响本次拆解
            try {
                rmSync(dir, { recursive: true, force: true });
            }
            catch (err) {
                log.warn(`[videoDigest] 旧识别缓存清理失败：${dir}`, err);
            }
        }
    };
}
// ==================== 按哈希删除（用户删除视频时联动） ====================
/**
 * 删除指定内容哈希的整个识别缓存目录（用户删除视频时的联动清理）。
 *
 * 停止阅读后缓存要保留供「继续阅读」断点续跑，只有视频被删除才清。
 * 目录不存在是常态（从未拆解过 / 已被 30 天清理），`force` 幂等；
 * 其余失败抛出，由调用方 fail-soft 留痕——清理不该阻断用户删除。
 */
export async function removeVideoDigestCacheByHash(contentHash) {
    const root = resolveVideoDigestCacheRoot();
    if (!root)
        return;
    // 与过期清理同一道守卫：只碰名字形如内容哈希的目录，挡住任何越界路径
    if (!CONTENT_HASH_DIR_PATTERN.test(contentHash))
        return;
    const target = join(root, contentHash);
    await rm(target, { recursive: true, force: true });
    log.info(`[videoDigest] 已随视频删除清理识别缓存：${target}`);
}
// ==================== 过期清理 ====================
/**
 * 清理超过 30 天未落盘的视频识别缓存目录。
 *
 * 清单挑选是纯函数（`selectExpiredVideoDigestCacheDirs`），这里只负责读目录与删；
 * 单个目录失败只 warn——清理不该影响本次拆解。
 */
export async function pruneExpiredVideoDigestCache(root, now) {
    let names;
    try {
        names = await readdir(root);
    }
    catch {
        return;
    }
    const entries = [];
    for (const name of names) {
        if (!CONTENT_HASH_DIR_PATTERN.test(name))
            continue;
        const target = join(root, name);
        try {
            const info = await stat(target);
            if (!info.isDirectory())
                continue;
            entries.push({ name, mtimeMs: info.mtimeMs });
        }
        catch {
            // 单个目录读不到不影响其余
        }
    }
    for (const name of selectExpiredVideoDigestCacheDirs(entries, now)) {
        const target = join(root, name);
        try {
            await rm(target, { recursive: true, force: true });
            log.info(`[videoDigest] 已清理 30 天未用的识别缓存：${target}`);
        }
        catch (err) {
            log.warn(`[videoDigest] 识别缓存清理失败：${target}`, err);
        }
    }
}
// ==================== 会话组装 ====================
/**
 * 组装一次拆解用的缓存会话；拿不到根目录时返回 null（不缓存）。
 *
 * 调用方拿到后先 `load()`：false 表示「本次按无缓存跑」，但会话仍可写新快照——
 * 版本/指纹不一致的旧快照已在 `load()` 里整份作废。
 */
export function createVideoDigestCacheSession(params) {
    const root = params.cacheRootDir ?? resolveVideoDigestCacheRoot();
    if (!root)
        return null;
    return createVideoOcrCacheSession({
        store: createFsVideoOcrCacheStore({ dir: join(root, params.contentHash) }),
        expected: {
            algorithmVersion: VIDEO_OCR_ALGORITHM_VERSION,
            modelFingerprint: resolveOcrModelFingerprint(),
            frameCount: params.frameCount,
            durationMs: params.durationMs
        },
        onError: (message) => log.warn(message)
    });
}
