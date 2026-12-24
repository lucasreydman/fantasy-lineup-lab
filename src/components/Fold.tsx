import type { ReactNode } from 'react'

/** A section behind one tap: the question it answers, and the short answer, stay in view. */
export function Fold({ title, note, answer, children }: { title: string; note?: string; answer?: ReactNode; children: ReactNode }) {
  return (
    <details className="group rounded-2xl bg-panel ring-1 ring-line">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl px-4 py-3 transition hover:bg-panel-2 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold tracking-tight">{title}</span>
          {note && <span className="block text-[11.5px] leading-snug text-muted">{note}</span>}
          {answer && <span className="mt-1 block break-words text-[12.5px]">{answer}</span>}
        </span>
        <span aria-hidden className="shrink-0 text-[18px] leading-none text-muted transition-transform group-open:rotate-90">
          ›
        </span>
      </summary>
      <div className="border-t border-line p-4">{children}</div>
    </details>
  )
}
