/**
 * 法律页数据通道（P05-W61）：createLawApi(runtimeRequest) 用现壳
 * window.dsGui.runtimeRequest 封装本插件 HTTP 面，不设全局 legacy-host。
 *
 * 通道对应：
 *   - /api/juscite-legal/laws/{status,search,facets,documents/:id,articles}
 *     → legal/index.js 的 mountLawLibrary（内部走 law-reader 读同一镜像 CSV）。
 *   - 更新三入口（既有 R 路由，不新建）：
 *     GET /v1/juscite.law.library/update、POST /update/check、POST /update/install。
 * openSource 只在 http(s) 链接上经 window.dsGui.openExternal 打开，未知 URI
 * 不执行（不冒充能开任何 scheme）。
 */

const API = '/v1/dsh/plugin-api/api/juscite-legal'

async function call(runtimeRequest, path, method = 'GET', body) {
  const response = await runtimeRequest(path, method, body === undefined ? undefined : JSON.stringify(body))
  let value
  try { value = JSON.parse(response.body || '{}') } catch { throw new Error('法规接口响应不可读，请重试') }
  if (!response.ok) {
    const error = new Error(typeof value.error === 'string' && !value.message ? value.error : value.message || `法规接口 HTTP ${response.status}`)
    error.code = value.error || value.code
    error.status = response.status
    throw error
  }
  return value
}

const qs = (params = {}) => {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

/** 引用单文本（纯函数，供视图与探针直测）：闸 ALLOWED 才带「现行于时点」
 * 结论；文号/WJBS/asOf 全部来自真实镜像行，不编造。 */
export function citationText(doc, gate, asOf) {
  const parts = [`《${doc.title || ''}》`]
  if (doc.documentNumber) parts.push(doc.documentNumber)
  if (doc.issuingAuthority) parts.push(doc.issuingAuthority)
  if (doc.publicationDate) parts.push(`${doc.publicationDate}公布`)
  parts.push(`WJBS ${doc.id || ''}`)
  const tail = gate.decision === 'ALLOWED'
    ? `经本机镜像效力核对：现行有效（适用时点 ${asOf}，施行 ${doc.effectiveDate || '未标注'}）`
    : `效力核对未通过（${gate.decision}：${gate.code}），不得作为现行引文`
  return `${parts.join('，')}\n${tail}`
}

export function createLawApi(runtimeRequest) {
  const request = (path, method, body) => call(runtimeRequest, path, method, body)
  return {
    catalog: params => request(API + '/case-map/catalog' + qs(params)),
    catalogAction: (action, id) => request(API + '/case-map/' + action, 'POST', {id, confirm:true}),
    delivery: (action, body) => request(API + '/case-map/delivery/' + action, 'POST', body),
    caseMapList: (params = {}) => request(API + '/case-map/list' + qs(params)),
    caseMapRefresh: () => request(API + '/case-map/refresh', 'POST', {}),
    caseComparisonRun: body => request(API + '/case-map/compare', 'POST', body),
    caseComparisonGet: params => request(API + '/case-map/matrix' + qs(params)),
    caseComparisonEdit: body => request(API + '/case-map/edit', 'POST', body),
    caseComparisonExport: body => request(API + '/case-map/export', 'POST', body),
    /** 镜像安装/更新状态（缺镜像时 available=false + 真实失败信息）。 */
    referenceMaterial: id => request(API + '/reference-materials' + qs({ id })),
    status: () => request(`${API}/laws/status`),
    /** 分面（服务端 scope='all'|'filtered' 明确口径；categories=文件类型原码，未核）。 */
    facets: (params = {}) => request(`${API}/laws/facets${qs(params)}`),
    /** 检索（服务端游标分页：total=过滤后真实命中数，超 100 可翻到最后一条）。 */
    search: (params = {}) => request(`${API}/laws/search${qs(params)}`),
    /** 详情 + 可选 asOf 效力闸（citation.decision=ALLOWED/BLOCKED/UNKNOWN）。
     * exact Fetch 路由无参数段：id 走 query。 */
    get: ({ id, asOf } = {}) => request(`${API}/laws/documents${qs({ id, asOf })}`),
    /** 条文全文（wjbs/codes/limit）。 */
    articles: (params = {}) => request(`${API}/laws/articles${qs(params)}`),
    /** 更新三入口：只消费既有 R 路由（GET update / POST check / POST install）。 */
    updateStatus: () => request('/v1/juscite.law.library/update'),
    updateCheck: () => request('/v1/juscite.law.library/update/check', 'POST', {}),
    updateInstall: () => request('/v1/juscite.law.library/update/install', 'POST', {}),
    /** 官方来源：仅 http(s) 经现壳 openExternal；缺链接/未知 scheme 不执行。 */
    openSource({ url } = {}) {
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return
      const target = window.dsGui && typeof window.dsGui.openExternal === 'function' ? window.dsGui.openExternal(url) : window.open(url, '_blank', 'noopener')
      return target
    },
  }
}
