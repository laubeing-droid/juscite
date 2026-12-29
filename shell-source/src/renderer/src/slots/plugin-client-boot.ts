import * as React from 'react'
import * as ReactDOM from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import * as ReactJsx from 'react/jsx-runtime'
import { QRCodeSVG } from 'qrcode.react'
import { rendererRuntimeClient } from '../agent/runtime-client'
import { SlotOutlet } from './SlotOutlet'
import { SLOT_KEYS, clearSessionScope, listFamilyEntries, registerSlot, slotsSnapshot, type DshSlotDeclaration, type SlotComponentFactory, type SlotKey } from './slot-registry'
import { installModuleLoader, materializeModule, type DshClientModule } from './dsh-module-loader'

export interface ClientBundleRow { plugin: string; platform: string | null; code: string | null; error: string | null }
export type PluginBootStatus = 'idle' | 'running' | 'done'
export interface SlotsBootDebug {
  status: PluginBootStatus
  bundles: number
  applied: string[]
  failed: Array<{ plugin: string; error: string }>
  snapshot: Record<SlotKey, number>
  startedAt?: number
  fetchMs?: number
  adoptMs?: number
  totalMs?: number
}
interface Registration { name: string; scope?: 'session' | 'application'; keepAlive?: boolean; category?: string; settingsTab?: boolean; accessGate?: boolean; key?: string; id?: string; order?: number; locale?: string; label?: string | (() => string) }

