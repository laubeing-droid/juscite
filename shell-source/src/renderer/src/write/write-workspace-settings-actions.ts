import { resolveWriteInlineCompletionApiKey } from '@shared/app-settings'
import { rendererRuntimeClient } from '../agent/runtime-client'
import type { WriteWorkspaceGet, WriteWorkspaceSet, WriteWorkspaceState } from './write-workspace-store-types'
import { compactWorkspaceRoots, normalizePath, normalizeWriteSettings, withResolvedInlineCompletionSettings } from './write-workspace-store-helpers'

type WriteSettingsActions = Pick<WriteWorkspaceState, 'loadWriteSettings' | 'selectWriteWorkspace' | 'addWriteWorkspace' | 'removeWriteWorkspace'>
type Ctx = { set: WriteWorkspaceSet; get: WriteWorkspaceGet }

function applyWriteSettingsState(set: WriteWorkspaceSet, settings: Awaited<ReturnType<typeof rendererRuntimeClient.getSettings>>) {
  const write = withResolvedInlineCompletionSettings(normalizeWriteSettings(settings.write), settings)
  set({
    defaultWorkspaceRoot: write.defaultWorkspaceRoot, workspaceRoots: write.workspaces,
    inlineCompletion: write.inlineCompletion, inlineCompletionApiReady: Boolean(resolveWriteInlineCompletionApiKey(settings).trim()), settingsError: null
  })
  return write
}

async function activateWorkspace(ctx: Ctx, workspaceRoot: string, optimistic: boolean): Promise<void> {
  const normalized = normalizePath(workspaceRoot)
  if (!normalized) return
  const roots = compactWorkspaceRoots([normalized, ...ctx.get().workspaceRoots])
  if (optimistic) ctx.set({ workspaceRoots: roots })
  try {
    const settings = await rendererRuntimeClient.setSettings({ write: { activeWorkspaceRoot: normalized, workspaces: roots } })
    const write = applyWriteSettingsState(ctx.set, settings)
    await ctx.get().initializeWorkspace(write.activeWorkspaceRoot)
  } catch (e) { ctx.set({ settingsError: e instanceof Error ? e.message : String(e) }) }
}

export function createWriteSettingsActions(ctx: Ctx): WriteSettingsActions {
  return {
    loadWriteSettings: async () => {
      if (ctx.get().settingsLoading) return
      ctx.set({ settingsLoading: true, settingsError: null })
      try {
        const write = applyWriteSettingsState(ctx.set, await rendererRuntimeClient.getSettings({ forceRefresh: true }))
        ctx.set({ settingsLoading: false })
        await ctx.get().initializeWorkspace(write.activeWorkspaceRoot)
      } catch (e) { ctx.set({ settingsLoading: false, settingsError: e instanceof Error ? e.message : String(e) }) }
    },
    selectWriteWorkspace: (ws) => activateWorkspace(ctx, ws, true),
    addWriteWorkspace: (ws) => activateWorkspace(ctx, ws, false),
    removeWriteWorkspace: async (ws) => {
      const normalized = normalizePath(ws)
      if (!normalized) return
      const s = ctx.get()
      const fallback = s.defaultWorkspaceRoot || s.workspaceRoots.find((i) => i !== normalized) || s.workspaceRoot
      const roots = compactWorkspaceRoots([fallback, ...s.workspaceRoots.filter((i) => normalizePath(i) !== normalized)])
      const activeWorkspaceRoot = normalizePath(s.workspaceRoot) === normalized ? fallback : s.workspaceRoot
      try {
        const write = applyWriteSettingsState(ctx.set, await rendererRuntimeClient.setSettings({ write: { activeWorkspaceRoot, workspaces: roots } }))
        if (normalizePath(ctx.get().workspaceRoot) === normalized) await ctx.get().initializeWorkspace(write.activeWorkspaceRoot)
      } catch (e) { ctx.set({ settingsError: e instanceof Error ? e.message : String(e) }) }
    }
  }
}
