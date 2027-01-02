import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { shownSteps, type Detail } from '../lib/lazer'
import { gameLabel } from '../lib/live'
import { weekNumbers, type PlayerLive } from '../lib/scoring'
import type { Player, PlayerProjections } from '../lib/types'
import { useDraggable } from '../lib/touchDrag'
import { tagOf, type Flag } from '../lib/flags'
import { VsSleeper } from './Compare'
import { GameOdds, hasStats, StatLines } from './Lines'
import { PlayerSheet } from './PlayerSheet'
import { WeatherMark } from './Weather'
import { PhoneAction, RowActionsInline, type RowAction } from './RowActions'
import { Dots, fmt, fmt1, InjuryTag, PlayerAvatar, PosText, PracticeNote, signed, SlotBadge, solid, tierColor, TIER_HINT } from './ui'

export type RowTag =
  | 'acquired' | 'elevated' | 'benched' | 'drop' | 'autodrop' | 'traded'
  | 'added' | 'autoadd' | 'activated' | 'autoactivated' | 'stashed' | 'autoir' | 'returned'

const TAG: Record<RowTag, { label: string; className: string }> = {
  acquired: { label: 'NEW', className: 'bg-brand/15 text-brand' },
  elevated: { label: '▲ START', className: 'bg-up/15 text-up' },
  benched: { label: '▼ BENCH', className: 'bg-panel-3 text-muted' },
  drop: { label: 'DROP', className: 'bg-down/15 text-down' },
  autodrop: { label: 'AUTO-DROP', className: 'bg-down/15 text-down' },
  traded: { label: 'TRADED', className: 'bg-panel-3 text-muted' },
  added: { label: 'WAIVER ADD', className: 'bg-wr/15 text-wr' },
  autoadd: { label: 'AUTO-ADD', className: 'bg-wr/15 text-wr' },
  activated: { label: 'OFF IR', className: 'bg-wr/15 text-wr' },
  autoactivated: { label: 'AUTO OFF IR', className: 'bg-wr/15 text-wr' },
  stashed: { label: 'TO IR', className: 'bg-warn/15 text-warn' },
  autoir: { label: 'AUTO-IR', className: 'bg-warn/15 text-warn' },
  returned: { label: 'BACK FROM IR', className: 'bg-up/15 text-up' },
}

export function opponentLabel(proj: PlayerProjections | undefined, week: number) {
  if (!proj) return '—'
  const wk = proj[week]
  if (wk === null) return 'BYE'
  if (!wk) return '—'
  return wk.opponent ? `${wk.away ? '@' : 'vs'} ${wk.opponent}` : '—'
}

export function shortName(p: Player | undefined, id: string) {
  if (!p) return id
  if (p.pos === 'DEF') return `${p.first} ${p.last}`.trim() || id
  return `${p.first.slice(0, 1)}.\u00a0${p.last}`
}

/** Keeps a name in a sentence on one line, unless it's so long it wouldn't fit one. */
export const nameWrap = (name: string) => (name.length > 24 ? '' : 'whitespace-nowrap')

/** Another player named in a row's note: small headshot, then the name. */
export function Named({ id, players }: { id: string; players: Map<string, Player> }) {
  const p = players.get(id)
  return (
    <span className={nameWrap(shortName(p, id))}>
      <span className="mr-1 inline-block align-middle">
        <PlayerAvatar id={id} pos={p?.pos ?? '?'} size={16} />
      </span>
      {shortName(p, id)}
    </span>
  )
}

/** Opened near the bottom of the screen, it would sit under the tabs. */
const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })

/**
 * The points column, a button: tap (or click) for his projected stats beside the betting lines and,
 * with LAZER projections on, how Sleeper's number was adjusted.
 */
