/**
 * Juscite legal — Host half (批7-05，主仓 issue #23)。
 *
 * CSV 导出公式注入守卫的模型工具面。能力核心 =
 * `tabular-export-guard.mjs`：zcode 冻结仓
 * `packages/juscite-legal/src/kernel/tabularExportGuard.ts` @ f532448 的
 * TS→ESM 转写（仅剥离类型标注，逻辑/注释逐行同源；源件为 .ts 宿主 node22
 * 不能 import——非逐字节拷贝情形，转写口径与行为等值性实证见 PROVENANCE.md
 * 与验收探针）。salvage-zcode.md 漏项 #14（业主圈定 2026-11-21「捞」，S 级，
 * 挂 #15 导出面）。
 *
 * 守卫口径（源件头注原文随迁）：
 *   - 单元格值去前导空白/零宽后以 `= + - @ \t \r` 任一行首开头 → CSV 前置 `'`；
 *   - 全角 ＝＋－＠、零宽字符、换行后的新起始符同防（表格软件会折叠或另起一行）；
 *   - 我方自产纯数字金额（-1200.00 / +300 / 1,200.50）不拦——不是注入向量；
 *   - 除前置 `'` 外零改写（交付值逐字保留是台账口径）。
 *
 * 冗余面不挂载即治理（业主 2026-11-21 器官移植禁令更正口径；PROVENANCE.md
 * 具名清单）：同包 kernel 其余 18 件（bridgeHttpBase/caseGraphModel/…/
 * subscriptionUiModel）与 src/panels 全部渲染面（CaseBoardPanel.tsx 等
 * client 半）不进池。原工具无 client 半端、无 vendor
 * 依赖（零新增披露面）。落点列 = #15 导出面（富文本/表格导出）——守卫能力
 * 本票经宿主挂载落位；导出面消费接线（renderer 经工具通道调用）属后续票
 * （#22 document_anchor 消费接线先例同款）。
 *
 * @module @juscite/dsh-legal
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { csvFormulaGuard, isCsvFormulaLead } from './tabular-export-guard.mjs'
import { mountReferenceMaterials } from './reference-materials.js'

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-legal'

/** Existing tool plus the #144 read-only official policy reference face. */
export const inject = ['tools', 'connection']

/**
 * Register the CSV export guard tool.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 */
export function apply(ctx) {
  mountReferenceMaterials(ctx)
  ctx.tools.register(defineTool({
    name: 'csv_export_guard',
    description:
      'CSV/表格导出公式注入守卫（集中一处 sanitizer，OWASP CSV Injection 口径）：'
      + '对每个待导出单元格值判定是否命中注入起始形（= + - @ 制表符 回车符 任一行首，'
      + '含全角 ＝＋－＠、零宽字符前缀、换行后的新起始符），命中则返回前置 \'\'\'\' 转义后的安全值；'
      + '自产纯数字金额（-1200.00 / +300 / 1,200.50，十进制串不落浮点）不拦原样放行。'
      + '生成 CSV/表格导出内容、或将表格值写入交付文件前，对每个单元格值调用本工具取安全值，'
      + '禁止在导出代码里散写同类判断。',
    parameters: {
      entries: {
        type: 'array',
        required: true,
        description: '守卫分母：每项 {value: 待导出单元格值（字符串；金额一律字符串传入，不落浮点）, ref: 可选定位串（如 "r3c2"/字段名），随结果回带}；结果与输入一一对应。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            value: { type: 'string', required: true, description: '待导出单元格值（非字符串按 String() 口径字符串化——源件语义）。' },
            ref: { type: 'string', description: '可选定位串（行列/字段名），结果逐条随行回带。' },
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
          counts: { type: 'object', required: true, description: '处置计数 {escaped: 前置 \' 转义, kept: 原样放行}。' },
          results: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              properties: {
                ref: { type: 'string', description: '输入 ref 原样回带（缺省 undefined 不回带键）。' },
                value: { type: 'string', description: '输入原值原样回带。' },
                lead: { type: 'boolean', description: 'isCsvFormulaLead：是否命中注入起始形（金额豁免形可为 true）。' },
                action: { type: 'string', description: 'prefix_quote（前置 \' 转义）/ passthrough（原样放行，含金额豁免）。' },
                guarded: { type: 'string', description: '安全值：action=prefix_quote 时为 "\'" + 原值；passthrough 时与 value 全同（零改写）。' },
              },
            },
            description: '逐条处置，与输入一一对应。',
          },
          note: { type: 'string', required: true, description: '守卫口径一句话。' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `守卫 ${value.total} 格：escaped=${value.counts.escaped} kept=${value.counts.kept}\n`
          + value.results.map((r, i) => `${i + 1}. [${r.action}] ${r.ref ? `(${r.ref}) ` : ''}${r.action === 'prefix_quote' ? JSON.stringify(r.guarded) : String(r.value)}`).join('\n'),
      }],
    },
    execute(args) {
      const entries = Array.isArray(args?.entries) ? args.entries : []
      return Promise.resolve(guardEntries(entries.map((e) => ({ value: e?.value, ref: e?.ref }))))
    },
    presentCall: () => ({ card: 'generic', title: 'CSV 导出守卫', kind: 'read' }),
  }))
}

/**
 * 批量守卫：逐条 csvFormulaGuard，结果与输入一一对应零丢弃（quote_back_verify
 * 批量形状同款）。lead 随行（s01 对表口径：MUST_BLOCK 需 lead=true 且
 * guarded="'" + 原值；MUST_KEEP 需 guarded 与原值全同）。ref 缺省不回带键。
 */
function guardEntries(entries) {
  const results = entries.map((e) => {
    const raw = e?.value
    const v = String(raw ?? '')
    const lead = isCsvFormulaLead(v)
    const guarded = csvFormulaGuard(v)
    const out = { value: v, lead, guarded, action: guarded === v ? 'passthrough' : 'prefix_quote' }
    if (typeof e?.ref === 'string') out.ref = e.ref
    return out
  })
  return {
    mode: 'deterministic',
    total: results.length,
    counts: {
      escaped: results.filter((r) => r.action === 'prefix_quote').length,
      kept: results.filter((r) => r.action === 'passthrough').length,
    },
    results,
    note: 'CSV 导出公式注入守卫：任一行首（去零宽/前导空白后，全角折半角）落入 =+-@\\t\\r 闭集即前置 \' 转义；自产纯数字金额豁免；除前置 \' 外零改写。',
  }
}
