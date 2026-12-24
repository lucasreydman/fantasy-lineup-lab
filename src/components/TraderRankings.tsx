import type { TraderGrade, TraderRank } from '../lib/history'
import type { Team } from '../lib/types'
import { Fold } from './Fold'
import { Dots, solid, TeamAvatar } from './ui'
import { useUnit, type Unit } from './unit'

const GRADE_COLOR: Record<TraderGrade, string> = {
  A: 'var(--color-up)',
  B: 'color-mix(in srgb, var(--color-up) 45%, var(--color-ink))',
  C: 'var(--color-ink)',
  D: 'var(--color-warn)',
  F: 'var(--color-down)',
}

const record = (r: { won: number; lost: number; even: number }) => `${r.won}-${r.lost}${r.even ? `-${r.even}` : ''}`

/** One line on how a manager's trading has gone, from the three parts of the result. */
function verdict(r: TraderRank, u: Unit): string {
  const deal = r.thenNet / u.per
  const read = r.read / u.per
  const base =
    deal >= 10 && read >= 10
      ? 'Wins the deals on the day, and the players have delivered since.'
      : deal >= 10 && read <= -10
        ? deal + read >= 0
          ? 'Wins the deals on the day, though some of that has slipped since.'
          : "Wins the deals on paper, but the players haven't backed it up."
        : deal <= -10 && read >= 10
          ? deal + read >= 0
            ? 'Overpays on the day, bailed out by how the players turned out.'
            : 'Overpays on the day, and has won only some of it back since.'
          : deal <= -10 && read <= -10
            ? 'Loses the deals on the day, and they have got worse since.'
            : deal >= 10
              ? 'Wins the deals on the day; the players have held about as expected.'
              : deal <= -10
                ? 'Loses the deals on the day; nothing since has changed that.'
                : read >= 10
                  ? "Fair deals on the day that have broken this manager's way."
                  : read <= -10
                    ? 'Fair deals on the day that have gone the wrong way.'
                    : 'Fair deals that have stayed about level.'
  const luck =
    r.injury <= -15
      ? ` Injuries have cost another ${u.n(-r.injury)}.`
      : r.injury >= 15
        ? ` Injuries to players sent away have handed back ${u.n(r.injury)}.`
        : ''
  return base + luck
}

const GRID =
  'grid items-center gap-x-4 gap-y-2 grid-cols-[auto_minmax(0,1fr)_auto] lg:grid-cols-[auto_minmax(0,1fr)_4.75rem_4.75rem_5.5rem_5rem_5rem_4.5rem]'

function Stat({ label, children, title }: { label: string; children: React.ReactNode; title?: string }) {
  return (
    <span className="min-w-0" title={title}>
      <span className="block text-[9.5px] font-semibold text-faint lg:hidden">{label}</span>
      <span className="tabular block text-[13px] whitespace-nowrap">{children}</span>
    </span>
  )
}

/**
 * Managers ranked as traders, with the evidence beside each: record now and on the day,
 * fleeces either way, the best and worst deal, and the grade that ranks them.
 */
