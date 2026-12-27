/**
 * 视频拆解 · OCR 双路进程池（spec-录屏转聊天台账 CAP-11）
 *
 * 只做一件事：把「每帧一次 OCR」派发到 1~2 个**独立 OCR worker 进程**上。
 * 进程承载、会话建立、崩溃重启都留在 `OnnxWorkerClient` 里，本模块只管排队与降档。
 *
 * 三条硬约束（decision-log §9）：
 * - **限 2 路封顶**：不提供 3/4 路配置口子，路数只由 `resolveOcrLanePlan` 决定；
 * - **第二路懒启动**：lane1 首帧识别成功之后才 fork lane2，避免同时加载两套模型
 *   在最不该卡的启动阶段把内存和 CPU 顶满；
 * - **单路是默认安全网**：任何一路预热失败 / 崩溃 / 内存不足都落到「1 路 + 现有失败口径」，
 *   不把整段拆解判成失败。
 *
 * 纯 node 可导入：不 import `electron`，也不 import `videoOcr.ts`（那里会拖进模型管理器）。
 * 客户端与「单帧识别函数」都由调用方注入，测试用假实现即可覆盖全部分支。
 */
import { getAvailableMemBytes } from '../systemProbes.js';
/** 两路都不可用：由调用方映射成逐帧失败（标「待核」）或 `ocr_unavailable`，绝不判整段失败 */
export class NoOcrLaneAvailableError extends Error {
    code = 'ocr_lane_unavailable';
    constructor(reason) {
        super(`没有可用的 OCR 识别进程：${reason}`);
        this.name = 'NoOcrLaneAvailableError';
    }
}
const MB = 1024 * 1024;
/** 第二路退役水位：可用内存低于 1.5GB 时本任务余下帧全部走 1 路（在途不打断；口径见 systemProbes） */
const DEFAULT_MIN_FREE_MEM_BYTES = 1536 * MB;
/**
 * 等第二路就绪的最长时间：只用在「当前无 lane 可派发、第二路正在建」这一窄分支上
 * （例如 lane1 刚退役）。超过这个窗口就按无可用通道处理，不能为了「并行」把帧卡住。
 */
const LANE2_WAIT_TIMEOUT_MS = 2_000;
/**
 * 收尾时等第二路预热落地的上限：预热本身最长 180s，取消/失败收尾不能陪着等满，
 * 超时就交给客户端 `dispose()`——它会 kill 子进程，让在途预热以 reject 收场。
 */
const LANE2_DISPOSE_WAIT_TIMEOUT_MS = 5_000;
/**
 * 连续超时熔断阈值：同一路连续 N 帧超时才动手。单次超时可能是 CPU 尖峰的偶发，
 * 立即重建会把「换进程」这个十几秒的动作变成常态。
 */
