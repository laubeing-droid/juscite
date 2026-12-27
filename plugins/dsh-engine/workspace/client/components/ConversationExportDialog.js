/**
 * 会话导出底稿对话框（P05-W22 / K0111 适配）。
 *
 * 来源仓库：juscite-DocRef-261205-v1.3.7（无许可文件 / NONE — 未授予复制权，禁止改标为 MIT）
 * 原路径：out-tests/renderer/src/components/chat/export/ConversationExportDialog.js（1-79）
 * 改了什么：改写为 React.createElement(h) 并接现 P 侧 `POST /api/juscite-docs/export/conversation` 路由，移除来源 bridge/IPC 依赖；保留导出范围/来源清单/提示/错误处理语义。
 */
import { h, useCallback, useState, API_ROOT } from '../helpers/ui.js'

async function postConversationExport({ format, ...body }) {
  const req = window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest
  if (typeof req !== 'function') throw new Error('runtime_bridge_unavailable')
  const url = API_ROOT + (format === 'md' ? 'juscite-docs/export/conversation' : 'juscite-docs/export-conversation')
  const res = await req(url, 'POST', JSON.stringify({ ...body, format }))
  const data = JSON.parse(res.body || '{}')
  if (!res.ok || data.ok === false) throw new Error(data.error || data.message || '导出失败，请重试')
  return data
}

function ExportDialogFields({ docTitle, setDocTitle, scope, setScope, messageId, setMessageId, answers, manyHint, includeSources, setIncludeSources, format, setFormat, pdfAvailable, action, setAction, busy }) {
  return h('div', { style: { display: 'grid', gap: 6, marginBottom: 8 } },
    h('label', null, '底稿标题：', h('input', { value: docTitle, onChange: (e) => setDocTitle(e.target.value), disabled: busy })),
    h('div', { role: 'radiogroup', 'aria-label': '导出范围', style: { display: 'flex', gap: 12 } },
      h('label', null, h('input', { type: 'radio', name: 'p05-export-scope', checked: scope === 'conversation', onChange: () => setScope('conversation'), disabled: busy }), '整会话（按问答分节）'),
      h('label', null, h('input', { type: 'radio', name: 'p05-export-scope', checked: scope === 'message', onChange: () => setScope('message'), disabled: busy }), '单条回答')),
    scope === 'message' && h('select', { value: messageId, onChange: (e) => setMessageId(e.target.value), disabled: busy, 'aria-label': '选择要导出的回答' },
      answers.map((a) => h('option', { key: a.messageId, value: a.messageId }, a.label))),
    manyHint && h('p', { role: 'status' }, manyHint),
    h('label', null, h('input', { type: 'checkbox', checked: includeSources, onChange: (e) => setIncludeSources(e.target.checked), disabled: busy }), '包含来源清单（保留原引用编号 [n]）'),
    h('div', { role: 'radiogroup', 'aria-label': '导出格式', style: { display: 'flex', gap: 12 } },
      h('label', null, h('input', { type: 'radio', name: 'p06-export-format', checked: format === 'docx', onChange: () => setFormat('docx'), disabled: busy }), 'DOCX'),
      h('label', null, h('input', { type: 'radio', name: 'p06-export-format', checked: format === 'pdf', onChange: () => setFormat('pdf'), disabled: busy || !pdfAvailable }), pdfAvailable ? 'PDF' : 'PDF（当前环境未就绪）'),
      h('label', null, h('input', { type: 'radio', name: 'p06-export-format', checked: format === 'md', onChange: () => setFormat('md'), disabled: busy }), 'Markdown')),
    h('select', { value: action, onChange: (e) => setAction(e.target.value), disabled: busy, 'aria-label': '操作模式' },
      h('option', { value: 'export' }, '导出为新稿'),
      h('option', { value: 'regenerate' }, '重新生成（不覆盖已改稿）'),
      h('option', { value: 'keep' }, '保留当前稿'),
      h('option', { value: 'withdraw' }, '撤回生成标记（不删已改稿）'),
      h('option', { value: 'discard' }, '丢弃候选')))
}

export function ConversationExportDialog({
  open, threadId, conversationTitle = '新对话', answers = [], messageCount = null, pdfAvailable = false, onClose, onExported,
}) {
  const [scope, setScope] = useState('conversation'), [format, setFormat] = useState('docx')
  const [messageId, setMessageId] = useState(answers[0]?.messageId ?? ''), [docTitle, setDocTitle] = useState(conversationTitle)
  const [includeSources, setIncludeSources] = useState(true), [action, setAction] = useState('export')
  const [busy, setBusy] = useState(false), [error, setError] = useState(null), [notice, setNotice] = useState(null), [saved, setSaved] = useState(null)

  const manyHint = scope === 'conversation' && typeof messageCount === 'number' && messageCount >= 30
    ? `当前会话共 ${messageCount} 条消息，导出底稿可能需要几秒钟。` : null

  const handleExport = useCallback(async () => {
    if (busy) return
    if (!threadId) { setError('缺少会话 threadId'); return }
    if (scope === 'message' && !messageId) { setError('请选择要导出的回答'); return }
    setError(null); setNotice(null); setSaved(null); setBusy(true)
    try {
      const data = await postConversationExport({
        threadId, docTitle: String(docTitle || conversationTitle).trim() || '会话底稿', scope, format,
        messageId: scope === 'message' ? messageId : undefined, includeSources, includeThinkingTime: false, action,
      })
      setSaved(data)
      setNotice(data.preservedEditedDraft ? '已另存为新稿，未覆盖律师已改成稿。' : `已导出底稿（${data.document?.id || ''} r${data.document?.revision || 1}）`)
      onExported?.(data)
    } catch (err) { setError(err?.message || '导出失败，请重试') }
    finally { setBusy(false) }
  }, [action, busy, conversationTitle, docTitle, format, includeSources, messageId, onExported, scope, threadId])

  if (!open) return null
  return h('div', { 'data-p05-w22-export-dialog': true, role: 'dialog', 'aria-label': '导出会话底稿', style: { border: '1px solid var(--ds-border)', borderRadius: 8, padding: 12, background: 'var(--ds-panel)' } },
    h('h4', { style: { margin: '0 0 8px' } }, `导出「${conversationTitle.trim() || '新对话'}」为 Markdown 底稿`),
    answers.length === 0 && h('p', { role: 'note' }, '该会话还没有可导出的回答。'),
    h(ExportDialogFields, { docTitle, setDocTitle, scope, setScope, messageId, setMessageId, answers, manyHint, includeSources, setIncludeSources, format, setFormat, pdfAvailable, action, setAction, busy }),
    error && h('p', { role: 'alert' }, error),
    !error && notice && h('p', { role: 'status' }, notice),
    saved?.document && h('p', { 'data-p05-w22-export-doc': saved.document.id }, `文档 ${saved.document.id} · r${saved.document.revision}`),
    h('div', { style: { display: 'flex', gap: 8, marginTop: 8 } },
      h('button', { type: 'button', onClick: onClose, disabled: busy }, saved ? '完成' : '取消'),
      h('button', { type: 'button', onClick: () => { void handleExport() }, disabled: busy }, busy ? '导出中…' : '导出底稿')))
}
