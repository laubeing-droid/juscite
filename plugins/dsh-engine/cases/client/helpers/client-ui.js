export const BOX = { border: '1px solid var(--ds-border)', borderRadius: 8, padding: 12, margin: '10px 0', overflowWrap: 'anywhere' }
export const ROW = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }
export const CTRL = { font: 'inherit', border: '1px solid var(--ds-border)', borderRadius: 6, padding: '6px 8px', minHeight: 32 }
export const TRAIT_LABEL = { authenticity: '真实性', legality: '合法性', relevance: '关联性' }

export const uiBtn = (h, label, onClick, disabled = false, more = {}) =>
  h('button', { type: 'button', onClick, disabled, ...more }, label)

export const styledBtn = (h, label, onClick, disabled = false, style = {}, more = {}) =>
  h('button', { type: 'button', onClick, disabled, style: { ...style, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.55 : 1 }, ...more }, label)

export const uiOpt = (h, value, label) => h('option', { key: value, value }, label)

export const uiOpts = (h, map) => Object.entries(map).map(([k, v]) => uiOpt(h, k, v))

export function useAsyncAction(useState) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const act = async (fn, msg) => {
    setBusy(true); setError(''); setNotice('')
    try {
      const value = await fn()
      if (msg) setNotice(typeof msg === 'function' ? msg(value) : msg)
      return value
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return { busy, error, notice, setBusy, setError, setNotice, act }
}
