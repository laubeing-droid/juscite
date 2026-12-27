/**
 * DSH 插件 client 半端 boot（批4-01 issue #4 项 1）。
 *
 * 链路：GET /v1/dsh/client-bundles（壳 IPC 代理 → runtime 读插件
 * exports["./client"] 文件）→ blob script 物化（bundle 自注册
 * window.__ModuleLoader__.load）→ materialize → 组装 client ctx
 * {slots, locale, effect, inject, get} → apply。单插件失败具名入
 * window.__JUSCITE_SLOTS_DEBUG__，不拦其余（§2.2 同构）。
 * 生命周期（PIT #84）：slot 移除句柄与 effect disposer 按插件收集——apply
 * 失败逆序回滚本插件已创建资源；成功后仅 session slot 与默认 effect 句柄
 * 上交会话域，thread 切换保留 application slot。
 *
 * ctx.slots 两段式与生态形状逐位一致（dsh-context@0.86.0 实录）：
 *   ctx.slots.inject(key, () => ctx.slots.register({name, id, order, ...}, factory))
 * 组件工厂收宿主 owner props；组件拿不到 ctx（§7.2）。
 *
 * 信任模型与 DSH 同构（notes-plugin-ui.md §6）：client bundle 与宿主同页
 * 同权，边界在安装审批——清单（<dataDir>/dsh-plugins/plugins.json）由业主
 * 侧受控；CSP script-src 因此放行 blob:（index.html，具名变更）。
 * inject 白名单：仅 'slots'/'locale' 有真身；其余服务键 = 空脸（生态插件
 * 惯例自守卫，dsh-context 对 configForms/sessions 的 undefined 分支实证）。
 */
import * as React from 'react'
import * as ReactDOM from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import * as ReactJsx from 'react/jsx-runtime'
import { QRCodeSVG } from 'qrcode.react'
import { rendererRuntimeClient } from '../agent/runtime-client'
import { SlotOutlet } from './SlotOutlet'
import {
  SLOT_KEYS,
  clearSessionScope,
  listFamilyEntries,
  registerSlot,
  slotsSnapshot,
  type DshSlotDeclaration,
  type SlotComponentFactory,
  type SlotKey
} from './slot-registry'
import { installModuleLoader, materializeModule, type DshClientModule } from './dsh-module-loader'

export interface ClientBundleRow {
  plugin: string
  platform: string | null
  code: string | null
  error: string | null
}

export interface SlotsBootDebug {
  status: 'idle' | 'running' | 'done'
  bundles: number
  applied: string[]
  failed: Array<{ plugin: string; error: string }>
  snapshot: Record<SlotKey, number>
}

