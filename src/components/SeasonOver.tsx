import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { choppedPlaces, roundOfWeek, seasonResult, unofficialNote, unofficialWeek } from '../lib/bracket'
import { lineupAt, starterSlots } from '../lib/lineup'
import { playoffRounds } from '../lib/power'
import { choppedWeek, finalWeek } from '../lib/season'
import { loadBrackets } from '../lib/settle'
import { carryPairs, getMatchupRows, getRenewal, pairRows } from '../lib/sleeper'
import type { BracketMatch, League, MatchupRow, Player, Team } from '../lib/types'
import { Card, Empty, WeekNav } from './bits'
import { LongTermTeams } from './LongTerm'
import { FinishedSeason } from './Outlook'
import { useArrived } from '../lib/arrive'
import { Loader } from './Loader'
import { ValueTrends } from './ValueTrends'
import { shortName } from './PlayerRow'
import { Dots, fmt1, PlayerAvatar, PosText, SlotBadge, TeamAvatar } from './ui'

interface Props {
  league: League
  teams: Team[]
  players: Map<string, Player>
  meRosterId: number
  /** The whole league is done, not just your team. */
  over: boolean
  /** Your Sleeper account, when it's known: whose leagues to look for the renewed one in. */
  userId: string | null
  onRenewal: (leagueId: string) => void
  view: 'team' | 'matchup' | 'trade' | 'players' | 'power' | 'history'
  nflSeason: string
  currentWeek: number
  noProjections?: boolean
  /** Changes on the slow beat: a final not posted yet is looked for again. */
  refresh: number
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`

/** How it ended, under a way on to next season's league once there is one. */
export function SeasonOver(props: Props) {
  const { league, over, userId, onRenewal } = props
  const [renewal, setRenewal] = useState<League | null>(null)
  useEffect(() => {
    if (!over || !userId) return
    let live = true
    void getRenewal(league, userId).then((l) => live && setRenewal(l))
    return () => {
      live = false
    }
    // Looked up once per league, not each time its details are read again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [league.league_id, over, userId])
  return (
    <>
      {renewal && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl bg-brand/[0.07] px-4 py-3 text-[13px] ring-1 ring-brand/30">
          <span className="font-semibold">The {renewal.season} league is open.</span>
          <button type="button" onClick={() => onRenewal(renewal.league_id)} className="rounded-full bg-brand px-4 py-2 font-semibold text-bg hover:brightness-110">
            Go to the {renewal.season} league
          </button>
        </div>
      )}
      <Ending {...props} />
    </>
  )
}

/**
 * What stands in for the tabs once there's nothing left to play for: how it ended, the
 * lineups as they were, and no projections or advice. Also for a team chopped mid-season.
 */
function Ending({ league, teams, players, meRosterId, over, view, refresh, nflSeason, currentWeek, noProjections }: Props) {
  const [trend, setTrend] = useState<string | null>(null)
  const [winners, setWinners] = useState<BracketMatch[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!over) return
    let live = true
    loadBrackets(league, finalWeek(league) + 1).then(
      (b) => {
        if (!live) return
        setWinners(b.winners)
        setFailed(false)
      },
      () => live && setFailed(true),
    )
    return () => {
      live = false
    }
  }, [league, over, refresh, attempt])

  const arrived = useArrived(!!winners)
  const me = teams.find((t) => t.rosterId === meRosterId)!
  const chopped = choppedWeek(league, me)
  const last = chopped ?? finalWeek(league)
  const lineups = view === 'team' && <PlayedLineups league={league} teams={teams} players={players} team={me} last={last} />

  if (!over) {
    const left = teams.filter((t) => !t.eliminated).length
    return (
      <div className="mb-4 space-y-4">
        <Banner team={me} title={`You were chopped in Week ${last}`}>
          You finished {ordinal(choppedPlaces(teams).get(meRosterId)!)} of {teams.length}. {left} teams are still in.
        </Banner>
        {lineups}
        {view === 'trade' && <Note>Your team is out, so there's nothing left to trade for.</Note>}
      </div>
    )
  }
  if (!winners || !arrived)
    return (
      <div className="mb-4 rounded-2xl bg-panel px-5 py-8 text-center ring-1 ring-transparent">
        {failed ? (
          <>
            <p className="text-[13px] text-down">Couldn't load how the season ended.</p>
            <button type="button" onClick={() => setAttempt((a) => a + 1)} className="mt-3 rounded-full bg-panel-3 px-4 py-2 text-[13px] font-semibold hover:bg-line">
              Try again
            </button>
          </>
        ) : (
          <Loader id="season" done={!!winners} bare steps={[{ says: ['Reading the bracket…', 'Finding the champion…'], done: false }]} />
        )}
      </div>
    )

  const { places, champion, text } = seasonResult(meRosterId, league, teams, winners)
  if (view === 'power')
    return (
      <div className="space-y-6">
        <FinishedSeason winners={winners} teams={teams} meRosterId={meRosterId} places={places} />
        <LongTermTeams teams={teams} players={players} meRosterId={meRosterId} />
      </div>
    )
  const { wins, losses, ties, pf } = me.record
  const unofficial = unofficialWeek({ winners })
  const winner = champion !== null && champion !== meRosterId ? teams.find((t) => t.rosterId === champion) : undefined
  return (
    <div className="mb-4 space-y-4">
      <Banner team={me} title={text} won={champion === meRosterId}>
        <Dots>
          {chopped ? `Chopped in Week ${chopped}` : wins + losses + ties > 0 && `${wins}-${losses}${ties ? `-${ties}` : ''}`}
          {`${fmt1(pf)} points for`}
        </Dots>
        {winner && (
          <span className="mt-1 flex items-center gap-1.5">
            Champion: <TeamAvatar url={winner.avatarUrl} name={winner.name} size={18} /> <span className="min-w-0 break-words font-semibold text-ink">{winner.name}</span>
          </span>
        )}
        {unofficial && <span className="mt-1 block">{unofficialNote(unofficial)}</span>}
        {winners.length > 0 && !places && <span className="block">Sleeper hasn't posted the final yet.</span>}
      </Banner>
      {lineups}
      {view === 'trade' && <Note>There are no games left this season for a trade to change. The deals you made are in Trade history.</Note>}
      {view === 'players' && <Note>Player rankings weigh the games still to play, and this season has none left.{!noProjections && ' Here is what everyone was worth along the way.'}</Note>}
      {view === 'players' && !noProjections && (
        <ValueTrends league={league} nflSeason={nflSeason} teams={teams} players={players} currentWeek={currentWeek} meRosterId={meRosterId} pick={trend} onPick={setTrend} active refresh={refresh} />
      )}
    </div>
  )
}

function Banner({ team, title, won = false, children }: { team: Team; title: string; won?: boolean; children: ReactNode }) {
  return (
    <div className={`flex items-center gap-3 rounded-2xl px-4 py-3.5 ring-1 ${won ? 'bg-warn/[0.08] ring-warn/40' : 'bg-panel ring-line'}`}>
      <TeamAvatar url={team.avatarUrl} name={team.name} size={44} />
      <div className="min-w-0">
        <h2 className={`text-[17px] font-bold ${won ? 'text-warn' : ''}`}>{title}</h2>
        <div className="mt-0.5 text-[12.5px] text-muted">{children}</div>
      </div>
    </div>
  )
}

const Note = ({ children }: { children: ReactNode }) => <p className="rounded-2xl bg-panel px-4 py-4 text-[13px] text-muted ring-1 ring-transparent">{children}</p>

/** Your lineup week by week, as played. */
function PlayedLineups({ league, teams, players, team, last }: { league: League; teams: Team[]; players: Map<string, Player>; team: Team; last: number }) {
  const [week, setWeek] = useState(last)
  const [got, setGot] = useState<{ week: number; rows: MatchupRow[] | null; before?: MatchupRow[] } | null>(null)
  useEffect(() => {
    let live = true
    // In the second week of a two-week round, the first week's pairing and points count too.
    const round = roundOfWeek(league.settings, week)
    const first = round > 0 ? playoffRounds(league.settings)[round - 1]?.find((w) => w < week) : undefined
    Promise.all([getMatchupRows(league.league_id, week), first === undefined ? [] : getMatchupRows(league.league_id, first)]).then(
      ([rows, before]) => live && setGot({ week, rows: carryPairs(rows, before), before }),
      () => live && setGot({ week, rows: null }),
    )
    return () => {
      live = false
    }
  }, [league.league_id, league.settings, week])

  const rows = got?.week === week ? got.rows : undefined
  const mine = rows?.find((r) => r.roster_id === team.rosterId)
  const scored = useCallback((id: string) => mine?.players_points?.[id] ?? 0, [mine])
  const slots = useMemo(() => {
    const names = starterSlots(league.roster_positions)
    // Best ball counts the best lineup after the fact, not the one Sleeper lists.
    if (league.settings.best_ball === 1)
      return lineupAt(mine?.players ?? [], week, { slots: names, points: scored, positionsOf: (id) => players.get(id)?.positions ?? [], lock: null }).slots
    return names.map((slot, i) => ({ slot, playerId: mine?.starters?.[i] && mine.starters[i] !== '0' ? mine.starters[i] : null }))
  }, [league, mine, week, scored, players])
  const started = new Set(slots.map((s) => s.playerId))
  const bench = (mine?.players ?? []).filter((id) => !started.has(id)).sort((a, b) => scored(b) - scored(a))
  const pair = rows && pairRows(rows).find((p) => p.includes(team.rosterId))
  const oppId = pair?.find((id) => id !== team.rosterId)
  const opp = teams.find((t) => t.rosterId === oppId)
  const points = mine?.points ?? 0
  const theirs = rows?.find((r) => r.roster_id === oppId)?.points ?? 0
  const earlier = (id?: number) => got?.before?.find((r) => r.roster_id === id)?.points ?? 0

  const row = (slot: string, id: string | null, key: string) => {
    const p = id ? players.get(id) : undefined
    return (
      <div key={key} className="flex items-center gap-2.5 border-b border-line/60 px-3 py-2 last:border-b-0 sm:px-4">
        <SlotBadge slot={slot} />
        {id ? (
          <>
            <PlayerAvatar id={id} pos={p?.pos ?? '?'} size={32} />
            <span className="min-w-0 flex-1">
              <span className="block break-words text-[13.5px] font-semibold">{shortName(p, id)}</span>
              <span className="block text-[11px]"><PosText pos={p?.pos ?? '?'} /></span>
            </span>
            <span className="tabular text-[14px] font-semibold">{fmt1(scored(id))}</span>
          </>
        ) : (
          <span className="text-[12.5px] text-muted">Empty slot</span>
        )}
      </div>
    )
  }

  return (
    <Card
      title={
        <>
          Lineup <WeekNav week={week} now={last} first={Math.min(last, Number(league.settings.start_week) || 1)} last={last} onWeek={setWeek} />
        </>
      }
      aside={mine && <span className="tabular text-[15px] font-bold">{fmt1(points)}</span>}
    >
      {rows === undefined ? (
        <Empty>Loading Week {week}…</Empty>
      ) : rows === null ? (
        <Empty>Couldn't load Week {week} from Sleeper.</Empty>
      ) : !mine?.players?.length ? (
        <Empty>No lineup in Week {week}.</Empty>
      ) : (
        <>
          {opp && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line/60 px-4 py-2.5 text-[12.5px]">
              <span className="tabular">
                {fmt1(points + earlier(team.rosterId))} – {fmt1(theirs + earlier(oppId))}
                {!!got?.before?.length && ' over two weeks'}
              </span>
              <span className="flex min-w-0 items-center gap-1.5 text-muted">
                vs <TeamAvatar url={opp.avatarUrl} name={opp.name} size={18} /> <span className="min-w-0 break-words font-semibold text-ink">{opp.name}</span>
              </span>
            </div>
          )}
          {slots.map((s, i) => row(s.slot, s.playerId, `s${i}`))}
          {bench.length > 0 && <div className="border-b border-line bg-panel-2/70 px-4 py-1.5 text-[11.5px] font-semibold text-muted">Bench</div>}
          {bench.map((id) => row('BN', id, id))}
        </>
      )}
    </Card>
  )
}
