import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { arranged, moved, reordered, togglePin, UNARRANGED, type Arrangement, type Standings } from '../lib/arrange'
import { leagueAvatar } from '../lib/sleeper'
import type { League } from '../lib/types'
import { page } from '../lib/scroller'
import { TeamAvatar } from './ui'

/** Within this many px of the top or bottom of the screen, a drag scrolls. */
const EDGE = 80

/** Your leagues as a list to pin and drag. Every change is kept at once. */
export function ArrangeLeagues({ leagues, arrangement, standings, onArrange, onDone }: { leagues: League[]; arrangement: Arrangement; standings: Standings; onArrange: (a: Arrangement) => void; onDone: () => void }) {
  const { smart } = arrangement
  const all = arranged(leagues, arrangement, standings)
  const pinned = all.filter((l) => arrangement.pins.includes(l.league_id))
  const rest = all.filter((l) => !arrangement.pins.includes(l.league_id))
  const group = (name: 'pins' | 'order', list: League[]) => (
    <Group list={list} fixed={!!smart && name === 'order'} pinned={name === 'pins'} onOrder={(ids) => onArrange(reordered(arrangement, name, ids))} onPin={(id) => onArrange(togglePin(arrangement, id))} />
  )
  return (
    <div>
      <p className="text-[13.5px] leading-relaxed text-muted">
        {smart ? 'Tap the pin to keep a league at the top. Smart order sorts the rest.' : 'Tap the pin to keep a league at the top. Drag the lines to move one.'}
      </p>
      {smart && (
        <button type="button" onClick={() => onArrange({ ...arrangement, smart: undefined })} className="mt-1 min-h-11 text-[13px] font-semibold text-brand hover:underline">
          Turn off smart order to move them yourself
        </button>
      )}
      {pinned.length > 0 && (
        <>
          <h3 className="mt-4 mb-2 text-[18px]">Pinned</h3>
          {group('pins', pinned)}
        </>
      )}
      {rest.length > 0 && (
        <>
          {pinned.length > 0 && <h3 className="mt-5 mb-2 text-[18px]">Everything else</h3>}
          <div className={pinned.length ? '' : 'mt-4'}>{group('order', rest)}</div>
        </>
      )}
      <div className="mt-4 grid gap-2">
        <button type="button" onClick={onDone} className="min-h-12 w-full rounded-xl bg-brand px-4 py-3 text-[15px] font-semibold text-bg transition hover:brightness-110">
          Done
        </button>
        {(arrangement.pins.length > 0 || (!smart && arrangement.order.length > 0)) && (
          <button type="button" onClick={() => onArrange(smart ? { ...arrangement, pins: [] } : UNARRANGED)} className="min-h-11 w-full rounded-xl px-4 py-2.5 text-[13.5px] font-semibold text-muted transition hover:text-ink">
            {smart ? 'Undo all pins' : 'Undo all pins and moves'}
          </button>
        )}
      </div>
    </div>
  )
}

interface Drag {
  from: number
  to: number
  dy: number
  /** Room the dragged row takes up: how far the ones it passes step aside. */
  step: number
}

