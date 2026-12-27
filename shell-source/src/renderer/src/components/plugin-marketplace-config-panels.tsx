import type { ReactElement, ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Loader2, Plus, RefreshCw } from 'lucide-react'
import { PRODUCT_MCP_PRICING_NOTE, type ProductMcpCard } from '../lib/product-mcp-catalog'
import type { ImaConnectionStatus, PluginKind } from './plugin-marketplace-catalog'

const INPUT_CLS = 'w-full rounded-xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-bg-main)_45%,transparent)] px-3 py-2 text-[14px] text-ds-ink outline-none focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:ring-1 focus:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)]'
const CANCEL_BTN_CLS = 'inline-flex items-center gap-1.5 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover disabled:cursor-not-allowed disabled:opacity-55'
const PRIMARY_BTN_CLS = 'inline-flex items-center gap-1.5 rounded-xl bg-ds-userbubble px-3 py-2 text-[13px] font-semibold text-ds-userbubbleFg shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-55'

export function McpTokenConfigPanel({
  value, onChange, onAdd, onCancel, busy, requireToken = false, label, placeholder,
  showLabel, hideLabel, submitAddLabel, submitUpdateLabel, cancelLabel, extraBody
}: {
  value: string; onChange: (v: string) => void; onAdd: () => void; onCancel: () => void; busy: boolean
  requireToken?: boolean; label: string; placeholder: string; showLabel: string; hideLabel: string
  submitAddLabel: string; submitUpdateLabel: string; cancelLabel: string; extraBody?: ReactNode
}): ReactElement {
  const [show, setShow] = useState(false)
  return (
    <div className="rounded-2xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_95%,transparent)] p-4 shadow-sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-start">
        <div className="min-w-0 flex-1">
          <label className="block text-[12px] font-semibold text-ds-muted">{label}</label>
          <div className="relative mt-1.5">
            <input type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoComplete="off" className={`${INPUT_CLS} pr-20`} />
            <button type="button" onClick={() => setShow((v) => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-[12px] font-medium text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink">
              {show ? hideLabel : showLabel}
            </button>
          </div>
          {extraBody}
        </div>
        <div data-control-hover-root className="flex shrink-0 items-center gap-2 md:pt-5">
          <button type="button" onClick={onCancel} disabled={busy} className={CANCEL_BTN_CLS}>{cancelLabel}</button>
          <button type="button" onClick={onAdd} disabled={busy || (requireToken && !value.trim())} className={PRIMARY_BTN_CLS}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} /> : <Plus className="h-4 w-4" strokeWidth={2} />}
            {value.trim() ? submitUpdateLabel : submitAddLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

export function PrimaryLegalSourceBadge({ isPrimary, sourceLabel, setLabel, hintLabel, onSetPrimary }: {
  isPrimary: boolean; sourceLabel: string; setLabel: string; hintLabel: string; onSetPrimary: () => void
}): ReactElement {
  return (
    <>
      {isPrimary ? (
        <div className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[color-mix(in_srgb,var(--ds-bubble-user)_10%,transparent)] px-2.5 py-1 text-[12px] font-semibold text-ds-ink">
          <Check className="h-3.5 w-3.5" strokeWidth={2} />{sourceLabel}
        </div>
      ) : (
        <button type="button" onClick={onSetPrimary} className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-ds-border bg-ds-card px-2.5 py-1 text-[12px] font-medium text-ds-ink transition hover:bg-ds-hover">{setLabel}</button>
      )}
      <p className="mt-1.5 text-[11px] leading-4 text-ds-faint">{hintLabel}</p>
    </>
  )
}

export function PkulawConsoleButton(): ReactElement {
  const [consoleError, setConsoleError] = useState(false)
  const openConsole = (): void => {
    setConsoleError(false)
    void window.dsGui.nativeWindowCommand({ op: 'open', source: 'pkulaw' })
      .then(({ id }) => { if (!id) throw new Error('remote_window_open_failed'); return window.dsGui.nativeWindowCommand({ op: 'show', id }) })
      .catch(() => setConsoleError(true))
  }
  return (
    <>
      <button type="button" onClick={openConsole} className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-ds-border bg-ds-card px-2.5 py-1 text-[12px] font-medium text-ds-ink transition hover:bg-ds-hover">
        打开北大法宝控制台（内置窗口）
      </button>
      {consoleError ? <p role="status" className="mt-1.5 text-[12px]">北大法宝控制台打开失败</p> : null}
    </>
  )
}

export function ProductMcpConfigPanel({ card, token, onTokenChange, onAdd, onCancel, busy, t }: {
  card: ProductMcpCard; token: string; onTokenChange: (v: string) => void; onAdd: () => void; onCancel: () => void; busy: boolean
  t: (k: string, v?: Record<string, unknown>) => string
}): ReactElement {
  const [showKey, setShowKey] = useState(false)
  return (
    <div className="rounded-2xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_95%,transparent)] p-4 shadow-sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-start">
        <div className="min-w-0 flex-1">
          {card.authType === 'api_key' ? (
            <>
              <label className="block text-[12px] font-semibold text-ds-muted">{card.authPrompt}</label>
              <div className="relative mt-1.5">
                <input type={showKey ? 'text' : 'password'} value={token} onChange={(e) => onTokenChange(e.target.value)} placeholder={card.authEnvName ? `对应环境变量 ${card.authEnvName}（仅保存到本机凭据库）` : ''} autoComplete="off" className={`${INPUT_CLS} pr-20`} />
                <button type="button" onClick={() => setShowKey((v) => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-[12px] font-medium text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink">
                  {showKey ? t('pluginMcpPkulawTokenHide') : t('pluginMcpPkulawTokenShow')}
                </button>
              </div>
            </>
          ) : <p className="text-[12px] leading-5 text-ds-muted">免账号、免密钥：保存后默认停用，启用即可连接。</p>}
          <p className="mt-2 text-[12px] leading-5 text-ds-faint">{card.description} · {PRODUCT_MCP_PRICING_NOTE} · 保存后默认停用，启用与实测在「设置 → 连接器」。</p>
          <a className="mt-1 inline-flex items-center gap-1 text-[12px] text-ds-muted underline" href={card.source} target="_blank" rel="noreferrer">{card.source}</a>
        </div>
        <div data-control-hover-root className="flex shrink-0 items-center gap-2 md:pt-5">
          <button type="button" onClick={onCancel} disabled={busy} className={CANCEL_BTN_CLS}>{t('pluginMcpPkulawCancel')}</button>
          <button type="button" onClick={onAdd} disabled={busy || (card.needsToken && !token.trim())} className={PRIMARY_BTN_CLS}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} /> : <Plus className="h-4 w-4" strokeWidth={2} />}
            {token.trim() ? t('pluginMcpPkulawUpdate') : t('pluginMcpPkulawAdd')}
          </button>
        </div>
      </div>
    </div>
  )
}

export function ImaConfigPanel({
  loggedIn, status = loggedIn ? 'valid' : 'not_configured', statusMessage = '', knowledgeBaseCount = 0,
  loggingIn, reloggingIn, onLogin, onRelogin, onCancel, t
}: {
  loggedIn: boolean; status?: ImaConnectionStatus; statusMessage?: string; knowledgeBaseCount?: number
  loggingIn: boolean; reloggingIn: boolean; onLogin: () => void; onRelogin: () => void; onCancel: () => void
  t: (key: string, values?: Record<string, unknown>) => string
}): ReactElement {
  const badge = loggedIn ? <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-[11px] font-medium text-green-700 dark:bg-green-900/30 dark:text-green-400">{t('pluginMcpImaLoggedIn')}</span>
    : status === 'expired' ? <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-medium text-red-700 dark:bg-red-900/30 dark:text-red-400">{t('pluginMcpImaExpired')}</span>
    : status === 'network_error' ? <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">{t('pluginMcpImaUnknown')}</span> : null
  const disabled = loggingIn || reloggingIn
  return (
    <div className="rounded-2xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_95%,transparent)] p-4 shadow-sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-start">
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between"><label className="block text-[12px] font-semibold text-ds-muted">{t('pluginMcpImaTitle')}</label>{badge}</div>
          <div className="mt-2 space-y-2 text-[12px] leading-5 text-ds-faint">
            <p>{t('pluginMcpImaDesc')}</p>
            <p>{t(loggedIn ? 'pluginMcpImaReloginHint' : 'pluginMcpImaLoginHint')}</p>
            {loggedIn ? <p>{t('pluginMcpImaKnowledgeBaseCount', { count: knowledgeBaseCount })}</p> : null}
            {statusMessage ? <p className="text-red-600 dark:text-red-400">{statusMessage}</p> : null}
          </div>
        </div>
        <div data-control-hover-root className="flex shrink-0 items-center gap-2 md:pt-5">
          <button type="button" onClick={onCancel} disabled={disabled} className={CANCEL_BTN_CLS}>{t('pluginMcpPkulawCancel')}</button>
          {loggedIn ? <button type="button" onClick={onRelogin} disabled={disabled} className={CANCEL_BTN_CLS}>{reloggingIn ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} /> : <RefreshCw className="h-4 w-4" strokeWidth={1.9} />}{t('pluginMcpImaRelogin')}</button> : null}
          <button type="button" onClick={onLogin} disabled={disabled} className={PRIMARY_BTN_CLS}>
            {loggingIn ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} /> : loggedIn ? <span className="flex h-4 w-4 items-center justify-center text-green-500">✓</span> : <Plus className="h-4 w-4" strokeWidth={2} />}
            {loggedIn ? t('pluginMcpImaReconnect') : t('pluginMcpImaLogin')}
          </button>
        </div>
      </div>
    </div>
  )
}

export function CustomPluginPanel(p: {
  activeKind: PluginKind; customName: string; customDescription: string; customCommand: string; customArgs: string
  customConfig: string; customSkillBody: string; busy: boolean; onNameChange: (v: string) => void
  onDescriptionChange: (v: string) => void; onCommandChange: (v: string) => void; onArgsChange: (v: string) => void
  onConfigChange: (v: string) => void; onSkillBodyChange: (v: string) => void; onAdd: () => void
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <section className="mt-6 rounded-2xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_95%,transparent)] p-4 shadow-sm">
      <div className="grid gap-3 md:grid-cols-2">
        <input value={p.customName} onChange={(e) => p.onNameChange(e.target.value)} className={`h-10 ${INPUT_CLS}`} placeholder={t('pluginCustomName')} />
        <input value={p.customDescription} onChange={(e) => p.onDescriptionChange(e.target.value)} className={`h-10 ${INPUT_CLS}`} placeholder={t('pluginCustomDescription')} />
      </div>
      {p.activeKind === 'mcp' ? (
        <div className="mt-3 grid gap-3">
          <div className="grid gap-3 md:grid-cols-2">
            <input value={p.customCommand} onChange={(e) => p.onCommandChange(e.target.value)} className={`h-10 ${INPUT_CLS}`} placeholder={t('pluginCustomCommand')} />
            <textarea value={p.customArgs} onChange={(e) => p.onArgsChange(e.target.value)} className={`min-h-[80px] font-mono text-[13px] leading-5 ${INPUT_CLS}`} placeholder={t('pluginCustomArgs')} spellCheck={false} />
          </div>
          <textarea value={p.customConfig} onChange={(e) => p.onConfigChange(e.target.value)} className={`min-h-[120px] font-mono text-[13px] leading-5 ${INPUT_CLS}`} placeholder={t('pluginCustomMcpConfig')} spellCheck={false} />
        </div>
      ) : <textarea value={p.customSkillBody} onChange={(e) => p.onSkillBodyChange(e.target.value)} className={`mt-3 min-h-[140px] font-mono text-[13px] leading-5 ${INPUT_CLS}`} placeholder={t('pluginCustomSkillBody')} spellCheck={false} />}
      <div className="mt-3 flex justify-end">
        <button type="button" onClick={p.onAdd} disabled={p.busy} className={PRIMARY_BTN_CLS}>{p.busy ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} /> : <Plus className="h-4 w-4" strokeWidth={2} />}{t('pluginAddCustom')}</button>
      </div>
    </section>
  )
}

