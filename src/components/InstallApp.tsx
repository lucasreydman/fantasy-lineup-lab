import { useEffect, useState, type ReactNode } from 'react'
import { Overlay } from './Overlay'
import { LogoMark } from './LogoMark'
import { SiteCode } from './SiteCode'

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

type Platform = 'ios' | 'android' | 'desktop'

function detect(): Platform {
  const ua = navigator.userAgent
  // iPadOS reports itself as a Mac; touch support gives it away.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios'
  if (/Android/.test(ua)) return 'android'
  return 'desktop'
}

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true

/** A phone or tablet, in its browser rather than the installed app. */
export const inPhoneBrowser = () => detect() !== 'desktop' && !isStandalone()

// Chromium fires this once, early; keep it so the button can use it whenever it's tapped.
let deferred: InstallPromptEvent | null = null
const subs = new Set<() => void>()
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferred = e as InstallPromptEvent
    subs.forEach((s) => s())
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    subs.forEach((s) => s())
  })
}

export function useInstall() {
  const [, bump] = useState(0)
  useEffect(() => {
    const s = () => bump((n) => n + 1)
    subs.add(s)
    return () => {
      subs.delete(s)
    }
  }, [])
  return {
    installed: isStandalone(),
    platform: detect(),
    canPrompt: !!deferred,
    prompt: async () => {
      if (!deferred) return false
      await deferred.prompt()
      const { outcome } = await deferred.userChoice
      deferred = null
      subs.forEach((s) => s())
      return outcome === 'accepted'
    },
  }
}

export function InstallButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex shrink-0 items-center gap-1.5 rounded-full bg-brand/15 px-3 py-1.5 text-[12px] font-semibold text-brand transition hover:bg-brand/25 active:scale-95"
    >
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="4" y="1.5" width="8" height="13" rx="2" />
        <path d="M8 5v5M6 8l2 2 2-2" />
      </svg>
      <span className="hidden sm:inline">Get the&nbsp;app</span>
      <span className="sm:hidden">App</span>
    </button>
  )
}

const ShareIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="inline -mt-0.5">
    <path d="M8 10V1.5M5 4.5l3-3 3 3M3.5 7.5v6h9v-6" />
  </svg>
)
const PlusSquare = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" className="inline -mt-0.5">
    <rect x="2" y="2" width="12" height="12" rx="3" />
    <path d="M8 5v6M5 8h6" />
  </svg>
)
const More = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className="inline -mt-0.5">
    <circle cx="3" cy="8" r="1.6" />
    <circle cx="8" cy="8" r="1.6" />
    <circle cx="13" cy="8" r="1.6" />
  </svg>
)
const Dots = () => <span className="font-bolder">⋮</span>

