import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import type { LegalConsent } from '@shared/app-settings-types'
import { LEGAL_PUBLICATION, hasCurrentLegalConsent, needsLegalConsent, type LegalPublication } from '@shared/legal-documents'
import { rendererRuntimeClient } from '../agent/runtime-client'

function LegalText({ publication, view = 'agreement' }: { publication: LegalPublication; view?: string }): ReactElement {
  const draft = publication.status === 'draft'
  return view === 'privacy' ? <section className="rounded-md border border-ds-border p-4"><h3 className="mb-2 font-medium">隐私说明{draft ? '草案' : ''}全文</h3><p className="whitespace-pre-line text-[13px] leading-7 text-ds-ink">{publication.privacyText}</p></section> : <>{(view === 'disclaimer' ? publication.disclaimerSections : publication.sections).map(section => <section key={section.title} data-legal-kind={section.kind} className={'rounded-md border border-ds-border p-4 ' + (section.kind === 'normal' ? '' : 'border-l-4 bg-ds-subtle')}><h3 className="mb-2 text-[15px] font-medium text-ds-ink">{section.kind === 'deployment' ? '部署注意 · ' : section.kind === 'tax' ? '税费注意 · ' : ''}{section.title}</h3><p className="text-[13px] leading-7 text-ds-ink">{section.body}</p></section>)}</>
}

function FormalConsentActions({ publication, onSave, onDefer }: { publication: LegalPublication; onSave: (consent: LegalConsent) => Promise<void>; onDefer?: () => void }): ReactElement {
  const [checked, setChecked] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  return <div className="space-y-3"><label className="flex items-start gap-2 text-[13px]"><input type="checkbox" aria-label="同意当前版本协议" checked={checked} disabled={busy} onChange={event => setChecked(event.target.checked)} />我已阅读并同意此版本用户协议与免责声明。</label>{error && <p role="alert" className="text-[13px]">同意尚未保存：{error}</p>}<div className="flex gap-2"><button disabled={!checked || busy} className="rounded-md border border-ds-border bg-ds-ink px-3 py-2 text-[13px] text-ds-main disabled:opacity-40" onClick={() => { setBusy(true); setError(''); void onSave({ version: publication.version, acceptedAt: new Date().toISOString(), kind: 'accepted' }).catch(error => setError(error instanceof Error ? error.message : '请重试')).finally(() => setBusy(false)) }}>{busy ? '正在保存同意…' : '同意并保存'}</button>{onDefer && <button data-legal-defer disabled={busy} className="rounded-md border border-ds-border px-3 py-2 text-[13px]" onClick={onDefer}>暂不确认</button>}</div></div>
}

