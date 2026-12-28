import type { ReactNode } from 'react'
import { Overlay } from './Overlay'

/** A panel that comes up from the bottom of a phone and sits in the middle of anything wider. */
export function Sheet({ title, onClose, onBack, children }: { title: ReactNode; onClose: () => void; /** To the sheet this one was opened from. */ onBack?: () => void; children: ReactNode }) {
  return (
    <Overlay onClose={onClose} aria-labelledby="sheet-title" className="flex max-h-[88dvh] max-w-lg flex-col">
      <header data-pull className="flex shrink-0 items-center gap-3 border-b border-line pt-4 pr-3 pb-3 pl-5 sm:pt-3">
        {onBack && (
          <button type="button" onClick={onBack} aria-label="Back" className="-ml-3 flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-panel-3 hover:text-ink">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M11.5 3.5L6 9l5.5 5.5" />
            </svg>
          </button>
        )}
        <h2 id="sheet-title" className="min-w-0 flex-1 text-[20px]">
          {title}
        </h2>
        <button type="button" onClick={onClose} aria-label="Close" className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-panel-3 hover:text-ink">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <path d="M3 3l10 10M13 3L3 13" />
          </svg>
        </button>
      </header>
      <div className="min-h-0 flex-1 touch-pan-y overflow-x-hidden overflow-y-auto overscroll-contain">{children}</div>
    </Overlay>
  )
}
