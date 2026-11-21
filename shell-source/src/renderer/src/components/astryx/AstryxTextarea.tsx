import type { ReactElement, TextareaHTMLAttributes } from 'react'
import { cn } from '../../lib/cn'

export interface AstryxTextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string
  error?: string
  hint?: string
}

export function AstryxTextarea({
  label,
  error,
  hint,
  className,
  ...props
}: AstryxTextareaProps): ReactElement {
  return (
    <div className={cn('grid gap-1.5', className)}>
      {label ? (
        <label className="text-[13px] font-medium text-ds-ink">
          {label}
          {props.required ? <span className="ml-0.5 text-red-500">*</span> : null}
        </label>
      ) : null}
      <textarea
        className={cn(
          'min-h-[108px] w-full resize-y rounded-xl border bg-[color-mix(in_srgb,var(--ds-bg-main)_55%,transparent)] px-3 py-2.5 text-[14px] leading-6 text-ds-ink outline-none transition placeholder:text-ds-faint focus:border-[color-mix(in_srgb,var(--ds-accent)_45%,transparent)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--ds-accent)_15%,transparent)] disabled:cursor-not-allowed disabled:opacity-60',
          error ? 'border-amber-300 focus:border-amber-400 focus:ring-amber-200' : 'border-ds-border'
        )}
        {...props}
      />
      {error ? <p className="text-[12px] text-red-500">{error}</p> : null}
      {hint && !error ? <p className="text-[12px] text-ds-muted">{hint}</p> : null}
    </div>
  )
}
