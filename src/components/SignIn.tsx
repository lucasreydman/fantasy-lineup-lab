import { useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import type { Account } from '../lib/account'
import { plainError, readEntry } from '../lib/links'
import { getLeague, getUser } from '../lib/sleeper'
import { SiteCode } from './SiteCode'

interface Props {
  onSignIn: (account: Account, keep: boolean) => void
  /** A league's link was pasted instead: it opens without signing in. */
  onLeague: (leagueId: string) => void
  onDemo: () => void
  onGuide: () => void
  /** Back to the page about the app, on a phone. */
  onAbout?: () => void
  /** On a computer: how to get it on a phone. */
  pocket: boolean
}

const WHAT: { title: string; body: string; icon: ReactNode }[] = [
  { title: 'Your moves, in order', body: 'Who to start, who to pick up and when each one locks.', icon: <path d="M4 6.5l1.8 1.8L9 5M13 6.5h7M4.5 12.5H20M4.5 18.5H20" /> },
  { title: 'Your chance of winning', body: "This week's matchup, updated during the games.", icon: <path d="M12 4v16M8.5 8L4 12l4.5 4M15.5 8L20 12l-4.5 4" /> },
  { title: 'Trades, before you offer them', body: 'What a deal does to both lineups, week by week.', icon: <path d="M4 8.5h14.5M15 5l3.5 3.5L15 12M20 15.5H5.5M9 12l-3.5 3.5L9 19" /> },
]

/** Its place in the line as the page arrives. */
const line = (i: number) => ({ '--i': i }) as CSSProperties

/** The first page: what this is, and the one thing to type. */
export function SignIn({ onSignIn, onLeague, onDemo, onGuide, onAbout, pocket }: Props) {
  const [entry, setEntry] = useState('')
  const [keep, setKeep] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const text = entry.trim()
    if (!text) return setError('Type your Sleeper username first.')
    const found = readEntry(text)
    if ('problem' in found) return setError(found.problem)
    setBusy(true)
    setError(null)
    try {
      if ('league' in found) {
        // Checked here, so a mistyped ID can be fixed in the box.
        await getLeague(found.league)
        onLeague(found.league)
      } else {
        const u = await getUser(found.user)
        onSignIn({ id: u.user_id, username: found.user, name: u.display_name || found.user, avatar: u.avatar }, keep)
      }
    } catch (e) {
      setError(plainError(e))
      setBusy(false)
    }
  }

  return (
    <div className={pocket ? 'mx-auto grid max-w-xl gap-x-14 pt-6 sm:pt-12 lg:max-w-5xl lg:grid-cols-[minmax(0,1fr)_20rem]' : 'mx-auto max-w-xl pt-6 sm:pt-12'}>
      <div>
      {onAbout && (
        <button type="button" onClick={onAbout} className="-mt-4 mb-1 flex min-h-11 items-center gap-1.5 text-[14px] font-semibold text-muted">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M7.5 2.5L4 6l3.5 3.5" />
          </svg>
          About the app
        </button>
      )}
      <h1 className="rise text-[42px] leading-[1.02] sm:text-[60px]">
        Set your <span className="text-brand">best lineup.</span>
      </h1>
      <p style={line(1)} className="rise mt-3 text-[15px] leading-relaxed text-muted">
        Lineup Lab reads your Sleeper fantasy football leagues and tells you what to do each week to win.
      </p>

      <form onSubmit={submit} noValidate style={line(2)} className="rise mt-6 rounded-2xl bg-panel p-4 sm:p-5">
        <label htmlFor="username" className="text-[15px] font-semibold">
          Your Sleeper username
        </label>
        <input
          id="username"
          name="username"
          value={entry}
          onChange={(e) => {
            setEntry(e.target.value)
            setError(null)
          }}
          aria-describedby="username-help"
          aria-invalid={!!error}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="username"
          enterKeyHint="go"
          className="mt-2 w-full rounded-xl bg-bg px-4 py-3 text-[16px] outline-none ring-1 ring-line focus:ring-2 focus:ring-brand"
        />
        {error && (
          <p role="alert" className="mt-2 text-[13px] leading-relaxed text-down">
            {error}
          </p>
        )}
        <p id="username-help" className="mt-2 text-[12.5px] leading-relaxed text-muted">
          No password needed. It's the username on your Sleeper profile, not your team name or email.
        </p>
        <label className="mt-2 flex cursor-pointer items-center gap-3 py-2.5 text-[14px]">
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} className="size-5 shrink-0 cursor-pointer accent-brand" />
          Keep me signed in
        </label>
        <button
          type="submit"
          disabled={busy}
          className="mt-1 w-full rounded-xl bg-brand px-5 py-3.5 text-[15px] font-semibold text-bg transition hover:brightness-110 disabled:opacity-60"
        >
          {busy ? 'Finding you on Sleeper…' : 'Sign in'}
        </button>
      </form>

      <button type="button" onClick={onDemo} style={line(4)} className="rise mt-3 w-full rounded-xl bg-panel-3 px-4 py-3.5 text-[14px] font-semibold transition hover:bg-line">
        Try a demo league first
      </button>

      <ul className="mt-8 space-y-4">
        {WHAT.map((w, i) => (
          <li key={w.title} style={line(5 + i)} className="rise flex gap-3.5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand/15 text-brand">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="size-5">
                {w.icon}
              </svg>
            </span>
            <span className="min-w-0">
              <span className="block text-[14.5px] font-semibold">{w.title}</span>
              <span className="block text-[13px] leading-relaxed text-muted">{w.body}</span>
            </span>
          </li>
        ))}
      </ul>

      <p style={line(8)} className="rise mt-6 text-[13px] leading-relaxed text-muted">
        It only reads your leagues. It can't change your team, and it never asks for your Sleeper password.{' '}
        <button type="button" onClick={onGuide} className="font-semibold text-brand hover:underline">
          How it works
        </button>
      </p>
      </div>
      {pocket && (
        <aside style={line(6)} className="rise mt-10 self-start rounded-3xl bg-panel p-6 lg:mt-2">
          <h2 className="text-[26px] leading-[1.05]">Want it in your pocket?</h2>
          <p className="mt-2.5 mb-5 text-[14px] leading-relaxed text-muted">Point your phone's camera at this. On your phone it goes on your home screen and opens like any other app.</p>
          <SiteCode size={176} />
          <p className="mt-4 text-[13px] text-muted">fantasy-lineup-lab.vercel.app</p>
        </aside>
      )}
    </div>
  )
}
