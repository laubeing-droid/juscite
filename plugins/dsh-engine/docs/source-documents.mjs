import { isDeepStrictEqual } from 'node:util'

export const LEGAL_DATA_HUNTER_URL = 'https://legaldatahunter.com/mcp'
export const LEGAL_DATA_HUNTER_CONNECT_DETAIL =
  'Connect Legal Data Hunter in Settings → Connectors to view this source.'
/**
 * mike LEGAL_DATA_HUNTER_RESULT_CHARS 原值保留：模型收到的 LDH 结果字符上限
 * （与本文件 hydrate 无关，保留常量供通道侧引用）。
 */
export const LEGAL_DATA_HUNTER_RESULT_CHARS = 200_000

const DOCUMENT_TOOL = 'get_document'
const MAX_SOURCE_TEXT_CHARS = 1_000_000
/** 获批供应商闭集（CourtListener 不默认带）。 */
const KNOWN_PROVIDER_IDS = new Set(['legal_data_hunter'])

const record = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null)
const text = (value, max = 2_048) => {
  const result = typeof value === 'string' ? value.trim() : ''
  return result && result.length <= max ? result : null
}
const identifier = (value) =>
  typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= 2_048
    ? value
    : null

/** mike sameMcpServerUrl 等价：URL 归一（协议+host+port+pathname，去尾斜杠）。 */
export function sameMcpServerUrl(value, expected) {
  try {
    const a = new URL(value)
    const b = new URL(expected)
    return (
      a.protocol === b.protocol &&
      a.host === b.host &&
      a.pathname.replace(/\/+$/, '') === b.pathname.replace(/\/+$/, '')
    )
  } catch {
    return false
  }
}

export function isLegalDataHunterUrl(value) {
  return sameMcpServerUrl(value, LEGAL_DATA_HUNTER_URL)
}

/**
 * mike legalDataHunterDocumentId：连接器 + 供应商双标识，各自长度前缀防分隔符
 * 混淆；命名空间按本包适配用专属 ldh:（不收泛 mcp:）。
 */
export function legalDataHunterDocumentId(connectorId, provider, providerId) {
  return `ldh:${connectorId}:${provider.length}:${provider}:${providerId.length}:${providerId}`
}

/** mike parseLegalDataHunterDocumentId：ldh: 命名空间下的双长度前缀解析。 */
export function parseLegalDataHunterDocumentId(documentId) {
  const match = /^ldh:([^:]+):(\d+):/.exec(String(documentId))
  if (!match) return null
  const connectorId = match[1]
  let rest = documentId.slice(match[0].length)
  const providerLength = Number(match[2])
  const provider = rest.slice(0, providerLength)
  rest = rest.slice(providerLength)
  const second = /^:(\d+):/.exec(rest)
  if (!second) return null
  const providerId = rest.slice(second[0].length)
  if (
    provider.length !== providerLength ||
    providerId.length !== Number(second[1]) ||
    !identifier(provider) ||
    !identifier(providerId)
  ) {
    return null
  }
  return { connectorId, provider, providerId }
}

/** mike resultPayload 原语义：structuredContent 与 content[] 文本 JSON 必须一致。 */
function resultPayload(result) {
  const root = record(result)
  const structured = record(root?.structuredContent)
  if (!root || ('structuredContent' in root && !structured)) return null
  let payload = structured
  for (const block of Array.isArray(root?.content) ? root.content : []) {
    const value = record(block)
    if (value?.type !== 'text') continue
    if (typeof value.text !== 'string') return null
    try {
      const parsed = record(JSON.parse(value.text))
      if (!parsed || (payload && !isDeepStrictEqual(payload, parsed))) return null
      payload = parsed
    } catch {
      return null
    }
  }
  return payload
}

/**
 * mike extractLegalDataHunterSource 原语义：只收 canonical 连接器上
 * get_document 的完整、身份绑定文档（source/source_id 与请求参数一致；
 * text_truncated 必须为 false；body 上限保留）；正文只在返回值 text 里
 * （引文不携带），面板打开时经本注册表再读。
 */
export function extractLegalDataHunterSource(result, context) {
  if (
    !isLegalDataHunterUrl(context.serverUrl) ||
    context.toolName !== DOCUMENT_TOOL ||
    record(result)?.isError === true
  ) return null
  const payload = resultPayload(result)
  const provider = identifier(payload?.source)
  const providerId = identifier(payload?.source_id)
  const title = text(payload?.title, 500)
  const sourceUrl = text(payload?.url)
  const body =
    typeof payload?.text === 'string' && payload.text.trim() && payload.text.length <= MAX_SOURCE_TEXT_CHARS
      ? payload.text
      : null
  const type =
    payload?.data_type === 'case_law' ? 'case'
      : payload?.data_type === 'legislation' ? 'legislation'
        : payload?.data_type === 'doctrine' ? 'legal_research' : null
  let officialUrl = null
  try {
    const url = sourceUrl ? new URL(sourceUrl) : null
    if (url?.protocol === 'https:' && !url.username && !url.password) officialUrl = sourceUrl
  } catch {
    // 无效供应商 URL。
  }
  if (
    !provider || !providerId || !title || !body || !type || !officialUrl ||
    ('text_truncated' in (payload ?? {}) && payload?.text_truncated !== false) ||
    identifier(context.arguments.source) !== provider ||
    identifier(context.arguments.source_id) !== providerId
  ) return null

  const documentId = legalDataHunterDocumentId(context.connectorId, provider, providerId)
  return {
    text: body,
    document: {
      document_id: documentId, title, type, metadata: [],
      actions: [{ type: 'link', url: officialUrl }],
      subdocuments: [{ document_id: `${documentId}:text`, title, type: 'html' }],
    },
  }
}