const chartRenderer = {
  async render(source: string, id: string) {
    const { renderMermaid } = await import('../components/chat/MermaidDiagram')
    return renderMermaid(source, document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light', id)
  }
}

const injectedPlugins = new Set<string>()
export function installPdfPreview(load: () => Promise<typeof import('../components/knowledge-base/PdfJsPreview')>): void {
  installModuleLoader({
    'juscite/pdf-preview': React.lazy(async () => ({ default: (await load()).PdfJsPreview })),
    'juscite/knowledge-pdf-preview': React.lazy(async () => ({ default: (await load()).PdfJsPreview })),
    'juscite/docs-pdf-page': { slotKey: 'docs-pdf', category: 'documents' }
  })
}

/** 成功插件的会话生命周期句柄（session slot 移除 + 默认 effect disposer；逆序消费
 * ——PIT #84：原实现 effect 清理函数只收集从不执行、slot 移除句柄不收集，
 * 失败插件的页面/动作与定时器等 effect 残留）。 */
const sessionDisposers: Array<() => void> = []

/** 会话域卸载（AppShell thread 切换调用）：effect/slot 句柄逆序清理 + slot
 * 会话域注册清空。单个 disposer 异常不拦卸载（与宿主 disposer 语义同构）。 */
export function resetClientSession(): void {
  for (let i = sessionDisposers.length - 1; i >= 0; i--) {
    try {
      sessionDisposers[i]!()
    } catch {
      // 单个 disposer 异常不拦会话卸载
    }
  }
  sessionDisposers.length = 0
  clearSessionScope()
}

function debugState(partial: Partial<SlotsBootDebug>): SlotsBootDebug {
  const w = window as unknown as { __JUSCITE_SLOTS_DEBUG__?: SlotsBootDebug }
  const prev = w.__JUSCITE_SLOTS_DEBUG__
  const next: SlotsBootDebug = {
    status: 'idle',
    bundles: 0,
    applied: [],
    failed: [],
    snapshot: slotsSnapshot(),
    ...prev,
    ...partial
  }
  w.__JUSCITE_SLOTS_DEBUG__ = next
  return next
}

/** locale 最小面：register(id, dict) + bind(id) → t（{x} 插值）。 */
function buildLocaleFace(): {
  register: (id: string, dict: Record<string, string>) => void
  bind: (id: string) => (key: string, params?: Record<string, unknown>) => string
} {
  const dicts = new Map<string, Record<string, string>>()
  return {
    register: (id, dict) => {
      dicts.set(id, dict)
    },
    bind: (id) => (key, params) => {
      const raw = dicts.get(id)?.[key] ?? key
      if (!params) return raw
      return raw.replace(/\{(\w+)\}/g, (m, name) => (name in params ? String(params[name]) : m))
    }
  }
}

interface Registration {
  name: string
  scope?: 'session' | 'application'
  keepAlive?: boolean
  category?: string
  settingsTab?: boolean
  accessGate?: boolean
  key?: string
  id?: string
  order?: number
  locale?: string
  label?: string | (() => string)
}

/** 组装 client ctx（inject 白名单外 = 空脸；get = undefined，生态插件自守卫）。 */
function buildClientCtx(pluginId: string, disposers: Array<() => void>, pluginSessionDisposers: Array<() => void>): Record<string, unknown> {
  const locale = buildLocaleFace()
  return {
    slots: {
      register: (decl: Registration, component: SlotComponentFactory) => {
        if (!decl || typeof decl.name !== 'string') {
          throw new Error('bridge_bad_slot_registration: register requires a declaration with name')
        }
        if (!(SLOT_KEYS as readonly string[]).includes(decl.name)) {
          throw new Error(`slot_key_undeclared: '${decl.name}' is not host-declared (declared: ${SLOT_KEYS.join(', ')})`)
        }
        if (typeof component !== 'function') {
          throw new Error('bridge_bad_slot_registration: register requires a component factory (props => element)')
        }
        if (decl.scope !== undefined && (decl.scope !== 'session' && decl.scope !== 'application'
          // P02-W58：只准入同名新族 legal-research.result.actions（application scope 白名单 +1）。
          || decl.scope === 'application' && !['sidebar.pages', 'sidebar.identity', 'application.toolbar', 'legal-research.result.actions'].includes(decl.name))) {
          throw new Error('bridge_bad_slot_registration: application scope is only available to application pages, sidebar identity, application toolbar and legal-research result actions')
        }
        const normalized: DshSlotDeclaration = {
          name: decl.name,
          ...(decl.scope !== undefined ? { scope: decl.scope } : {}),
          ...(decl.scope === 'application' && decl.keepAlive === true ? { keepAlive: true } : {}),
          ...(typeof decl.category === 'string' ? { category: decl.category } : {}),
          ...(decl.settingsTab === true ? { settingsTab: true } : {}),
          ...(decl.accessGate === true ? { accessGate: true } : {}),
          id: typeof decl.id === 'string' && decl.id ? decl.id : pluginId,
          ...(decl.key !== undefined ? { key: decl.key } : {}),
          ...(decl.order !== undefined ? { order: decl.order } : {}),
          ...(decl.locale !== undefined ? { locale: decl.locale } : {}),
          ...(decl.label !== undefined ? { label: decl.label } : {})
        }
        const remove = registerSlot(decl.name as SlotKey, pluginId, normalized, component)
        // PIT #84：slot 移除句柄自动入生命周期句柄集（原实现只交插件自持、
        // 失败回滚找不到它，已注册 slot 在失败后仍可见）。
        disposers.push(remove)
        if (decl.scope !== 'application') pluginSessionDisposers.push(remove)
        return remove
      },
      inject: (_slotName: string, registrar: () => unknown) => registrar(),
      // P13-W21：只读页面注册查询（按真实 sidebar.pages 注册表判断入口是否启用，不暴露写面）。
      hasPage: (key: unknown) => typeof key === 'string' && key.length > 0
        && listFamilyEntries('sidebar.pages').some((entry) => entry.decl.key === key)
    },
    locale,
    // Application styles/listeners opt into the same lifetime as application slots.
    effect: (fn: () => (() => void) | void, _name?: string, scope: 'session' | 'application' = 'session') => {
      const disposer = fn()
      // register already classified a returned slot remover. Do not reclassify
      // application slots when a client uses effect(() => slots.register(...)).
      if (typeof disposer === 'function' && !disposers.includes(disposer)) {
        disposers.push(disposer)
        if (scope !== 'application') pluginSessionDisposers.push(disposer)
      }
    },
    inject: (_names: string[], cb: (face: Record<string, unknown>) => void) => {
      cb({})
    },
    get: (_key: string) => undefined,
    /** 会话域卸载柄（thread 切换由壳调用；插件一般不直接触）。 */
    slotsSessionReset: clearSessionScope
  }
}

function loaderRegisteredIds(): string[] {
  const w = window as unknown as { __ModuleLoader__?: { registered: () => string[] } }
  return w.__ModuleLoader__?.registered() ?? []
}

/** P13-W157：已应用模块 id 账（boot 首启与失败重试共用）——重试「脚本已注入但
 * apply 失败」的插件时不再出现注册差集，按「已注册、未应用、插件名前缀」定位工厂。 */
const appliedModuleIds = new Set<string>()

/** 单行物化+应用（bootPluginClientBundles 与 retryFailedClientPlugins 共用；
 * PIT #84 失败逆序回滚语义逐字保留）。forceInject=true 时重注入（重试 apply
 * 失败插件必须换新 factory，旧脚本里抛错的 apply 不能被物化第二次）。 */
async function applyBundleRow(row: ClientBundleRow, applied: string[], failed: Array<{ plugin: string; error: string }>, { forceInject = false } = {}): Promise<void> {
  if (row.error) {
    failed.push({ plugin: row.plugin, error: row.error })
    return
  }
  if (typeof row.code !== 'string' || !row.code) return
  // PIT #84：按插件独立生命周期句柄——apply 失败逆序清理已创建资源
  // （全部 slot 移除 + effect disposer），成功仅上交会话域句柄。
  const pluginDisposers: Array<() => void> = []
  const pluginSessionDisposers: Array<() => void> = []
  try {
    const before = loaderRegisteredIds()
    await injectBundleScript(row.plugin, row.code, forceInject)
    const after = loaderRegisteredIds()
    const moduleId =
      after.find((id) => !before.includes(id))
      ?? after.filter((id) => !appliedModuleIds.has(id)).find((id) => id === row.plugin || id.startsWith(`${row.plugin}/`))
      ?? row.plugin
    const mod: DshClientModule = materializeModule(moduleId)
    if (typeof mod.apply !== 'function') {
      throw new Error(`bridge_plugin_failed: module '${moduleId}' exports no apply`)
    }
    const pluginId = typeof mod.name === 'string' && mod.name ? mod.name : moduleId
    mod.apply(buildClientCtx(pluginId, pluginDisposers, pluginSessionDisposers))
    sessionDisposers.push(...pluginSessionDisposers)
    applied.push(moduleId)
    appliedModuleIds.add(moduleId)
  } catch (err) {
    for (let i = pluginDisposers.length - 1; i >= 0; i--) {
      try {
        pluginDisposers[i]!()
      } catch {
        // 单个清理异常不拦失败记账（failed 名单照记，故障状态与实际已激活能力一致）
      }
    }
    failed.push({ plugin: row.plugin, error: String((err as Error)?.message ?? err) })
  }
}

async function injectBundleScript(plugin: string, code: string, force = false): Promise<void> {
  if (!force && injectedPlugins.has(plugin)) return
  const blob = new Blob([code], { type: 'text/javascript' })
  const url = URL.createObjectURL(blob)
  try {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script')
      script.src = url
      script.dataset.dshPlugin = plugin
      script.onload = () => resolve()
      script.onerror = () => reject(new Error(`blob script load failed for '${plugin}'`))
      document.head.appendChild(script)
    })
    injectedPlugins.add(plugin)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** 采纳一个 phase=final 快照（boot 主路径与 #211 再采纳链共用）：装模块 loader、
 * 逐行 applyBundleRow（失败具名记账不拦其余），返回 debug 增量。 */
async function adoptClientBundleRows(rows: ClientBundleRow[]): Promise<{
  bundles: number
  applied: string[]
  failed: Array<{ plugin: string; error: string }>
}> {
  const applied: string[] = []
  const failed: Array<{ plugin: string; error: string }> = []
  const withCode = rows.filter((r) => typeof r.code === 'string' && r.code)
  if (withCode.length > 0) {
    installModuleLoader({
      react: React,
      'react/jsx-runtime': ReactJsx,
      'react-dom': ReactDOM,
      'qrcode.react': { QRCodeSVG },
      'juscite/mermaid': chartRenderer
    })
  }
  for (const row of rows) {
    await applyBundleRow(row, applied, failed)
  }
  return { bundles: rows.length, applied, failed }
}

/** boot 入口（AppShell mount 一次性调用；重复调用幂等——新调用递增再采纳链代次，
 * 旧链自止，见 readoptClientBundlesAfterBootBudget）。 */
export async function bootPluginClientBundles(): Promise<SlotsBootDebug> {
  const epoch = ++bootEpoch
  debugState({ status: 'running' })
  let rows: ClientBundleRow[] = []
  // runtime 冷启动竞争：壳渲染端先于 runtime 监听就绪是常态（spawn+装配秒级），
  // 整池沿既有 bundled-mount 验收等待90s：知识库自身允许60s起服，前序包
  // 还须串行完成。不能在约18s停止采纳合法的迟到目录；超窗仍具名、不拦壳。
  // #165 S1 就绪语义：face 响应带 phase——'mounting'=清单装配仍在进行，空/部分
  // 集只是中间快照，继续等（不采纳）；'final'=终结（挂载完成或装配失败，空集
  // 也是终结）才采纳。旧形状无 phase（如探针 stub）按 'final' 兼容。
  let lastError: string | null = null
  let mounting = false
  const deadline = Date.now() + 90_000
  for (let attempt = 0; Date.now() < deadline; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, Math.min(1500, deadline - Date.now())))
    if (Date.now() >= deadline) break
    try {
      const result = await rendererRuntimeClient.runtimeRequest('/v1/dsh/client-bundles')
      if (result.ok) {
        const parsed: unknown = JSON.parse(result.body)
        mounting = (parsed as { phase?: unknown })?.phase === 'mounting'
        if (mounting) {
          lastError = null
          continue
        }
        rows = Array.isArray((parsed as { bundles?: ClientBundleRow[] })?.bundles)
          ? (parsed as { bundles: ClientBundleRow[] }).bundles
          : []
        lastError = null
        break
      }
      lastError = `face answered ${result.status}`
    } catch (err) {
      lastError = String((err as Error)?.message ?? err)
    }
  }
  if (lastError !== null) {
    debugState({
      status: 'done',
      failed: [{ plugin: '<boot>', error: `client-bundles face unreachable: ${lastError}` }]
    })
    // #211：放弃 ≠ 终局——武装后台再采纳链（含 watchdog 重启窗口后挂载完成面）。
    void readoptClientBundlesAfterBootBudget(epoch)
    return debugState({})
  }
  // #165 S1：整个 boot 预算耗尽 face 仍报挂载中——如实记账（零采纳），绝不
  // 冒充「空集终结」；已成功的其它插件不受影响（此刻本插件也没有可挂载面）。
  // #211：具名放弃行保留，后台再采纳链在挂载完成后照常采纳（入口随之出现）。
  if (mounting) {
    debugState({
      status: 'done',
      failed: [{ plugin: '<boot>', error: 'client-bundles face stayed phase=mounting past the boot budget; no bundles adopted' }]
    })
    void readoptClientBundlesAfterBootBudget(epoch)
    return debugState({})
  }

  debugState({ status: 'done', ...(await adoptClientBundleRows(rows)), snapshot: slotsSnapshot() })
  installRenderProbe()
  return debugState({})
}

