import { useEffect, useState, type FormEvent } from 'react'
import { LogoMark } from './LogoMark'
import { inPlayoffs, myLeagueStatus, TONE_CLASS, type MyLeagueStatus } from '../lib/bracket'
import { getBrackets, getLeagues, getLeagueUsers, getRosters, getUser, leagueAvatar, scoringLabel } from '../lib/sleeper'
import type { League } from '../lib/types'
import { Spinner, TeamAvatar } from './ui'

interface Props {
  season: string
  /** This week of the NFL season, to tell where each league's playoffs are. */
  week: number
  onPick: (leagueId: string, userId: string | null) => void
  /** Shown when not already running as the installed app */
  onInstall?: () => void
}

const USER_KEY = 'sleeper:username'
const ALIVE_KEY = 'setup:aliveOnly'

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
/** Leagues with games played: the ones worth a record and a playoff status. */
const STARTED = new Set(['in_season', 'post_season', 'complete'])

export function Setup({ season, week, onPick, onInstall }: Props) {
  const [username, setUsername] = useState(() => {
    try {
      return localStorage.getItem(USER_KEY) ?? ''
    } catch {
      return ''
    }
  })
  const [leagues, setLeagues] = useState<League[] | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [leagueId, setLeagueId] = useState('')
  const [statuses, setStatuses] = useState<Record<string, MyLeagueStatus | 'failed' | null>>({})
  const [aliveOnly, setAliveOnly] = useState(() => {
    try {
      return localStorage.getItem(ALIVE_KEY) === '1'
    } catch {
      return false
    }
  })

  // Each league's standing for this user, a few at a time, filling in as they land.
  useEffect(() => {
    if (!leagues || !userId) return
    let live = true
    const queue = leagues.filter((l) => STARTED.has(l.status ?? ''))
    const worker = async () => {
      for (let l = queue.shift(); l && live; l = queue.shift()) {
        const id = l.league_id
        try {
          const s = await myLeagueStatus(l, userId, week, { getRosters, getLeagueUsers, getBrackets })
          if (live) setStatuses((prev) => ({ ...prev, [id]: s }))
        } catch {
          // The row just goes without a status, and is never filtered out.
          if (live) setStatuses((prev) => ({ ...prev, [id]: 'failed' }))
        }
      }
    }
    Promise.all(Array.from({ length: 4 }, worker))
    return () => {
      live = false
    }
  }, [leagues, userId, week])

  const lookup = async (name: string) => {
    if (!name.trim()) return
    setBusy(true)
    setError(null)
    try {
      const u = await getUser(name)
      const ls = await getLeagues(u.user_id, season)
      if (u.user_id !== userId) setStatuses({})
      setUserId(u.user_id)
      setLeagues(ls)
      try {
        localStorage.setItem(USER_KEY, name.trim())
        localStorage.setItem('sleeper:userId', u.user_id)
      } catch {
        /* non-essential */
      }
    } catch (e) {
      setError((e as Error).message)
      setLeagues(null)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (username) lookup(username)
    // Only auto-run for the remembered username on first mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    lookup(username)
  }

  const pickAlive = (on: boolean) => {
    setAliveOnly(on)
    try {
      localStorage.setItem(ALIVE_KEY, on ? '1' : '0')
    } catch {
      /* non-essential */
    }
  }

  // The filter only means something while some league is in its playoffs.
  const all = leagues ?? []
  const started = all.filter((l) => STARTED.has(l.status ?? ''))
  const canFilter = started.some((l) => inPlayoffs(l.settings, week))
  const checking = started.some((l) => statuses[l.league_id] === undefined)
  // One whose status couldn't be read stays in: better shown than wrongly hidden.
  const alive = started.filter((l) => {
    const s = statuses[l.league_id]
    return s === 'failed' || (s && s.alive !== false)
  })
  const filtering = canFilter && aliveOnly
  const shown = filtering ? alive : all

  return (
    <div className="mx-auto max-w-xl pt-6 sm:pt-14">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
        See the trade <span className="text-teal">in your lineup.</span>
      </h1>
      <p className="mt-3 text-[15px] leading-relaxed text-muted">
        Build a trade with anyone in your Sleeper league and watch both starting lineups re-optimize: who gets elevated
        off the bench, who has to be dropped, and how projected points change this week or over any stretch of weeks.
      </p>

      <form onSubmit={submit} className="mt-8 flex gap-2">
        <input
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="Sleeper username"
          autoComplete="username"
          className="min-w-0 flex-1 rounded-xl bg-panel px-4 py-3 text-[15px] outline-none ring-1 ring-line placeholder:text-faint focus:ring-teal"
        />
        <button
          type="submit"
          disabled={busy || !username.trim()}
          className="rounded-xl bg-teal px-5 py-3 text-[15px] font-semibold text-bg transition hover:brightness-110 disabled:opacity-40"
        >
          Find leagues
        </button>
      </form>

      {error && <p className="mt-3 text-[13px] text-down">{error}</p>}
      {busy && (
        <div className="mt-6">
          <Spinner label="Looking up leagues…" />
        </div>
      )}

      {leagues && !busy && (
        <div className="mt-6 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">{season} leagues</div>
            {canFilter && (
              <div className="flex rounded-full bg-panel-2 p-1 ring-1 ring-line">
                {[false, true].map((on) => (
                  <button
                    key={String(on)}
                    type="button"
                    onClick={() => pickAlive(on)}
                    aria-pressed={aliveOnly === on}
                    className={`rounded-full px-3.5 py-1.5 text-[12px] font-semibold transition ${
                      aliveOnly === on ? 'bg-teal text-bg' : 'text-muted hover:text-ink'
                    }`}
                  >
                    {on ? 'Still alive' : 'All'} <span className="tabular">{on ? (checking ? '…' : alive.length) : all.length}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {leagues.length === 0 && (
            <p className="rounded-xl bg-panel px-4 py-4 text-[13px] text-muted ring-1 ring-line">
              No NFL leagues for {season} on this account.
            </p>
          )}
          {filtering && checking && <Spinner label="Checking your playoff brackets…" />}
          {filtering && !checking && alive.length === 0 && (
            <p className="rounded-xl bg-panel px-4 py-4 text-[13px] text-muted ring-1 ring-line">
              None of your teams are still in the title race.
            </p>
          )}
          {shown.map((l) => (
            <button
              key={l.league_id}
              type="button"
              onClick={() => onPick(l.league_id, userId)}
              className="pop-in flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-line transition hover:bg-panel-2 hover:ring-teal"
            >
              <TeamAvatar url={leagueAvatar(l.avatar)} name={l.name} />
              <div className="min-w-0 flex-1">
                <div className="break-words text-[15px] font-semibold">{l.name}</div>
                <div className="break-words text-[12px] text-muted">
                  {l.total_rosters} teams · {scoringLabel(l.scoring_settings)}
                  {l.roster_positions.includes('SUPER_FLEX') && ' · Superflex'}
                </div>
                <StatusLine s={statuses[l.league_id]} />
              </div>
              <span className="text-muted">›</span>
            </button>
          ))}
        </div>
      )}

      <div className="mt-10 grid gap-3 sm:grid-cols-2">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (leagueId.trim()) onPick(leagueId.trim(), userId)
          }}
          className="flex gap-2 rounded-xl bg-panel p-2 ring-1 ring-line"
        >
          <input
            value={leagueId}
            onChange={(e) => setLeagueId(e.target.value)}
            placeholder="or paste a league ID"
            inputMode="numeric"
            className="min-w-0 flex-1 bg-transparent px-2 text-[13px] outline-none placeholder:text-faint"
          />
          <button type="submit" className="rounded-lg bg-panel-3 px-3 py-2 text-[13px] font-semibold hover:bg-line">
            Open
          </button>
        </form>
        <button
          type="button"
          onClick={() => onPick('demo', null)}
          className="rounded-xl bg-panel px-4 py-3 text-[13px] font-semibold text-teal ring-1 ring-line transition hover:bg-panel-2"
        >
          Try a demo league →
        </button>
      </div>

      {onInstall && (
        <button
          type="button"
          onClick={onInstall}
          className="mt-3 flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-line transition hover:bg-panel-2 active:scale-[0.99]"
        >
          <LogoMark size={36} />
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-semibold">Add Lineup Lab to your home screen</div>
            <div className="text-[12px] text-muted">Free, no app store. Opens full-screen like an app.</div>
          </div>
          <span className="text-muted">›</span>
        </button>
      )}
    </div>
  )
}

function StatusLine({ s }: { s: MyLeagueStatus | 'failed' | null | undefined }) {
  if (!s || s === 'failed') return null
  const record = `${s.record.wins}-${s.record.losses}${s.record.ties ? `-${s.record.ties}` : ''}`
  const regular = s.status.kind === 'regular'
  return (
    <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11.5px]">
      {!regular && <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${TONE_CLASS[s.text.tone]}`}>{s.text.pill}</span>}
      <span className="min-w-0 break-words text-muted">
        <span className="tabular">{record}</span>
        {regular ? ` · ${ordinal(s.rank)} of ${s.teams}` : s.text.detail ? ` · ${s.text.detail}` : ''}
      </span>
    </div>
  )
}