/**
 * mike fetchDocument 适配：executeMcpToolOnServer 换注入 fetchMcp 端口
 * （({ serverUrl, toolName, arguments, preferConnectorId, userId, orgId }) =>
 *   { event: { status }, call } | undefined；undefined = 没有可用连接/凭据）。
 */
async function fetchLegalDataHunterDocument(args) {
  const reference = parseLegalDataHunterDocumentId(args.documentId)
  if (!reference) {
    return { ok: false, kind: 'not_found', status: 404, detail: 'Document not found' }
  }
  // 现宿主没有可用连接/凭据面（端口缺省或未接线）→ 固定文案 400，不假成功。
  if (typeof args.fetchMcp !== 'function') {
    return { ok: false, kind: 'credentials', status: 400, detail: LEGAL_DATA_HUNTER_CONNECT_DETAIL }
  }
  const result = await args.fetchMcp({
    serverUrl: LEGAL_DATA_HUNTER_URL,
    toolName: DOCUMENT_TOOL,
    arguments: {
      source: reference.provider,
      source_id: reference.providerId,
      include_full_text: true,
    },
    preferConnectorId: reference.connectorId,
    userId: args.userId,
    orgId: args.orgId,
  })
  if (!result || result.event?.status === 'credentials_denied') {
    return { ok: false, kind: 'credentials', status: 400, detail: LEGAL_DATA_HUNTER_CONNECT_DETAIL }
  }
  const source =
    result.event?.status === 'ok' && result.call?.connectorId === reference.connectorId
      && result.call.arguments?.source === reference.provider
      && result.call.arguments?.source_id === reference.providerId
      ? extractLegalDataHunterSource(result.call.result, result.call)
      : null
  if (!source) {
    // 上游错误：502 固定文案，不透上游原文/密钥。
    return { ok: false, kind: 'error', status: 502, detail: 'Source document unavailable' }
  }
  // 文书保留被引时的 id（引文 quote 目标跨连接器仍匹配）。
  return {
    ok: true,
    document: {
      ...source.document,
      document_id: args.documentId,
      subdocuments: (source.document.subdocuments ?? []).map((subdocument) => ({
        ...subdocument,
        document_id: `${args.documentId}:text`,
        text: source.text,
      })),
    },
  }
}

/**
 * mike legalDataHunterSourceProvider 适配：ownsDocumentId 收窄到专属 ldh:
 * 命名空间；quoteVerification 接口名与原值 'exact' 保留；fromMcpCall 保留。
 * fetchMcp 由挂载方注入（现宿主授权连接面；缺省时 fetch 走「缺凭据」分支）。
 */
export function legalDataHunterSourceProvider({ fetchMcp } = {}) {
  return {
    id: 'legal_data_hunter',
    ownsDocumentId: (documentId) => String(documentId).startsWith('ldh:'),
    quoteVerification: 'exact',
    fetch: async (args) => fetchLegalDataHunterDocument({ ...args, fetchMcp }),
    fromMcpCall: (call) => extractLegalDataHunterSource(call.result, call),
    mcpResultChars: (call) => (isLegalDataHunterUrl(call.serverUrl) ? LEGAL_DATA_HUNTER_RESULT_CHARS : undefined),
  }
}

export function mountSourceDocuments({ apiRoute, json, sourceDocuments }) {
  if (!sourceDocuments?.approved?.includes('legal_data_hunter')
    || typeof sourceDocuments.authorize !== 'function'
    || typeof sourceDocuments.fetchMcp !== 'function') return

  const registry = createSourceDocumentRegistry({
    providers: [legalDataHunterSourceProvider({ fetchMcp: input => sourceDocuments.fetchMcp(input) })],
  })
  apiRoute('/source-documents/get', ['GET', 'HEAD'], async request => {
    const query = new URL(request.url).searchParams
    const documentId = query.get('id') ?? ''
    if (!parseLegalDataHunterDocumentId(documentId)) {
      return json({ ok: false, reason: 'source_not_found', error: 'Document not found' }, 404)
    }
    // The host resolves the principal and authorized workspace from its own trusted request context.
    const scope = await sourceDocuments.authorize(request)
    if (!scope?.userId || !(scope.orgId === null || typeof scope.orgId === 'string')) {
      return json({ ok: false, reason: 'source_credentials', error: LEGAL_DATA_HUNTER_CONNECT_DETAIL }, 400)
    }
    const result = await resolveSourceDocument(registry, { ...scope, documentId })
    if (!result.ok) return json({ ok: false, reason: `source_${result.kind}`, error: result.detail }, result.status)
    const quote = query.get('quote')
    const verification = quote === null ? undefined : verifyQuote({
      text: result.document.subdocuments.map(item => item.text).join('\n'),
      quote,
      mode: result.document.quote_verification,
    })
    return json({ ok: true, document: result.document, verification })
  })
}

