/**
 * 来源仓库与版本：@deepseek-ai/dsh-experimental-client-ui-voice-input 0.2.2-rc.5（MIT，随包 LICENSE.txt）。
 * 原文件路径：src/client/failure-text.ts。
 * 改了什么：原 PropsLocale<NS>/DSH locale 翻译依赖接为现平台的中文消息表（messages 形参），
 * 逻辑（RecordingError 分类回退到 failed 模板）与原文一致。
 */
import { RecordingError } from './audio.ts'

/** 失败文案表；与原 locale 同键（本平台直接内置中文）。 */
export type VoiceMessages = {
  failed: (values: { message: string }) => string
} & Record<string, string | ((values?: Record<string, string>) => string)>

/**
 * Translate a capture or transcription failure.
 * @param failure - the rejected value.
 * @param messages - the active voice-input messages.
 * @returns localized failure text.
 */
export function failureText(failure: unknown, messages: VoiceMessages): string {
  return failure instanceof RecordingError ? String(messages[failure.kind] ?? failure.kind)
    : messages.failed({ message: failure instanceof Error ? failure.message : String(failure) })
}
