/** A win chance as field position: yard lines every ten, midfield marked, the ball where it stands. */
export function FieldBar({ win, slim }: { win: number; slim?: boolean }) {
  const at = Math.min(100, Math.max(0, win * 100))
  return (
    <span aria-hidden className={`relative block rounded-[4px] bg-panel-3 ${slim ? 'h-2.5' : 'h-5'}`}>
      <span className="absolute inset-y-0 left-0 rounded-[4px] bg-brand transition-[width] duration-500" style={{ width: `${at}%` }} />
      {[10, 20, 30, 40, 50, 60, 70, 80, 90].map((yard) => (
        <span
          key={yard}
          className={`absolute w-px ${yard === 50 ? 'inset-y-0' : slim ? 'top-0 h-[3px]' : 'top-0 h-1.5'}`}
          style={{ left: `${yard}%`, background: yard < at ? 'color-mix(in srgb, var(--color-bg) 45%, transparent)' : 'color-mix(in srgb, var(--color-ink) 38%, transparent)' }}
        />
      ))}
      <span
        className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink ring-2 ring-bg transition-[left] duration-500 ${slim ? 'h-4 w-1.5' : 'h-7 w-2'}`}
        style={{ left: `clamp(4px, ${at}%, calc(100% - 4px))` }}
      />
    </span>
  )
}
