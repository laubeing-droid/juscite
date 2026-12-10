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
 * subscriptionUiModel）与 src/panels 全部渲染面（case-refPanel.tsx 等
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
// P02-W16（U0170/C023）：深度调研状态与终态报告（状态只在计划/阶段变化刷新；
// 远端退避仅配置远端时启用；仅完成时呈现原版本报告）。
import { mountDeepResearch } from './deep-research.js'
import {
  searchLaws, listFacets, findDocumentByKey, readMirrorArticles, readLawDetailArticles,
  resolveEffectivityFromRow, citationGateFromRow, EFFECT_CODES,
} from './law-reader.js'

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-legal'

/** Existing tool plus the #144 read-only official policy reference face. */
export const inject = ['tools', 'connection']

const lawError = (code, message, status = 400) => Object.assign(new Error(message), { code, status })

/** 组件效力组键 → law-reader filters.sxx（K0059：current 默认组=只查明确
 * 现行 '01'；unknown 独立组；all=明示全部；数字原码直传，未知键 400）。 */
const SXX_BY_STATUS = { current: 'current', not_yet_effective: '02', amended: '03', repealed: '04', expired: '05', unknown: 'unknown', all: 'all' }

const sxxKeyOf = row => {
  const v = (row?.SXX ?? '').trim()
  return Object.hasOwn(EFFECT_CODES, v) ? v : 'unknown'
}

/** 跨进程运输段（形状= cases/leads.js businessRequest 纯运输段，不复制业务）：
 * 仅 127.0.0.1 + token/cookie，取 R 侧 /v1/juscite.law.library/* 面的可信
 * root/快照——镜像路径只读沿现 workspace 受限本机请求，客户端不可传任意
 * 本地 root。 */
async function mirrorRequest(path, requestHeaders) {
  if (!process.env.JUSCITE_RUNTIME_URL) throw lawError('law_runtime_unreachable', '本机法规接口未接通', 503)
  const url = new URL(path, process.env.JUSCITE_RUNTIME_URL)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw lawError('law_runtime_unreachable', '法规请求仅允许本机127.0.0.1', 503)
  const headers = {}
  const cookie = new Headers(requestHeaders).get('cookie')
  if (cookie) headers.cookie = cookie
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
  const response = await fetch(url, { method: 'GET', headers, redirect: 'error' })
  const result = await response.json()
  if (!response.ok) {
    throw lawError(result.code || 'law_runtime_unreachable', typeof result.error === 'string' ? result.error : result.error?.message || result.message || `法规接口 HTTP ${response.status}`, response.status)
  }
  return result
}

/** 可信镜像锚：GET 当前 /mirror 快照取 root/shaSelf256；不完整=503 具名。 */
async function resolveMirror(requestHeaders) {
  const snap = await mirrorRequest('/v1/juscite.law.library/mirror', requestHeaders)
  if (!snap?.root || !snap.complete) {
    throw lawError('law_mirror_unavailable', '法规镜像未安装或不完整（lccc 唯一镜像入口；请在法律页检查安装状态）', 503)
  }
  return snap
}