function PointsCell({ blend, card, pos, children }: { blend: Detail | null; card: Detail | null; pos: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  const shown = blend ?? card
  if (!shown || (!blend && !shown.market && !hasStats(shown, pos)))
    return (
      <div className="w-14 shrink-0 text-right sm:w-16" title={TIER_HINT}>
        {children}
      </div>
    )
  return (
    <div ref={ref} className="relative w-14 shrink-0 sm:w-16">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="Projection breakdown"
        className="-my-1 -mr-1.5 w-[calc(100%+6px)] rounded-lg px-1.5 py-1 text-right transition hover:bg-panel-3 active:scale-95"
      >
        {children}
      </button>
      {open && (
        <div ref={intoView} className="pop-in absolute top-full right-0 z-20 mt-1 w-72 scroll-mb-28 rounded-xl bg-panel-3 p-3 text-[12px] shadow-2xl ring-1 ring-line">
          {blend && <div className="mb-1.5 text-[12px] font-semibold text-muted">How we got here</div>}
          {!blend && <Line label="Sleeper's projection" value={fmt1(shown.sleeper)} />}
          {blend && shownSteps(blend.steps, blend.points).map((s, i) => (
            <Line key={s.part} label={s.label} value={i ? signed(s.points, 1) : fmt1(s.points)} tone={!i ? undefined : s.points > 0 ? 'up' : 'down'} />
          ))}
          {blend && !blend.steps.length && <div className="py-0.5 text-faint">Nothing is expected of him this week</div>}
          {blend && (
            <div className="mt-1.5 border-t border-line pt-1.5">
              <Line label="LAZER" value={fmt1(blend.points)} strong />
            </div>
          )}
          {hasStats(shown, pos) && (
            <div className="mt-2 border-t border-line pt-2">
              <StatLines blend={shown} pos={pos} lab={!!blend} compact />
            </div>
          )}
          {shown.market?.game && (
            <div className="mt-2 border-t border-line pt-2">
              <GameOdds market={shown.market} compact />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function Line({ label, value, tone, strong }: { label: string; value: string; tone?: 'up' | 'down'; strong?: boolean }) {
  const color = tone === 'up' ? 'text-up' : tone === 'down' ? 'text-down' : ''
  return (
    <div className="flex justify-between py-0.5">
      <span className={strong ? 'font-semibold' : 'text-muted'}>{label}</span>
      <span className={`tabular ${strong ? 'font-semibold' : ''} ${color}`}>{value}</span>
    </div>
  )
}

interface Props {
  id: string
  player: Player | undefined
  slot: string
  points: number
  horizonPoints?: number
  opponent: string
  tag?: RowTag | null
  /** What a drag carries; defaults to the player id. */
  dragData?: string
  draggable?: boolean
  dimmed?: boolean
  blend?: Detail | null
  /** His stats and betting lines when there's no `blend`, in Sleeper mode. */
  card?: Detail | null
  note?: ReactNode
  actions?: RowAction[]
  /** Injury / status / news flags, shown as icons here and in full on the player card */
  flags?: Flag[]
  /** The week on screen (for the player card) */
  week?: number
  /** Where his game stands, when the week on screen is the one in progress */
  live?: PlayerLive | null
}

export function PlayerRow({
  id, player, slot, points, horizonPoints, opponent, tag, dragData, draggable = true, dimmed, blend, card, note, actions,
  flags = [], week = 0, live,
}: Props) {
  // Kicked off: the number is his points on the board, and he's locked.
  const playing = live && live.state !== 'pre' ? live : null
  const pos = player?.pos ?? '?'
  const name = player ? `${player.first} ${player.last}`.trim() : `Player ${id}`
  const bye = opponent === 'BYE'
  const drag = useDraggable(dragData ?? id, player ? shortName(player, id) : id, draggable)
  const [sheet, setSheet] = useState(false)
  const closeSheet = useCallback(() => setSheet(false), [])
  const acts = actions ?? []
  const noteText = typeof note === 'string' ? <Dots>{note}</Dots> : note
  // On phones the whole row opens the player card (buttons inside keep their own taps);
  // on desktop the name and photo do.
  const onRowTap = (e: React.MouseEvent) => {
    if (!window.matchMedia('(max-width: 639px)').matches) return
    if ((e.target as HTMLElement).closest('button')) return
    setSheet(true)
  }
  const openCard = (e: React.MouseEvent | React.KeyboardEvent) => {
    e.stopPropagation()
    e.preventDefault() // Space would scroll the page
    setSheet(true)
  }
  const freshNews = flags.some((f) => f.label.startsWith('News in'))
  // A serious problem the injury tag doesn't already say (released, a zero season...).
  const hidden = !tagOf(player) && flags.some((f) => f.level === 'danger')
  return (
    <div
      {...drag}
      onClick={onRowTap}
      className={`group pop-in drag-row flex items-center gap-2 border-b border-line/60 py-2 pr-3 pl-1.5 transition-colors last:border-b-0 sm:gap-3 ${
        draggable ? 'cursor-grab active:cursor-grabbing' : ''
      } max-sm:active:bg-panel-2`}
    >
      <Grip visible={draggable} />
      <SlotBadge slot={slot} />
      <span className={`sm:cursor-pointer ${dimmed ? 'opacity-45' : ''}`} onClick={openCard} aria-hidden>
        <PlayerAvatar id={id} pos={pos} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="min-w-0">
          <span
            role="button"
            tabIndex={0}
            onClick={openCard}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && openCard(e)}
            title="Player news and details"
            className={`min-w-0 break-words text-[14px] font-medium decoration-faint underline-offset-2 sm:cursor-pointer sm:hover:underline ${dimmed ? 'text-faint' : ''} ${tag === 'traded' ? 'line-through decoration-muted' : ''}`}
          >
            {name}
          </span>
          <InjuryTag player={player} />
          {/* The joiner keeps a mark on the line of the name it's about. */}
          {(hidden || freshNews) && '\u2060'}
          {hidden && (
            <span className="ml-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-down/20 align-middle text-[10px] font-bold text-down" title={flags[0].label}>
              !
            </span>
          )}
          {freshNews && (
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="ml-1.5 inline-block align-middle text-muted" role="img" aria-label="News in the last 3 days" {...{ title: 'News in the last 3 days' }}>
              <rect x="1.5" y="2.5" width="11" height="11" rx="1.5" />
              <path d="M12.5 5.5h2v6.5a1.5 1.5 0 0 1-3 0M4 5.5h6M4 8h6M4 10.5h4" strokeLinecap="round" />
            </svg>
          )}
          </span>
          {tag && (
            <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-bold tracking-wider ${TAG[tag].className}`}>
              {TAG[tag].label}
            </span>
          )}
        </div>
        <Dots className="text-[11.5px] text-muted">
          <span>
            <PosText pos={pos} /> {player?.team ?? 'FA'}
          </span>
          {opponent !== '—' && <span className={bye ? 'font-semibold text-warn' : ''}>{solid(opponent)}{!playing && !bye && <WeatherMark weather={(blend ?? card)?.market?.weather} pos={pos} />}</span>}
          {live && gameLabel(live.game) && (
            <span className={live.state === 'live' ? 'font-semibold text-up' : 'text-faint'}>{gameLabel(live.game)}</span>
          )}
          {live && !playing && <PracticeNote player={player} plays={live.plays} />}
          {note && <span className="text-faint max-sm:hidden">{noteText}</span>}
        </Dots>
        {/* Phones: its own line, so it doesn't crowd the name it's about. */}
        {note && <div className="break-words text-[11px] text-faint sm:hidden">{noteText}</div>}
        <PhoneAction actions={acts} />
      </div>
      <RowActionsInline actions={acts} />
      <PointsCell blend={playing ? null : (blend ?? null)} card={playing ? null : (card ?? null)} pos={pos}>
        <div className="tabular text-[14.5px] font-semibold" style={{ color: dimmed ? 'var(--color-faint)' : playing ? 'var(--color-ink)' : tierColor(pos, points, bye) }}>
          {fmt(playing ? weekNumbers(playing.state, playing).main : points)}
        </div>
        {playing ? (
          <div className="tabular whitespace-nowrap text-[10px] text-faint sm:text-[10.5px]" title={playing.state === 'live' ? 'Locked. On pace for: points so far plus the projection for the time left' : 'What he was projected for before the game'}>
            {weekNumbers(playing.state, playing).note}
          </div>
        ) : (
          !bye && (
            <div className="tabular whitespace-nowrap text-[10px] text-faint sm:text-[10.5px]" title={horizonPoints === undefined ? undefined : 'Projected for this week, and in total over the weeks picked'}>
              {horizonPoints === undefined ? 'proj' : `${horizonPoints.toFixed(1)} total`}
            </div>
          )
        )}
        {!bye && <VsSleeper ours={!playing ? points : playing.state === 'final' && !playing.late ? playing.before : null} sleeper={blend?.sleeper} />}
      </PointsCell>
      {sheet && (
        <PlayerSheet
          id={id}
          player={player}
          flags={flags}
          week={week}
          opponent={opponent}
          points={points}
          blend={blend ?? null}
          card={card}
          live={live}
          actions={acts}
          onClose={closeSheet}
        />
      )}
    </div>
  )
}

/** Six-dot handle: says "you can pick this up" (press and hold on touch). */
function Grip({ visible }: { visible: boolean }) {
  return (
    <span className={`grip flex w-3 shrink-0 justify-center text-faint transition-colors ${visible ? '' : 'invisible'}`} aria-hidden>
      <svg width="8" height="14" viewBox="0 0 8 14" fill="currentColor">
        <circle cx="2" cy="2" r="1.3" /><circle cx="6" cy="2" r="1.3" />
        <circle cx="2" cy="7" r="1.3" /><circle cx="6" cy="7" r="1.3" />
        <circle cx="2" cy="12" r="1.3" /><circle cx="6" cy="12" r="1.3" />
      </svg>
    </span>
  )
}
