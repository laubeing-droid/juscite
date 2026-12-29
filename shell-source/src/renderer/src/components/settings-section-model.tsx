import { useEffect, useState, type ReactElement } from 'react'
import { BUILTIN_MODEL_PROVIDER_PRESETS, getBuiltinModelProviderPreset, getModelProviderProfile, resolveActiveModelProviderProfile, jusciteSettingsPatch, normalizeModelPricing, type ModelProviderProfileV1 } from '@shared/app-settings'
import { validateBaseUrl, validateModelId } from '@shared/byok-validation'
import { modelProviderProfilePatch } from './settings-utils'
import { rendererRuntimeClient } from '../agent/runtime-client'
import { SecretInput } from './settings-controls'
import { McpSettingsSection } from './settings-section-mcp'
import { SlotOutlet, useSlotEntries } from '../slots/SlotOutlet'

const providerHelp: Record<string, string> = { deepseek: 'https://api-docs.deepseek.com/', minimax: 'https://platform.minimax.cn/docs/guides/quickstart-preparation', qwen: 'https://help.aliyun.com/zh/model-studio/get-api-key', glm: 'https://docs.bigmodel.cn/', kimi: 'https://platform.kimi.com/docs/get-api-key', siliconflow: 'https://docs.siliconflow.cn/', ollama: 'https://docs.ollama.com/' }
const primaryProviders = ['deepseek', 'minimax', 'qwen', 'glm', 'kimi', 'siliconflow', 'ollama', 'custom']
const pricingFields = [['currency', '币种'], ['inputPerMillion', '输入单价'], ['outputPerMillion', '输出单价'], ['cacheReadPerMillion', '缓存读取单价（可选）'], ['unitTokens', '计价令牌数'], ['source', '价目来源'], ['version', '价目版本']] as const
const modelProbeRoute = '/v1/juscite.settings.book/model-concurrency-test'
type ProbeResult = { count: number; succeeded: number; failed: number; peak: number; errors: Record<string, number> }
const blankPrice = { currency: 'USD', inputPerMillion: '', outputPerMillion: '', cacheReadPerMillion: '', unitTokens: '1000000', source: '', version: '' }
const inputClass = 'w-full min-w-0 rounded-md border border-ds-border bg-ds-card px-3 py-2 text-[14px] text-ds-ink focus:outline-none focus:ring-1 focus:ring-ds-ink'
const buttonClass = 'rounded-md border border-ds-border bg-ds-card px-3 py-2 text-[13px] text-ds-ink disabled:opacity-40 hover:bg-ds-hover'

export const MODEL_CATALOG_STALE_MS = 24 * 60 * 60 * 1000
export type ModelCatalogStatus = { updatedAt?: number | string | null; customCount?: number | null }

