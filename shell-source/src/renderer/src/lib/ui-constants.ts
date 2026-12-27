import type { CoreMemoryRecordJson } from '../agent/juscite-contract'

export const COPY_RESET_MS = 2000

export const MEMORY_CATEGORIES: CoreMemoryRecordJson['category'][] = [
  'profile',
  'preference',
  'workflow',
  'project',
  'interest',
  'matter',
  'other'
]

export const MEMORY_SCOPES: CoreMemoryRecordJson['scope'][] = ['user', 'workspace', 'project']

export const SETTINGS_INPUT_CLASS =
  'w-full min-w-0 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[14px] text-ds-ink shadow-sm focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:outline-none focus:ring-1 focus:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)]'

export const SETTINGS_SMALL_INPUT_CLASS =
  'w-full rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] text-ds-ink shadow-sm focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:outline-none focus:ring-1 focus:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)]'

export const SETTINGS_BUTTON_CLASS =
  'shrink-0 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover disabled:opacity-50'
