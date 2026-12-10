// P13-W157（K0144）：共享组卡组件——未决修订批量接受/拒绝与逐卡列表容器；
// 动作/保存面经 EditCardsSectionContext 注入（契约缺失渲染空态不崩）。
// 来源登记见 plugins/dsh-engine/PROVENANCE.md 本包节。
import { createContext, useContext, useState, type ReactNode } from 'react'

/** 现修订行子集（docs-client.js groupAgentChanges/card 行形状；U0078 契约未就绪时的最小面）。 */
export interface EditCardsRow {
  id: string
  author?: string
  type?: string
  excerpt?: string
}

/** 组卡动作与保存接口（现 decide(row, decision) + save() 的形状子集）。 */
export interface EditCardsActionFace {
  onDecide: (row: EditCardsRow, verb: 'accept' | 'reject') => Promise<void> | void
  onSave: () => Promise<void> | void
  onError?: (info: { editId: string | null; message: string }) => void
}

/** 动作面经 Context 注入（DocsPage 侧 Provider provide；组件树深层卡片免逐层透传）。 */
export const EditCardsSectionContext = createContext<EditCardsActionFace | null>(null)

/**
 * Card rendered above the per-edit EditCards when a message produced
 * multiple tracked-change proposals. Lets the user resolve every pending
 * edit in one click by firing the per-edit accept/reject endpoint for each
 * pending annotation and forwarding each response to `onResolved` so the
 * parent can bump the viewer version, persist override URLs, etc.
 *
 * This intentionally doesn't apply the optimistic DOM mutation that
 * EditCard does — bulk operations touch many edits at once and the real
 * re-render from the latest version will reconcile within a second or so.
 * （mike 原注；DSH 侧同语义：批量决定走 decide→编辑器重渲染，不做 DOM 乐观突变。）
 */
function BulkEditActions({ pending, face, actionsClassName, progressClassName }: {
  pending: EditCardsRow[]
  face: EditCardsActionFace
  actionsClassName?: string
  progressClassName?: string
}) {
  const [busy, setBusy] = useState<'accept' | 'reject' | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)

  if (pending.length === 0) return null

  const handleAll = async (verb: 'accept' | 'reject') => {
    if (busy) return
    setBusy(verb)
    setProgress({ done: 0, total: pending.length })
    try {
      // Sequential so the per-document version counter advances in a
      // predictable order and the viewer doesn't race between bumps.
      let done = 0
      for (const row of pending) {
        try {
          await face.onDecide(row, verb)
        } catch (e) {
          // fail-fast：单卡决定失败（修订定位已变化等）即停止剩余卡，
          // 具名上抛调用方显示——不静默跳过、不冒充全部完成。
          face.onError?.({ editId: row?.id ?? null, message: e instanceof Error ? e.message : String(e) })
          return
        }
        done++
        setProgress({ done, total: pending.length })
      }
      // 组卡操作保存闭环：全部决定完成后走现 save()（expectedRevision CAS 落库）。
      if (typeof face.onSave === 'function') await face.onSave()
    } catch (e) {
      face.onError?.({ editId: null, message: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(null)
      setProgress(null)
    }
  }

  return (
    <div className={actionsClassName ?? 'jd-actions'} role="group" aria-label="批量修订决定">
      <button type="button" onClick={() => { void handleAll('accept') }} disabled={!!busy}>
        {busy === 'accept' ? '正在全部接受…' : '全部接受'}
      </button>
      <button type="button" onClick={() => { void handleAll('reject') }} disabled={!!busy}>
        {busy === 'reject' ? '正在全部拒绝…' : '全部拒绝'}
      </button>
      {progress && (
        <span className={progressClassName ?? 'jd-muted'}>{progress.done}/{progress.total}</span>
      )}
    </div>
  )
}

/**
 * Wraps the bulk accept/reject card and the per-edit EditCards in a single
 * container. The bulk actions and summary stay visible in the header; the
 * individual cards follow. Viewing a change is each card's own action.
 * 契约（onDecide/onSave）缺失时渲染空态（返回 null），不崩——U0078 未就绪的降级面。
 */
export function EditCardsSection({
  pending,
  cards,
  resolvedCount = 0,
  actions,
  containerClassName,
  summaryClassName,
  actionsClassName,
  progressClassName,
}: {
  pending: EditCardsRow[]
  cards: ReactNode[]
  resolvedCount?: number
  actions?: EditCardsActionFace | null
  containerClassName?: string
  summaryClassName?: string
  actionsClassName?: string
  progressClassName?: string
}) {
  const contextFace = useContext(EditCardsSectionContext)
  const face = actions ?? contextFace
  if (!Array.isArray(cards) || cards.length === 0) return null
  if (!face || typeof face.onDecide !== 'function' || typeof face.onSave !== 'function') return null

  const pendingRows = Array.isArray(pending) ? pending.filter(row => row && row.id) : []
  const summary = pendingRows.length > 0
    ? `${pendingRows.length} 处未决修订`
    : `${resolvedCount} 处已决修订`

  return (
    <section className={containerClassName ?? 'jd-edit-cards'} data-edit-cards-section="">
      <div className={summaryClassName ?? 'jd-change-meta'}>
        <strong>{summary}</strong>
        <BulkEditActions pending={pendingRows} face={face} actionsClassName={actionsClassName} progressClassName={progressClassName} />
      </div>
      {cards}
    </section>
  )
}
