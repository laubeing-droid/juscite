/**
 * 主进程侧的 ONNX 推理客户端（P05-W09 Node fork 版）。
 *
 * 职责：
 * - 懒启动子进程（承载 onnxruntime-node；原 Electron utilityProcess 改
 *   node:child_process.fork）
 * - 把推理请求序列化为 RPC，等待结果
 * - 子进程崩溃时拒绝在途请求、自动重启（有 2 次上限），并把状态降级
 *
 * 主进程本身绝不 require('onnxruntime-node')，因此原生崩溃只会终止子进程。
 *
 * P05-W09 边界差异（KNOWLEDGE-MATERIALS-BOUNDARIES-01）：
 * - 仅保留 request/pending/id/timeout/handleMessage/handleExit/
 *   崩溃重启 2 次上限/懒启动/priority；删除本分包不需要的 OCR/方向/布局
 *   方法与其依赖（toWorkerImageSource 等不再导入）；
 * - `import { utilityProcess } from 'electron'` 改为
 *   `import { fork } from 'node:child_process'`，
 *   fork(workerEntry, [], { stdio:['ignore','ignore','pipe','ipc'],
 *   serialization:'advanced', windowsHide:true })，postMessage 改 send；
 * - request 的 signal 只取消调用者与排队项，不杀共享进程；
 *   活动 ORT 推理迟到的 response 丢弃且不提交索引；
 * - 新增 encode 消息（同一次 forward 拉 dense_vecs+sparse_vecs）。
 */
import { fork } from 'node:child_process';
import { constants as osConstants, setPriority } from 'node:os';
import { fileURLToPath } from 'node:url';
import { ONNX_WORKER_SERVICE_NAME, ONNX_WORKER_TIMEOUT_CODE, ONNX_WORKER_UNAVAILABLE_CODE, ONNX_REQUEST_CANCELLED_CODE } from './onnxWorkerProtocol.js';
/** Node fork 下 worker 入口与本文件同目录 */
const WORKER_SCRIPT_PATH = fileURLToPath(new URL('./onnx-worker-node.mjs', import.meta.url));
const DEFAULT_REQUEST_TIMEOUT_MS = 180_000;
/** 稀疏/编码是单段文本，超时给短一些以便快速降级 */
const LIGHT_REQUEST_TIMEOUT_MS = 30_000;
const INITIALIZE_TIMEOUT_MS = 60_000;
/** 超过该时长未再崩溃才重置重启计数，避免“握手成功→推理崩溃”的死循环 */
const RESTART_WINDOW_MS = 5 * 60_000;
/** 崩溃后最多自动重启次数，超过后永久降级，避免崩溃循环 */
const MAX_RESTARTS = 2;
/** 子进程重启后首次推理仍需建会话（BGE-M3 是最大模型），不能用轻量预算 */
const COLD_START_REQUEST_TIMEOUT_MS = 120_000;
/**
 * 默认子进程优先级：低于正常（不写死数字 10，按平台常量取）。
 * Node 的 `os.setPriority` 只在 POSIX 平台存在，Windows 下拿不到就跳过。
 */