const APPLICATION_SCOPE_SLOTS = ['sidebar.pages', 'sidebar.identity', 'application.toolbar', 'legal-research.result.actions']
const READOPT_POLL_INTERVAL_MS = 5_000
const chartRenderer = {
  async render(source: string, id: string) {
    const { renderMermaid } = await import('../components/chat/MermaidDiagram')
    return renderMermaid(source, document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light', id)
  }
}

const injectedPlugins = new Set<string>()
const appliedModuleIds = new Set<string>()
const sessionDisposers: Array<() => void> = []
const bootListeners = new Set<() => void>()
let bootEpoch = 0

export function getPluginBootStatus(): PluginBootStatus {
  if (typeof window === 'undefined') return 'idle'
  return (window as unknown as { __JUSCITE_SLOTS_DEBUG__?: SlotsBootDebug }).__JUSCITE_SLOTS_DEBUG__?.status ?? 'idle'
}

export function subscribePluginBootStatus(listener: () => void): () => void {
  bootListeners.add(listener)
  return () => { bootListeners.delete(listener) }
}

function notifyBootListeners(): void {
  for (const listener of [...bootListeners]) { try { listener() } catch { /* ignore */ } }
}

export function installPdfPreview(load: () => Promise<typeof import('../components/knowledge-base/PdfJsPreview')>): void {
  installModuleLoader({
    'juscite/pdf-preview': React.lazy(async () => ({ default: (await load()).PdfJsPreview })),
    'juscite/knowledge-pdf-preview': React.lazy(async () => ({ default: (await load()).PdfJsPreview })),
    'juscite/docs-pdf-page': { slotKey: 'docs-pdf', category: 'documents' }
  })
}

export function resetClientSession(): void {
  for (let i = sessionDisposers.length - 1; i >= 0; i--) { try { sessionDisposers[i]!() } catch { /* ignore */ } }
  sessionDisposers.length = 0
  clearSessionScope()
}

function debugState(partial: Partial<SlotsBootDebug>): SlotsBootDebug {
  const w = window as unknown as { __JUSCITE_SLOTS_DEBUG__?: SlotsBootDebug }
  const next: SlotsBootDebug = { status: 'idle', bundles: 0, applied: [], failed: [], snapshot: slotsSnapshot(), ...w.__JUSCITE_SLOTS_DEBUG__, ...partial }
  w.__JUSCITE_SLOTS_DEBUG__ = next
  if (Object.keys(partial).length > 0) notifyBootListeners()
  return next
}

function logBootMetrics(settled: SlotsBootDebug): void {
  try {
    console.info('[plugin-client-boot] settled', {
      status: settled.status,
      bundles: settled.bundles,
      applied: settled.applied.length,
      failed: settled.failed.length,
      startedAt: settled.startedAt,
      fetchMs: settled.fetchMs,
      adoptMs: settled.adoptMs,
      totalMs: settled.totalMs
    })
  } catch { /* ignore console failures */ }
}

function buildLocaleFace() {
  const dicts = new Map<string, Record<string, string>>()
  return {
    register: (id: string, dict: Record<string, string>) => { dicts.set(id, dict) },
    bind: (id: string) => (key: string, params?: Record<string, unknown>) => {
      const raw = dicts.get(id)?.[key] ?? key
      return params ? raw.replace(/\{(\w+)\}/g, (m, name) => (name in params ? String(params[name]) : m)) : raw
    }
  }
}

function registerPluginSlot(pluginId: string, decl: Registration, component: SlotComponentFactory, disposers: Array<() => void>, sessionOnly: Array<() => void>): () => void {
  if (!decl || typeof decl.name !== 'string') throw new Error('bridge_bad_slot_registration: register requires a declaration with name')
  if (!(SLOT_KEYS as readonly string[]).includes(decl.name)) throw new Error(`slot_key_undeclared: '${decl.name}' is not host-declared (declared: ${SLOT_KEYS.join(', ')})`)
  if (typeof component !== 'function') throw new Error('bridge_bad_slot_registration: register requires a component factory (props => element)')
  if (decl.scope !== undefined && (decl.scope !== 'session' && decl.scope !== 'application' || (decl.scope === 'application' && !APPLICATION_SCOPE_SLOTS.includes(decl.name)))) {
    throw new Error('bridge_bad_slot_registration: application scope is only available to application pages, sidebar identity, application toolbar and legal-research result actions')
  }
  const normalized: DshSlotDeclaration = {
    name: decl.name, id: typeof decl.id === 'string' && decl.id ? decl.id : pluginId,
    ...(decl.scope !== undefined ? { scope: decl.scope } : {}),
    ...(decl.scope === 'application' && decl.keepAlive === true ? { keepAlive: true } : {}),
    ...(typeof decl.category === 'string' ? { category: decl.category } : {}),
    ...(decl.settingsTab === true ? { settingsTab: true } : {}),
    ...(decl.accessGate === true ? { accessGate: true } : {}),
    ...(decl.key !== undefined ? { key: decl.key } : {}), ...(decl.order !== undefined ? { order: decl.order } : {}),
    ...(decl.locale !== undefined ? { locale: decl.locale } : {}), ...(decl.label !== undefined ? { label: decl.label } : {})
  }
  const remove = registerSlot(decl.name as SlotKey, pluginId, normalized, component)
  disposers.push(remove)
  if (decl.scope !== 'application') sessionOnly.push(remove)
  return remove
}

function buildClientCtx(pluginId: string, disposers: Array<() => void>, sessionOnly: Array<() => void>): Record<string, unknown> {
  return {
    slots: {
      register: (decl: Registration, component: SlotComponentFactory) => registerPluginSlot(pluginId, decl, component, disposers, sessionOnly),
      inject: (_slotName: string, registrar: () => unknown) => registrar(),
      hasPage: (key: unknown) => typeof key === 'string' && key.length > 0 && listFamilyEntries('sidebar.pages').some((e) => e.decl.key === key)
    },
    locale: buildLocaleFace(),
    effect: (fn: () => (() => void) | void, _name?: string, scope: 'session' | 'application' = 'session') => {
      const disposer = fn()
      if (typeof disposer === 'function' && !disposers.includes(disposer)) {
        disposers.push(disposer)
        if (scope !== 'application') sessionOnly.push(disposer)
      }
    },
    inject: (_names: string[], cb: (face: Record<string, unknown>) => void) => cb({}),
    get: (_key: string) => undefined,
    slotsSessionReset: clearSessionScope
  }
}

const loaderRegisteredIds = (): string[] => (window as unknown as { __ModuleLoader__?: { registered: () => string[] } }).__ModuleLoader__?.registered() ?? []
const installCoreModulesIfNeeded = (rows: ClientBundleRow[]): void => {
  if (!rows.some((r) => typeof r.code === 'string' && r.code)) return
  installModuleLoader({ react: React, 'react/jsx-runtime': ReactJsx, 'react-dom': ReactDOM, 'qrcode.react': { QRCodeSVG }, 'juscite/mermaid': chartRenderer })
}

async function injectBundleScript(plugin: string, code: string, force = false): Promise<void> {
  if (!force && injectedPlugins.has(plugin)) return
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  try {
    await new Promise<void>((resolve, reject) => {
      const s = document.createElement('script')
      s.src = url; s.dataset.dshPlugin = plugin; s.onload = () => resolve()
      s.onerror = () => reject(new Error(`blob script load failed for '${plugin}'`))
      document.head.appendChild(s)
    })
    injectedPlugins.add(plugin)
  } finally { URL.revokeObjectURL(url) }
}

async function applyBundleRow(row: ClientBundleRow, applied: string[], failed: Array<{ plugin: string; error: string }>, { forceInject = false } = {}): Promise<void> {
  if (row.error) { failed.push({ plugin: row.plugin, error: row.error }); return }
  if (typeof row.code !== 'string' || !row.code) return
  const disposers: Array<() => void> = [], sessionOnly: Array<() => void> = []
  try {
    const before = loaderRegisteredIds()
    await injectBundleScript(row.plugin, row.code, forceInject)
    const after = loaderRegisteredIds()
    const moduleId = after.find((id) => !before.includes(id)) ?? after.filter((id) => !appliedModuleIds.has(id)).find((id) => id === row.plugin || id.startsWith(`${row.plugin}/`)) ?? row.plugin
    const mod: DshClientModule = materializeModule(moduleId)
    if (typeof mod.apply !== 'function') throw new Error(`bridge_plugin_failed: module '${moduleId}' exports no apply`)
    mod.apply(buildClientCtx(typeof mod.name === 'string' && mod.name ? mod.name : moduleId, disposers, sessionOnly))
    sessionDisposers.push(...sessionOnly); applied.push(moduleId); appliedModuleIds.add(moduleId)
  } catch (err) {
    for (let i = disposers.length - 1; i >= 0; i--) { try { disposers[i]!() } catch { /* ignore */ } }
    failed.push({ plugin: row.plugin, error: String((err as Error)?.message ?? err) })
  }
}

async function adoptClientBundleRows(rows: ClientBundleRow[]) {
  const applied: string[] = [], failed: Array<{ plugin: string; error: string }> = []
  installCoreModulesIfNeeded(rows)
  for (const row of rows) await applyBundleRow(row, applied, failed)
  return { bundles: rows.length, applied, failed }
}

async function fetchFinalBundleRows(deadline: number): Promise<{ rows: ClientBundleRow[]; lastError: string | null; mounting: boolean }> {
  let lastError: string | null = null, mounting = false
  for (let attempt = 0; Date.now() < deadline; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, Math.min(1500, deadline - Date.now())))
    if (Date.now() >= deadline) break
    try {
      const res = await rendererRuntimeClient.runtimeRequest('/v1/dsh/client-bundles')
      if (!res.ok) { lastError = `face answered ${res.status}`; continue }
      const parsed = JSON.parse(res.body) as { phase?: unknown; bundles?: ClientBundleRow[] }
      mounting = parsed?.phase === 'mounting'
      if (mounting) { lastError = null; continue }
      return { rows: Array.isArray(parsed?.bundles) ? parsed.bundles : [], lastError: null, mounting: false }
    } catch (err) { lastError = String((err as Error)?.message ?? err) }
  }
  return { rows: [], lastError, mounting }
}

