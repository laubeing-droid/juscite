/**
 * P15-W01 本地 embedding provider（传给 bootstrapMemoryCore 的新装配口 embeddingProvider）。
 *
 * name='local'；embed(texts, role, ctx) 把 {texts, deadlineAt} 经 businessRequest 同款 loopback
 * （样板：plugins/dsh-engine/cases/leads.js 的 export async function businessRequest——
 * 仅 127.0.0.1 + cookie + signal + 具名错误）POST /v1/dsh/plugin-api/api/juscite-knowledge/embedding/dense
 * （该路由由 knowledge 组按 KNOWLEDGE-MATERIALS-BOUNDARIES-01 提供，响应固定
 * {modelId, dimensions:1024, vectors}），返回 dense 浮点数组；signal/deadlineAt 透传，
 * 超时/不可用具名失败。
 *
 * provider.close 只释放本 provider 包装，不释放 knowledge 共享 ONNX 会话。
 * 缺该路由时 embed 抛具名错误——Core 装配沿原 nullable 路径降级为关键词检索，不阻插件挂载。
 * 路由未就绪时（P05-W09/P05-W10 未合入）原文/关键词/FTS 照用，语义召回具名不可用，不算失败。
 *
 * @module @juscite/dsh-memory/embedding-provider
 */

export const DENSE_MODEL_ID = 'aapot/bge-m3-onnx@76a603396f5eb9f03ed51bbab8f4893fcea7b2fe';
export const DENSE_DIMENSIONS = 1024;
const DENSE_ROUTE = '/v1/dsh/plugin-api/api/juscite-knowledge/embedding/dense';

export function createLocalEmbeddingProvider({ getHeaders } = {}) {
  let closed = false;
  return {
    name: 'local',
    async embed(texts, role, ctx) {
      if (closed) throw new Error('memory_embedding_provider: provider already closed');
      const list = Array.isArray(texts) ? texts : [];
      if (list.length === 0) return [];
      const body = { texts: list, role, deadlineAt: ctx?.deadlineAt ?? null };
      const controller = new AbortController();
      const onAbort = () => controller.abort(ctx?.signal?.reason);
      if (ctx?.signal) {
        if (ctx.signal.aborted) controller.abort();
        else ctx.signal.addEventListener('abort', onAbort, { once: true });
      }
      try {
        const headers = typeof getHeaders === 'function' ? getHeaders() : undefined;
        const vectors = await denseRequest(body, headers, controller.signal);
        return vectors;
      } finally {
        if (ctx?.signal) ctx.signal.removeEventListener('abort', onAbort);
      }
    },
    async close() {
      // 只释放本 provider 包装；knowledge 共享 ONNX 会话归 knowledge 组所有。
      closed = true;
    },
  };
}

async function denseRequest(body, requestHeaders, signal) {
  if (!process.env.JUSCITE_RUNTIME_URL) {
    throw new Error('memory_embedding_dense_unavailable: 本机业务接口未接通（dense 路由不可达）');
  }
  const url = new URL(DENSE_ROUTE, process.env.JUSCITE_RUNTIME_URL);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') {
    throw new Error('memory_embedding_dense_unavailable: 请求仅允许本机127.0.0.1');
  }
  const headers = { 'content-type': 'application/json' };
  const cookie = new Headers(requestHeaders ?? undefined).get('cookie');
  if (cookie) headers.cookie = cookie;
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`;
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
      redirect: 'error',
    });
  } catch (error) {
    if (signal?.aborted) throw new Error('memory_embedding_dense_cancelled: dense 嵌入已取消');
    throw new Error(`memory_embedding_dense_unavailable: dense 路由不可达（${error instanceof Error ? error.message : String(error)}）`);
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload && typeof payload === 'object'
      ? (typeof payload.error === 'string' ? payload.error : payload.error?.message || payload.message)
      : null;
    throw new Error(`memory_embedding_dense_unavailable: dense 路由 HTTP ${response.status}${message ? `（${message}）` : ''}`);
  }
  if (payload?.modelId !== DENSE_MODEL_ID || payload.dimensions !== DENSE_DIMENSIONS) {
    throw new Error('memory_embedding_space_mismatch: dense 模型或维度与当前索引不兼容');
  }
  const vectors = payload.vectors;
  if (!Array.isArray(vectors) || vectors.length !== body.texts.length) {
    throw new Error('memory_embedding_dense_malformed: dense 路由响应缺 vectors 或条数不符');
  }
  if (vectors.some((vector) => !Array.isArray(vector) || vector.length !== DENSE_DIMENSIONS
    || vector.some((value) => !Number.isFinite(value)))) {
    throw new Error('memory_embedding_dense_malformed: dense 向量形状不匹配');
  }
  return vectors;
}
