import { useMemo, type ReactNode } from 'react'
import { playerFlags } from '../lib/flags'
import type { Player, PlayerProjections } from '../lib/types'
import type { LeagueBoard } from '../lib/useProjections'
import { PlayerSheet } from './PlayerSheet'

/** "vs DAL", "@ DAL", "BYE", or nothing when the week has no line for him. */
export function opponentOf(proj: PlayerProjections | undefined, week: number): string {
  const wk = proj?.[week]
  if (wk === null) return 'BYE'
  return wk?.opponent ? `${wk.away === undefined ? '' : wk.away ? '@\u00a0' : 'vs\u00a0'}${wk.opponent}` : ''
}

/** The weather at his game, in the week the books are pricing. */
export const weatherOf = ({ blend: { ctx } }: LeagueBoard, p: Player | undefined, week: number) =>
  (p?.team && ctx?.week === week && ctx.weatherByTeam.get(p.team)) || undefined

/** The player card, fed from a league-wide board (My team, Player rankings). */
export function BoardSheet({
  id, board, players, currentWeek, rosWeeks, tradeLink, note, onTrend, onClose,
}: {
  id: string
  board: LeagueBoard
  players: Map<string, Player>
  currentWeek: number
  rosWeeks: number[]
  tradeLink?: string
  /** A line on where he stands with your team. */
  note?: ReactNode
  /** Shows his value through the season. */
  onTrend?: (id: string) => void
  onClose: () => void
}) {
  const proj = board.projections.get(id)
  const flags = useMemo(
    () => playerFlags(players.get(id), { currentWeek, rosWeeks, points: board.scorer.proj, proj }),
    [players, id, currentWeek, rosWeeks, board.scorer, proj],
  )
  const opp = opponentOf(proj, currentWeek)
  return (
    <PlayerSheet
      id={id}
      player={players.get(id)}
      flags={flags}
      week={currentWeek}
      opponent={opp === 'BYE' ? 'Bye' : opp}
      points={board.scorer.points(id, currentWeek)}
      blend={board.scorer.detail(id, currentWeek)}
      card={board.scorer.card?.(id, currentWeek)}
      live={board.scorer.live(id)}
      tradeLink={tradeLink}
      note={note}
      actions={onTrend && [{ key: 'trend', label: 'Value this season', onClick: () => onTrend(id) }]}
      onClose={onClose}
    />
  )
}
