import type { Team } from '../lib/types'
import { TeamAvatar } from './ui'

/** Asked once per league, when it isn't clear from a Sleeper username which team is yours. */
export function WhichTeam({ teams, onPick }: { teams: Team[]; onPick: (rosterId: number) => void }) {
  return (
    <div className="mx-auto max-w-xl">
      <h2 className="text-[20px] font-bold tracking-tight">Which team is yours?</h2>
      <p className="mt-1 text-[13px] text-muted">Not in this league? Pick any team to look around.</p>
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {teams.map((t) => (
          <button
            key={t.rosterId}
            type="button"
            onClick={() => onPick(t.rosterId)}
            className="flex items-center gap-3 rounded-xl bg-panel px-4 py-2.5 text-left ring-1 ring-line transition hover:bg-panel-2 hover:ring-teal"
          >
            <TeamAvatar url={t.avatarUrl} name={t.name} />
            <span className="min-w-0 flex-1">
              <span className="block break-words text-[14px] font-semibold">{t.name}</span>
              {t.ownerName !== t.name && <span className="block break-words text-[12px] text-muted">@{t.ownerName}</span>}
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
