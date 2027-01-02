// One to four players side by side: who's ahead this week, what the gap is made of, and what it means for your lineup.
// Every number comes from lib/headToHead.ts, which takes them from where the other pages do.
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { edge } from '../lib/compare'
import { useLongTerm } from '../lib/useLongTerm'
import {
  adviceOn, bestLineup, comparable, gapOf, headsOf, leans, noLineYet, otherThanList, rangeOf, reasons, rowOf, seasonRead, seatOf, START, startOf, STARTS, stillOpen, tooCloseTo, topChance, pts, weekRead,
  type Advice, type Head, type Reason, type Say, type Seat,
} from '../lib/headToHead'
import { HowMade } from './HowMade'
import { ordinal, bookNames, bookText, spreadText, statRows } from '../lib/lines'
import { SLOT_LABEL, starterSlots } from '../lib/lineup'
import { gameLabel, type LiveWeek } from '../lib/live'
import { percentOf } from '../lib/percent'
import { addPick, MOST, removePick, restorePicks, swapPick, usePicked } from '../lib/picked'
import { DAY_WORD, practiceDays } from '../lib/playOdds'
import type { PlayerRankings } from '../lib/playerRanks'
import { tagOf } from '../lib/flags'
import { scoreStats, type ProjectionMode } from '../lib/scoring'
import { getWeekStats, startsDefenders } from '../lib/sleeper'
import { loadTrends, readOf, type Trends } from '../lib/trend'
import type { SharedPickups } from '../lib/trade'
import type { League, Player, Team } from '../lib/types'
import type { LeagueBoard } from '../lib/useProjections'
import { weatherHurts, weatherShort, weatherTitle } from '../lib/weather'
import { BoardSheet, opponentOf } from './BoardSheet'
import { Card, Who } from './bits'
import { More } from './Card'
import { Cross, PlayerFinder, type QuickPicks } from './PlayerPicks'
import { shortName } from './PlayerRow'
import { ProjectionNote } from './ProjectionNote'
import { Sheet } from './Sheet'
import { sayRead } from './ValueTrends'
import { fmt1, GradeChip, InjuryTag, kickLabel, PlayerAvatar, posColor, PosText, signed, solid } from './ui'

interface Props {
  league: League
  /** The teams still in, and every team. */
  teams: Team[]
  everyone: Team[]
  players: Map<string, Player>
  currentWeek: number
  rosWeeks: number[]
  meRosterId: number
  mode: ProjectionMode
  live?: LiveWeek | null
  board: LeagueBoard
  /** Player rankings for the rest of the season, as its own tab shows them. */
  rankings: PlayerRankings
  /** Your week and your pickups, as My team has them. */
  shared: SharedPickups | null
  tradeLink: (id: string) => string | undefined
  onTrend: (id: string) => void
}

const NO_IDS: string[] = []
const t1 = (t: number) => fmt1(t / 10).replace('-', '−')
const plusOf = (t: number) => signed(t / 10, 1)

