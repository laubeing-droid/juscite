/**
 * 向量存储抽象接口
 * 架构决策 1.1：LanceDB（主）+ sqlite-vec（降级），通过抽象接口允许切换
 *
 * 本模块定义 VectorStoreAdapter 接口，具体实现在 lancedb.ts 中。
 * 旧实现位于 ai/vectorStore/lancedb.ts（单表模型），新模块面向四层知识模型设计。
 *
 * 数据存储位置：每个案件的 workspace 目录（.doc_worker-workspace/）下，
 * 实现案件级别的物理隔离。
 */
/** ULID 格式验证正则 */
export const ULID_REGEX = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/**
 * 验证 chunkId 是否为有效的 ULID 格式
 * 用于防止 SQL 注入攻击
 */
export function isValidChunkId(chunkId) {
    return ULID_REGEX.test(chunkId);
}
/**
 * 获取向量维度。
 *
 * P05-W09 固定本地 BGE-M3（aapot/bge-m3-onnx），dense 固定 1024 维，
 * 不再加第二套配置注册器；换模型须走 materials.rebuildVectors 新 generation。
 */
export function getEmbeddingDimensions() {
    return 1024;
}
