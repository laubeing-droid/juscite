import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { PanelBottomClose, PanelBottomOpen, Quote } from 'lucide-react'

/**
 * 内嵌终端面板（P11-W52 / A1036）。自包含手动入口：仅用户点开才 terminal:start
 * 创建 PTY 进程（不默认常驻），面板关闭即 terminal:kill 并取消订阅（无遗留进程）。
 * xterm 按 hermes 桌面同版本（@xterm/xterm 6.0.0 + @xterm/addon-fit 0.11.0）渲染；
 * 选中文本「加入对话」把所选内容作为不可信引用插入 composer（由 Workbench 注入）。
 * cwd 状态如实可空：Windows 无廉价 per-process cwd 查询时显示「未知」。
 */
export function TerminalPanel({ onSendToComposer }: { onSendToComposer?: (quotedText: string) => void }): ReactElement {
  const [open, setOpen] = useState(false)
  const [session, setSession] = useState<{ id: string; cwd: string | null; shell: string } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  // 面板打开期间的全套活动句柄：关闭时逐个释放（订阅成对取消、PTY kill、xterm dispose）。
  const termRef = useRef<{ term: { dispose(): void; write(data: string): void; getSelection(): string; clear(): void }; fit: { fit(): void } } | null>(null)
  const unsubsRef = useRef<Array<() => void>>([])

  const closeTerminal = useCallback(() => {
    setOpen((current) => {
      if (!current) return false
      const active = session
      if (active) void window.dsGui?.terminalKill(active.id)?.catch(() => undefined)
      for (const unsub of unsubsRef.current.splice(0)) {
        try { unsub() } catch { /* 已失效 */ }
      }
      try { termRef.current?.term.dispose() } catch { /* 已销毁 */ }
      termRef.current = null
      setSession(null)
      setNotice(null)
      return false
    })
  }, [session])

  const openTerminal = useCallback(() => {
    if (session) { setOpen(true); return }
    setOpen(true)
    void (async () => {
      try {
        const gui = window.dsGui
        if (!gui?.terminalStart) { setNotice('当前环境不支持内嵌终端'); return }
        const started = (await gui.terminalStart({})) as { id: string; cwd: string | null; shell: string; error?: string }
        if (started.error || !started.id) {
          setNotice(started.error === 'terminal_spawn_failed' ? '终端启动失败（PTY 不可用）' : '终端启动失败')
          return
        }
        // xterm 与 fit 插件按需动态加载（面板首开才进 bundle chunk）。
        const [{ Terminal }, { FitAddon }] = await Promise.all([
          import('@xterm/xterm'),
          import('@xterm/addon-fit')
        ])
        await import('@xterm/xterm/css/xterm.css')
        const term = new Terminal({ cursorBlink: true, convertEol: false, allowProposedApi: false })
        const fit = new FitAddon()
        term.loadAddon(fit)
        const host = hostRef.current
        if (!host) return
        term.open(host)
        try { fit.fit() } catch { /* 容器未布局完成时下一次 resize 生效 */ }
        term.onData((data) => { void gui.terminalWrite?.(started.id, data) })
        termRef.current = { term, fit }
        const unsubData = gui.onTerminalData?.((payload) => {
          if (payload.id === started.id) term.write(payload.data)
        }) ?? (() => undefined)
        const unsubExit = gui.onTerminalExit?.((payload) => {
          if (payload.id !== started.id) return
          term.write(`\r\n\x1b[33m[进程已退出 code=${payload.code}]\x1b[0m\r\n`)
          setNotice(`终端进程已退出（code=${payload.code}）`)
        }) ?? (() => undefined)
        unsubsRef.current.push(unsubData, unsubExit)
        setSession({ id: started.id, cwd: started.cwd, shell: started.shell })
        term.focus()
      } catch (error) {
        setNotice(`终端启动失败：${error instanceof Error ? error.message : String(error)}`)
      }
    })()
  }, [session])

  // 容器尺寸变化时 fit → terminal:resize 同步 PTY 列行。
  useEffect(() => {
    if (!open || !session || !hostRef.current) return
    const observer = new ResizeObserver(() => {
      const current = termRef.current
      if (!current) return
      try {
        current.fit.fit()
        const { cols, rows } = current.term as unknown as { cols: number; rows: number }
        void window.dsGui?.terminalResize?.(session.id, cols, rows)?.catch(() => undefined)
      } catch { /* 尺寸无效时下一次变化重试 */ }
    })
    observer.observe(hostRef.current)
    return () => observer.disconnect()
  }, [open, session])

  const addSelectionToComposer = useCallback(() => {
    const selected = termRef.current?.term.getSelection() ?? ''
    if (!selected.trim() || !onSendToComposer) return
    onSendToComposer(selected)
  }, [onSendToComposer])

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center px-3" data-u1-terminal-dock="true">
      <div className="pointer-events-auto flex max-h-[320px] w-full max-w-3xl flex-col overflow-hidden rounded-t-xl border border-ds-border-muted bg-ds-sidebar shadow-[0_-6px_18px_rgba(0,0,0,0.12)]">
        <div className="flex h-9 shrink-0 items-center gap-2 border-b border-ds-border-muted px-3 text-[12px] font-medium text-ds-muted">
          <span className="min-w-0 flex-1 truncate">
            终端{session ? ` · ${session.shell}${session.cwd ? ` · ${session.cwd}` : ' · 目录未知'}` : ''}
          </span>
          {session && onSendToComposer ? (
            <button
              type="button"
              onClick={addSelectionToComposer}
              className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11.5px] text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink"
              title="把选中文本作为不可信引用加入对话"
            >
              <Quote className="h-3.5 w-3.5" strokeWidth={1.8} />
              加入对话
            </button>
          ) : null}
          {open ? (
            <button
              type="button"
              onClick={closeTerminal}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink"
              aria-label="关闭终端"
              title="关闭终端（释放 PTY 进程）"
            >
              <PanelBottomClose className="h-4 w-4" strokeWidth={1.8} />
            </button>
          ) : null}
        </div>
        {open ? (
          notice ? (
            <div className="px-3 py-2 text-[11.5px] text-ds-muted">{notice}</div>
          ) : session ? (
            <div ref={hostRef} className="min-h-0 flex-1 p-1" data-u1-terminal-host="true" />
          ) : (
            <div className="px-3 py-3 text-[11.5px] text-ds-faint">正在启动终端会话…</div>
          )
        ) : null}
        {!open ? (
          <button
            type="button"
            onClick={openTerminal}
            className="flex h-9 w-full items-center gap-2 px-3 text-left text-[12px] font-medium text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink"
            title="打开内嵌终端（手动启动本机 shell）"
          >
            <PanelBottomOpen className="h-4 w-4" strokeWidth={1.8} />
            打开终端
          </button>
        ) : null}
      </div>
    </div>
  )
}