export function HeadToHead({ league, teams, everyone, players, currentWeek, rosWeeks, meRosterId, mode, live, board, rankings, shared, tradeLink, onTrend }: Props) {
  const { ids: picked, before } = usePicked()
  const ids = useMemo(() => picked.filter((id) => players.has(id)), [picked, players])
  const [card, setCard] = useState<string | null>(null)
  /** Choosing a player: who he takes the place of, or null for an empty place. */
  const [finding, setFinding] = useState<{ out: string | null } | null>(null)
  const [pair, setPair] = useState<string | null>(null)

  const team = shared?.team ?? null
  const slots = useMemo(() => starterSlots(league.roster_positions), [league.roster_positions])
  // Once the week is over, the one that's left to decide is the next.
  const done = !!live && live.games.size > 0 && [...live.games.values()].every((g) => g.state === 'final')
  const week = done && rosWeeks.includes(currentWeek + 1) ? currentWeek + 1 : currentWeek
  const heads = useMemo(
    () => headsOf(ids, { week, currentWeek, players, board, ranks: rankings.byId, scoring: league.scoring_settings, factors: team?.factors }),
    [ids, week, currentWeek, players, board, rankings, league.scoring_settings, team],
  )
  const read = useMemo(() => weekRead(heads), [heads])
  const chances = useMemo(() => topChance(read.order), [read])
  const seatCtx = useMemo(
    () => team && { team, board, slots, positionsOf: (id: string) => players.get(id)?.positions ?? [], week, currentWeek },
    [team, board, slots, players, week, currentWeek],
  )
  const seats = useMemo(() => seatCtx && new Map(heads.map((h) => [h.id, seatOf(h.id, seatCtx)])), [heads, seatCtx])
  const unit = shared ? `${shared.weighted ? 'expected points' : 'points'} over ${shared.weeks.length > 1 ? `Weeks ${shared.weeks[0]}–${shared.weeks[shared.weeks.length - 1]}` : `Week ${shared.weeks[0]}`}` : ''
  const advice = useMemo(() => (team && shared ? adviceOn(ids, team, shared.list, unit, (a, b) => Math.round(10 * edge(board.scorer.points(a, week), board.scorer.points(b, week)))) : []), [ids, team, shared, unit, board, week])
  const season = useMemo(() => seasonRead(heads, rosWeeks.filter((w) => w >= week)), [heads, rosWeeks, week])

  const owner = useMemo(() => new Map(everyone.flatMap((t) => [...t.active, ...t.reserve, ...t.taxi].map((id) => [id, t] as const))), [everyone])
  const whose = (id: string) => {
    const t = owner.get(id)
    return !t ? <span className="font-semibold text-up">Free agent</span> : t.rosterId === meRosterId ? <span className="font-semibold text-brand">Yours</span> : <span className="break-words">{t.name}</span>
  }
  const mine = teams.find((t) => t.rosterId === meRosterId)
  const positions = useMemo(() => new Set(rankings.positions.map((p) => p.pos)), [rankings])
  const quick = useMemo((): QuickPicks[] => {
    const pts = (id: string) => board.scorer.points(id, week)
    const by = (list: string[]) => [...list].sort((a, b) => pts(b) - pts(a))
    const starts = new Set(seatCtx ? bestLineup(seatCtx).slots.flatMap((s) => s.playerId ?? []) : (mine?.starters ?? []))
    const roster = mine ? mine.active : NO_IDS
    const wire = shared?.list.map((x) => x.id) ?? NO_IDS
    const free = [...board.projections.keys()].filter((id) => !owner.has(id) && positions.has(players.get(id)?.pos ?? '') && !wire.includes(id) && (board.scorer.live(id)?.state ?? 'pre') === 'pre')
    return [
      { title: 'Your bench', ids: by(roster.filter((id) => !starts.has(id))) },
      { title: 'Your starters', ids: by(roster.filter((id) => starts.has(id))) },
      { title: 'Free agents', ids: [...wire, ...by(free).slice(0, Math.max(0, 8 - wire.length))] },
    ]
  }, [board, week, seatCtx, mine, shared, owner, positions, players])
  const finder = (onPick: (id: string) => void) => (
    <PlayerFinder players={players} positions={positions} quick={quick} except={ids} order={(id) => board.scorer.points(id, week) + (rankings.byId.get(id)?.value ?? -50)} whose={whose} onPick={onPick} />
  )

  const n = heads.length
  const say = (x: Say) => x.map((p, i) => (typeof p === 'string' ? <span key={i}>{afterJr(x[i - 1], p)}</span> : <Who key={i} id={p.id} players={players} onOpen={setCard} />))
  /** "Jr." ends a sentence on its own. */
  const dot = (id: string, rest = '.') => (shortName(players.get(id), id).endsWith('.') && rest.startsWith('.') ? rest.slice(1) : rest)
  const afterJr = (b: Say[number] | undefined, rest: string) => (b && typeof b !== 'string' ? dot(b.id, rest) : rest)
  const nameOf = (id: string) => {
    const p = players.get(id)
    return p && heads.filter((h) => h.player?.last === p.last).length < 2 ? p.last : shortName(p, id)
  }
  // The choices still open come first.
  const toGo = (p: readonly [Head, Head]) => p.filter((h) => h.state === 'pre').length
  const all = read.order.flatMap((a, i) => read.order.slice(i + 1).map((b) => [a, b] as const)).sort((p, q) => toGo(q) - toGo(p))
  // Nobody asks why someone who's out is behind, or weighs a finished game against one to come.
  const askable = all.filter(([a, b]) => (comparable(a, b, 'steps') || comparable(a, b, 'from')) && (a.state === 'final') === (b.state === 'final'))
  const pairs = askable.length ? askable : all.slice(0, 1)
  const keyOf = (a: string, b: string) => [a, b].sort().join()
  const chosen = pairs.find(([a, b]) => keyOf(a.id, b.id) === pair) ?? pairs[0]
  const starting = heads.filter((h) => seats?.get(h.id)?.mine && seats.get(h.id)!.slot)
  const allStart = n > 1 && starting.length === n

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h2 className="text-xl font-bold">Compare players</h2>
          <p className="text-[12.5px] text-muted">Up to four, in your league’s scoring. Week {week}.</p>
        </div>
        <ProjectionNote mode={mode} replay={league.replay} />
      </div>

      {before && before.some((id) => !ids.includes(id)) && (
        <button type="button" onClick={restorePicks} className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 rounded-full bg-panel px-4 py-1.5 text-left text-[12.5px] font-semibold text-brand hover:bg-panel-2">
          Back to your last comparison
          <span className="flex -space-x-1.5">
            {before.map((id) => (
              <PlayerAvatar key={id} id={id} pos={players.get(id)?.pos ?? '?'} size={22} />
            ))}
          </span>
        </button>
      )}

      {n > 0 && (
        <section className="rounded-2xl bg-panel px-1.5 py-3 sm:px-4">
          <div className="grid gap-y-3" style={{ gridTemplateColumns: `repeat(${Math.max(2, Math.min(MOST, n + 1))}, minmax(0, 1fr))` }}>
            {heads.map((h) => (
              <div key={h.id} className="flex min-w-0 flex-col items-center px-0.5 text-center">
                <button type="button" onClick={() => setCard(h.id)} className="flex w-full flex-col items-center rounded-xl pt-1 transition hover:bg-panel-2" aria-label={`${nameOf(h.id)}, open his card`}>
                  <PlayerAvatar id={h.id} pos={h.pos} size={n > 2 ? 46 : 56} />
                  <span className={`mt-1.5 flex items-center text-[12.5px] leading-tight font-semibold sm:min-h-0 sm:text-[14px] ${n > 1 && heads.some((x) => nameOf(x.id).length > 11) ? 'min-h-[2lh]' : ''}`}>{nameOf(h.id)}</span>
                  <span className="text-[11px] text-muted">
                    <PosText pos={h.pos} /> {h.player?.team ?? 'FA'}
                    <InjuryTag player={h.player} />
                  </span>
                  <span className="tabular mt-1 text-[20px] leading-tight font-semibold">{fmt1(h.main)}</span>
                  <span className="text-[11px] leading-tight text-muted">{h.state === 'bye' ? 'bye' : h.state === 'off' ? (h.plays > 0 ? 'no projection' : 'not playing') : h.note}</span>
                </button>
                <span className="mt-auto flex items-center justify-center pt-1">
                  <button type="button" onClick={() => setFinding({ out: h.id })} className="min-h-9 rounded-full px-2 text-[12px] font-semibold text-brand hover:bg-panel-2">
                    Swap
                  </button>
                  <button type="button" onClick={() => removePick(h.id)} aria-label={`Remove ${nameOf(h.id)}`} className="flex size-9 items-center justify-center rounded-full text-muted hover:bg-panel-2 hover:text-ink">
                    <Cross size={10} />
                  </button>
                </span>
              </div>
            ))}
            {n < MOST && (
              <button type="button" onClick={() => setFinding({ out: null })} className="flex min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl px-1 text-[12.5px] font-semibold text-brand hover:bg-panel-2">
                <span className="grid size-11 place-items-center rounded-full text-[22px] leading-none font-normal ring-1 ring-line">+</span>
                Add
              </button>
            )}
          </div>
        </section>
      )}

      {n < 2 && (
        <Card title={n ? 'Who else?' : 'Who are you deciding between?'}>
          <div className="px-4 py-3.5">{finder(addPick)}</div>
        </Card>
      )}

      {n > 0 && (
        <Card title={`${n > 1 ? 'Who’s ahead ' : ''}${week === currentWeek ? 'this week' : `in Week ${week}`}`.replace(/^[ti]/, (c) => c.toUpperCase())}>
          <div className="space-y-2.5 px-4 py-3.5">
            <p className="text-[15px] leading-7 text-pretty">{say(read.say)}</p>
            {read.also.map((x, i) => (
              <p key={i} className="text-[13px] leading-6 text-muted">{say(x)}</p>
            ))}
            {allStart && (
              <p className="text-[13.5px] leading-6 font-semibold text-up">{n === 2 ? 'Both' : `All ${n === 3 ? 'three' : 'four'}`} are in your best lineup, so you don’t have to choose.</p>
            )}
            {advice.map((x) => (
              <AdviceLine key={x.key} x={x} say={say} full={n >= MOST} nameOf={(id) => shortName(players.get(id), id)} />
            ))}
          </div>
          {n > 1 && (
            <ol className="border-t border-line/60">
              {read.order.map((h, i) => (
                <li key={h.id} className="flex items-center gap-2.5 border-b border-line/60 px-4 py-2 last:border-b-0">
                  <span className="tabular w-4 shrink-0 text-[13px] font-semibold text-muted">{read.close.length > 1 && read.close.includes(h.id) ? '=' : i + 1}</span>
                  <PlayerAvatar id={h.id} pos={h.pos} size={28} />
                  <span className="min-w-0 flex-1 text-[13.5px] leading-tight font-semibold">{nameOf(h.id)}</span>
                  {chances && (
                    <span className="tabular text-right text-[12px] text-muted">
                      <span className="font-semibold text-ink">{chances[i]}%</span>
                    </span>
                  )}
                  <span className="tabular w-11 shrink-0 text-right text-[14px] font-semibold">{fmt1(h.points)}</span>
                </li>
              ))}
              {chances && <li className="px-4 pb-3 text-[11.5px] text-faint">The % is his chance to score the most of {n === 2 ? 'the two' : 'these'}, from how far projections at each position have missed.</li>}
            </ol>
          )}
        </Card>
      )}

      {chosen && (
        <Card title="Why">
          {pairs.length > 1 && (
            <div className="flex flex-wrap gap-1.5 px-4 pt-3" role="group" aria-label="Which two">
              {pairs.map(([a, b]) => {
                const on = a === chosen[0] && b === chosen[1]
                return (
                  <button key={keyOf(a.id, b.id)} type="button" aria-pressed={on} onClick={() => setPair(keyOf(a.id, b.id))} className={`min-h-9 rounded-full px-3 text-[12px] font-semibold ring-1 transition ${on ? 'bg-panel-3 text-ink ring-faint/60' : 'text-muted ring-line hover:text-ink'}`}>
                    {nameOf(a.id)} or {nameOf(b.id)}
                  </button>
                )
              })}
            </div>
          )}
          <Why key={keyOf(chosen[0].id, chosen[1].id)} a={chosen[0]} b={chosen[1]} scoring={league.scoring_settings} who={(id) => <Who id={id} players={players} onOpen={setCard} />} nameOf={nameOf} />
        </Card>
      )}

      {heads.some((h) => stillOpen(h).length) && (
        <Card title="What could still change it">
          <div className="divide-y divide-line/60">
            {heads.map((h) => {
              const open = stillOpen(h)
              return open.length > 0 && (
                <div key={h.id} className="flex gap-3 px-4 py-2.5">
                  <PlayerAvatar id={h.id} pos={h.pos} size={28} />
                  <div className="min-w-0 flex-1 text-[13px] leading-relaxed">
                    <div className="font-semibold">{nameOf(h.id)}</div>
                    {open.map((x) => (
                      <p key={x} className="text-pretty text-muted">{x}</p>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      {n > 0 && <Ranges heads={heads} nameOf={nameOf} />}

      {n > 0 && mine && (
        <Card title="In your lineup">
          {!seats ? (
            <p className="px-4 py-3.5 text-[13px] text-muted">Working out your best lineup…</p>
          ) : (
            <div className="divide-y divide-line/60">
              {heads.map((h) => (
                <div key={h.id} className="flex items-center gap-3 px-4 py-2.5">
                  <PlayerAvatar id={h.id} pos={h.pos} size={28} />
                  <p className="min-w-0 flex-1 text-[13px] leading-6 text-pretty">
                    <span className="font-semibold">{nameOf(h.id)}</span> <SeatLine h={h} seat={seats.get(h.id)!} who={(id) => <Who id={id} players={players} onOpen={setCard} />} />{' '}
                    {seatCtx && say(otherThanList(h.id, seats.get(h.id)!, seatCtx) ?? [])}
                  </p>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {n > 0 && (
        <Card title="Rest of season">
          <div className="space-y-2 px-4 py-3.5">
            {season ? (
              <>
                <p className="text-[14px] leading-7 text-pretty">{say(season.say)}</p>
                {season.order.length > 1 && (
                  <p className="text-[12.5px] leading-relaxed text-muted">
                    {season.order.map((h) => `${nameOf(h.id)} ${signed(h.rank!.value, 1)}`).join(', ')}. Value is points over a replacement, as in Player rankings.
                  </p>
                )}
                {season.unranked.length > 0 && <p className="text-[12.5px] text-muted">Not projected for anything: {season.unranked.map(nameOf).join(', ')}.</p>}
              </>
            ) : (
              <p className="text-[13px] leading-relaxed text-muted">Week {week} is the last one that counts in this league, so this week is the only question.</p>
            )}
          </div>
        </Card>
      )}

      {n > 0 && <StepTable heads={heads} nameOf={nameOf} />}
      {n > 0 && (
        <Metrics heads={heads} week={week} currentWeek={currentWeek} board={board} rankings={rankings} league={league} everyone={everyone} players={players} rosWeeks={rosWeeks} nameOf={nameOf} whose={whose} />
      )}

      {finding && (
        <Sheet title={finding.out ? `Swap out ${nameOf(finding.out)}` : 'Add a player'} onClose={() => setFinding(null)}>
          <div className="min-h-[50dvh] px-5 pt-3 pb-5">
            {finder((id) => {
              if (finding.out) swapPick(finding.out, id)
              else addPick(id)
              setFinding(null)
            })}
          </div>
        </Sheet>
      )}
      {card && (
        <BoardSheet id={card} board={board} players={players} currentWeek={currentWeek} rosWeeks={rosWeeks} tradeLink={tradeLink(card)} onTrend={onTrend} onClose={() => setCard(null)} />
      )}
    </div>
  )
}

/** What My team says about them, and the one it's about if he isn't here. */
function AdviceLine({ x, say, full, nameOf }: { x: Advice; say: (x: Say) => ReactNode; full: boolean; nameOf: (id: string) => string }) {
  return (
    <div className="rounded-xl bg-panel-2 px-3.5 py-2.5 text-[13px] leading-6">
      {say(x.say)}
      {!full && x.missing.length > 0 && (
        <span className="mt-1 flex flex-wrap gap-2">
          {x.missing.slice(0, 2).map((id) => (
            <button key={id} type="button" onClick={() => addPick(id)} className="min-h-9 rounded-full px-3 text-[12px] font-semibold text-brand ring-1 ring-line hover:bg-panel-3">
              Add {nameOf(id)}
            </button>
          ))}
        </span>
      )}
    </div>
  )
}

// ── why ─────────────────────────────────────────────────────────────────────

/** "betting lines +0.9, weather +0.6, and +0.1 from the rest": as many as fit in a sentence, adding up to the gap. */
function inWords(list: Reason[], most = 3) {
  const top = list.length > most + 1 ? list.slice(0, most) : list
  const rest = list.slice(top.length).reduce((s, r) => s + r.gap, 0)
  const words = top.map((r) => `${/^(Sleeper|ESPN|LAZER)/.test(r.label) ? r.label : r.label[0].toLowerCase() + r.label.slice(1)}\u00a0${plusOf(r.gap)}`)
  return words.join(', ') + (list.length > top.length ? `, the rest\u00a0${plusOf(rest)}` : '')
}

function Why({ a, b, scoring, who, nameOf }: { a: Head; b: Head; scoring: Record<string, number>; who: (id: string) => ReactNode; nameOf: (id: string) => string }) {
  const gap = gapOf(a, b)
  const over = [a, b].find((h) => h.state === 'final')
  const next = [a, b].find((h) => h.state !== 'final')
  // One number is settled and the other a guess: there's nothing to weigh up.
  if (over && next)
    return (
      <p className="px-4 py-3.5 text-[13.5px] leading-7 text-pretty">
        {who(over.id)} has played: his {fmt1(over.main)} is settled. {who(next.id)} {next.points > 0 ? `counts for ${fmt1(next.points)} until his own game is over` : 'isn’t expected to add anything'}, so there’s no choice left between them.
      </p>
    )
  const steps = comparable(a, b, 'steps') ? reasons(a, b, 'steps') : []
  const from = comparable(a, b, 'from') ? reasons(a, b, 'from') : []
  const lean = a.state === 'pre' && b.state === 'pre' ? leans(a, b, scoring) : { a: [], b: [] }
  const close = a.state === 'pre' && b.state === 'pre' && tooCloseTo(a, b)
  const main = steps.length ? steps : from
  return (
    <div className="space-y-4 px-4 py-3.5">
      {main.length > 0 ? (
        <p className="text-[14px] leading-7 text-pretty">
          {gap ? <>{who(a.id)} is {close ? 'only ' : ''}{t1(gap)} ahead of {who(b.id)}: </> : <>{who(a.id)} and {who(b.id)} come out the same{main.length ? ', by different roads. ' : ' all the way through'}</>}
          {gap
            ? [inWords(main.filter((r) => r.gap > 0)), inWords(main.filter((r) => r.gap < 0))].filter(Boolean).join('. Against that: ')
            : main.length > 0 && `For ${nameOf(a.id)}: ${inWords(main.filter((r) => r.gap > 0))}. For ${nameOf(b.id)}: ${inWords(main.filter((r) => r.gap < 0).map((r) => ({ ...r, gap: -r.gap })))}`}.
        </p>
      ) : (
        <p className="text-[13.5px] leading-7 text-muted">
          {gap || a.points > 0 ? <>There’s nothing to take apart between {who(a.id)} and {who(b.id)}: {[a, b].filter((h) => !h.steps.length && !h.from.length).map((h) => nameOf(h.id)).join(' and ')} {[a, b].every((h) => !h.steps.length && !h.from.length) ? 'have' : 'has'} no projection to break down.</> : 'Neither is projected for anything this week.'}
        </p>
      )}
      <div className={`grid gap-4 ${from.length && steps.length ? 'lg:grid-cols-2 lg:gap-8' : ''}`}>
        {from.length > 0 && <Reasons title="Where the points come from" of="from" list={from} a={a} b={b} gap={gap} nameOf={nameOf} />}
        {steps.length > 0 && <Reasons title="How LAZER got to each number" of="steps" list={steps} a={a} b={b} gap={gap} nameOf={nameOf} />}
      </div>
      {(lean.a.length > 0 || lean.b.length > 0) && (
        <div>
          <h4 className="mb-2 font-sans text-[13px] font-semibold">{close ? 'What leans each way' : 'What speaks for each'}</h4>
          <div className="grid gap-2 sm:grid-cols-2">
            {([[a, lean.a], [b, lean.b]] as const).map(([h, list]) => (
              <div key={h.id} className="rounded-xl bg-panel-2 px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-[13px] font-semibold">
                  <PlayerAvatar id={h.id} pos={h.pos} size={22} />
                  {nameOf(h.id)}
                </div>
                <ul className="mt-1 text-[12.5px] leading-relaxed text-muted">
                  {list.map((x) => (
                    <li key={x} className="first-letter:uppercase">{x}</li>
                  ))}
                  {!list.length && <li>Nothing that stands out</li>}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/** Each reason as a bar toward the player it helps, biggest first. */
function Reasons({ title, of, list, a, b, gap, nameOf }: { title: string; of: 'steps' | 'from'; list: Reason[]; a: Head; b: Head; gap: number; nameOf: (id: string) => string }) {
  const most = Math.max(...list.map((r) => Math.abs(r.gap)))
  const same = Math.round(a[of].reduce((s, x) => s + x.tenths, 0) - list.reduce((s, r) => s + (r.a ?? 0), 0))
  const val = (h: Head, x: number | null, r: Reason) => (x === null ? (r.part === 'books' && noLineYet(h) ? 'no line yet' : '–') : r.label === STARTS ? `${t1(x)} (${startOf(h)})` : t1(x))
  return (
    <section>
      <h4 className="font-sans text-[13px] font-semibold">{title}</h4>
      <div className="mt-1 flex items-center justify-between text-[12px] text-muted">
        <span className="flex items-center gap-1.5"><PlayerAvatar id={a.id} pos={a.pos} size={20} />{nameOf(a.id)}</span>
        <span className="flex items-center gap-1.5">{nameOf(b.id)}<PlayerAvatar id={b.id} pos={b.pos} size={20} /></span>
      </div>
      <ul className="tabular mt-1 divide-y divide-line/50">
        {list.map((r) => {
          const mine = r.gap > 0
          return (
            <li key={r.part} className="py-2">
              <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-baseline gap-2 text-[12.5px]">
                <span className={mine ? 'font-semibold' : 'text-muted'}>{val(a, r.a, r)}</span>
                <span className="text-center">{r.label}</span>
                <span className={`text-right ${mine ? 'text-muted' : 'font-semibold'}`}>{val(b, r.b, r)}</span>
              </div>
              <div className="mt-1 grid grid-cols-2 items-center">
                {[true, false].map((left) => (
                  <span key={String(left)} className={`flex h-4 items-center gap-1.5 ${left ? 'flex-row-reverse border-r border-faint/60' : ''}`}>
                    {mine === left && (
                      <>
                        <span className={`h-1.5 ${left ? 'rounded-l-full' : 'rounded-r-full'}`} style={{ width: `${Math.max(3, (72 * Math.abs(r.gap)) / most)}%`, background: posColor((left ? a : b).pos) }} />
                        <span className="text-[11.5px] font-semibold">{t1(Math.abs(r.gap))}</span>
                      </>
                    )}
                  </span>
                ))}
              </div>
            </li>
          )
        })}
        {same !== 0 && (
          <li className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-baseline gap-2 py-2 text-[12.5px] text-muted">
            <span>{t1(same)}</span>
            <span>The same for both</span>
            <span className="text-right">{t1(same)}</span>
          </li>
        )}
      </ul>
      <p className="tabular border-t border-line pt-2 text-[12.5px] font-semibold">
        {gap ? `Adds up to ${t1(gap)} for ${nameOf(a.id)}` : 'Adds up to nothing between them'} <span className="font-normal text-muted">({fmt1(a.points)} to {fmt1(b.points)})</span>
      </p>
    </section>
  )
}

/** Where each one is likely to land, on one scale. */
function Ranges({ heads, nameOf }: { heads: Head[]; nameOf: (id: string) => string }) {
  const rows = heads.flatMap((h) => {
    const r = rangeOf(h)
    return r ? [{ h, r }] : []
  })
  if (!rows.length) return null
  const top = Math.max(...rows.map((x) => x.r.high)) * 1.05
  const calm = rows.reduce((a, b) => (b.r.sd < a.r.sd ? b : a))
  const wild = rows.reduce((a, b) => (b.r.sd > a.r.sd ? b : a))
  return (
    <Card title="How sure is it?">
      <div className="space-y-2.5 px-4 py-3.5">
        {wild.r.sd - calm.r.sd >= 0.8 && (
          <p className="text-[13.5px] leading-relaxed text-pretty">
            {nameOf(calm.h.id)} is the steadier one. {nameOf(wild.h.id)} swings more{wild.r.high > calm.r.high ? `, with the bigger upside (${wild.r.high} to ${calm.r.high} in a good week)` : ''}.
          </p>
        )}
        {rows.map(({ h, r }) => (
          <div key={h.id} className="flex items-center gap-2.5">
            <PlayerAvatar id={h.id} pos={h.pos} size={26} />
            <span className="w-[4.9rem] shrink-0 text-[12.5px] leading-tight font-semibold">{nameOf(h.id)}</span>
            <span className="relative h-2 flex-1 rounded-full bg-panel-3" aria-hidden>
              <span className="absolute inset-y-0 rounded-full" style={{ left: `${(100 * r.low) / top}%`, width: `${(100 * (r.high - r.low)) / top}%`, background: posColor(h.pos) }} />
            </span>
            <span className="tabular w-14 shrink-0 text-right text-[12.5px] font-semibold">{r.low} to {r.high}</span>
          </div>
        ))}
        <p className="text-[11.5px] leading-relaxed text-faint">Where he lands about two weeks in three if he plays, from how far projections like his have missed at his position. It isn’t his own history.</p>
      </div>
    </Card>
  )
}

function SeatLine({ h, seat, who }: { h: Head; seat: Seat; who: (id: string) => ReactNode }) {
  const { mine, slot, over, adds, locked } = seat
  const at = slot && <span className="font-semibold">{SLOT_LABEL[slot] ?? slot}</span>
  const by = adds === null ? '' : pts(Math.round(adds * 10))
  if (locked) return <>{slot ? <>is locked in at {at}.</> : `${h.state === 'final' ? 'has played' : 'is playing'}${mine ? ' on your bench, so he can’t go in.' : ', so he can’t help you this week.'}`}</>
  if (slot && mine) return <>starts at {at}.{over ? <> Without him it’s {who(over)}, {by} fewer.</> : ` Nobody else can fill in: ${by} fewer without him.`}</>
  if (slot) return <>isn’t on your team. He’d start at {at}{over ? <> over {who(over)}</> : ''}, {by} more.</>
  if (adds === null) return <>{h.points > 0 ? 'doesn’t fit a spot in your lineup.' : 'has no points to add this week.'}</>
  return <>{mine ? 'sits' : 'isn’t on your team, and he’d sit'}. {over ? <>Starting him over {who(over)} {Math.abs(adds) < 0.05 ? 'changes nothing' : `would cost ${by}`}.</> : ''}</>
}

// ── side by side ────────────────────────────────────────────────────────────

interface Cell { value: ReactNode; sub?: ReactNode; /** What he's compared on; left out, he isn't. */ n?: number }
interface Row { label: string; cells: Cell[]; best?: 'high' | 'low'; strong?: boolean }

/** On a phone the label sits over its row, so four players have the whole width. */
function Grid({ heads, rows, nameOf }: { heads: Head[]; rows: Row[]; nameOf: (id: string) => string }) {
  const cols = { '--cols': heads.length } as CSSProperties
  const line = 'grid grid-cols-[repeat(var(--cols),minmax(0,1fr))] sm:grid-cols-[10.5rem_repeat(var(--cols),minmax(0,1fr))]'
  return (
    <div role="table" className="tabular text-[13px]" style={cols}>
      <div role="row" className={`${line} border-b border-line/60 pb-1.5`}>
        <span role="columnheader" className="hidden sm:block"><span className="sr-only">What</span></span>
        {heads.map((h) => (
          <span role="columnheader" key={h.id} className="px-0.5 text-center text-[11.5px] leading-tight font-semibold text-muted sm:text-[12.5px]">{nameOf(h.id)}</span>
        ))}
      </div>
      {rows.map((r) => {
        const ns = r.cells.flatMap((c) => (c.n === undefined ? [] : [c.n]))
        const win = r.best && ns.length > 1 && new Set(ns).size > 1 ? (r.best === 'high' ? Math.max(...ns) : Math.min(...ns)) : null
        return (
          <div role="row" key={r.label} className={`${line} items-baseline border-b border-line/50 py-1.5 last:border-b-0 ${r.strong ? 'font-semibold' : ''}`}>
            <span role="rowheader" className={`col-span-full text-center text-[11.5px] sm:col-span-1 sm:text-left sm:text-[12.5px] ${r.strong ? '' : 'text-muted'}`}>{r.label}</span>
            {r.cells.map((c, i) => {
              const top = win !== null && c.n === win
              return (
                <span role="cell" key={heads[i].id} className="min-w-0 px-0.5 text-center leading-snug">
                  <span className={top ? 'font-semibold text-up' : 'font-medium'}>
                    {c.value}
                    {top && <span className="sr-only"> (best)</span>}
                  </span>
                  {c.sub && <span className="block text-[11px] leading-tight text-muted">{c.sub}</span>}
                </span>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

const ORDER = [START, 'own', 'sleeper', 'covering', 'espn', 'books', 'game', 'team', 'weather', 'alone', 'hurt', 'sits', 'played']
/** One this version doesn't know goes after the ones it does, before his chance to play. */
const placeOf = (part: string) => (ORDER.includes(part) ? ORDER.indexOf(part) : ORDER.indexOf('hurt') - 0.5)
const none = (text: string): Cell => ({ value: <span className="text-[11.5px] font-normal text-faint">{text}</span> })

/** LAZER's working for everyone at once, adding up to each number. */
function StepTable({ heads, nameOf }: { heads: Head[]; nameOf: (id: string) => string }) {
  const [a] = heads
  const has = heads.some((h) => h.steps.length)
  const parts = [...new Map(heads.flatMap((h) => h.steps.map((s) => [rowOf(s), s.label] as const)))].sort(([x], [y]) => placeOf(x) - placeOf(y))
  const mixed = new Set(heads.flatMap((h) => startOf(h) ?? [])).size > 1
  const rows: Row[] = parts.map(([part, label]) => ({
    label: mixed && part === START ? STARTS : label,
    cells: heads.map((h) => {
      const s = h.steps.find((x) => rowOf(x) === part)
      if (!s) return h.steps.length && part === 'books' && noLineYet(h) ? none('no line yet') : none('–')
      return s.first ? { value: t1(s.tenths), sub: mixed ? startOf(h) : undefined } : { value: <span className={s.tenths > 0 ? 'text-up' : 'text-down'}>{plusOf(s.tenths)}</span> }
    }),
  }))
  rows.push({ label: heads.some((h) => h.state === 'live' || h.state === 'final') ? 'Projection, pace or score' : 'Projection', strong: true, cells: heads.map((h) => ({ value: fmt1(h.points) })) })
  return (
    <Card title="Step by step">
      <div className="px-2 py-3 sm:px-4">
        {has ? (
          <>
            <Grid heads={heads} rows={rows} nameOf={nameOf} />
            <div className="px-2 sm:px-0">
              <More label="What the steps are">
                <p><HowMade /></p>
                <p>Each step is in your league’s points, and they add up to the projection.</p>
              </More>
            </div>
          </>
        ) : (
          <p className="px-2 text-[13px] text-muted">{a.lab ? 'There’s no projection here to take apart.' : 'These are Sleeper’s projections, which come without their working. Lineup Lab’s own show every step.'}</p>
        )}
      </div>
    </Card>
  )
}

const GROUPS = ['This week', 'Projected stats', 'Betting lines', 'Rank and value', 'So far this season'] as const
type Group = (typeof GROUPS)[number]

function Metrics({ heads, week, currentWeek, board, rankings, league, everyone, players, rosWeeks, nameOf, whose }: {
  heads: Head[]; week: number; currentWeek: number; board: LeagueBoard; rankings: PlayerRankings; league: League; everyone: Team[]; players: Map<string, Player>; rosWeeks: number[]
  nameOf: (id: string) => string; whose: (id: string) => ReactNode
}) {
  const [open, setOpen] = useState<Set<Group>>(() => new Set(['This week']))
  const long = useLongTerm()
  const seasonOpen = open.has('So far this season')
  const [trends, setTrends] = useState<Trends | 'failed' | null>(null)
  const [lines, setLines] = useState<Map<string, Record<number, Record<string, number>>> | null>(null)
  // The season behind them is asked for when someone looks.
  useEffect(() => {
    if (!seasonOpen) return
    let on = true
    loadTrends(league, everyone, players, currentWeek, Math.max(...rosWeeks)).then((t) => on && setTrends(t), () => on && setTrends((t) => t ?? 'failed'))
    const past = Array.from({ length: currentWeek - 1 }, (_, i) => i + 1)
    getWeekStats(league.season, past, startsDefenders(league)).then((s) => on && setLines(s), () => on && setLines((s) => s ?? new Map()))
    return () => {
      on = false
    }
  }, [seasonOpen, league, everyone, players, currentWeek, rosWeeks])

  const rowsOf: Record<Group, () => Row[]> = {
    'This week': () => {
      const game = (h: Head) => h.detail?.market?.game
      const ahead = (h: Head) => h.state !== 'final' && h.state !== 'live'
      const missing = (h: Head, what = 'no line yet') => none(game(h) && ahead(h) ? what : '–')
      const out: Row[] = [{ label: heads.every((h) => h.state === 'pre') ? 'Projection' : 'Projection, pace or score', best: 'high', cells: heads.map((h) => ({ value: fmt1(h.points), n: Number(fmt1(h.points)) })) }]
      if (heads.some((h) => h.detail && h.detail.ifPlays > h.points + 0.05 && h.state === 'pre'))
        out.push({ label: 'If he plays', best: 'high', cells: heads.map((h) => (h.detail && h.state === 'pre' ? { value: fmt1(h.detail.ifPlays), n: Number(fmt1(h.detail.ifPlays)) } : none('–'))) })
      out.push({ label: 'Chance to play', best: 'high', cells: heads.map((h) => (h.state === 'bye' ? none('bye') : h.state === 'live' || h.state === 'final' ? none(h.state === 'live' ? 'playing' : 'played') : { value: percentOf(h.plays), sub: tagOf(h.player) ?? undefined, n: Math.round(h.plays * 100) })) })
      if (heads.some((h) => practiceDays(h.player).length))
        out.push({ label: 'Practice', cells: heads.map((h) => { const d = practiceDays(h.player); return d.length ? { value: <span className="text-[11.5px]">{d.map((x) => <span key={x.day} className="block">{x.day} {DAY_WORD[x.mark].toLowerCase()}</span>)}</span> } : none('not listed') }) })
      if (board.lab)
        out.push({ label: 'Sleeper’s projection', best: 'high', cells: heads.map((h) => (h.detail && h.state !== 'bye' ? { value: fmt1(h.detail.sleeper), n: Number(fmt1(h.detail.sleeper)) } : none('–'))) })
      out.push({ label: 'Opponent', cells: heads.map((h) => { const o = opponentOf(board.projections.get(h.id), week); const g = game(h); return o ? { value: o === 'BYE' ? 'Bye' : o } : g ? { value: `${g.home ? 'vs' : '@'}\u00a0${g.opp}` } : none('–') }) })
      out.push({ label: 'Kickoff', cells: heads.map((h) => { const k = h.live ? gameLabel(h.live.game) : game(h)?.kickoff ? kickLabel(game(h)!.kickoff) : ''; return k ? { value: <span className="text-[12px]">{k.replace(/\u00a0/g, ' ')}</span> } : none('–') }) })
      out.push({ label: 'Weather', cells: heads.map((h) => { const w = h.detail?.market?.weather; return !w ? none('–') : w.roof || w.sky ? { value: <span className={`text-[12px] ${weatherHurts(w, h.pos) ? 'text-down' : ''}`}>{weatherShort(w) ?? weatherTitle(w)}</span> } : none(ahead(h) ? 'no forecast yet' : '–') }) })
      out.push({ label: 'His team’s expected score', best: 'high', cells: heads.map((h) => (game(h)?.implied == null ? missing(h) : { value: game(h)!.implied, n: h.pos === 'DEF' ? undefined : game(h)!.implied! })) })
      if (heads.some((h) => h.pos === 'DEF')) out.push({ label: 'Opponent’s expected score', best: 'low', cells: heads.map((h) => (game(h)?.oppImplied == null ? missing(h) : { value: game(h)!.oppImplied, n: h.pos === 'DEF' ? game(h)!.oppImplied! : undefined })) })
      out.push({ label: 'Spread', cells: heads.map((h) => (game(h)?.spread == null ? missing(h) : { value: spreadText(game(h)!.spread!) })) })
      out.push({ label: 'Over/under', cells: heads.map((h) => (game(h)?.total == null ? missing(h) : { value: game(h)!.total })) })
      return out
    },
    'Projected stats': () => {
      const all = heads.map((h) => (h.detail && h.detail.healthy > 0 ? statRows(h.detail, h.pos) : []))
      const keys = [...new Map(all.flatMap((rows) => rows.map((r) => [r.key, r.label] as const)))]
      return keys.map(([key, label]) => ({
        label, best: key.includes('pass_int') ? 'low' : 'high',
        cells: all.map((rows) => { const r = rows.find((x) => x.key === key); return r ? { value: r.chance ? percentOf(r.proj) : fmt1(r.proj), n: r.chance ? Math.round(r.proj * 100) : Number(fmt1(r.proj)) } : none('–') }),
      }))
    },
    'Betting lines': () => {
      const all = heads.map((h) => (h.detail ? statRows(h.detail, h.pos).filter((r) => r.line) : []))
      const keys = [...new Map(all.flatMap((rows) => rows.map((r) => [r.key, r.label] as const)))]
      return keys.map(([key, label]) => ({
        label, best: key === 'pass_int' ? 'low' : 'high',
        cells: all.map((rows, i) => {
          const r = rows.find((x) => x.key === key)
          const b = r && bookText(r)
          return b ? { value: b.main, sub: b.note, n: parseFloat(b.main) } : none(heads[i].state === 'pre' ? 'no line yet' : '–')
        }),
      }))
    },
    'Rank and value': () => {
      const r = (h: Head) => h.rank
      const out: Row[] = [
        { label: 'Position rank', cells: heads.map((h) => (r(h) ? { value: `${h.pos}${r(h)!.posRank}` } : none('not ranked'))) },
        { label: 'Grade', cells: heads.map((h) => (r(h) ? { value: <GradeChip pos={h.pos} grade={r(h)!.grade} compact />, sub: r(h)!.shade } : none('–'))) },
        { label: 'Overall rank', best: 'low', cells: heads.map((h) => (r(h) ? { value: ordinal(r(h)!.rank), n: r(h)!.rank } : none('–'))) },
        { label: 'Tier, all positions', best: 'low', cells: heads.map((h) => (r(h)?.tier ? { value: r(h)!.tier, n: r(h)!.tier! } : none('below the tiers'))) },
        { label: 'Value', best: 'high', cells: heads.map((h) => (r(h) ? { value: signed(r(h)!.value, 1), n: Number(r(h)!.value.toFixed(1)) } : none('–'))) },
        { label: 'Points a game to come', best: 'high', cells: heads.map((h) => (r(h) ? { value: fmt1(r(h)!.ppg), n: Number(fmt1(r(h)!.ppg)) } : none('–'))) },
      ]
      if (long.data) out.push({ label: 'Long-term trade value', best: 'high', cells: heads.map((h) => { const w = Math.round(long.data!.worth(h.id)); return w ? { value: w.toLocaleString(), n: w } : none('none') }) })
      return out
    },
    'So far this season': () => {
      const past = Array.from({ length: Math.min(4, currentWeek - 1) }, (_, i) => currentWeek - 1 - i)
      const avg = heads.map((h) => board.actual(h.id))
      const wait = none('loading…')
      return [
        { label: 'Points a game', best: 'high', cells: avg.map((a) => (a ? { value: fmt1(a.avg), sub: solid(`${a.games} game${a.games === 1 ? '' : 's'}`), n: Number(fmt1(a.avg)) } : none('no games'))) },
        ...past.map((w): Row => ({ label: `Week ${w}`, best: 'high', cells: heads.map((h) => { if (!lines) return wait; const s = lines.get(h.id)?.[w]; const p = s && scoreStats(s, league.scoring_settings); return p === undefined ? none('didn’t play') : { value: fmt1(p), n: Number(fmt1(p)) } }) })),
        { label: 'Value trend', cells: heads.map((h) => { if (!trends) return wait; if (trends === 'failed') return none('couldn’t load'); const t = trends.players.get(h.id); const x = t && readOf(t, trends.live); return { value: <span className="block text-[11.5px] leading-snug font-normal">{x ? sayRead(x, trends.live) : t ? 'Too few games to say' : 'Never above a waiver pickup'}</span> } }) },
        { label: 'Whose team', cells: heads.map((h) => ({ value: <span className="text-[12px]">{whose(h.id)}</span> })) },
      ]
    },
  }
  const books = bookNames(heads.flatMap((h) => (h.detail ? statRows(h.detail, h.pos).flatMap((r) => r.line?.sources ?? []) : [])))
  const window = rosWeeks.length > 1 ? `over Weeks ${rosWeeks[0]}–${rosWeeks[rosWeeks.length - 1]}` : `for Week ${rosWeeks[0]}, the last one left`
  return (
    <Card title="All the numbers">
      {GROUPS.map((g) => {
        const on = open.has(g)
        const rows = on ? rowsOf[g]() : []
        return (
          <section key={g} className="border-b border-line/60 last:border-b-0">
            <button
              type="button"
              aria-expanded={on}
              onClick={() => setOpen((s) => { const next = new Set(s); if (on) next.delete(g); else next.add(g); return next })}
              className="flex min-h-12 w-full items-center justify-between px-4 text-left text-[14px] font-semibold transition hover:bg-panel-2"
            >
              {g}
              <svg width="11" height="11" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`text-muted transition-transform ${on ? 'rotate-180' : ''}`}>
                <path d="M2 3.5l3 3 3-3" />
              </svg>
            </button>
            {on && (
              <div className="px-2 pb-3.5 sm:px-4">
                {rows.length ? <Grid heads={heads} rows={rows} nameOf={nameOf} /> : <p className="px-2 text-[13px] text-muted">{g === 'Betting lines' ? 'No line on any of them yet.' : 'Nothing projected.'}</p>}
                {g === 'Betting lines' && rows.length > 0 && <p className="mt-2 px-2 text-[11.5px] text-faint sm:px-0">From {books}.</p>}
                {g === 'Rank and value' && <p className="mt-2 px-2 text-[11.5px] text-faint sm:px-0">Player rankings {window}, among {rankings.teams} teams.</p>}
              </div>
            )}
          </section>
        )
      })}
    </Card>
  )
}
