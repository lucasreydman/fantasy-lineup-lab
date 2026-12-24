import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import impact from '../assets/landing/impact.webp'
import matchup from '../assets/landing/matchup.webp'
import pickups from '../assets/landing/pickups.webp'
import power from '../assets/landing/power.webp'
import team from '../assets/landing/team.webp'
import trade from '../assets/landing/trade.webp'
import type { Account } from '../lib/account'
import { colorsOf, pickedTheme, THEMES, type Theme } from '../lib/themes'
import { changeTheme } from './Colors'
import { inAppBrowser, InstallSteps, OpenElsewhere, useInstall } from './InstallApp'
import { LogoMark } from './LogoMark'
import { ScanCode, SiteCode } from './SiteCode'
import { SignInForm } from './SignIn'

interface Props {
  /** Carry on in a phone's browser: your last league, or the sign-in page. */
  onBrowser: () => void
  onSignIn: (account: Account, keep: boolean) => void
  onLeague: (leagueId: string) => void
  onDemo: () => void
  onGuide: () => void
}

/** Three pages of the app in every scheme, as `night-power`. The first one's team page is its own, larger file. */
const SCHEMES = Object.fromEntries(
  Object.entries(import.meta.glob<string>('../assets/landing/schemes/*.webp', { eager: true, import: 'default' })).map(([path, url]) => [path.split('/').pop()!.replace('.webp', ''), url]),
)
const teamIn = (t: Theme) => SCHEMES[`${t.id}-team`] ?? team

const line = (i: number) => ({ '--i': i }) as CSSProperties
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * The page about the app, in real pictures of the demo league. On a computer it's where you sign in; in a phone's
 * browser it leads to the home screen, where the app works best. Never in the installed app, nor once you've signed in
 * on a computer or chosen the browser on a phone.
 */
