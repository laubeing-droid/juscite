/**
 * 来源仓库与版本：@deepseek-ai/dsh-experimental-client-ui-voice-input 0.2.2-rc.5（MIT，随包 LICENSE.txt）。
 * 原文件路径：src/client/Waveform.tsx。
 * 改了什么：DSH CSS module 的 css.waveform 改为字面量类名 jv-waveform（样式随 VoiceInput.module.css 前缀化）；
 * 其余逐字保留。
 */

/** Live microphone amplitude history; animation updates SVG geometry without React state churn. */
import { useEffect, useRef } from 'react'
import type { Recording } from './audio.ts'
import './VoiceInput.module.css'

/** Render recent measured microphone levels; silent audio remains a dotted baseline. */
export function Waveform({ recording, label }: { readonly recording: Recording | undefined; readonly label: string }) {
  const svg = useRef<SVGSVGElement>(null)
  useEffect(() => {
    const bars = Array.from((svg.current as SVGSVGElement).querySelectorAll('line')).reverse()
      .map(element => ({ element, level: 0 }))
    let frame: number, previous = -Infinity
    const draw = (now: number): void => {
      if (now - previous >= 50) {
        previous = now
        let next = recording?.amplitude() ?? 0
        for (const bar of bars) {
          const previousLevel = bar.level
          bar.level = next; next = previousLevel
          const height = 1 + Math.min(1, bar.level * 5) * 17
          bar.element.setAttribute('y1', String(20 - height)); bar.element.setAttribute('y2', String(20 + height))
        }
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(frame) }
  }, [recording])
  return <svg ref={svg} className='jv-waveform' viewBox="0 0 640 40" preserveAspectRatio="none" role="img" aria-label={label}>
    {Array.from({ length: 80 }, (_, index) => <line key={index} x1={index * 8 + 4} x2={index * 8 + 4}
      y1="19" y2="21" stroke="currentColor" strokeWidth="3" strokeLinecap="round" opacity={0.25 + index / 120} />)}
  </svg>
}
