// @vitest-environment jsdom
// #209（P1）防复发：「编辑文书」保存必须落盘文书记录。
// 基线走查（baseline-20261226/flow-D 三遍一致）：编辑对话框 onSave 只经
// onGeneratedContentChange→setGeneratedContent 写内存态，全渲染树唯一
// history 落盘通道在生成完成路径（finishWithAvailableContent→saveCurrentToHistory），
// 编辑后关闭应用重开，重启前编辑内容丢失（preRestartEditKept=false）。
// 修复：编辑保存复用同一条 saveCurrentToHistory 落盘通道（显式传编辑后正文，
// 不依赖尚未提交的 generatedContent 闭包状态），每次保存新成一条记录（与
// 生成完成路径同语义，历史追加不覆盖）。
// 本测试以真 Provider＋探针子组件捕获 useDocumentWriting 上下文直驱：
// 「生成正文在位 → 用户编辑保存」两步后，saveDocumentHistoryRecord 必须收到
// 携带编辑标记的记录；修复前恰 0 次调用（红）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import i18n from '../../i18n'
import { builtInTemplates } from './legal-templates'
import { DocumentWritingProvider, useDocumentWriting } from './DocumentWritingContext'

type ContextValue = ReturnType<typeof useDocumentWriting>

const GENERATED_BODY = '# 民事起诉状\n\n生成时正文（合成）\n'
const EDITED_BODY = `${GENERATED_BODY}\n重启后续写标记w209（用户编辑追加）\n`

let captured: ContextValue | null = null

function Probe(): null {
  captured = useDocumentWriting()
  return null
}

function contextProbe(): ContextValue {
  if (!captured) throw new Error('probe did not capture document-writing context')
  return captured
}

let saveCalls: Array<Record<string, unknown>> = []

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  await i18n.changeLanguage('en')
  saveCalls = []
  ;(globalThis.window as unknown as { dsGui: unknown }).dsGui = {
    listUserTemplates: vi.fn(async () => []),
    saveDocumentHistoryRecord: vi.fn(async (record: Record<string, unknown>) => {
      saveCalls.push(record)
      return { ok: true }
    })
  }
})

afterEach(() => {
  delete (globalThis.window as unknown as { dsGui?: unknown }).dsGui
})

async function mountProvider(): Promise<() => Promise<void>> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(DocumentWritingProvider, null, createElement(Probe)))
  })
  return async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
  }
}

describe('#209 edit-save persists a document history record', () => {
  it('「编辑文书」保存写入文书记录且携带编辑后正文（不丢内存外无落盘通道）', async () => {
    const unmount = await mountProvider()
    try {
      // 每步动作前重取上下文：真组件面（DocumentWritingView）每次渲染经
      // useDocumentWriting() 拿当帧回调，探针同构——避免拿首帧陈旧闭包。
      // 选模板（生成/编辑的前提；模板库走内置回退面，与 docs 不可达时一致）
      const template = builtInTemplates[0]
      await act(async () => {
        contextProbe().handleSelectTemplate(template)
      })

      // 第一步：生成完成正文在位（生成完成路径自身会落盘一次，这里以同一
      // 入口通道置入正文，等价于「预览已呈现生成时版本」状态）
      await act(async () => {
        contextProbe().handleGeneratedContentChange(GENERATED_BODY)
      })

      // 第二步：用户点「编辑文书」→ 追加标记 → 「保存编辑」
      // （DocumentWritingEditor onSave → onGeneratedContentChange 唯一通道）
      await act(async () => {
        contextProbe().handleGeneratedContentChange(EDITED_BODY)
      })

      // R1 票面主断言：编辑保存必须触发落盘，且记录携带编辑标记
      // （修复前 saveDocumentHistoryRecord 恰 0 次调用＝重启前编辑内容丢失）
      expect(saveCalls.length).toBeGreaterThanOrEqual(2)
      const editRecord = saveCalls[saveCalls.length - 1]
      expect(String(editRecord.generatedContent)).toContain('重启后续写标记w209')
      expect(String(editRecord.generatedContent)).not.toBe(String(saveCalls[saveCalls.length - 2].generatedContent))

      // R2 落盘通道契约面：记录形状与生成完成路径同构（模板名/分类/来源/时间）
      expect(editRecord.templateName).toBe(template.name)
      expect(editRecord.templateCategory).toBe(template.category)
      expect(editRecord.templateSource).toBe(template.category === 'custom' ? 'custom' : 'builtin')
      expect(typeof editRecord.createdAt).toBe('string')
      expect(new Date(String(editRecord.createdAt)).toString()).not.toBe('Invalid Date')

      // R3 编辑正文显式透传（防闭包陈旧态：不许把未提交的旧 generatedContent 落盘）
      expect(editRecord.generatedContent).toBe(EDITED_BODY)

      // R4 落盘后文书记录列表刷新信号随保存递增（侧栏可见新记录）
      expect(contextProbe().historyRefreshSignal).toBe(saveCalls.length)
    } finally {
      await unmount()
    }
  })
})
