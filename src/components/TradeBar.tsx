import { useEffect, useMemo, useRef, useState } from 'react'
import type { Flag } from '../lib/flags'
import type { Player } from '../lib/types'
import { shortName } from './PlayerRow'
import { MARKET, PickBadge, pickLabel, pickOf } from './unit'
import { fmt1, InjuryTag, PlayerAvatar, PosText } from './ui'

interface SideProps {
  title: string
  subtitle: string
  selected: string[]
  pool: string[]
  players: Map<string, Player>
  onAdd: (id: string) => void
  onRemove: (id: string) => void
  flagsFor: (id: string) => Flag[]
  onOpen: (id: string) => void
  points: (id: string) => number | null
  span: string
  /** Dynasty: the picks this side can send, what each is worth, and whose they are. */
  picks?: string[]
  worth?: (id: string) => number
  nameOf: (id: number) => string
  owner: number
}

const DOT: Record<string, string> = { danger: 'bg-down', warn: 'bg-warn' }

const POS_ORDER = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']

function TradeSide({ title, subtitle, selected, pool, players, onAdd, onRemove, flagsFor, onOpen, points, span, picks, worth, nameOf, owner }: SideProps) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [showPicks, setShowPicks] = useState(false)
  const onPicks = showPicks && !!picks?.length
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const options = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return pool
      .filter((id) => !selected.includes(id))
      .map((id) => ({ id, p: players.get(id), pts: points(id) }))
      .filter(({ p, id }) => !needle || `${p?.first} ${p?.last} ${p?.team} ${p?.pos}`.toLowerCase().includes(needle) || id === needle)
      .sort((a, b) => {
        const pa = POS_ORDER.indexOf(a.p?.pos ?? '')
        const pb = POS_ORDER.indexOf(b.p?.pos ?? '')
        return (pa < 0 ? 99 : pa) - (pb < 0 ? 99 : pb) || (b.pts ?? 0) - (a.pts ?? 0) || (a.p?.last ?? '').localeCompare(b.p?.last ?? '')
      })
  }, [pool, selected, players, q, points])

  return (
    <div className="relative min-w-0 flex-1">
      <div className={`mb-2 flex flex-wrap items-baseline gap-x-2 ${title === 'You send' ? 'max-md:min-h-6 max-md:pr-24' : ''}`}>
        <span className="text-[12px] font-semibold text-muted">{title}</span>
        <span className="min-w-0 break-words text-[11px] text-faint">{subtitle}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {selected.map((id) => {
          const p = players.get(id)
          const pick = pickOf(id)
          if (pick)
            return (
              <span key={id} className="pop-in flex items-center gap-2 rounded-full bg-panel-2 py-1 pr-1 pl-1 text-[13px]">
                <PickBadge round={pick.round} size={24} />
                <span className="min-w-0 font-medium break-words">{pickLabel(pick, nameOf, owner)}</span>
                <button type="button" onClick={() => onRemove(id)} aria-label="Remove" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted hover:bg-line hover:text-ink">
                  ×
                </button>
              </span>
            )
          const worst = flagsFor(id)[0]
          return (
            <span key={id} className="pop-in flex items-center gap-2 rounded-full bg-panel-2 py-1 pr-1 pl-1 text-[13px]">
              <button
                type="button"
                onClick={() => onOpen(id)}
                title={worst ? `${worst.label}: tap for news` : 'News and details'}
                className="flex items-center gap-2 rounded-full text-left hover:underline decoration-faint underline-offset-2"
              >
                <span className="relative">
                  <PlayerAvatar id={id} pos={p?.pos ?? ''} size={24} />
                  {worst && DOT[worst.level] && (
                    <span className={`absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-panel-3 ${DOT[worst.level]}`} />
                  )}
                </span>
                <span className="font-medium">{shortName(p, id)}</span>
                <PosText pos={p?.pos ?? ''} />
              </button>
              <button
                type="button"
                onClick={() => onRemove(id)}
                aria-label="Remove"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted hover:bg-line hover:text-ink"
              >
                ×
              </button>
            </span>
          )
        })}
        <div ref={ref}>
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="flex h-8 items-center gap-1.5 rounded-full border border-dashed border-line px-3 text-[13px] text-muted transition hover:border-brand hover:text-brand"
          >
            <span className="text-base leading-none">+</span> {picks?.length ? 'Add player or pick' : 'Add player'}
          </button>
          {open && (
            <div className="pop-in absolute top-full right-0 left-0 z-10 mt-2 max-w-80 overflow-hidden rounded-xl bg-panel-2 shadow-2xl ring-1 ring-line">
              <div className="flex items-center border-b border-line">
                <input
                  autoFocus
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={onPicks ? 'Search picks…' : 'Search roster…'}
                  className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-[13px] outline-none placeholder:text-faint"
                />
                <button type="button" onClick={() => setOpen(false)} className="px-3 py-2.5 text-[13px] font-semibold text-brand hover:underline">
                  Done
                </button>
              </div>
              {!!picks?.length && (
                <div className="flex gap-1 px-3 pt-2">
                  {['Players', 'Draft picks'].map((label, i) => (
                    <button key={label} type="button" aria-pressed={onPicks === !!i} onClick={() => setShowPicks(!!i)} className={`flex-1 rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${onPicks === !!i ? 'bg-panel-3 text-ink ring-1 ring-faint/60' : 'text-muted hover:text-ink'}`}>
                      {label}
                    </button>
                  ))}
                </div>
              )}
              <div className="px-3 pt-2 pb-1 text-right text-[11px] text-faint">{onPicks ? 'Long-term value' : `Proj pts, ${span}`}</div>
              <div className="max-h-56 overflow-x-hidden overflow-y-auto">
                {onPicks &&
                  picks!
                    .filter((id) => !selected.includes(id) && pickLabel(pickOf(id)!, nameOf, owner).toLowerCase().includes(q.trim().toLowerCase()))
                    .map((id) => (
                      <button key={id} type="button" onClick={() => onAdd(id)} className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] hover:bg-panel-3">
                        <PickBadge round={pickOf(id)!.round} size={26} />
                        <span className="min-w-0 flex-1 break-words">{pickLabel(pickOf(id)!, nameOf, owner)}</span>
                        <span className="tabular shrink-0 font-semibold">{MARKET.n(worth?.(id) ?? 0)}</span>
                      </button>
                    ))}
                {!onPicks && options.length === 0 && <div className="px-3 py-3 text-[12px] text-faint">No players</div>}
                {!onPicks && options.map(({ id, p, pts }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      onAdd(id)
                      setQ('')
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] hover:bg-panel-3"
                  >
                    <PlayerAvatar id={id} pos={p?.pos ?? ''} size={26} />
                    <span className="min-w-0 flex-1 break-words">{p ? `${p.first} ${p.last}` : id}</span>
                    <span className="text-[11px]">
                      <PosText pos={p?.pos ?? ''} /> <span className="text-muted">{p?.team ?? 'FA'}</span>
                      <InjuryTag player={p} />
                    </span>
                    <span className="tabular w-10 text-right font-semibold">{pts === null ? '–' : fmt1(pts)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

interface Props {
  /** The rosters are on screen to drag from. */
  hint: boolean
  myName: string
  partnerName: string
  myPool: string[]
  partnerPool: string[]
  myPicks?: string[]
  partnerPicks?: string[]
  worth?: (id: string) => number
  nameOf: (id: number) => string
  me: number
  partner: number
  send: string[]
  receive: string[]
  players: Map<string, Player>
  onSend: (id: string, add: boolean) => void
  onReceive: (id: string, add: boolean) => void
  /** Anything to undo: a trade, or any drop / IR / pickup / keep on either team. */
  dirty: boolean
  onReset: () => void
  flagsFor: (id: string) => Flag[]
  onOpen: (id: string) => void
  /** Projected points over the weeks on screen (`span`), or null until they've loaded. */
  points: (id: string) => number | null
  span: string
}

export function TradeBar(props: Props) {
  const empty = props.send.length === 0 && props.receive.length === 0
  return (
    <div data-tour="trade" className="relative rounded-2xl bg-panel p-4 ring-1 ring-transparent">
      <ResetButton disabled={!props.dirty} onClick={props.onReset} />
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:pr-28">
        <TradeSide
          title="You send"
          subtitle={`to ${props.partnerName}`}
          selected={props.send}
          pool={props.myPool}
          picks={props.myPicks}
          worth={props.worth}
          nameOf={props.nameOf}
          owner={props.me}
          players={props.players}
          onAdd={(id) => props.onSend(id, true)}
          onRemove={(id) => props.onSend(id, false)}
          flagsFor={props.flagsFor}
          onOpen={props.onOpen}
          points={props.points}
          span={props.span}
        />
        <div className="hidden h-14 w-px bg-line md:block" />
        <TradeSide
          title="You receive"
          subtitle={`from ${props.partnerName}`}
          selected={props.receive}
          pool={props.partnerPool}
          picks={props.partnerPicks}
          worth={props.worth}
          nameOf={props.nameOf}
          owner={props.partner}
          players={props.players}
          onAdd={(id) => props.onReceive(id, true)}
          onRemove={(id) => props.onReceive(id, false)}
          flagsFor={props.flagsFor}
          onOpen={props.onOpen}
          points={props.points}
          span={props.span}
        />
      </div>
      {empty && props.hint && (
        <p className="mt-3 text-[12px] text-faint">
          Drag players between the two rosters below (press and hold on a phone), tap a player for options, or add them
          here.
        </p>
      )}
    </div>
  )
}

function ResetButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={disabled ? 'Nothing to reset yet' : 'Send every player back to their team and undo all moves'}
      className="absolute top-3 right-3 flex items-center gap-1.5 rounded-full bg-panel-3 px-3 py-1.5 text-[12px] font-semibold text-ink ring-1 ring-line transition hover:bg-line active:scale-95 disabled:cursor-not-allowed disabled:bg-transparent disabled:text-faint disabled:active:scale-100"
    >
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M2.5 8a5.5 5.5 0 1 0 1.7-4" />
        <path d="M2.5 2.5v3h3" />
      </svg>
      Reset
    </button>
  )
}