/** Same native settings owner for initial consent, restarts and publication changes. */
export function LegalConsentBoundary({ children, publication = LEGAL_PUBLICATION }: { children: ReactNode; publication?: LegalPublication }): ReactElement {
  const [pending, setPending] = useState(publication.status === 'approved'), [loading, setLoading] = useState(publication.status === 'approved'), [problem, setProblem] = useState(''), [notice, setNotice] = useState(''), [retry, setRetry] = useState(0)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (publication.status !== 'approved') { setPending(false); setLoading(false); return }
    let live = true; setLoading(true); setProblem('')
    void rendererRuntimeClient.getSettings({ forceRefresh: true }).then(settings => { if (live) setPending(needsLegalConsent(publication, settings.legalConsent)) }).catch(error => { if (live) { setProblem(error instanceof Error ? error.message : '无法读取本机同意记录'); setPending(true) } }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [publication, retry])
  useEffect(() => {
    if (!pending || loading) return
    const previous = document.activeElement as HTMLElement | null
    // #198：试焦此前只在 rAF 里单次执行，布局竞速失败（getClientRects 为空）即静默放弃，
    // 冷启动焦点滞留 body、首 Tab 逃出遮罩；Escape 只挂面板 onKeyDown，点遮罩夺焦后
    // 事件不经过面板、按 Escape 无任何反应。修复＝有界重试（250ms tick、4s 预算，
    // 已在框内不夺焦）＋ window 级 Escape 兜底：焦点在面板内时仍由面板 onKeyDown
    // 处理（此处让位防双触发），焦点在面板外（body/标题栏等）时走「暂不确认」。
    const focus = (): void => { window.requestAnimationFrame(() => {
      if (!panel.current?.getClientRects().length || panel.current.contains(document.activeElement)) return
      panel.current.querySelector<HTMLElement>('h2')?.focus()
    }) }
    focus()
    const retry = window.setInterval(focus, 250)
    window.setTimeout(() => window.clearInterval(retry), 4000)
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || panel.current?.contains(document.activeElement)) return
      event.preventDefault()
      panel.current?.querySelector<HTMLButtonElement>('button[data-legal-defer]:not(:disabled)')?.click()
    }
    window.addEventListener('juscite:access-state-refreshed', focus)
    window.addEventListener('keydown', escape)
    return () => { window.clearInterval(retry); window.removeEventListener('juscite:access-state-refreshed', focus); window.removeEventListener('keydown', escape); if (previous?.isConnected) previous.focus() }
  }, [pending, loading])
  if (publication.status === 'draft') return <>{children}</>
  return <div className="flex h-full min-h-0 flex-col">{notice && <p role="status" className="border-b border-ds-border bg-ds-main p-3 text-[13px] text-ds-ink">{notice}</p>}{!pending && !loading && children}{pending && !loading && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 p-5"><div ref={panel} role="dialog" aria-modal="true" aria-label="当前版本用户协议与免责" className="max-h-[88vh] w-full max-w-3xl space-y-4 overflow-y-auto rounded-lg border border-ds-border bg-ds-main p-6 text-ds-ink" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.currentTarget.querySelector<HTMLButtonElement>('button[data-legal-defer]:not(:disabled)')?.click() } else if (event.key === 'Tab') { const nodes = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),a[href]')]; if (!nodes.length) return; const first = nodes[0], last = nodes.at(-1); if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget.querySelector('h2'))) { event.preventDefault(); last?.focus() } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() } } }}><h2 tabIndex={-1} className="text-lg font-semibold outline-none">用户协议与免责 · {publication.version}</h2><p className="text-[13px] text-ds-muted">请阅读此版本全文。未确认不会生成同意记录，可稍后在设置中查阅。</p><LegalText publication={publication} /><LegalText publication={publication} view="disclaimer" /><LegalText publication={publication} view="privacy" />{problem ? <div className="space-y-3"><p role="alert">{problem}；当前没有写入同意记录。</p><button className="rounded-md border border-ds-border px-3 py-2" onClick={() => setRetry(value => value + 1)}>重试读取</button><button data-legal-defer className="ml-2 rounded-md border border-ds-border px-3 py-2" onClick={() => setPending(false)}>暂不确认</button></div> : <FormalConsentActions key={publication.version} publication={publication} onDefer={() => setPending(false)} onSave={async consent => { const settings = await rendererRuntimeClient.setSettings({ legalConsent: consent }); if (settings.nativeAudit?.recorded === false) setNotice('同意记录已保存在本机，但审计记录未写入：' + (settings.nativeAudit.code || '审计通道不可用')); setPending(false) }} />}</div></div>}</div>
}

