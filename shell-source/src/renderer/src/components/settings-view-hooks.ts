import { useCallback, useEffect, useMemo, useState, type MutableRefObject, type SetStateAction } from 'react'
import type { AppSettingsV1 } from '@shared/app-settings'
import { rendererRuntimeClient } from '../agent/runtime-client'
import { ensureStepUp } from '../agent/runtime-request'
import { getProvider } from '../agent/registry'
import type { CoreMemoryRecordJson, CoreRuntimeInfoJson, CoreRuntimeToolDiagnosticsJson } from '../agent/juscite-contract'
import { formatWorkspacePickerError } from '../lib/format-workspace-picker-error'
import { joinFsPath, loadPreferredSkillRootId, savePreferredSkillRootId, type SkillRootId } from '../lib/skill-root-preference'
import { normalizeWorkspaceRoot } from '../lib/workspace-path'
import { loadJusciteDiagnostics } from '../lib/load-juscite-diagnostics'
import { coerceRendererSettings, DEFAULT_WORKSPACE_ROOT } from './settings-utils'
import type { InlineNotice } from './settings-controls'
import type { SettingsCategory } from './settings-view-chrome'

type Translate = (key: string, options?: Record<string, unknown>) => string

export type SkillRootOption = { id: SkillRootId; label: string; path: string; available: boolean }

export function useSettingsSkillRoots(formWorkspaceRoot: string | undefined, tCommon: Translate, t: Translate) {
  const [skillRootId, setSkillRootId] = useState<SkillRootId>(() => loadPreferredSkillRootId())
  const [skillNotice, setSkillNotice] = useState<InlineNotice | null>(null)
  const skillRootOptions = useMemo<SkillRootOption[]>(() => {
    const root = normalizeWorkspaceRoot(formWorkspaceRoot)
    const hasWs = !!root
    return [
      { id: 'workspace-agents', label: tCommon('pluginSkillRootWorkspaceAgents'), path: root ? joinFsPath(root, '.agents/skills') : '', available: hasWs },
      { id: 'workspace-skills', label: tCommon('pluginSkillRootWorkspaceSkills'), path: root ? joinFsPath(root, 'skills') : '', available: hasWs },
      { id: 'global-agents', label: tCommon('pluginSkillRootGlobalAgents'), path: '~/.agents/skills', available: true },
      { id: 'global-deepseek', label: tCommon('pluginSkillRootGlobalDeepseek'), path: '~/.juscite/skills', available: true }
    ]
  }, [formWorkspaceRoot, tCommon])
  const selectedSkillRoot = skillRootOptions.find((o) => o.id === skillRootId && o.available) ?? skillRootOptions.find((o) => o.available)

  useEffect(() => {
    if (skillRootOptions.some((o) => o.id === skillRootId && o.available)) { savePreferredSkillRootId(skillRootId); return }
    const fallback = skillRootOptions.find((o) => o.available)
    if (fallback && fallback.id !== skillRootId) setSkillRootId(fallback.id)
  }, [skillRootId, skillRootOptions])

  const openSkillRoot = async (): Promise<void> => {
    if (!selectedSkillRoot?.path || !selectedSkillRoot.available) { setSkillNotice({ tone: 'error', message: t('skillsRootUnavailable') }); return }
    if (typeof window.dsGui?.openSkillRoot !== 'function') return
    setSkillNotice(null)
    const result = await window.dsGui.openSkillRoot(selectedSkillRoot.path)
    if (!result.ok) setSkillNotice({ tone: 'error', message: result.message ?? t('applyFailed') })
  }
  return { skillRootId, setSkillRootId, skillNotice, skillRootOptions, selectedSkillRoot, openSkillRoot }
}