/** Inside another app's own browser (a link tapped in Instagram, X, Reddit…), which can't put anything on the home screen. */
export const inAppBrowser = (ua = navigator.userAgent) =>
  /FBAN|FBAV|Instagram|Twitter|Snapchat|musical_ly|TikTok|LinkedInApp|Pinterest|; wv\)/.test(ua) || (/iPhone|iPad|iPod/.test(ua) && !/Safari\//.test(ua))

/** Safari keeps Share behind three dots since iOS 26; Chrome has it at the end of the address bar. */
const iosShare = (ua = navigator.userAgent): ReactNode =>
  /CriOS/.test(ua) ? (
    <>
      Tap the Share button <ShareIcon /> at the end of the address bar.
    </>
  ) : (
    <>
      Tap the three dots <More /> beside the address bar, then <b>Share</b> <ShareIcon />. No dots? Tap <ShareIcon /> itself.
    </>
  )

const STEPS: Record<Platform, { label: string; steps: ReactNode[] }> = {
  ios: {
    label: 'iPhone, iPad',
    steps: [
      iosShare(),
      <>
        Scroll down the list and tap <b>Add to Home Screen</b> <PlusSquare />.
      </>,
      <>
        Tap <b>Add</b>. If you see <b>Open as Web App</b>, leave it on.
      </>,
      <>Open Lineup Lab from your home screen and sign in there. It remembers you.</>,
    ],
  },
  android: {
    label: 'Android',
    steps: [
      <>
        Tap the menu <Dots /> in the top-right corner.
      </>,
      <>
        Tap <b>Install app</b> (or <b>Add to Home screen</b>).
      </>,
      <>Confirm. It shows up in your app drawer and opens full-screen.</>,
    ],
  },
  desktop: {
    label: 'Computer',
    steps: [
      <>In Chrome or Edge, click the install icon at the right end of the address bar.</>,
      <>
        Or open the browser menu and choose <b>Install Lineup Lab</b>.
      </>,
      <>It gets its own window and a dock / taskbar icon.</>,
    ],
  },
}

/** Told to someone who can't install from here. */
export function OpenElsewhere() {
  const [copied, setCopied] = useState(false)
  const browser = detect() === 'ios' ? 'Safari' : 'Chrome'
  return (
    <div className="rounded-xl bg-warn/10 p-4 text-[14px] leading-relaxed">
      <p>
        You're inside another app's browser, which can't add to your home screen. Copy the address and open it in <b>{browser}</b>.
      </p>
      <button
        type="button"
        onClick={() => {
          navigator.clipboard.writeText(location.origin).then(
            () => setCopied(true),
            () => undefined,
          )
        }}
        className="mt-3 w-full rounded-xl bg-panel-3 px-4 py-3 font-semibold transition hover:bg-line"
      >
        {copied ? `Copied. Now open ${browser}` : 'Copy the address'}
      </button>
      <p className="mt-2 text-[13px] text-muted">{location.host}</p>
    </div>
  )
}

export function InstallSteps({ platform }: { platform: Platform }) {
  return (
    <ol className="space-y-3.5">
      {STEPS[platform].steps.map((s, i) => (
        <li key={i} className="flex gap-3 text-[14.5px] leading-relaxed">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand/15 text-[12px] font-bold text-brand">{i + 1}</span>
          <span className="min-w-0">{s}</span>
        </li>
      ))}
    </ol>
  )
}

export function InstallSheet({ onClose }: { onClose: () => void }) {
  const install = useInstall()
  const [tab, setTab] = useState<Platform>(install.platform)
  return (
    <Overlay onClose={onClose} aria-labelledby="install-title" className="max-h-[92dvh] max-w-md touch-pan-y overflow-x-hidden overflow-y-auto overscroll-contain">
        <div className="flex items-center gap-4 px-6 pt-6">
          <LogoMark size={56} />
          <div className="min-w-0">
            <h2 id="install-title" className="text-[20px] font-bold">
              Install Lineup Lab
            </h2>
            <p className="text-[13px] text-muted">Free, no app store. Opens full-screen like any app.</p>
          </div>
        </div>

        {install.canPrompt && (
          <div className="px-6 pt-5">
            <button
              type="button"
              onClick={async () => {
                if (await install.prompt()) onClose()
              }}
              className="w-full rounded-xl bg-brand px-4 py-3.5 text-[15px] font-semibold text-bg transition hover:brightness-110 active:scale-[0.98]"
            >
              Install Lineup Lab
            </button>
          </div>
        )}

        <div className="mx-6 mt-5 flex rounded-full bg-panel-2 p-1 ring-1 ring-line">
          {(Object.keys(STEPS) as Platform[]).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setTab(p)}
              aria-pressed={tab === p}
              className={`flex-auto rounded-full px-1.5 py-1.5 text-[12px] font-semibold whitespace-nowrap transition ${
                tab === p ? 'bg-panel-3 text-ink' : 'text-muted hover:text-ink'
              }`}
            >
              {STEPS[p].label}
            </button>
          ))}
        </div>

        <div className="px-6 py-5">
          {install.platform === 'desktop' && tab !== 'desktop' && (
            <div className="mb-5 flex items-center gap-4">
              <SiteCode size={112} />
              <p className="min-w-0 flex-1 text-[14px] leading-relaxed">Scan this with your phone's camera to open Lineup Lab there. Phones don't let a website install itself, so then:</p>
            </div>
          )}
          <InstallSteps platform={tab} />
        </div>

        <div className="px-6 pb-6">
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-xl bg-panel-3 px-4 py-3 text-[14px] font-semibold transition hover:bg-line active:scale-[0.98]"
          >
            Done
          </button>
        </div>
    </Overlay>
  )
}
