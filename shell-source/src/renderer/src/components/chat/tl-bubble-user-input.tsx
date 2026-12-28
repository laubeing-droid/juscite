import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChatBlock, UserInputAnswer, UserInputQuestion } from '../../agent/types'
import { useChatStore } from '../../store/chat-store'
import { getProvider } from '../../agent/registry'
import { MarkdownBlock } from './tl-bubble-shared'

const USER_INPUT_OTHER_LABEL = 'Other'
type UserInputBlock = Extract<ChatBlock, { kind: 'user_input' }>
type UserInputMultiState = { labels: string[]; otherOpen: boolean; otherText: string }
type UserInputUploadedFile = { attachmentId: string; name: string }
const EMPTY_MULTI: UserInputMultiState = { labels: [], otherOpen: false, otherText: '' }

function answersByQuestionId(answers: UserInputAnswer[] | undefined): Record<string, UserInputAnswer> {
  const out: Record<string, UserInputAnswer> = {}
  for (const answer of answers ?? []) out[answer.id] = answer
  return out
}

function userInputAnswerDisplayValue(answer: UserInputAnswer): string {
  if (answer.value.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(answer.value)
      if (Array.isArray(parsed) && parsed.every((v) => typeof v === 'string')) return parsed.join(', ')
    } catch {
      // fall through
    }
  }
  return answer.value || answer.label
}

function isQuestionAnswered(
  question: UserInputQuestion,
  answers: Record<string, UserInputAnswer>,
  multiState: Record<string, UserInputMultiState>,
  skippedIds: Set<string>,
  uploadsByQuestion: Record<string, UserInputUploadedFile[]>
): boolean {
  if (skippedIds.has(question.id)) return true
  if (question.kind === 'multi_choice') {
    const state = multiState[question.id]
    return (state?.labels.length ?? 0) > 0 || (state?.otherOpen && !!state.otherText.trim())
  }
  if (question.kind === 'documents') return (uploadsByQuestion[question.id]?.length ?? 0) > 0
  const answer = answers[question.id]
  if (!answer) return false
  return answer.label === USER_INPUT_OTHER_LABEL ? answer.value.trim().length > 0 : true
}

function buildSubmittedAnswers(
  questions: UserInputQuestion[],
  answers: Record<string, UserInputAnswer>,
  multiState: Record<string, UserInputMultiState>,
  skippedIds: Set<string>,
  uploadsByQuestion: Record<string, UserInputUploadedFile[]>
): { ordered: UserInputAnswer[]; skipped: string[] } {
  const skipped: string[] = []
  const ordered = questions
    .map((question) => {
      if (skippedIds.has(question.id)) { skipped.push(question.id); return null }
      if (question.kind === 'multi_choice') {
        const state = multiState[question.id] ?? EMPTY_MULTI
        const values = [...state.labels, ...(state.otherOpen && state.otherText.trim() ? [state.otherText.trim()] : [])]
        return { id: question.id, label: values.join(', '), value: JSON.stringify(values), values }
      }
      if (question.kind === 'documents') {
        const uploads = uploadsByQuestion[question.id] ?? []
        return {
          id: question.id,
          label: uploads.map((u) => u.name).join(', '),
          value: JSON.stringify(uploads.map((u) => u.attachmentId)),
          attachments: uploads
        }
      }
      return answers[question.id] ?? null
    })
    .filter((answer): answer is UserInputAnswer => answer !== null)
  return { ordered, skipped }
}

function UserInputDocumentControl({
  question, uploads, done, skipped, uploading, uploadError, onUpload, onRemove
}: {
  question: UserInputQuestion; uploads: UserInputUploadedFile[]; done: boolean; skipped: boolean
  uploading: boolean; uploadError: string | null; onUpload: (files: FileList) => void; onRemove: (attachmentId: string) => void
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <>
      {(question.accept ?? []).map((category) => (
        <div key={category} className="rounded-lg border border-dashed border-ds-border px-3 py-2 text-[12px] text-ds-muted">{category}</div>
      ))}
      {uploads.map((upload) => (
        <span key={upload.attachmentId} className="inline-flex items-center gap-1 rounded-[10px] bg-ds-card px-2 py-0.5 text-[12px] text-ds-ink">
          <span className="max-w-[200px] truncate">{upload.name}</span>
          {!done && !skipped ? (
            <button type="button" aria-label={t('userInputRemoveFile')} onClick={() => onRemove(upload.attachmentId)} className="rounded-full p-0.5 text-ds-faint hover:text-ds-ink">×</button>
          ) : null}
        </span>
      ))}
      {!done && !skipped ? (
        <label className="cursor-pointer rounded-lg border border-ds-border bg-ds-card px-3 py-2 text-[13px] text-ds-muted hover:bg-ds-hover hover:text-ds-ink">
          {uploading ? t('userInputUploading') : t('userInputAddFiles')}
          <input type="file" multiple className="hidden" disabled={uploading} onChange={(e) => { if (e.target.files) onUpload(e.target.files); e.target.value = '' }} />
        </label>
      ) : null}
      {uploadError ? <p className="text-[12px] text-red-700 dark:text-red-300">{uploadError}</p> : null}
    </>
  )
}

