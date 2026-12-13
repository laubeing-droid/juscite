import { useRef, useState, type KeyboardEvent } from 'react'

export default function QuickEntry() {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const draftId = useRef<string | undefined>(undefined)
  const sending = useRef(false)

  async function submit() {
    if (sending.current || !text.trim()) return
    sending.current = true
    draftId.current ??= crypto.randomUUID()
    setBusy(true)
    setFailed(false)
    try {
      const result = await window.quickEntry?.submit({ id: draftId.current, text })
      if (result?.accepted) { setText(''); draftId.current = undefined }
      else setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      void window.quickEntry?.dismiss()
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      void submit()
    }
  }

  return <main className="p-4" onKeyDown={onKeyDown}>
    <label htmlFor="quick-entry-text">工作台草稿</label>
    <textarea id="quick-entry-text" autoFocus rows={6} maxLength={8000} value={text} disabled={busy}
      className="block w-full rounded border p-2"
      onChange={event => { setText(event.target.value); draftId.current = undefined }} />
    {failed && <p role="alert">主窗未确认接收。草稿已保留。</p>}
    <div className="mt-3 flex gap-3">
      <button type="button" disabled={busy || !text.trim()} onClick={() => void submit()}>放入工作台</button>
      <button type="button" disabled={busy} onClick={() => void window.quickEntry?.dismiss()}>隐藏（Esc）</button>
    </div>
  </main>
}