const TIMEOUT_FUSE_STREAK = 2;
/** 每路任务内最多重建 1 次：重建后仍连续超时说明不是进程状态问题，落到永久退役（单路） */
const MAX_LANE_REBUILDS = 1;
function formatMb(bytes) {
    return `${Math.round(bytes / MB)}MB`;
}
/** 只用来给「等第二路」封顶：unref 保证不拖住事件循环（测试跑完不会多等 2s） */
function delay(ms) {
    return new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        timer.unref?.();
    });
}
async function defaultWarmClient(client) {
    if (typeof client.warmupOcrSession === 'function')
        return client.warmupOcrSession();
    await client.initialize();
}
function waitForDrain(lane) {
    if (lane.inFlight === 0)
        return Promise.resolve();
    return new Promise((resolve) => { lane.drainWaiters.push(resolve); });
}
function releaseDrainWaiters(lane) {
    if (lane.inFlight > 0)
        return;
    for (const resolve of lane.drainWaiters.splice(0))
        resolve();
}
class VideoOcrPool {
    constructor(options) {
        this.options = options;
        this.readFreeMem = options.freeMemBytes ?? (() => getAvailableMemBytes());
        this.minFreeMemBytes = options.minFreeMemBytes ?? DEFAULT_MIN_FREE_MEM_BYTES;
        this.warn = options.onWarn ?? (() => undefined);
        this.warmClient = options.warmup ?? defaultWarmClient;
        this.lane1 = null;
        this.lane2 = null;
        this.lane1Ready = null;
        this.lane2Starting = null;
        /** lane1 首帧识别成功：第二路懒启动的唯一开关 */
        this.lane1Succeeded = false;
        /** 允许重建的退役 lane（ordinal）：只有「连续超时熔断」会登记进来 */
        this.rebuildable = new Set();
        /** 每路已用掉的重建次数（任务内） */
        this.rebuildCount = { 1: 0, 2: 0 };
        this.disposed = false;
        this.disposing = null;
    }
    lanesList() {
        return [this.lane1, this.lane2];
    }
    ensureLane(ordinal) {
        const existing = ordinal === 1 ? this.lane1 : this.lane2;
        if (existing && !existing.retired)
            return existing;
        const lane = {
            ordinal,
            client: this.options.clientFactory(),
            ready: false,
            retired: false,
            inFlight: 0,
            timeoutStreak: 0,
            drainWaiters: [],
            disposing: null
        };
        if (ordinal === 1)
            this.lane1 = lane;
        else
            this.lane2 = lane;
        return lane;
    }
    hasLiveLane() {
        return this.lanesList().some((lane) => lane !== null && !lane.retired);
    }
    /** 退役 = 永久降档：不再派发新帧，在途帧照常收尾后再 dispose */
    retireLane(lane, reason) {
        if (lane.retired)
            return lane.disposing ?? Promise.resolve();
        lane.retired = true;
        this.warn(`[videoOcrPool] 第 ${lane.ordinal} 路 OCR 退役：${reason}`);
        lane.disposing = (async () => {
            await waitForDrain(lane);
            try {
                await lane.client.dispose();
            }
            catch (err) {
                this.warn(`[videoOcrPool] 第 ${lane.ordinal} 路释放失败（不影响拆解）：${err instanceof Error ? err.message : String(err)}`);
            }
        })();
        return lane.disposing;
    }
    /** 保险丝一 · 内存水位：低于水位时第二路退役，本任务余下帧全走 1 路 */
    applyMemoryFuse() {
        if (!this.lane2 || this.lane2.retired)
            return;
        const free = this.readFreeMem();
        // 探测失败（null）按「未知」放行：不知道不等于不够
        if (free === null || free >= this.minFreeMemBytes)
            return;
        this.warn(`[videoOcrPool] 可用内存 ${formatMb(free)} 低于 ${formatMb(this.minFreeMemBytes)}，第二路退役，余下走单路`);
        this.retireLane(this.lane2, '内存水位不足');
    }
    /** 保险丝二 · 冷启动错峰：只有 lane1 首帧成功过才 fork 第二路 */
    startSecondLane() {
        if (this.options.lanes !== 2 || this.lane2Starting || !this.lane1Succeeded || this.disposed)
            return;
        if (this.lane2?.retired && !this.rebuildable.has(2))
            return;
        this.lane2Starting = (async () => {
            const lane = this.ensureLane(2);
            try {
                await this.warmClient(lane.client);
                lane.ready = true;
            }
            catch (err) {
                this.warn(`[videoOcrPool] 第二路预热失败，退回单路：${err instanceof Error ? err.message : String(err)}`);
                this.retireLane(lane, '预热失败');
            }
            finally {
                this.lane2Starting = null;
            }
        })();
    }
    ensureReady() {
        if (this.lane1Ready)
            return this.lane1Ready;
        if (this.disposed)
            return Promise.resolve({ ok: false, reason: 'OCR 通道已释放' });
        if (this.lane1?.retired && !this.rebuildable.has(1))
            return Promise.resolve({ ok: false, reason: '识别进程已退役' });
        this.lane1Ready = (async () => {
            const lane = this.ensureLane(1);
            try {
                await this.warmClient(lane.client);
                lane.ready = true;
                return { ok: true };
            }
            catch (err) {
                const reason = err instanceof Error ? err.message : String(err);
                this.warn(`[videoOcrPool] 第一路 OCR 预热失败：${reason}`);
                this.retireLane(lane, '预热失败');
                return { ok: false, reason };
            }
        })();
        return this.lane1Ready;
    }
    /** 在岗且在途最少的 lane；在途相同时优先 lane1 */
    pickLane() {
        let best = null;
        for (const lane of this.lanesList()) {
            if (!lane || !lane.ready || lane.retired)
                continue;
            if (!best || lane.inFlight < best.inFlight)
                best = lane;
        }
        return best;
    }
    checkLaneHealth(lane) {
        if (lane.retired)
            return;
        try {
            if (lane.client.getStatus().status === 'failed')
                this.retireLane(lane, '识别进程不可用');
        }
        catch { /* 状态查询本身失败不降档 */ }
    }
    /** 保险丝四 · 连续超时熔断：同一路连续超时说明子进程可能带病，换进程止血 */
    applyTimeoutFuse(lane, result) {
        if (lane.retired)
            return;
        if (result.ok) {
            lane.timeoutStreak = 0;
            return;
        }
        if (!result.timeout || ++lane.timeoutStreak < TIMEOUT_FUSE_STREAK)
            return;
        lane.timeoutStreak = 0;
        if (this.rebuildCount[lane.ordinal] < MAX_LANE_REBUILDS) {
            this.warn(`[videoOcrPool] 第 ${lane.ordinal} 路连续 ${TIMEOUT_FUSE_STREAK} 次识别超时，熔断并重建识别进程`);
            this.rebuildCount[lane.ordinal] += 1;
            this.rebuildable.add(lane.ordinal);
            this.retireLane(lane, '连续识别超时，重建识别进程');
            this.rebuildLane(lane.ordinal);
            return;
        }
        this.warn(`[videoOcrPool] 第 ${lane.ordinal} 路重建后仍连续识别超时，永久退役`);
        this.rebuildable.delete(lane.ordinal);
        this.retireLane(lane, '重建后仍连续识别超时');
    }
    rebuildLane(ordinal) {
        if (this.disposed)
            return;
        if (ordinal === 1) {
            this.lane1Ready = null;
            void this.ensureReady().then((ready) => {
                if (!ready.ok)
                    this.warn(`[videoOcrPool] 第 1 路重建预热失败：${ready.reason ?? ''}`);
            });
            return;
        }
        this.startSecondLane();
    }
    async recognize(framePath, recognizeOptions = {}) {
        if (this.disposed)
            throw new NoOcrLaneAvailableError('OCR 通道已释放');
        if (!this.hasLiveLane()) {
            const ready = await this.ensureReady();
            if (!ready.ok)
                throw new NoOcrLaneAvailableError(ready.reason ?? '预热失败');
        }
        this.applyMemoryFuse();
        this.startSecondLane();
        if (!this.pickLane() && this.lane2Starting) {
            await Promise.race([this.lane2Starting, delay(LANE2_WAIT_TIMEOUT_MS)]);
        }
        const lane = this.pickLane();
        if (!lane)
            throw new NoOcrLaneAvailableError('全部识别进程已退役');
        lane.inFlight += 1;
        try {
            const result = await this.options.recognizeFrame(framePath, { ...recognizeOptions, client: lane.client });
            if (result.ok && lane.ordinal === 1 && !this.lane1Succeeded) {
                this.lane1Succeeded = true;
                this.startSecondLane();
            }
            this.applyTimeoutFuse(lane, result);
            this.checkLaneHealth(lane);
            return result;
        }
        catch (err) {
            this.retireLane(lane, err instanceof Error ? err.message : String(err));
            if (!this.hasLiveLane())
                throw new NoOcrLaneAvailableError('全部识别进程已失联');
            throw err;
        }
        finally {
            lane.inFlight -= 1;
            releaseDrainWaiters(lane);
        }
    }
    getStats() {
        const active = this.lanesList().filter((lane) => lane !== null);
        return {
            lanes: this.options.lanes,
            laneCount: active.length,
            liveLanes: active.filter((lane) => !lane.retired).length,
            readyOrdinals: active.filter((lane) => lane.ready && !lane.retired).map((lane) => lane.ordinal),
            retiredOrdinals: active.filter((lane) => lane.retired).map((lane) => lane.ordinal),
            inFlight: (this.lane1?.inFlight ?? 0) + (this.lane2?.inFlight ?? 0)
        };
    }
    dispose() {
        if (this.disposing)
            return this.disposing;
        this.disposing = (async () => {
            this.disposed = true;
            if (this.lane2Starting) {
                await Promise.race([this.lane2Starting.catch(() => undefined), delay(LANE2_DISPOSE_WAIT_TIMEOUT_MS)]);
            }
            for (const lane of this.lanesList()) {
                if (lane)
                    await this.retireLane(lane, '任务收尾');
            }
        })();
        return this.disposing;
    }
}
export function createVideoOcrPool(options) {
    const pool = new VideoOcrPool(options);
    return {
        lanes: options.lanes,
        ensureReady: () => pool.ensureReady(),
        recognize: (framePath, recognizeOptions) => pool.recognize(framePath, recognizeOptions),
        hasLiveLane: () => pool.hasLiveLane(),
        getStats: () => pool.getStats(),
        dispose: () => pool.dispose()
    };
}