export function formatCatalogTime(updatedAt: unknown): string {
  if (updatedAt === null || updatedAt === undefined || updatedAt === '') return '未请求'
  const date = new Date(updatedAt as string | number)
  if (Number.isNaN(date.getTime())) return '未请求'
  const pad = (v: number): string => String(v).padStart(2, '0')
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`
}
export function normalizeModelCatalog(value: unknown): ModelCatalogStatus | null {
  if (!value || typeof value !== 'object') return null
  const r = value as Record<string, any>
  const src = r.catalog && typeof r.catalog === 'object' ? r.catalog : r.snapshot && typeof r.snapshot === 'object' ? r.snapshot : r
  const rawCount = src.customCount
  const customCount = typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount >= 0 ? rawCount : Array.isArray(src.customModels) ? src.customModels.length : typeof rawCount === 'string' && /^\d+$/.test(rawCount) ? Number(rawCount) : null
  const updatedAt = typeof src.updatedAt === 'number' || typeof src.updatedAt === 'string' ? src.updatedAt : null
  return updatedAt === null && customCount === null ? null : { updatedAt, customCount }
}
export function modelCatalogStatusLine(catalog: ModelCatalogStatus | null, options: { now?: number; failed?: boolean } = {}): { text: string; stale: boolean } {
  const now = options.now ?? Date.now()
  if (!catalog) return options.failed ? { text: '目录陈旧，上次刷新 未请求（刷新失败）', stale: true } : { text: '目录状态：未请求', stale: false }
  const updatedMs = catalog.updatedAt == null ? NaN : new Date(catalog.updatedAt as string | number).getTime()
  const countText = typeof catalog.customCount === 'number' && Number.isFinite(catalog.customCount) ? `自定义模型 ${catalog.customCount} 个` : '自定义模型 未请求'
  if (Number.isNaN(updatedMs)) return { text: `上次刷新 未请求 · ${countText}`, stale: options.failed === true }
  const label = formatCatalogTime(catalog.updatedAt), stale = options.failed === true || now - updatedMs > MODEL_CATALOG_STALE_MS
  return { text: `上次刷新 ${label} · ${countText}` + (stale ? ` · 目录陈旧，上次刷新 ${label}` : ''), stale }
}

export function ModelGatewaySettingsSection({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const [panel, setPanel] = useState(ctx.settingsSection === 'mcp' ? 'mcp' : 'models')
  const skillsLoaded = useSlotEntries('sidebar.pages').some((e) => e.decl.key === 'skills-catalog')
  useEffect(() => { if (ctx.settingsSection === 'mcp') setPanel('mcp') }, [ctx.settingsSection])
  useEffect(() => { if (panel === 'mcp') { void ctx.loadMcpConfig(); void ctx.refreshJusciteDiagnostics() } }, [panel])
  return <div data-model-gateway><div role="tablist" aria-label="模型网关" className="mb-6 flex gap-2 border-b border-ds-border pb-3">{[['models', '模型'], ['mcp', '法律数据 MCP'], ['skills', '技能']].map(([id, label]) => <button type="button" role="tab" key={id} aria-selected={panel === id} onClick={() => setPanel(id)} className={`rounded-md px-3 py-2 text-[13px] ${panel === id ? 'bg-ds-subtle font-medium text-ds-ink' : 'text-ds-muted hover:bg-ds-hover'}`}>{label}</button>)}</div>{panel === 'models' ? <ModelSettingsSection ctx={ctx} /> : panel === 'skills' ? skillsLoaded ? <SlotOutlet slot="sidebar.pages" keyedValue="skills-catalog" /> : <p role="status" className="text-[13px] text-ds-muted">本机技能插件尚未加载。请检查插件挂载状态。</p> : <McpSettingsSection ctx={ctx} />}</div>
}

const editableProfile = (settings: Record<string, any>, id: string): ModelProviderProfileV1 => {
  const value = getModelProviderProfile(settings as any, id)
  const providers: ModelProviderProfileV1[] = Array.isArray(settings?.provider?.providers) ? settings.provider.providers : []
  const index = providers.findIndex((r: ModelProviderProfileV1) => r.id === id)
  const empty = settings?.credentialStatus?.[`provider.providers[${index}].apiKey`]?.configured === false
  return { ...value, apiKey: empty || !value.apiKey ? (id === 'ollama' ? 'ollama' : '') : value.apiKey }
}

function useModelCatalogState(runTest: () => Promise<void>) {
  const [catalog, setCatalog] = useState<ModelCatalogStatus | null>(null), [stale, setStale] = useState(false), [error, setError] = useState(''), [refreshing, setRefreshing] = useState(false)
  const load = async (): Promise<void> => {
    if (typeof window === 'undefined' || !window.dsGui?.runtimeRequest) return
    try {
      const reply = await rendererRuntimeClient.runtimeRequest('/v1/juscite.settings.book/catalog', 'GET')
      if (!reply.ok) throw new Error('目录状态请求未完成（HTTP ' + reply.status + '）')
      let parsed: unknown = null; try { parsed = JSON.parse(reply.body || '{}') } catch { parsed = null }
      const next = normalizeModelCatalog(parsed); if (!next) throw new Error('目录状态缺少 updatedAt/customCount')
      setCatalog(next); setError(''); setStale(false)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setStale(true) }
  }
  useEffect(() => { void load() }, [])
  const refresh = async (): Promise<void> => {
    setRefreshing(true)
    try { await runTest(); await load() }
    catch (e) { setStale(true); setError(e instanceof Error ? e.message : String(e)); throw e }
    finally { setRefreshing(false) }
  }
  return { line: modelCatalogStatusLine(catalog, { failed: stale }), error, refreshing, refresh }
}

function useModelSettingsController(ctx: Record<string, any>) {
  const { form, juscite } = ctx, active = resolveActiveModelProviderProfile(form)
  const [selected, setSelected] = useState(active.id), [draft, setDraft] = useState<ModelProviderProfileV1>(() => editableProfile(form, active.id))
  const [models, setModels] = useState<string[]>([]), [defaultModel, setDefaultModel] = useState<string>(active.id === selected ? juscite.model : '')
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [error, setError] = useState('')
  const [pricing, setPricing] = useState(blankPrice), [probeResult, setProbeResult] = useState<ProbeResult | null>(null)
  const savedPrice = draft.pricing?.modelId === defaultModel && draft.pricing.baseUrlKey === draft.baseUrl.trim().replace(/\/+$/, '') ? draft.pricing : undefined
  const preset = getBuiltinModelProviderPreset(selected), options = [...new Set([...models, ...draft.models])]

  useEffect(() => { setPricing(savedPrice ? { currency: savedPrice.currency, inputPerMillion: savedPrice.inputPerMillion, outputPerMillion: savedPrice.outputPerMillion, cacheReadPerMillion: savedPrice.cacheReadPerMillion ?? '', unitTokens: String(savedPrice.unitTokens), source: savedPrice.source, version: savedPrice.version } : blankPrice) }, [savedPrice, selected, defaultModel])
  useEffect(() => { setDraft(editableProfile(form, selected)); setModels([]); setDefaultModel(selected === active.id ? juscite.model : ''); setNotice(''); setError('') }, [selected, form.credentialsRedacted])
  useEffect(() => { const clear = (): void => setDraft(editableProfile(form, selected)); window.addEventListener('juscite:access-changed', clear); return () => window.removeEventListener('juscite:access-changed', clear) }, [form, selected])

  const act = async (w: () => Promise<void>): Promise<void> => { setBusy(true); setError(''); setNotice(''); try { await w() } catch (e) { setError(e instanceof Error ? e.message : '操作未完成，请检查设置') } finally { setBusy(false) } }
  const save = async (value: ModelProviderProfileV1, activate = false, stopPrev = false): Promise<void> => {
    const patch = modelProviderProfilePatch(form, value), urlCheck = validateBaseUrl(value.baseUrl, value.id === 'ollama' ? 'ollama' : 'remote')
    if (value.baseUrl.trim() && !urlCheck.valid) throw new Error(`接口地址无效：${urlCheck.why}`)
    if (activate) {
      if (!value.baseUrl.trim() || !value.apiKey.trim() || !defaultModel || !options.includes(defaultModel)) throw new Error('请先测试连接并从清单选择模型')
      const mc = validateModelId(defaultModel, { provider: value.id }); if (!mc.valid) throw new Error(`模型 ID 无效：${mc.why}`)
      Object.assign(patch, { agents: jusciteSettingsPatch({ providerId: value.id, model: defaultModel, baseUrl: urlCheck.normalized ?? value.baseUrl, endpointFormat: value.endpointFormat || 'chat_completions' }) })
    }
    const next = await ctx.saveModelSettings(patch, activate || stopPrev)
    setDraft(editableProfile(next, selected))
    setNotice(stopPrev ? '密钥已删除，旧模型连接已停用。' : activate ? '模型设置已应用，已重新连接。访问保护开启时请重新登录。' : '配置已保存、运行配置待应用。')
  }
  const test = async (): Promise<void> => {
    const name = preset?.name ?? selected
    if (!draft.baseUrl.trim() || !draft.apiKey.trim()) throw new Error(`${name}：请填写接口地址与密钥`)
    const uc = validateBaseUrl(draft.baseUrl, selected === 'ollama' ? 'ollama' : 'remote'); if (!uc.valid) throw new Error(`${name}：接口地址无效（${uc.why}）`)
    const res = await window.dsGui.fetchEndpointModels(draft.baseUrl, draft.apiKey, { providerId: selected, endpointFormat: draft.endpointFormat })
    if (!res.ok) throw new Error(`${name}：${res.message || '未取得模型清单'}`)
    const avail = res.modelIds || []; if (!avail.length) throw new Error(`${name}：服务没有返回可选的对话模型`)
    setModels(avail); setDraft((p) => ({ ...p, models: [...new Set([...p.models, ...avail])] })); setDefaultModel((c) => (avail.includes(c) ? c : avail[0])); setNotice('已读取实际模型清单；选择模型并应用后生效。')
  }
  const testConcurrency = async (): Promise<void> => {
    const st = await rendererRuntimeClient.runtimeRequest(modelProbeRoute, 'GET'); if (!st.ok) throw new Error('运行配置不可用，请先连接运行时。')
    const { limit, running } = JSON.parse(st.body) as { limit: number; running: boolean }; if (running) throw new Error('已有一轮并发测试正在运行。')
    const reply = await rendererRuntimeClient.runtimeRequest(modelProbeRoute, 'POST', JSON.stringify({ count: limit }))
    if (!reply.ok) throw new Error(({ 409: '并发测试正在运行或有效限额已变更。', 503: '模型未配置或运行时处于离线模式。' } as Record<number, string>)[reply.status] ?? '并发测试没有完成。')
    setProbeResult(JSON.parse(reply.body) as ProbeResult)
  }
  const catalog = useModelCatalogState(test)
  return { active, selected, setSelected, draft, setDraft, models, setModels, defaultModel, setDefaultModel, busy, notice, setNotice, error, setError, pricing, setPricing, savedPrice, probeResult, preset, options, catalog, act, save, test, testConcurrency }
}

function DefaultModelSection({ m }: { m: ReturnType<typeof useModelSettingsController> }): ReactElement {
  const customIds = new Set(m.draft.models.filter((id) => !m.models.includes(id)))
  const savePrice = async (): Promise<void> => {
    const val = normalizeModelPricing({ ...m.pricing, modelId: m.defaultModel, baseUrlKey: m.draft.baseUrl, currency: m.pricing.currency.toUpperCase(), cacheReadPerMillion: m.pricing.cacheReadPerMillion.trim() || undefined, unitTokens: Number(m.pricing.unitTokens), effectiveAt: new Date().toISOString() })
    if (!val) throw new Error('请填写币种、非负单价、正整数计价单位、来源和版本')
    await m.save({ ...m.draft, pricing: val })
  }
  return (
    <section aria-label="选择默认模型">
      <h2 className="mb-3 text-[16px] font-semibold text-ds-ink">3 · 选择默认对话模型</h2>
      <div data-model-catalog-status className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-ds-border p-3 text-[12px] text-ds-muted"><p role="status" className="min-w-0 flex-1">{m.catalog.line.text}</p><button type="button" className={buttonClass} disabled={m.busy || m.catalog.refreshing} onClick={() => void m.act(m.catalog.refresh)}>{m.catalog.refreshing ? '刷新中…' : '刷新目录'}</button></div>
      {m.catalog.error && <p className="mb-3 break-words text-[12px] text-ds-muted">目录状态：{m.catalog.error}</p>}
      <select aria-label="默认对话模型" className={inputClass} value={m.defaultModel} disabled={m.busy || !m.options.length} onChange={(e) => m.setDefaultModel(e.target.value)}><option value="">{m.options.length ? '请选择清单中的模型' : '先测试连接，读取实际清单'}</option>{m.options.map((id) => <option key={id} value={id}>{id}{customIds.has(id) ? '（自定义）' : ''}</option>)}</select>
      <button type="button" className={'mt-2 ' + buttonClass} disabled={m.busy || !m.defaultModel || !m.options.includes(m.defaultModel)} onClick={() => void m.act(async () => { await m.save({ ...m.draft, models: m.draft.models.filter((id) => id !== m.defaultModel) }); m.setModels((c) => c.filter((id) => id !== m.defaultModel)); m.setDefaultModel('') })}>从本机目录移除所选模型</button>
      <p className="mt-2 text-[12px] leading-6 text-ds-muted">{m.models.length ? '正在显示服务实际返回的清单。' : '已有项为本机保存清单，是否可用须重新测试。'} 应用将重新连接，进行中的模型任务会中止；访问保护开启时需重新登录。</p>
      {m.defaultModel && (
        <fieldset className="mt-4 rounded-md border border-ds-border p-3" disabled={m.busy}>
          <legend className="px-1 text-[13px] font-medium text-ds-ink">单价（可选）</legend>
          <p className="mb-3 text-[12px] text-ds-muted">仅用于本地估算，实际以服务商账单为准。</p>
          <div className="grid gap-2 md:grid-cols-2">{pricingFields.map(([k, lbl]) => <label key={k} className="block text-[12px] text-ds-ink">{lbl}<input className={'mt-1 ' + inputClass} aria-label={lbl} value={m.pricing[k]} inputMode={k === 'unitTokens' ? 'numeric' : k.endsWith('Million') ? 'decimal' : 'text'} onChange={(e) => m.setPricing((b) => ({ ...b, [k]: e.target.value }))} /></label>)}</div>
          <div className="mt-3 flex gap-2"><button type="button" className={buttonClass} onClick={() => void m.act(savePrice)}>保存单价</button>{m.savedPrice && <button type="button" className={buttonClass} onClick={() => void m.act(() => m.save({ ...m.draft, pricing: undefined }))}>清除单价</button>}</div>
        </fieldset>
      )}
      <button type="button" className="mt-3 rounded-md bg-ds-userbubble px-4 py-2 text-[13px] font-medium text-ds-userbubbleFg disabled:opacity-40" disabled={m.busy || !m.defaultModel || !m.options.includes(m.defaultModel)} onClick={() => void m.act(() => m.save(m.draft, true))}>使用此模型并重新连接</button>
    </section>
  )
}

export function ModelSettingsSection({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { form, juscite, showApiKey, setShowApiKey } = ctx
  const m = useModelSettingsController(ctx), local = m.selected === 'ollama'
  const providers: ModelProviderProfileV1[] = Array.isArray(form?.provider?.providers) ? form.provider.providers : []
  const change = (v: Partial<ModelProviderProfileV1>): void => { m.setDraft((p) => ({ ...p, ...v })); m.setNotice(''); m.setError(''); if (v.apiKey !== undefined || v.baseUrl !== undefined || v.endpointFormat !== undefined) m.setModels([]) }
  const configuredIds = new Set<string>(providers.flatMap((r: ModelProviderProfileV1, i: number) => (form?.credentialStatus?.[`provider.providers[${i}].apiKey`]?.configured === true ? [r.id] : [])))
  const otherProviders = BUILTIN_MODEL_PROVIDER_PRESETS.filter((i) => !primaryProviders.includes(i.id)).map((i) => i.id)
  const card = (id: string): ReactElement | null => {
    const item = getBuiltinModelProviderPreset(id); if (!item) return null
    const profile = getModelProviderProfile(form, id), idx = providers.findIndex((r: ModelProviderProfileV1) => r.id === id)
    const configured = form?.credentialStatus?.[`provider.providers[${idx}].apiKey`]?.configured ?? (profile.apiKey && !profile.apiKey.startsWith('__JUSCITE_SECRET_'))
    return <button key={id} type="button" disabled={m.busy} aria-pressed={m.selected === id} onClick={() => { m.setSelected(id); m.setDraft(editableProfile(form, id)); m.setModels([]); m.setDefaultModel(id === m.active.id ? juscite.model : ''); m.setNotice(''); m.setError('') }} className={`min-w-0 rounded-md border p-3 text-left transition ${m.selected === id ? 'border-ds-ink bg-ds-subtle' : 'border-ds-border bg-ds-card hover:bg-ds-hover'}`}><span className="block text-[13px] font-medium text-ds-ink">{item.name}{configuredIds.has(id) && <span className="ml-2 text-[11px] font-normal text-ds-muted">已配置，未测试</span>}</span><span className="mt-1 block truncate text-[11px] text-ds-muted" title={id === m.active.id ? '当前使用' : id === 'ollama' ? '本机服务' : configured ? '已存密钥' : '未配置'}>{id === m.active.id ? '当前使用' : id === 'ollama' ? '本机服务' : configured ? '已存密钥' : '未配置'}</span></button>
  }
  return (
    <div className="space-y-7" data-model-gateway-models>
      <div className="border-b border-ds-border pb-4 text-[13px] text-ds-muted">当前：{m.active.name} · {juscite.model || '未选择模型'}。密钥仅保存在本机，各厂商独立。</div>
      {m.error && <div role="alert" className="border-l-2 border-ds-danger bg-ds-subtle p-3 text-[13px] text-ds-ink">{m.error}</div>}
      {m.notice && <p role="status" className="bg-ds-subtle p-3 text-[13px] text-ds-muted">{m.notice}</p>}
      <section aria-label="选择厂商"><h2 className="mb-3 text-[16px] font-semibold text-ds-ink">1 · 选择厂商</h2><div className="grid grid-cols-2 gap-2 md:grid-cols-4">{[...[...primaryProviders, ...otherProviders].filter((id) => configuredIds.has(id)), ...primaryProviders.filter((id) => !configuredIds.has(id))].map(card)}</div>{otherProviders.some((id) => !configuredIds.has(id)) && <details className="mt-3 text-[13px] text-ds-muted"><summary className="cursor-pointer">其他已支持厂商</summary><div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">{otherProviders.filter((id) => !configuredIds.has(id)).map(card)}</div></details>}</section>
      <section aria-label="连接配置"><h2 className="mb-3 text-[16px] font-semibold text-ds-ink">2 · 配置连接</h2>{providerHelp[m.selected] && <a className="mb-3 inline-block text-[13px] text-ds-muted underline" href={providerHelp[m.selected]} target="_blank" rel="noreferrer">{local ? 'Ollama 官方使用文档' : '官方密钥申请与接入文档'}</a>}
        {local ? <p className="mb-3 text-[13px] leading-6 text-ds-muted">连接你已启动的本机 Ollama；本地兼容接口忽略密钥，使用固定占位值。模型从本机服务拉取，不提供或自动下载模型。</p> : <label className="mb-4 block text-[13px] text-ds-ink">API Key<SecretInput value={m.draft.apiKey} visible={showApiKey} onToggleVisibility={() => setShowApiKey((v: boolean) => !v)} onChange={(apiKey) => change({ apiKey })} placeholder={m.preset?.apiKeyPlaceholder || '填写服务密钥'} autoComplete="off" showLabel="显示密钥" hideLabel="隐藏密钥" /></label>}
        <label className="mb-4 block text-[13px] text-ds-ink">接口地址<input aria-label="接口地址" className={'mt-2 ' + inputClass} value={m.draft.baseUrl} placeholder={m.selected === 'custom' ? 'https://你的服务地址/v1' : m.preset?.baseUrl} onChange={(e) => change({ baseUrl: e.target.value })} /></label>
        <details className="mb-4 text-[13px] text-ds-muted"><summary className="cursor-pointer">协议与图像能力</summary><label className="mt-3 block">接口协议<select aria-label="接口协议" className={'mt-2 ' + inputClass} value={m.draft.endpointFormat || 'chat_completions'} onChange={(e) => change({ endpointFormat: e.target.value })}><option value="chat_completions">OpenAI Chat Completions</option><option value="responses">OpenAI Responses</option><option value="messages">Anthropic Messages</option><option value="google">Google Gemini 原生</option></select></label><label className="mt-3 flex items-start gap-2"><input type="checkbox" checked={m.draft.imageInput === true} onChange={(e) => change({ imageInput: e.target.checked })} />此厂商所选模型支持图像输入</label><p className="mt-2 leading-6">默认关闭；仅在实际支持时开启。图片仍须单独确认，远程发送仍受隐私保护约束。</p><label className="mt-3 block">网络搜索档位<select aria-label="网络搜索档位" className={'mt-2 ' + inputClass} value={m.draft.searchMode || 'off'} onChange={(e) => change({ searchMode: e.target.value })}><option value="off">关闭（Off，默认）</option><option value="provider-native">供应商原生搜索（provider-native）</option><option value="existing-tool">现有检索工具（existing-tool）</option></select></label><p className="mt-2 leading-6">P05-W21：provider-native 表示搜索由模型服务商在其服务端执行（查询离机、按该 API key 计费；仅 OpenAI Responses 与 Anthropic Messages 协议实际支持，其他协议此项不可用并回退现有检索工具）；existing-tool 表示只用本机配置的检索工具；Off 表示该厂商模型不联网搜索。搜索词外发前仍须经你确认。</p>{m.draft.searchMode === 'provider-native' && !(m.draft.endpointFormat || 'chat_completions').match(/^(responses|messages)$/) && <p role="status" className="mt-1 text-[12px] text-ds-muted">当前协议不支持供应商原生搜索，保存后按不可用处理（不会偷偷换成其他服务）。</p>}</details>
        <div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} disabled={m.busy} onClick={() => void m.act(m.test)}>{m.busy ? '处理中…' : '测试连接并拉取清单'}</button><button type="button" className={buttonClass} disabled={m.busy} onClick={() => void m.act(() => m.save(m.draft))}>保存密钥</button>{!local && <button type="button" className={buttonClass} disabled={m.busy || !m.draft.apiKey} onClick={() => void m.act(async () => { await m.save({ ...m.draft, apiKey: '' }, false, m.selected === m.active.id); m.setModels([]) })}>{m.selected === m.active.id ? '删除并停用' : '删除密钥'}</button>}</div>
      </section>
      <section aria-label="模型并发测试"><button type="button" className={buttonClass} disabled={m.busy} onClick={() => void m.act(m.testConcurrency)}>测试当前并发</button><p className="mt-2 text-[12px] text-ds-muted">使用当前运行配置发送固定测试句，可能产生模型用量。</p>{m.probeResult && <p role="status" className="mt-2 text-[13px] text-ds-muted">请求 {m.probeResult.count} · 成功 {m.probeResult.succeeded} · 失败 {m.probeResult.failed} · 超时 {m.probeResult.errors.timeout} · 本地并发峰值 {m.probeResult.peak}</p>}</section>
      <DefaultModelSection m={m} />
    </div>
  )
}
