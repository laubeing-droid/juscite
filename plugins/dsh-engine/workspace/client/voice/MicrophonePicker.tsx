/**
 * 来源仓库与版本：@deepseek-ai/dsh-experimental-client-ui-voice-input 0.2.2-rc.5（MIT，随包 LICENSE.txt）。
 * 原文件路径：src/client/MicrophonePicker.tsx。
 * 改了什么：useMicrophoneDevice 可观察面改宿主受控 selected/onSelectDevice props；
 * DSH locale 改 voiceMessages 中文表；CSS module 改字面量 jv- 类名；样式接现平台 --ds-* 令牌。
 * 设备枚举、预览电平、缺设备/未授权分支与清理逻辑逐字保留；仅用户展开设备面板时才取麦克风（未启用 0 次 getUserMedia）。
 */

/** Device selection owns microphone previews while its page is active. */
import { useEffect, useRef, useState } from 'react'
import { RecordingError, type Recording } from './audio.ts'
import { failureText, type VoiceMessages } from './failure-text.ts'
import { voiceMessages } from './VoiceInput.tsx'
import './VoiceInput.module.css'

interface DeviceChoice { id: string; label: string; unavailable?: boolean }

function InputLevel({ recording, label }: { recording: Recording; label: string }) {
  const meter = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const bars = Array.from((meter.current as HTMLSpanElement).children)
    let frame: number
    const draw = (): void => {
      const decibels = 20 * Math.log10(Math.max(recording.amplitude(), 0.00001))
      const count = Math.ceil(Math.max(0, Math.min(1, (decibels + 60) / 60)) * bars.length)
      for (const [index, bar] of bars.entries()) bar.setAttribute('data-active', String(index < count))
      frame = requestAnimationFrame(draw)
    }
    draw()
    return () => { cancelAnimationFrame(frame) }
  }, [recording])
  return <span ref={meter} className='jv-input-level' role="img" aria-label={label}>
    {Array.from({ length: 8 }, (_, index) => <span key={index} />)}
  </span>
}

function buildDeviceChoices(inputs: MediaDeviceInfo[], selectedId: string, capture?: Recording) {
  // Before permission, browsers may hide device ids and labels; absence then does not establish disconnection.
  const known = inputs.length === 0 || inputs.some(device => device.label !== '')
  const missing = selectedId === '' ? inputs.length === 0 : known && !inputs.some(device => device.deviceId === selectedId)
  const system = inputs.find(device => device.deviceId === 'default')
  const activeDefault = selectedId === '' ? capture?.deviceInfo() : undefined
  const groupId = activeDefault?.groupId || system?.groupId
  const physicalDefault = groupId ? inputs.find(device => device.groupId === groupId
    && device.deviceId !== 'default' && device.deviceId !== 'communications') : undefined
  const defaultLabel = physicalDefault?.label || activeDefault?.label || system?.label || ''
  // Our system row replaces default; communications keeps the OS's separate default communications input.
  const choices: DeviceChoice[] = [{ id: '', label: defaultLabel, unavailable: inputs.length === 0 },
    ...inputs.filter(device => device.deviceId !== '' && device.deviceId !== 'default').map(device => ({ id: device.deviceId, label: device.label }))]
  return { choices, missing }
}

