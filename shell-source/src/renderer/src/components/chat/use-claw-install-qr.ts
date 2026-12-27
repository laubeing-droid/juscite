import { useEffect, useRef, useState } from 'react'
import type { ClawImInstallPollResult, ClawImInstallQrResult } from '@shared/ds-gui-api'
import { type ClawInstallQrState, formatClawInstallError } from './SidebarClawDialogHelpers'

export const INITIAL_CLAW_QR_STATE: ClawInstallQrState = {
  status: 'idle', url: '', deviceCode: '', userCode: '', timeLeft: 0, error: ''
}

export type ClawInstallQrRequest = { provider: 'feishu' | 'weixin'; options?: { isLark?: boolean } }

export type UseClawInstallQrOptions = {
  t: (k: string, opts?: Record<string, unknown>) => string
  getRequest: () => ClawInstallQrRequest | null
  beforeStart?: () => string | null
  guardBusy?: () => boolean
  onBeforeLoading?: () => void
  onPollDone: (poll: Extract<ClawImInstallPollResult, { done: true }>) => Promise<void> | void
}

function cancelPairing(provider: string, id: string): void {
  void window.dsGui?.cancelClawImInstall?.(provider, id).catch(() => console.warn('channel_cancel_unavailable'))
}

function errorQr(message: string): ClawInstallQrState {
  return { ...INITIAL_CLAW_QR_STATE, status: 'error', error: message }
}

type QrRefs = {
  poll: { current: ReturnType<typeof setInterval> | null }
  countdown: { current: ReturnType<typeof setInterval> | null }
  inFlight: { current: boolean }
  attempt: { current: number }
  job: { current: { provider: string; id: string } | null }
}

function clearTimers(refs: QrRefs): void {
  if (refs.job.current) { cancelPairing(refs.job.current.provider, refs.job.current.id); refs.job.current = null }
  if (refs.poll.current) { clearInterval(refs.poll.current); refs.poll.current = null }
  if (refs.countdown.current) { clearInterval(refs.countdown.current); refs.countdown.current = null }
}

function startQrPollingLoops(
  refs: QrRefs,
  attempt: number,
  request: ClawInstallQrRequest,
  result: Extract<ClawImInstallQrResult, { ok: true }>,
  setInstallQr: React.Dispatch<React.SetStateAction<ClawInstallQrState>>,
  opts: UseClawInstallQrOptions
): void {
  refs.countdown.current = setInterval(() => {
    setInstallQr((cur) => {
      if (cur.status !== 'showing') return cur
      if (cur.timeLeft <= 1) {
        refs.attempt.current += 1; clearTimers(refs)
        return { ...cur, status: 'error', timeLeft: 0, error: opts.t('clawAddImOfficialQrExpired') }
      }
      return { ...cur, timeLeft: cur.timeLeft - 1 }
    })
  }, 1000)

  const waitForInstall = async (): Promise<void> => {
    try {
      if (typeof window === 'undefined' || typeof window.dsGui?.pollClawImInstall !== 'function') {
        throw new Error(opts.t('clawAddImOfficialQrUnavailable'))
      }
      const poll = await window.dsGui.pollClawImInstall(request.provider, result.deviceCode)
      if (attempt !== refs.attempt.current) return
      if (poll.done) {
        refs.job.current = null; clearTimers(refs)
        setInstallQr((cur) => ({ ...cur, status: 'success', error: '', timeLeft: 0 }))
        await opts.onPollDone(poll)
        return
      }
      if (poll.error) {
        refs.attempt.current += 1; clearTimers(refs)
        setInstallQr((cur) => ({ ...cur, status: 'error', error: formatClawInstallError(poll.error ?? opts.t('clawAddImOfficialQrFailed'), opts.t) }))
      }
    } catch (e) {
      if (attempt !== refs.attempt.current) return
      refs.attempt.current += 1; clearTimers(refs)
      setInstallQr((cur) => ({ ...cur, status: 'error', error: formatClawInstallError(e instanceof Error ? e.message : String(e), opts.t) }))
    }
  }
  if (request.provider === 'weixin') void waitForInstall()
  refs.poll.current = setInterval(() => { void waitForInstall() }, Math.max(result.interval, 3) * 1000)
}

export function useClawInstallQr(opts: UseClawInstallQrOptions) {
  const [installQr, setInstallQr] = useState<ClawInstallQrState>(INITIAL_CLAW_QR_STATE)
  const poll = useRef<ReturnType<typeof setInterval> | null>(null)
  const countdown = useRef<ReturnType<typeof setInterval> | null>(null)
  const inFlight = useRef(false)
  const attempt = useRef(0)
  const job = useRef<{ provider: string; id: string } | null>(null)
  const refs: QrRefs = { poll, countdown, inFlight, attempt, job }

  const cancelInstallAttempt = (): void => { attempt.current += 1; inFlight.current = false; clearTimers(refs) }
  const resetInstallQr = (): void => { cancelInstallAttempt(); setInstallQr(INITIAL_CLAW_QR_STATE) }

  useEffect(() => cancelInstallAttempt, [])

  const startOfficialInstallQr = async (): Promise<void> => {
    const preErr = opts.beforeStart?.()
    if (preErr) { setInstallQr(errorQr(preErr)); return }
    if (opts.guardBusy?.() || inFlight.current || installQr.status === 'loading' || installQr.status === 'showing') return
    const request = opts.getRequest()
    if (!request) return
    if (typeof window === 'undefined' || typeof window.dsGui?.startClawImInstallQr !== 'function') {
      setInstallQr(errorQr(opts.t('clawAddImOfficialQrUnavailable'))); return
    }
    clearTimers(refs)
    const id = ++attempt.current
    inFlight.current = true
    opts.onBeforeLoading?.()
    setInstallQr({ ...INITIAL_CLAW_QR_STATE, status: 'loading' })
    let result: ClawImInstallQrResult
    try {
      result = await window.dsGui.startClawImInstallQr(request.provider, request.options)
    } catch (e) {
      if (id === attempt.current) setInstallQr(errorQr(formatClawInstallError(e instanceof Error ? e.message : String(e), opts.t)))
      return
    } finally {
      if (id === attempt.current) inFlight.current = false
    }
    if (id !== attempt.current) { if (result.ok) cancelPairing(request.provider, result.deviceCode); return }
    if (!result.ok) { setInstallQr(errorQr(formatClawInstallError(result.message, opts.t))); return }
    job.current = { provider: request.provider, id: result.deviceCode }
    setInstallQr({ status: 'showing', url: result.url, deviceCode: result.deviceCode, userCode: result.userCode, timeLeft: result.expireIn, error: '' })
    startQrPollingLoops(refs, id, request, result, setInstallQr, opts)
  }

  return { installQr, setInstallQr, startOfficialInstallQr, cancelInstallAttempt, resetInstallQr }
}
