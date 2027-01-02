import { Children, isValidElement, useState, type ReactNode, type SyntheticEvent } from 'react'
import { INJURY, tagOf } from '../lib/flags'
import { DAY_WORD, practiceDays, type DayMark } from '../lib/playOdds'
import type { Player } from '../lib/types'
import { SLOT_ELIGIBILITY, SLOT_LABEL } from '../lib/lineup'
import { playerThumb } from '../lib/sleeper'

const POS_COLOR: Record<string, string> = {
  QB: 'var(--color-qb)',
  RB: 'var(--color-rb)',
  WR: 'var(--color-wr)',
  TE: 'var(--color-te)',
  K: 'var(--color-k)',
  DEF: 'var(--color-def)',
}

export const posColor = (pos: string) => POS_COLOR[pos] ?? 'var(--color-idp)'

export const fmt = (n: number) => n.toFixed(2)

// Weekly projection tiers per position (strong / solid / thin), roughly PPR. Color says
// at a glance which starters are carrying the week and which are a risk.
const TIERS: Record<string, [strong: number, solid: number, thin: number]> = {
  QB: [22, 16, 12],
  RB: [16, 10.5, 7],
  WR: [16, 10.5, 7],
  TE: [12.5, 8, 5.5],
  K: [10, 8, 6],
  DEF: [10, 7, 5],
}
export const TIER_HINT = 'Colored by tier for the position: green strong, white solid, yellow thin, gray empty'

export function tierColor(pos: string, pts: number, bye = false): string {
  if (bye || pts <= 0.05) return 'var(--color-faint)'
  const t = TIERS[pos]
  if (!t) return 'var(--color-ink)'
  if (pts >= t[0]) return 'var(--color-up)'
  if (pts >= t[1]) return 'var(--color-ink)'
  if (pts >= t[2]) return 'color-mix(in srgb, var(--color-ink) 72%, var(--color-bg))'
  return 'var(--color-warn)'
}
export const fmt1 = (n: number) => n.toFixed(1)
/** Rounded to the hundredth first, so the same change reads the same however it was added up. */
export const signed = (n: number, digits = 2) =>
  `${n > 0.004 ? '+' : n < -0.004 ? '−' : '±'}${(Math.round(Math.abs(n) * 100) / 100).toFixed(digits)}`
/** Points a move adds; a sliver still shows as one. */
export const gainOf = (x: number) => (x > 0 && x < 0.05 ? '+<0.1' : signed(x, 1))
/** A failed load in plain words: the browser's own ("Failed to fetch", "signal timed out") mean nothing to anyone. */
export const plainError = (message: string) =>
  /fetch|network|load failed|timed? ?out|abort/i.test(message)
    ? 'no answer from Sleeper. Check your connection.'
    : /failed \(\d+\)/.test(message)
      ? 'Sleeper is having trouble right now.'
      : message
/** Spaces that never break: a time, or a number and its unit, stays on one line. */
export const solid = (s: string) => s.replace(/\s/g, '\u00a0')
export const kickLabel = (ms: number) => solid(new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }))
/** Holds numbers to their units, "Week" to its number and an arrow to the word before it. */
export const glue = (s: string) =>
  s
    .replace(/([\d%]) (?=(?:pts?|proj|points?|seed|left|games?|weeks?|wk|g|in|of|to|vs|a\.m|p\.m|AM|PM)\b)/gi, '$1\u00a0')
    .replace(/\b(Weeks?|Wk|vs|of|to|by|@) (?=[\d@])/g, '$1\u00a0')
    .replace(/ (?=[→▲▼])/g, '\u00a0')

/**
 * Parts of a detail line with dots between them, which disappear where the line wraps. Each child is a part;
 * a string is split at its own " · ". One hidden at some widths (`md:hidden`) takes its dot with it. `end` lines it up on the right.
 */
export function Dots({ children, className = '', end }: { children: ReactNode; className?: string; end?: boolean }) {
  const parts = Children.toArray(children).flatMap((c) => (typeof c === 'string' ? c.split(/\s*·\s*/).filter((s) => s.trim()).map((s) => glue(s.trim())) : [c]))
  return (
    <span className={`dots ${end ? 'dots-end' : ''} ${className}`}>
      {parts.map((c, i) => (
        // An element is a part itself, so one that renders nothing leaves no dot behind.
        <span key={i} className={isValidElement<{ className?: string }>(c) ? c.props.className?.match(/\S*:hidden\b/)?.[0] : undefined}>{c}</span>
      ))}
    </span>
  )
}

