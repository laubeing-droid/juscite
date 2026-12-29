/* @juscite/dsh-legal client source entry (built into client/index.js by packaging/scripts/build-dsh-client.mjs). */
import React from 'react'
import { AuthorityPage } from './authority.js'
import { CaseBriefCard } from './casebrief-card.js'
import { LawLibraryView } from './law-library-view.js'
import { DeliveryLookup } from './delivery.tsx'
import { ResearchLibraryView } from './research-library.js'
import { createLawApi } from './law-api.js'
import { CaseMapHub, CaseComparisonRegion } from './case-map.tsx'
import { claimDailyToken, openSourceConsole, sourceProfiles } from './pkulaw-claim.js'
import { getAutoClaimState, setAutoClaimEnabled, startAutoClaim } from './pkulaw-auto-claim.js'
import { PatentPage } from './patent-page.js'
import { registerCalcSlots } from './calc/calc-client-source.js'
import { CitationAuditPanel } from './citation-audit-panel.js'
import { LegalSidecarPanel } from './legal-sidecar-panel.js'
import { ForeignLawRegion } from './foreign-law-region.js'

const h = React.createElement
const runtimeRequest = (...args) => (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(...args)
const nativeWindowCommand = command => window.dsGui.nativeWindowCommand(command)
const button = 'rounded-md border border-ds-border px-2 py-1 disabled:opacity-60'
const field = 'rounded-md border border-ds-border bg-ds-surface px-2 py-1'

const sourceStatus = {
  already: '今日已领取', claimed: '领取成功，已确认今日领取', needs_login: '请先在北大法宝控制台登录',
  blocked: '站点需要验证或拒绝了操作，已停止', page_changed: '领取页变化，已停止',
  unknown: '今日领取结果未确认，将只复查状态', failed: '领取检查失败，已停止',
  settings_failed: '自动领取设置未保存', read_failed: '无法读取自动领取设置',
}

async function auditRequest(path, body) {
  const response = await runtimeRequest('/v1/dsh/plugin-api/api/juscite-' + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  const value = JSON.parse(response.body || '{}')
  if (!response.ok) throw new Error(value.message || value.error || '请求失败')
  return value
}
const legalCaseBriefRequest = (path, body) => auditRequest('legal/' + path, body)

function createSourceConsole() {
  let snapshot = { state: null, status: '', saving: false }, stop, mounted = false
  const listeners = new Set(), read = () => getAutoClaimState(runtimeRequest)
  const publish = update => { if (!mounted) return; snapshot = { ...snapshot, ...update }; for (const l of listeners) l() }
  const schedule = () => {
    stop?.()
    stop = snapshot.state?.enabled && startAutoClaim({
      read, claim: (signal, statusOnly) => claimDailyToken(nativeWindowCommand, signal, globalThis, statusOnly),
      saveError: async lastError => { const r = await runtimeRequest('/v1/dsh/plugin-api/api/juscite-legal/source-settings', 'POST', JSON.stringify({ lastError })); if (!r.ok) throw new Error('source_settings_write_failed') },
      report: (status, state) => publish(state ? { status, state } : { status }),
    }) || undefined
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    mount() {
      mounted = true; let disposed = false
      void read().then(state => { if (disposed) return; publish({ state, status: state.enabled ? state.lastError ?? '' : '' }); schedule() }).catch(() => { if (!disposed) publish({ status: 'read_failed' }) })
      return () => { disposed = true; mounted = false; stop?.() }
    },
    async toggle() {
      if (!snapshot.state || snapshot.saving) return
      const enabled = !snapshot.state.enabled
      if (!enabled) stop?.()
      publish({ saving: true, status: '' })
      try { const state = await setAutoClaimEnabled(runtimeRequest, enabled); publish({ state, saving: false }); if (mounted) schedule() }
      catch { publish({ saving: false, status: 'settings_failed' }) }
    },
  }
}

function SourceConsoleToolbar({ sourceConsole }) {
  const { state, status, saving } = React.useSyncExternalStore(sourceConsole.subscribe, sourceConsole.getSnapshot)
  const opening = React.useRef(null), [pending, setPending] = React.useState(null), [openError, setOpenError] = React.useState(false)
  React.useEffect(() => () => { const c = opening.current; opening.current = null; c?.abort() }, [])
  const open = async source => {
    if (opening.current) return
    const controller = new AbortController(); opening.current = controller; setPending(source); setOpenError(false)
    try { await openSourceConsole(nativeWindowCommand, source, controller.signal) }
    catch { if (!controller.signal.aborted) setOpenError(true) }
    finally { if (opening.current === controller) { opening.current = null; setPending(null) } }
  }
  const btnStyle = 'rounded-md border border-ds-border px-2 py-1 text-ds-ink hover:bg-ds-hover disabled:opacity-60'
  return h('section', { 'aria-label': '法源控制台', className: 'shrink-0 border-b border-ds-border px-4 py-3 text-sm' },
    h('div', { className: 'mb-2 font-medium' }, '法源控制台'),
    h('div', { className: 'flex flex-wrap items-center gap-2' },
      ...Object.entries(sourceProfiles).map(([source, name]) => h('button', { key: source, type: 'button', disabled: pending !== null, className: btnStyle, onClick: () => void open(source) }, name)),
      pending && h('button', { type: 'button', className: btnStyle, onClick: () => opening.current?.abort() }, '取消打开')),
    h('label', { className: 'mt-2 inline-flex items-center gap-2' },
      h('input', { type: 'checkbox', checked: state?.enabled === true, disabled: !state || saving, onChange: () => void sourceConsole.toggle() }),
      '北大法宝每日自动领取积分（法律法规页打开期间）'),
    h('p', { role: 'status', className: 'mt-1 text-ds-muted' }, openError ? '控制台打开失败，请重试' : sourceStatus[status] ?? (state?.enabled && state.lastClaimDate ? '上次确认领取 ' + state.lastClaimDate : '')))
}

function SourceConsolePage({ lawApi, navigationTarget, onNavigateApplication, ...rest }) {
  const sourceConsole = React.useMemo(createSourceConsole, [])
  React.useEffect(() => sourceConsole.mount(), [sourceConsole])
  return h('div', { className: 'flex h-full min-h-0 flex-col overflow-auto' }, h(SourceConsoleToolbar, { sourceConsole }), h(DeliveryLookup, { lawApi }), h(LawLibraryView, { ...rest, lawApi, navigationTarget, onNavigateApplication }))
}

function LegalLibraryEntries() {
  const [caseId, setCaseId] = React.useState(''), [notice, setNotice] = React.useState('')
  const fillFromCases = async (entry) => {
    setNotice('')
    try {
      const response = await runtimeRequest('/v1/dsh/plugin-api/api/juscite-cases/cases?limit=1', 'GET')
      const value = JSON.parse(response.body || '{}')
      if (!response.ok) throw new Error(value.message || value.error || '案件读取失败')
      const id = value?.cases?.[0]?.id ?? ''
      setCaseId(id)
      setNotice(id ? `${entry}：已填入案件 ID ${id}；请在对应输入确认后手动发起，不自动执行。` : `${entry}：暂无案件，请先在案件面建档后再来。`)
    } catch (error) { setNotice(`${entry}：${error.message}`) }
  }
  return h('section', { 'aria-label': '法律图书馆快捷入口', className: 'shrink-0 border-b border-ds-border px-4 py-2 text-sm' },
    h('div', { className: 'flex flex-wrap items-center gap-2' },
      h('span', { className: 'font-medium' }, '快捷入口'),
      ...['法条检索', '类案检索', '文书起草'].map((label) => h('button', { key: label, type: 'button', className: button, onClick: () => void fillFromCases(label) }, label)),
      h('input', { 'aria-label': '当前案件 ID', value: caseId, readOnly: true, className: field, placeholder: '点击入口填入案件 ID' })),
    notice && h('p', { role: 'status', className: 'mt-1 text-ds-muted' }, notice))
}

function LegalLibraryPage(props) {
  return h('div', { className: 'flex h-full min-h-0 flex-col overflow-auto' }, h(LegalLibraryEntries), h('div', { className: 'min-h-0 flex-1' }, h(SourceConsolePage, props)))
}

const plugin = {
  name: 'juscite-legal-client',
  inject: ['slots'],
  apply(ctx) {
    const lawApi = createLawApi(runtimeRequest)
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-foreign', id: 'legal-foreign', scope: 'application', category: 'knowledge', label: '域外法', order: 32 }, () => h(ForeignLawRegion, { runtimeRequest }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-library', id: 'legal-library', scope: 'application', category: 'knowledge', label: '法律法规', order: 25 }, props => h(LegalLibraryPage, { ...props, lawApi }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-research', id: 'legal-research', scope: 'application', category: 'knowledge', label: '法规核验', order: 26 }, props => h(ResearchLibraryView, { ...props, lawApi }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-case-map', id: 'legal-case-map', scope: 'application', category: 'knowledge', label: '案例地图', order: 27 }, props => h(CaseMapHub, { ...props, lawApi }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-case-comparison', id: 'legal-case-comparison', scope: 'application', category: 'knowledge', label: '比较矩阵', order: 28 }, props => h(CaseComparisonRegion, { ...props, lawApi }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-audit', id: 'legal-audit', scope: 'application', category: 'knowledge', label: '法律核稿', order: 29 }, () => h(CitationAuditPanel, { auditRequest }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-brief', id: 'legal-brief', scope: 'application', category: 'knowledge', label: '案例简报', order: 31 }, () => h(CaseBriefCard, { request: legalCaseBriefRequest }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-legal_sidecar', id: 'legal-legal_sidecar', scope: 'application', category: 'knowledge', label: 'LegalSidecar 法源', order: 30 }, () => h(LegalSidecarPanel, { auditRequest }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-authorities', id: 'legal-authorities', scope: 'application', category: 'knowledge', label: '权威引文', order: 34 }, props => h(AuthorityPage, { ...props, runtimeRequest }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'case-patent', id: 'case-patent', scope: 'application', category: 'cases', order: 45, label: '专利工作台' }, props => h(PatentPage, { navigationTarget: props?.navigationTarget, onNavigateApplication: props?.onNavigateApplication }))
    registerCalcSlots(ctx)
  },
}

export default plugin
