import { useEffect, useState, type ReactElement } from 'react'
import {
  BUILTIN_MODEL_PROVIDER_PRESETS, getBuiltinModelProviderPreset,
  getModelProviderProfile, resolveActiveModelProviderProfile, jusciteSettingsPatch, normalizeModelPricing,
  type ModelProviderProfileV1
} from '@shared/app-settings'
import { validateBaseUrl, validateModelId } from '@shared/byok-validation'
import { modelProviderProfilePatch } from './settings-utils'
import { rendererRuntimeClient } from '../agent/runtime-client'
import { SecretInput } from './settings-controls'
import { McpSettingsSection } from './settings-section-mcp'
import { SlotOutlet, useSlotEntries } from '../slots/SlotOutlet'

const providerHelp: Record<string, string> = { deepseek: 'https://api-docs.deepseek.com/', minimax: 'https://platform.minimax.cn/docs/guides/quickstart-preparation', qwen: 'https://help.aliyun.com/zh/model-studio/get-api-key', glm: 'https://docs.bigmodel.cn/', kimi: 'https://platform.kimi.com/docs/get-api-key', siliconflow: 'https://docs.siliconflow.cn/', ollama: 'https://docs.ollama.com/' }
const primaryProviders = ['deepseek', 'minimax', 'qwen', 'glm', 'kimi', 'siliconflow', 'ollama', 'custom']
const pricingFields = [
  ['currency', '币种'], ['inputPerMillion', '输入单价'], ['outputPerMillion', '输出单价'],
  ['cacheReadPerMillion', '缓存读取单价（可选）'], ['unitTokens', '计价令牌数'],
  ['source', '价目来源'], ['version', '价目版本'],
] as const
const modelProbeRoute = '/v1/juscite.settings.book/model-concurrency-test'
type ProbeResult = { count: number; succeeded: number; failed: number; peak: number; errors: Record<string, number> }
const blankPrice = {
  currency: 'USD', inputPerMillion: '', outputPerMillion: '', cacheReadPerMillion: '',
  unitTokens: '1000000', source: '', version: '',
}
// ── P13-W110（K0314）：模型目录快照显示（GET /v1/juscite.settings.book/catalog）──
export const MODEL_CATALOG_STALE_MS = 24 * 60 * 60 * 1000
export type ModelCatalogStatus = { updatedAt?: number | string | null; customCount?: number | null }
export function formatCatalogTime(updatedAt: unknown): string {
  if (updatedAt === null || updatedAt === undefined || updatedAt === '') return '未请求'
  const date = new Date(updatedAt as string | number)
  if (Number.isNaN(date.getTime())) return '未请求'
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`
}
export function normalizeModelCatalog(value: unknown): ModelCatalogStatus | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, any>
  const source = record.catalog && typeof record.catalog === 'object' ? record.catalog
    : record.snapshot && typeof record.snapshot === 'object' ? record.snapshot : record
  const rawCount = source.customCount
  const customCount = typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount >= 0 ? rawCount
    : Array.isArray(source.customModels) ? source.customModels.length
      : typeof rawCount === 'string' && /^\d+$/.test(rawCount) ? Number(rawCount) : null
  const updatedAt = typeof source.updatedAt === 'number' || typeof source.updatedAt === 'string' ? source.updatedAt : null
  if (updatedAt === null && customCount === null) return null
  return { updatedAt, customCount }
}
export function modelCatalogStatusLine(catalog: ModelCatalogStatus | null, options: { now?: number; failed?: boolean } = {}): { text: string; stale: boolean } {
  const now = options.now ?? Date.now()
  if (!catalog) {
    return options.failed
      ? { text: '目录陈旧，上次刷新 未请求（刷新失败）', stale: true }
      : { text: '目录状态：未请求', stale: false }
  }
  const updatedMs = catalog.updatedAt === null || catalog.updatedAt === undefined ? NaN : new Date(catalog.updatedAt as string | number).getTime()
  const countText = typeof catalog.customCount === 'number' && Number.isFinite(catalog.customCount)
    ? `自定义模型 ${catalog.customCount} 个` : '自定义模型 未请求'
  if (Number.isNaN(updatedMs)) {
    return { text: `上次刷新 未请求 · ${countText}`, stale: options.failed === true }
  }
  const label = formatCatalogTime(catalog.updatedAt)
  const stale = options.failed === true || now - updatedMs > MODEL_CATALOG_STALE_MS
  return {
    text: `上次刷新 ${label} · ${countText}` + (stale ? ` · 目录陈旧，上次刷新 ${label}` : ''),
    stale,
  }
}


export function ModelGatewaySettingsSection({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const [panel, setPanel] = useState(ctx.settingsSection === 'mcp' ? 'mcp' : 'models')
  const skillsLoaded = useSlotEntries('sidebar.pages').some(entry => entry.decl.key === 'skills-catalog')
  useEffect(() => {
    if (ctx.settingsSection === 'mcp') setPanel('mcp')
  }, [ctx.settingsSection])
  useEffect(() => {
    if (panel === 'mcp') void ctx.loadMcpConfig()
    if (panel === 'mcp') void ctx.refreshJusciteDiagnostics()
  }, [panel])
  return <div data-model-gateway><div role="tablist" aria-label="模型网关" className="mb-6 flex gap-2 border-b border-ds-border pb-3">{[['models', '模型'], ['mcp', '法律数据 MCP'], ['skills', '技能']].map(([id, label]) => <button type="button" role="tab" key={id} aria-selected={panel === id} onClick={() => setPanel(id)} className={`rounded-md px-3 py-2 text-[13px] ${panel === id ? 'bg-ds-subtle font-medium text-ds-ink' : 'text-ds-muted hover:bg-ds-hover'}`}>{label}</button>)}</div>{panel === 'models' ? <ModelSettingsSection ctx={ctx} /> : panel === 'skills' ? skillsLoaded ? <SlotOutlet slot="sidebar.pages" keyedValue="skills-catalog" /> : <p role="status" className="text-[13px] text-ds-muted">本机技能插件尚未加载。请检查插件挂载状态。</p> : <McpSettingsSection ctx={ctx} />}</div>
}

/** Native credentials and endpoint controls; business connectors keep their P owners. */
export function ModelSettingsSection({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { form, juscite, showApiKey, setShowApiKey } = ctx
  const active = resolveActiveModelProviderProfile(form)
  const [selected, setSelected] = useState(active.id)
  const editable = (id: string, settings = form): ModelProviderProfileV1 => {
    const value = getModelProviderProfile(settings, id)
    const index = settings.provider.providers.findIndex((row: ModelProviderProfileV1) => row.id === id)
    const empty = settings.credentialStatus?.[`provider.providers[${index}].apiKey`]?.configured === false
    return { ...value, apiKey: empty || !value.apiKey ? id === 'ollama' ? 'ollama' : '' : value.apiKey }
  }
  const [draft, setDraft] = useState<ModelProviderProfileV1>(() => editable(active.id))
  const [models, setModels] = useState<string[]>([])
  const [defaultModel, setDefaultModel] = useState<string>(active.id === selected ? juscite.model : '')
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [error, setError] = useState('')
  const [pricing, setPricing] = useState(blankPrice)
  const [probeResult, setProbeResult] = useState<ProbeResult | null>(null)
  const [catalog, setCatalog] = useState<ModelCatalogStatus | null>(null)
  const [catalogStale, setCatalogStale] = useState(false)
  const [catalogError, setCatalogError] = useState('')
  const [catalogRefreshing, setCatalogRefreshing] = useState(false)
  async function loadCatalog(): Promise<void> {
    if (typeof window === 'undefined' || !window.dsGui?.runtimeRequest) return
    try {
      const reply = await rendererRuntimeClient.runtimeRequest('/v1/juscite.settings.book/catalog', 'GET')
      if (!reply.ok) throw new Error('目录状态请求未完成（HTTP ' + reply.status + '）')
      let value: unknown = null
      try { value = JSON.parse(reply.body || '{}') } catch { value = null }
      const next = normalizeModelCatalog(value)
      if (!next) throw new Error('目录状态缺少 updatedAt/customCount')
      setCatalog(next)
      setCatalogError('')
      setCatalogStale(false)
    } catch (error) {
      // 目录刷新失败：保留上次快照与列表，保留陈旧标记（不清空用户自定义模型）。
      setCatalogError(error instanceof Error ? error.message : String(error))
      setCatalogStale(true)
    }
  }
  useEffect(() => { void loadCatalog() }, [])
  async function refreshCatalog(): Promise<void> {
    setCatalogRefreshing(true)
    try {
      await test()
      await loadCatalog()
    } catch (error) {
      setCatalogStale(true)
      setCatalogError(error instanceof Error ? error.message : String(error))
      throw error
    } finally {
      setCatalogRefreshing(false)
    }
  }
  async function testConcurrency(): Promise<void> {
    const state = await rendererRuntimeClient.runtimeRequest(modelProbeRoute, 'GET')
    if (!state.ok) throw new Error('运行配置不可用，请先连接运行时。')
    const { limit, running } = JSON.parse(state.body) as { limit: number; running: boolean }
    if (running) throw new Error('已有一轮并发测试正在运行。')
    const reply = await rendererRuntimeClient.runtimeRequest(modelProbeRoute, 'POST', JSON.stringify({ count: limit }))
    if (!reply.ok) {
      const labels: Record<number, string> = { 409: '并发测试正在运行或有效限额已变更。', 503: '模型未配置或运行时处于离线模式。' }
      throw new Error(labels[reply.status] ?? '并发测试没有完成。')
    }
    setProbeResult(JSON.parse(reply.body) as ProbeResult)
  }
  const savedPrice = draft.pricing?.modelId === defaultModel && draft.pricing.baseUrlKey === draft.baseUrl.trim().replace(/\/+$/, '')
    ? draft.pricing : undefined
  useEffect(() => {
    setPricing(savedPrice ? {
      currency: savedPrice.currency,
      inputPerMillion: savedPrice.inputPerMillion,
      outputPerMillion: savedPrice.outputPerMillion,
      cacheReadPerMillion: savedPrice.cacheReadPerMillion ?? '',
      unitTokens: String(savedPrice.unitTokens),
      source: savedPrice.source,
      version: savedPrice.version,
    } : blankPrice)
  }, [savedPrice, selected, defaultModel])

  const preset = getBuiltinModelProviderPreset(selected), local = selected === 'ollama'
  const options = [...new Set([...models, ...draft.models])]
  const customModelIds = new Set(draft.models.filter(model => !models.includes(model)))
  const catalogLine = modelCatalogStatusLine(catalog, { failed: catalogStale })
  const choose = (id: string): void => {
    setSelected(id); setDraft(editable(id)); setModels([])
    setDefaultModel(id === active.id ? juscite.model : ''); setNotice(''); setError('')
  }
  useEffect(() => {
    setDraft(editable(selected)); setModels([]); setDefaultModel(selected === active.id ? juscite.model : '')
    setNotice(''); setError('')
  }, [selected, form.credentialsRedacted])
  useEffect(() => {
    const clear = (): void => setDraft(editable(selected))
    window.addEventListener('juscite:access-changed', clear)
    return () => window.removeEventListener('juscite:access-changed', clear)
  }, [form, selected])
  const change = (value: Partial<ModelProviderProfileV1>): void => {
    setDraft(previous => ({ ...previous, ...value })); setNotice(''); setError('')
    if (value.apiKey !== undefined || value.baseUrl !== undefined || value.endpointFormat !== undefined) setModels([])
  }
  const act = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true); setError(''); setNotice('')
    try { await work() } catch (error) { setError(error instanceof Error ? error.message : '操作未完成，请检查设置') }
    finally { setBusy(false) }
  }
  async function save(value: ModelProviderProfileV1, activate = false, stopPrevious = false): Promise<void> {
    const patch = modelProviderProfilePatch(form, value)
    const urlCheck = validateBaseUrl(value.baseUrl, value.id === 'ollama' ? 'ollama' : 'remote')
    if (value.baseUrl.trim() && !urlCheck.valid) throw new Error(`接口地址无效：${urlCheck.why}`)
    if (activate) {
      if (!value.baseUrl.trim() || !value.apiKey.trim() || !defaultModel || !options.includes(defaultModel)) throw new Error('请先测试连接并从清单选择模型')
      const modelCheck = validateModelId(defaultModel, { provider: value.id })
      if (!modelCheck.valid) throw new Error(`模型 ID 无效：${modelCheck.why}`)
      Object.assign(patch, { agents: jusciteSettingsPatch({ providerId: value.id, model: defaultModel, baseUrl: urlCheck.normalized ?? value.baseUrl, endpointFormat: value.endpointFormat || 'chat_completions' }) })
    }
    const next = await ctx.saveModelSettings(patch, activate || stopPrevious)
    setDraft(editable(selected, next))
    setNotice(stopPrevious ? '密钥已删除，旧模型连接已停用。' : activate ? '模型设置已应用，已重新连接。访问保护开启时请重新登录。' : '配置已保存、运行配置待应用。')
  }
  async function savePrice(): Promise<void> {
    const value = normalizeModelPricing({
      ...pricing,
      modelId: defaultModel,
      baseUrlKey: draft.baseUrl,
      currency: pricing.currency.toUpperCase(),
      cacheReadPerMillion: pricing.cacheReadPerMillion.trim() || undefined,
      unitTokens: Number(pricing.unitTokens),
      effectiveAt: new Date().toISOString(),
    })
    if (!value) throw new Error('请填写币种、非负单价、正整数计价单位、来源和版本')
    await save({ ...draft, pricing: value })
  }

  async function test(): Promise<void> {
    const name = preset?.name ?? selected
    if (!draft.baseUrl.trim() || !draft.apiKey.trim()) throw new Error(`${name}：请填写接口地址与密钥`)
    const urlCheck = validateBaseUrl(draft.baseUrl, selected === 'ollama' ? 'ollama' : 'remote')
    if (!urlCheck.valid) throw new Error(`${name}：接口地址无效（${urlCheck.why}）`)
    const result = await window.dsGui.fetchEndpointModels(draft.baseUrl, draft.apiKey, { providerId: selected, endpointFormat: draft.endpointFormat })
    if (!result.ok) throw new Error(`${name}：${result.message || '未取得模型清单'}`)
    const available = result.modelIds || []
    if (!available.length) throw new Error(`${name}：服务没有返回可选的对话模型`)
    setModels(available); setDraft(previous => ({ ...previous, models: [...new Set([...previous.models, ...available])] }))
    setDefaultModel(current => available.includes(current) ? current : available[0])
    setNotice('已读取实际模型清单；选择模型并应用后生效。')
  }
  const configuredIds = new Set<string>(form.provider.providers.flatMap((row: ModelProviderProfileV1, index: number) =>
    form.credentialStatus?.[`provider.providers[${index}].apiKey`]?.configured === true ? [row.id] : []))
  const otherProviders = BUILTIN_MODEL_PROVIDER_PRESETS.filter(item => !primaryProviders.includes(item.id)).map(item => item.id)
  const configuredProviders = [...primaryProviders, ...otherProviders].filter(id => configuredIds.has(id))
  const remainingPrimary = primaryProviders.filter(id => !configuredIds.has(id))
  const remainingOther = otherProviders.filter(id => !configuredIds.has(id))
  function card(id: string): ReactElement | null {
    const item = getBuiltinModelProviderPreset(id)
    if (!item) return null
    const profile = getModelProviderProfile(form, id), index = form.provider.providers.findIndex((row: ModelProviderProfileV1) => row.id === id)
    const configured = form.credentialStatus?.[`provider.providers[${index}].apiKey`]?.configured ?? (profile.apiKey && !profile.apiKey.startsWith('__JUSCITE_SECRET_'))
    return <button key={id} type="button" disabled={busy} aria-pressed={selected === id} onClick={() => choose(id)} className={`min-w-0 rounded-md border p-3 text-left transition ${selected === id ? 'border-ds-ink bg-ds-subtle' : 'border-ds-border bg-ds-card hover:bg-ds-hover'}`}>
      <span className="block text-[13px] font-medium text-ds-ink">{item.name}{configuredIds.has(id) && <span className="ml-2 text-[11px] font-normal text-ds-muted">已配置，未测试</span>}</span>
      <span className="mt-1 block truncate text-[11px] text-ds-muted">{id === active.id ? '当前使用' : id === 'ollama' ? '本机服务' : configured ? '已存密钥' : '未配置'}</span>
    </button>
  }
  const inputClass = 'w-full min-w-0 rounded-md border border-ds-border bg-ds-card px-3 py-2 text-[14px] text-ds-ink focus:outline-none focus:ring-1 focus:ring-ds-ink'
  const buttonClass = 'rounded-md border border-ds-border bg-ds-card px-3 py-2 text-[13px] text-ds-ink disabled:opacity-40 hover:bg-ds-hover'
  return <div className="space-y-7" data-model-gateway-models>
    <div className="border-b border-ds-border pb-4 text-[13px] text-ds-muted">当前：{active.name} · {juscite.model || '未选择模型'}。密钥仅保存在本机，各厂商独立。</div>
    {error && <div role="alert" className="border-l-2 border-ds-danger bg-ds-subtle p-3 text-[13px] text-ds-ink">{error}</div>}
    {notice && <p role="status" className="bg-ds-subtle p-3 text-[13px] text-ds-muted">{notice}</p>}
    <section aria-label="选择厂商"><h2 className="mb-3 text-[16px] font-semibold text-ds-ink">1 · 选择厂商</h2>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">{[...configuredProviders, ...remainingPrimary].map(card)}</div>
      {remainingOther.length > 0 && <details className="mt-3 text-[13px] text-ds-muted"><summary className="cursor-pointer">其他已支持厂商</summary><div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">{remainingOther.map(card)}</div></details>}
    </section>
    <section aria-label="连接配置"><h2 className="mb-3 text-[16px] font-semibold text-ds-ink">2 · 配置连接</h2>{providerHelp[selected] && <a className="mb-3 inline-block text-[13px] underline text-ds-muted" href={providerHelp[selected]} target="_blank" rel="noreferrer">{local ? 'Ollama 官方使用文档' : '官方密钥申请与接入文档'}</a>}
      {local ? <p className="mb-3 text-[13px] leading-6 text-ds-muted">连接你已启动的本机 Ollama；本地兼容接口忽略密钥，使用固定占位值。模型从本机服务拉取，不提供或自动下载模型。</p> : <label className="mb-4 block text-[13px] text-ds-ink">API Key<SecretInput value={draft.apiKey} visible={showApiKey} onToggleVisibility={() => setShowApiKey((value: boolean) => !value)} onChange={apiKey => change({ apiKey })} placeholder={preset?.apiKeyPlaceholder || '填写服务密钥'} autoComplete="off" showLabel="显示密钥" hideLabel="隐藏密钥" /></label>}
      <label className="mb-4 block text-[13px] text-ds-ink">接口地址<input aria-label="接口地址" className={'mt-2 ' + inputClass} value={draft.baseUrl} placeholder={selected === 'custom' ? 'https://你的服务地址/v1' : preset?.baseUrl} onChange={event => change({ baseUrl: event.target.value })} /></label>
      <details className="mb-4 text-[13px] text-ds-muted"><summary className="cursor-pointer">协议与图像能力</summary><label className="mt-3 block">接口协议<select aria-label="接口协议" className={'mt-2 ' + inputClass} value={draft.endpointFormat || 'chat_completions'} onChange={event => change({ endpointFormat: event.target.value })}><option value="chat_completions">OpenAI Chat Completions</option><option value="responses">OpenAI Responses</option><option value="messages">Anthropic Messages</option><option value="google">Google Gemini 原生</option></select></label><label className="mt-3 flex items-start gap-2"><input type="checkbox" checked={draft.imageInput === true} onChange={event => change({ imageInput: event.target.checked })} />此厂商所选模型支持图像输入</label><p className="mt-2 leading-6">默认关闭；仅在实际支持时开启。图片仍须单独确认，远程发送仍受隐私保护约束。</p><label className="mt-3 block">网络搜索档位<select aria-label="网络搜索档位" className={'mt-2 ' + inputClass} value={draft.searchMode || 'off'} onChange={event => change({ searchMode: event.target.value })}><option value="off">关闭（Off，默认）</option><option value="provider-native">供应商原生搜索（provider-native）</option><option value="existing-tool">现有检索工具（existing-tool）</option></select></label><p className="mt-2 leading-6">P05-W21：provider-native 表示搜索由模型服务商在其服务端执行（查询离机、按该 API key 计费；仅 OpenAI Responses 与 Anthropic Messages 协议实际支持，其他协议此项不可用并回退现有检索工具）；existing-tool 表示只用本机配置的检索工具；Off 表示该厂商模型不联网搜索。搜索词外发前仍须经你确认。</p>{draft.searchMode === 'provider-native' && !(draft.endpointFormat || 'chat_completions').match(/^(responses|messages)$/) && <p role="status" className="mt-1 text-[12px] text-ds-muted">当前协议不支持供应商原生搜索，保存后按不可用处理（不会偷偷换成其他服务）。</p>}</details>
      <div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} disabled={busy} onClick={() => void act(test)}>{busy ? '处理中…' : '测试连接并拉取清单'}</button><button type="button" className={buttonClass} disabled={busy} onClick={() => void act(() => save(draft))}>保存密钥</button>{!local && <button type="button" className={buttonClass} disabled={busy || !draft.apiKey} onClick={() => void act(async () => { await save({ ...draft, apiKey: '' }, false, selected === active.id); setModels([]) })}>{selected === active.id ? '删除并停用' : '删除密钥'}</button>}</div>
    </section>
    <section aria-label="模型并发测试">
      <button type="button" className={buttonClass} disabled={busy} onClick={() => void act(testConcurrency)}>测试当前并发</button>
      <p className="mt-2 text-[12px] text-ds-muted">使用当前运行配置发送固定测试句，可能产生模型用量。</p>
      {probeResult && <p role="status" className="mt-2 text-[13px] text-ds-muted">请求 {probeResult.count} · 成功 {probeResult.succeeded} · 失败 {probeResult.failed} · 超时 {probeResult.errors.timeout} · 本地并发峰值 {probeResult.peak}</p>}
    </section>
    <section aria-label="选择默认模型"><h2 className="mb-3 text-[16px] font-semibold text-ds-ink">3 · 选择默认对话模型</h2>
      <div data-model-catalog-status className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-ds-border p-3 text-[12px] text-ds-muted">
        <p role="status" className="min-w-0 flex-1">{catalogLine.text}</p>
        <button type="button" className={buttonClass} disabled={busy || catalogRefreshing} onClick={() => void act(refreshCatalog)}>{catalogRefreshing ? '刷新中…' : '刷新目录'}</button>
      </div>
      {catalogError && <p className="mb-3 break-words text-[12px] text-ds-muted">目录状态：{catalogError}</p>}
      <select aria-label="默认对话模型" className={inputClass} value={defaultModel} disabled={busy || !options.length} onChange={event => setDefaultModel(event.target.value)}><option value="">{options.length ? '请选择清单中的模型' : '先测试连接，读取实际清单'}</option>{options.map(model => <option key={model} value={model}>{model}{customModelIds.has(model) ? '（自定义）' : ''}</option>)}</select>
      <button type="button" className={'mt-2 ' + buttonClass} disabled={busy || !defaultModel || !options.includes(defaultModel)} onClick={() => void act(async () => {
        await save({ ...draft, models: draft.models.filter(model => model !== defaultModel) })
        setModels(current => current.filter(model => model !== defaultModel))
        setDefaultModel('')
      })}>从本机目录移除所选模型</button>
      <p className="mt-2 text-[12px] leading-6 text-ds-muted">{models.length ? '正在显示服务实际返回的清单。' : '已有项为本机保存清单，是否可用须重新测试。'} 应用将重新连接，进行中的模型任务会中止；访问保护开启时需重新登录。</p>
      {defaultModel && <fieldset className="mt-4 rounded-md border border-ds-border p-3" disabled={busy}>
        <legend className="px-1 text-[13px] font-medium text-ds-ink">单价（可选）</legend>
        <p className="mb-3 text-[12px] text-ds-muted">仅用于本地估算，实际以服务商账单为准。</p>
        <div className="grid gap-2 md:grid-cols-2">{pricingFields.map(([key, label]) => (
          <label key={key} className="block text-[12px] text-ds-ink">{label}
            <input className={'mt-1 ' + inputClass} aria-label={label} value={pricing[key]}
              inputMode={key === 'unitTokens' ? 'numeric' : key.endsWith('Million') ? 'decimal' : 'text'}
              onChange={(event) => setPricing((before) => ({ ...before, [key]: event.target.value }))} />
          </label>
        ))}</div>
        <div className="mt-3 flex gap-2">
          <button type="button" className={buttonClass} onClick={() => void act(savePrice)}>保存单价</button>
          {savedPrice && <button type="button" className={buttonClass}
            onClick={() => void act(() => save({ ...draft, pricing: undefined }))}>清除单价</button>}
        </div>
      </fieldset>}
      <button type="button" className="mt-3 rounded-md bg-ds-userbubble px-4 py-2 text-[13px] font-medium text-ds-userbubbleFg disabled:opacity-40" disabled={busy || !defaultModel || !options.includes(defaultModel)} onClick={() => void act(() => save(draft, true))}>使用此模型并重新连接</button>
    </section>
  </div>
}
