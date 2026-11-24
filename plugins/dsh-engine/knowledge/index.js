/**
 * Juscite knowledge — Host half skeleton（#121 批2：插件包骨架 + KS vendor）。
 *
 * 本插件承载 vendored 上游 KS（TencentCloud/TencentDB-Agent-Memory 的
 * MemoryKnowledge，钉版 2.0.4@083c64b，MIT）：LLM 两阶段蒸馏 wiki + SQLite
 * FTS5 BM25 全文 + 图多跳检索（法律文书知识库回归面，修订记录六钉的归家点）。
 *
 * 批2 交付面 = **可挂载骨架 + ks/ 构建产物**（`ks/` = tsdown 打包 dist +
 * 原生件/外置件闭包 + win-start.mjs Windows 直启垫片；出处与具名偏差见
 * `plugins/dsh-engine/PROVENANCE.md` knowledge 节）。本文件此时只承担挂载
 * 形状（name/inject/apply）：
 *
 *   - `inject: ['tools']` = v1 唯一柜台依赖（批3 的 knowledge_* 模型工具经
 *     ctx.tools.register 走既有 EXACT-NAME→I-3 审批链；G1/G2/存储域不用，
 *     数据走 KS 自持目录 `<dataDir>/dsh-plugins/knowledge/data/`）。
 *   - `apply()` 为空体 = 挂载即 started（宿主 mountFromManifest 全链实证）。
 *
 * 批3 接线（票 #121 施工序列，届时本文件扩展，不改挂载形状）：
 *   1. KS 子进程生命周期：apply 内 spawn
 *      `node ks/win-start.mjs`（Windows 直启垫片——上游 dist/server.mjs 的
 *      `import.meta.url === file://${argv[1]}` 判定在 Windows 永不成立，
 *      2026-11-24 批2 烟测实证；垫片语义见 PROVENANCE）、探活（fetch 回环
 *      /health，豁免 M21 出站闸 airplane-gate.ts:48）、退役 kill + disposer。
 *   2. knowledge_* 工具面（ingest/search/read_page/list_pages/status/migrate）
 *      经 ctx.tools.register，实现=fetch 回环调 KS HTTP。
 *   3. LLM 绑定（业主 U5 决议 2026-11-24）：沿用用户在壳设置自填的既有 LLM
 *      配置（provider/baseURL/key 同源），经插件行 config 注入 KS 子进程 env
 *      （LLM_MODE=custom）——凭据不进 Git，插件包内零凭据。
 *
 * KS 不挂载面（装而不用，PROVENANCE 具名）：code-graph 引擎（@colbymchenry
 * 平台二进制不 vendor，face 关闭）、auto-sync（KS 侧 config 默认关，烟测实证）、
 * telemetry/Langfuse/ClickHouse（默认关，无 key 即 no-op）、Swagger /docs
 * （openapi.yaml 不随包，KS 具名 warn 降级）。
 *
 * @module @juscite/dsh-knowledge
 */

/** Stable Cordis plugin name; matches the profile patch row id（juscite.bridge.juscite-knowledge）。 */
export const name = 'juscite-knowledge'

/** The tool registry is the only counter dependency of this row（v1）。 */
export const inject = ['tools']

/**
 * Register the knowledge plugin. 批2 = mount-only skeleton；批3 在此接
 * KS 子进程生命周期与 knowledge_* 工具面（注释即票面施工序列，见文件头）。
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 */
export function apply(ctx) {
  void ctx
}