/**
 * 法律页 HTTP 面（P05-W61）：内部全部走 law-reader 读同一镜像 CSV；更新三
 * 入口不新建（现有 R 路由保持，客户端 law-api 直接消费；README 记录口径）。
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 */
export function mountLawLibrary(ctx) {
  // 检索游标链（页序→上页末排序键；键=查询+筛选+页宽；镜像指纹变化即过期重查）
  const cursorChains = new Map()

  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path, methods, requestBody: 'buffered',
    fetch: async request => {
      let status = 200, value
      try { value = { ok: true, ...(await handler(request)) } }
      catch (error) {
        status = error.status || 500
        value = { ok: false, error: error.code || 'law_library_read_failed', message: error.message }
      }
      return new Response(request.method === 'HEAD' ? null : JSON.stringify(value), {
        status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      })
    },
  }), `juscite-legal: ${path}`)

  // GET /laws/status —— 镜像真实安装/失败状态（缺镜像 200+available:false，不要求 channel 账号）
  route('/api/juscite-legal/laws/status', ['GET', 'HEAD'], async request => {
    const update = await mirrorRequest('/v1/juscite.law.library/update', request.headers).catch(error => ({ phase: 'error', error: error.message }))
    try {
      const snap = await mirrorRequest('/v1/juscite.law.library/mirror', request.headers)
      return {
        available: !!snap.complete,
        complete: !!snap.complete,
        files: snap.files ?? [],
        shaEntries: snap.shaEntries ?? null,
        shaSelf256: snap.shaSelf256 ?? null,
        dataVersion: snap.shaSelf256 ? snap.shaSelf256.slice(0, 8) : null,
        capturedAt: snap.capturedAt ?? null,
        updatePhase: update?.phase ?? 'idle',
        updateBytes: update?.bundle?.totalBytes ?? null,
        error: null,
      }
    } catch (error) {
      // 缺镜像：如实给真实失败状态（法律页显示安装态与原因）
      return {
        available: false,
        complete: false,
        files: [],
        shaEntries: null,
        shaSelf256: null,
        dataVersion: null,
        capturedAt: null,
        updatePhase: update?.phase ?? 'idle',
        updateBytes: update?.bundle?.totalBytes ?? null,
        error: error.message,
      }
    }
  })

  // GET /laws/search —— law-reader.searchLaws：过滤后计数 + 游标分页
  route('/api/juscite-legal/laws/search', ['GET'], async request => {
    const url = new URL(request.url)
    const q = (url.searchParams.get('q') ?? '').trim()
    if (!q) throw lawError('validation_error', '检索需要非空关键词（q）', 400)
    const statusRaw = url.searchParams.get('status') ?? 'current'
    if (!(statusRaw in SXX_BY_STATUS) && !/^(0[1-5]|unknown)$/.test(statusRaw)) {
      throw lawError('validation_error', `效力状态只接受 ${Object.keys(SXX_BY_STATUS).join('/')} 或 01-05/unknown，收到：${statusRaw}`, 400)
    }
    const filters = {
      sxx: SXX_BY_STATUS[statusRaw] ?? statusRaw,
      ...(url.searchParams.get('authority') ? { authority: url.searchParams.get('authority') } : {}),
      ...(url.searchParams.get('year') ? { year: url.searchParams.get('year') } : {}),
      ...(url.searchParams.get('fieldCode') ? { fieldCode: url.searchParams.get('fieldCode') } : {}),
    }
    const page = Math.max(1, Math.floor(Number(url.searchParams.get('page')) || 1))
    const pageSize = Math.min(Math.max(Math.floor(Number(url.searchParams.get('pageSize')) || 20), 1), 100)
    const snap = await resolveMirror(request.headers)
    const chainKey = JSON.stringify([q, filters, pageSize])
    let chain = cursorChains.get(chainKey)
    if (!chain || chain.pageSize !== pageSize) {
      chain = { pageSize, cursors: [] }
      cursorChains.set(chainKey, chain)
    }
    let result
    try {
      // 跳页时按序补链（每步一次流式扫描；组件只有上一页/下一页，常规路径逐步续接）
      while (chain.cursors.length < page - 1) {
        const step = await searchLaws(snap.root, { query: q, filters, pageSize, cursor: chain.cursors.length ? chain.cursors[chain.cursors.length - 1] : null })
        if (!step.nextCursor) break
        chain.cursors.push(step.nextCursor)
      }
      result = await searchLaws(snap.root, { query: q, filters, pageSize, cursor: page > 1 ? chain.cursors[page - 2] ?? null : null })
      if (result.nextCursor) chain.cursors[page - 1] = result.nextCursor
    } catch (error) {
      if (error.code === 'law_mirror_cursor_stale') {
        cursorChains.delete(chainKey) // 镜像变化：游标明确过期，清链让客户端重查，不混用两版本
      }
      throw error
    }
    return {
      q, page, pageSize,
      total: result.total,
      fingerprint: result.fingerprint,
      items: result.items.map(hit => ({
        id: hit.WJBS,
        title: hit.BT,
        status: hit.status,
        documentNumber: hit.FWZH,
        issuingAuthority: hit.ZDJGMC,
        publicationDate: hit.GBRQ,
        effectiveDate: hit.SXRQ,
        matchedIn: hit.matchedIn,
      })),
      nextCursor: result.nextCursor,
      skipped: result.skipped,
      sortNote: result.sortNote,
      filterNote: result.filterNote,
    }
  })

  // GET /laws/facets —— listFacets：全库/筛选联动口径明确；原码未核
  route('/api/juscite-legal/laws/facets', ['GET'], async request => {
    const url = new URL(request.url)
    const statusRaw = url.searchParams.get('status') ?? ''
    const filters = {}
    if (statusRaw) {
      if (!(statusRaw in SXX_BY_STATUS) && !/^(0[1-5]|unknown)$/.test(statusRaw)) {
        throw lawError('validation_error', `效力状态只接受 ${Object.keys(SXX_BY_STATUS).join('/')} 或 01-05/unknown，收到：${statusRaw}`, 400)
      }
      filters.sxx = SXX_BY_STATUS[statusRaw] ?? statusRaw
      if (url.searchParams.get('authority')) filters.authority = url.searchParams.get('authority')
      if (url.searchParams.get('year')) filters.year = url.searchParams.get('year')
      if (url.searchParams.get('fieldCode')) filters.fieldCode = url.searchParams.get('fieldCode')
    }
    const snap = await resolveMirror(request.headers)
    const value = await listFacets(snap.root, { filters })
    return {
      scope: value.scope,
      scopeNote: value.scopeNote,
      documents: value.documents,
      byAuthority: value.byAuthority,
      byYear: value.byYear,
      byFieldCode: value.byFieldCode,
      effectivity: value.effectivity,
      // 文种下拉=文件类型原码（FLFGDZWJFLDM 无已核字典：只给原码+未核，不赋义）
      categories: (value.byFieldCode.find(f => f.field === 'FLFGDZWJFLDM')?.counts ?? [])
        .map(bucket => ({ key: bucket.key, label: `原码 ${bucket.key}（未核）`, count: bucket.count })),
      skipped: value.skipped,
    }
  })

  // GET /laws/documents —— 详情 + 可选 asOf 效力闸（闸不允许不作现行引文复制）。
  // 施工单记法「documents/:id」在 exact Fetch 路由表无参数段（counter.ts 段
  // 合法性校验只收字面段），故 :id 走 query 参数（id= WJBS/标题/文号）。
  route('/api/juscite-legal/laws/documents', ['GET'], async request => {
    const url = new URL(request.url)
    const id = (url.searchParams.get('id') ?? '').trim()
    if (!id.trim()) throw lawError('validation_error', 'document id must be non-empty', 400)
    const asOfRaw = (url.searchParams.get('asOf') ?? '').trim()
    const asOf = asOfRaw || null
    const snap = await resolveMirror(request.headers)
    const row = await findDocumentByKey(snap.root, id)
    if (!row) throw lawError('not_found', `本机镜像未找到该法规（WJBS/标题精确等值）：${id.slice(-60)}`, 404)
    const gate = citationGateFromRow(row, asOf)
    const effectivity = resolveEffectivityFromRow(row, null)
    const detail = await readLawDetailArticles(snap.root, (row.WJBS ?? '').trim())
    const wjbs = (row.WJBS ?? '').trim()
    return {
      id: wjbs,
      title: row.BT ?? null,
      status: sxxKeyOf(row),
      statusLabel: effectivity.status_label === 'unknown' ? null : effectivity.status_label,
      documentNumber: row.FWZH || null,
      issuingAuthority: row.ZDJGMC || null,
      publicationDate: row.GBRQ || null,
      effectiveDate: row.SXRQ || null,
      contentAvailability: detail.articles.length ? 'full_text' : 'metadata_only',
      // lccc contents 无序言列：不编造序言
      preamble: '',
      articles: detail.articles.map((entry, index) => ({ index, context: [], articleNo: entry.contentCode, content: entry.text })),
      articleCount: detail.total,
      capped: detail.capped,
      // relations 现形态空表：仅列当前版本，不编造沿革
      history: [{ bbbs: wjbs, gbrq: row.GBRQ || null, status: sxxKeyOf(row) }],
      citation: gate,
      // 官方原文链接：仅镜像行明确提供 URL 列时给出；无列=不编造来源链接
      sourceUrl: row.URL || null,
      effectivityNote: effectivity.note,
    }
  })

  // GET /laws/articles —— 条文全文（codes 批量核对走 readMirrorArticles 原语义）
  route('/api/juscite-legal/laws/articles', ['GET'], async request => {
    const url = new URL(request.url)
    const wjbs = (url.searchParams.get('wjbs') ?? '').trim()
    if (!wjbs) throw lawError('validation_error', 'articles 需要非空 wjbs', 400)
    const codes = (url.searchParams.get('codes') ?? '').split(/[,，、]/).map(c => c.trim()).filter(Boolean)
    const snap = await resolveMirror(request.headers)
    const value = codes.length
      ? await readMirrorArticles(snap.root, wjbs, { codes })
      : await readLawDetailArticles(snap.root, wjbs, { limit: Math.floor(Number(url.searchParams.get('limit')) || 500) })
    return { wjbs, ...value }
  })
}

/**
 * Register the CSV export guard tool.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 */
export function apply(ctx) {
  mountReferenceMaterials(ctx)
  mountLawLibrary(ctx)
  // ── P02-W16（U0170/C023）：深度调研状态/报告读取路由与工具（同现认证）；
  // 研究主方法仍归 legal，不接 CMA SDK。──
  mountDeepResearch(ctx)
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