function UserInputOtherControl({
  multi, answer, done, skipped, onChooseOther, onMultiOther
}: {
  multi: UserInputMultiState | null; answer: UserInputAnswer | undefined; done: boolean; skipped: boolean
  onChooseOther: (value: string) => void; onMultiOther: (patch: Partial<UserInputMultiState>) => void
}): ReactElement {
  const { t } = useTranslation('common')
  const otherSelected = answer?.label === USER_INPUT_OTHER_LABEL
  const active = multi ? multi.otherOpen : otherSelected
  return (
    <>
      <button
        type="button"
        disabled={done || skipped}
        onClick={() => (multi ? onMultiOther({ otherOpen: !multi.otherOpen }) : onChooseOther(otherSelected ? answer.value : ''))}
        aria-pressed={active}
        className={`rounded-lg border px-3 py-2 text-left transition disabled:cursor-default ${
          active
            ? 'border-[color-mix(in_srgb,var(--ds-accent)_60%,transparent)] bg-[color-mix(in_srgb,var(--ds-accent)_10%,transparent)] text-ds-ink'
            : 'border-ds-border bg-ds-card text-ds-muted hover:bg-ds-hover hover:text-ds-ink'
        }`}
      >
        <span className="block text-[13px] font-semibold">{t('userInputOther')}</span>
        <span className="mt-0.5 block text-[12px] leading-5 text-ds-faint">{t('userInputOtherDescription')}</span>
      </button>
      {active && !skipped ? (
        <textarea
          rows={2}
          disabled={done}
          value={multi ? multi.otherText : answer?.value ?? ''}
          onChange={(e) => (multi ? onMultiOther({ otherText: e.target.value }) : onChooseOther(e.target.value))}
          placeholder={t('userInputCustomPlaceholder')}
          className="min-h-20 resize-y rounded-lg border border-ds-border bg-ds-card px-3 py-2 text-[13px] leading-5 text-ds-ink outline-none transition placeholder:text-ds-faint focus:border-[color-mix(in_srgb,var(--ds-accent)_60%,transparent)] disabled:cursor-default disabled:opacity-80"
        />
      ) : null}
    </>
  )
}

interface QuestionCardProps {
  question: UserInputQuestion
  index: number
  total: number
  ctrl: ReturnType<typeof useUserInputController>
  done: boolean
}

function UserInputOptionButtons({
  question, answer, multi, disabled, onChoose, onToggleMulti
}: {
  question: UserInputQuestion
  answer: UserInputAnswer | undefined
  multi: UserInputMultiState | null
  disabled: boolean
  onChoose: (label: string) => void
  onToggleMulti: (label: string) => void
}): ReactElement {
  return (
    <>
      {question.options.map((option) => {
        const selected = multi ? multi.labels.includes(option.label) : answer?.label === option.label && answer.value === option.label
        return (
          <button
            key={option.label}
            type="button"
            disabled={disabled}
            onClick={() => (multi ? onToggleMulti(option.label) : onChoose(option.label))}
            aria-pressed={selected}
            className={`rounded-lg border px-3 py-2 text-left transition disabled:cursor-default ${
              selected
                ? 'border-[color-mix(in_srgb,var(--ds-accent)_60%,transparent)] bg-[color-mix(in_srgb,var(--ds-accent)_10%,transparent)] text-ds-ink'
                : 'border-ds-border bg-ds-card text-ds-muted hover:bg-ds-hover hover:text-ds-ink'
            }`}
          >
            <span className="block text-[13px] font-semibold">{multi && selected ? '✓ ' : ''}{option.label}</span>
            <span className="mt-0.5 block text-[12px] leading-5 text-ds-faint">{option.description}</span>
          </button>
        )
      })}
    </>
  )
}

