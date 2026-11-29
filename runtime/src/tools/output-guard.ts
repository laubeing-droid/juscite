/**
 * SPEC §11 工具输出截断护栏（guardrail ①，B2 护栏盘点批次落成）。
 *
 * 原产品实测翻车点：search_skills 1.7MB 输出灌爆上下文（improvement-backlog
 * 173 线程实证，arch05 §3）。规则（spec-shim-runtime.md §11）：
 *   - MCP/工具文本输出 >8000 字符 → 截断为头 4000 + 尾 1000 + 省略标注；
 *   - 目录/清单类（序列化 >100KB 的数组字段）→ 降级为计数摘要。
 *
 * 两个落点共用本模块（SPEC 落点列 = "tools/mcp-server.ts + delegate"）：
 *   - tools/mcp-server.ts tools/call 的线材文本通道——内核与模型实际读到的
 *     输出（模型上下文的有界面）；
 *   - delegate/pi-delegate.ts 的 tool_result item output 镜像（#165 S2 起，
 *     旧 opencode-delegate 接线随旧核退役）——事件账本/SSE/UI 的有界副本。
 *     截断以省略标注自述，不冒充原文。
 */
export const TOOL_OUTPUT_MAX_CHARS = 8_000;
export const TOOL_OUTPUT_HEAD_CHARS = 4_000;
export const TOOL_OUTPUT_TAIL_CHARS = 1_000;
export const LISTING_SUMMARY_THRESHOLD_CHARS = 100 * 1024;

/** >8000 字符文本 → 头 4000 + 省略标注 + 尾 1000（SPEC §11 形状）。 */
export function truncateToolText(text: string): string {
  if (text.length <= TOOL_OUTPUT_MAX_CHARS) return text;
  const head = text.slice(0, TOOL_OUTPUT_HEAD_CHARS);
  const tail = text.slice(-TOOL_OUTPUT_TAIL_CHARS);
  const dropped = text.length - head.length - tail.length;
  return `${head}\n…[juscite §11 护栏：工具输出超 ${TOOL_OUTPUT_MAX_CHARS} 字符，已截断中间 ${dropped} 字符（原 ${text.length}）；如需完整内容请缩小作用域/分段读取]…\n${tail}`;
}

/**
 * 目录/清单类降级：序列化后 >100KB 的数组字段替换为计数摘要（深度限 3，
 * 覆盖 {todos:{items:[...]}} 一类的两层嵌套；浅对象/标量原样返回）。
 * 只作用于模型可见的工具输出面——store/端点保持全量真相，不受此影响。
 */
export function summarizeOversizedLists(value: unknown, depth = 0): unknown {
  if (depth > 3 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    if (JSON.stringify(value).length > LISTING_SUMMARY_THRESHOLD_CHARS) {
      return {
        count: value.length,
        truncated: true,
        note: `清单序列化超 ${LISTING_SUMMARY_THRESHOLD_CHARS} 字符，已降级为计数摘要（juscite §11 护栏）；请用过滤/分页参数缩小范围`,
      };
    }
    return value.map((v) => summarizeOversizedLists(v, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = summarizeOversizedLists(v, depth + 1);
  }
  return out;
}

/** MCP 线材文本通道的完整收口：清单降级 → 序列化 → >8000 截断。 */
export function boundToolPayloadText(output: unknown): string {
  return truncateToolText(JSON.stringify(summarizeOversizedLists(output)));
}

/**
 * delegate tool_result 镜像收口：小输出保形（字符串仍字符串、对象仍对象，
 * 既有探针/渲染端读点不破）；清单降级后仍 >8000 的序列化结果以带标注的
 * 截断字符串替代（标注自述，不冒充原文）。
 */
export function boundToolOutput(output: unknown): unknown {
  const summarized = summarizeOversizedLists(output);
  if (typeof summarized === 'string') return truncateToolText(summarized);
  if (summarized === undefined) return summarized;
  const text = JSON.stringify(summarized);
  return text.length > TOOL_OUTPUT_MAX_CHARS ? truncateToolText(text) : summarized;
}
