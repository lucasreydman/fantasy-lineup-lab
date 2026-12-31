import type { BlendResult, PlayerMarket } from '../lib/blend'
import { bookNames, bookText, rankText, spreadText, statRows } from '../lib/lines'
import { fmt1, PlayerAvatar } from './ui'

export const hasStats = (blend: BlendResult, pos: string) => statRows(blend, pos).length > 0
export const hasLines = (blend: BlendResult, pos: string) => statRows(blend, pos).some((r) => r.line)

/** What he's projected for, stat by stat, with the sportsbook line on each beside it. */
export function StatLines({ blend, pos, compact }: { blend: BlendResult; pos: string; compact?: boolean }) {
  const rows = statRows(blend, pos)
  const lines = rows.flatMap((r) => r.line ?? [])
  const lean = rows.some((r) => !r.chance && bookText(r)?.note)
  const yards = rows.some((r) => r.line?.market.endsWith('_yds'))
  const doubt = blend.points < blend.ifPlays - 0.005
  return (
    <>
      <table className={`tabular w-full ${compact ? 'text-[12px]' : 'text-[13px]'}`}>
        <thead>
          <tr className="text-[11px] text-faint">
            <th scope="col" className="pb-1 text-left font-medium">{doubt ? 'If he plays' : <span className="sr-only">Stat</span>}</th>
            <th scope="col" className="pb-1 pl-3 text-right font-medium">Projected</th>
            {lines.length > 0 && <th scope="col" className="pb-1 pl-3 text-right font-medium">Line</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const book = bookText(r)
            return (
              <tr key={r.key} className={compact ? '' : 'border-t border-line/60'}>
                <th scope="row" className={`text-left font-normal text-muted ${compact ? 'py-0.5' : 'py-1.5'}`}>{r.label}</th>
                <td className="pl-3 text-right font-semibold">{r.chance ? `${Math.round(r.proj * 100)}%` : fmt1(r.proj)}</td>
                {lines.length > 0 && (
                  <td className="pl-3 text-right whitespace-nowrap">
                    {book?.note && <span className="mr-1.5 text-[11px] text-faint">{book.note}</span>}
                    {book ? <span className="font-semibold text-brand">{book.main}</span> : <span className="text-faint">–</span>}
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
      {!compact && lines.length > 0 && (
        <p className="mt-2 text-[11.5px] leading-relaxed text-faint">
          Lines from {bookNames(lines.flatMap((l) => l.sources))}. {lean && '“55% over” is the book’s price talking: it makes the over 55% likely. '}
          {yards && 'A projection is an average, which for yards usually runs a little above the line, so being above it isn’t a reason to take the over.'}
        </p>
      )}
      {!compact && blend.market && !lines.length && pos !== 'DEF' && <p className="mt-2 text-[11.5px] text-faint">No betting lines on him right now.</p>}
    </>
  )
}

/** His game as the books see it: what each team should score, the spread and the over/under. */
export function GameOdds({ market, compact }: { market: PlayerMarket; compact?: boolean }) {
  const { game, team, rank } = market
  if (!game || !team || (game.spread == null && game.total == null && game.implied == null)) return compact ? null : <p className="text-[12.5px] text-muted">No odds on his game right now.</p>
  const facts = [
    { label: 'Spread', value: game.spread == null ? null : `${team} ${spreadText(game.spread)}` },
    { label: 'Over/under', value: game.total == null ? null : String(game.total) },
  ]
  if (compact)
    return (
      <dl className="tabular space-y-1">
        {[...facts, { label: 'Implied points', value: game.implied == null || game.oppImplied == null ? null : `${team} ${game.implied}, ${game.opp} ${game.oppImplied}` }].map(
          (f) => f.value && (
            <div key={f.label} className="flex justify-between gap-3">
              <dt className="text-muted">{f.label}</dt>
              <dd className="text-right font-semibold">{f.value}</dd>
            </div>
          ),
        )}
      </dl>
    )
  const sides = [
    { team, points: game.implied },
    { team: game.opp, points: game.oppImplied },
  ]
  return (
    <>
      <div className="tabular grid grid-cols-2 gap-2">
        {sides.map((s) => s.points != null && (
          <div key={s.team} className="flex items-center gap-2.5 rounded-2xl bg-panel-2 px-3 py-2.5">
            <PlayerAvatar id={s.team} pos="DEF" size={32} />
            <div>
              <div className="text-[18px] leading-tight font-semibold">{s.points}</div>
              <div className="text-[11.5px] text-muted">{s.team} implied pts</div>
            </div>
          </div>
        ))}
        {facts.map((f) => f.value && (
          <div key={f.label} className="rounded-2xl bg-panel-2 px-3 py-2">
            <div className="text-[11.5px] text-muted">{f.label}</div>
            <div className="text-[15px] font-semibold">{f.value}</div>
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11.5px] leading-relaxed text-faint">
        {rank && `${rank.team}'s implied total is ${rankText(rank)} of ${rank.of} teams this week. `}
        Odds from {bookNames([game.source])}.
      </p>
    </>
  )
}