function UserInputQuestionCard({ question, index, total, ctrl, done }: QuestionCardProps): ReactElement {
  const { t } = useTranslation('common')
  const answer = ctrl.answers[question.id]
  const multi = question.kind === 'multi_choice' ? (ctrl.multiState[question.id] ?? EMPTY_MULTI) : null
  const uploads = ctrl.uploadsByQuestion[question.id] ?? []
  const skipped = ctrl.skippedIds.has(question.id)
  return (
    <div className="rounded-xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_60%,transparent)] p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-[12px] font-semibold uppercase tracking-[0.12em] text-ds-muted">{question.header}</div>
        <div className="flex items-center gap-2 text-[12px] text-ds-faint">
          {skipped ? <span>{t('userInputSkipped')}</span> : null}
          <span>{t('userInputQuestionProgress', { current: index + 1, total })}</span>
        </div>
      </div>
      <MarkdownBlock text={question.question} className="mt-1.5 text-[14px] font-medium text-ds-ink" />
      {question.note ? (
        <div className="mt-2 rounded-lg border border-dashed border-ds-border bg-ds-card px-3 py-2 text-[12px] leading-5 text-ds-muted" data-user-input-note="reference">
          <div className="font-semibold">{t('userInputNoteLabel')}</div>
          <MarkdownBlock text={question.note} className="mt-1" />
        </div>
      ) : null}
      <div className="mt-3 grid gap-2">
        <UserInputOptionButtons
          question={question} answer={answer} multi={multi} disabled={done || skipped}
          onChoose={(label) => ctrl.chooseOption(question.id, label)}
          onToggleMulti={(label) => ctrl.toggleMultiLabel(question.id, label)}
        />
        {question.kind === 'documents' ? (
          <UserInputDocumentControl
            question={question} uploads={uploads} done={done} skipped={skipped}
            uploading={ctrl.uploadingQuestionId === question.id} uploadError={ctrl.uploadError}
            onUpload={(files) => void ctrl.uploadFiles(question, files)}
            onRemove={(id) => ctrl.removeUpload(question.id, id)}
          />
        ) : (
          <UserInputOtherControl
            multi={multi} answer={answer} done={done} skipped={skipped}
            onChooseOther={(v) => ctrl.chooseOption(question.id, USER_INPUT_OTHER_LABEL, v)}
            onMultiOther={(patch) => ctrl.setMultiOther(question.id, patch)}
          />
        )}
      </div>
      {!done ? (
        <div className="mt-2 flex justify-end">
          <button type="button" onClick={() => ctrl.toggleSkipped(question.id)} className="px-1 text-[11px] text-ds-faint transition hover:text-ds-muted">
            {skipped ? t('userInputUnskip') : t('userInputSkip')}
          </button>
        </div>
      ) : null}
    </div>
  )
}

function useUserInputController(block: UserInputBlock) {
  const { t } = useTranslation('common')
  const resolveUserInput = useChatStore((s) => s.resolveUserInput)
  const activeThreadId = useChatStore((s) => s.activeThreadId)
  const [answers, setAnswers] = useState<Record<string, UserInputAnswer>>(() => answersByQuestionId(block.answers))
  const [multiState, setMultiState] = useState<Record<string, UserInputMultiState>>({})
  const [skippedIds, setSkippedIds] = useState<Set<string>>(() => new Set())
  const [uploadsByQuestion, setUploadsByQuestion] = useState<Record<string, UserInputUploadedFile[]>>({})
  const [uploadingQuestionId, setUploadingQuestionId] = useState<string | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const submittedRef = useRef(false)
  const pending = block.status === 'pending'

  useEffect(() => { setAnswers(answersByQuestionId(block.answers)) }, [block.id, block.answers])

  const uploadFiles = async (question: UserInputQuestion, files: FileList): Promise<void> => {
    if (!pending || files.length === 0) return
    const provider = getProvider()
    if (typeof provider.uploadAttachmentFile !== 'function') { setUploadError(t('runtimeUserInputUnsupported')); return }
    setUploadingQuestionId(question.id)
    setUploadError(null)
    const added: UserInputUploadedFile[] = []
    try {
      for (const file of Array.from(files)) {
        try {
          const att = await provider.uploadAttachmentFile(file, {
            name: file.name, mimeType: file.type || undefined, ...(activeThreadId ? { threadId: activeThreadId } : {})
          })
          added.push({ attachmentId: att.id, name: file.name })
        } catch { setUploadError(`${file.name}`) }
      }
    } finally { setUploadingQuestionId(null) }
    if (added.length > 0) setUploadsByQuestion((p) => ({ ...p, [question.id]: [...(p[question.id] ?? []), ...added] }))
  }

  const canSubmit = block.questions.length > 0 && block.questions.every((q) =>
    isQuestionAnswered(q, answers, multiState, skippedIds, uploadsByQuestion)
  )
  const submit = (): void => {
    if (!canSubmit || !pending || submittedRef.current) return
    submittedRef.current = true
    const { ordered, skipped } = buildSubmittedAnswers(block.questions, answers, multiState, skippedIds, uploadsByQuestion)
    void resolveUserInput(block.id, { kind: 'submit', answers: ordered, ...(skipped.length > 0 ? { skipped } : {}) })
  }
  const chooseOption = (qid: string, label: string, value = label) => setAnswers((p) => ({ ...p, [qid]: { id: qid, label, value } }))
  const toggleMultiLabel = (qid: string, label: string) => setMultiState((p) => {
    const cur = p[qid] ?? EMPTY_MULTI
    return { ...p, [qid]: { ...cur, labels: cur.labels.includes(label) ? cur.labels.filter((v) => v !== label) : [...cur.labels, label] } }
  })
  const setMultiOther = (qid: string, patch: Partial<UserInputMultiState>) => setMultiState((p) => ({ ...p, [qid]: { ...(p[qid] ?? EMPTY_MULTI), ...patch } }))
  const removeUpload = (qid: string, attachmentId: string) => setUploadsByQuestion((p) => ({ ...p, [qid]: (p[qid] ?? []).filter((u) => u.attachmentId !== attachmentId) }))
  const toggleSkipped = (qid: string) => setSkippedIds((p) => { const n = new Set(p); if (n.has(qid)) n.delete(qid); else n.add(qid); return n })
  return {
    answers, multiState, skippedIds, uploadsByQuestion, uploadingQuestionId, uploadError,
    chooseOption, toggleMultiLabel, setMultiOther, uploadFiles, removeUpload, toggleSkipped,
    canSubmit, submit, cancel: () => { if (pending) void resolveUserInput(block.id, { kind: 'cancel' }) }
  }
}

