/**
 * SPEC §11 检索注入限流护栏（guardrail ②，B2 护栏盘点批次落成）：
 * knowledge/auto-retrieve 结果 ≤2000 token、top-N 精要、原文引用化
 * （spec-shim-runtime.md §11；原产品翻车点 = 173 线程 485 万 token 实证）。
 *
 * 落点口径：C 类端点（knowledge 检索/auto-retrieve）注入内核或模型的
 * 上下文面。C2 实装后（ROADMAP B5, 2026-11-16），一切进入内核上下文的
 * 检索结果必须经 limitRetrievalInjection() 收口——现行接线：
 * tools/mcp-server.ts knowledge_auto_retrieve（模型可见的 contextText 由本
 * 模块产出，_injection 元数据携带 tokenEstimate 供探针实测）；本模块即该
 * 护栏的强制实现（单元触发实测见 probes/probe-b2-guardrails11.mjs S2 档，
 * 端到端实测见 probes/probe-b5-c2-knowledge.mjs 注入档）。
 */
export const RETRIEVAL_TOKEN_BUDGET = 2_000;
export const RETRIEVAL_TOP_N = 8;

/** 保守 token 估算：CJK/全角 1 token/字符，其余 4 字符/token（对齐原版
 * domain/item.js truncateToolResultContent 的"按 CJK 最坏情况保守截断"注记）。 */
export function estimateTokens(text: string): number {
  let wide = 0;
  for (let i = 0; i < text.length; i++) {
    const cp = text.charCodeAt(i);
    if ((cp >= 0x2e80 && cp <= 0x9fff) || (cp >= 0xff00 && cp <= 0xffef)) wide++;
  }
  return wide + Math.ceil((text.length - wide) / 4);
}

export interface RetrievalSource {
  /** 来源路径/标识（引用化文本中的来源行）。 */
  path: string;
  /** 原文摘录（将被引用化并按预算裁剪）。 */
  excerpt: string;
  title?: string;
}

export interface LimitedRetrieval {
  /** 引用化后的注入文本（估算 ≤ 预算）。 */
  text: string;
  /** top-N + 预算裁剪后实际收录的源数。 */
  includedCount: number;
  totalSources: number;
  /** 有源被丢弃（超 top-N 或预算）或摘录被裁。 */
  truncated: boolean;
  /** 收口后文本的保守 token 估算（≤ budget）。 */
  tokenEstimate: number;
}

/**
 * 检索注入收口：top-N 截取 → 每源摘录按人均预算粗裁 → 引用化（来源行 +
 * `> ` 引用块）→ 估算超预算时自尾逐源丢弃兜底。输出恒满足估算 ≤ 预算。
 */
export function limitRetrievalInjection(
  sources: RetrievalSource[],
  opts: { topN?: number; budgetTokens?: number } = {},
): LimitedRetrieval {
  const topN = Math.max(1, opts.topN ?? RETRIEVAL_TOP_N);
  const budget = Math.max(1, opts.budgetTokens ?? RETRIEVAL_TOKEN_BUDGET);
  const totalSources = sources.length;
  const picked = sources.slice(0, topN);
  let truncated = picked.length < totalSources;
  // 每源摘录字符预算：保守 1 token/字符口径下留 1/5 给来源行与标注
  const perSourceChars = Math.max(200, Math.floor((budget * 4) / 5 / topN));
  const blocks = picked.map((s, i) => {
    let excerpt = s.excerpt ?? '';
    if (excerpt.length > perSourceChars) {
      excerpt = `${excerpt.slice(0, perSourceChars)}…[摘录已裁]`;
      truncated = true;
    }
    const header = `【来源 ${i + 1}/${totalSources}】${s.title ? `${s.title} · ` : ''}${s.path}`;
    const quoted = excerpt.split('\n').map((line) => `> ${line}`).join('\n');
    return `${header}\n${quoted}`;
  });
  let text = blocks.join('\n\n');
  while (estimateTokens(text) > budget && blocks.length > 0) {
    blocks.pop();
    truncated = true;
    text = blocks.join('\n\n');
  }
  if (blocks.length === 0) {
    text = `（检索命中 ${totalSources} 源，但在 ${budget} token 注入预算内无可完整收录的内容——请缩小查询或降低单源摘录长度）`;
  }
  return { text, includedCount: blocks.length, totalSources, truncated, tokenEstimate: estimateTokens(text) };
}
