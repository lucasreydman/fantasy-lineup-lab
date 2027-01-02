import { useLongTerm } from '../lib/useLongTerm'
import { LongTermLine } from './LongTerm'
import { useEffect, useState, type ReactNode } from 'react'
import { bookedBy, GameOdds, hasLines, hasStats, StatLines } from './Lines'
import { Block, Line, Lines } from './Card'
import { Overlay } from './Overlay'
import { inDoubt, PlayCard } from './PlayCard'
import { timeAgo } from './time'
import { WeatherReport } from './Weather'
import { ageText, useAge, useLazer, shownSteps, weatherTook, type Detail } from '../lib/lazer'
import { newsVsTag, tagOf, type Flag, type FlagLevel } from '../lib/flags'
import { opening } from '../lib/labWords'
import { percentOf } from '../lib/percent'
import { gameLabel } from '../lib/live'
import { inGameFactor } from '../lib/liveMatchup'
import { withNews, type PlayerLive } from '../lib/scoring'
import { getPlayerNews } from '../lib/sleeper'
import type { NewsItem, Player } from '../lib/types'
import type { RowAction } from './RowActions'
import { Dots, fmt, fmt1, InjuryTag, PlayerAvatar, PosText, signed, solid } from './ui'

const FLAG_STYLE: Record<FlagLevel, string> = {
  danger: 'bg-down/12 text-down ring-down/30',
  warn: 'bg-warn/12 text-warn ring-warn/30',
  info: 'bg-panel-3 text-muted ring-line',
}

export function TagNote({ signal }: { signal: 'cleared' | 'out' | null }) {
  if (!signal) return null
  return signal === 'cleared' ? (
    <p className="rounded-lg bg-up/10 px-2.5 py-1.5 text-[12px] text-up">
      Latest news says he's good to go. Sleeper's injury tag hasn't caught up yet.
    </p>
  ) : (
    <p className="rounded-lg bg-down/10 px-2.5 py-1.5 text-[12px] text-down">
      Latest news says he's out. Sleeper's injury tag hasn't caught up yet.
    </p>
  )
}

export function FlagChips({ flags, compact }: { flags: Flag[]; compact?: boolean }) {
  if (!flags.length) return null
  return (
    <div className="flex flex-wrap gap-1.5">
      {flags.map((f) => (
        <span key={f.label} className={`max-w-full rounded-2xl px-2.5 py-1 text-[11.5px] font-semibold ring-1 ${FLAG_STYLE[f.level]}`}>
          {f.label}
          {f.detail && !compact && <span className="font-normal opacity-85">: {f.detail}</span>}
        </span>
      ))}
    </div>
  )
}

interface Props {
  id: string
  player: Player | undefined
  flags: Flag[]
  week: number
  opponent: string
  points: number
  blend: Detail | null
  /** His stats and betting lines when there's no `blend`, in Sleeper mode. */
  card?: Detail | null
  /** Where his game stands, when `week` is the week in progress. */
  live?: PlayerLive | null
  actions?: RowAction[]
  /** Opens the trade lab with him coming to you: another team's player, while trades are open. */
  tradeLink?: string
  /** A line on where he stands with your team. */
  note?: ReactNode
  onClose: () => void
}

