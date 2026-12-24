import type { ReactNode } from 'react'
import { useDialog } from '../lib/dialog'

/** A panel that comes up from the bottom of a phone and sits in the middle of anything wider. */
export function Sheet({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  const dialog = useDialog(onClose)
  return (
    <div
      ref={dialog}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 outline-none backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="sheet-title"
    >
      <div onClick={(e) => e.stopPropagation()} className="pop-in safe-bottom flex max-h-[88dvh] w-full max-w-lg flex-col rounded-t-3xl bg-panel sm:rounded-3xl">
        <header className="flex shrink-0 items-center gap-3 border-b border-line py-3 pr-3 pl-5">
          <h2 id="sheet-title" className="min-w-0 flex-1 text-[20px]">
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-panel-3 hover:text-ink">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <path d="M3 3l10 10M13 3L3 13" />
            </svg>
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
      </div>
    </div>
  )
}