export function TraderRankings({
  ranks, teams, meRosterId, active, onPick, onJump,
}: {
  ranks: TraderRank[]
  teams: Map<number, Team>
  meRosterId: number | null
  active: number | null
  onPick: (rosterId: number | null) => void
  /** Scroll to one trade's card. */
  onJump: (tradeId: string) => void
}) {
  const u = useUnit()
  const nameOf = (id: number) => teams.get(id)?.name ?? `Team ${id}`
  const mine = ranks.find((r) => r.rosterId === meRosterId)
  return (
    <Fold
      title="Who makes the best deals?"
      note={u.market ? "Value gained per deal: being busy doesn't rank you" : "Points per deal, with injuries taken out: being busy or unlucky doesn't rank you"}
      answer={ranks.length > 0 && <Dots><span>1.{'\u00a0'}{nameOf(ranks[0].rosterId)}</span>{mine && mine.rank > 1 && <span className="text-brand">You're {solid(`${mine.rank} of ${ranks.length}`)}</span>}</Dots>}
    >
      <div className={`${GRID} hidden border-b border-line pb-2 text-[12px] font-semibold whitespace-nowrap text-faint lg:grid`}>
        <span className="w-[4.25rem]">Rank</span>
        <span>Manager</span>
        <span title="Deals ahead, behind and level as things stand">Now</span>
        <span title="The same deals on the day they were made">On the day</span>
        <span title="Deals lopsided on the day and still lopsided the same way: won, then lost">Fleeces</span>
        <span>Best deal</span>
        <span>Worst deal</span>
        <span className="text-right" title="Sharp points per deal, and in total">Per deal</span>
      </div>

      <ul>
        {ranks.map((r) => {
          const team = teams.get(r.rosterId)
          const name = nameOf(r.rosterId)
          const on = active === r.rosterId
          const color = GRADE_COLOR[r.grade]
          return (
            <li key={r.rosterId} className={`${GRID} border-b border-line/50 py-3 last:border-b-0 lg:py-2.5`}>
              <span className="flex w-[4.25rem] items-center gap-2 self-start lg:self-center">
                <span className="tabular w-5 text-[13px] font-semibold text-muted">{r.rank}</span>
                <span
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[15px] font-bold"
                  style={{ color, background: `color-mix(in srgb, ${color} 14%, transparent)` }}
                  title={`Grade ${r.grade}: ${u.s(r.perDeal)} ${u.market ? 'value' : 'sharp points'} a deal`}
                >
                  {r.grade}
                </span>
              </span>
              <button
                type="button"
                onClick={() => onPick(on ? null : r.rosterId)}
                aria-pressed={on}
                className={`-mx-1.5 flex min-w-0 items-start gap-2 rounded-lg px-1.5 py-1 text-left transition hover:bg-panel-2 ${on ? 'bg-panel-2 ring-1 ring-brand' : ''}`}
                title="Show only this manager's trades"
              >
                <TeamAvatar url={team?.avatarUrl ?? null} name={name} size={26} />
                <span className="min-w-0">
                  <span className={`block break-words text-[13.5px] font-semibold ${r.rosterId === meRosterId ? 'text-brand' : ''}`}>{name}</span>
                  <span className="block text-[11.5px] leading-snug text-muted">{verdict(r, u)}</span>
                </span>
              </button>
              <span className="self-start text-right lg:order-last lg:self-center">
                <span className="tabular block text-[15px] font-bold">{u.s(r.perDeal)}</span>
                <span className="tabular block text-[10.5px] whitespace-nowrap text-faint">
                  {u.s(r.sharp, true)} in {r.trades}
                </span>
              </span>

              <span className="col-span-3 flex flex-wrap justify-between gap-x-3 gap-y-1 lg:contents">
                <Stat label="Now" title="Deals ahead, behind and level as things stand">
                  <span className="font-semibold">{record(r.now)}</span>
                </Stat>
                <Stat label="Day" title="The same deals on the day they were made">
                  <span className="text-muted">{record(r.day)}</span>
                </Stat>
                <Stat label="Fleeces" title={`Won ${r.fleeces} lopsided deal${r.fleeces === 1 ? '' : 's'}, on the wrong end of ${r.fleeced}`}>
                  {r.fleeces || r.fleeced ? (
                    <>
                      <span className={`whitespace-nowrap ${r.fleeces ? 'font-semibold text-up' : 'text-faint'}`}>
                        {r.fleeces}
                        <span className="lg:hidden">W</span>
                        <span className="hidden lg:inline"> won</span>
                      </span>
                      <span className="text-faint"> · </span>
                      <span className={`whitespace-nowrap ${r.fleeced ? 'font-semibold text-down' : 'text-faint'}`}>
                        {r.fleeced}
                        <span className="lg:hidden">L</span>
                        <span className="hidden lg:inline"> lost</span>
                      </span>
                    </>
                  ) : (
                    <span className="text-faint">none</span>
                  )}
                </Stat>
                <Stat label="Best">
                  {r.best ? (
                    <button type="button" onClick={() => onJump(r.best!.tradeId)} className="relative font-semibold text-up underline after:absolute after:-inset-2 after:content-[''] decoration-up/40 underline-offset-2 hover:decoration-up">
                      {u.s(r.best.value, true)}
                    </button>
                  ) : (
                    <span className="text-faint">–</span>
                  )}
                </Stat>
                <Stat label="Worst">
                  {r.worst ? (
                    <button type="button" onClick={() => onJump(r.worst!.tradeId)} className="relative font-semibold text-down underline after:absolute after:-inset-2 after:content-[''] decoration-down/40 underline-offset-2 hover:decoration-down">
                      {u.s(r.worst.value, true)}
                    </button>
                  ) : (
                    <span className="text-faint">–</span>
                  )}
                </Stat>
              </span>
            </li>
          )
        })}
      </ul>

      <p className="mt-3 border-t border-line pt-3 text-[11.5px] leading-relaxed text-faint">
        {u.market ? (
          <>
            Value a deal is the deal on the day plus how what they got has moved since. A is +{u.n(15 * u.per)} or better, B +{u.n(5 * u.per)} or better, C within {u.n(5 * u.per)} either way, D down to
            −{u.n(15 * u.per)}, F below that. Per deal, so making more trades doesn't rank you higher. A fleece is a deal that was lopsided the day it was made and still is. Tap a best or
            worst deal to see it.
          </>
        ) : (
          <>
        Points a deal are the deal on the day plus how its players have done since. A is +15 or better, B +5 or better, C within 5 either way, D down to −15, F below
        that. Per deal, so making more trades doesn't rank you higher, and with injuries taken out, so bad luck doesn't rank
        you lower. A deal is won or lost at a point for every week it covers (never under 5); a fleece is one that was lopsided
        the day it was made and still is with injuries taken out. Deals with draft picks in them aren't graded.
        Tap a best or worst deal to see it.
          </>
        )}
      </p>
    </Fold>
  )
}
