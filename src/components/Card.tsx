// The pieces a player's card is laid out with: a titled panel, a line of label and value, a row of columns, and a fold for the longer explanation.
import { useState, type ReactNode } from 'react'

export function Block({ title, aside, bare, children }: { title: string; aside?: ReactNode; /** Without the panel behind it. */ bare?: boolean; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h3 className="font-sans text-[14px] font-semibold">{title}</h3>
        {aside && <span className="text-[11.5px] whitespace-nowrap text-faint">{aside}</span>}
      </div>
      {bare ? children : <div className="rounded-2xl bg-panel-2 px-4 py-3.5 max-[359px]:px-3">{children}</div>}
    </section>
  )
}

export function Lines({ children }: { children: ReactNode }) {
  return <dl className="tabular divide-y divide-line/50 text-[13px]">{children}</dl>
}

export function Line({ label, value, tone = '', strong }: { label: ReactNode; value: ReactNode; tone?: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 first:pt-0 last:pb-0">
      <dt className={strong ? 'font-semibold' : 'text-muted'}>{label}</dt>
      <dd className={`text-right font-semibold ${strong ? 'text-[15px]' : ''} ${tone}`}>{value}</dd>
    </div>
  )
}

export interface Column { key: string; label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: string }
/** Two or three facts side by side. */
export function Columns({ items }: { items: Column[] }) {
  return (
    <dl className="tabular grid auto-cols-fr grid-flow-col divide-x divide-line/60 text-center">
      {items.map((c) => (
        <div key={c.key} className="px-1">
          <dt className="text-[11.5px] text-faint">{c.label}</dt>
          <dd className={`mt-0.5 text-[14px] leading-tight font-semibold ${c.tone ?? ''}`}>{c.value}</dd>
          {c.sub && <dd className="mt-0.5 text-[11.5px] text-muted">{c.sub}</dd>}
        </div>
      ))}
    </dl>
  )
}

/** The longer explanation, out of the way until it's asked for. */
export function More({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mt-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex items-center gap-1.5 py-1 text-[12px] font-semibold text-muted transition hover:text-ink">
        {label}
        <svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`transition-transform ${open ? 'rotate-180' : ''}`}>
          <path d="M2 3.5l3 3 3-3" />
        </svg>
      </button>
      {open && <div className="space-y-1.5 pt-0.5 text-[12.5px] leading-relaxed text-muted">{children}</div>}
    </div>
  )
}
