import { useRef, type AriaAttributes, type ReactNode, type TouchEvent } from 'react'
import { createPortal } from 'react-dom'
import { useDialog } from '../lib/dialog'
import { useLeave } from '../lib/leave'

/** Pulled down this far, or flicked this fast (px per ms), it closes. */
const FAR = 110
const FAST = 0.5

/**
 * What every dialog sits on: the dimmed page behind, and a panel that slides up from the bottom of a phone (or
 * appears in the middle of anything wider) and leaves the way it came. On a phone its top edge can be pulled down to
 * close it. Portaled, with React's own events stopped here: rows open dialogs, and a tap in one must never reach the
 * row underneath.
 */
export function Overlay({ onClose, className = '', children, ...aria }: { onClose: () => void; className?: string; children: ReactNode } & Pick<AriaAttributes, 'aria-label' | 'aria-labelledby'>) {
  const dialog = useDialog(onClose)
  const panel = useRef<HTMLDivElement>(null)
  const scrim = useRef<HTMLDivElement>(null)
  useLeave(dialog)

  const pull = useRef<{ y: number; at: number; by: number } | null>(null)
  const start = (e: TouchEvent) => {
    e.stopPropagation()
    if (e.touches.length === 1 && (e.target as Element).closest('[data-pull]')) pull.current = { y: e.touches[0].clientY, at: e.timeStamp, by: 0 }
  }
  const move = (e: TouchEvent) => {
    if (!pull.current || !panel.current) return
    pull.current.by = Math.max(0, e.touches[0].clientY - pull.current.y)
    panel.current.style.transition = 'none'
    panel.current.style.transform = `translate3d(0, ${pull.current.by}px, 0)`
    // The page behind comes back into the light as the panel goes.
    if (scrim.current) scrim.current.style.opacity = String(1 - (0.8 * pull.current.by) / panel.current.offsetHeight)
  }
  const end = (e: TouchEvent) => {
    const p = pull.current
    pull.current = null
    if (!p || !p.by || !panel.current) return
    if (p.by > FAR || (p.by > 20 && p.by / (e.timeStamp - p.at) > FAST)) return onClose()
    panel.current.style.transition = 'transform 300ms var(--ease-glide)'
    panel.current.style.transform = ''
    if (scrim.current) scrim.current.style.opacity = ''
  }

  return createPortal(
    <div
      ref={dialog}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex touch-none items-end justify-center outline-none sm:items-center sm:p-4"
      onClick={(e) => {
        e.stopPropagation()
        onClose()
      }}
      onTouchStart={start}
      onTouchMove={move}
      onTouchEnd={end}
      onTouchCancel={end}
      onDragStart={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      {...aria}
    >
      <div ref={scrim} className="scrim absolute inset-0 bg-black/65 transition-opacity duration-75" />
      <div ref={panel} onClick={(e) => e.stopPropagation()} className={`sheet safe-bottom relative w-full rounded-t-3xl bg-panel sm:rounded-3xl ${className}`}>
        <span data-pull aria-hidden className="absolute inset-x-0 top-0 z-10 flex h-5 justify-center pt-2 sm:hidden">
          <span className="h-1 w-9 rounded-full bg-faint/50" />
        </span>
        {children}
      </div>
    </div>,
    document.body,
  )
}