function Group({ list, pinned, fixed, onOrder, onPin }: { list: League[]; pinned: boolean; /** Sorted by the app: nothing to drag. */ fixed: boolean; onOrder: (ids: string[]) => void; onPin: (id: string) => void }) {
  const box = useRef<HTMLUListElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])
  const ids = list.map((l) => l.league_id)

  const start = (e: PointerEvent<HTMLButtonElement>, from: number) => {
    if (e.button !== 0 || stop.current || !box.current) return
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    const rows = [...box.current.children] as HTMLElement[]
    const mids = rows.map((r) => r.offsetTop + r.offsetHeight / 2)
    const step = rows[from].offsetHeight + 8
    const scroller = handle.closest('.overflow-y-auto') ?? page()
    const y0 = e.clientY + scroller.scrollTop
    let y = e.clientY
    let now: Drag = { from, to: from, dy: 0, step }
    const place = () => {
      const dy = y + scroller.scrollTop - y0
      const mid = mids[from] + dy
      now = { from, dy, step, to: mids.filter((m, i) => i !== from && (i < from ? m < mid : m <= mid)).length }
      setDrag(now)
    }
    let frame = requestAnimationFrame(function edge() {
      const by = y < EDGE + 40 ? -8 : y > window.innerHeight - EDGE ? 8 : 0
      const before = scroller.scrollTop
      // Only once it's really being dragged: a handle near the edge isn't a request to scroll.
      if (by && Math.abs(now.dy) > 12 && Math.sign(by) === Math.sign(now.dy)) scroller.scrollTop += by
      if (scroller.scrollTop !== before) place()
      frame = requestAnimationFrame(edge)
    })
    const move = (ev: globalThis.PointerEvent) => {
      y = ev.clientY
      place()
    }
    const finish = (keep: boolean) => {
      cancelAnimationFrame(frame)
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', drop)
      handle.removeEventListener('pointercancel', cancel)
      stop.current = null
      setDrag(null)
      if (keep && now.to !== from) onOrder(moved(ids, from, now.to))
    }
    const drop = () => finish(true)
    const cancel = () => finish(false)
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', drop)
    handle.addEventListener('pointercancel', cancel)
    stop.current = cancel
    setDrag(now)
  }
  const nudge = (e: KeyboardEvent, from: number) => {
    const to = from + (e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0)
    if (to === from) return
    e.preventDefault()
    if (to >= 0 && to < ids.length) onOrder(moved(ids, from, to))
  }
  /** Where a row sits while another is being dragged past it. */
  const shift = (i: number) => {
    if (!drag) return undefined
    if (i === drag.from) return `translate3d(0, ${drag.dy}px, 0)`
    if (i > drag.from && i <= drag.to) return `translate3d(0, ${-drag.step}px, 0)`
    if (i < drag.from && i >= drag.to) return `translate3d(0, ${drag.step}px, 0)`
    return 'translate3d(0, 0, 0)'
  }

  return (
    <ul ref={box} className="relative space-y-2">
      {list.map((l, i) => {
        const held = drag?.from === i
        return (
          <li
            key={l.league_id}
            style={{ transform: shift(i) }}
            className={`relative flex items-center gap-1 rounded-xl py-1 pr-1 pl-1 ${held ? 'z-10 bg-panel-3 shadow-[0_16px_32px_-8px_rgb(0_0_0/0.7)] ring-1 ring-brand' : `bg-panel-2 ${drag ? 'transition-transform duration-200' : ''}`}`}
          >
            <button
              type="button"
              aria-pressed={pinned}
              aria-label={pinned ? `Unpin ${l.name}` : `Pin ${l.name}`}
              onClick={() => onPin(l.league_id)}
              className={`flex size-11 shrink-0 items-center justify-center rounded-full ${pinned ? 'text-brand' : 'text-muted hover:text-ink'}`}
            >
              <Pin on={pinned} size={20} />
            </button>
            <TeamAvatar url={leagueAvatar(l.avatar)} name={l.name} size={34} />
            <span className="min-w-0 flex-1 break-words pl-2 text-[14.5px] leading-snug font-semibold">{l.name}</span>
            {list.length > 1 && !fixed && (
              <button
                type="button"
                aria-label={`Move ${l.name}: drag, or use the up and down arrow keys`}
                onPointerDown={(e) => start(e, i)}
                onKeyDown={(e) => nudge(e, i)}
                className={`flex size-11 shrink-0 touch-none items-center justify-center text-muted hover:text-ink ${held ? 'cursor-grabbing' : 'cursor-grab'}`}
              >
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                  <path d="M3.5 6h13M3.5 10h13M3.5 14h13" />
                </svg>
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export const Pin = ({ on = true, size = 14 }: { on?: boolean; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
    <path d="M8.5 3.5h7l-1 6.5 3.5 3.5H6L9.5 10zM12 13.5V21" />
  </svg>
)

export const ArrangeButton = ({ smart, onClick }: { smart: boolean; onClick: () => void }) => (
  <button type="button" onClick={onClick} className="flex min-h-10 items-center gap-1.5 rounded-full bg-panel-3 px-4 py-2 text-[13px] font-semibold transition hover:bg-line">
    <Pin on={false} size={15} />
    {smart ? 'Pin leagues' : 'Pin or reorder'}
  </button>
)