/** A player's card: what's wrong (if anything), this week's projection, the latest news, and what you can do. */
export function PlayerSheet({ id, player, flags, week, opponent, points, blend, card, live, actions = [], tradeLink, note, onClose }: Props) {
  const worth = useLongTerm()
  const [news, setNews] = useState<NewsItem[] | null>(null)
  const factor = live?.state === 'live' && news ? inGameFactor(news, live.game.kickoff) : 1
  const playing = live && live.state !== 'pre' ? withNews(live, factor) : null
  const [newsError, setNewsError] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    getPlayerNews(id).then(
      (n) => live && setNews(n),
      () => live && setNewsError(true),
    )
    return () => {
      live = false
    }
  }, [id])

  const name = player ? `${player.first} ${player.last}`.trim() : `Player ${id}`
  const pos = player?.pos ?? ''
  // Ruled out during the game: that isn't part of what he was projected for going in.
  const cleared = !!playing && !!blend && playing.before !== blend.points
  const shown = blend ?? card
  const kickoff = live?.state === 'pre' && gameLabel(live.game)
  /** He's done and there was no number on him before kickoff: his score is all there is to show. */
  const scoreOnly = playing?.state === 'final' && (!!playing.late || playing.before <= 0)
  const steps = scoreOnly || !blend ? [] : shownSteps(blend.steps.filter((s) => !cleared || (s.part !== 'hurt' && s.part !== 'sits')), cleared ? playing.before : blend.points)
  // The odds are about the week the books are pricing, and settled once he's playing.
  const doubt = !!player && !!shown?.market && !playing && inDoubt(player)
  const odds = player?.week?.plays ?? 1
  /** Why there's no number, for someone who probably won't play. */
  const unlikely = odds > 0 && odds < 0.5 ? `${tagOf(player) ?? 'Unlikely'}, ${percentOf(odds)} to play, so no projection.` : undefined
  const also = flags.filter((f) => !NOISE.has(f.label) && !((doubt || playing?.state === 'final') && f.about))

  return (
    <Overlay onClose={onClose} aria-label={name} className="flex h-[86dvh] max-w-lg flex-col sm:h-[min(86dvh,46rem)]">
        <div data-pull className="flex items-center gap-3 border-b border-line px-4 pt-5 pb-4 sm:px-5">
          <PlayerAvatar id={id} pos={pos} size={52} />
          <div className="min-w-0 flex-1">
            <div className="text-[18px] leading-snug font-semibold break-words">
              {name}
              <InjuryTag player={player} />
            </div>
            <Dots className="text-[12.5px] text-muted">
              <span>
                <PosText pos={pos} /> {player?.team ?? 'FA'}
              </span>
              {!kickoff && `Week ${week}`}
              {opponent !== '—' && opponent !== '' && <span>{solid(opponent)}</span>}
              {kickoff && <span>{kickoff}</span>}
              {playing && <span className={playing.state === 'live' ? 'font-semibold text-up' : ''}>{gameLabel(playing.game)}</span>}
            </Dots>
          </div>
          <div className="shrink-0 text-right">
            <div className="tabular text-[20px] font-semibold">{playing ? fmt(playing.actual) : fmt1(points)}</div>
            <div className="text-[11px] text-muted">{playing ? (playing.state === 'final' ? 'points' : 'points so far') : 'projected'}</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-1 flex h-9 w-9 shrink-0 items-center justify-center self-start rounded-full text-muted transition hover:bg-panel-3 hover:text-ink"
          >
            <svg width="14" height="14" viewBox="0 0 12 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
            </svg>
          </button>
        </div>

        <div tabIndex={0} className="min-h-0 flex-1 touch-pan-y space-y-6 overflow-x-hidden overflow-y-auto overscroll-contain px-5 py-4 focus-visible:-outline-offset-2">
          {note && <div className="rounded-2xl bg-panel-2 px-3.5 py-2.5 text-[13px] leading-6">{note}</div>}
          {doubt && <PlayCard player={player} blend={blend} />}
          {(also.length > 0 || (!doubt && newsVsTag(player, news?.[0]))) && (
            <Block title={doubt ? 'Also worth knowing' : 'Status'} bare>
              <div className="space-y-2">
                <FlagChips flags={also} />
                <TagNote signal={doubt ? null : newsVsTag(player, news?.[0])} />
                {player?.week?.carried && live?.state !== 'live' && live?.state !== 'final' && (
                  <p className="rounded-lg bg-warn/10 px-2.5 py-1.5 text-[12px] text-warn">
                    His {player.week.status} tag is from his last game, and he hasn't been ruled out of this one.
                    {live?.plays === 0
                      ? " Sleeper doesn't project him to play, so he counts for nothing."
                      : live?.plays !== undefined && ` He counts at ${Math.round(live.plays * 100)}% to play, how often players in his spot come back.`}{' '}
                    That updates as this week's reports come in.
                  </p>
                )}
              </div>
            </Block>
          )}

          {playing && (
            <Block title={`Week ${week} ${playing.state === 'final' ? 'result' : 'so far'}`}>
              <Lines>
                <Line label={playing.state === 'final' ? 'Scored' : 'Scored so far'} value={fmt(playing.actual)} />
                {scoreOnly ? null : playing.state === 'final' ? (
                  <>
                    <Line label="Projected before kickoff" value={fmt(playing.before)} />
                    <Line strong label={playing.actual >= playing.before ? 'Beat it by' : 'Fell short by'} value={fmt(Math.abs(playing.actual - playing.before))} />
                  </>
                ) : (
                  <>
                    <Line label="Projected for the rest" value={signed(playing.total - playing.actual)} />
                    <Line strong label="On pace for" value={fmt(playing.total)} />
                  </>
                )}
              </Lines>
              {playing.state === 'live' && <p className="mt-2 text-[12px] leading-relaxed text-muted">{restNote(playing, factor, pos)}</p>}
            </Block>
          )}

          {!playing && !blend && points > 0 && (
            <Block title={`Week ${week} projection`}>
              <p className="text-[13px] text-muted">Sleeper's projection, in your league's scoring.</p>
            </Block>
          )}

          {blend && !steps.length && !playing && opponent !== 'Bye' && opponent !== 'BYE' && (
            <Block title={`Week ${week} projection`}>
              <p className="text-[13px] text-muted">{blend.left ?? unlikely ?? 'LAZER expects nothing from him this week.'}</p>
              <Checked blend={blend} />
            </Block>
          )}

          {steps.length > 0 && blend && (
            <Block title={`Week ${week} projection${playing && !blend.late ? ' before kickoff' : ''}`}>
              <Lines>
                {steps.map((s, i) => (
                  <Line key={s.part} label={s.label} value={i ? signed(s.points, 1) : fmt1(s.points)} tone={!i ? '' : s.points > 0 ? 'text-up' : 'text-down'} />
                ))}
                <Line strong label="LAZER projection" value={fmt1(cleared ? playing.before : blend.points)} />
              </Lines>
              {!!blend.reasons?.length && (
                <ul className="mt-2.5 space-y-1 text-[12.5px] leading-relaxed text-pretty">
                  {blend.reasons.map((r) => (
                    <li key={r}>{r}.</li>
                  ))}
                </ul>
              )}
              {blend.espnZero && <p className="mt-2 text-[12px] leading-relaxed text-muted">ESPN lists him and projects nothing for him.</p>}
              <Checked blend={blend} />
            </Block>
          )}

          {!scoreOnly && !!blend?.moves?.length && (
            <Block title="What moved it this week">
              <Lines>
                {blend.moves.map((m, i) => (
                  <Line
                    key={i}
                    label={`${m.label}, ${timeAgo(m.at)}`}
                    value={m.plays ? `${percentOf(m.plays[0])} → ${percentOf(m.plays[1])} to play` : m.hurt ? `${percentOf(m.hurt[0])} → ${percentOf(m.hurt[1])} if he plays` : signed(m.points, 1)}
                    tone={(m.plays ? m.plays[1] - m.plays[0] : m.hurt ? m.hurt[1] - m.hurt[0] : m.points) > 0 ? 'text-up' : 'text-down'}
                  />
                ))}
              </Lines>
            </Block>
          )}

          {!scoreOnly && shown && hasStats(shown, pos) && (shown.ifPlays > 0 || playing) && (
            <Block title={hasLines(shown, pos) ? 'Projected stats and betting lines' : 'Projected stats'}>
              <StatLines blend={shown} pos={pos} lab={!!blend} />
            </Block>
          )}

          {shown?.market?.game && (
            <Block title="The game" aside={bookedBy(shown.market)} bare>
              <GameOdds market={shown.market} />
            </Block>
          )}

          {shown?.market?.weather && live?.state !== 'final' && (
            <Block title="Weather">
              <WeatherReport weather={shown.market.weather} pos={pos} taken={blend ? weatherTook(blend.steps) : undefined} />
            </Block>
          )}

          {worth.data && (
            <Block title="Long-term value">
              <LongTermLine id={id} pos={pos} />
              <p className="mt-1 text-[12px] text-muted">For the years ahead, from expert rankings. The best player is about 10,000.</p>
            </Block>
          )}

          <Block title="Latest news" bare>
            {!news && !newsError && (
              <div role="status" aria-label="Loading news" className="space-y-2 py-1">
                {['70%', '95%', '88%'].map((width) => (
                  <span key={width} className="bone block h-3" style={{ width }} />
                ))}
              </div>
            )}
            {newsError && <p className="text-[13px] text-faint">Couldn't load news right now.</p>}
            {news?.length === 0 && <p className="text-[13px] text-faint">No recent news.</p>}
            <div className="divide-y divide-line/50">
              {news?.slice(0, 5).map((n, i) => (
                <article key={i} className="space-y-1 py-3.5 first:pt-0 last:pb-0">
                  <Dots className="text-[11px] text-faint">
                    {n.source}
                    <span>{solid(timeAgo(n.published))}</span>
                  </Dots>
                  <h3 className="font-sans text-[14px] leading-snug font-semibold">{n.title}</h3>
                  {n.description && n.description !== n.title && <Blurb text={n.description} />}
                  {n.analysis && (
                    <>
                      {open === i ? (
                        <p className="rounded-lg bg-panel-2 px-3 py-2 text-[13px] leading-relaxed text-ink">{n.analysis}</p>
                      ) : (
                        <button type="button" onClick={() => setOpen(i)} className="py-1 text-[12px] font-semibold text-brand hover:underline">
                          Read the analysis
                        </button>
                      )}
                    </>
                  )}
                  {n.url && (
                    <a href={n.url} target="_blank" rel="noreferrer" className="block py-1 text-[12px] text-faint hover:text-ink">
                      Full story{'\u00a0'}↗
                    </a>
                  )}
                </article>
              ))}
            </div>
          </Block>
        </div>

        {tradeLink && (
          <div className="shrink-0 border-t border-line px-5 pt-3 pb-4">
            <a href={tradeLink} className={`block rounded-2xl px-4 py-3 text-center text-[14px] font-semibold transition active:scale-[0.98] ${ACTION_TONE.brand}`}>
              Build a trade
            </a>
          </div>
        )}

        {actions.length > 0 && (
          <div className="flex shrink-0 flex-col gap-2 border-t border-line px-5 pt-3 pb-4 sm:flex-row sm:flex-wrap">
            {actions.map((a) => (
              <button
                key={a.key}
                type="button"
                onClick={() => {
                  a.onClick()
                  onClose()
                }}
                className={`flex items-center justify-center gap-2 rounded-2xl px-4 py-3 text-[14px] font-semibold transition active:scale-[0.98] sm:flex-1 ${ACTION_TONE[a.tone ?? 'muted']}`}
              >
                {a.icon && <span className="flex w-4 justify-center text-[11px]">{a.icon}</span>}
                {a.label}
              </button>
            ))}
          </div>
        )}
    </Overlay>
  )
}

