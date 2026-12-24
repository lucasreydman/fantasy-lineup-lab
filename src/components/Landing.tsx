import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import impact from '../assets/landing/impact.webp'
import matchup from '../assets/landing/matchup.webp'
import pickups from '../assets/landing/pickups.webp'
import power from '../assets/landing/power.webp'
import team from '../assets/landing/team.webp'
import trade from '../assets/landing/trade.webp'
import { inAppBrowser, InstallSteps, OpenElsewhere, useInstall } from './InstallApp'
import { LogoMark } from './LogoMark'

interface Props {
  /** Carry on in the browser: your last league, or the sign-in page. */
  onBrowser: () => void
  onDemo: () => void
  onGuide: () => void
}

const line = (i: number) => ({ '--i': i }) as CSSProperties

/**
 * What someone sees who opens the site on a phone: what it does, in real pictures of the demo league, and how to put it
 * on the home screen, where it works best. Not in the installed app, not on a computer, and not once you've chosen the browser.
 */
export function Landing({ onBrowser, onDemo, onGuide }: Props) {
  const install = useInstall()
  const hero = useRef<HTMLDivElement>(null)
  const how = useRef<HTMLElement>(null)
  const seen = useRef({ hero: true, how: false })
  const [bar, setBar] = useState(false)

  // The buttons follow you down the page, except where the same ones are already in view.
  useEffect(() => {
    const watch = new IntersectionObserver((all) => {
      for (const e of all) seen.current[e.target === hero.current ? 'hero' : 'how'] = e.isIntersecting
      setBar(!seen.current.hero && !seen.current.how)
    })
    if (hero.current) watch.observe(hero.current)
    if (how.current) watch.observe(how.current)
    return () => watch.disconnect()
  }, [])

  const get = async () => {
    if (install.canPrompt) await install.prompt()
    else how.current?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }

  return (
    <div className="mx-auto max-w-xl">
      <section className="pt-3">
        <h1 className="rise text-[clamp(46px,14.5vw,68px)] leading-[1.12]">
          Set your <span className="text-brand">best lineup.</span>
        </h1>
        <p style={line(1)} className="rise mt-3.5 text-[16px] leading-relaxed text-muted">
          Lineup Lab reads your Sleeper leagues and tells you what to do each week to win. Free, and no password.
        </p>
        <div ref={hero} style={line(2)} className="rise mt-5 grid gap-2.5">
          <Main onClick={get}>Get the app</Main>
          <Other onClick={onBrowser}>Use it in this browser</Other>
        </div>
        <Phone />
      </section>

      <Part title="Your moves, in order" body="Who to start, who to add, who to drop. Work down the list; each one shows when it locks.">
        <Shot src={pickups} w={716} h={516} alt="Suggested pickups, with the points each one adds and who to drop for him" />
      </Part>
      <Part title="Know your chances" body="Your chance of winning this week, moving with every score.">
        <Shot src={matchup} w={716} h={644} alt="A matchup: both teams' projections and a 48% chance to win" />
      </Part>
      <Part title="Test a trade before you send it" body="See what it does to your lineup, and to theirs.">
        <Shot src={trade} w={716} h={358} alt="A trade: C. Stroud for G. Pickens" />
        <Shot src={impact} w={716} h={578} alt="The result: you gain 0.3 points this week, they lose 6.9" />
      </Part>
      <Part title="See who wins it all" body="The rest of your season, played out 10,000 times.">
        <Shot src={power} w={716} h={458} alt="Teams ranked by points a week, each with its chance of winning the title" />
      </Part>

      <section ref={how} id="get" className="mt-20 scroll-mt-24">
        <div className="rounded-3xl bg-panel p-5 pt-6">
          <LogoMark size={64} />
          <h2 className="mt-3 text-[30px] leading-[1.05]">Best on your home screen</h2>
          <p className="mt-2.5 text-[15px] leading-relaxed text-muted">It fills the whole screen, opens faster and keeps you signed in. There's no app store, and it updates itself.</p>
          <div className="mt-5">
            {install.canPrompt ? <Main onClick={get}>Install Lineup Lab</Main> : inAppBrowser() ? <OpenElsewhere /> : <InstallSteps platform={install.platform} />}
          </div>
        </div>
        <div className="mt-6 grid gap-2.5">
          <Other onClick={onBrowser}>Use it in this browser</Other>
          <Other onClick={onDemo}>Try a demo league</Other>
        </div>
        <p className="mt-6 text-[13.5px] leading-relaxed text-muted">
          Lineup Lab only reads your leagues. It can't change your team.{' '}
          <button type="button" onClick={onGuide} className="py-1 font-semibold text-brand">
            How it works
          </button>
        </p>
      </section>

      <div
        inert={!bar}
        className={`fixed inset-x-0 bottom-0 z-20 border-t border-line bg-bg px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] transition-transform duration-300 ${bar ? '' : 'translate-y-full'}`}
      >
        <div className="mx-auto grid max-w-xl grid-cols-2 gap-2.5">
          <Other onClick={onBrowser}>Use browser</Other>
          <Main onClick={get}>Get the app</Main>
        </div>
      </div>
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

/** The app itself, under the lights. */
function Phone() {
  return (
    <div style={line(4)} className="rise relative -mx-4 mt-9 overflow-hidden px-4 pb-10">
      <div aria-hidden className="glow absolute -inset-x-1/4 -top-6 h-[420px]" />
      <div className="relative mx-auto w-[82%] max-w-[330px] rounded-[44px] bg-[#05080f] p-[9px] shadow-[0_30px_60px_-10px_rgb(0_0_0/0.7)] ring-1 ring-line">
        <img src={team} width={780} height={1688} alt="Lineup Lab on a phone: this week's moves in order, the projected score and the chance of winning" fetchPriority="high" className="block h-auto w-full rounded-[35px]" />
      </div>
    </div>
  )
}

function Part({ title, body, children }: { title: string; body: string; children: ReactNode }) {
  return (
    <section className="come mt-16">
      <h2 className="text-[30px] leading-[1.05]">{title}</h2>
      <p className="mt-2.5 text-[15.5px] leading-relaxed text-muted">{body}</p>
      <div className="mt-5 space-y-3">{children}</div>
    </section>
  )
}

const Shot = ({ src, w, h, alt }: { src: string; w: number; h: number; alt: string }) => (
  <img src={src} width={w} height={h} alt={alt} loading="lazy" decoding="async" className="block h-auto w-full rounded-2xl ring-1 ring-line" />
)
