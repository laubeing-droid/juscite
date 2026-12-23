/* ReasoningStatusBadge — copied from upstream-reasoning frontend/components/ui/ReasoningUI.tsx
 * (20261206 clone; source registry: plugins/dsh-engine/PROVENANCE.md P04-W06).
 * Two adaptations only: no Next path-alias import (inline status metadata) and no
 * brand CSS (colors bound to the existing cases client tokens var(--ds-*)). */
export type ReasoningStatusMeta = {
  label: string
  color: string
  background: string
  border: string
}

const REASONING_STATUS_META: Record<string, ReasoningStatusMeta> = {
  awaiting_review: { label: '待复核', color: 'var(--ds-warning, #8a5a00)', background: 'var(--ds-warning-bg, #fff4d6)', border: 'var(--ds-warning, #d8a400)' },
  superseded: { label: '已失效（旧候选）', color: 'var(--ds-text-muted, #666)', background: 'var(--ds-panel, #f4f4f4)', border: 'var(--ds-border, #ccc)' },
  adopted: { label: '已采纳', color: 'var(--ds-success, #1d6b37)', background: 'var(--ds-success-bg, #e6f6ea)', border: 'var(--ds-success, #3a9b58)' },
  pending: { label: '待处理', color: 'var(--ds-text, #222)', background: 'var(--ds-panel, #fafafa)', border: 'var(--ds-border, #ccc)' },
  modified: { label: '已修订', color: 'var(--ds-accent, #1b57b5)', background: 'var(--ds-accent-soft, #e8f0ff)', border: 'var(--ds-accent, #6c9bff)' },
  rejected: { label: '已拒绝', color: 'var(--ds-danger, #b3261e)', background: 'var(--ds-danger-bg, #fdecea)', border: 'var(--ds-danger, #d9534f)' },
  validation_failed: { label: '结构校验失败', color: 'var(--ds-danger, #b3261e)', background: 'var(--ds-danger-bg, #fdecea)', border: 'var(--ds-danger, #d9534f)' },
  failed: { label: '失败', color: 'var(--ds-danger, #b3261e)', background: 'var(--ds-danger-bg, #fdecea)', border: 'var(--ds-danger, #d9534f)' },
  cancelled: { label: '已取消', color: 'var(--ds-text-muted, #666)', background: 'var(--ds-panel, #f4f4f4)', border: 'var(--ds-border, #ccc)' },
  stale_source: { label: '输入已变（旧候选）', color: 'var(--ds-warning, #8a5a00)', background: 'var(--ds-warning-bg, #fff4d6)', border: 'var(--ds-warning, #d8a400)' },
  completed: { label: '已完成，待核', color: 'var(--ds-success, #1d6b37)', background: 'var(--ds-success-bg, #e6f6ea)', border: 'var(--ds-success, #3a9b58)' },
}

export function reasoningStatusMeta(status: string): ReasoningStatusMeta {
  return REASONING_STATUS_META[status] || {
    label: status || '未知',
    color: 'var(--ds-text-muted, #666)',
    background: 'var(--ds-panel, #f4f4f4)',
    border: 'var(--ds-border, #ccc)',
  }
}

export function ReasoningStatusBadge({ status, label }: { status: string; label?: string }) {
  const meta = reasoningStatusMeta(status)
  return (
    <span
      className="status-badge"
      data-reasoning-status={status}
      style={{
        display: 'inline-block',
        padding: '1px 8px',
        borderRadius: 999,
        fontSize: 12,
        lineHeight: '20px',
        color: meta.color,
        background: meta.background,
        border: '1px solid ' + meta.border,
      }}
    >
      {label || meta.label}
    </span>
  )
}
