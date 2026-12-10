/**
 * SparseEncoder：BGE-M3 稀疏向量编码器（P05-W09 适配版）
 * 通过 OnnxInferenceApi 发起推理（实际执行在 Node fork 子进程），
 * 对文本生成稀疏向量表示。
 * 稀疏向量保留法律专有名词（案号、法条引用）的精准匹配能力。
 * Epic 4 Story 4.1
 *
 * P05-W09 边界差异（KNOWLEDGE-MATERIALS-BOUNDARIES-01）：
 * - 构造第二参 modelManager 改为注入固定四方法 {ensureModel,encode,dispose,status}
 *   （本包 materials 服务的方法）；不再接原全局 ModelManager 的
 *   verify/getDescriptor/download 平台；
 * - ensureModel 按 fixed_contract.sourceManager_adapter：
 *   async (modelId) => { if (modelId !== 'bge-m3-sparse') throw new Error('unknown_embedding_model');
 *   await access(modelOnnxPath); return modelOnnxPath; }
 * - materials.encode 已由同一次 forward 提供 sparse 时不重复第二次模型推理；
 * - tokenizer 直接用原 createSparseTokenizeFn。
 */
import { BGE_M3_MODEL_ID, SPARSE_MAX_SEQ_LEN, SPARSE_RELU_THRESHOLD, SparseError } from './sparseTypes.js';
/**
 * BGE-M3 稀疏向量编码器
 *
 * 使用方式：
 * ```js
 * const encoder = new SparseEncoder(onnxWorkerClient, materialsService, {
 *   tokenize: myTokenizeFn
 * })
 * const result = await encoder.encodeSparse('（2024）沪民终 0001 号')
 * if (result.available) {
 *   // 写入 LanceDB sparse 列
 * }
 * ```
 */