export function TolariaBridgePanel({ command, args, enabled, busy, onCommandChange, onArgsChange, onEnabledChange, onRegister }: {
  command: string; args: string; enabled: boolean; busy: boolean
  onCommandChange: (v: string) => void; onArgsChange: (v: string) => void; onEnabledChange: (v: boolean) => void; onRegister: () => void
}): ReactElement {
  return (
    <section className="mt-6 rounded-2xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_95%,transparent)] p-4 shadow-sm" data-tolaria-bridge-panel="1">
      <h3 className="text-[14px] font-semibold text-ds-ink">Tolaria 桥登记</h3>
      <p className="mt-1 text-[12px] text-ds-faint">单项登记 stdio 条目（只用 command/args 两字段，默认禁用；不导入外来 mcpServers，不覆盖已有其它 server）。</p>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <input value={command} onChange={(e) => onCommandChange(e.target.value)} placeholder="Tolaria 启动命令" aria-label="Tolaria 启动命令" data-tolaria-command="1" className={`h-10 ${INPUT_CLS}`} />
        <textarea value={args} onChange={(e) => onArgsChange(e.target.value)} placeholder="参数（每行一个）" aria-label="Tolaria 参数" data-tolaria-args="1" spellCheck={false} className={`min-h-[64px] font-mono text-[13px] ${INPUT_CLS}`} />
      </div>
      <label className="mt-3 inline-flex items-center gap-2 text-[12px] text-ds-muted">
        <input type="checkbox" checked={enabled} onChange={(e) => onEnabledChange(e.target.checked)} data-tolaria-enable="1" />立即启用（默认禁用，只有明确勾选才启用）
      </label>
      <div className="mt-3 flex justify-end">
        <button type="button" onClick={onRegister} disabled={busy || !command.trim()} data-tolaria-register="1" className={PRIMARY_BTN_CLS}>登记 Tolaria 桥</button>
      </div>
    </section>
  )
}
