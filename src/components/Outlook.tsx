import type { CSSProperties, ReactNode } from 'react'
import { roundName, standingOrder } from '../lib/bracket'
import { finalPlaces, projectedBracket, projectLiveBracket, type BracketGame, type PowerResult, type ProjectedLiveGame, type TeamPower } from '../lib/power'
import { pairKey } from '../lib/sleeper'
import type { BracketMatch, Team } from '../lib/types'
import type { PreviewGame } from './GamePreview'
import { Dots, fmt1, TeamAvatar } from './ui'

const pct = (x: number) => (x >= 0.995 ? '>99%' : x > 0 && x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`)
const ROUND_NAME: Record<number, string> = { 2: 'Championship', 4: 'Semifinals', 8: 'Quarterfinals' }
const weeksLabel = (weeks: number[]) => (weeks.length > 1 ? `Weeks\u00a0${weeks[0]}–${weeks[weeks.length - 1]}` : `Week\u00a0${weeks[0]}`)

interface OutlookProps {
  result: PowerResult
  teams: Map<number, Team>
  meRosterId: number
  currentWeek: number
  /** Shows a game of this week's on the Matchup tab. */
  onOpenGame: (key: string) => void
  /** Shows how a game still to come would look. */
  onPreview: (game: PreviewGame) => void
}

type Opens = (title: string, weeks: number[], pair: [number, number], win: number | null) => (() => void) | undefined

/** A bracket game's box: a button when there's something to open. */
function GameBox({ onClick, label, className, children }: { onClick?: () => void; label: string; className: string; children: ReactNode }) {
  const box = `block w-full overflow-hidden rounded-xl bg-panel-2 text-left ${className}`
  return onClick ? (
    <button type="button" onClick={onClick} aria-label={label} className={`${box} transition hover:bg-panel-3 active:scale-[0.98]`}>
      {children}
    </button>
  ) : (
    <div className={box}>{children}</div>
  )
}

/**
 * Where the season is headed: the projected final standings with each team's chance of
 * every finishing place, and the bracket those standings would produce.
 */
export function Outlook({ result, teams, meRosterId, currentWeek, onOpenGame, onPreview }: OutlookProps) {
  /** What a tap on a game does: this week's is on the Matchup tab, one to come gets a preview, one played nothing. */
  const opens = (title: string, weeks: number[], pair: [number, number], win: number | null): (() => void) | undefined => {
    if (weeks.includes(currentWeek)) return () => onOpenGame(pairKey(pair))
    if (win !== null && weeks.length && weeks[0] > currentWeek) return () => onPreview({ title, weeks, pair, win })
  }
  const bracket = projectedBracket(result)
  if (result.live) return <LiveBracket result={result} teams={teams} meRosterId={meRosterId} opens={opens} />
  if (!bracket || !result.bracket)
    return (
      <div className="rounded-2xl bg-panel px-5 py-10 text-center text-[13px] text-muted ring-1 ring-transparent">
        The playoffs are underway and Sleeper's bracket couldn't be loaded. Try again in a minute.
      </div>
    )
  const { field, size } = result.bracket
  const byes = size - field
  const n = bracket.standings.length
  const nameOf = (id: number) => teams.get(id)?.name ?? `Team ${id}`
  const byId = new Map(result.teams.map((t) => [t.rosterId, t]))
  // Two whole class strings, not one built from parts: Tailwind only generates classes it can read in the source.
  const grid =
    byes > 0
      ? 'grid items-center gap-x-3 grid-cols-[1.5rem_minmax(0,1fr)_3.75rem_3.25rem] md:grid-cols-[1.75rem_minmax(0,1fr)_3.5rem_4.5rem_3.75rem_3rem_minmax(9rem,14rem)_3.75rem]'
      : 'grid items-center gap-x-3 grid-cols-[1.5rem_minmax(0,1fr)_3.75rem_3.25rem] md:grid-cols-[1.75rem_minmax(0,1fr)_3.5rem_4.5rem_3.75rem_minmax(9rem,14rem)_3.75rem]'

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-2xl bg-panel">
        <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-line px-4 py-3">
          <h3 className="text-[15px] font-bold">Projected final standings</h3>
          <Dots className="text-[11.5px] text-muted">
            {`Average finish across ${result.sims.toLocaleString()} simulated seasons · top ${field} make the playoffs${byes > 0 ? `, top ${byes} get a bye` : ''}`}
          </Dots>
        </header>
        <div className={`${grid} border-b border-line px-3 py-2 text-[12px] font-semibold whitespace-nowrap text-faint sm:px-4`}>
          <span>#</span>
          <span>Team</span>
          <span className="hidden md:block" title="Record so far">Now</span>
          <span title="Projected final record">Proj.</span>
          <span className="hidden text-right md:block" title="Projected points for at the end of the regular season">Proj. PF</span>
          {byes > 0 && <span className="hidden text-right md:block" title="Chance of a first-round bye">Bye</span>}
          <span className="hidden md:block" title="Chance of finishing in each place, 1st on the left">Chance of each finish, 1st to {n}th</span>
          <span className="text-right" title="Chance of making the playoffs">Playoffs</span>
        </div>
        {bracket.standings.map((t, i) => {
          const team = teams.get(t.rosterId)
          const me = t.rosterId === meRosterId
          const top = Math.max(...t.seedPct!)
          return (
            <div key={t.rosterId}>
              {(i === field || (byes > 0 && i === byes)) && (
                <div className={`border-y border-dashed px-3 py-1 text-[10.5px] font-semibold sm:px-4 ${i === field ? 'border-down/40 bg-down/[0.06] text-down' : 'border-up/40 bg-up/[0.06] text-up'}`}>
                  {i === field ? 'Playoff line: out below here' : 'Bye line: seeds above skip the first round'}
                </div>
              )}
              <div className={`${grid} border-b border-line/50 px-3 py-2 last:border-b-0 sm:px-4 ${me ? 'bg-brand/[0.06]' : ''}`}>
                <span className={`tabular text-[13.5px] font-bold ${i < field ? 'text-ink' : 'text-faint'}`}>{i + 1}</span>
                <span className="flex min-w-0 items-center gap-2">
                  <TeamAvatar url={team?.avatarUrl ?? null} name={nameOf(t.rosterId)} size={26} />
                  <span className="min-w-0">
                    <span className={`block break-words text-[13.5px] font-semibold ${me ? 'text-brand' : ''}`}>{nameOf(t.rosterId)}</span>
                    <span className="md:hidden">
                      <Dots className="tabular text-[10.5px] text-faint">{`${team?.record.wins}-${team?.record.losses} now · avg finish\u00a0${fmt1(t.avgSeed!)}`}</Dots>
                    </span>
                    <span className="tabular hidden text-[10.5px] text-faint md:block">avg finish {fmt1(t.avgSeed!)}</span>
                  </span>
                </span>
                <span className="tabular hidden text-[13px] text-muted md:block">
                  {team?.record.wins}-{team?.record.losses}
                  {team?.record.ties ? `-${team.record.ties}` : ''}
                </span>
                <span className="tabular text-[13px] font-semibold">
                  {fmt1(t.projected!.wins)}-{fmt1(t.projected!.losses)}
                </span>
                <span className="tabular hidden text-right text-[13px] text-muted md:block">{Math.round(t.projected!.pf).toLocaleString()}</span>
                {byes > 0 && <span className="tabular hidden text-right text-[13px] text-muted md:block">{pct(t.byePct!)}</span>}
                <span className="hidden h-6 items-end gap-px md:flex" role="img" aria-label={`Most likely finish: ${t.seedPct!.indexOf(top) + 1}`}>
                  {t.seedPct!.map((p, place) => (
                    <span
                      key={place}
                      className="flex-1 rounded-t-[2px]"
                      title={`${place + 1}${['st', 'nd', 'rd'][place] ?? 'th'}: ${pct(p)}`}
                      style={{
                        height: `${Math.max(p > 0.004 ? 8 : 3, (100 * p) / Math.max(top, 0.01))}%`,
                        background: p <= 0.004 ? 'var(--color-panel-3)' : place < field ? 'var(--color-brand)' : 'var(--color-faint)',
                        opacity: p <= 0.004 ? 1 : 0.45 + 0.55 * (p / top),
                      }}
                    />
                  ))}
                </span>
                <span className="tabular text-right text-[13.5px] font-semibold">{pct(t.playoffPct ?? 0)}</span>
              </div>
            </div>
          )
        })}
      </section>

      <section className="rounded-2xl bg-panel">
        <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-line px-4 py-3">
          <h3 className="text-[15px] font-bold">Projected playoff bracket</h3>
          <Dots className="text-[11.5px] text-muted">If the standings finish as projected · the favourite advances · % is the chance to win that matchup · tap a game to preview it</Dots>
        </header>
        <div className="overflow-x-auto">
          <div className="flex min-w-max items-stretch gap-4 p-4">
            {bracket.rounds.map((round, r) => (
              <div key={r} className="flex w-56 flex-col">
                <div className="mb-2">
                  <div className="text-[12px] font-bold">{ROUND_NAME[size / 2 ** r] ?? `Round ${r + 1}`}</div>
                  <div className="text-[10.5px] text-faint">{round.weeks.length ? weeksLabel(round.weeks) : ''}</div>
                </div>
                <div className="flex flex-1 flex-col justify-around gap-3">
                  {round.games.map((g, i) => (
                    <Game
                      key={i}
                      game={g}
                      teams={teams}
                      meRosterId={meRosterId}
                      onClick={g.slots.length === 2 ? opens(ROUND_NAME[size / 2 ** r] ?? `Round ${r + 1}`, round.weeks, [g.slots[0].rosterId, g.slots[1].rosterId], g.slots[0].winPct) : undefined}
                    />
                  ))}
                </div>
              </div>
            ))}
            {bracket.champion !== null && (
              <div className="flex w-52 flex-col">
                <div className="mb-2">
                  <div className="text-[12px] font-bold text-warn">Projected champion</div>
                  <div className="text-[10.5px] text-faint">and everyone's title odds</div>
                </div>
                <div className="flex flex-1 flex-col justify-center">
                  <div className="rounded-xl bg-warn/[0.08] px-3 py-3 ring-1 ring-warn/40">
                    <div className="flex items-center gap-2">
                      <TeamAvatar url={teams.get(bracket.champion)?.avatarUrl ?? null} name={nameOf(bracket.champion)} size={30} />
                      <span className={`min-w-0 break-words text-[14px] font-bold ${bracket.champion === meRosterId ? 'text-brand' : ''}`}>{nameOf(bracket.champion)}</span>
                    </div>
                  </div>
                  <ul className="mt-3 space-y-1">
                    {[...result.teams]
                      .sort((a, b) => (b.titlePct ?? 0) - (a.titlePct ?? 0))
                      .slice(0, field)
                      .map((t: TeamPower) => (
                        <li key={t.rosterId} className="flex items-baseline justify-between gap-2 text-[12px]">
                          <span className={`min-w-0 break-words ${t.rosterId === meRosterId ? 'font-semibold text-brand' : 'text-muted'}`}>{nameOf(t.rosterId)}</span>
                          <span className="tabular shrink-0 font-semibold">{pct(t.titlePct ?? 0)}</span>
                        </li>
                      ))}
                  </ul>
                </div>
              </div>
            )}
          </div>
        </div>
        <p className="border-t border-line px-4 py-3 text-[11.5px] leading-relaxed text-faint">
          Seeds are by record, then points for. This is one bracket, the most likely one; the title odds on the right are from every
          simulated season, so they also count the seasons where the seeding falls differently ({nameOf(bracket.standings[0].rosterId)} takes
          the top seed in {pct(byId.get(bracket.standings[0].rosterId)?.seedPct?.[0] ?? 0)} of them).
        </p>
      </section>
    </div>
  )
}

function Game({ game, teams, meRosterId, onClick }: { game: BracketGame; teams: Map<number, Team>; meRosterId: number; onClick?: () => void }) {
  const bye = game.slots.length === 1
  return (
    <GameBox onClick={onClick} label={`Preview ${game.slots.map((s) => teams.get(s.rosterId)?.name ?? `Team ${s.rosterId}`).join(' vs ')}`} className="ring-1 ring-line">
      {game.slots.map((s) => {
        const team = teams.get(s.rosterId)
        const won = s.rosterId === game.winner
        return (
          <div key={s.rosterId} className={`flex items-center gap-2 border-b border-line/60 px-2.5 py-2 last:border-b-0 ${won && !bye ? 'bg-brand/[0.08]' : ''}`}>
            <span className="tabular w-4 shrink-0 text-center text-[11px] font-bold text-faint">{s.seed}</span>
            <TeamAvatar url={team?.avatarUrl ?? null} name={team?.name ?? '?'} size={22} />
            <span className={`min-w-0 flex-1 break-words text-[12.5px] ${won ? 'font-semibold' : 'text-muted'} ${s.rosterId === meRosterId ? 'text-brand' : ''}`}>
              {team?.name ?? `Team ${s.rosterId}`}
            </span>
            <span className={`tabular shrink-0 text-[12px] ${won ? 'font-bold text-ink' : 'text-faint'}`}>{bye ? 'Bye' : pct(s.winPct)}</span>
          </div>
        )
      })}
    </GameBox>
  )
}

/** Everyone's odds by round: a phone puts the name on a line of its own. */
const ODDS_GRID =
  'grid items-center gap-x-3 gap-y-1 grid-cols-[repeat(var(--rounds),minmax(0,1fr))] sm:grid-cols-[minmax(0,1fr)_repeat(var(--rounds),4rem)]'

/** The real bracket once the playoffs start: results so far, then the most likely run of the rest, and everyone's odds. */
function LiveBracket({ result, teams, meRosterId, opens }: Pick<OutlookProps, 'result' | 'teams' | 'meRosterId'> & { opens: Opens }) {
  const live = result.live!
  const { games, champion } = projectLiveBracket(live.games)
  const total = Math.max(...games.map((g) => g.r))
  const nameOf = (id: number) => teams.get(id)?.name ?? `Team ${id}`
  const rounds = Array.from({ length: total }, (_, i) => i + 1)
  const alive = result.teams.filter((t) => t.alive).sort((a, b) => (b.titlePct ?? 0) - (a.titlePct ?? 0))
  const out = result.teams.filter((t) => !t.alive)
  // Odds columns: reaching each round still to come, then the title.
  const reach = rounds.filter((r) => r >= live.round).map((r) => ({ r, label: r === total ? 'Title' : SHORT_ROUND[total - r] ?? `R${r + 1}` }))

  const side = (g: ProjectedLiveGame, i: 0 | 1) => {
    const t = g.sides[i]
    const pct = g.firstWinPct == null ? null : i === 0 ? g.firstWinPct : 1 - g.firstWinPct
    const won = t != null && t === g.winner
    const lost = g.decided && t != null && !won
    return (
      <div className={`flex items-center gap-2 border-b border-line/60 px-2.5 py-2 last:border-b-0 ${won ? 'bg-brand/[0.08]' : ''}`}>
        {t != null ? (
          <>
            <TeamAvatar url={teams.get(t)?.avatarUrl ?? null} name={nameOf(t)} size={22} />
            <span
              className={`min-w-0 flex-1 break-words text-[12.5px] ${lost ? 'text-faint line-through decoration-faint/60' : won ? 'font-semibold' : 'text-muted'} ${
                t === meRosterId ? 'text-brand' : ''
              }`}
            >
              {nameOf(t)}
            </span>
          </>
        ) : (
          <span className="min-w-0 flex-1 break-words text-[11.5px] text-faint italic">TBD</span>
        )}
        <span className={`tabular shrink-0 text-[12px] ${won ? 'font-bold text-ink' : 'text-faint'}`}>
          {g.decided ? (won ? 'Won' : '') : pct != null ? pctLabel(pct) : ''}
        </span>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-panel">
        <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-line px-4 py-3">
          <h3 className="text-[15px] font-bold">Playoff bracket</h3>
          <Dots className="text-[11.5px] text-muted">
            {`Sleeper's bracket, played out ${result.sims.toLocaleString()} times · the favourite advances · % is the chance to win that game · tap a game to see its lineups`}
          </Dots>
        </header>
        <div className="overflow-x-auto">
          <div className="flex min-w-max items-stretch gap-4 p-4">
            {rounds.map((r) => {
              const weeks = live.rounds[r - 1] ?? []
              const now = r === live.round
              return (
                <div key={r} className="flex w-56 flex-col">
                  <div className="mb-2">
                    <div className={`text-[12px] font-bold ${now ? 'text-brand' : ''}`}>
                      {roundName(r, total)}
                      {now && <span className="ml-1.5 rounded bg-brand/15 px-1.5 py-0.5 text-[9.5px] font-bold">This week</span>}
                    </div>
                    <div className="text-[10.5px] text-faint">
                      {weeks.length ? weeksLabel(weeks) : ''}
                      {r > live.round && ' · projected'}
                    </div>
                  </div>
                  <div className="flex flex-1 flex-col justify-around gap-3">
                    {games
                      .filter((g) => g.r === r)
                      .map((g) => (
                        <GameBox
                          key={g.m}
                          onClick={g.sides[0] != null && g.sides[1] != null ? opens(roundName(r, total), weeks, [g.sides[0], g.sides[1]], g.firstWinPct) : undefined}
                          label={`${now ? 'Open' : 'Preview'} ${g.sides.map((t) => (t == null ? 'TBD' : nameOf(t))).join(' vs ')}`}
                          className={g.projected.some(Boolean) ? 'border border-dashed border-faint/60' : 'ring-1 ring-line'}
                        >
                          {side(g, 0)}
                          {side(g, 1)}
                        </GameBox>
                      ))}
                  </div>
                </div>
              )
            })}
            {champion != null && (
              <div className="flex w-52 flex-col">
                <div className="mb-2">
                  <div className="text-[12px] font-bold text-warn">Projected champion</div>
                  <div className="text-[10.5px] text-faint">if the favourites keep winning</div>
                </div>
                <div className="flex flex-1 flex-col justify-center">
                  <div className="rounded-xl bg-warn/[0.08] px-3 py-3 ring-1 ring-warn/40">
                    <div className="flex items-center gap-2">
                      <TeamAvatar url={teams.get(champion)?.avatarUrl ?? null} name={nameOf(champion)} size={30} />
                      <span className={`min-w-0 break-words text-[14px] font-bold ${champion === meRosterId ? 'text-brand' : ''}`}>{nameOf(champion)}</span>
                    </div>
                    <div className="tabular mt-1.5 text-[11.5px] text-muted">
                      {pctLabel(result.teams.find((t) => t.rosterId === champion)?.titlePct ?? 0)} to win it all
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl bg-panel">
        <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-line px-4 py-3">
          <h3 className="text-[15px] font-bold">Playoff odds</h3>
          <Dots className="text-[11.5px] text-muted">Every path through the bracket, not just the projected one · a bye counts as through</Dots>
        </header>
        <div
          className={`${ODDS_GRID} border-b border-line px-4 py-2 text-[12px] font-semibold text-faint`}
          style={{ '--rounds': reach.length } as CSSProperties}
        >
          <span className="max-sm:hidden">Team</span>
          {reach.map((c) => (
            <span key={c.r} className="text-right">
              {c.label}
            </span>
          ))}
        </div>
        {alive.map((t) => (
          <div
            key={t.rosterId}
            className={`${ODDS_GRID} border-b border-line/50 px-4 py-2 last:border-b-0 ${t.rosterId === meRosterId ? 'bg-brand/[0.06]' : ''}`}
            style={{ '--rounds': reach.length } as CSSProperties}
          >
            <span className="flex min-w-0 items-center gap-2 max-sm:col-span-full">
              <TeamAvatar url={teams.get(t.rosterId)?.avatarUrl ?? null} name={nameOf(t.rosterId)} size={24} />
              <span className={`min-w-0 break-words text-[13px] font-semibold ${t.rosterId === meRosterId ? 'text-brand' : ''}`}>{nameOf(t.rosterId)}</span>
            </span>
            {reach.map((c) => {
              const p = t.advance?.[c.r - 1] ?? 0
              return (
                <span key={c.r} className="tabular relative text-right text-[13px] font-semibold">
                  <span className="absolute inset-y-0 right-0 -z-0 my-auto h-5 rounded bg-brand/15" style={{ width: `${Math.max(0, p) * 100}%` }} />
                  <span className="relative">{pctLabel(p)}</span>
                </span>
              )
            })}
          </div>
        ))}
        {out.length > 0 && (
          <div className="border-t border-line px-4 py-2.5 text-[11.5px] text-faint">
            <span className="font-semibold">Eliminated:</span> {out.map((t) => nameOf(t.rosterId)).join(', ')}
          </div>
        )}
        <p className="border-t border-line px-4 py-3 text-[11.5px] leading-relaxed text-faint">
          Finished games are Sleeper's results; this week's points so far count. The bracket above is the single most likely run; the odds
          here count every way it can go, so a team can be the projected champion with well under even odds.
        </p>
      </section>
    </div>
  )
}

/** The season once it's over: who won, and where everyone finished. */
export function FinishedSeason({ winners, teams, meRosterId, places = finalPlaces(winners) }: {
  winners: BracketMatch[]
  teams: Team[]
  meRosterId: number
  /** For a league that settles them without a bracket. */
  places?: Map<number, number> | null
}) {
  const inPlayoffs = new Set(winners.flatMap((m) => [m.t1, m.t2]))
  const order = standingOrder(teams)
  const byId = new Map(teams.map((t) => [t.rosterId, t]))
  // Places the playoffs settled, then the rest of the field, then everyone else, each by record.
  const last = teams.length + 1
  const sorted = places
    ? [...order].sort((a, b) => (places.get(a) ?? last) - (places.get(b) ?? last) || Number(inPlayoffs.has(b)) - Number(inPlayoffs.has(a)))
    : order
  const champion = places && places.get(sorted[1]) !== 1 ? byId.get(sorted[0]) : undefined
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold">Season over</h2>
        <p className="mt-0.5 text-[12.5px] text-muted">
          {!winners.length ? 'Final standings.' : places ? 'Final places from the playoffs.' : "Sleeper hasn't posted the final yet. These are the regular-season standings."}
        </p>
      </div>
      {champion && (
        <div className="flex items-center gap-3 rounded-2xl bg-warn/[0.08] px-4 py-4 ring-1 ring-warn/40">
          <TeamAvatar url={champion.avatarUrl} name={champion.name} size={44} />
          <div className="min-w-0">
            <div className="text-[12px] font-bold text-warn">Champion</div>
            <div className="break-words text-[17px] font-bold">{champion.name}</div>
          </div>
        </div>
      )}
      <ol className="overflow-hidden rounded-2xl bg-panel">
        {sorted.map((id, i) => {
          const team = byId.get(id)!
          const me = id === meRosterId
          const { wins, losses, ties, pf } = team.record
          return (
            <li key={id} className={`flex items-center gap-3 border-b border-line/50 px-3 py-2.5 last:border-b-0 sm:px-4 ${me ? 'bg-brand/[0.06]' : ''}`}>
              <span className="tabular w-6 shrink-0 text-[15px] font-bold">{places ? (places.get(id) ?? <span className="text-faint">–</span>) : i + 1}</span>
              <TeamAvatar url={team.avatarUrl} name={team.name} size={32} />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-1.5">
                  <span className="min-w-0 break-words text-[14px] font-semibold">{team.name}</span>
                  {me && <span className="shrink-0 rounded bg-brand/20 px-1.5 text-[10px] font-bold text-brand">YOU</span>}
                </span>
                {winners.length > 0 && !inPlayoffs.has(id) && <span className="block text-[11.5px] text-muted">Missed the playoffs</span>}
              </span>
              <span className="tabular shrink-0 text-right">
                {wins + losses + ties > 0 && (
                  <span className="block text-[13px] font-semibold">
                    {wins}-{losses}
                    {ties ? `-${ties}` : ''}
                  </span>
                )}
                <span className="block text-[11.5px] text-muted">{Math.round(pf).toLocaleString()} pts</span>
              </span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

const SHORT_ROUND: Record<number, string> = { 1: 'Final', 2: 'Semis', 3: 'Quarters' }
const pctLabel = pct