export function Landing({ onBrowser, onSignIn, onLeague, onDemo, onGuide }: Props) {
  const install = useInstall()
  const desk = install.platform === 'desktop'
  const hero = useRef<HTMLDivElement>(null)
  const how = useRef<HTMLElement>(null)
  const seen = useRef({ hero: true, how: false })
  const [bar, setBar] = useState(false)
  const [theme, setTheme] = useState(pickedTheme)

  // On a phone the buttons follow you down the page, except where the same ones are already in view.
  useEffect(() => {
    if (desk) return
    const watch = new IntersectionObserver((all) => {
      for (const e of all) seen.current[e.target === hero.current ? 'hero' : 'how'] = e.isIntersecting
      setBar(!seen.current.hero && !seen.current.how)
    })
    if (hero.current) watch.observe(hero.current)
    if (how.current) watch.observe(how.current)
    return () => watch.disconnect()
  }, [desk])

  const get = async () => {
    if (install.canPrompt && !desk) await install.prompt()
    else how.current?.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth' })
  }
  const toSignIn = () => {
    document.getElementById('username')?.focus({ preventScroll: true })
    window.scrollTo({ top: 0, behavior: calm() ? 'auto' : 'smooth' })
  }

  return (
    <div>
      <section className="grid items-center gap-x-10 pt-3 lg:min-h-[calc(100vh-90px)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:pt-0">
        <div>
          <h1 className="hero-title rise text-[clamp(46px,14.5vw,68px)] leading-[1.12] lg:text-[clamp(72px,7.6vw,104px)] lg:leading-[1.05]">
            Set your <span className="text-brand lg:block">best lineup.</span>
          </h1>
          <p style={line(1)} className="rise mt-3.5 max-w-[34rem] text-[16px] leading-relaxed text-muted lg:text-[19px]">
            Lineup Lab reads your Sleeper leagues and tells you what to do each week to win: who to start, who to pick up and whether a trade helps.
          </p>
          <div ref={hero} style={line(2)} className="rise mt-5 max-w-[34rem] lg:mt-7">
            {desk ? (
              <>
                <SignInForm onSignIn={onSignIn} onLeague={onLeague} action="See my moves" />
                <div className="mt-3">
                  <Other onClick={onDemo}>No league handy? Try a demo</Other>
                </div>
              </>
            ) : (
              <div className="grid gap-2.5">
                <Main onClick={get}>Get the app</Main>
                <Other onClick={onBrowser}>Use it in this browser</Other>
                <p className="mt-1 text-center text-[13.5px] text-muted">Free, and no password.</p>
              </div>
            )}
          </div>
        </div>
        <div className="hero-side flex min-w-0 flex-col">
          <Phones theme={theme} />
          {desk && <HeroCode />}
        </div>
      </section>

      <section className="come mt-12 border-y border-line py-7 text-center lg:mt-6">
        <h2 className="text-[22px] leading-tight lg:text-[26px]">Every number, from more than one source</h2>
        <ul className="mt-4 flex flex-wrap justify-center gap-2.5 text-[14px] font-semibold text-muted lg:text-[15px]">
          {['Sleeper projections', 'ESPN projections', 'Sportsbook prices', 'Injury and practice reports', "Your league's scoring"].map((s) => (
            <li key={s} className="rounded-full bg-panel-2 px-4 py-2">
              {s}
            </li>
          ))}
        </ul>
      </section>

      <Part title="Your moves, in order" body="Who to start, who to add, who to drop. Work down the list from the top; each move shows what it's worth and when it locks.">
        <Shot src={pickups} w={716} h={516} alt="Suggested pickups, with the points each one adds and who to drop for him" />
      </Part>
      <Part flip title="Know your chances" body="Your chance of winning this week, moving with every score while the games are on.">
        <Shot src={matchup} w={716} h={644} alt="A matchup: both teams' projections and a 48% chance to win" />
      </Part>
      <Part title="Test a trade before you send it" body="Put in any deal and see what it does to your lineup, and to theirs, this week or for the rest of the season.">
        <Shot src={trade} w={716} h={358} alt="A trade: C. Stroud for G. Pickens" />
        <Shot src={impact} w={716} h={578} alt="The result: you gain 0.3 points this week, they lose 6.9" />
      </Part>
      <Part flip title="See who wins it all" body="The rest of your season, played out 10,000 times. Every team gets a rank and a chance at the title.">
        <Shot src={power} w={716} h={458} alt="Teams ranked by points a week, each with its chance of winning the title" />
      </Part>

      <section className="mt-20 lg:mt-32">
        <h2 className="come text-[32px] leading-[1.1] lg:text-center lg:text-[54px]">Three steps, about a minute</h2>
        <ol className="mt-6 grid gap-3 lg:mt-10 lg:grid-cols-3 lg:gap-5">
          {[
            ['Type your Sleeper username', "That's all it needs. No password, and nothing to connect."],
            ['Pick your league', 'It reads your roster, your rules and who everyone else has.'],
            ['Work down your list', 'Make each move in Sleeper. Lineup Lab only reads: it can never change your team.'],
          ].map(([title, body], i) => (
            <li key={title} className="come flex gap-4 rounded-3xl bg-panel p-5 lg:block lg:p-7">
              <span aria-hidden className="display text-[44px] leading-none text-brand lg:text-[72px]">
                {i + 1}
              </span>
              <span className="block min-w-0 lg:mt-4">
                <span className="block text-[17px] font-semibold lg:text-[20px]">{title}</span>
                <span className="mt-1 block text-[14.5px] leading-relaxed text-muted lg:text-[16px]">{body}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section className="mt-20 grid items-center gap-x-16 gap-y-8 lg:mt-32 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div>
          <h2 className="come text-[32px] leading-[1.1] lg:text-[54px]">Make it yours</h2>
          <p className="come mt-2.5 text-[15.5px] leading-relaxed text-muted lg:text-[19px]">Ten color schemes. Tap one and watch the whole page change.</p>
          <div role="group" aria-label="Color schemes" className="mt-6 grid grid-cols-2 gap-2.5 lg:max-w-xl">
            {THEMES.map((t) => {
              const c = colorsOf(t)
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={t === theme}
                  onClick={() => changeTheme(t, () => setTheme(t))}
                  className={`flex min-h-[52px] items-center gap-2.5 rounded-2xl px-3 text-left text-[14px] font-semibold ring-2 transition lg:gap-3 lg:px-4 lg:text-[16px] ${t === theme ? 'ring-brand' : 'ring-line hover:ring-faint'}`}
                  style={{ background: c.panel, color: c.ink }}
                >
                  <span aria-hidden className="flex shrink-0 -space-x-1.5">
                    {[c.brand, c.up, c.wr].map((x) => (
                      <span key={x} className="size-5 rounded-full ring-2" style={{ background: x, '--tw-ring-color': c.panel } as CSSProperties} />
                    ))}
                  </span>
                  <span className="min-w-0">{t.name}</span>
                </button>
              )
            })}
          </div>
        </div>
        <div className="mx-auto w-[74%] max-w-[300px] lg:w-full">
          <Frame>
            <img src={teamIn(theme)} width={780} height={1740} alt={`The app in ${theme.name}`} loading="lazy" className="block h-auto w-full rounded-[35px]" />
          </Frame>
        </div>
      </section>

      <section ref={how} id="get" className="mt-20 scroll-mt-24 lg:mt-32">
        <div className="rounded-3xl bg-panel p-5 pt-6 lg:grid lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-14 lg:p-12">
          <div>
            <LogoMark size={64} />
            <h2 className="mt-3 text-[32px] leading-[1.1] lg:text-[54px]">{desk ? 'Want it in your pocket?' : 'Best on your home screen'}</h2>
            <p className="mt-2.5 max-w-[34rem] text-[15px] leading-relaxed text-muted lg:text-[18px]">
              {desk ? 'On your phone, Lineup Lab goes on your home screen and opens like any other app.' : 'It fills the whole screen, opens faster and keeps you signed in.'} There's no app store, and it updates itself.
            </p>
            {!desk && <div className="mt-5">{install.canPrompt ? <Main onClick={get}>Install Lineup Lab</Main> : inAppBrowser() ? <OpenElsewhere /> : <InstallSteps platform={install.platform} />}</div>}
          </div>
          {desk && (
            <div className="mt-6 lg:mt-0 lg:w-[22rem]">
              <ScanCode />
            </div>
          )}
        </div>
      </section>

      <section className="mt-6 overflow-hidden rounded-3xl bg-brand p-6 text-bg lg:mt-10 lg:p-14 lg:text-center">
        <h2 className="text-[38px] leading-[1.08] lg:text-[72px]">Go win your week.</h2>
        <p className="mt-2 text-[15.5px] font-semibold lg:text-[19px]">Free, no password, and it can't change your team.</p>
        <div className="mt-5 grid gap-2.5 lg:mx-auto lg:mt-8 lg:max-w-lg lg:grid-cols-2">
          <button type="button" onClick={desk ? toSignIn : onBrowser} className="min-h-[52px] rounded-xl bg-bg px-4 text-[16px] font-semibold text-ink transition hover:bg-panel focus-visible:outline-bg">
            {desk ? 'See my moves' : 'Use it in this browser'}
          </button>
          <button type="button" onClick={onDemo} className="min-h-[52px] rounded-xl px-4 text-[16px] font-semibold ring-2 ring-bg transition ring-inset hover:bg-bg/10 focus-visible:outline-bg">
            Try a demo league
          </button>
        </div>
      </section>
      <p className="mt-6 text-[14px] text-muted lg:text-center">
        Want the details first?{' '}
        <button type="button" onClick={onGuide} className="py-1 font-semibold text-brand hover:underline">
          How it works
        </button>
      </p>

      {!desk && (
        <div
          inert={!bar}
          className={`fixed inset-x-0 bottom-0 z-20 border-t border-line bg-bg px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] transition-transform duration-300 ${bar ? '' : 'translate-y-full'}`}
        >
          <div className="mx-auto grid max-w-xl grid-cols-2 gap-2.5">
            <Other onClick={onBrowser}>Use browser</Other>
            <Main onClick={get}>Get the app</Main>
          </div>
        </div>
      )}
    </div>
  )
}

const Main = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className="min-h-[52px] w-full rounded-xl bg-brand px-3 py-3 text-[16px] font-semibold text-bg transition hover:brightness-110">
    {children}
  </button>
)
const Other = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className="min-h-[52px] w-full rounded-xl bg-panel-3 px-3 py-3 text-[15px] font-semibold transition hover:bg-line">
    {children}
  </button>
)

