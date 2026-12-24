import { useState } from 'react'
import { tagOf } from '../lib/flags'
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
export const kickLabel = (ms: number) => new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })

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

export function PlayerAvatar({ id, pos, size = 36 }: { id: string; pos: string; size?: number }) {
  const [failed, setFailed] = useState(false)
  const isDef = pos === 'DEF'
  return (
    <span
      className="relative block shrink-0 overflow-hidden rounded-full bg-panel-3"
      style={{ width: size, height: size, boxShadow: `inset 0 0 0 1.5px color-mix(in srgb, ${posColor(pos)} 55%, transparent)` }}
    >
      {!failed && (
        <img
          src={playerThumb(id, pos)}
          crossOrigin="anonymous"
          alt=""
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
          className={isDef ? 'h-full w-full object-contain p-1' : 'h-full w-full object-cover object-top'}
        />
      )}
    </span>
  )
}

export function TeamAvatar({ url, name, size = 40 }: { url: string | null; name: string; size?: number }) {
  const [failed, setFailed] = useState(false)
  return url && !failed ? (
    <img
      src={url}
      alt=""
      onError={() => setFailed(true)}
      className="shrink-0 rounded-full object-cover"
      style={{ width: size, height: size }}
    />
  ) : (
    <div
      className="flex shrink-0 items-center justify-center rounded-full bg-panel-3 text-sm font-semibold text-muted"
      style={{ width: size, height: size }}
    >
      {name.slice(0, 1).toUpperCase()}
    </div>
  )
}

/** His designation for this week's game: the worst anyone reports, not just Sleeper's. */
export function InjuryTag({ player }: { player: Player | undefined }) {
  const status = tagOf(player)
  if (!status) return null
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

/**
 * "didn't practice, 2% to play": the practice report on a Questionable player and what it says
 * about this week. Leave it out once his game has kicked off.
 */
export function PracticeNote({ player }: { player: Player | undefined }) {
  const w = player?.week
  if (!w || w.status !== 'Questionable') return null
  const said = w.cleared && w.practice !== 'none' ? 'no game status' : w.practice ? { none: 'didn’t practice', limited: 'limited practice', full: 'full practice' }[w.practice] : null
  const tone = w.plays >= 0.85 ? 'text-up' : w.plays > 0.5 ? 'text-warn' : 'text-down'
  return (
    <span className={`font-semibold ${tone}`}>
      {' '}
      · {said && `${said}, `}
      {Math.round(w.plays * 100)}% to play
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
      title={shade ? `${shade} ${pos}${grade}` : undefined}
    >
      {shade && !compact && <span className="font-semibold opacity-90">{shade}</span>}
      <span>
        {pos}
        {grade}
      </span>
    </span>
  )
}

/** Phone-width stand-in for the Grade and Position-rank columns: the chip, with "RB7 · high-end" under it. */
export function GradeStack({ pos, grade, shade, posRank }: { pos: string; grade: number; shade: string; posRank: number }) {
  return (
    // Chip and rank centred on each other, so the chip doesn't drift with the width of the text under it.
    <span className="flex w-[84px] flex-col items-center gap-0.5 text-center">
      <GradeChip pos={pos} grade={grade} shade={shade} compact />
      <span className="tabular text-[10px] whitespace-nowrap text-muted">
        {pos}
        {posRank} · {shade.toLowerCase()}
      </span>
    </span>
  )
}
