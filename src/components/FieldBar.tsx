/** A win chance as field position: yard lines every ten, midfield marked, the ball where it stands. */
export function FieldBar({ win, slim }: { win: number; slim?: boolean }) {
  const at = Math.min(100, Math.max(0, win * 100))
  // Slid into place rather than resized, so a moving score costs the phone nothing.
  const slide = 'transition-transform duration-700'
  return (
    <span aria-hidden className={`relative block rounded-[4px] bg-panel-3 ${slim ? 'h-2.5' : 'h-5'}`}>
      <span className="absolute inset-0 overflow-hidden rounded-[4px]">
        <span className={`absolute inset-0 bg-brand ${slide}`} style={{ transform: `translate3d(${at - 100}%, 0, 0)` }} />
      </span>
      {[10, 20, 30, 40, 50, 60, 70, 80, 90].map((yard) => (
        <span
          key={yard}
          className={`absolute w-px ${yard === 50 ? 'inset-y-0' : slim ? 'top-0 h-[3px]' : 'top-0 h-1.5'}`}
          style={{ left: `${yard}%`, background: yard < at ? 'color-mix(in srgb, var(--color-bg) 45%, transparent)' : 'color-mix(in srgb, var(--color-ink) 38%, transparent)' }}
        />
      ))}
      {/* The marker rides a strip as wide as the bar. Cut off at the sides, or it makes whatever the bar is in scroll sideways. */}
      <span className="absolute -inset-x-1 inset-y-0 overflow-x-clip">
        <span className={`absolute inset-x-2 inset-y-0 ${slide}`} style={{ transform: `translate3d(${at}%, 0, 0)` }}>
          <span className={`absolute top-1/2 left-0 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink ring-2 ring-bg ${slim ? 'h-4 w-1.5' : 'h-7 w-2'}`} />
        </span>
      </span>
    </span>
  )
}
