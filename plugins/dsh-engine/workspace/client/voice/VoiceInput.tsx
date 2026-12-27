/**
 * 来源仓库与版本：@deepseek-ai/dsh-experimental-client-ui-voice-input 0.2.2-rc.5（MIT，随包 LICENSE.txt）。
 * 原文件路径：src/client/VoiceInput.tsx。
 * 改了什么：原 Remote（speech-to-text）/DSH primitives/locale 依赖接现平台——
 * transcribe 由宿主（workspace-client.js VoicePanel）接到现 /voice/dictation 路由；
 * Button/Tooltip/StateDot/图标与 VoiceSetupDialog/readiness 目录改为本平台素元素＋
 * 宿主传入的 usable/unusableMessage；locale 改中文消息表；插入跨度 captureInsertion/
 * insertText 语义与原 TokenSpan 用法一致（宿主受控 props）。状态机
 * idle/requesting/recording/transcribing/feedback、abort、session 切换清理与冲突文本逐字保留。
 * P13-W04：共享麦克风租约、隐藏/导航取消与迟到结果隔离。
 * 唤醒词不做（业主 2026-12-08 定）：无唤醒状态、开关或入口。
 */

/** Click-to-record toolbar activity; transcripts remain in the original Session draft. */
import { installVoiceLifecycle } from '../voice.js'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { audioBase64, type Recording } from './audio.ts'
import { failureText, type VoiceMessages } from './failure-text.ts'
import { Waveform } from './Waveform.tsx'
import './VoiceInput.module.css'

/** 宿主受控插入动作；跨度由宿主（composer 草稿快照）定义，对组件不透明。 */
export interface VoiceInputActions {
  captureInsertion: () => unknown
  insertText: (text: string, span: unknown) => boolean
}

export interface TranscriptionRequest { audioBase64: string }
export type TranscriptionResult = { ok: true; value: { text: string } } | { ok: false; error: { message: string } }

/** 本平台内置中文文案（原 locale 同键）。 */
export const voiceMessages: VoiceMessages = {
  dictate: '语音输入',
  start: '开始口述录音',
  requesting: '正在取得麦克风…',
  recording: '录音中',
  stop: '停止并转写',
  transcribingShort: '转写中…',
  cancel: '取消',
  discard: '放弃文本',
  insert: '插入文本',
  retryRecording: '重新录音',
  conflict: '草稿已变化；转写文本已保留，请核对后手动插入。',
  empty: '没有识别到文字。',
  tooLarge: '录音超过本机长度上限。',
  unavailable: '当前环境不支持麦克风录音。',
  permission: '麦克风权限被拒绝；请在本应用设置允许后重试。',
  deviceMissing: '找不到所选麦克风设备。',
  cancelled: '录音已取消。',
  interrupted: '录音中断；设备可能已断开。',
  failed: values => `转写未完成：${values?.message ?? '未知原因'}`,
  inputLevel: '输入电平',
  inputDevice: '输入设备',
  systemMicrophone: '系统默认麦克风',
  systemMicrophoneNamed: values => `系统默认（${values?.name ?? ''}）`,
  unnamedMicrophone: values => `未命名麦克风 ${values?.number ?? ''}`,
  unnamedSelectedMicrophone: '当前所选设备',
  deviceUnavailable: '设备不可用',
}

/** 与宿主约定的上限（本机 route 另有服务端上限兜底）。 */
const MAX_DURATION_SECONDS = 120
const MAX_AUDIO_BYTES = 16 * 1024 * 1024

interface ActiveRecording {
  readonly capture: Recording
  readonly abort: AbortController
  readonly span: unknown
  readonly maxDurationSeconds: number
  readonly maxAudioBytes: number
  phase: 'requesting' | 'recording' | 'transcribing'
  release?: () => void
  timer?: ReturnType<typeof setTimeout> | undefined
}

