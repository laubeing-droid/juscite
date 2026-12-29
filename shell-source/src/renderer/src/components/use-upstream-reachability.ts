import { useCallback, useEffect, useRef, useState } from 'react'
import type { RuntimeConnectionStatus } from '../agent/types'
import { rendererRuntimeClient } from '../agent/runtime-client'
import { SETTINGS_CHANGED_EVENT } from '../lib/keyboard-shortcut-settings'

export type UpstreamReachabilityStatus = 'idle' | 'checking' | 'reachable' | 'unreachable'

export interface UpstreamReachabilityState {
  status: UpstreamReachabilityStatus
  checking: boolean
  reason: string | null
  retry: () => void
  markReachable: () => void
}

const UPSTREAM_PROBE_TIMEOUT_MS = 3_000

type ActiveEndpoint = { baseUrl: string; providerId?: string; endpointFormat?: string }

async function readActiveBaseUrl(): Promise<ActiveEndpoint | null> {
  const settings = await rendererRuntimeClient.getSettings()
  const runtimeCfg = settings?.agents?.juscite
  const baseUrl = typeof runtimeCfg?.baseUrl === 'string' ? runtimeCfg.baseUrl.trim() : ''
  if (!baseUrl) return null
  return {
    baseUrl,
    ...(typeof runtimeCfg?.providerId === 'string' && runtimeCfg.providerId.trim() ? { providerId: runtimeCfg.providerId.trim() } : {}),
    ...(typeof runtimeCfg?.endpointFormat === 'string' && runtimeCfg.endpointFormat.trim() ? { endpointFormat: runtimeCfg.endpointFormat.trim() } : {})
  }
}

async function probeConfiguredEndpoint(): Promise<{ status: UpstreamReachabilityStatus; reason: string | null } | null> {
  if (typeof window === 'undefined' || typeof window.dsGui?.fetchEndpointModels !== 'function') return null
  const target = await readActiveBaseUrl()
  if (!target) return { status: 'idle', reason: null }
  const result = await window.dsGui.fetchEndpointModels(target.baseUrl, '', {
    providerId: target.providerId,
    endpointFormat: target.endpointFormat,
    probeOnly: true,
    timeoutMs: UPSTREAM_PROBE_TIMEOUT_MS
  })
  if (result.ok || result.reachable === true) return { status: 'reachable', reason: null }
  return { status: 'unreachable', reason: 'message' in result ? result.message : null }
}

function useReachabilityWindowListeners(onRefresh: () => void, onOfflineDetected: () => void): void {
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onOffline = (): void => {
      if (typeof window.dsGui?.fetchEndpointModels !== 'function') return
      void readActiveBaseUrl().then((target) => { if (target) onOfflineDetected() }).catch(() => undefined)
    }
    window.addEventListener('online', onRefresh)
    window.addEventListener('offline', onOffline)
    window.addEventListener(SETTINGS_CHANGED_EVENT, onRefresh)
    return () => {
      window.removeEventListener('online', onRefresh)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener(SETTINGS_CHANGED_EVENT, onRefresh)
    }
  }, [onRefresh, onOfflineDetected])
}

export function useUpstreamReachability(params: {
  runtimeConnection: RuntimeConnectionStatus
  hasLiveOutput: boolean
  assistantBlockCount: number
}): UpstreamReachabilityState {
  const [status, setStatus] = useState<UpstreamReachabilityStatus>('idle')
  const [checking, setChecking] = useState(false)
  const [reason, setReason] = useState<string | null>(null)
  const seqRef = useRef(0)
  const prevAssistantCountRef = useRef(params.assistantBlockCount)

  const runProbe = useCallback(async () => {
    if (typeof window === 'undefined' || typeof window.dsGui?.fetchEndpointModels !== 'function') return
    const seq = ++seqRef.current
    setChecking(true)
    try {
      const outcome = await probeConfiguredEndpoint()
      if (seq !== seqRef.current || !outcome) return
      setStatus(outcome.status)
      setReason(outcome.reason)
    } catch (error) {
      if (seq !== seqRef.current) return
      setStatus('unreachable')
      setReason(error instanceof Error ? error.message : String(error))
    } finally {
      if (seq === seqRef.current) setChecking(false)
    }
  }, [])

  const markReachable = useCallback(() => {
    seqRef.current += 1
    setChecking(false)
    setStatus((prev) => (prev === 'unreachable' ? 'reachable' : prev))
    setReason(null)
  }, [])

  const triggerProbe = useCallback(() => { void runProbe() }, [runProbe])
  const markBrowserOffline = useCallback(() => { setStatus('unreachable'); setReason('browser offline') }, [])

  useEffect(() => { if (params.runtimeConnection === 'ready') triggerProbe() }, [params.runtimeConnection, triggerProbe])
  useReachabilityWindowListeners(triggerProbe, markBrowserOffline)
  useEffect(() => {
    const prev = prevAssistantCountRef.current
    prevAssistantCountRef.current = params.assistantBlockCount
    if (params.hasLiveOutput || params.assistantBlockCount > prev) markReachable()
  }, [params.hasLiveOutput, params.assistantBlockCount, markReachable])

  return { status, checking, reason, retry: triggerProbe, markReachable }
}