/** #211 再采纳链代次：boot 入口递增；链持旧代次即自止（新 boot 调用取代旧链，
 * 防双链并发对同批行重复 apply）。watchdog 重启 runtime 不产生新 boot 调用，
 * 链存活直至首个 phase=final 快照被采纳。 */
let bootEpoch = 0

const READOPT_POLL_INTERVAL_MS = 5_000

/** #211 防复发：整池预算耗尽（phase=mounting 超窗 / face 不可达）不再一次性放弃
 * 到底——放弃行照旧具名记账（有界诊断窗语义不变），本链低频轮询，face 回答首个
 * phase=final 快照即照常采纳整池并替换 debug 面（放弃行清除、侧栏入口出现）：
 * 插件页入口可达性不再依赖挂载时长竞态（host 串行挂载 45~155s 波动、watchdog
 * 重启重置挂载链均不再吃掉入口）。face 不可达（watchdog 重启窗口）与
 * phase=mounting 都继续等；链只在首个 final 快照采纳一次即返回（已应用插件重
 * apply 会重复登记 slot，故链单飞且不循环采纳）。 */
async function readoptClientBundlesAfterBootBudget(epoch: number): Promise<void> {
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, READOPT_POLL_INTERVAL_MS))
    if (epoch !== bootEpoch) return
    try {
      const result = await rendererRuntimeClient.runtimeRequest('/v1/dsh/client-bundles')
      if (!result.ok) continue
      const parsed: unknown = JSON.parse(result.body)
      if ((parsed as { phase?: unknown })?.phase === 'mounting') continue
      const rows: ClientBundleRow[] = Array.isArray((parsed as { bundles?: ClientBundleRow[] })?.bundles)
        ? (parsed as { bundles: ClientBundleRow[] }).bundles
        : []
      debugState({ status: 'done', ...(await adoptClientBundleRows(rows)), snapshot: slotsSnapshot() })
      installRenderProbe()
      return
    } catch {
      // face 不可达（watchdog 重启窗口）或答非 JSON：链继续等，不终局
    }
  }
}

