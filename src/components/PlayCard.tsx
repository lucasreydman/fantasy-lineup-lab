import { INJURY } from '../lib/flags'
import type { Detail } from '../lib/lazer'
import { DAY_WORD, oddsReason, practiceDays, type DayMark } from '../lib/playOdds'
import { percentOf } from '../lib/percent'
import type { Player } from '../lib/types'
import { Block, Columns, Line, Lines, More } from './Card'
import { fmt1 } from './ui'
import { timeAgo } from './time'

const TONE: Record<DayMark, string> = { missed: 'text-down', limited: 'text-warn', practiced: 'text-up', full: 'text-up', off: 'text-muted', unknown: 'text-faint', ahead: 'text-faint' }

/** Whether there's anything to say about him playing: someone has tagged him, or he has missed or been limited in practice. */
export const inDoubt = (p: Player | undefined) => !!p?.week && !p.week.carried && (!!p.week.status || /[NLP]/.test(p.week.days ?? ''))

/** His chance of playing this week, and everything it comes from. */
export function PlayCard({ player, blend }: { player: Player; blend: Detail | null }) {
  const w = player.week!
  const days = practiceDays(player)
  const sure = w.plays >= 1
  const tone = w.plays >= 0.85 ? 'text-up' : w.plays > 0.5 ? 'text-warn' : 'text-down'
  const injury = [player.bodyPart, player.injuryNotes].filter(Boolean).join(', ') || (w.kind === 'illness' ? 'Illness' : null)
  const status = w.cleared ? 'None, cleared' : w.official || (w.status && w.status !== 'Questionable') ? w.status : 'Not given yet'
  return (
    <Block title="Will he play?">
      {w.newer ? (
        <div className="display text-[34px] leading-none text-down">{INJURY[w.status!]?.label ?? w.status}</div>
      ) : (
      <div className="flex items-center gap-4">
        <div className={`whitespace-nowrap ${tone}`}>
          <span className="display text-[34px] leading-none">{sure ? 'Yes' : percentOf(w.plays)}</span>
          <span className="ml-1.5 text-[13px] font-semibold">{sure ? 'expected to play' : 'to play'}</span>
        </div>
        {!sure && (
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-panel-3" aria-hidden>
            <div className={`h-full rounded-full bg-current ${tone}`} style={{ width: percentOf(w.plays) }} />
          </div>
        )}
      </div>
      )}
      <p className="mt-2 text-[13px] leading-relaxed text-pretty text-muted">{oddsReason(player)}</p>

      {days.length > 0 && (
        <div className="my-3.5 rounded-xl bg-panel px-1 py-2.5">
          <Columns items={days.map((d) => ({ key: d.day, label: d.day, value: DAY_WORD[d.mark], tone: TONE[d.mark] }))} />
        </div>
      )}

      <div className={days.length ? '' : 'mt-3'}>
        <Lines>
          {injury && <Line label="Injury" value={injury} />}
          {!w.newer && !w.own && <Line label="Team’s game status" value={status} />}
          {(w.newer || w.own || w.fromReport || (!w.official && !w.cleared && player.injury)) && <Line label="Sleeper’s tag" value={player.injury ?? 'None yet'} />}
          {days.length > 0 && player.pos !== 'K' && <Line label="Last game" value={w.missed ? 'Didn’t play' : 'Played'} tone={w.missed ? 'text-down' : ''} />}
          {blend && blend.ifPlays > 0 && w.plays > 0 && w.plays < 1 && <Line label="Projected if he plays" value={fmt1(blend.ifPlays)} />}
        </Lines>
      </div>

      {w.says && (
        <figure className="mt-3 border-l-2 border-brand pl-3">
          <blockquote className="text-[12.5px] leading-relaxed text-pretty">{w.says.text}</blockquote>
          <figcaption className="mt-0.5 text-[11.5px] text-faint">{timeAgo(w.says.at)}</figcaption>
        </figure>
      )}

      <More label="Where this comes from">
        <p>Practice days are from his team’s own injury report, and today’s from reporters until that’s out.</p>
        <p>The chance is how often players with the same week of practice went on to play, from this season’s daily reports and every season since 2019. Word that he’ll play counts as 95%, which is a judgement.</p>
      </More>
    </Block>
  )
}
