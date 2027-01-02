import { useState, type ReactNode } from 'react'
import type { SmartBy } from '../lib/arrange'
import { introOn, setIntro } from '../intro/when'
import { still } from '../lib/arrive'
import { refreshAll, refreshedAt } from '../lib/refresh'
import { calledName, saveNickname, type Account } from '../lib/account'
import { HOW_MADE } from '../lib/lazer'
import type { ProjectionMode } from '../lib/scoring'
import { leagueAvatar } from '../lib/sleeper'
import { pickedTheme, THEMES } from '../lib/themes'
import type { League, Team } from '../lib/types'
import { SchemePreview } from './Colors'
import { LabProjectionsIntro } from './LabProjectionsIntro'
import { Overlay } from './Overlay'
import { Sheet } from './Sheet'
import { SleeperIcon } from './SleeperIcon'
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
  /** What smart order sorts by first; undefined when it's off. */
  smart?: SmartBy
  onSmart: (by: SmartBy | undefined) => void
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
export function Settings({ account, league, team, mode, onMode, onColors, onLeagues, smart, onSmart, onTeam, onGuide, onTour, onInstall, onSignIn, onSignOut, version, onClose }: Props) {
  const [animated, setAnimated] = useState(introOn)
  const [over, setOver] = useState<'sure' | 'how' | null>(null)
  const [offline, setOffline] = useState(false)
  const [checking, setChecking] = useState(false)
  const refresh = async () => {
    setChecking(true)
    const going = await refreshAll()
    setOffline(!going)
    if (!going) setChecking(false)
  }
  const theme = pickedTheme()
  const last = refreshedAt()
  return (
    <Sheet title="Settings" onClose={onClose}>
      <div className="space-y-5 p-4 pb-6">
        {account ? (
          <Profile account={account} onSignOut={onSignOut} />
        ) : (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-panel-2 p-4">
            <p className="min-w-40 flex-1 text-[13px] text-muted">You're not signed in. Use your Sleeper username to see your own leagues.</p>
            <button type="button" onClick={onSignIn} className="min-h-11 rounded-full bg-brand px-5 text-[13px] font-semibold text-bg hover:brightness-110">
              Sign in
            </button>
          </div>
        )}

        <div className="rounded-2xl bg-panel-2 p-4">
          <button type="button" onClick={() => void refresh()} disabled={checking} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-panel-3 px-4 text-[14px] font-semibold transition hover:bg-line active:scale-[0.98]">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`shrink-0 text-brand ${checking ? 'animate-spin motion-reduce:animate-none' : ''}`}>
              <path d="M13.5 6.5A5.7 5.7 0 003 5.3M2.5 9.5A5.7 5.7 0 0013 10.7M13.7 2.8v3.7H10M2.3 13.2V9.5H6" />
            </svg>
            {checking ? 'Checking for updates…' : 'Refresh and check for updates'}
          </button>
          <p className={`mt-2.5 text-[12px] ${offline ? 'text-warn' : 'text-muted'}`} role="status">
            {offline
              ? "You're offline. Try again once you have a connection."
              : "Pulls your roster and lineup as they are in Sleeper right now, along with injury and practice reports, odds and scores, and gets the newest version of the app. It also updates by itself while it's open."}
          </p>
          {last && !offline && (
            <p className="mt-1 text-[12px] font-semibold">Updated {new Date(last).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</p>
          )}
        </div>

        <Group title="Look">
          <Row
            label="Color scheme"
            value={theme === THEMES[0] ? `${theme.name} (default)` : theme.name}
            onClick={onColors}
            aside={<SchemePreview theme={theme} small />}
          />
          <Switch
            label="Opening animation"
            note={still() ? 'Off while Reduce Motion is on in your device settings.' : undefined}
            on={animated && !still()}
            disabled={still()}
            onChange={(on) => {
              setIntro(on)
              setAnimated(on)
            }}
          />
        </Group>

        <Group title="Projections">
          <div className="px-4 py-3">
            <div className="flex rounded-full bg-panel-3 p-1" role="group" aria-label="Projections">
              {(['lab', 'sleeper'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  onClick={() => (m === 'sleeper' && mode !== m ? setOver('sure') : onMode(m))}
                  className={`min-h-9 flex-1 rounded-full px-4 text-[13px] font-semibold transition ${mode === m ? 'bg-brand text-bg' : 'text-muted hover:text-ink'}`}
                >
                  {m === 'lab' ? 'LAZER' : 'Sleeper'}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[12px] text-muted">
              {mode === 'lab' ? `${HOW_MADE} Injuries and the weather count too.` : 'The same numbers you see in Sleeper.'}{' '}
              <button type="button" onClick={() => setOver('how')} className="relative font-semibold text-brand after:absolute after:-inset-x-2 after:-inset-y-3 after:content-[''] hover:underline">
                How LAZER's work
              </button>
            </p>
          </div>
        </Group>

        {(onLeagues || (league && team)) && (
          <Group title="Leagues">
            {league && team && <Row label={`Your team in ${league.name}`} value={team.name} onClick={onTeam} />}
            {onLeagues && (
              <div>
                <Switch label="Smart order" note="Sorts your leagues by what you're still playing for" on={!!smart} onChange={(on) => onSmart(on ? 'record' : undefined)} />
                {smart && (
                  <div className="px-4 pb-3">
                    <div className="flex rounded-full bg-panel-3 p-1" role="group" aria-label="Sort by">
                      {(['record', 'seed'] as const).map((by) => (
                        <button
                          key={by}
                          type="button"
                          aria-pressed={smart === by}
                          onClick={() => onSmart(by)}
                          className={`min-h-9 flex-1 rounded-full px-4 text-[13px] font-semibold transition ${smart === by ? 'bg-brand text-bg' : 'text-muted hover:text-ink'}`}
                        >
                          {by === 'record' ? 'Best record' : 'Best seed'}
                        </button>
                      ))}
                    </div>
                    <p className="mt-2 text-[12px] text-muted">
                      Ties go to the better {smart === 'record' ? 'seed' : 'record'}, then to the team scoring more points a week. In the playoffs, finals go first, then semifinals, other teams still alive, 3rd place games, and teams that are out. Pinned leagues always stay on top.
                    </p>
                  </div>
                )}
              </div>
            )}
            {onLeagues && <Row label={smart ? 'Pin leagues' : 'Pin or reorder leagues'} onClick={onLeagues} />}
          </Group>
        )}

        <Group title="Help">
          <Row label="How it works" value="Every word and number, explained" onClick={onGuide} />
          {onTour && <Row label="Take the tour" value="A one-minute look around" onClick={onTour} />}
          {onInstall && <Row label="Get the app" value="Add it to your home screen" onClick={onInstall} />}
        </Group>
        {version && <p className="text-center text-[12px] text-faint">Lineup Lab {version}. It updates by itself.</p>}
      </div>
      {over === 'how' && <LabProjectionsIntro onClose={() => setOver(null)} />}
      {over === 'sure' && (
        <Overlay onClose={() => setOver(null)} aria-labelledby="sure-title" className="max-w-sm p-6">
          <h2 id="sure-title" className="text-[22px]">
            Switch to Sleeper's projections?
          </h2>
          <p className="mt-2 text-[14px] leading-relaxed text-muted">
            LAZER's numbers are built to give you an edge. Sleeper's are the ones everyone in your league already sees, so the advice here is unlikely to put you ahead of them.
          </p>
          <div className="mt-5 grid gap-2">
            <button type="button" onClick={() => setOver(null)} className="min-h-12 rounded-xl bg-brand px-4 text-[14px] font-semibold text-bg transition hover:brightness-110">
              Keep LAZER
            </button>
            <button
              type="button"
              onClick={() => {
                onMode('sleeper')
                setOver(null)
              }}
              className="min-h-12 rounded-xl px-4 text-[14px] font-semibold text-muted transition hover:bg-panel-2 hover:text-ink"
            >
              Use Sleeper's anyway
            </button>
          </div>
        </Overlay>
      )}
    </Sheet>
  )
}

/** Who you are: what the app calls you, which you can change, and the Sleeper account behind it. */
function Profile({ account, onSignOut }: { account: Account; onSignOut: () => void }) {
  const [name, setName] = useState(() => calledName(account))
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <div className="divide-y divide-line/60 overflow-hidden rounded-2xl bg-panel-2">
      {draft === null ? (
        <div className="flex items-center gap-3 p-4">
          <TeamAvatar key={account.avatar} url={leagueAvatar(account.avatar)} name={name} size={44} />
          <div className="min-w-0 flex-1 text-[17px] font-semibold wrap-anywhere">{name}</div>
          <button type="button" onClick={() => setDraft(name === account.name ? '' : name)} className="min-h-11 shrink-0 rounded-full bg-panel-3 px-4 text-[13px] font-semibold transition hover:bg-line">
            Edit name
          </button>
        </div>
      ) : (
        <form
          className="p-4"
          onSubmit={(e) => {
            e.preventDefault()
            // The Sleeper name isn't kept as a pick: it goes on following Sleeper.
            saveNickname(draft.trim() === account.name ? '' : draft)
            setName(calledName(account))
            setDraft(null)
          }}
        >
          <label className="block text-[13px] font-semibold" htmlFor="called">
            What should we call you?
          </label>
          <input
            id="called"
            autoFocus
            autoComplete="off"
            enterKeyHint="done"
            maxLength={24}
            value={draft}
            placeholder={account.name}
            onChange={(e) => setDraft(e.target.value)}
            className="mt-2 min-h-12 w-full rounded-xl border border-line bg-bg px-3.5 text-[16px] text-ink"
          />
          <p className="mt-1.5 text-[12px] text-muted">Only you see it. Leave it blank to use {account.name}.</p>
          <div className="mt-3 flex gap-2">
            <button type="submit" className="min-h-11 flex-1 rounded-full bg-brand px-4 text-[13px] font-semibold text-bg hover:brightness-110">
              Save
            </button>
            <button type="button" onClick={() => setDraft(null)} className="min-h-11 flex-1 rounded-full bg-panel-3 px-4 text-[13px] font-semibold hover:bg-line">
              Cancel
            </button>
          </div>
        </form>
      )}
      <div className="flex items-center gap-2.5 px-4 py-2.5">
        <SleeperIcon size={22} />
        <div className="min-w-0 flex-1 text-[13px] text-muted wrap-anywhere">
          <span className="sr-only">Sleeper account: </span>
          {account.name}
        </div>
        <button type="button" onClick={onSignOut} className="min-h-11 shrink-0 rounded-full bg-panel-3 px-4 text-[13px] font-semibold transition hover:bg-line">
          Sign out
        </button>
      </div>
    </div>
  )
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h3 className="mb-1.5 px-1 font-sans text-[12px] font-semibold text-muted">{title}</h3>
    <div className="divide-y divide-line/60 overflow-hidden rounded-2xl bg-panel-2">{children}</div>
  </section>
)

const Switch = ({ label, note, on, disabled, onChange }: { label: string; note?: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) => (
  <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)} className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left transition enabled:hover:bg-panel-3">
    <span className="min-w-0 flex-1">
      <span className="block text-[14px] font-semibold">{label}</span>
      {note && <span className="block text-[12px] text-muted">{note}</span>}
    </span>
    <span aria-hidden className={`flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition ${on ? 'bg-brand' : 'bg-line'}`}>
      <span className={`size-6 rounded-full bg-white shadow transition ${on ? 'translate-x-5' : ''}`} />
    </span>
  </button>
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