export class SparseEncoder {
    inference;
    modelManager;
    deps;
    status = 'uninitialized';
    modelPath = null;
    ensureReadyPromise = null;
    /**
     * session 创建失败后熔断：本次运行不再重试。
     * bge-m3 创建失败多为内存不足（bad allocation），反复重试只会让子进程重复做
     * 同等体量的 native 分配（并可能反复把 worker 拖崩）。
     */
    sessionUnavailable = false;
    /** dispose 代次计数器：dispose 时递增，用于使飞行中的 ensureReady Promise 回调失效 */
    _disposeGeneration = 0;
    constructor(inference, modelManager, deps = {}) {
        this.inference = inference;
        this.modelManager = modelManager;
        this.deps = deps;
    }
    /**
     * 获取编码器当前可用性状态
     */
    getStatus() {
        return this.status;
    }
    /**
     * 懒加载：确保模型已缓存到本地并返回路径
     * 重入安全：同时多次调用只触发一次实际下载
     */
    async ensureReady() {
        if (this.status === 'ready' && this.modelPath) {
            return this.modelPath;
        }
        if (this.ensureReadyPromise) {
            return this.ensureReadyPromise;
        }
        this.status = 'loading';
        const capturedGen = this._disposeGeneration;
        this.ensureReadyPromise = this.modelManager
            .ensureModel(BGE_M3_MODEL_ID)
            .then((p) => {
            if (this._disposeGeneration === capturedGen) {
                this.modelPath = p;
                this.status = 'ready';
            }
            this.ensureReadyPromise = null;
            return p;
        })
            .catch((err) => {
            if (this._disposeGeneration === capturedGen) {
                this.status = 'failed';
            }
            this.ensureReadyPromise = null;
            throw err;
        });
        return this.ensureReadyPromise;
    }
    /**
     * 对输入文本进行稀疏向量编码
     *
     * @param text 输入文本（中英文法律文本）
     * @returns 稀疏向量结果；OnnxRuntime 不可用或推理失败时返回 available: false，不 throw
     */
    async encodeSparse(text) {
        // 0. materials.encode 同一次 CPU forward 已同时产出 dense+sparse 命名输出：
        //    注入了 materials（modelManager.encode）时不为本 chunk 再发起第二次模型推理。
        //    materials 不可用（抛错/未装配）时落到原 runSparse 路径按原降级算法处理。
        if (typeof this.modelManager?.encode === 'function') {
            try {
                const encoded = await this.modelManager.encode({ texts: [text], kind: 'sparse' });
                const row = encoded.rows?.[0];
                if (row && Array.isArray(row.sparseIndices)) {
                    this.status = 'ready';
                    return {
                        available: true,
                        sparseValues: row.sparseValues ?? [],
                        sparseIndices: row.sparseIndices
                    };
                }
            }
            catch (err) {
                console.warn('[SparseEncoder] materials.encode 稀疏编码失败，走原推理路径：',
                    err instanceof Error ? err.message : String(err));
            }
        }
        // 1. 检查 OnnxRuntime 降级状态
        const onnxStatus = this.inference.getStatus();
        if (onnxStatus.status === 'failed' ||
            (onnxStatus.status === 'degraded' &&
                onnxStatus.degradedCapabilities.includes('sparse_vector'))) {
            console.warn('[SparseEncoder] 降级：OnnxRuntime 状态为 ' +
                onnxStatus.status +
                '，稀疏向量能力不可用，返回 available: false');
            this.status = 'degraded';
            return { available: false, sparseValues: [], sparseIndices: [] };
        }
        // 2. session 已确认建不出来：直接降级，不必再做 tokenize。
        //    熔断语义是「本次运行不再重试」，继续分词只是白烧 CPU——本函数逐 chunk 调用。
        if (this.sessionUnavailable) {
            return { available: false, sparseValues: [], sparseIndices: [] };
        }
        // 3. 检查 tokenize 是否已注入（Tensor 构造已下沉到推理子进程）
        if (!this.deps.tokenize) {
            console.warn('[SparseEncoder] 降级：tokenize 未注入，返回 available: false');
            this.status = 'degraded';
            return { available: false, sparseValues: [], sparseIndices: [] };
        }
        // 4. Tokenize
        let tokenizeOutput;
        try {
            tokenizeOutput = await this.tokenize(text);
        }
        catch (err) {
            const sparseErr = new SparseError('SPARSE_TOKENIZE_FAILED', `Tokenization 失败：${err instanceof Error ? err.message : String(err)}`);
            console.warn(`[SparseEncoder] ${sparseErr.message}`);
            this.status = 'degraded';
            return { available: false, sparseValues: [], sparseIndices: [] };
        }
        // 5. 确认模型已就绪
        let modelPath;
        try {
            modelPath = await this.ensureReady();
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const sparseErr = new SparseError('SPARSE_MODEL_NOT_FOUND', `模型未就绪：${msg}`);
            console.warn(`[SparseEncoder] ${sparseErr.message}`);
            this.status = 'degraded';
            return { available: false, sparseValues: [], sparseIndices: [] };
        }
        // 6. 交给推理子进程：Tensor 构造、session.run、ReLU 过滤都在子进程完成，
        //    只回传非零稀疏项，避免把 25 万维 dense 输出整个搬回主进程。
        try {
            const { inputIds, attentionMask } = tokenizeOutput;
            const { indices, values } = await this.inference.runSparse({
                modelId: BGE_M3_MODEL_ID,
                modelPath,
                inputIds,
                attentionMask,
                reluThreshold: SPARSE_RELU_THRESHOLD
            });
            return { available: true, sparseValues: values, sparseIndices: indices };
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            // session 建不出来与单次推理异常要区别待：前者重试必然重复大体量分配，需熔断
            if (err.code === 'ONNX_SESSION_CREATE_FAILED') {
                this.sessionUnavailable = true;
                console.warn(`[SparseEncoder] 稀疏向量能力已停用，本次运行不再重试（重启应用可恢复）：${msg}`);
            }
            else {
                const sparseErr = new SparseError('SPARSE_INFERENCE_FAILED', `ONNX 推理失败：${msg}`);
                console.warn(`[SparseEncoder] ${sparseErr.message}`);
            }
            this.status = 'degraded';
            return { available: false, sparseValues: [], sparseIndices: [] };
        }
    }
    /**
     * 释放编码器持有的资源
     * ONNX Session 由 OnnxRuntimeManager 统一管理，此处不直接释放
     */
    dispose() {
        this._disposeGeneration++;
        this.status = 'uninitialized';
        this.modelPath = null;
        this.ensureReadyPromise = null;
        this.sessionUnavailable = false;
    }
    /**
     * 内部 tokenize：截断超长文本并调用注入的 tokenize 函数
     */
    async tokenize(text) {
        const safeText = text ?? '';
        return this.deps.tokenize(safeText, SPARSE_MAX_SEQ_LEN);
    }
}