function subscribeMicrophonePreview(
  selectedId: string,
  createRecording: () => Recording,
  setDevices: React.Dispatch<React.SetStateAction<DeviceChoice[]>>,
  setPreview: (r: Recording | undefined) => void,
  setError: (e: { failure: unknown } | undefined) => void,
) {
  const media = (navigator as Partial<Navigator>).mediaDevices, lifetime = new AbortController()
  let capture: Recording | undefined, enumeration = 0
  const release = (): void => { if (capture) void capture.dispose().catch(() => undefined); capture = undefined }
  setPreview(undefined); setError(undefined)
  const fail = (failure: unknown): void => { if (!lifetime.signal.aborted) setError({ failure }) }
  const acquire = async (): Promise<void> => {
    const recording = createRecording(); capture = recording
    const interrupted = (failure: RecordingError): void => {
      if (capture !== recording || lifetime.signal.aborted) return
      release(); setPreview(undefined); fail(failure); void refresh()
    }
    try {
      await recording.preview(interrupted)
      if (capture !== recording || lifetime.signal.aborted) return
      setPreview(recording); setError(undefined); void refresh()
    } catch (failure) {
      if (capture !== recording || lifetime.signal.aborted) return
      release(); setPreview(undefined); fail(failure)
    }
  }
  const refresh = async (): Promise<void> => {
    const request = ++enumeration
    try {
      if (!media) throw new RecordingError('unavailable')
      const inputs = (await media.enumerateDevices()).filter(device => device.kind === 'audioinput')
      if (lifetime.signal.aborted || request !== enumeration) return
      const { choices, missing } = buildDeviceChoices(inputs, selectedId, capture)
      setDevices((previous) => {
        const next = [...choices]
        if (selectedId !== '' && !next.some(device => device.id === selectedId)) {
          const knownDevice = previous.find(device => device.id === selectedId)
          next.splice(Math.max(1, previous.findIndex(device => device.id === selectedId)), 0,
            { id: selectedId, label: knownDevice?.label ?? '', unavailable: missing })
        }
        return next
      })
      if (missing) { release(); setPreview(undefined); setError(undefined) }
      else if (!document.hidden && !capture) void acquire()
    } catch (failure) { if (request === enumeration) fail(failure) }
  }
  const changed = (): void => { void refresh() }
  const hidden = (): void => { if (document.hidden) { release(); setPreview(undefined) } else changed() }
  media?.addEventListener('devicechange', changed, { signal: lifetime.signal })
  document.addEventListener('visibilitychange', hidden, { signal: lifetime.signal })
  changed()
  return () => { lifetime.abort(); release() }
}

/** Render the selected input and preview its measured level without recording audio. */
export function MicrophonePicker({ selected, onSelectDevice, createRecording }: {
  selected: { id: string; label: string }
  onSelectDevice: (device: { id: string; label: string }) => void
  createRecording: () => Recording
}) {
  const t: VoiceMessages = voiceMessages
  const [devices, setDevices] = useState<DeviceChoice[]>([{ id: selected.id, label: selected.id === '' ? '' : selected.label }])
  const [preview, setPreview] = useState<Recording>(), [error, setError] = useState<{ failure: unknown }>()
  useEffect(() => subscribeMicrophonePreview(selected.id, createRecording, setDevices, setPreview, setError), [selected.id, createRecording])
  const choices = devices.filter(device => !device.unavailable || device.id === selected.id || device.id === '')
  const missing = choices.find(device => device.id === selected.id)?.unavailable
  const deviceName = (device: DeviceChoice, index: number): string => {
    if (device.id === '') return device.label ? String(t.systemMicrophoneNamed?.({ name: device.label })) : String(t.systemMicrophone)
    return device.label || (device.id === selected.id ? selected.label : '')
      || (index > 0 ? String(t.unnamedMicrophone?.({ number: String(index) })) : String(t.unnamedSelectedMicrophone))
  }
  return <div className='jv-device-row' data-voice-input-device="">
    <label htmlFor="voice-input-device">{t.inputDevice}</label>
    <span className='jv-device-field'>
      <select id="voice-input-device" value={selected.id} className={preview ? 'jv-device-select-meter' : undefined}
        onChange={(event) => {
          const device = choices.find(item => item.id === event.target.value) as DeviceChoice
          onSelectDevice({ id: device.id, label: device.id === '' ? '' : device.label })
        }}>
        {choices.map((device, index) => <option key={device.id} value={device.id} disabled={device.unavailable}>
          {deviceName(device, index)}{device.unavailable ? ` — ${t.deviceUnavailable}` : ''}
        </option>)}
      </select>
      {preview && !missing && <span className='jv-device-meter'><InputLevel recording={preview} label={String(t.inputLevel)} /></span>}
    </span>
    {error && <span className='jv-device-error' role="alert">{failureText(error.failure, t)}</span>}
  </div>
}
