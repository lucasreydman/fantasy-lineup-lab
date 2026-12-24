import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { colorsOf, pickedTheme, setTheme, THEMES, type Theme } from '../lib/themes'
import { Sheet } from './Sheet'

/** The whole screen fades from one scheme to the other, where the browser can. */
export function changeTheme(t: Theme, then: () => void) {
  const change = () => {
    setTheme(t)
    flushSync(then)
  }
  if (document.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(change)
  else change()
}

/** Pick the app's colors. Each one is shown as a small piece of the app, and the app changes behind as you tap. */
export function Colors({ onClose }: { onClose: () => void }) {
  const [on, setOn] = useState(pickedTheme)
  const group = useRef<HTMLDivElement>(null)

  const pick = (t: Theme) => {
    changeTheme(t, () => setOn(t))
  }

  return (
    <Sheet title="Colors" onClose={onClose}>
      <p className="px-5 pt-4 text-[13px] text-muted">Tap one to try it. It stays on this device.</p>
      <div
        ref={group}
        role="radiogroup"
        aria-label="Colors"
        className="grid grid-cols-2 gap-3 p-4"
        onKeyDown={(e) => {
          const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
          if (!by) return
          e.preventDefault()
          const i = (THEMES.indexOf(on) + by + THEMES.length) % THEMES.length
          pick(THEMES[i])
          group.current?.querySelectorAll<HTMLElement>('[role=radio]')[i]?.focus()
        }}
      >
        {THEMES.map((t) => (
          <Swatch key={t.id} theme={t} on={t === on} onPick={() => pick(t)} />
        ))}
      </div>
    </Sheet>
  )
}

function Swatch({ theme, on, onPick }: { theme: Theme; on: boolean; onPick: () => void }) {
  const c = colorsOf(theme)
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      tabIndex={on ? 0 : -1}
      onClick={onPick}
      className={`flex flex-col rounded-2xl p-1.5 text-left ring-2 transition ${on ? 'ring-brand' : 'ring-line hover:ring-faint'}`}
    >
      <span aria-hidden className="block w-full rounded-xl p-2.5" style={{ background: c.bg }}>
        <span className="block rounded-lg p-2.5" style={{ background: c.panel }}>
          <span className="flex items-center justify-between gap-2">
            <span className="h-2 w-12 rounded-full" style={{ background: c.ink }} />
            <span className="h-2 w-5 rounded-full" style={{ background: c.up }} />
          </span>
          <span className="mt-2 flex gap-1">
            {[c.qb, c.rb, c.wr, c.te].map((p, i) => (
              <span key={i} className="h-3.5 flex-1 rounded" style={{ background: p }} />
            ))}
          </span>
          <span className="mt-2 block h-4 rounded-full" style={{ background: c.brand }} />
        </span>
      </span>
      <span className="flex min-h-9 items-center justify-between gap-2 px-1.5 pt-1.5 pb-0.5 text-[13.5px] font-semibold">
        <span className="min-w-0">{theme.name}</span>
        {on && (
          <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="var(--color-brand)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
            <path d="M3.5 9.5l3.8 3.8L14.5 5" />
          </svg>
        )}
      </span>
    </button>
  )
}

/** The way in: what's on now, as four dots. */
export function ColorsButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 rounded-xl bg-panel-3 px-4 py-3 text-left text-[14px] font-semibold transition hover:bg-line">
      <span className="flex-1">Colors</span>
      <span aria-hidden className="flex gap-1.5">
        {['bg-bg', 'bg-brand', 'bg-up', 'bg-qb'].map((x) => (
          <span key={x} className={`size-4 rounded-full ring-1 ring-ink/25 ${x}`} />
        ))}
      </span>
    </button>
  )
}
