import { useMemo, type ReactNode } from 'react'
import type { LiveWeek } from '../lib/live'
import { winLabel } from '../lib/liveMatchup'
import { lineupsAhead, type WeekAhead } from '../lib/preview'
import type { ProjectionMode } from '../lib/scoring'
import { playoffWeeks } from '../lib/season'
import type { League, Player, Team } from '../lib/types'
import { useLeagueBoard, type LeagueBoard } from '../lib/useProjections'
import { opponentOf } from './BoardSheet'
import { FieldBar } from './FieldBar'
import { Named, shortName } from './PlayerRow'
import { CompareSwitch, VsSleeper } from './Compare'
import { ProjectionNote } from './ProjectionNote'
import { Sheet } from './Sheet'
import { plainError } from '../lib/links'
import { Dots, fmt1, InjuryTag, PlayerAvatar, PosText, SlotBadge, TeamAvatar } from './ui'

/** A bracket game still to come. */
export interface PreviewGame {
  /** Its round. */
  title: string
  weeks: number[]
  pair: [number, number]
  /** The first side's chance, as the bracket has it. */
  win: number
}

/** A playoff game that could happen: both teams' best projected lineups that week, side by side. */
export function GamePreview({
  game, league, teams, players, currentWeek, meRosterId, mode, live, refresh, onClose,
}: {
  game: PreviewGame
  league: League
  teams: Team[]
  players: Map<string, Player>
  currentWeek: number
  meRosterId: number
  mode: ProjectionMode
  live?: LiveWeek | null
  refresh?: number
  onClose: () => void
}) {
  const lastWeek = Math.max(currentWeek, playoffWeeks(league.settings).end)
  const { board, error, retry } = useLeagueBoard(league, players, currentWeek, lastWeek, mode, live, refresh)
  // You on the left, as on the Matchup tab.
  const flip = game.pair[1] === meRosterId
  const ids = useMemo(() => (flip ? [game.pair[1], game.pair[0]] : game.pair), [flip, game.pair])
  const pair = ids.map((id) => teams.find((t) => t.rosterId === id)!)
  const win = flip ? 1 - game.win : game.win
  const sides = useMemo(
    () => board && ids.map((id) => lineupsAhead(teams.find((t) => t.rosterId === id)!, game.weeks, { league, players, currentWeek, lastWeek, board, live })),
    [board, ids, teams, game.weeks, league, players, currentWeek, lastWeek, live],
  )
  const weeks = game.weeks.length > 1 ? `Weeks\u00a0${game.weeks[0]}–${game.weeks[game.weeks.length - 1]}` : `Week\u00a0${game.weeks[0]}`

  return (
    <Sheet title={`${game.title}, ${weeks}`} onClose={onClose}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-3 px-4 pt-4">
        {pair.map((t, i) => (
          <div key={t.rosterId} className={`flex min-w-0 flex-col gap-1.5 ${i ? 'order-3 items-end text-right' : 'items-start'}`}>
            <TeamAvatar url={t.avatarUrl} name={t.name} size={36} />
            <span className={`max-w-full break-words text-[14px] font-bold ${t.rosterId === meRosterId ? 'text-brand' : ''}`}>{t.name}</span>
            {sides && (
              <span className="mt-auto">
                <span className="tabular display block text-[clamp(28px,10vw,42px)] leading-none">{fmt1(sides[i].reduce((s, w) => s + w.lineup.total, 0))}</span>
                <span className="text-[11.5px] text-muted">projected</span>
              </span>
            )}
          </div>
        ))}
        <span className="order-2 self-center text-[12px] font-semibold text-faint">vs</span>
      </div>
      <div className="px-4 pt-4 pb-4">
        <FieldBar win={win} />
        <div className="tabular mt-2.5 flex justify-between text-[13px] font-semibold">
          <span className="text-brand">{winLabel(win)} to win</span>
          <span className="text-muted">{winLabel(1 - win)} to win</span>
        </div>
      </div>

      {error ? (
        <div className="border-t border-line px-5 py-6 text-center">
          <p className="text-[13px] text-down">Couldn't load the lineups. {plainError(error)}</p>
          <button type="button" onClick={retry} className="mt-3 rounded-full bg-panel-3 px-4 py-2 text-[13px] font-semibold hover:bg-line">
            Try again
          </button>
        </div>
      ) : !board || !sides ? (
        <p className="border-t border-line px-5 py-8 text-center text-[13px] text-muted">Projecting both lineups…</p>
      ) : (
        <>
          <CompareSwitch lab={board.lab} className="border-t border-line px-4" />
          {game.weeks.map((week, k) => (
            <section key={week} className="border-t border-line">
              {game.weeks.length > 1 && (
                <h3 className="tabular flex justify-between border-b border-line/60 px-4 py-2 text-[12px] font-semibold text-muted">
                  <span>{fmt1(sides[0][k].lineup.total)}</span>
                  Week {week}
                  <span>{fmt1(sides[1][k].lineup.total)}</span>
                </h3>
              )}
              {sides[0][k].lineup.slots.map((s, i) => (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-line/60 px-4 py-2">
                  <Starter id={s.playerId} points={s.points} week={week} board={board} players={players} />
                  <SlotBadge slot={s.slot} />
                  <Starter id={sides[1][k].lineup.slots[i].playerId} points={sides[1][k].lineup.slots[i].points} week={week} board={board} players={players} right />
                </div>
              ))}
            </section>
          ))}
          <div className="space-y-2 px-4 py-3 text-[11.5px] leading-relaxed text-faint">
            <ProjectionNote mode={mode} replay={league.replay} />
            {pair.map((t, i) => (
              <Changes key={t.rosterId} name={t.rosterId === meRosterId ? 'You' : t.name} ahead={sides[i][sides[i].length - 1]} players={players} />
            ))}
            <p>
              Each team's best lineup from today's roster, with anyone hurt now counted at his chance to play. The win chance is the bracket's, from
              simulated seasons, so it won't always match the gap between the two projections.
            </p>
          </div>
        </>
      )}
    </Sheet>
  )
}

