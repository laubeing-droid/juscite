/**
 * ONNX 推理子进程服务端（P05-W09 材料派生索引版）。
 *
 * 只运行在 Node fork 子进程内：持有 OnnxRuntimeManager（真实原生会话）。
 * 主进程绝不加载 onnxruntime-node，因此这里发生的任何原生崩溃都只会终止子进程，
 * 不会带走整个应用。
 *
 * P05-W09 边界差异（KNOWLEDGE-MATERIALS-BOUNDARIES-01 / fixed sparse snippet）：
 * - 只保留 initialize/status/sparse/dispose 与会话管理，新增 dense/encode
 *   （同一次 session.run(feeds,['dense_vecs','sparse_vecs'])，一次 CPU forward
 *   同时取两个命名输出）；
 * - 删除原 Canvas/PDF/OCR/方向/布局的 imports 与分支；
 * - runSparse（原第 77 行起）按固定 sparse snippet 改写：
 *   取命名输出 sparse_vecs（[1,T,1]），绝不用 outputNames[0]
 *   （原第 94 行 `const outputName = session.outputNames[0];` 删除）；
 *   special_ids 固定 [0,2,1,3,250001]（来自 BGE-M3 真实稀疏原件 forward-probe.json
 *   已验 all_special_ids，禁止只排 0/1/2/3 漏 250001；换模型须新 generation 重取）；
 *   按 inputIds 聚合 max 权重并按词 ID 升序输出 indices/values；
 * - dense 返回 outputs.dense_vecs 原始 1024 维 number[]，不做 mean pooling、
 *   不用源 1536 常量（模型输出已是单位范数）。
 */
import { createRequire } from 'node:module';
import { getOnnxSessionOptions, OnnxRuntimeManager } from '../infrastructure/onnxRuntimeManager.js';
const runtimeRequire = createRequire(import.meta.url);
/**
 * 固定 special token id 集合（aapot/bge-m3-onnx 已验 all_special_ids）：
 * [0,2,1,3,250001]——0=<unk>/pad 家族、1=<s>、2=</s>、3=<unk> 变体、250001=<mask>。
 * 未来换模型必须走新 generation 重新探测，不复用本常量。
 */
const FIXED_SPECIAL_IDS = new Set([0, 2, 1, 3, 250001]);
/** BGE-M3 ONNX 图的两个命名输出 */
const DENSE_OUTPUT_NAME = 'dense_vecs';
const SPARSE_OUTPUT_NAME = 'sparse_vecs';
let ortModule = null;
function loadOrt() {
    ortModule ??= runtimeRequire('onnxruntime-node');
    return ortModule;
}
export class OnnxWorkerServer {
    manager = new OnnxRuntimeManager();
    async handle(request) {
        switch (request.type) {
            case 'initialize':
                await this.manager.initialize();
                return this.manager.getStatus();
            case 'status':
                return this.getStatus();
            case 'encode':
                return this.runEncode(request.params);
            case 'dense':
                return this.runEncode({ ...request.params, kind: 'dense' });
            case 'sparse':
                return this.runSparse(request.params);
            case 'dispose':
                await this.dispose();
                return null;
            default:
                throw new Error(`未知的 worker 请求：${request.type ?? 'unknown'}`);
        }
    }
    getStatus() {
        return this.manager.getStatus();
    }
    /**
     * 构造 BGE-M3 输入 feeds 并一次 forward 取两个命名输出。
     * 命名输出过滤让 ORT 只计算 dense_vecs/sparse_vecs 两条头，绝不用 outputNames[0]。
     */
    async runEncode(params) {
        const session = (await this.manager.getSession(params.modelId, params.modelPath));
        const ort = loadOrt();
        const seqLen = params.inputIds.length;
        const inputIds = new BigInt64Array(seqLen);
        const attentionMask = new BigInt64Array(seqLen);
        for (let i = 0; i < seqLen; i++) {
            inputIds[i] = BigInt(params.inputIds[i]);
            attentionMask[i] = BigInt(params.attentionMask[i]);
        }
        const feeds = {
            input_ids: new ort.Tensor('int64', inputIds, [1, seqLen]),
            attention_mask: new ort.Tensor('int64', attentionMask, [1, seqLen])
        };
        const outputs = await session.run(feeds, [DENSE_OUTPUT_NAME, SPARSE_OUTPUT_NAME]);
        const kind = params.kind ?? 'both';
        if (kind === 'sparse') {
            const { indices, values } = aggregateSparseWeights(outputs, params);
            return { indices, values };
        }
        const denseOutput = outputs[DENSE_OUTPUT_NAME];
        if (denseOutput == null) {
            throw new Error(`BGE-M3 模型命名输出 '${DENSE_OUTPUT_NAME}' 不存在于推理结果中`);
        }
        // 原始 1024 维模型输出，已是单位范数：不做 mean pooling、不套任何维度常量
        const dense = Array.from(denseOutput.data, Number);
        if (kind === 'dense') {
            return { dense };
        }
        const { indices, values } = aggregateSparseWeights(outputs, params);
        return { dense, indices, values };
    }
    /**
     * 稀疏推理（原 SparseEncoder 推理路径）：同样走命名输出聚合，与 encode 共享实现。
     */
    async runSparse(params) {
        const { indices, values } = await this.runEncode({ ...params, kind: 'sparse' });
        return { indices, values };
    }
    async dispose() {
        await this.manager.dispose();
    }
}
/**
 * 按固定 sparse snippet 聚合稀疏权重（fixed_contract.worker_protocol.sparse_patch）：
 * - 取命名输出 sparse_vecs（[1,T,1]），绝不用 outputNames[0]；
 * - special_ids 固定 [0,2,1,3,250001]，attentionMask=0 的位不计；
 * - 同一词 ID 出现多次取 max 权重；
 * - 按词 ID 升序输出 indices/values。
 */
function aggregateSparseWeights(outputs, params) {
    const sparse = outputs[SPARSE_OUTPUT_NAME];
    if (sparse == null) {
        throw new Error(`BGE-M3 模型命名输出 '${SPARSE_OUTPUT_NAME}' 不存在于推理结果中`);
    }
    const specialIds = params.specialIds ? new Set(params.specialIds.map(Number)) : FIXED_SPECIAL_IDS;
    const weights = new Map();
    for (let i = 0; i < params.inputIds.length; i++) {
        const id = Number(params.inputIds[i]);
        const value = Number(sparse.data[i]);
        if (params.attentionMask[i] && !specialIds.has(id) && value > 0) {
            weights.set(id, Math.max(weights.get(id) ?? 0, value));
        }
    }
    const entries = [...weights].sort((a, b) => a[0] - b[0]);
    return { indices: entries.map((x) => x[0]), values: entries.map((x) => x[1]) };
}