const BENCHISH = new Set(['BN', 'IR', 'TAXI', 'DROP', 'OUT', 'FA'])

/** Sleeper-style slot pill: solid tint for single positions, split tint for flexes. */
export function SlotBadge({ slot }: { slot: string }) {
  const positions = (SLOT_ELIGIBILITY[slot] ?? [slot]).filter((p) => POS_COLOR[p])
  const label = SLOT_LABEL[slot] ?? slot
  const bg =
    BENCHISH.has(slot)
      ? 'var(--color-panel-3)'
      : positions.length > 1
        ? `linear-gradient(135deg, ${positions
            .map((p, i) => `color-mix(in srgb, ${posColor(p)} 32%, transparent) ${(i / positions.length) * 100}% ${((i + 1) / positions.length) * 100}%`)
            .join(', ')})`
        : `color-mix(in srgb, ${posColor(positions[0] ?? slot)} 16%, transparent)`
  const color =
    BENCHISH.has(slot) ? 'var(--color-muted)' : positions.length > 1 ? 'var(--color-ink)' : posColor(positions[0] ?? slot)
  return (
    <span
      className="inline-flex h-7 w-9 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold tracking-wide sm:w-11 sm:text-[11px]"
      style={{ background: bg, color }}
    >
      {label}
    </span>
  )
}

export function PosText({ pos }: { pos: string }) {
  return (
    <span className="font-semibold" style={{ color: posColor(pos) }}>
      {pos}
    </span>
  )
}

const show = (e: SyntheticEvent<HTMLImageElement>) => e.currentTarget.classList.remove('waiting')
/** Already on the phone: there from the first frame, with no fade. */
const here = (img: HTMLImageElement | null) => {
  if (img?.complete && img.naturalWidth) img.classList.remove('waiting')
}

export function PlayerAvatar({ id, pos, size = 36 }: { id: string; pos: string; size?: number }) {
  const [failed, setFailed] = useState(false)
  const isDef = pos === 'DEF'
  return (
    <span
      className="relative block shrink-0 overflow-hidden rounded-full bg-panel-3"
      style={{ width: size, height: size, boxShadow: `inset 0 0 0 1.5px color-mix(in srgb, ${posColor(pos)} 55%, transparent)` }}
    >
      {/* Until the photo's here, or when there's none. */}
      {!isDef && (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className="absolute inset-0 h-full w-full text-faint/40">
          <path d="M12 12.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 24c.4-5.6 3.6-9 8-9s7.6 3.4 8 9z" />
        </svg>
      )}
      {!failed && (
        <img
          src={playerThumb(id, pos)}
          crossOrigin="anonymous"
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          ref={here}
          onLoad={show}
          onError={() => setFailed(true)}
          className={`photo waiting relative h-full w-full ${isDef ? 'object-contain p-1' : 'bg-panel-3 object-cover object-top'}`}
        />
      )}
    </span>
  )
}

/** A name's first letter, or its whole first emoji. */
export function initialOf(name: string) {
  const s = name.trim()
  const first = typeof Intl.Segmenter === 'function' ? [...new Intl.Segmenter().segment(s)][0]?.segment : [...s][0]
  return first?.toUpperCase() ?? '?'
}

export function TeamAvatar({ url, name, size = 40 }: { url: string | null; name: string; size?: number }) {
  const [failed, setFailed] = useState(false)
  return url && !failed ? (
    <img
      src={url}
      alt=""
      decoding="async"
      ref={here}
      onLoad={show}
      onError={() => setFailed(true)}
      className="photo waiting shrink-0 rounded-full object-cover"
      style={{ width: size, height: size }}
    />
  ) : (
    <div
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-panel-3 leading-none font-semibold text-muted"
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.42)) }}
    >
      {initialOf(name)}
    </div>
  )
}

/** His designation for this week's game: the worst anyone reports, not just Sleeper's. */
export function InjuryTag({ player }: { player: Player | undefined }) {
  const status = tagOf(player)
  if (!status) return null
  if (player?.week?.carried)
    return (
      <span className="ml-1.5 align-middle text-[10px] font-bold text-warn" title="Out last game, not ruled out this week">
        O?
      </span>
    )
  const short: Record<string, string> = {
    Questionable: 'Q', Doubtful: 'D', Out: 'O', IR: 'IR', PUP: 'PUP', Sus: 'SUS', NA: 'NA', DNR: 'DNR',
  }
  const s = short[status] ?? status.slice(0, 3).toUpperCase()
  const color = s === 'Q' ? 'var(--color-warn)' : 'var(--color-down)'
  return (
    <span className="ml-1.5 align-middle text-[10px] font-bold" style={{ color }} title={status}>
      {s}
    </span>
  )
}