/** What the roster does to get to that lineup, when it isn't today's. */
function Changes({ name, ahead, players }: { name: string; ahead: WeekAhead; players: Map<string, Player> }) {
  if (!ahead.back.length && !ahead.out.length) return null
  const list = (ids: string[]): ReactNode => ids.map((id, i) => (
    <span key={id}>
      {i > 0 && ', '}
      <Named id={id} players={players} />
    </span>
  ))
  return (
    <p>
      <span className="font-semibold text-muted">{name}:</span> {ahead.back.length > 0 && <>{list(ahead.back)} back from the IR slot</>}
      {ahead.back.length > 0 && ahead.out.length > 0 && ', '}
      {ahead.out.length > 0 && <>{list(ahead.out)} cut or stashed to make room</>}.
    </p>
  )
}

function Starter({ id, points, week, board, players, right }: { id: string | null; points: number; week: number; board: LeagueBoard; players: Map<string, Player>; right?: boolean }) {
  if (!id) return <span className={`text-[12px] text-down ${right ? 'text-right' : ''}`}>Nobody to start</span>
  const p = players.get(id)
  const pos = p?.pos ?? '?'
  const opp = opponentOf(board.projections.get(id), week)
  return (
    <div className={`flex min-w-0 flex-col gap-0.5 ${right ? 'items-end text-right' : ''}`}>
      <span className={`flex items-center gap-2 ${right ? 'flex-row-reverse' : ''}`}>
        <PlayerAvatar id={id} pos={pos} size={28} />
        <span className="tabular text-[14px] font-bold">{fmt1(points)}</span>
        {opp !== 'BYE' && <VsSleeper ours={points} sleeper={board.scorer.detail(id, week)?.sleeper} right={right} />}
      </span>
      <span className="max-w-full break-words text-[12.5px] font-semibold">
        {shortName(p, id)}
        <InjuryTag player={p} />
      </span>
      <Dots end={right} className="text-[10.5px] text-muted">
        <span>
          <PosText pos={pos} /> {p?.team}
        </span>
        {opp && <span>{opp}</span>}
      </Dots>
    </div>
  )
}