export function LegalSettingsSection({ ctx, publication = LEGAL_PUBLICATION }: { ctx: Record<string, any>; publication?: LegalPublication }): ReactElement {
  const [version, setVersion] = useState(''), [view, setView] = useState('agreement'), [checked, setChecked] = useState(false)
  const [notices, setNotices] = useState(''), [noticeError, setNoticeError] = useState(''), [loadingNotices, setLoadingNotices] = useState(false)
  useEffect(() => { void window.dsGui.getAppVersion().then(setVersion).catch(() => setVersion('版本暂不可读')) }, [])
  const consent = ctx.form.legalConsent, draft = publication.status === 'draft', current = draft ? consent?.version === publication.version && consent.kind === 'draft-read' : hasCurrentLegalConsent(publication, consent)
  return <div className="space-y-5" data-legal-documents>
    <div><h2 className="text-lg font-semibold text-ds-ink">用户协议与免责</h2><p className="mt-2 text-[13px] text-ds-muted">Juscite {version} · 作者 laubeing-droid · 文本版本 {publication.version}</p><a className="text-[13px] text-ds-muted underline" href="https://github.com/laubeing-droid/juscite" target="_blank" rel="noreferrer">项目主页</a></div>
    <p role="status" className="border-l-2 border-ds-border p-3 text-[13px] leading-6 text-ds-ink">{draft ? '草案，待业主与法务定稿。阅读记录仅表示已阅读此草案，不构成正式协议同意，也不会限制正常作业。' : '当前版本正式文本。草案阅读与旧版同意不代表已同意此版本。'}</p>
    <div role="tablist" aria-label="协议全文" className="flex flex-wrap gap-2">{[['agreement', '用户协议'], ['privacy', '隐私说明'], ['disclaimer', '免责声明']].map(([id, title]) => <button key={id} role="tab" aria-selected={view === id} className="rounded-md border border-ds-border px-3 py-2 text-[13px]" onClick={() => setView(id)}>{title}{draft ? '草案' : ''}</button>)}</div>
    <LegalText publication={publication} view={view} />
    <section className="space-y-3 rounded-md border border-ds-border p-4"><h3 className="font-medium">随附第三方许可声明</h3><button disabled={loadingNotices} className="rounded-md border border-ds-border px-3 py-2 text-[13px] disabled:opacity-40" onClick={() => { setLoadingNotices(true); setNoticeError(''); const native = window.dsGui as unknown as { getBundledNotices?: () => Promise<{ text: string; source: string }> }; void (async () => { if (!native.getBundledNotices) throw new Error('随附声明读取通道尚未装配，请勿将空白当作无许可义务。'); const value = await native.getBundledNotices(); setNotices(value.text) })().catch(error => setNoticeError(error.message)).finally(() => setLoadingNotices(false)) }}>查看随附第三方许可声明</button>{noticeError && <p role="alert" className="text-[13px]">{noticeError}</p>}{notices && <pre aria-label="随附第三方许可声明全文" className="max-h-[500px] overflow-auto whitespace-pre-wrap break-words rounded-md bg-ds-subtle p-3 text-[12px] leading-6 text-ds-ink">{notices}</pre>}</section>
    <section className="rounded-md border border-ds-border p-4"><h3 className="mb-3 font-medium">{draft ? '版本阅读记录' : '协议同意记录'}</h3>{current ? <p role="status" className="text-[13px] text-ds-muted">{draft ? '已阅读此版本草案' : '已同意此版本协议'} · {consent.acceptedAt}</p> : draft ? <><p className="mb-3 text-[13px] text-ds-muted">{consent ? '草案版本已更新，原记录不代表已阅读当前版本。' : '当前版本尚无阅读记录。'}</p><label className="flex items-start gap-2 text-[13px]"><input type="checkbox" aria-label="确认已阅读草案" checked={checked} onChange={event => setChecked(event.target.checked)} />我已阅读此版本草案，知悉它尚未正式定稿。</label><button className="mt-3 rounded-md border border-ds-border px-3 py-2 text-[13px] disabled:opacity-40" disabled={!checked} onClick={() => { ctx.update({ legalConsent: { version: publication.version, acceptedAt: new Date().toISOString(), kind: 'draft-read' } }); setChecked(false) }}>记录已阅读草案</button></> : <FormalConsentActions key={publication.version} publication={publication} onSave={async legalConsent => { await ctx.saveModelSettings({ legalConsent }, false) }} />}</section>
  </div>
}
