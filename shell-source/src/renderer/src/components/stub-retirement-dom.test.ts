import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DocumentWritingEditor } from './document-writing/DocumentWritingEditor'
import { FloatingComposer } from './chat/FloatingComposer'
import { useChatStore } from '../store/chat-store'
import type { LegalTemplate } from './document-writing/legal-templates'

/**
 * #103 桩清退 DOM 断言（2026-11-24）：
 * - D04 旧导出按钮（文书 Word/MD + 研究 Word/MD，两死通道
 *   legal-research:export-word / document:export-markdown）零残留——
 *   文书生成态侧栏不得再出现任何导出入口；新导出承接=buildDocx（#20 docs
 *   管线）+富文本复制（#91），两通道原样不动。
 * - T08 模型直调 review（runtime /v1/threads/:id/review 三 501 桩退役）：
 *   composer 斜杠菜单/输入解析不得再出现 /review 命令入口（壳链同批清退，
 *   review 职能由独立评审代理承担）。静态 grep 面=probes/probe-103-stub-retirement.mjs。
 */

const TEMPLATE: LegalTemplate = {
  id: 'tpl-103',
  name: '民事起诉状',
  category: 'custom',
  description: '',
  content: '',
  fields: [{ id: 'f1', label: '原告', type: 'text' }],
  hasSourceDocument: true,
  icon: '📄'
}

const EXPORT_MARKERS = [
  '导出 Word',
  '正在导出 Word',
  '导出 MD',
  '正在导出 MD',
  'Export Word',
  'Export MD',
  'documentWritingExportWord',
  'documentWritingExportingWord',
  'documentWritingExportMarkdown',
  'documentWritingExportingMarkdown',
  'Word 导出会沿用原文件'
]

describe('#103 D04 old export buttons retired (DOM)', () => {
  it('DocumentWritingEditor generated state shows no export entry; edit buttons remain', () => {
    const html = renderToStaticMarkup(
      createElement(DocumentWritingEditor, {
        template: TEMPLATE,
        fieldValues: {},
        generatedContent: '# 起诉状\n\n正文',
        generating: false,
        error: null,
        onFieldChange: () => undefined,
        onGeneratedContentChange: () => undefined,
        onGenerate: () => undefined,
        onNewDocument: () => undefined
      })
    )
    for (const marker of EXPORT_MARKERS) {
      expect(html, `export marker leaked: ${marker}`).not.toContain(marker)
    }
    // 存活面不受影响：编辑文档/编辑字段按钮仍在（structural 面）
    expect(html).toContain('document-writing-secondary-button')
  })

  it('FloatingComposer slash menu has no /review entry after T08 retirement', () => {
    useChatStore.setState({
      activeThreadId: 'thr_103',
      activeThreadGoal: null,
      route: 'chat',
      workspaceRoot: ''
    })
    const html = renderToStaticMarkup(
      createElement(FloatingComposer, {
        input: '/review',
        setInput: () => undefined,
        mode: 'agent',
        setMode: () => undefined,
        busy: false,
        runtimeReady: true,
        hasActiveThread: true,
        workspaceRootOverride: '/workspace/juscite',
        composerModel: '',
        composerPickList: [],
        onComposerModelChange: () => undefined,
        queuedMessages: [],
        onRemoveQueuedMessage: () => undefined,
        onSend: () => undefined,
        onInterrupt: () => undefined,
        attachmentUploadEnabled: false,
        webAccessAvailable: false
      })
    )
    // T08：/review 命令链清退后，菜单/文案不得再出现 review 命令入口
    // （slashCommandReview 键在 locales 已删，i18n 缺省回显键名本身）
    expect(html).not.toContain('slashCommandReview')
    expect(html).not.toContain('代码审查')
    expect(html).not.toContain('Code review')
  })
})