const Frame = ({ children }: { children: ReactNode }) => (
  <div className="rounded-[44px] bg-[#05080f] p-[9px] shadow-[0_30px_60px_-10px_rgb(0_0_0/0.7)] ring-1 ring-line">{children}</div>
)

/** On a computer, in the first view: the code for your phone, across the foot of the phones. */
const HeroCode = () => (
  <div style={line(5)} className="rise relative z-10 mt-5 flex items-center gap-4 rounded-3xl bg-panel-2 p-4 ring-1 ring-line max-lg:order-first lg:mx-auto lg:-mt-32 lg:max-w-[29rem] lg:shadow-[0_24px_50px_-12px_rgb(0_0_0/0.8)]">
    <SiteCode size={116} />
    <div className="min-w-0 flex-1">
      <h2 className="text-[23px] leading-[1.12]">Get it on your phone</h2>
      <p className="mt-1.5 text-[14px] leading-snug text-muted">
        Scan with your camera to open it. Then on iPhone, tap <b className="text-ink">Share</b>, then <b className="text-ink">Add to Home Screen</b>. On Android, tap <b className="text-ink">Get the app</b>.
      </p>
    </div>
  </div>
)

/** The app itself, under the lights: one phone on a phone, three where there's room. */
function Phones({ theme }: { theme: Theme }) {
  return (
    <div className="relative -mx-4 mt-9 overflow-hidden px-4 pb-10 lg:mx-0 lg:mt-0 lg:overflow-visible lg:py-8">
      <div aria-hidden className="glow absolute -inset-x-1/4 -top-6 h-[420px] lg:inset-[-12%] lg:h-auto" />
      <div aria-hidden className="fan fan-left hidden lg:block">
        <Frame>
          <img src={SCHEMES[`${theme.id}-matchup`]} width={780} height={1740} alt="" className="block h-auto w-full rounded-[35px]" />
        </Frame>
      </div>
      <div aria-hidden className="fan fan-right hidden lg:block">
        <Frame>
          <img src={SCHEMES[`${theme.id}-power`]} width={780} height={1740} alt="" className="block h-auto w-full rounded-[35px]" />
        </Frame>
      </div>
      <div style={line(4)} className="fan-front rise relative mx-auto w-[82%] max-w-[330px] lg:w-[50%] lg:max-w-[272px]">
        <Frame>
          <img src={teamIn(theme)} width={780} height={1740} alt="Lineup Lab on a phone: this week's moves in order, the projected score and the chance of winning" fetchPriority="high" className="block h-auto w-full rounded-[35px]" />
        </Frame>
      </div>
    </div>
  )
}

function Part({ title, body, flip, children }: { title: string; body: string; /** Picture first, on a wide screen. */ flip?: boolean; children: ReactNode }) {
  return (
    <section className="come mt-16 grid items-center gap-x-16 gap-y-5 lg:mt-28 lg:grid-cols-2">
      <div className={flip ? 'lg:order-last' : ''}>
        <h2 className="text-[32px] leading-[1.1] lg:text-[54px]">{title}</h2>
        <p className="mt-2.5 max-w-[30rem] text-[15.5px] leading-relaxed text-muted lg:mt-4 lg:text-[19px]">{body}</p>
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  )
}

const Shot = ({ src, w, h, alt }: { src: string; w: number; h: number; alt: string }) => (
  <img src={src} width={w} height={h} alt={alt} loading="lazy" decoding="async" className="block h-auto w-full rounded-2xl ring-1 ring-line lg:shadow-[0_30px_60px_-20px_rgb(0_0_0/0.7)]" />
)
