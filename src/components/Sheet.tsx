import type { ReactNode } from 'react'
import { Overlay } from './Overlay'

/** A panel that comes up from the bottom of a phone and sits in the middle of anything wider. */
export function Sheet({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  return (
    <Overlay onClose={onClose} aria-labelledby="sheet-title" className="flex max-h-[88dvh] max-w-lg flex-col">
      <header data-pull className="flex shrink-0 items-center gap-3 border-b border-line pt-4 pr-3 pb-3 pl-5 sm:pt-3">
        <h2 id="sheet-title" className="min-w-0 flex-1 text-[20px]">
          {title}
        </h2>
        <button type="button" onClick={onClose} aria-label="Close" className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-panel-3 hover:text-ink">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <path d="M3 3l10 10M13 3L3 13" />
          </svg>
        </button>
      </header>
      <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain">{children}</div>
    </Overlay>
  )
}
