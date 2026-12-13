/** Read-only official policy references; never a WJBS/effectivity authority. */
import { readFileSync } from 'node:fs'

const { materials } = JSON.parse(readFileSync(new URL('./reference-materials.json', import.meta.url), 'utf8'))
const fail = (code, message, status = 400) => { throw Object.assign(new Error(message), { code, status }) }

export function readReferenceMaterial(query) {
  if ([...query.keys()].some(key => !['id', 'paragraphs'].includes(key) || query.getAll(key).length !== 1)) {
    fail('reference_query_invalid', '政策资料只接受单一 id 与可选 paragraphs 参数')
  }
  const id = query.get('id')
  if (!id) fail('reference_id_required', '请指定政策资料 id')
  const material = materials.find(row => row.id === id)
  if (!material) fail('reference_material_not_found', '未找到指定的本机政策资料', 404)
  if (material.kind === 'source_navigation') {
    if (query.has('paragraphs')) fail('reference_paragraph_not_found', '导航不承载正文，无法读取段落', 404)
    return { ok: true, ...material, legalApplicabilityVerified: false, lcccEncoded: false }
  }
  const requested = query.has('paragraphs') ? query.get('paragraphs').split(',') : null
  if (requested && requested.some(id => !id || !material.articles.some(row => row.id === id))) {
    fail('reference_paragraph_not_found', '未找到指定的政策段落；未改取其他正文', 404)
  }
  const selected = requested ? [...new Set(requested)].map(id => material.articles.find(row => row.id === id)) : material.articles
  return {
    ok: true, id: material.id, kind: 'policy_reference', BT: material.title, title: material.title, documentNo: material.documentNo,
    source: { ...material.source, provenance: material.provenance, retrievedOn: material.retrievedOn },
    lcccEncoded: false, legalApplicabilityVerified: false,
    note: '政策参考资料，未入 LCCC；段落编号仅用于本资料定位，不是 WJBS 或效力认证。',
    articles: selected.map(row => ({ contentCode: row.id, heading: row.heading, text: row.text })), missing: [], capped: false,
  }
}

export function mountReferenceMaterials(ctx) {
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-legal/reference-materials', methods: ['GET', 'HEAD'], requestBody: 'buffered',
    fetch: async request => {
      let status = 200, value
      try { value = readReferenceMaterial(new URL(request.url).searchParams) }
      catch (error) { status = error.status || 500; value = { ok: false, error: error.code || 'reference_material_read_failed', message: error.message } }
      return new Response(request.method === 'HEAD' ? null : JSON.stringify(value), {
        status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      })
    },
  }), 'juscite-legal: official reference material reader')
}