function UserInputFooter({ block, pending, canSubmit, onSubmit, onCancel }: {
  block: UserInputBlock; pending: boolean; canSubmit: boolean; onSubmit: () => void; onCancel: () => void
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <>
      {block.errorMessage ? <p className="mt-3 text-[12px] text-red-700 dark:text-red-300">{block.errorMessage}</p> : null}
      {block.answers && block.answers.length > 0 && block.status === 'submitted' ? (
        <div className="mt-3 rounded-lg bg-ds-card px-3 py-2 text-[12px] text-ds-muted">
          {block.answers.map((answer) => (
            <div key={answer.id} className="flex gap-2">
              <span className="font-mono text-ds-faint">{answer.id}</span>
              <span className="min-w-0 flex-1 break-words">{userInputAnswerDisplayValue(answer)}</span>
            </div>
          ))}
        </div>
      ) : null}
      {pending ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={!canSubmit} className="rounded-lg bg-accent px-3 py-1.5 text-[13px] font-medium text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50" onClick={onSubmit}>
            {t('userInputSubmit')}
          </button>
          <button type="button" className="rounded-lg border border-ds-border bg-ds-card px-3 py-1.5 text-[13px] font-medium text-ds-ink hover:bg-ds-hover" onClick={onCancel}>
            {t('userInputCancel')}
          </button>
        </div>
      ) : null}
    </>
  )
}

export function UserInputBubble({ block }: { block: UserInputBlock }): ReactElement {
  const { t } = useTranslation('common')
  const ctrl = useUserInputController(block)
  const bubbleRef = useRef<HTMLDivElement>(null)
  const hasRevealedRef = useRef(false)
  const pending = block.status === 'pending'
  const done = block.status !== 'pending'

  useEffect(() => {
    if (!pending || hasRevealedRef.current) return
    hasRevealedRef.current = true
    const frame = window.requestAnimationFrame(() => bubbleRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    return () => window.cancelAnimationFrame(frame)
  }, [pending])

  const statusLabel = block.status === 'submitted' ? t('userInputSubmitted')
    : block.status === 'cancelled' ? t('userInputCancelled')
      : block.status === 'error' ? t('userInputFailed') : t('userInputPending')

  return (
    <div
      ref={bubbleRef}
      aria-live={pending ? 'assertive' : 'polite'}
      className={`scroll-mt-4 rounded-[22px] border px-4 py-4 leading-6 shadow-[0_12px_30px_rgba(86,103,136,0.04)] ${
        block.status === 'error'
          ? 'border-[color-mix(in_srgb,var(--ds-danger)_50%,transparent)] bg-[var(--ds-danger-soft)]'
          : 'border-[color-mix(in_srgb,var(--ds-accent)_35%,transparent)] bg-[linear-gradient(180deg,var(--ds-approval-wash-from),var(--ds-approval-wash-to))] text-ds-ink'
      }`}
    >
      <div className="font-semibold text-accent">{t('userInputTitle')}</div>
      <p className="mt-1 text-[12px] text-ds-muted">{statusLabel}</p>
      <div className="mt-3 flex flex-col gap-4">
        {block.questions.map((question, index) => (
          <UserInputQuestionCard key={question.id} question={question} index={index} total={block.questions.length} ctrl={ctrl} done={done} />
        ))}
      </div>
      <UserInputFooter block={block} pending={pending} canSubmit={ctrl.canSubmit} onSubmit={ctrl.submit} onCancel={ctrl.cancel} />
    </div>
  )
}