export async function bootPluginClientBundles(): Promise<SlotsBootDebug> {
  const epoch = ++bootEpoch
  const startedAt = Date.now()
  debugState({ status: 'running', startedAt, fetchMs: undefined, adoptMs: undefined, totalMs: undefined })
  const { rows, lastError, mounting } = await fetchFinalBundleRows(startedAt + 90_000)
  const fetchMs = Math.max(0, Date.now() - startedAt)
  if (lastError !== null || mounting) {
    const error = lastError !== null ? `client-bundles face unreachable: ${lastError}` : 'client-bundles face stayed phase=mounting past the boot budget; no bundles adopted'
    const settled = debugState({ status: 'done', failed: [{ plugin: '<boot>', error }], startedAt, fetchMs, adoptMs: 0, totalMs: Math.max(0, Date.now() - startedAt) })
    logBootMetrics(settled)
    void readoptClientBundlesAfterBootBudget(epoch, startedAt)
    return settled
  }
  const adoptStartedAt = Date.now()
  const adopted = await adoptClientBundleRows(rows)
  const adoptMs = Math.max(0, Date.now() - adoptStartedAt)
  const settled = debugState({ status: 'done', ...adopted, snapshot: slotsSnapshot(), startedAt, fetchMs, adoptMs, totalMs: Math.max(0, Date.now() - startedAt) })
  logBootMetrics(settled)
  installRenderProbe()
  return settled
}