export function useSettingsDiagnostics(formWorkspaceRoot: string | undefined, category: SettingsCategory) {
  const [runtimeInfo, setRuntimeInfo] = useState<CoreRuntimeInfoJson | null>(null)
  const [toolDiagnostics, setToolDiagnostics] = useState<CoreRuntimeToolDiagnosticsJson | null>(null)
  const [memoryRecords, setMemoryRecords] = useState<CoreMemoryRecordJson[]>([])
  const [runtimeDiagnosticsBusy, setRuntimeDiagnosticsBusy] = useState(false)
  const [runtimeDiagnosticsNotice, setRuntimeDiagnosticsNotice] = useState<InlineNotice | null>(null)

  const refreshJusciteDiagnostics = useCallback(async (): Promise<void> => {
    setRuntimeDiagnosticsBusy(true); setRuntimeDiagnosticsNotice(null)
    try {
      const loaded = await loadJusciteDiagnostics(getProvider(), { workspace: normalizeWorkspaceRoot(formWorkspaceRoot) })
      if (loaded.runtimeInfo !== undefined) setRuntimeInfo(loaded.runtimeInfo)
      if (loaded.toolDiagnostics !== undefined) setToolDiagnostics(loaded.toolDiagnostics)
      if (loaded.memoryRecords !== undefined) setMemoryRecords(loaded.memoryRecords)
      if (loaded.errors.length > 0) setRuntimeDiagnosticsNotice({ tone: 'error', message: loaded.errors.join(' | ') })
    } catch (error) {
      setRuntimeDiagnosticsNotice({ tone: 'error', message: error instanceof Error ? error.message : String(error) })
    } finally {
      setRuntimeDiagnosticsBusy(false)
    }
  }, [formWorkspaceRoot])

  useEffect(() => { if (category === 'agents') void refreshJusciteDiagnostics() }, [category, refreshJusciteDiagnostics])

  const disableMemoryRecord = async (memoryId: string): Promise<void> => {
    const provider = getProvider()
    if (typeof provider.updateMemory !== 'function') return
    try {
      const memory = await provider.updateMemory(memoryId, { disabled: true })
      setMemoryRecords((records) => records.map((r) => (r.id === memoryId ? memory : r)))
    } catch (error) {
      setRuntimeDiagnosticsNotice({ tone: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }
  const deleteMemoryRecord = async (memoryId: string): Promise<void> => {
    const provider = getProvider()
    if (typeof provider.deleteMemory !== 'function') return
    try {
      await provider.deleteMemory(memoryId)
      setMemoryRecords((records) => records.filter((r) => r.id !== memoryId))
    } catch (error) {
      setRuntimeDiagnosticsNotice({ tone: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }
  return { runtimeInfo, toolDiagnostics, memoryRecords, runtimeDiagnosticsBusy, runtimeDiagnosticsNotice, refreshJusciteDiagnostics, disableMemoryRecord, deleteMemoryRecord }
}

export function useSettingsSecrets(
  form: AppSettingsV1 | null,
  draftVersion: MutableRefObject<number>,
  setForm: (next: AppSettingsV1) => void,
  setSaveError: (err: string | null) => void
) {
  const [showApiKey, setShowApiKey] = useState(false)
  const [showRuntimeToken, setShowRuntimeToken] = useState(false)

  useEffect(() => {
    const refreshed = (): void => {
      const version = draftVersion.current
      void rendererRuntimeClient.getSettings({ forceRefresh: true }).then((value) => {
        if (version !== draftVersion.current) return
        const next = coerceRendererSettings(value)
        setForm(next)
        if (next.credentialsRedacted) { setShowApiKey(false); setShowRuntimeToken(false) }
      }).catch((error) => setSaveError(error instanceof Error ? error.message : '无法刷新访问状态'))
    }
    window.addEventListener('juscite:access-state-refreshed', refreshed)
    window.addEventListener('juscite:access-changed', refreshed)
    return () => {
      window.removeEventListener('juscite:access-state-refreshed', refreshed)
      window.removeEventListener('juscite:access-changed', refreshed)
    }
  }, [draftVersion, setForm, setSaveError])

  const revealSecret = (kind: 'apiKey' | 'runtimeToken', next: SetStateAction<boolean>): void => {
    const value = typeof next === 'function' ? next(kind === 'apiKey' ? showApiKey : showRuntimeToken) : next
    const setVisible = kind === 'apiKey' ? setShowApiKey : setShowRuntimeToken
    if (value && form?.credentialsRedacted) {
      void ensureStepUp().then(async (allowed) => {
        if (!allowed) return
        const fresh = coerceRendererSettings(await rendererRuntimeClient.getSettings({ forceRefresh: true }))
        if (fresh.credentialsRedacted) throw new Error('未能取得有效提权，凭据保持隐藏。')
        setForm(fresh); setVisible(true)
      }).catch((error) => setSaveError(error instanceof Error ? error.message : '无法重新验证身份'))
      return
    }
    setVisible(value)
  }
  return { showApiKey, showRuntimeToken, revealSecret }
}

export function createWorkspacePickers(
  form: AppSettingsV1,
  update: (patch: Record<string, any>) => void,
  setWorkspacePickerError: (err: string | null) => void,
  setClawWorkspacePickerError: (err: string | null) => void
) {
  const pickDir = async (initial: string | undefined, onPicked: (path: string) => void, onError: (err: string | null) => void): Promise<void> => {
    try {
      onError(null)
      if (typeof window.dsGui?.pickWorkspaceDirectory !== 'function') throw new Error('workspace:pick-directory unavailable')
      const picked = await window.dsGui.pickWorkspaceDirectory(initial)
      if (!picked.canceled && picked.path) onPicked(picked.path)
    } catch (e) {
      onError(formatWorkspacePickerError(e))
    }
  }
  return {
    pickWorkspace: () => pickDir(form.workspaceRoot || undefined, (path) => update({ workspaceRoot: path }), setWorkspacePickerError),
    resetWorkspaceToDefault: () => { setWorkspacePickerError(null); update({ workspaceRoot: DEFAULT_WORKSPACE_ROOT }) },
    pickClawWorkspace: () => pickDir(form.claw.im.workspaceRoot || form.workspaceRoot || undefined, (path) => update({ claw: { im: { workspaceRoot: path } } }), setClawWorkspacePickerError),
    resetClawWorkspaceToDefault: () => { setClawWorkspacePickerError(null); update({ claw: { im: { workspaceRoot: '' } } }) }
  }
}
