import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { PanelBottomClose, PanelBottomOpen, Quote } from 'lucide-react'

type TermSession = { id: string; cwd: string | null; shell: string }
type TermHandle = { term: { dispose(): void; write(data: string): void; getSelection(): string; clear(): void }; fit: { fit(): void } }

async function mountXtermSession(
  host: HTMLDivElement,
  onExit: (code: number | null) => void
): Promise<{ session: TermSession; handle: TermHandle; unsubs: Array<() => void> } | { error: string }> {
  const gui = window.dsGui
  if (!gui?.terminalStart) return { error: '当前环境不支持内嵌终端' }
  const started = (await gui.terminalStart({})) as { id: string; cwd: string | null; shell: string; error?: string }
  if (started.error || !started.id) return { error: started.error === 'terminal_spawn_failed' ? '终端启动失败（PTY 不可用）' : '终端启动失败' }
  const [{ Terminal }, { FitAddon }] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')])
  await import('@xterm/xterm/css/xterm.css')
  const term = new Terminal({ cursorBlink: true, convertEol: false, allowProposedApi: false }), fit = new FitAddon()
  term.loadAddon(fit); term.open(host)
  try { fit.fit() } catch { /* retry on resize */ }
  term.onData((data) => { void gui.terminalWrite?.(started.id, data) })
  const unsubData = gui.onTerminalData?.((p) => { if (p.id === started.id) term.write(p.data) }) ?? (() => undefined)
  const unsubExit = gui.onTerminalExit?.((p) => {
    if (p.id !== started.id) return
    term.write(`\r\n\x1b[33m[进程已退出 code=${p.code}]\x1b[0m\r\n`)
    onExit(p.code)
  }) ?? (() => undefined)
  term.focus()
  return { session: { id: started.id, cwd: started.cwd, shell: started.shell }, handle: { term, fit }, unsubs: [unsubData, unsubExit] }
}

export function TerminalPanel({ onSendToComposer }: { onSendToComposer?: (quotedText: string) => void }): ReactElement {
  const [open, setOpen] = useState(false), [session, setSession] = useState<TermSession | null>(null), [notice, setNotice] = useState<string | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null), termRef = useRef<TermHandle | null>(null), unsubsRef = useRef<Array<() => void>>([])

  const closeTerminal = useCallback(() => {
    setOpen((cur) => {
      if (!cur) return false
      if (session) void window.dsGui?.terminalKill(session.id)?.catch(() => undefined)
      for (const unsub of unsubsRef.current.splice(0)) { try { unsub() } catch { /* ignore */ } }
      try { termRef.current?.term.dispose() } catch { /* ignore */ }
      termRef.current = null; setSession(null); setNotice(null); return false
    })
  }, [session])

  const openTerminal = useCallback(() => {
    setOpen(true)
    if (session) return
    void (async () => {
      try {
        if (!hostRef.current) return
        const res = await mountXtermSession(hostRef.current, (code) => setNotice(`终端进程已退出（code=${code}）`))
        if ('error' in res) { setNotice(res.error); return }
        termRef.current = res.handle; unsubsRef.current.push(...res.unsubs); setSession(res.session)
      } catch (e) { setNotice(`终端启动失败：${e instanceof Error ? e.message : String(e)}`) }
    })()
  }, [session])

  useEffect(() => {
    if (!open || !session || !hostRef.current) return
    const obs = new ResizeObserver(() => {
      const cur = termRef.current; if (!cur) return
      try { cur.fit.fit(); const { cols, rows } = cur.term as unknown as { cols: number; rows: number }; void window.dsGui?.terminalResize?.(session.id, cols, rows)?.catch(() => undefined) }
      catch { /* ignore */ }
    })
    obs.observe(hostRef.current); return () => obs.disconnect()
  }, [open, session])

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center px-3" data-u1-terminal-dock="true">
      <div className="pointer-events-auto flex max-h-[320px] w-full max-w-3xl flex-col overflow-hidden rounded-t-xl border border-ds-border-muted bg-ds-sidebar shadow-[0_-6px_18px_rgba(0,0,0,0.12)]">
        <div className="flex h-9 shrink-0 items-center gap-2 border-b border-ds-border-muted px-3 text-[12px] font-medium text-ds-muted">
          <span className="min-w-0 flex-1 truncate">终端{session ? ` · ${session.shell}${session.cwd ? ` · ${session.cwd}` : ' · 目录未知'}` : ''}</span>
          {session && onSendToComposer ? <button type="button" onClick={() => { const s = termRef.current?.term.getSelection() ?? ''; if (s.trim()) onSendToComposer(s) }} className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11.5px] text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink" title="把选中文本作为不可信引用加入对话"><Quote className="h-3.5 w-3.5" strokeWidth={1.8} />加入对话</button> : null}
          {open ? <button type="button" onClick={closeTerminal} className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink" aria-label="关闭终端" title="关闭终端（释放 PTY 进程）"><PanelBottomClose className="h-4 w-4" strokeWidth={1.8} /></button> : null}
        </div>
        {open ? (notice ? <div className="px-3 py-2 text-[11.5px] text-ds-muted">{notice}</div> : session ? <div ref={hostRef} className="min-h-0 flex-1 p-1" data-u1-terminal-host="true" /> : <div className="px-3 py-3 text-[11.5px] text-ds-faint">正在启动终端会话…</div>) : null}
        {!open ? <button type="button" onClick={openTerminal} className="flex h-9 w-full items-center gap-2 px-3 text-left text-[12px] font-medium text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink" title="打开内嵌终端（手动启动本机 shell）"><PanelBottomOpen className="h-4 w-4" strokeWidth={1.8} />打开终端</button> : null}
      </div>
    </div>
  )
}
