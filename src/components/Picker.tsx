import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Sheet } from './Sheet'

export interface Choice<T> {
  value: T
  label: string
  /** A quieter line under it. */
  note?: string
  /** A picture before it. */
  icon?: ReactNode
}

interface PickerProps<T> {
  /** What's being picked: the sheet's title, and what a screen reader says. */
  label: string
  value: T
  choices: Choice<T>[]
  onChange: (value: T) => void
  /** The button's own look. */
  className?: string
  /** Short choices (weeks) side by side rather than in a list. */
  tiles?: boolean
  /** The button's words. Left out, the current choice and an arrow; null for a button laid over something else. */
  children?: ReactNode
}

/** The app's dropdown: a sheet from the bottom of a phone, a small menu under the button with a mouse. Never the browser's own. */
export function Picker<T extends string | number>({ label, value, choices, onChange, className = '', tiles, children }: PickerProps<T>) {
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState<'sheet' | 'menu' | null>(null)
  const close = () => setOpen(null)
  const now = choices.find((c) => c.value === value)
  const list = (
    <Choices
      label={label}
      value={value}
      choices={choices}
      tiles={tiles}
      onPick={(v) => {
        close()
        if (v !== value) onChange(v)
      }}
    />
  )
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={!!open}
        aria-label={`${label}: ${now?.label ?? ''}`}
        onClick={() => setOpen(open ? null : window.matchMedia('(min-width: 640px) and (pointer: fine)').matches ? 'menu' : 'sheet')}
        className={className}
      >
        {children === undefined ? (
          <>
            <span className="min-w-0 text-left break-words">{now?.label}</span>
            <Arrow />
          </>
        ) : (
          children
        )}
      </button>
      {open === 'sheet' && (
        <Sheet title={label} onClose={close}>
          <div className="p-3">{list}</div>
        </Sheet>
      )}
      {open === 'menu' && (
        <Menu at={button} onClose={close}>
          {list}
        </Menu>
      )}
    </>
  )
}

export const Arrow = ({ className = '' }: { className?: string }) => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`shrink-0 ${className}`}>
    <path d="M2.5 4.5L6 8l3.5-3.5" />
  </svg>
)

function Choices<T extends string | number>({ label, value, choices, tiles, onPick }: Pick<PickerProps<T>, 'label' | 'value' | 'choices' | 'tiles'> & { onPick: (v: T) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const typed = useRef({ text: '', at: 0 })
  const cols = Math.min(4, choices.length)
  useEffect(() => {
    // After the sheet has taken the focus for itself.
    const frame = requestAnimationFrame(() => {
      const on = box.current?.querySelector<HTMLElement>('[aria-selected="true"]') ?? box.current?.querySelector('button')
      on?.scrollIntoView({ block: 'nearest' })
      on?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [])
  const onKey = (e: KeyboardEvent) => {
    const all = [...box.current!.querySelectorAll('button')]
    const at = all.indexOf(document.activeElement as HTMLButtonElement)
    const row = tiles ? cols : 1
    const step = { ArrowDown: row, ArrowRight: 1, ArrowUp: -row, ArrowLeft: -1 }[e.key]
    let to = step ? at + step : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1
    // Typing goes to the choice that starts that way.
    if (to < 0 && !step && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const t = typed.current
      typed.current = { text: (e.timeStamp - t.at < 700 ? t.text : '') + e.key.toLowerCase(), at: e.timeStamp }
      to = choices.findIndex((c) => c.label.toLowerCase().startsWith(typed.current.text))
    }
    if (!step && to < 0) return
    e.preventDefault()
    all[Math.max(0, Math.min(all.length - 1, to))]?.focus()
  }
  return (
    <div ref={box} role="listbox" aria-label={label} onKeyDown={onKey} className={tiles ? 'grid gap-2' : 'grid gap-1'} style={tiles ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` } : undefined}>
      {choices.map((c) => {
        const on = c.value === value
        return (
          <button
            key={c.value}
            type="button"
            role="option"
            aria-selected={on}
            onClick={() => onPick(c.value)}
            className={
              tiles
                ? `tabular min-h-11 rounded-xl text-[15px] font-semibold transition sm:min-h-10 ${on ? 'bg-brand text-bg' : 'bg-panel-3 hover:bg-line'}`
                : `flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition focus-visible:-outline-offset-2 sm:min-h-10 ${on ? 'bg-brand/15' : 'hover:bg-panel-3'}`
            }
          >
            {tiles ? (
              c.label
            ) : (
              <>
                {c.icon}
                <span className="min-w-0 flex-1">
                  <span className={`block text-[14px] leading-snug font-semibold break-words ${on ? 'text-brand' : ''}`}>{c.label}</span>
                  {c.note && <span className="mt-0.5 block text-[12px] leading-snug break-words text-muted">{c.note}</span>}
                </span>
                {on && (
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 text-brand">
                    <path d="M3 8.5l3.5 3.5L13 4.5" />
                  </svg>
                )}
              </>
            )}
          </button>
        )
      })}
    </div>
  )
}

const TALLEST = 380

function Menu({ at, onClose, children }: { at: { current: HTMLElement | null }; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const latest = useRef(onClose)
  useEffect(() => {
    latest.current = onClose
  })
  useLayoutEffect(() => {
    const el = box.current
    const from = at.current
    if (!el || !from) return
    const r = from.getBoundingClientRect()
    const below = window.innerHeight - r.bottom - 14
    const above = r.top - 14
    const up = below < Math.min(el.scrollHeight, TALLEST) && above > below
    el.style.minWidth = `${Math.max(200, Math.min(r.width, 416))}px`
    el.style.maxHeight = `${Math.min(TALLEST, up ? above : below)}px`
    el.style.left = `${Math.max(8, Math.min(document.documentElement.clientWidth - el.offsetWidth - 8, r.left))}px`
    if (up) el.style.bottom = `${window.innerHeight - r.top + 6}px`
    else el.style.top = `${r.bottom + 6}px`
  }, [at])
  useEffect(() => {
    const opener = at.current
    const out = (e: Event) => {
      if (!box.current?.contains(e.target as Node) && !opener?.contains(e.target as Node)) latest.current()
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') latest.current()
    }
    const away = () => latest.current()
    document.addEventListener('pointerdown', out, true)
    document.addEventListener('scroll', out, true)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', away)
    return () => {
      document.removeEventListener('pointerdown', out, true)
      document.removeEventListener('scroll', out, true)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', away)
      opener?.focus({ preventScroll: true })
    }
  }, [at])
  // React's events stop here: a click on a choice isn't a click on whatever the button sits in.
  return createPortal(
    <div ref={box} onClick={(e) => e.stopPropagation()} className="pop-in fixed z-[60] w-max max-w-[min(26rem,calc(100vw-1rem))] overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl bg-panel-2 p-1.5 shadow-2xl ring-1 ring-line">
      {children}
    </div>,
    document.body,
  )
}
