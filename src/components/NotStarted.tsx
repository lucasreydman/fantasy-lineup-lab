import type { League, Player, Team } from '../lib/types'
import { Card } from './MyTeam'
import { shortName } from './PlayerRow'
import { PlayerAvatar, PosText } from './ui'

interface Props {
  league: League
  team: Team
  players: Map<string, Player>
  /** The league hasn't drafted, or Sleeper has no projections for its season. */
  why: 'draft' | 'projections'
  view: 'team' | 'matchup' | 'trade' | 'players' | 'power' | 'history'
  /** The tab's name. */
  title: string
  /** Opens the player rankings, when there are any. */
  onPlayers?: () => void
}

const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']

/** What stands in for a tab that would have nothing true to say yet: no points, byes, ranks or odds. */
export function NotStarted({ league, team, players, why, view, title, onPlayers }: Props) {
  const later = { team: 'Lineup advice starts', matchup: 'Matchups start', trade: 'Trades can be judged', players: 'Players are ranked', power: 'Teams are ranked', history: 'Trades are graded' }[view]
  // Rankings and grades wait on the projections; an empty league's other tabs on the draft.
  const draft = why === 'draft' && view !== 'players' && view !== 'history'
  const place = (id: string) => (POSITIONS.indexOf(players.get(id)?.pos ?? '') + POSITIONS.length + 1) % (POSITIONS.length + 1)
  const roster = [...team.active, ...team.reserve, ...team.taxi].sort((a, b) => place(a) - place(b))
  return (
    <div className="space-y-4">
      <h2 className="text-xl font-bold tracking-tight">{title}</h2>
      <div className="rounded-2xl bg-panel px-4 py-4 text-[13px] text-muted ring-1 ring-line">
        <p className="font-semibold text-ink">{draft ? 'The draft comes first.' : `Sleeper hasn't posted its ${league.season} projections yet.`}</p>
        <p className="mt-0.5">
          {later} once {draft ? 'your league has drafted' : 'it does'}.
        </p>
        {draft && view === 'team' && onPlayers && (
          <button type="button" onClick={onPlayers} className="mt-3 rounded-full bg-teal px-4 py-2 font-semibold text-bg hover:brightness-110">
            See the player rankings
          </button>
        )}
      </div>
      {view === 'team' && roster.length > 0 && (
        <Card title="Your roster">
          <div className="grid sm:grid-cols-2">
            {roster.map((id) => {
              const p = players.get(id)
              return (
                <div key={id} className="flex items-center gap-2.5 border-b border-line/60 px-4 py-2">
                  <PlayerAvatar id={id} pos={p?.pos ?? '?'} size={32} />
                  <span className="min-w-0">
                    <span className="block break-words text-[13.5px] font-semibold">{shortName(p, id)}</span>
                    <span className="block text-[11px] text-muted">
                      <PosText pos={p?.pos ?? '?'} /> {p?.team ?? 'FA'}
                    </span>
                  </span>
                </div>
              )
            })}
          </div>
        </Card>
      )}
    </div>
  )
}
