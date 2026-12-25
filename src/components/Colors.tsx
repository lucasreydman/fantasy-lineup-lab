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
export function Colors({ onClose, onBack }: { onClose: () => void; onBack?: () => void }) {
  const [on, setOn] = useState(pickedTheme)
  const group = useRef<HTMLDivElement>(null)

  const pick = (t: Theme) => {
    changeTheme(t, () => setOn(t))
  }

  return (
    <Sheet title="Color scheme" onClose={onClose} onBack={onBack}>
      <p className="px-5 pt-4 text-[13px] text-muted">Tap one to try it. It stays on this device.</p>
      <div
        ref={group}
        role="radiogroup"
        aria-label="Color scheme"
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
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      tabIndex={on ? 0 : -1}
      onClick={onPick}
      className={`flex flex-col rounded-2xl p-1.5 text-left ring-2 transition ${on ? 'ring-brand' : 'ring-line hover:ring-faint'}`}
    >
      <SchemePreview theme={theme} />
      <span className="flex min-h-9 items-center justify-between gap-2 px-1.5 pt-1.5 pb-0.5 text-[13.5px] font-semibold">
        <span className="min-w-0">
          {theme.name}
          {theme === THEMES[0] && <span className="block text-[11.5px] font-medium text-muted">Default</span>}
        </span>
        {on && (
          <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="var(--color-brand)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
            <path d="M3.5 9.5l3.8 3.8L14.5 5" />
          </svg>
        )}
      </span>
    </button>
  )
}

/** A small piece of the app in a scheme's colors. `small` fits in a row. */
export function SchemePreview({ theme, small = false }: { theme: Theme; small?: boolean }) {
  const c = colorsOf(theme)
  return (
    <span aria-hidden className={small ? 'block w-[74px] shrink-0 rounded-lg p-1 ring-1 ring-ink/20' : 'block w-full rounded-xl p-2.5'} style={{ background: c.bg }}>
      <span className={`block ${small ? 'rounded-[5px] p-1' : 'rounded-lg p-2.5'}`} style={{ background: c.panel }}>
        <span className="flex items-center justify-between gap-2">
          <span className={`rounded-full ${small ? 'h-1 w-6' : 'h-2 w-12'}`} style={{ background: c.ink }} />
          <span className={`rounded-full ${small ? 'h-1 w-3' : 'h-2 w-5'}`} style={{ background: c.up }} />
        </span>
        <span className={`flex ${small ? 'mt-1 gap-0.5' : 'mt-2 gap-1'}`}>
          {[c.qb, c.rb, c.wr, c.te].map((p, i) => (
            <span key={i} className={`flex-1 ${small ? 'h-2 rounded-[2px]' : 'h-3.5 rounded'}`} style={{ background: p }} />
          ))}
        </span>
        <span className={`block rounded-full ${small ? 'mt-1 h-2' : 'mt-2 h-4'}`} style={{ background: c.brand }} />
      </span>
    </span>
  )
}