const DAY_TONE: Record<DayMark, string> = {
  missed: 'bg-down/20 text-down', limited: 'bg-warn/20 text-warn', practiced: 'bg-up/20 text-up', full: 'bg-up/20 text-up',
  off: 'bg-panel-3 text-muted', unknown: 'bg-panel-3 text-faint', ahead: 'text-faint ring-1 ring-line ring-inset',
}

/** His practices this week at a glance: a letter for each day, red for missed, yellow for limited, green for practiced. */
function PracticeStrip({ days }: { days: { day: string; mark: DayMark }[] }) {
  const words = days.map((d) => `${d.day}: ${DAY_WORD[d.mark].toLowerCase()}`).join(', ')
  return (
    <span role="img" aria-label={`Practice. ${words}`} title={words} className="mr-1.5 inline-flex gap-0.5 align-[-0.15em]">
      {days.map((d) => (
        <span key={d.day} aria-hidden className={`flex size-[14px] items-center justify-center rounded-[4px] text-[9px] leading-none font-bold ${DAY_TONE[d.mark]}`}>
          {d.day[0]}
        </span>
      ))}
    </span>
  )
}

/**
 * "didn't practice, 2% to play": the practice report on a Questionable player and what it says
 * about this week. Leave it out once his game has kicked off.
 */
export function PracticeNote({ player, plays }: { player: Player | undefined; /** His odds of being back, for one who was out last game (`PlayerLive.plays`). */ plays?: number }) {
  const w = player?.week
  if (w?.carried)
    return (
      <span className="font-semibold text-warn">
        out last game, {plays === undefined ? 'no word yet' : solid(`${Math.round(plays * 100)}% to play`)}
      </span>
    )
  if (w?.newer) return <span className="font-semibold text-warn">{(INJURY[w.status!]?.label ?? w.status!).toLowerCase()} on Sleeper, newer than these numbers</span>
  if (!w || w.status !== 'Questionable') return null
  const days = practiceDays(player)
  const said = w.says ? null : w.cleared && w.practice !== 'none' ? 'no game status' : days.length ? null : w.practice ? { none: 'didn’t practice', limited: 'limited practice', full: 'full practice' }[w.practice] : null
  const tone = w.plays >= 0.85 ? 'text-up' : w.plays > 0.5 ? 'text-warn' : 'text-down'
  return (
    <span className={`font-semibold ${tone}`}>
      {days.length > 0 && <PracticeStrip days={days} />}
      {said && `${said}, `}
      {solid(`${Math.round(w.plays * 100)}% to play`)}
    </span>
  )
}

export function Delta({ value, className = '', digits = 2 }: { value: number; className?: string; digits?: number }) {
  const color = value > 0.004 ? 'text-up' : value < -0.004 ? 'text-down' : 'text-muted'
  return <span className={`tabular font-semibold ${color} ${className}`}>{signed(value, digits)}</span>
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 text-sm text-muted">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-brand" />
      {label}
    </div>
  )
}

const GRADE_TONE = ['var(--color-up)', 'color-mix(in srgb, var(--color-up) 45%, var(--color-ink))', 'var(--color-ink)']

/**
 * "High-end WR1": the band a player sits in at his position (bands the size of the
 * league) and which third of it. `compact` drops the shade where there's no room.
 */
export function GradeChip({ pos, grade, shade, compact }: { pos: string; grade: number; shade?: string; compact?: boolean }) {
  const color = GRADE_TONE[grade - 1] ?? 'var(--color-muted)'
  return (
    <span
      className="tabular inline-flex shrink-0 items-baseline gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-bold whitespace-nowrap"
      style={{ color, background: `color-mix(in srgb, ${color} 13%, transparent)` }}
      title={shade && compact ? `${shade} ${pos}${grade}` : undefined}
    >
      {shade && !compact && <span className="font-semibold opacity-90">{shade}</span>}
      <span>
        {pos}
        {grade}
      </span>
    </span>
  )
}