const PRIORITY_BELOW_NORMAL = osConstants?.priority?.PRIORITY_BELOW_NORMAL ?? 10;
export class OnnxWorkerClient {
    options;
    child = null;
    pending = new Map();
    /** 已取消请求的 id 集合：活动推理迟到 response 按此丢弃，不提交索引 */
    abortedRequestIds = new Set();
    seq = 0;
    disposed = false;
    starting = null;
    /** 滚动窗口内的崩溃时间戳（只保留 RESTART_WINDOW_MS 以内的），用于识别崩溃循环 */
    crashTimes = [];
    /** 子进程内已建过会话的 modelId：这些模型后续请求走轻量预算，其余走冷启动预算 */
    warmedModelIds = new Set();
    lastStatus = {
        status: 'uninitialized',
        onnxRuntimeVersion: null,
        availableModels: [],
        degradedCapabilities: []
    };
    /** 优先级只尝试一次（成功或失败都不再重试，避免每帧刷日志） */
    priorityApplied = false;
    constructor(options = {}) {
        this.options = options;
    }
    async initialize() {
        try {
            await this.ensureStarted();
            const status = (await this.request({ id: 0, type: 'initialize' }, this.timeoutFor(INITIALIZE_TIMEOUT_MS)));
            this.lastStatus = status;
            // initialize 只加载运行时并列出模型，不建具体会话；首次推理仍需建会话
            this.warmedModelIds.clear();
        }
        catch (error) {
            this.markFailed(error);
            throw error instanceof Error ? error : new Error(String(error));
        }
    }
    getStatus() {
        return {
            ...this.lastStatus,
            availableModels: [...this.lastStatus.availableModels],
            degradedCapabilities: [...this.lastStatus.degradedCapabilities]
        };
    }
    async dispose() {
        this.disposed = true;
        try {
            if (this.child) {
                await this.request({ id: 0, type: 'dispose' }, this.timeoutFor(10_000)).catch(() => undefined);
            }
        }
        finally {
            this.rejectAllPending(new Error('ONNX worker 已释放'));
            this.child?.kill();
            this.child = null;
            this.lastStatus = {
                status: 'uninitialized',
                onnxRuntimeVersion: null,
                availableModels: [],
                degradedCapabilities: []
            };
        }
    }
    /**
     * 稀疏推理（原 SparseEncoder 推理路径保留）。
     * materials.encode 的同一次 forward 已含 sparse，通常无需再走这里。
     */
    async runSparse(params) {
        await this.initializeIfNeeded();
        const outcome = (await this.request({
            id: 0,
            type: 'sparse',
            params: {
                modelId: params.modelId,
                modelPath: params.modelPath,
                inputIds: params.inputIds,
                attentionMask: params.attentionMask,
                reluThreshold: params.reluThreshold
            }
        }, this.timeoutFor(this.timeoutForModel(params.modelId, LIGHT_REQUEST_TIMEOUT_MS)), params.signal));
        this.warmedModelIds.add(params.modelId);
        return outcome;
    }
    /**
     * 编码请求（本分包新增）：同一次 CPU forward 拉 dense_vecs+sparse_vecs。
     * kind: 'dense' | 'sparse' | 'both'
     */
    async runEncode(params) {
        await this.initializeIfNeeded();
        const outcome = (await this.request({
            id: 0,
            type: 'encode',
            params: {
                modelId: params.modelId,
                modelPath: params.modelPath,
                inputIds: params.inputIds,
                attentionMask: params.attentionMask,
                specialIds: params.specialIds,
                kind: params.kind
            }
        }, this.timeoutFor(this.timeoutForModel(params.modelId, LIGHT_REQUEST_TIMEOUT_MS)), params.signal));
        this.warmedModelIds.add(params.modelId);
        return outcome;
    }
    /**
     * 请求预算：测试可统一覆盖；生产按请求类型取默认值。
     */
    timeoutFor(fallbackMs) {
        return this.options.requestTimeoutMs ?? fallbackMs;
    }
    /** 未建过会话的模型首次推理需计入建会话开销，用冷启动预算 */
    timeoutForModel(modelId, fallbackMs) {
        return this.warmedModelIds.has(modelId) ? fallbackMs : COLD_START_REQUEST_TIMEOUT_MS;
    }
    /**
     * 启动子进程。已启动或启动中直接复用。
     * 启动本身不做 initialize 握手，由调用方按需发 initialize 请求。
     */
    async ensureStarted() {
        if (this.disposed) {
            throw new Error('ONNX worker 已释放，无法继续推理');
        }
        if (this.child) {
            return;
        }
        if (this.starting) {
            return this.starting;
        }
        this.starting = (async () => {
            this.lastStatus = { ...this.lastStatus, status: 'initializing' };
            const child = fork(this.options.workerPath ?? WORKER_SCRIPT_PATH, [], {
                stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
                serialization: 'advanced',
                windowsHide: true
            });
            this.child = child;
            // pid 在子进程真正 spawn 之前可能是 undefined，所以先试一次、
            // 再挂 spawn 兜底；两者都只为「降优先级」，不阻塞启动，失败也只 warn 一次。
            this.applyProcessPriority(child);
            child.once('spawn', () => this.applyProcessPriority(child));
            child.on('message', (message) => {
                this.handleMessage(message);
            });
            child.on('exit', (code) => {
                this.handleExit(code, child);
            });
        })();
        try {
            await this.starting;
        }
        finally {
            this.starting = null;
        }
    }
    /**
     * 降优先级：推理子进程是纯后台批处理，不该和前台任务抢 CPU。
     * 平台未实现 `os.setPriority`、或进程已退出/权限不足时都会失败——一律只 warn 一次。
     */
    applyProcessPriority(child) {
        if (this.priorityApplied || typeof setPriority !== 'function')
            return;
        const pid = child.pid;
        if (typeof pid !== 'number')
            return;
        const priority = this.options.processPriority ?? PRIORITY_BELOW_NORMAL;
        try {
            setPriority(pid, priority);
            this.priorityApplied = true;
        }
        catch (error) {
            // 失败不重试（每帧重试只会刷日志），也不影响识别
            this.priorityApplied = true;
            console.warn(`[onnxWorkerClient] 子进程降优先级失败（不影响识别）：${error instanceof Error ? error.message : String(error)}`);
        }
    }
    async initializeIfNeeded() {
        if (this.lastStatus.status === 'ready' || this.lastStatus.status === 'degraded') {
            await this.ensureStarted();
            return;
        }
        if (this.lastStatus.status === 'failed') {
            throw new Error(this.lastStatus.initializationError ?? 'ONNX 推理子进程不可用');
        }
        await this.initialize();
    }
    /**
     * 发送一次 RPC 请求。
     *
     * signal 只取消「调用者与排队项」：请求还在本地登记（排队）时摘除并 reject；
     * 已进入子进程的活动 ORT 推理无法硬取消——登记到 abortedRequestIds，
     * 迟到的 response 被 handleMessage 丢弃，调用方早 reject，绝不提交索引。
     * 不 kill 共享子进程（其他请求可能正在共用它）。
     */
    request(request, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, signal = null) {
        return new Promise((resolve, reject) => {
            if (!this.child) {
                const unavailable = new Error('ONNX worker 尚未启动');
                unavailable.code = ONNX_WORKER_UNAVAILABLE_CODE;
                reject(unavailable);
                return;
            }
            const id = ++this.seq;
            if (signal?.aborted) {
                const cancelError = new Error(`ONNX worker 请求已取消（${request.type}）`);
                cancelError.code = ONNX_REQUEST_CANCELLED_CODE;
                reject(cancelError);
                return;
            }
            const timer = setTimeout(() => {
                this.pending.delete(id);
                if (signal) {
                    this.abortedRequestIds.delete(id);
                }
                const timeoutError = new Error(`ONNX worker 请求超时（${request.type}，${timeoutMs}ms）`);
                timeoutError.code = ONNX_WORKER_TIMEOUT_CODE;
                reject(timeoutError);
            }, timeoutMs);
            const onAbort = () => {
                if (this.pending.has(id)) {
                    // 排队中（尚未被子进程处理）：直接摘除
                    this.pending.delete(id);
                    clearTimeout(timer);
                    const cancelError = new Error(`ONNX worker 请求已取消（${request.type}）`);
                    cancelError.code = ONNX_REQUEST_CANCELLED_CODE;
                    reject(cancelError);
                }
                else {
                    // 活动 ORT 推理：无法硬取消，丢弃迟到 response
                    this.abortedRequestIds.add(id);
                }
            };
            signal?.addEventListener('abort', onAbort, { once: true });
            this.pending.set(id, { resolve, reject, timer, signal, onAbort });
            try {
                this.child.send({ ...request, id });
            }
            catch (error) {
                // 子进程已退出但 exit 事件尚未送达：清理本次登记并失败
                this.pending.delete(id);
                clearTimeout(timer);
                signal?.removeEventListener('abort', onAbort);
                reject(error instanceof Error ? error : new Error(String(error)));
            }
        });
    }
    handleMessage(response) {
        if (this.abortedRequestIds.has(response.id)) {
            // 已取消请求的迟到 response：丢弃，调用方早已 reject，不提交索引
            this.abortedRequestIds.delete(response.id);
            return;
        }
        const pending = this.pending.get(response.id);
        if (!pending) {
            return;
        }
        this.pending.delete(response.id);
        clearTimeout(pending.timer);
        pending.signal?.removeEventListener('abort', pending.onAbort);
        if (response.ok) {
            pending.resolve(response.result);
            return;
        }
        const error = new Error(response.error.message);
        error.code = response.error.code;
        pending.reject(error);
    }
    handleExit(code, child) {
        // 旧子进程的迟到 exit 不应摘掉新子进程的引用（否则新进程变孤儿）
        if (this.child !== child) {
            return;
        }
        const wasDisposed = this.disposed;
        this.child = null;
        // 子进程已死：重启后的新进程要重新降优先级，否则 MAX_RESTARTS 窗口内的重启
        // 会回到正常优先级，正好违背「不抢前台任务」这个设计初衷
        this.priorityApplied = false;
        this.rejectAllPending(new Error(`ONNX worker 异常退出（code=${code}）`));
        if (wasDisposed) {
            return;
        }
        console.error(`[onnxWorkerClient] ONNX 推理子进程退出（code=${code}），主进程继续运行`);
        // 已 latch 的 failed 不能被覆盖回 initializing，否则永久降级闸门失效
        if (this.lastStatus.status === 'failed') {
            return;
        }
        // 滚动窗口计数：只有「短时间内连续崩溃」才算崩溃循环；
        // 跨小时的偶发崩溃（如内存压力）不应累积成终身上限
        const now = Date.now();
        this.crashTimes = this.crashTimes.filter((t) => now - t <= RESTART_WINDOW_MS);
        this.crashTimes.push(now);
        if (this.crashTimes.length > MAX_RESTARTS) {
            this.markFailed(new Error(`ONNX worker 在 ${RESTART_WINDOW_MS / 60_000} 分钟内连续崩溃，已降级`));
            return;
        }
        // 子进程已死：会话列表已失效，不能让上层状态快照继续列出旧模型；
        // 下一个请求会重新建会话，因此重置冷启动标记
        this.warmedModelIds.clear();
        this.lastStatus = {
            ...this.lastStatus,
            status: 'initializing',
            availableModels: []
        };
        // 重置状态后由下一次推理请求触发重启，避免崩溃循环持续占用 CPU
    }
    markFailed(error) {
        const message = error instanceof Error ? error.message : String(error);
        this.lastStatus = {
            status: 'failed',
            onnxRuntimeVersion: null,
            availableModels: [],
            degradedCapabilities: ['embedding', 'sparse_vector'],
            initializationError: message
        };
        // 失败路径不清空在途请求的话，它们要等自己的定时器（最长 180s）才失败，
        // 因为随后 kill 触发的 exit 会被 handleExit 的身份校验拦下
        this.rejectAllPending(new Error(`ONNX 推理子进程不可用：${message}`));
        // 握手失败/超时的子进程可能仍存活并占着内存，这里主动回收（kill 会触发 exit，由 handleExit 兜底）
        const child = this.child;
        this.child = null;
        child?.kill();
    }
    rejectAllPending(error) {
        for (const [id, pending] of this.pending) {
            this.pending.delete(id);
            clearTimeout(pending.timer);
            pending.signal?.removeEventListener('abort', pending.onAbort);
            pending.reject(error);
        }
        this.abortedRequestIds.clear();
    }
}
let singletonClient = null;
/** 插件内单例：所有 ONNX 推理都经由该客户端进入 fork 子进程 */
export function getOnnxInferenceClient() {
    singletonClient ??= new OnnxWorkerClient();
    return singletonClient;
}
/** 仅供测试：重置单例 */
export function __resetOnnxInferenceClientForTest() {
    singletonClient = null;
}
