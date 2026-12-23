/**
 * Sparse Tokenizer 适配器
 *
 * 将 @xenova/transformers AutoTokenizer 适配为 SparseTokenizeFn 签名，
 * 供 SparseEncoder 在生产环境注入使用。
 * - 强制本地加载，禁止运行时网络请求
 * - 输出转换为 BigInt64Array（ONNX int64 格式）
 *
 * Story KE 4.5
 */
import * as path from 'node:path';
// ─── 运行时动态加载辅助函数 ──────────────────────────────────────────────────────
// @xenova/transformers 不包含 TypeScript 类型声明，使用函数封装动态导入以隔离类型错误
async function loadTransformersEnv() {
    const mod = await import('@xenova/transformers');
    return mod.env;
}
async function loadAutoTokenizer() {
    const mod = await import('@xenova/transformers');
    return mod.AutoTokenizer;
}
function normalizeTokenizerOutput(output) {
    if (Array.isArray(output)) {
        const first = output[0];
        if (!first) {
            throw new Error('Tokenizer 输出为空数组');
        }
        return first;
    }
    return output;
}
function pickTokenizerField(output, fieldNames) {
    for (const fieldName of fieldNames) {
        const field = output[fieldName];
        if (field !== undefined)
            return field;
    }
    return undefined;
}
function isTypedTokenArray(value) {
    if (value instanceof BigInt64Array ||
        value instanceof Int32Array ||
        value instanceof Uint32Array) {
        return true;
    }
    if (!value || typeof value !== 'object')
        return false;
    const ctorName = value.constructor?.name;
    return ctorName === 'BigInt64Array' || ctorName === 'Int32Array' || ctorName === 'Uint32Array';
}
function isTokenArray(value) {
    return Array.isArray(value);
}
function normalizeTokenValue(value) {
    if (isTypedTokenArray(value))
        return value;
    if (isTokenArray(value)) {
        if (Array.isArray(value[0])) {
            const firstRow = value[0];
            return firstRow && firstRow.length > 0 ? firstRow : undefined;
        }
        return value.length > 0 ? value : undefined;
    }
    return undefined;
}
function unwrapTokenizerField(field) {
    const direct = normalizeTokenValue(field);
    if (direct)
        return direct;
    if (!field || typeof field !== 'object') {
        throw new Error('Tokenizer 字段为空');
    }
    const container = field;
    // 按优先级依次检查，找到第一个有效值就返回
    // 注意：不能用数组字面量一次性构建候选值，因为 tolist() 等方法会立即被调用并可能崩溃
    const propertyNames = [
        'cpuData',
        'data',
        'value',
        'values',
        'ids',
        'input_ids',
        'inputIds',
        'attention_mask',
        'attentionMask'
    ];
    for (const prop of propertyNames) {
        const candidate = container[prop];
        if (candidate !== undefined) {
            const normalized = normalizeTokenValue(candidate);
            if (normalized)
                return normalized;
        }
    }
    throw new Error('Tokenizer 字段为空');
}
function toBigInt64Array(field, fieldName) {
    if (!field) {
        throw new Error(`Tokenizer 输出缺少 ${fieldName}`);
    }
    const value = unwrapTokenizerField(field);
    const ctorName = value && typeof value === 'object' ? value.constructor?.name : undefined;
    if (value instanceof BigInt64Array) {
        return value;
    }
    // Cross-V8-context BigInt64Array: instanceof fails but constructor.name matches.
    // Manual index copy avoids broken iterable protocol across realms.
    if (ctorName === 'BigInt64Array') {
        const src = value;
        const result = new BigInt64Array(src.length);
        for (let i = 0; i < src.length; i++) {
            result[i] = src[i];
        }
        return result;
    }
    if (value instanceof Int32Array || value instanceof Uint32Array) {
        return BigInt64Array.from(Array.from(value), BigInt);
    }
    if (ctorName === 'Int32Array' || ctorName === 'Uint32Array') {
        const src = value;
        const result = new BigInt64Array(src.length);
        for (let i = 0; i < src.length; i++) {
            result[i] = BigInt(src[i]);
        }
        return result;
    }
    if (Array.isArray(value)) {
        return BigInt64Array.from(value.map((item) => BigInt(item)));
    }
    throw new Error(`Tokenizer 输出 ${fieldName} 类型不支持`);
}
function buildDefaultAttentionMask(inputIds) {
    return BigInt64Array.from({ length: inputIds.length }, () => 1n);
}
function describeValueShape(value, depth = 0) {
    if (depth > 2)
        return '[MaxDepth]';
    if (Array.isArray(value)) {
        return {
            kind: 'array',
            length: value.length,
            first: value.length > 0 ? describeValueShape(value[0], depth + 1) : undefined
        };
    }
    if (isTypedTokenArray(value)) {
        return {
            kind: value.constructor.name,
            length: value.length
        };
    }
    if (!value || typeof value !== 'object') {
        return {
            kind: value === null ? 'null' : typeof value
        };
    }
    const record = value;
    const keys = Object.keys(record);
    return {
        kind: 'object',
        constructorName: value.constructor?.name,
        keys,
        fields: Object.fromEntries(keys.slice(0, 20).map((key) => [key, describeValueShape(record[key], depth + 1)]))
    };
}
function warnTokenizerOutputShape(rawOutput, error) {
    console.warn('[sparseTokenizer] Tokenizer 输出结构无法识别：', JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
        shape: describeValueShape(rawOutput)
    }));
}
// ─── 公共 API ──────────────────────────────────────────────────────────────────
/**
 * 创建 SparseTokenizeFn
 *
 * 从本地模型目录加载 @xenova/transformers AutoTokenizer，
 * 返回符合 SparseTokenizeFn 签名的函数。
 *
 * @param modelDirPath  tokenizer 文件所在目录（含 tokenizer.json 等）
 * @param deps          可注入依赖（测试时传入 mock，生产时省略）
 */
export async function createSparseTokenizeFn(modelDirPath, deps = {}) {
    // 设置 env：禁止网络请求，localModelPath 设为父目录
    // @xenova/transformers 会拼接 localModelPath + from_pretrained 参数
    // Windows 绝对路径不被识别，必须拆分为父目录 + 目录名
    const envToUse = deps.env ?? (await loadTransformersEnv());
    envToUse.allowRemoteModels = false;
    envToUse.localModelPath = path.dirname(modelDirPath);
    // 加载 tokenizer（生产环境使用真实 AutoTokenizer，测试环境使用注入的 mock）
    const autoTokenizerFactory = deps.autoTokenizer ?? (await loadAutoTokenizer());
    const tokenizer = await autoTokenizerFactory.from_pretrained(path.basename(modelDirPath));
    return async (text, maxLength) => {
        const safeText = text ?? '';
        let rawOutput;
        try {
            rawOutput = await tokenizer(safeText, {
                max_length: maxLength,
                truncation: true,
                padding: false
            });
            const output = normalizeTokenizerOutput(rawOutput);
            const inputIdsField = pickTokenizerField(output, ['input_ids', 'inputIds', 'ids']);
            const inputIds = toBigInt64Array(inputIdsField, 'input_ids/inputIds/ids');
            const attentionMaskField = pickTokenizerField(output, [
                'attention_mask',
                'attentionMask',
                'mask'
            ]);
            const attentionMask = attentionMaskField
                ? toBigInt64Array(attentionMaskField, 'attention_mask/attentionMask/mask')
                : buildDefaultAttentionMask(inputIds);
            return { inputIds, attentionMask };
        }
        catch (err) {
            warnTokenizerOutputShape(rawOutput, err);
            throw err;
        }
    };
}
