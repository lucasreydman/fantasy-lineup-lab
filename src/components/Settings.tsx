import { useState, type ReactNode } from 'react'
import { playIntro } from '../intro/Intro'
import { introOn, setIntro } from '../intro/when'
import { still } from '../lib/arrive'
import type { Account } from '../lib/account'
import type { ProjectionMode } from '../lib/scoring'
import { leagueAvatar } from '../lib/sleeper'
import { pickedTheme } from '../lib/themes'
import type { League, Team } from '../lib/types'
import { Sheet } from './Sheet'
import { TeamAvatar } from './ui'

interface Props {
  account: Account | null
  /** The league that's open, and your team in it. */
  league?: League
  team?: Team
  mode: ProjectionMode
  onMode: (m: ProjectionMode) => void
  onColors: () => void
  onLeagues?: () => void
  onTeam: () => void
  onGuide: () => void
  onTour?: () => void
  onInstall?: () => void
  onSignIn: () => void
  onSignOut: () => void
  version: string
  onClose: () => void
}

/** Behind the gear: your account, how the app looks and works, and help. */
export function Settings({ account, league, team, mode, onMode, onColors, onLeagues, onTeam, onGuide, onTour, onInstall, onSignIn, onSignOut, version, onClose }: Props) {
  const [opening, setOpening] = useState(introOn)
  return (
    <Sheet title="Settings" onClose={onClose}>
      <div className="space-y-5 p-4 pb-6">
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-panel-2 p-4">
          {account ? (
            <>
              <TeamAvatar key={account.avatar} url={leagueAvatar(account.avatar)} name={account.name} size={44} />
              <div className="min-w-0 flex-1">
                <div className="text-[12px] text-muted">Signed in as</div>
                <div className="break-words text-[15px] font-semibold">{account.name}</div>
              </div>
              <button type="button" onClick={onSignOut} className="min-h-11 rounded-full bg-panel-3 px-4 text-[13px] font-semibold transition hover:bg-line">
                Sign out
              </button>
            </>
          ) : (
            <>
              <p className="min-w-40 flex-1 text-[13px] text-muted">You're not signed in. Use your Sleeper username to see your own leagues.</p>
              <button type="button" onClick={onSignIn} className="min-h-11 rounded-full bg-brand px-5 text-[13px] font-semibold text-bg hover:brightness-110">
                Sign in
              </button>
            </>
          )}
        </div>

        <Group title="Look">
          <Row
            label="Colors"
            value={pickedTheme().name}
            onClick={onColors}
            aside={
              <span aria-hidden className="flex gap-1">
                {['bg-bg', 'bg-brand', 'bg-up', 'bg-qb'].map((x) => (
                  <span key={x} className={`size-4 rounded-full ring-1 ring-ink/25 ${x}`} />
                ))}
              </span>
            }
          />
          {account && !still() && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
              <div className="min-w-40 flex-1">
                <div className="text-[14px] font-semibold">Opening animation</div>
                <p className="text-[12px] text-muted">Plays when you open the app from your home screen.</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose()
                  playIntro('full')
                }}
                className="min-h-11 rounded-full bg-panel-3 px-4 text-[13px] font-semibold transition hover:bg-line"
              >
                Play
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={opening}
                aria-label="Opening animation"
                onClick={() => {
                  setIntro(!opening)
                  setOpening(!opening)
                }}
                className="relative grid h-11 w-12 place-items-center"
              >
                <span className={`flex h-7 w-12 items-center rounded-full p-0.5 transition ${opening ? 'bg-brand' : 'bg-line'}`}>
                  <span className={`size-6 rounded-full bg-white shadow transition ${opening ? 'translate-x-5' : ''}`} />
                </span>
              </button>
            </div>
          )}
        </Group>

        <Group title="Leagues">
          <div className="px-4 py-3">
            <div className="text-[14px] font-semibold">Projections</div>
            <p className="mt-0.5 text-[12px] text-muted">Lineup Lab adds ESPN and sportsbook numbers to Sleeper's.</p>
            <div className="mt-2.5 flex rounded-full bg-panel-3 p-1" role="group" aria-label="Projections">
              {(['lab', 'sleeper'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  onClick={() => onMode(m)}
                  className={`min-h-9 flex-1 rounded-full px-4 text-[13px] font-semibold transition ${mode === m ? 'bg-brand text-bg' : 'text-muted hover:text-ink'}`}
                >
                  {m === 'lab' ? 'Lineup Lab' : 'Sleeper'}
                </button>
              ))}
            </div>
          </div>
          {onLeagues && <Row label="Pin or reorder leagues" onClick={onLeagues} />}
          {league && team && <Row label={`Your team in ${league.name}`} value={team.name} onClick={onTeam} />}
        </Group>

        <Group title="Help">
          <Row label="How it works" value="Every word and number, explained" onClick={onGuide} />
          {onTour && <Row label="Take the tour" value="A one-minute look around" onClick={onTour} />}
          {onInstall && <Row label="Get the app" value="Add it to your home screen" onClick={onInstall} />}
        </Group>
        {version && <p className="text-center text-[12px] text-faint">Lineup Lab {version}. It updates by itself.</p>}
      </div>
    </Sheet>
  )
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h3 className="mb-1.5 px-1 font-sans text-[12px] font-semibold text-muted">{title}</h3>
    <div className="divide-y divide-line/60 overflow-hidden rounded-2xl bg-panel-2">{children}</div>
  </section>
)

const Row = ({ label, value, aside, onClick }: { label: string; value?: string; aside?: ReactNode; onClick: () => void }) => (
  <button type="button" onClick={onClick} className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-panel-3">
    <span className="min-w-0 flex-1">
      <span className="block break-words text-[14px] font-semibold">{label}</span>
      {value && <span className="block break-words text-[12px] text-muted">{value}</span>}
    </span>
    {aside}
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 text-muted">
      <path d="M5 2.5L9.5 7 5 11.5" />
    </svg>
  </button>
)