async function readoptClientBundlesAfterBootBudget(epoch: number, startedAt: number): Promise<void> {
  for (;;) {
    await new Promise((r) => setTimeout(r, READOPT_POLL_INTERVAL_MS))
    if (epoch !== bootEpoch) return
    try {
      const res = await rendererRuntimeClient.runtimeRequest('/v1/dsh/client-bundles')
      if (!res.ok) continue
      const parsed = JSON.parse(res.body) as { phase?: unknown; bundles?: ClientBundleRow[] }
      if (parsed?.phase === 'mounting') continue
      const fetchMs = Math.max(0, Date.now() - startedAt)
      const adoptStartedAt = Date.now()
      const adopted = await adoptClientBundleRows(Array.isArray(parsed?.bundles) ? parsed.bundles : [])
      const adoptMs = Math.max(0, Date.now() - adoptStartedAt)
      const settled = debugState({ status: 'done', ...adopted, snapshot: slotsSnapshot(), startedAt, fetchMs, adoptMs, totalMs: Math.max(0, Date.now() - startedAt) })
      logBootMetrics(settled)
      installRenderProbe()
      return
    } catch { /* retry on next poll */ }
  }
}

export async function retryFailedClientPlugins(): Promise<SlotsBootDebug> {
  const w = window as unknown as { __JUSCITE_SLOTS_DEBUG__?: SlotsBootDebug }
  const pending = new Set((w.__JUSCITE_SLOTS_DEBUG__?.failed ?? []).map((r) => r.plugin).filter((n) => n !== '<boot>'))
  if (!pending.size) return debugState({})
  debugState({ status: 'running' })
  const applied: string[] = [], failed: Array<{ plugin: string; error: string }> = []
  try {
    const res = await rendererRuntimeClient.runtimeRequest('/v1/dsh/client-bundles')
    if (!res.ok) throw new Error(`client-bundles face answered ${res.status}`)
    const parsed = JSON.parse(res.body) as { phase?: unknown; bundles?: ClientBundleRow[] }
    if (parsed?.phase === 'mounting') throw new Error('client-bundles face is still mounting; retry later')
    const rows = Array.isArray(parsed?.bundles) ? parsed.bundles : []
    installCoreModulesIfNeeded(rows)
    for (const row of rows) {
      if (!pending.has(row.plugin)) continue
      if (!row.error && (typeof row.code !== 'string' || !row.code)) { failed.push({ plugin: row.plugin, error: `client bundle missing for '${row.plugin}'` }); continue }
      await applyBundleRow(row, applied, failed, { forceInject: true })
    }
  } catch (err) {
    const reason = String((err as Error)?.message ?? err)
    for (const name of pending) failed.push({ plugin: name, error: `client-bundles face unreachable: ${reason}` })
  }
  debugState({ status: 'done', applied: [...(w.__JUSCITE_SLOTS_DEBUG__?.applied ?? []), ...applied], failed, snapshot: slotsSnapshot() })
  return debugState({})
}

function installRenderProbe(): void {
  const w = window as unknown as { __JUSCITE_SLOTS_DEBUG__?: SlotsBootDebug & { renderProbe?: (slot: string, keyedValue?: string, ownerProps?: Record<string, unknown>) => void; unmountProbe?: () => void } }
  const debug = w.__JUSCITE_SLOTS_DEBUG__
  if (!debug) return
  let root: Root | null = null, container: HTMLElement | null = null
  const unmountProbeFn = (): void => { try { root?.unmount() } catch { /* ignore */ }; container?.remove(); root = null; container = null }
  debug.renderProbe = (slot, keyedValue, ownerProps) => {
    unmountProbeFn()
    if (!(SLOT_KEYS as readonly string[]).includes(slot)) return
    container = document.createElement('div'); container.id = 'slot-probe-container'; container.setAttribute('data-slot-probe-container', '')
    document.body.appendChild(container); root = createRoot(container)
    root.render(React.createElement(SlotOutlet, { slot: slot as SlotKey, keyedValue, ownerProps: ownerProps ?? {} }))
  }
  debug.unmountProbe = unmountProbeFn
}
