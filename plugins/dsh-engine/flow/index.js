/**
 * Juscite flow — Host half (批7-04，主仓 issue #22)。
 *
 * 逐字引文回验（tabular-review 三规则 T40-T42）的模型工具面。能力核心 =
 * `quote-back.mjs`：zcode 冻结仓 `packages/juscite-flow/src/quote-back.mjs`
 * 逐字节拷贝（SHA-256 见 PROVENANCE.md；文件头自带机制出处声明 =
 * claude-for-legal tabular-review 机制吸收，Apache-2.0，表达隔离——三规则
 * 转写与全部文案自写，零逐字化用官方句段）。
 *
 * 三规则：
 *   T40 一致性判据 = 归一空白后子串匹配（值须可在其引文中逐字复现），
 *       容错中文全半角标点（宽窄互认）——转述/拼接引文过不了该判据；
 *   T41 无引文之值 = 按编造处理——显式 fabricated 旗标，结果集与输入
 *       逐条对应零静默丢弃；
 *   T42 已作答但证据对不上 > 如实未答——severityRank 全序
 *       pass(0) < unclear(1) < mismatch(2) < fabricated(3)。
 *
 * 冗余面不挂载即治理（业主 2026-11-21 器官移植禁令更正口径）：同包
 * cross-verification / fact-verification / dry-run / dsl / engine /
 * line-manifest / capabilities / agent-runtime / index 不进池（PROVENANCE.md
 * 具名清单）。无 HTTP 面（inject 仅 tools）、无 client 半端、无 vendor
 * 依赖（零新增披露面）。回验 = 报告旗标面（呈现给复核者），不承担发布
 * 硬门——引用存在性闭环（M08 效力闸 / cite-verify 族）与本件分立；落点列
 * = #10 Part B 效力闸（M08）+研究记录链路的下游消费位，消费接线属后续票。
 *
 * @module @juscite/dsh-flow
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { severityRank, verifyQuoteBack } from './quote-back.mjs'

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-flow'

/** The tool registry is the only service this row needs (无 HTTP 面). */
export const inject = ['tools']

/**
 * Register the quote-back tools.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 */
export function apply(ctx) {
  ctx.tools.register(defineTool({
    name: 'quote_back_verify',
    description:
      '逐字引文回验（tabular-review 三规则）：对每组 {value, quote} 判定 pass / mismatch / fabricated。'
      + '判据 = 归一空白后子串匹配 + 中文全半角标点互认（转述/拼接引文过不了）；无引文 = 按编造处理显式旗标，不静默；'
      + '结果与输入逐条一一对应零丢弃。撰写或核对带引文的主张表（尽调台账、事实核对表、研究记录引用）时，'
      + '对每个待核值调用本工具核验其引文是否逐字支持该值。',
    parameters: {
      entries: {
        type: 'array',
        required: true,
        description: '回验分母：每项 {value: 抽取值（非空字符串）, quote: 该值出处逐字引文（缺/空 = fabricated）}；结果与输入逐条对应。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            value: { type: 'string', required: true, description: '待回验的抽取值（非空字符串）。' },
            quote: { type: 'string', description: '该值出处的逐字引文；缺/空/纯空白 → fabricated（按编造处理）。' },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: { type: 'string', required: true, description: '恒 "deterministic"（纯函数零 IO 零模型）。' },
          total: { type: 'integer', required: true, description: '结果条数（与输入一一对应，零丢弃）。' },
          counts: { type: 'object', required: true, description: '三值判定计数 {pass, mismatch, fabricated}。' },
          results: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              properties: {
                value: { type: 'string', description: '原值原样回带。' },
                verdict: { type: 'string', description: 'pass / mismatch / fabricated。' },
                severity: { type: 'integer', description: '严重度档位（severityRank 全序）。' },
                reason: { type: 'string', description: '判定理由（中文具名）。' },
              },
            },
            description: '逐条判定，与输入一一对应。',
          },
          note: { type: 'string', required: true, description: '三规则一句话口径。' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `回验 ${value.total} 条：pass=${value.counts.pass} mismatch=${value.counts.mismatch} fabricated=${value.counts.fabricated}\n`
          + value.results.map((r, i) => `${i + 1}. [${r.verdict}] ${String(r.value)} — ${r.reason}`).join('\n'),
      }],
    },
    execute(args) {
      const entries = Array.isArray(args?.entries) ? args.entries : []
      return Promise.resolve(verifyQuoteBack(entries.map((e) => ({ value: e?.value, quote: e?.quote }))))
    },
    presentCall: () => ({ card: 'generic', title: '引文回验', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'quote_back_severity_rank',
    description:
      '查引文回验严重度全序档位（T42）：pass=0 < unclear=1 < mismatch=2 < fabricated=3。'
      + 'unclear 非 validator 判定值（消费面既有「待核/不足」态），入序供统一排序；未知档位具名拒。',
    parameters: {
      kind: { type: 'string', required: true, description: '档位名：pass / unclear / mismatch / fabricated。' },
    },
    execute(args) {
      const kind = args?.kind
      const rank = severityRank(typeof kind === 'string' ? kind : String(kind))
      return Promise.resolve({ kind: typeof kind === 'string' ? kind : String(kind), rank, order: 'pass(0) < unclear(1) < mismatch(2) < fabricated(3)' })
    },
    presentCall: () => ({ card: 'generic', title: '严重度档位', kind: 'read' }),
  }))
}
