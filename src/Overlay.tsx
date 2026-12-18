import { useState, useRef, useEffect, type ReactNode } from 'react'
import { AlertTriangle, X, ArrowRight } from 'lucide-react'
export function Overlay({
  title,
  onClose,
  children,
  wide = false,
  small = false,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
  small?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const el = ref.current!,
      prior = document.activeElement as HTMLElement
    const keys = (e: KeyboardEvent) => {
      const layers = document.querySelectorAll('[role=dialog]')
      if (layers[layers.length - 1] !== el) return
      if (e.key === 'Escape') {
        e.stopImmediatePropagation()
        close.current()
      }
      if (e.key === 'Tab') {
        const items = el.querySelectorAll<HTMLElement>(
          'button:not(:disabled),textarea,input:not([hidden]),select,a[href],[tabindex="0"]',
        )
        const first = items[0],
          last = items[items.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last?.focus()
        }
        if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first?.focus()
        }
      }
    }
    window.addEventListener('keydown', keys, true)
    if (!el.contains(document.activeElement)) el.focus()
    return () => {
      window.removeEventListener('keydown', keys, true)
      prior?.focus?.({ preventScroll: true })
    }
  }, [])
  return (
    <div
      className="shade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal
        aria-label={title}
        className={'dialog ' + (wide ? 'wide ' : '') + (small ? 'mini' : '')}
      >
        <header>
          <h2>{title}</h2>
          <button className="icon" aria-label="关闭" onClick={onClose}>
            <X />
          </button>
        </header>
        <div className="body">{children}</div>
      </div>
    </div>
  )
}
export type Ask = (title: string, detail: string, action: string, danger?: boolean) => Promise<boolean>
export function useQuestion() {
  const [value, set] = useState<{
    title: string
    detail: string
    action: string
    danger: boolean
    resolve: (ok: boolean) => void
  }>()
  const ask: Ask = (title, detail, action, danger = false) =>
    new Promise((resolve) => set({ title, detail, action, danger, resolve }))
  function finish(ok: boolean) {
    value?.resolve(ok)
    set(undefined)
  }
  return {
    ask,
    question: value ? (
      <Overlay small title={value.title} onClose={() => finish(false)}>
        <div className="question">
          <AlertTriangle />
          <p>{value.detail}</p>
        </div>
        <div className="end">
          <button autoFocus onClick={() => finish(false)}>
            取消
          </button>
          <button className={value.danger ? 'red' : 'primary'} onClick={() => finish(true)}>
            {value.action}
            <ArrowRight />
          </button>
        </div>
      </Overlay>
    ) : null,
  }
}
export function Hints() {
  const [tip, set] = useState<{ x: number; y: number; text: string }>()
  useEffect(() => {
    let timer = 0
    const clear = () => {
      window.clearTimeout(timer)
      set(undefined)
    }
    const hover = (e: PointerEvent) => {
      clear()
      const el = (e.target as HTMLElement)?.closest<HTMLElement>('[data-hint]')
      if (!el || !el.dataset.hint) return
      timer = window.setTimeout(() => {
        const r = el.getBoundingClientRect()
        if (el.isConnected)
          set({
            text: el.dataset.hint!,
            x: Math.max(128, Math.min(innerWidth - 128, r.left + r.width / 2)),
            y: r.bottom + 60 > innerHeight ? r.top - 42 : r.bottom + 7,
          })
      }, 480)
    }
    window.addEventListener('pointerover', hover)
    window.addEventListener('pointerdown', clear)
    window.addEventListener('pointerout', clear)
    window.addEventListener('scroll', clear, true)
    return () => {
      clear()
      window.removeEventListener('pointerover', hover)
      window.removeEventListener('pointerout', clear)
      window.removeEventListener('pointerdown', clear)
      window.removeEventListener('scroll', clear, true)
    }
  }, [])
  return tip ? (
    <div className="hint-bubble" style={{ top: tip.y, left: tip.x }}>
      {tip.text}
    </div>
  ) : null
}
