import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppSettingsV1 } from '@shared/app-settings'
import type { GuiUpdateChannel, GuiUpdateInfo, GuiUpdateProgress, GuiUpdateState } from '@shared/gui-update'
import { guiUpdateFailureMessage } from './settings-utils'

type GuiUpdateViewState = {
  guiUpdateInfo: GuiUpdateInfo | null; checkingGuiUpdate: boolean; downloadingGuiUpdate: boolean
  installingGuiUpdate: boolean; guiUpdateDownloaded: boolean; guiUpdateProgress: GuiUpdateProgress | null; guiUpdateError: string | null
}

const INITIAL_STATE: GuiUpdateViewState = {
  guiUpdateInfo: null, checkingGuiUpdate: false, downloadingGuiUpdate: false, installingGuiUpdate: false,
  guiUpdateDownloaded: false, guiUpdateProgress: null, guiUpdateError: null
}

function reduceGuiUpdateState(prev: GuiUpdateViewState, state: GuiUpdateState | null | undefined): GuiUpdateViewState {
  if (!state || typeof state !== 'object') return prev
  const info = 'info' in state && state.info ? state.info : prev.guiUpdateInfo
  if (state.status === 'checking') return { ...prev, guiUpdateInfo: info, checkingGuiUpdate: true, guiUpdateError: null }
  if (state.status === 'available' || state.status === 'not_available') return { ...prev, guiUpdateInfo: info, checkingGuiUpdate: false, downloadingGuiUpdate: false, installingGuiUpdate: false, guiUpdateProgress: null, guiUpdateDownloaded: Boolean(state.info.downloaded), guiUpdateError: null }
  if (state.status === 'downloading') return { ...prev, guiUpdateInfo: info, checkingGuiUpdate: false, downloadingGuiUpdate: true, installingGuiUpdate: false, guiUpdateProgress: state.progress, guiUpdateError: null }
  if (state.status === 'downloaded') return { ...prev, guiUpdateInfo: info, checkingGuiUpdate: false, downloadingGuiUpdate: false, installingGuiUpdate: false, guiUpdateProgress: null, guiUpdateDownloaded: true, guiUpdateError: null }
  if (state.status === 'installing') return { ...prev, guiUpdateInfo: info, checkingGuiUpdate: false, downloadingGuiUpdate: false, installingGuiUpdate: true, guiUpdateProgress: null, guiUpdateError: null }
  if (state.status === 'error') return { ...prev, guiUpdateInfo: info, checkingGuiUpdate: false, downloadingGuiUpdate: false, installingGuiUpdate: false, guiUpdateProgress: null, guiUpdateError: state.message }
  return { ...prev, guiUpdateInfo: info }
}

export function useSettingsGuiUpdate({ category, channel, form, t }: {
  category: 'general' | 'write' | 'model' | 'agents' | 'memory' | 'shortcuts' | 'claw' | 'guiUpdate'
  channel: GuiUpdateChannel | undefined; form: AppSettingsV1 | null; t: (key: string, values?: Record<string, unknown>) => string
}) {
  const [state, setState] = useState<GuiUpdateViewState>(INITIAL_STATE)
  const checkedChannel = useRef<GuiUpdateChannel | null>(null)
  const patch = useCallback((p: Partial<GuiUpdateViewState>) => setState((cur) => ({ ...cur, ...p })), [])
  const applyState = useCallback((s: GuiUpdateState) => setState((cur) => reduceGuiUpdateState(cur, s)), [])
  const resetGuiUpdateState = useCallback(() => patch({ guiUpdateInfo: null, guiUpdateError: null, guiUpdateDownloaded: false, guiUpdateProgress: null }), [patch])

  const checkGuiUpdate = useCallback(async (): Promise<void> => {
    if (typeof window.dsGui?.checkGuiUpdate !== 'function') return
    patch({ checkingGuiUpdate: true, guiUpdateError: null })
    try {
      const info = await window.dsGui.checkGuiUpdate(channel)
      patch({ guiUpdateInfo: info, guiUpdateError: !info.ok && info.code !== 'not_configured' ? guiUpdateFailureMessage(info, t) : null })
    } catch (e) { patch({ guiUpdateError: e instanceof Error ? e.message : String(e) }) }
    finally { patch({ checkingGuiUpdate: false }) }
  }, [channel, patch, t])

  const downloadGuiUpdate = async (): Promise<void> => {
    if (typeof window.dsGui?.downloadGuiUpdate !== 'function') return
    patch({ downloadingGuiUpdate: true, guiUpdateProgress: null, guiUpdateError: null })
    try {
      const r = await window.dsGui.downloadGuiUpdate(form?.guiUpdate?.channel)
      patch(r.ok ? { guiUpdateDownloaded: true } : { guiUpdateError: r.message })
    } catch (e) { patch({ guiUpdateError: e instanceof Error ? e.message : String(e) }) }
    finally { patch({ downloadingGuiUpdate: false }) }
  }

  const installGuiUpdate = async (): Promise<void> => {
    if (typeof window.dsGui?.installGuiUpdate !== 'function') return
    patch({ installingGuiUpdate: true, guiUpdateError: null })
    try { const r = await window.dsGui.installGuiUpdate(); if (!r.ok) patch({ guiUpdateError: r.message, installingGuiUpdate: false }) }
    catch (e) { patch({ guiUpdateError: e instanceof Error ? e.message : String(e), installingGuiUpdate: false }) }
  }

  useEffect(() => {
    if (typeof window.dsGui?.onGuiUpdateState !== 'function') return
    const unsub = window.dsGui.onGuiUpdateState(applyState)
    if (typeof window.dsGui?.getGuiUpdateState === 'function') void window.dsGui.getGuiUpdateState().then(applyState).catch(() => undefined)
    return unsub
  }, [applyState])

  useEffect(() => {
    if (!form || category !== 'general' || checkedChannel.current === (channel ?? null)) return
    checkedChannel.current = channel ?? null
    void checkGuiUpdate()
  }, [category, checkGuiUpdate, channel, form])

  return { ...state, checkGuiUpdate, downloadGuiUpdate, installGuiUpdate, resetGuiUpdateState }
}