async function disposeRecording(capture: Recording): Promise<void> {
  try { await capture.dispose() } catch (_error) {
    // Tracks stop before AudioContext.close(); a close failure must not hide the recording result.
  }
}

const MicIcon = () => <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden={true}>
  <rect x={9} y={3} width={6} height={11} rx={3} /><path d="M5 11a7 7 0 0 0 14 0" /><line x1={12} y1={18} x2={12} y2={21} /></svg>

function abortActive(current: React.MutableRefObject<ActiveRecording | undefined>, generation: React.MutableRefObject<number>): void {
  generation.current++
  const active = current.current
  current.current = undefined
  if (active) { active.release?.(); clearTimeout(active.timer); active.abort.abort(); void disposeRecording(active.capture) }
}

function VoiceCaptureRow({ phase, pending, message, recording, usable, locked, cancel, finish, start, insertPending }: {
  phase: 'requesting' | 'recording' | 'transcribing' | 'feedback'; pending: string; message: string; recording?: Recording
  usable: boolean; locked?: boolean; cancel: () => void; finish: () => void; start: () => void; insertPending: () => void
}) {
  const t = voiceMessages
  return <div className='jv-capture-row' data-voice-activity={phase}>
    <button type="button" className='jv-round-button' aria-label={pending ? t.discard : t.cancel} onClick={cancel}>
      <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden={true}>
        <line x1={5} y1={5} x2={19} y2={19} /><line x1={19} y1={5} x2={5} y2={19} /></svg>
    </button>
    {phase === 'recording' ? <Waveform recording={recording} label={t.recording} />
      : <span className='jv-activity-message' role="status" title={pending || message}>
        {(phase === 'requesting' || phase === 'transcribing') && <span className='jv-dot' aria-hidden={true} />}
        {phase === 'feedback' ? message : (phase === 'requesting' ? t.requesting : t.transcribingShort)}</span>}
    {phase === 'recording' && <button type="button" className='jv-round-button' aria-label={t.stop} onClick={finish}>
      <svg width={14} height={14} viewBox="0 0 24 24" fill="currentColor" aria-hidden={true}><rect x={6} y={6} width={12} height={12} rx={2} /></svg>
    </button>}
    {phase === 'feedback' && (pending
      ? <button type="button" className='jv-inline-action' onClick={insertPending}>{t.insert}</button>
      : <button type="button" className='jv-round-button' aria-label={t.retryRecording} disabled={!usable || locked} onClick={start}><MicIcon /></button>)}
  </div>
}

async function finishVoiceCapture({
  current, generation, transcribe, inputActions, feedback, setPending, setPhase,
}: {
  current: React.MutableRefObject<ActiveRecording | undefined>; generation: React.MutableRefObject<number>
  transcribe: (request: TranscriptionRequest, signal: AbortSignal) => Promise<TranscriptionResult>
  inputActions: VoiceInputActions; feedback: (text: string) => void; setPending: (v: string) => void
  setPhase: (p: 'idle' | 'requesting' | 'recording' | 'transcribing' | 'feedback') => void
}): Promise<void> {
  const t = voiceMessages, active = current.current
  if (!active || active.phase !== 'recording') return
  active.phase = 'transcribing'; const run = generation.current; clearTimeout(active.timer); setPhase('transcribing')
  try {
    const audio = await active.capture.stop(active.maxDurationSeconds)
    if (run !== generation.current) return
    if (audio.byteLength > active.maxAudioBytes) { feedback(t.tooLarge); return }
    const result = await transcribe({ audioBase64: audioBase64(audio) }, active.abort.signal)
    if (run !== generation.current) return
    if (!result.ok) { feedback(t.failed({ message: result.error.message })); return }
    if (result.value.text === '') { feedback(t.empty); return }
    if (!inputActions.insertText(result.value.text, active.span)) { setPending(result.value.text); feedback(t.conflict); return }
    setPhase('idle')
  } catch (failure) {
    active.release?.(); await disposeRecording(active.capture)
    if (run === generation.current) feedback(failureText(failure, t))
  } finally { active.release?.(); if (run === generation.current) current.current = undefined }
}

