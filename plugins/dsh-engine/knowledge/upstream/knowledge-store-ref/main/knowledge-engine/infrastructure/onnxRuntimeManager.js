import { createRequire } from 'node:module';
import * as path from 'node:path';
import * as fs from 'node:fs';
const DEFAULT_ONNX_LOG_LEVEL = 'warning';
/**
 * 「体量大到重试代价高」的模型白名单。
 *
 * 只有这类模型才对上层叠加低内存会话参数、并在会话创建失败后熔断。
 *
 * 为什么是显式白名单而不是名字正则：这个判据同时驱动两件后果迥异的事——
 * 「加低内存参数」（只影响吞吐）与「一次失败即进程内永久不可用」（重试代价极大）。
 * 用 `/sparse|bge-m3/i` 这类正则时，将来新增 `bge-m3-dense` 之类同族模型会静默
 * 同时继承两者，既没有编译期报错，也没有任何提示。白名单把「新增模型必须显式登记」
 * 变成可查事实（见 onnxRuntimeManager.test.ts 的未登记模型用例）。
 *
 * OCR（pp-ocrv6-ch）与方向分类（pp-lcnet-doc-ori）都是个位数 MB，重建很便宜，
 * 一次瞬时失败（内存压力 / 初始化竞态）就把它们永久降级得不偿失。
 */
const HEAVY_MODEL_IDS = new Set(['bge-m3-sparse']);
/** 是否为「重试代价高」的模型（白名单判据的唯一出口） */
function isHeavyModel(modelId) {
    return HEAVY_MODEL_IDS.has(modelId);
}
/**
 * ONNX 会话参数：macOS/Electron 下关闭 CPU 内存池（BFC arena）与内存复用模式。
 *
 * 2026-10-22 MAS 1.2.11 崩溃（EXC_BREAKPOINT / SIGTRAP，主线程运行 54s）的栈为：
 * InferenceSession.create → MatMul::PrePack → GemmPackBFp32 → BFCArena::Reserve →
 * operator new(align_val_t) → malloc_zone_memalign → brk。
 * 即 Electron 主进程内 BFC arena 的分块对齐分配会直接带走整个进程
 * （onnxruntime#29763 同类缺陷：Electron 下加载模型/预打包权重时 SIGTRAP，内存压力越大越易触发）。
 * 关闭 arena 后分配改走普通 CPU allocator，绕过该路径；代价是少量分配开销。
 * 仅 darwin 生效，Windows/Linux 维持原参数不动。
 */
export function getOnnxSessionOptions() {
    const base = {
        executionProviders: ['cpu'],
        graphOptimizationLevel: 'all',
        // 与真实探针一致（fixed_contract.worker_protocol.inference_options）：
        // intraOpNumThreads 2 / interOpNumThreads 1
        intraOpNumThreads: 2,
        interOpNumThreads: 1
    };
    if (process.platform !== 'darwin') {
        return base;
    }
    return {
        ...base,
        enableCpuMemArena: false,
        enableMemPattern: false,
        executionMode: 'sequential'
    };
}
let singletonManager = null;
const configuredDllDirs = new Set();
/** 收集 onnxruntime-node 在 Windows 上需要加入 DLL 搜索路径的目录 */
export function collectOnnxNativeDllDirs(deps = {}) {
    if (process.platform !== 'win32') {
        return [];
    }
    const existsSync = deps.existsSync ?? fs.existsSync;
    const readdirSync = deps.readdirSync ?? fs.readdirSync;
    const packageRoots = new Set();
    // P05-W09：DLL 只从固定 onnxruntime-node 原包 bin/native 目录收集——
    // 包根目录由装配方显式传入（插件 config/已备目录一次解析出绝对路径），
    // 删除原 Electron process.resourcesPath / app.asar.unpacked 自动搜索。
    for (const explicitRoot of deps.packageRoots ?? []) {
        if (explicitRoot) {
            packageRoots.add(explicitRoot);
        }
    }
    try {
        const runtimeRequire = (deps.requireFactory ?? createRequire)(import.meta.url);
        const pkgEntry = runtimeRequire.resolve('onnxruntime-node');
        packageRoots.add(path.dirname(path.dirname(pkgEntry)));
    }
    catch {
        // 解析失败时仅依赖显式传入的包根目录
    }
    const dllDirs = [];
    for (const pkgRoot of packageRoots) {
        const binDir = path.join(pkgRoot, 'bin');
        if (!existsSync(binDir))
            continue;
        const entries = readdirSync(binDir, { withFileTypes: true });
        for (const entry of entries) {
            if (!entry.isDirectory() || !entry.name.startsWith('napi-v'))
                continue;
            const platformDir = path.join(binDir, entry.name, process.platform, process.arch);
            if (!existsSync(platformDir))
                continue;
            const bindingPath = path.join(platformDir, 'onnxruntime_binding.node');
            const runtimeDllPath = path.join(platformDir, 'onnxruntime.dll');
            if (existsSync(bindingPath) && existsSync(runtimeDllPath)) {
                dllDirs.push(platformDir);
            }
        }
    }
    return dllDirs;
}
/**
 * Windows 生产环境：将 onnxruntime.dll 所在目录加入 DLL 搜索路径。
 * 应在任何 `require('onnxruntime-node')` 之前调用（建议主进程启动最早阶段）。
 */