/** P13-W157：失败插件重载（Workbench 占位块「重载插件」按钮调用）——沿现 boot 链
 * 只重跑 __JUSCITE_SLOTS_DEBUG__.failed 里具名的插件行；已成功插件不再物化
 * （materializeModule 对已注册 factory 重跑会二次 apply、重复登记 slot，且差集
 * 回退 row.plugin 会以 bridge_unknown_module 误记账）。单插件失败不阻其他插件；
 * 行已消失（插件被卸载）的失败名如实清空。返回与 boot 同形的 debug 快照。 */
export async function retryFailedClientPlugins(): Promise<SlotsBootDebug> {
  const w = window as unknown as { __JUSCITE_SLOTS_DEBUG__?: SlotsBootDebug }
  const pending = new Set<string>(
    (w.__JUSCITE_SLOTS_DEBUG__?.failed ?? []).map((row) => row.plugin).filter((name) => name !== '<boot>')
  )
  if (pending.size === 0) return debugState({})
  debugState({ status: 'running' })
  const applied: string[] = []
  const failed: Array<{ plugin: string; error: string }> = []
  try {
    const result = await rendererRuntimeClient.runtimeRequest('/v1/dsh/client-bundles')
    if (!result.ok) throw new Error(`client-bundles face answered ${result.status}`)
    const parsed: unknown = JSON.parse(result.body)
    if ((parsed as { phase?: unknown })?.phase === 'mounting') {
      throw new Error('client-bundles face is still mounting; retry later')
    }
    const rows: ClientBundleRow[] = Array.isArray((parsed as { bundles?: ClientBundleRow[] })?.bundles)
      ? (parsed as { bundles: ClientBundleRow[] }).bundles
      : []
    const withCode = rows.filter((row) => typeof row.code === 'string' && row.code)
    if (withCode.length > 0) {
      installModuleLoader({
        react: React,
        'react/jsx-runtime': ReactJsx,
        'react-dom': ReactDOM,
        'qrcode.react': { QRCodeSVG },
        'juscite/mermaid': chartRenderer
      })
    }
    for (const row of rows) {
      if (!pending.has(row.plugin)) continue
      // 重试面：行仍在但无 code 无 error（runtime 未给 bundle）——具名记账，不静默消失。
      if (!row.error && (typeof row.code !== 'string' || !row.code)) {
        failed.push({ plugin: row.plugin, error: `client bundle missing for '${row.plugin}'` })
        continue
      }
      await applyBundleRow(row, applied, failed, { forceInject: true })
    }
  } catch (err) {
    const reason = String((err as Error)?.message ?? err)
    for (const name of pending) failed.push({ plugin: name, error: `client-bundles face unreachable: ${reason}` })
  }
  const previouslyApplied = w.__JUSCITE_SLOTS_DEBUG__?.applied ?? []
  debugState({
    status: 'done',
    applied: [...previouslyApplied, ...applied],
    failed,
    snapshot: slotsSnapshot()
  })
  return debugState({})
}