/** Render a compact microphone or an expanded capture, transcription, or retry row. */
export function VoiceInput({ sessionId, inputActions, locked, onActiveChange,
  usable, unusableMessage, createRecording, transcribe }: {
    sessionId: string; inputActions: VoiceInputActions; locked?: boolean; onActiveChange?: (active: boolean) => void
    usable: boolean; unusableMessage?: string; createRecording: () => Recording
    transcribe: (request: TranscriptionRequest, signal: AbortSignal) => Promise<TranscriptionResult>
  }) {
  const t = voiceMessages
  const [phase, setPhase] = useState<'idle' | 'requesting' | 'recording' | 'transcribing' | 'feedback'>('idle'), [message, setMessage] = useState(''), [pending, setPending] = useState('')
  const current = useRef<ActiveRecording>(), generation = useRef(0), expanded = phase !== 'idle'
  useLayoutEffect(() => { onActiveChange?.(expanded); return () => { onActiveChange?.(false) } }, [expanded, onActiveChange])
  const cancel = (): void => { abortActive(current, generation); setPending(''); setMessage(''); setPhase('idle') }
  useEffect(() => {
    setPending(''); setMessage(''); setPhase('idle')
    const escape = (event: KeyboardEvent): void => { if (event.key === 'Escape' && current.current) { event.preventDefault(); cancel() } }
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('keydown', escape); abortActive(current, generation) }
  }, [sessionId])
  const feedback = (text: string): void => { setMessage(text); setPhase('feedback') }
  const finish = (): Promise<void> => finishVoiceCapture({ current, generation, transcribe, inputActions, feedback, setPending, setPhase })
  const start = async (): Promise<void> => {
    if (!usable || locked || current.current) return
    const run = ++generation.current
    const active: ActiveRecording = { capture: createRecording(), abort: new AbortController(), span: inputActions.captureInsertion(),
      maxDurationSeconds: MAX_DURATION_SECONDS, maxAudioBytes: MAX_AUDIO_BYTES, phase: 'requesting' }
    const release = installVoiceLifecycle(cancel, 180000, { blur: 'blur', visibility: 'visibilitychange' })
    if (!release) { feedback('麦克风已占用，或窗口不在前台。'); return }
    active.release = release; current.current = active; setMessage(''); setPending(''); setPhase('requesting')
    try {
      await active.capture.start((failure) => {
        if (run !== generation.current || current.current !== active || active.phase === 'transcribing') return
        current.current = undefined; active.release?.(); clearTimeout(active.timer); active.abort.abort(); feedback(failureText(failure, t))
      })
      if (run !== generation.current || current.current !== active) return
      active.phase = 'recording'; setPhase('recording')
      active.timer = setTimeout(() => { void finish() }, active.maxDurationSeconds * 1000)
    } catch (failure) {
      active.release?.(); await disposeRecording(active.capture)
      if (run === generation.current) { current.current = undefined; feedback(failureText(failure, t)) }
    }
  }
  if (!expanded) return <button type="button" className='jv-trigger' title={usable ? t.dictate : (unusableMessage || t.dictate)}
    aria-label={usable ? t.start : (unusableMessage || t.dictate)} disabled={locked}
    onClick={() => { if (usable) void start(); else feedback(unusableMessage || t.unavailable) }}><MicIcon /></button>
  return <VoiceCaptureRow phase={phase} pending={pending} message={message} recording={current.current?.capture} usable={usable} locked={locked}
    cancel={cancel} finish={() => { void finish() }} start={() => { void start() }}
    insertPending={() => { if (inputActions.insertText(pending, inputActions.captureInsertion())) { setPending(''); setPhase('idle') } }} />
}
