import { useState, type ReactElement, type ReactNode } from 'react'
import { ensureStepUp } from '../agent/runtime-request'
import { Eye, EyeOff } from 'lucide-react'
import { AstryxButton } from './astryx/AstryxButton'
import { AstryxInput } from './astryx/AstryxInput'
import { AstryxToggle } from './astryx/AstryxToggle'

export type InlineNotice = {
  tone: 'success' | 'error' | 'info'
  message: string
}

async function revealSecretWithAudit(): Promise<string> {
  if (!await ensureStepUp()) throw new Error('请先完成身份验证，密钥保持隐藏。')
  const native = window.dsGui as unknown as {
    recordSensitiveAction?: (action: 'credential-reveal') => Promise<{ recorded: boolean; code?: string }>
  }
  if (!native.recordSensitiveAction) throw new Error('显示凭据的原生审计通道尚未装配，密钥保持隐藏。')
  const receipt = await native.recordSensitiveAction('credential-reveal')
  if (receipt.code?.startsWith('access_')) throw new Error('身份验证已失效，密钥保持隐藏。')
  return receipt.recorded ? '' : '此次显示操作未写入审计：' + (receipt.code || '审计通道不可用')
}

type SecretInputProps = {
  value: string
  onChange: (value: string) => void
  visible: boolean
  onToggleVisibility: () => void
  placeholder?: string
  autoComplete?: string
  invalid?: boolean
  showLabel: string
  hideLabel: string
  className?: string
}

export function SecretInput({
  value, onChange, visible, onToggleVisibility, placeholder, autoComplete,
  invalid = false, showLabel, hideLabel, className = ''
}: SecretInputProps): ReactElement {
  const [revealBusy, setRevealBusy] = useState(false)
  const [revealNotice, setRevealNotice] = useState('')
  const toggle = async (): Promise<void> => {
    if (visible) { onToggleVisibility(); return }
    setRevealBusy(true); setRevealNotice('')
    try {
      const warning = await revealSecretWithAudit()
      if (warning) setRevealNotice(warning)
      onToggleVisibility()
    } catch (error) {
      setRevealNotice(error instanceof Error ? error.message : '显示凭据操作未完成。')
    } finally {
      setRevealBusy(false)
    }
  }
  return (
    <>
      <AstryxInput
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        className={className}
        invalid={invalid}
        endAdornment={
          <AstryxButton type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={visible ? hideLabel : showLabel} title={visible ? hideLabel : showLabel} disabled={revealBusy} onClick={() => void toggle()}>
            {visible ? <EyeOff className="h-4 w-4" strokeWidth={1.75} /> : <Eye className="h-4 w-4" strokeWidth={1.75} />}
          </AstryxButton>
        }
      />
      {revealNotice && <p role="alert" className="mt-1 text-[12px] leading-5 text-ds-muted">{revealNotice}</p>}
    </>
  )
}

export function SectionJumpButton({
  label,
  onClick
}: {
  label: string
  onClick: () => void
}): ReactElement {
  return (
    <AstryxButton variant="ghost" size="sm" onClick={onClick}>
      {label}
    </AstryxButton>
  )
}

export function InlineNoticeView({
  notice
}: {
  notice: InlineNotice
}): ReactElement {
  const className =
    notice.tone === 'error'
      ? 'border-red-300/80 bg-red-50 text-red-800 dark:border-red-800/70 dark:bg-red-950/25 dark:text-red-200'
      : notice.tone === 'success'
        ? 'border-emerald-300/80 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/25 dark:text-emerald-200'
        : 'border-ds-border bg-[color-mix(in_srgb,var(--ds-bg-main)_50%,transparent)] text-ds-muted'

  return (
    <div
      role={notice.tone === 'error' ? 'alert' : 'status'}
      aria-live={notice.tone === 'error' ? 'assertive' : 'polite'}
      className={`rounded-xl border px-3 py-2 text-[12.5px] leading-5 ${className}`}
    >
      {notice.message}
    </div>
  )
}

export function SettingsCard({
  title,
  children,
  className = ''
}: {
  title: string
  children: ReactNode
  className?: string
}): ReactElement {
  return (
    <section
      data-control-hover-root
      className={`min-w-0 max-w-full rounded-2xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_95%,transparent)] shadow-sm shadow-black/5 dark:shadow-black/25 ${className}`}
    >
      <div className="border-b border-ds-border-muted px-5 py-3">
        <h2 className="text-[16px] font-semibold text-ds-ink">{title}</h2>
      </div>
      <div className="divide-y divide-ds-border-muted px-2 py-1">{children}</div>
    </section>
  )
}

export function SettingRow({
  title,
  description,
  control,
  wideControl = false
}: {
  title: string
  description?: string
  control: ReactNode
  wideControl?: boolean
}): ReactElement {
  return (
    <div
      data-control-hover-target
      className={`flex min-w-0 gap-3 rounded-[12px] px-3 py-4 hover:z-[3] focus-within:z-[3] ${
        wideControl
          ? 'flex-col sm:gap-3.5'
          : 'flex-col sm:flex-row sm:items-start sm:justify-between sm:gap-8'
      }`}
    >
      <div className={`min-w-0 ${wideControl ? 'w-full max-w-none shrink-0' : 'flex-1'}`}>
        <div className="text-[14px] font-semibold text-ds-ink">{title}</div>
        {description ? (
          <p className="mt-0.5 text-[13px] leading-relaxed text-ds-muted">{description}</p>
        ) : null}
      </div>
      <div className={`w-full min-w-0 ${wideControl ? '' : 'sm:max-w-[420px]'}`}>{control}</div>
    </div>
  )
}

export function Toggle({
  checked,
  onChange,
  disabled = false
}: {
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
}): ReactElement {
  return <AstryxToggle checked={checked} onChange={onChange} disabled={disabled} />
}
