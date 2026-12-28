import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react'

type UseComposerDraftOptions = { input: string; canCompose: boolean }

function resizeTextareaElement(el: HTMLTextAreaElement | null): void {
  if (!el) return
  el.style.height = '0px'
  el.style.height = `${Math.max(Math.min(el.scrollHeight, 176), 36)}px`
  el.style.overflowY = el.scrollHeight > 176 ? 'auto' : 'hidden'
}

function useTextareaWidthObserver(
  textareaRef: React.RefObject<HTMLTextAreaElement | null>,
  onResize: () => void
): void {
  useEffect(() => {
    const el = textareaRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let frame = 0
    let previousWidth = el.getBoundingClientRect().width
    const observer = new ResizeObserver(([entry]) => {
      const nextWidth = entry?.contentRect.width ?? el.getBoundingClientRect().width
      if (Math.abs(nextWidth - previousWidth) < 0.5) return
      previousWidth = nextWidth
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(onResize)
    })
    observer.observe(el)
    return () => {
      window.cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [textareaRef, onResize])
}

export function useComposerDraft({ input, canCompose }: UseComposerDraftOptions): {
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
  focused: boolean
  focusComposer: () => void
  onFocus: () => void
  onBlur: () => void
  onCompositionStart: () => void
  onCompositionEnd: () => void
  isComposingEvent: (event: ReactKeyboardEvent<HTMLTextAreaElement>) => boolean
} {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const composingRef = useRef(false)
  const [focused, setFocused] = useState(false)
  const resizeTextarea = useCallback(() => resizeTextareaElement(textareaRef.current), [])

  useLayoutEffect(() => { resizeTextarea() }, [canCompose, input, resizeTextarea])
  useTextareaWidthObserver(textareaRef, resizeTextarea)

  const focusComposer = useCallback(() => {
    window.requestAnimationFrame(() => textareaRef.current?.focus())
  }, [])

  return {
    textareaRef,
    focused,
    focusComposer,
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
    onCompositionStart: () => { composingRef.current = true },
    onCompositionEnd: () => { composingRef.current = false },
    isComposingEvent: (event) =>
      event.nativeEvent.isComposing || composingRef.current || event.keyCode === 229
  }
}