/**
 * 逐族渲染探针柄（批4-01 探针专用诊断面，非产品功能）：把真实 SlotOutlet
 * 挂进临时容器，供 probe-b4-ui-slots 对「需要会话内事件才有宿主载体」的族
 * （tool.call.toolview / approval.detail）做真实 DOM 断言；不碰任何线程状态。
 */
function installRenderProbe(): void {
  const w = window as unknown as {
    __JUSCITE_SLOTS_DEBUG__?: SlotsBootDebug & {
      renderProbe?: (slot: string, keyedValue?: string, ownerProps?: Record<string, unknown>) => void
      unmountProbe?: () => void
    }
  }
  const debug = w.__JUSCITE_SLOTS_DEBUG__
  if (!debug) return
  let root: Root | null = null
  let container: HTMLElement | null = null
  debug.renderProbe = (slot, keyedValue, ownerProps) => {
    unmountProbeFn()
    if (!(SLOT_KEYS as readonly string[]).includes(slot)) return
    container = document.createElement('div')
    container.id = 'slot-probe-container'
    container.setAttribute('data-slot-probe-container', '')
    document.body.appendChild(container)
    root = createRoot(container)
    root.render(
      React.createElement(SlotOutlet, {
        slot: slot as SlotKey,
        keyedValue,
        ownerProps: ownerProps ?? {}
      })
    )
  }
  const unmountProbeFn = (): void => {
    try {
      root?.unmount()
    } catch {
      // 探针容器清理幂等
    }
    container?.remove()
    root = null
    container = null
  }
  debug.unmountProbe = unmountProbeFn
}