/** News is further down the card, so a note that there is some says nothing. */
const NOISE = new Set(['News in the last 3 days'])

/** When the number was last looked at, or fixed, and anything odd about it. */
function Checked({ blend }: { blend: Detail }) {
  const { age, state } = useAge(useLazer())
  const at = blend.frozenAt && new Date(blend.frozenAt).toLocaleTimeString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
  return (
    <p className={`mt-2 text-[12px] leading-relaxed ${blend.caution || (state === 'stale' && !at) ? 'text-warn' : 'text-muted'}`}>
      {blend.caution ?? (at ? `Final since kickoff (${at}).` : age !== null && `Last checked ${ageText(age)} ago.`)}
    </p>
  )
}

const ACTION_TONE = {
  muted: 'bg-panel-3 text-ink hover:bg-line',
  down: 'bg-down/12 text-down hover:bg-down/20',
  brand: 'bg-brand/15 text-brand hover:bg-brand/25',
  wr: 'bg-wr/15 text-wr hover:bg-wr/25',
}

/** How the rest of his game was worked out, in a sentence. */
function restNote(lv: PlayerLive, factor: number, pos: string): string {
  if (pos === 'DEF') return `A defense starts with its shutout points and gives them back as it's scored on. So its pace moves from its projection (${fmt(lv.before)}) to its score as the game goes on.`
  if (factor === 0 || (lv.proj === 0 && lv.before > 0)) return "He's out for the rest of the game, so nothing more is added."
  const left = `${Math.round(lv.game.left * 100)}%`
  const sum = `${left} of the game is left, so ${left} of his ${fmt(lv.proj)} projection is added.${lv.proj > lv.before + 0.005 ? ` That's his full projection, now that he's playing. The ${fmt(lv.before)} before kickoff allowed for him sitting out.` : ''}`
  return factor < 1 ? `${sum} It's cut to ${Math.round(factor * 100)}% of that because he may not return.` : sum
}

/** Long blurbs open on their first sentences, with a "Read more". */
function Blurb({ text }: { text: string }) {
  const [more, setMore] = useState(false)
  const start = opening(text)
  return (
    <div>
      <p className="text-[13px] leading-relaxed text-muted">{more ? text : start}</p>
      {start !== text && (
        <button type="button" onClick={() => setMore((m) => !m)} className="py-1 text-[12px] font-semibold text-muted hover:text-ink">
          {more ? 'Show less' : 'Read more'}
        </button>
      )}
    </div>
  )
}