/**
 * mike sourceProviderFor/sourceProvider 注册表适配：createSourceDocumentRegistry
 * 收 { providers, fetchMcp }（fetchMcp 为端口缺省值，provider 自带 fetchMcp 时优先）。
 */
export function createSourceDocumentRegistry({ providers, fetchMcp } = {}) {
  const SOURCE_PROVIDERS = (providers ?? []).map((provider) =>
    typeof provider === 'string' ? legalDataHunterSourceProvider({ fetchMcp }) : provider)
  // mike 原语义：并发同键共享一次 provider fetch；fetch settle 即删（正文不落库）。
  const documentFetches = new Map()

  /** mike sourceProviderFor：发过 opaque id 的供应商，没有则 null。 */
  const sourceProviderFor = (documentId) =>
    SOURCE_PROVIDERS.find((provider) => provider.ownsDocumentId(documentId)) ?? null

  /** mike isExternalSourceDocumentId：供应商背书 id（非上传件）。 */
  const isExternalSourceDocumentId = (documentId) => sourceProviderFor(documentId) !== null

  /** mike externalSourceFromMcpCall：任何供应商认领的完整 MCP 文档。 */
  const externalSourceFromMcpCall = (call) => {
    for (const provider of SOURCE_PROVIDERS) {
      const source = provider.fromMcpCall?.(call)
      if (source) return { ...source, document: stamped(source.document, provider) }
    }
    return null
  }

  /** mike stamped：面板文书盖供应商身份，客户端不需要 id 规则。 */
  function stamped(document, provider) {
    return {
      ...document,
      provider: provider.id,
      quote_verification: provider.quoteVerification,
    }
  }

  /**
   * mike getSourceDocument → 本包 resolveSourceDocument：opaque id 分派 +
   * provider/主体/工作区/文档ID 并发去重（fetchKey 含 orgId，不同工作区不复用
   * 连接或 Promise）；settle 即删；错误分态 404/400/502。
   * @param {object} registryArgs - { userId, documentId, orgId }
   */
  async function resolveSourceDocument(registryArgs) {
    const provider = sourceProviderFor(registryArgs.documentId)
    if (!provider) {
      return { ok: false, kind: 'not_found', status: 404, detail: 'Document not found' }
    }
    const orgId = registryArgs.orgId ?? null
    const fetchKey = JSON.stringify([provider.id, registryArgs.userId, orgId, registryArgs.documentId])
    let request = documentFetches.get(fetchKey)
    if (!request) {
      request = provider
        .fetch({ userId: registryArgs.userId, documentId: registryArgs.documentId, orgId })
        .then((result) => (result.ok ? { ok: true, document: stamped(result.document, provider) } : result))
        .catch(() => ({ ok: false, kind: 'error', status: 502, detail: 'Source document unavailable' }))
        .finally(() => documentFetches.delete(fetchKey))
      documentFetches.set(fetchKey, request)
    }
    return request
  }

  return { SOURCE_PROVIDERS, sourceProviderFor, isExternalSourceDocumentId, externalSourceFromMcpCall, resolveSourceDocument, documentFetches }
}

/**
 * 施工单点名入口：对 createSourceDocumentRegistry 建出的注册表解析一份
 * opaque id 源文档（404/400/502 分态与并发去重语义见上）。
 */
export async function resolveSourceDocument(registry, args) {
  return registry.resolveSourceDocument(args)
}

/**
 * quote_verification 驱动引文核验（A0999）：exact 只接受原文精确片段；
 * fuzzy 归一化（全半角统一+去空白+去中英文标点）后匹配。只回核验面，不当
 * 法律效力（返回值只有 mode/exact/fuzzy/matched，无任何效力字段）。
 * @param {{ text: string, quote: string, mode?: 'exact'|'fuzzy' }} input
 * @returns {{ mode: 'exact'|'fuzzy', exact: boolean, fuzzy: boolean, matched: boolean }}
 */
export function verifyQuote(input) {
  const text = String(input?.text ?? '')
  const quote = String(input?.quote ?? '').trim()
  const mode = input?.mode === 'fuzzy' ? 'fuzzy' : 'exact'
  const exact = quote !== '' && text.includes(quote)
  // 归一化：全角→半角、去空白与中英文标点（「相似引文」= 同字序但空白/标点/全半角差异）。
  const normalize = (value) => String(value)
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/\s+/g, '')
    .replace(/[.,:;!?"'()[\]{}<>—…·、。，；：！？「」『』（《）》【】]/g, '')
  const normalizedQuote = normalize(quote)
  const fuzzy = exact || (normalizedQuote !== '' && normalize(text).includes(normalizedQuote))
  return { mode, exact, fuzzy, matched: mode === 'fuzzy' ? fuzzy : exact }
}
