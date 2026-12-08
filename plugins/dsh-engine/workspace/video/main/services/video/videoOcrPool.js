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
export function createVideoOcrPool(options) {
    const readFreeMem = options.freeMemBytes ?? (() => getAvailableMemBytes());
    const minFreeMemBytes = options.minFreeMemBytes ?? DEFAULT_MIN_FREE_MEM_BYTES;
    const warn = options.onWarn ?? (() => undefined);
    const warmClient = options.warmup ??
        (async (client) => {
            if (typeof client.warmupOcrSession === 'function') {
                await client.warmupOcrSession();
                return;
            }
            await client.initialize();
        });
    let lane1 = null;
    let lane2 = null;
    let lane1Ready = null;
    let lane2Starting = null;
    /** lane1 首帧识别成功：第二路懒启动的唯一开关 */
    let lane1Succeeded = false;
    /**
     * 允许重建的退役 lane（ordinal）：只有「连续超时熔断」会把 ordinal 登记进来。
     * 内存水位 / 崩溃 / 预热失败退役都是终态裁定（余下走单路），不得被懒启动或
     * ensureReady 悄悄拉回来。
     */
    const rebuildable = new Set();
    /** 每路已用掉的重建次数（任务内） */
    const rebuildCount = { 1: 0, 2: 0 };
    let disposed = false;
    let disposing = null;
    function ensureLane(ordinal) {
        const existing = ordinal === 1 ? lane1 : lane2;
        // 退役的 lane 不复用（重建路径靠这里换新子进程）：新对象替换引用，
        // 旧对象由它自己的 disposing 收尾，互不影响
        if (existing && !existing.retired)
            return existing;
        const lane = {
            ordinal,
            client: options.clientFactory(),
            ready: false,
            retired: false,
            inFlight: 0,
            timeoutStreak: 0,
            drainWaiters: [],
            disposing: null
        };
        if (ordinal === 1)
            lane1 = lane;
        else
            lane2 = lane;
        return lane;
    }
    function hasLiveLane() {
        return [lane1, lane2].some((lane) => lane !== null && !lane.retired);
    }
    function waitForDrain(lane) {
        if (lane.inFlight === 0)
            return Promise.resolve();
        return new Promise((resolve) => {
            lane.drainWaiters.push(resolve);
        });
    }
    function releaseDrainWaiters(lane) {
        if (lane.inFlight > 0)
            return;
        for (const resolve of lane.drainWaiters.splice(0))
            resolve();
    }
    /** 退役 = 永久降档：不再派发新帧，在途帧照常收尾后再 dispose */
    function retireLane(lane, reason) {
        if (lane.retired)
            return lane.disposing ?? Promise.resolve();
        lane.retired = true;
        warn(`[videoOcrPool] 第 ${lane.ordinal} 路 OCR 退役：${reason}`);
        lane.disposing = (async () => {
            await waitForDrain(lane);
            try {
                await lane.client.dispose();
            }
            catch (err) {
                warn(`[videoOcrPool] 第 ${lane.ordinal} 路释放失败（不影响拆解）：${err instanceof Error ? err.message : String(err)}`);
            }
        })();
        return lane.disposing;
    }
    /** 保险丝一 · 内存水位：低于水位时第二路退役，本任务余下帧全走 1 路 */
    function applyMemoryFuse() {
        if (!lane2 || lane2.retired)
            return;
        const free = readFreeMem();
        // 探测失败（null）按「未知」放行：不知道不等于不够
        if (free === null || free >= minFreeMemBytes)
            return;
        warn(`[videoOcrPool] 可用内存 ${formatMb(free)} 低于 ${formatMb(minFreeMemBytes)}，第二路退役，余下走单路`);
        retireLane(lane2, '内存水位不足');
    }
    /** 保险丝二 · 冷启动错峰：只有 lane1 首帧成功过才 fork 第二路 */
    function startSecondLane() {
        if (options.lanes !== 2 || lane2Starting || !lane1Succeeded || disposed)
            return;
        // 退役的第二路不自动重建：内存水位 / 崩溃 / 预热失败退役都是终态裁定。
        // 唯一例外是超时熔断（applyTimeoutFuse 已把 ordinal 登记进 rebuildable）。
        if (lane2?.retired && !rebuildable.has(2))
            return;
        lane2Starting = (async () => {
            const lane = ensureLane(2);
            try {
                await warmClient(lane.client);
                lane.ready = true;
            }
            catch (err) {
                warn(`[videoOcrPool] 第二路预热失败，退回单路：${err instanceof Error ? err.message : String(err)}`);
                retireLane(lane, '预热失败');
            }
            finally {
                // 启动落定后清空：后续的熔断重建（或内存恢复）还要走同一条启动通道
                lane2Starting = null;
            }
        })();
    }
    function ensureReady() {
        if (lane1Ready)
            return lane1Ready;
        if (disposed)
            return Promise.resolve({ ok: false, reason: 'OCR 通道已释放' });
        // 退役的第一路不自动重建（同 startSecondLane 的裁定）；超时熔断重建会先清
        // lane1Ready 并登记 rebuildable，从这里重新走一遍预热
        if (lane1?.retired && !rebuildable.has(1)) {
            return Promise.resolve({ ok: false, reason: '识别进程已退役' });
        }
        lane1Ready = (async () => {
            const lane = ensureLane(1);
            try {
                await warmClient(lane.client);
                lane.ready = true;
                return { ok: true };
            }
            catch (err) {
                const reason = err instanceof Error ? err.message : String(err);
                warn(`[videoOcrPool] 第一路 OCR 预热失败：${reason}`);
                retireLane(lane, '预热失败');
                return { ok: false, reason };
            }
        })();
        return lane1Ready;
    }
    /** 在岗且在途最少的 lane；在途相同时优先 lane1（单路时行为与现状等价） */
    function pickLane() {
        let best = null;
        for (const lane of [lane1, lane2]) {
            if (!lane || !lane.ready || lane.retired)
                continue;
            if (!best || lane.inFlight < best.inFlight)
                best = lane;
        }
        return best;
    }
    function checkLaneHealth(lane) {
        if (lane.retired)
            return;
        try {
            if (lane.client.getStatus().status === 'failed')
                retireLane(lane, '识别进程不可用');
        }
        catch {
            // 状态查询本身失败不降档：真正的识别失败会从返回结果里体现
        }
    }
    /** 保险丝四 · 连续超时熔断：同一路连续超时说明子进程可能带病（请求积压/内存碎片），换进程止血 */
    function applyTimeoutFuse(lane, result) {
        if (lane.retired)
            return;
        if (result.ok) {
            lane.timeoutStreak = 0;
            return;
        }
        if (!result.timeout)
            return;
        lane.timeoutStreak += 1;
        if (lane.timeoutStreak < TIMEOUT_FUSE_STREAK)
            return;
        lane.timeoutStreak = 0;
        const canRebuild = rebuildCount[lane.ordinal] < MAX_LANE_REBUILDS;
        if (canRebuild) {
            warn(`[videoOcrPool] 第 ${lane.ordinal} 路连续 ${TIMEOUT_FUSE_STREAK} 次识别超时，熔断并重建识别进程`);
            rebuildCount[lane.ordinal] += 1;
            rebuildable.add(lane.ordinal);
            retireLane(lane, '连续识别超时，重建识别进程');
            rebuildLane(lane.ordinal);
        }
        else {
            warn(`[videoOcrPool] 第 ${lane.ordinal} 路重建后仍连续识别超时，永久退役`);
            rebuildable.delete(lane.ordinal);
            retireLane(lane, '重建后仍连续识别超时');
        }
    }
    /**
     * 熔断重建：只针对「进程可能带病」这一类故障换子进程，异步进行，
     * 预热完成前后续帧由另一路接住（或短暂抛 NoOcrLaneAvailableError 归逐帧失败）。
     */
    function rebuildLane(ordinal) {
        if (disposed)
            return;
        if (ordinal === 1) {
            // lane1 的预热缓存随退役作废：立即走 ensureReady 重建（新建 lane + 预热）。
            // 后续帧在重建完成前会 await 同一个 promise，不会重复 fork。
            lane1Ready = null;
            void ensureReady().then((ready) => {
                if (!ready.ok)
                    warn(`[videoOcrPool] 第 1 路重建预热失败：${ready.reason ?? ''}`);
            });
            return;
        }
        // lane2 复用懒启动通道（rebuildable 已放行它的 retired guard）
        startSecondLane();
    }
    async function recognize(framePath, recognizeOptions = {}) {
        if (disposed)
            throw new NoOcrLaneAvailableError('OCR 通道已释放');
        if (!hasLiveLane()) {
            const ready = await ensureReady();
            if (!ready.ok)
                throw new NoOcrLaneAvailableError(ready.reason ?? '预热失败');
        }
        applyMemoryFuse();
        startSecondLane();
        // 另一路正在建、当前又无 lane 可派发（例如 lane1 刚退役）：等它落地再挑。
        // ready 的置位比客户端就绪晚几个微任务，不等就会把「正在建」误判成「全部退役」。
        if (!pickLane() && lane2Starting) {
            await Promise.race([lane2Starting, delay(LANE2_WAIT_TIMEOUT_MS)]);
        }
        // 有 lane 能干活就直接派：不要再为「等第二路建好」空转——那会把并发槽卡住 2s，
        // 而第二路预热通常是十几秒，等于暖机窗口里每帧白等一次。
        const lane = pickLane();
        if (!lane)
            throw new NoOcrLaneAvailableError('全部识别进程已退役');
        lane.inFlight += 1;
        try {
            const result = await options.recognizeFrame(framePath, {
                ...recognizeOptions,
                client: lane.client
            });
            // 只有「识别成功」才算首帧成功（AC 4）：识别失败走的是 `{ok:false}` 返回而不是抛错，
            // 只看有没有返回值会把失败帧也当成开关，接着白 fork 一路子进程。
            if (result.ok && lane.ordinal === 1 && !lane1Succeeded) {
                lane1Succeeded = true;
                // 首帧一成功就拉起第二路：错峰窗口就是「这一帧刚识别完」，
                // 而不是「下一帧要派发」——后者会把 fork + 建会话的耗时摊到用户等待上。
                startSecondLane();
            }
            applyTimeoutFuse(lane, result);
            checkLaneHealth(lane);
            return result;
        }
        catch (err) {
            retireLane(lane, err instanceof Error ? err.message : String(err));
            if (!hasLiveLane())
                throw new NoOcrLaneAvailableError('全部识别进程已失联');
            throw err;
        }
        finally {
            lane.inFlight -= 1;
            releaseDrainWaiters(lane);
        }
    }
    function dispose() {
        if (disposing)
            return disposing;
        disposing = (async () => {
            disposed = true;
            // 第二路可能刚 fork 未完成预热：先等它落地，否则会漏掉一个子进程。
            // 但预热最长 180s——取消路径不能陪着等满，封顶后照旧退役。
            if (lane2Starting) {
                await Promise.race([
                    lane2Starting.catch(() => undefined),
                    delay(LANE2_DISPOSE_WAIT_TIMEOUT_MS)
                ]);
            }
            // 串行释放：两路同时 dispose 会在 IPC 上互抢，收益却为零
            for (const lane of [lane1, lane2]) {
                if (!lane)
                    continue;
                await retireLane(lane, '任务收尾');
            }
        })();
        return disposing;
    }
    return {
        lanes: options.lanes,
        ensureReady,
        recognize,
        hasLiveLane,
        getStats: () => ({
            lanes: options.lanes,
            laneCount: [lane1, lane2].filter((lane) => lane !== null).length,
            liveLanes: [lane1, lane2].filter((lane) => lane !== null && !lane.retired).length,
            readyOrdinals: [lane1, lane2]
                .filter((lane) => lane !== null && lane.ready && !lane.retired)
                .map((lane) => lane.ordinal),
            retiredOrdinals: [lane1, lane2]
                .filter((lane) => lane !== null && lane.retired)
                .map((lane) => lane.ordinal),
            inFlight: (lane1?.inFlight ?? 0) + (lane2?.inFlight ?? 0)
        }),
        dispose
    };
}
