import type { ReactElement } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Keyboard, RotateCcw, Search } from 'lucide-react'
import { KEYBOARD_SHORTCUT_COMMANDS, findKeyboardShortcutConflict, keyboardEventToShortcut, normalizeKeyboardShortcuts, resolveKeyboardShortcutBindings, type KeyboardShortcutCommandId } from '@shared/app-settings'
import { InlineNoticeView, SettingsCard } from './settings-controls'

function ShortcutRow({ command, shortcuts, capturing, onCapture, onReset, t }: {
  command: (typeof KEYBOARD_SHORTCUT_COMMANDS)[number]; shortcuts: string[]; capturing: boolean
  onCapture: () => void; onReset: () => void; t: (k: string) => string
}): ReactElement {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(180px,240px)_40px] items-center gap-3 px-3 py-3">
      <div className="min-w-0">
        <div className="truncate text-[14px] font-medium text-ds-ink">{t(command.labelKey)}</div>
        <div className="mt-0.5 truncate text-[12px] text-ds-muted">{t(command.descriptionKey)}</div>
      </div>
      <button type="button" onClick={onCapture} className={`flex min-h-9 w-full items-center gap-1.5 rounded-xl border px-3 py-1.5 text-left transition ${capturing ? 'border-[color-mix(in_srgb,var(--ds-accent)_50%,transparent)] bg-[color-mix(in_srgb,var(--ds-accent)_10%,transparent)] text-accent' : 'border-ds-border bg-ds-card text-ds-muted hover:bg-ds-hover hover:text-ds-ink'}`}>
        {capturing ? <span className="text-[13px] font-medium">{t('shortcutRecording')}</span>
          : shortcuts.length ? shortcuts.map((sc) => <span key={sc} className="rounded-full bg-ds-subtle px-2 py-0.5 text-[12px] font-medium text-ds-ink">{sc}</span>)
          : <span className="text-[13px]">{t('shortcutUnassigned')}</span>}
      </button>
      <button type="button" onClick={onReset} className="flex h-9 w-9 items-center justify-center rounded-xl text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink" aria-label={t('shortcutReset')} title={t('shortcutReset')}>
        <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
      </button>
    </div>
  )
}

export function KeyboardShortcutsSettingsSection({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { t, form, update } = ctx
  const [query, setQuery] = useState(''), [capturingId, setCapturingId] = useState<KeyboardShortcutCommandId | null>(null)
  const [notice, setNotice] = useState<{ tone: 'error' | 'info'; message: string } | null>(null)
  const normalized = useMemo(() => normalizeKeyboardShortcuts(form.keyboardShortcuts), [form.keyboardShortcuts])
  const bindings = useMemo(() => resolveKeyboardShortcutBindings(form.keyboardShortcuts), [form.keyboardShortcuts])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? KEYBOARD_SHORTCUT_COMMANDS.filter((c) => [c.id, t(c.labelKey), t(c.descriptionKey), ...bindings[c.id]].join(' ').toLowerCase().includes(q)) : KEYBOARD_SHORTCUT_COMMANDS
  }, [bindings, query, t])
  const updateBinding = useCallback((id: KeyboardShortcutCommandId, shortcuts: string[]): void => { update({ keyboardShortcuts: { bindings: { ...normalized.bindings, [id]: shortcuts } } }) }, [normalized.bindings, update])

  useEffect(() => {
    if (!capturingId) return
    const onKeyDown = (e: KeyboardEvent): void => {
      e.preventDefault(); e.stopPropagation()
      if (e.key === 'Escape' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) { setCapturingId(null); setNotice(null); return }
      const sc = keyboardEventToShortcut(e); if (!sc) return
      const conflict = findKeyboardShortcutConflict(bindings, capturingId, sc)
      if (conflict) { const cmd = KEYBOARD_SHORTCUT_COMMANDS.find((c) => c.id === conflict); setNotice({ tone: 'error', message: t('shortcutConflict', { command: cmd ? t(cmd.labelKey) : conflict }) }); return }
      updateBinding(capturingId, [sc]); setCapturingId(null); setNotice(null)
    }
    window.addEventListener('keydown', onKeyDown, true); return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [bindings, capturingId, t, updateBinding])

  return (
    <div>
      <div className="mb-3 flex items-center gap-2 rounded-xl border border-ds-border bg-ds-card px-3 py-2 shadow-sm">
        <Search className="h-4 w-4 shrink-0 text-ds-faint" strokeWidth={1.75} />
        <input className="min-w-0 flex-1 bg-transparent text-[14px] text-ds-ink placeholder:text-ds-faint focus:outline-none" value={query} placeholder={t('shortcutSearchPlaceholder')} onChange={(e) => setQuery(e.target.value)} />
        <Keyboard className="h-4 w-4 shrink-0 text-ds-faint" strokeWidth={1.75} />
      </div>
      {notice ? <div className="mb-3"><InlineNoticeView notice={notice} /></div> : null}
      <SettingsCard title={t('keyboardShortcuts')}>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(180px,240px)_40px] gap-3 border-b border-ds-border-muted px-3 py-3 text-[12px] font-semibold text-ds-muted"><div>{t('shortcutCommandColumn')}</div><div>{t('shortcutBindingColumn')}</div><div aria-hidden /></div>
        <div className="divide-y divide-ds-border-muted">
          {filtered.map((cmd) => <ShortcutRow key={cmd.id} command={cmd} shortcuts={bindings[cmd.id]} capturing={capturingId === cmd.id} onCapture={() => { setCapturingId(cmd.id); setNotice({ tone: 'info', message: t('shortcutCaptureHint') }) }} onReset={() => updateBinding(cmd.id, [])} t={t} />)}
        </div>
      </SettingsCard>
    </div>
  )
}
