/**
 * 稀疏向量编码器类型定义
 * SparseEncoder（BGE-M3 稀疏头）所用的公共类型、常量集中在此文件。
 * Epic 4 Story 4.1：SparseEncoder BGE-M3 稀疏向量编码器实现
 */
// ─── 常量 ─────────────────────────────────────────────────────────────────────
/** BGE-M3 模型在注册表中的唯一 ID */
export const BGE_M3_MODEL_ID = 'bge-m3-sparse';
/** BGE-M3 官方最大序列长度（超长文本自动截断） */
export const SPARSE_MAX_SEQ_LEN = 512;
/**
 * 稀疏向量 ReLU 阈值
 * 低于此值的词权重视为零，不计入稀疏向量
 */
export const SPARSE_RELU_THRESHOLD = 0.0;
/**
 * 稀疏编码器内部错误
 * 仅在 SparseEncoder 内部记录日志使用，不 throw 给调用方
 */
export class SparseError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = 'SparseError';
        this.code = code;
    }
}
