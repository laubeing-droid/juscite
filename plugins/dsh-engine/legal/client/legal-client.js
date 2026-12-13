/* @juscite/dsh-legal client source entry (公共准备 PREP-01, DSH-CLIENT-INSTALL-01).
 * One ESM source built by packaging/scripts/build-dsh-client.mjs into client/index.js;
 * the generated artifact is never edited by hand. LawLibraryView is the extracted
 * original (./law-library-view.js) with host react / react/jsx-runtime external.
 *
 * 装配骨架追加规则（P05-W61 起）：后续包（P05-W05/W60/W62/W63 等）只以
 * 「新增页签区域函数 + 在下方 apply 内追加一行 slot 登记」的方式追加，
 * 不改装配骨架本身（不换 factory 形状、不动既有 import/register、不重写本文件）。
 * 法律页 CSS 由视图 import './law-library.css'，构建器内联为同一 style 块并经
 * ctx.effect 注册、随插件卸载清理。 */
import React from 'react'
import { LawLibraryView } from './law-library-view.js'
import { ResearchLibraryView } from './research-library.js'
import { createLawApi } from './law-api.js'
import { CaseMapHub, CaseComparisonRegion } from './case-map.tsx'
import { claimDailyToken, openSourceConsole, sourceProfiles } from './pkulaw-claim.js'
import { getAutoClaimState, setAutoClaimEnabled, startAutoClaim } from './pkulaw-auto-claim.js'

const h = React.createElement

const runtimeRequest = (...args) => (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(...args)

const nativeWindowCommand = command => window.dsGui.nativeWindowCommand(command)

const sourceStatus = {
  already: '今日已领取', claimed: '领取成功，已确认今日领取', needs_login: '请先在北大法宝控制台登录',
  blocked: '站点需要验证或拒绝了操作，已停止', page_changed: '领取页变化，已停止',
  unknown: '今日领取结果未确认，将只复查状态', failed: '领取检查失败，已停止',
  settings_failed: '自动领取设置未保存', read_failed: '无法读取自动领取设置',
}

function createSourceConsole() {
  let snapshot = { state: null, status: '', saving: false }
  const listeners = new Set()
  let stop
  let mounted = false
  const read = () => getAutoClaimState(runtimeRequest)
  const publish = update => {
    if (!mounted) return
    snapshot = { ...snapshot, ...update }
    for (const listener of listeners) listener()
  }
  const schedule = () => {
    stop?.()
    stop = snapshot.state?.enabled && startAutoClaim({
      read, claim: (signal, statusOnly) => claimDailyToken(nativeWindowCommand, signal, globalThis, statusOnly),
      report: (status, state) => publish(state ? { status, state } : { status }),
    }) || undefined
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    mount() {
      mounted = true
      let disposed = false
      void read().then(state => {
        if (disposed) return
        publish({ state })
        schedule()
      }).catch(() => { if (!disposed) publish({ status: 'read_failed' }) })
      return () => {
        disposed = true
        mounted = false
        stop?.()
      }
    },
    async toggle() {
      if (!snapshot.state || snapshot.saving) return
      const enabled = !snapshot.state.enabled
      if (!enabled) stop?.()
      publish({ saving: true, status: '' })
      try {
        const state = await setAutoClaimEnabled(runtimeRequest, enabled)
        publish({ state, saving: false })
        if (mounted) schedule()
      } catch {
        publish({ saving: false, status: 'settings_failed' })
      }
    },
  }
}

function SourceConsoleToolbar({ sourceConsole }) {
  const { state, status, saving } = React.useSyncExternalStore(sourceConsole.subscribe, sourceConsole.getSnapshot)
  const opening = React.useRef(null)
  const [pending, setPending] = React.useState(null)
  const [openError, setOpenError] = React.useState(false)
  React.useEffect(() => () => {
    const current = opening.current
    opening.current = null
    current?.abort()
  }, [])
  const open = async source => {
    if (opening.current) return
    const controller = new AbortController()
    opening.current = controller
    setPending(source)
    setOpenError(false)
    try {
      await openSourceConsole(nativeWindowCommand, source, controller.signal)
    } catch {
      if (!controller.signal.aborted) setOpenError(true)
    } finally {
      if (opening.current === controller) {
        opening.current = null
        setPending(null)
      }
    }
  }
  const buttonStyle = 'rounded-md border border-ds-border px-2 py-1 text-ds-ink hover:bg-ds-hover disabled:opacity-60'
  return h('section', { 'aria-label': '法源控制台', className: 'shrink-0 border-b border-ds-border px-4 py-3 text-sm' },
    h('div', { className: 'mb-2 font-medium' }, '法源控制台'),
    h('div', { className: 'flex flex-wrap items-center gap-2' },
      ...Object.entries(sourceProfiles).map(([source, name]) => h('button', {
        key: source, type: 'button', disabled: pending !== null, className: buttonStyle, onClick: () => void open(source),
      }, name)),
      pending && h('button', { type: 'button', className: buttonStyle, onClick: () => opening.current?.abort() }, '取消打开')),
    h('label', { className: 'mt-2 inline-flex items-center gap-2' },
      h('input', { type: 'checkbox', checked: state?.enabled === true, disabled: !state || saving, onChange: () => void sourceConsole.toggle() }),
      '北大法宝每日自动领取积分（法律法规页打开期间）'),
    h('p', { role: 'status', className: 'mt-1 text-ds-muted' },
      openError ? '控制台打开失败，请重试' : sourceStatus[status] ?? (state?.lastClaimDate ? '上次确认领取 ' + state.lastClaimDate : '')))
}

function SourceConsolePage(props) {
  const sourceConsole = React.useMemo(createSourceConsole, [])
  React.useEffect(() => sourceConsole.mount(), [sourceConsole])
  return h('div', { className: 'flex h-full min-h-0 flex-col overflow-auto' },
    h(SourceConsoleToolbar, { sourceConsole }), h(LawLibraryView, props))
}

const plugin = {
  name: 'juscite-legal-client',
  inject: ['slots'],
  apply(ctx) {
    const lawApi = createLawApi(runtimeRequest)
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-library', id: 'legal-library', scope: 'application', category: 'knowledge', label: '法律法规', order: 25 }, props => h(SourceConsolePage, { ...props, lawApi }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-research', id: 'legal-research', scope: 'application', category: 'knowledge', label: '法规核验', order: 26 }, props => h(ResearchLibraryView, { ...props, lawApi }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-case-map', id: 'legal-case-map', scope: 'application', category: 'knowledge', label: '案例地图', order: 27 }, props => h(CaseMapHub, { ...props, lawApi }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-case-comparison', id: 'legal-case-comparison', scope: 'application', category: 'knowledge', label: '比较矩阵', order: 28 }, props => h(CaseComparisonRegion, { ...props, lawApi }))
  },
}

export default plugin