export function ensureOnnxNativeDllSearchPath(deps = {}) {
    if (process.platform !== 'win32') {
        return [];
    }
    const added = [];
    for (const dllDir of collectOnnxNativeDllDirs(deps)) {
        if (configuredDllDirs.has(dllDir))
            continue;
        process.env.PATH = dllDir + path.delimiter + (process.env.PATH || '');
        const addDllDirectory = process.addDllDirectory;
        if (typeof addDllDirectory === 'function') {
            try {
                addDllDirectory(dllDir);
            }
            catch {
                // 目录已添加或当前 Node 版本不支持时忽略
            }
        }
        configuredDllDirs.add(dllDir);
        added.push(dllDir);
    }
    return added;
}
export class OnnxInitError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = 'OnnxInitError';
        this.code = code;
    }
}
export class OnnxSessionError extends Error {
    code;
    modelId;
    constructor(code, message, modelId) {
        super(message);
        this.name = 'OnnxSessionError';
        this.code = code;
        this.modelId = modelId;
    }
}
export class OnnxRuntimeManager {
    deps;
    sessions = new Map();
    status = 'uninitialized';
    ort = null;
    initError = null;
    initPromise = null;
    degradedCapabilities = new Set();
    onnxRuntimeVersion = null;
    /** 串行化原生会话创建（见 createSessionSerially） */
    sessionCreateQueue = Promise.resolve();
    /**
     * session 创建失败的熔断记录。
     * 大模型（bge-m3 权重 2.1 GB）创建失败多为内存不足，重试只会反复触发同等体量的
     * native 分配并把日志刷满，因此同一 modelId 失败后直接复用错误，直到 dispose。
     */
    sessionCreateFailures = new Map();
    constructor(deps = {}) {
        this.deps = deps;
    }
    async initialize() {
        if (this.status === 'ready' || this.status === 'degraded') {
            return;
        }
        if (this.initPromise) {
            await this.initPromise;
            return;
        }
        this.status = 'initializing';
        this.initPromise = this.doInitialize();
        await this.initPromise;
    }
    async getSession(modelId, modelPath) {
        const cached = this.sessions.get(modelId);
        if (cached) {
            cached.lastUsedAt = this.now();
            return cached.session;
        }
        const createFailure = this.sessionCreateFailures.get(modelId);
        if (createFailure) {
            throw createFailure;
        }
        if (this.status === 'uninitialized' || this.status === 'failed') {
            await this.initialize();
        }
        if (this.status === 'failed' || !this.ort) {
            throw new OnnxSessionError('ONNX_RUNTIME_FAILED', this.initError?.message ?? 'ONNX 运行时初始化失败', modelId);
        }
        if (!modelPath) {
            throw new OnnxSessionError('ONNX_MODEL_NOT_FOUND', `模型 ${modelId} 缺少可用路径`, modelId);
        }
        const memoryCheck = this.checkMemoryBudget(modelId);
        if (!memoryCheck.allowed) {
            // 内存预算拦截已禁用（用户明确要求）；仅保留语义钩子供日后调度使用
            void memoryCheck;
        }
        try {
            const session = await this.createSessionSerially(modelId, modelPath);
            const now = this.now();
            this.sessions.set(modelId, {
                session,
                modelId,
                modelPath,
                createdAt: now,
                lastUsedAt: now
            });
            if (this.status !== 'degraded') {
                this.status = 'ready';
            }
            return session;
        }
        catch (error) {
            const sessionError = new OnnxSessionError('ONNX_SESSION_CREATE_FAILED', this.buildSessionErrorMessage(error, modelId, modelPath), modelId);
            // 只对重试代价高的模型熔断：建一次就是又一次 GB 级原生分配，反复失败只会
            // 连续拉高内存峰值。小模型的创建失败多是内存压力下的瞬时现象，允许调用方重试。
            if (isHeavyModel(modelId)) {
                this.sessionCreateFailures.set(modelId, sessionError);
            }
            throw sessionError;
        }
    }
    getStatus() {
        const errorInfo = this.initError
            ? {
                code: this.initError.code,
                message: this.initError.message
            }
            : undefined;
        return {
            status: this.status,
            onnxRuntimeVersion: this.onnxRuntimeVersion,
            availableModels: [...this.sessions.keys()],
            degradedCapabilities: [...this.degradedCapabilities],
            initializationError: this.initError?.message,
            errorInfo,
            memoryUsageMb: this.getMemoryUsageMb()
        };
    }
    async dispose() {
        for (const entry of this.sessions.values()) {
            await this.releaseSession(entry.session);
        }
        this.sessions.clear();
        this.sessionCreateFailures.clear();
        this.ort = null;
        this.initError = null;
        this.initPromise = null;
        this.degradedCapabilities.clear();
        this.onnxRuntimeVersion = null;
        this.status = 'uninitialized';
    }
    async doInitialize() {
        try {
            ensureOnnxNativeDllSearchPath({
                requireFactory: this.deps.requireFactory
            });
            const runtimeRequire = (this.deps.requireFactory ?? createRequire)(import.meta.url);
            const loaded = runtimeRequire('onnxruntime-node');
            loaded.env.logLevel = DEFAULT_ONNX_LOG_LEVEL;
            this.ort = loaded;
            this.initError = null;
            this.onnxRuntimeVersion = this.resolveRuntimeVersion(loaded);
            this.status = this.degradedCapabilities.size > 0 ? 'degraded' : 'ready';
        }
        catch (error) {
            this.ort = null;
            this.initError = this.classifyInitError(error);
            this.onnxRuntimeVersion = null;
            this.degradedCapabilities = new Set(['embedding', 'sparse_vector']);
            this.status = 'failed';
        }
        finally {
            this.initPromise = null;
        }
    }
    classifyInitError(error) {
        const message = error instanceof Error ? error.message : String(error);
        const normalized = message.toLowerCase();
        if (normalized.includes('abi') ||
            normalized.includes('napi') ||
            normalized.includes('version mismatch')) {
            return new OnnxInitError('ONNX_ABI_MISMATCH', message);
        }
        if (normalized.includes('cannot find module') ||
            normalized.includes('module could not be found') ||
            normalized.includes('binding')) {
            return new OnnxInitError('ONNX_BINDING_ERROR', message);
        }
        return new OnnxInitError('ONNX_INIT_FAILED', message);
    }
    /**
     * 串行创建原生会话：OCR / 方向分类 / sparse 多个会话可能同时初始化，
     * 并发 create 会叠加原生堆峰值、放大 BFCArena 崩溃概率；排队一次只建一个。
     */
    createSessionSerially(modelId, modelPath) {
        const ort = this.ort;
        if (!ort) {
            return Promise.reject(new Error('ONNX 运行时未初始化'));
        }
        const next = this.sessionCreateQueue.then(() => ort.InferenceSession.create(modelPath, this.resolveSessionOptions(modelId)));
        // 队列自身吞掉失败，避免单次失败让后续创建全部被拒绝
        this.sessionCreateQueue = next.catch(() => undefined);
        return next;
    }
    /**
     * 按模型挑选会话参数。
     *
     * 基线仍走 getOnnxSessionOptions()（darwin 下关 arena 规避 BFCArena SIGTRAP）；
     * 稀疏向量大模型在此之上再关内存池与复用：bge-m3 权重 fp32 约 2.1 GB，
     * 默认 arena 会让加载峰值逼近 4 GB，低配机上稳定映射为 bad allocation。
     * OCR 类小模型不叠加，避免牺牲吞吐。
     */
    resolveSessionOptions(modelId) {
        const base = getOnnxSessionOptions();
        if (!isHeavyModel(modelId)) {
            return base;
        }
        return {
            ...base,
            enableCpuMemArena: false,
            enableMemPattern: false,
            intraOpNumThreads: 2
        };
    }
    buildSessionErrorMessage(error, modelId, modelPath) {
        const reason = error instanceof Error ? error.message : String(error);
        return `创建 ONNX Session 失败：modelId=${modelId}，modelPath=${modelPath}，原因=${reason}`;
    }
    resolveRuntimeVersion(ort) {
        const envWithVersions = ort.env;
        return envWithVersions.version ?? envWithVersions.versions?.node ?? null;
    }
    checkMemoryBudget(modelId) {
        // 内存预算拦截已废弃：任何 modelId 都放行。保留函数签名以防外部调用点编译报错。
        const capability = this.resolveCapability(modelId);
        return { allowed: true, capability, reason: '' };
    }
    resolveCapability(modelId) {
        return /ocr|paddle|ppocr/i.test(modelId) ? 'ocr' : 'sparse_vector';
    }
    getMemoryUsageMb() {
        const memoryUsage = (this.deps.memoryUsage ?? process.memoryUsage)();
        return Math.round(memoryUsage.rss / 1024 / 1024);
    }
    now() {
        return (this.deps.now ?? Date.now)();
    }
    async releaseSession(session) {
        const releasable = session;
        if (typeof releasable.release === 'function') {
            await releasable.release();
        }
    }
}
export function getOnnxRuntimeManager() {
    singletonManager ??= new OnnxRuntimeManager();
    return singletonManager;
}
