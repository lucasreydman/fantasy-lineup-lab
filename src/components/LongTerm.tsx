// A dynasty league's long view: what a trade, a roster and a player are worth for the years ahead.
import { useDeferredValue, useState } from 'react'
import { longTermDeal, ordinal, type LongTerm } from '../lib/dynasty'
import type { Player, Team } from '../lib/types'
import { useLongTerm } from '../lib/useLongTerm'
import { shortName } from './PlayerRow'
import { Dots, InjuryTag, PlayerAvatar, PosText, solid, TeamAvatar } from './ui'
import { MARKET, PickBadge, pickLabel, pickOf } from './unit'

const { n, s } = MARKET
const dateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const Credit = ({ day }: { day: string }) => (
  <p className="text-[11.5px] leading-relaxed text-faint">
    Values are{' '}
    <a href="https://github.com/dynastyprocess/data" target="_blank" rel="noreferrer" className="font-semibold hover:text-ink hover:underline">
      DynastyProcess
    </a>
    's, worked out from expert rankings and updated {solid(dateFmt.format(Date.parse(`${day}T12:00:00Z`)))}. The best player is worth about 10,000. They don't adjust for tight end bonuses.
  </p>
)

/** A player or a pick, named, with what he's worth. */
function Asset({ id, players, nameOf, owner, value }: { id: string; players: Map<string, Player>; nameOf: (id: number) => string; owner?: number; value: number }) {
  const pick = pickOf(id)
  const p = players.get(id)
  return (
    <div className="flex items-center gap-2 py-1 text-[13px]">
      {pick ? <PickBadge round={pick.round} size={24} /> : <PlayerAvatar id={id} pos={p?.pos ?? '?'} size={24} />}
      <span className="min-w-0 flex-1 break-words">
        {pick ? pickLabel(pick, nameOf, owner) : <>{shortName(p, id)} <span className="text-[10.5px]"><PosText pos={p?.pos ?? '?'} /></span></>}
      </span>
      <span className="tabular shrink-0 font-semibold">{n(value)}</span>
    </div>
  )
}

/** The trade on the table by long-term value, next to what it does for this season. */
export function LongTermTrade({ me, partner, send, receive, players, nameOf }: { me: Team; partner: Team; send: string[]; receive: string[]; players: Map<string, Player>; nameOf: (id: number) => string }) {
  const { dynasty, settled, data } = useLongTerm()
  if (!dynasty || !settled || !(send.length + receive.length)) return null
  if (!data) return <p className="rounded-2xl bg-panel px-4 py-3 text-[12.5px] text-muted">Couldn't load dynasty values, so this only shows what the trade does this season.</p>
  const { net, even, lopsided } = longTermDeal(send, receive, data.worth)
  const side = (title: string, ids: string[], owner: number) => (
    <div className="min-w-0 rounded-xl bg-panel-2 px-4 py-3">
      <div className="mb-1 flex items-baseline justify-between gap-3 text-[12px] font-semibold text-muted">
        {title}
        <span className="tabular text-[15px] text-ink">{n(ids.reduce((t, id) => t + data.worth(id), 0))}</span>
      </div>
      {ids.length ? ids.map((id) => <Asset key={id} id={id} players={players} nameOf={nameOf} owner={owner} value={data.worth(id)} />) : <p className="py-1 text-[13px] text-faint">Nothing</p>}
    </div>
  )
  return (
    <div data-long-term className="space-y-3 rounded-2xl bg-panel p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[16px]">Long-term value</h3>
        <span className={`rounded-full px-3 py-1 text-[12px] font-semibold ${even ? 'bg-panel-3 text-muted' : net > 0 ? 'bg-up/15 text-up' : 'bg-down/15 text-down'}`}>
          {even ? `About even (${s(net)})` : `${net > 0 ? 'You gain' : 'You lose'} ${n(Math.abs(net))}${lopsided ? ', a lopsided deal' : ''}`}
        </span>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {side('You send', send, me.rosterId)}
        {side('You receive', receive, partner.rosterId)}
      </div>
      <Credit day={data.day} />
    </div>
  )
}

const GROUPS = ['QB', 'RB', 'WR', 'TE', 'Picks'] as const
const GRID = 'grid items-center gap-x-3 grid-cols-[1.5rem_minmax(0,1fr)_4rem] lg:grid-cols-[2rem_minmax(0,1fr)_repeat(5,4.25rem)_5rem]'

/** Every team by what its players and picks are worth for the years ahead. */
export function LongTermTeams({ teams, players, meRosterId }: { teams: Team[]; players: Map<string, Player>; meRosterId: number | null }) {
  const { dynasty, settled, data } = useLongTerm()
  const [open, setOpen] = useState<number | null>(meRosterId)
  if (!dynasty || !settled) return null
  if (!data) return <p className="rounded-2xl bg-panel px-5 py-8 text-center text-[13px] text-muted">Couldn't load dynasty values. Try again in a minute.</p>
  const rows = teams
    .map((t) => {
      const assets = [...new Set([...t.active, ...t.reserve, ...t.taxi]), ...(data.picks.get(t.rosterId) ?? [])].sort((a, b) => data.worth(b) - data.worth(a))
      const by = Object.fromEntries(
        GROUPS.map((g) => [g, assets.filter((id) => (pickOf(id) ? 'Picks' : players.get(id)?.pos) === g).reduce((x, id) => x + data.worth(id), 0)]),
      )
      return { t, assets, by, total: assets.reduce((x, id) => x + data.worth(id), 0) }
    })
    .sort((a, b) => b.total - a.total)
  const place = (g: string, v: number) => rows.filter((r) => r.by[g] > v).length + 1
  const nameOf = (id: number) => teams.find((t) => t.rosterId === id)?.name ?? `Team ${id}`
  const tone = (rank: number) => (rank <= rows.length / 3 ? 'text-up' : rank > (2 * rows.length) / 3 ? 'text-down' : 'text-muted')
  return (
    <section data-long-term className="space-y-3">
      <p className="text-[12.5px] leading-relaxed text-muted">
        {rows.some((r) => r.t.rosterId === meRosterId) && <span className="font-semibold text-ink">You're {ordinal(rows.findIndex((r) => r.t.rosterId === meRosterId) + 1)} of {rows.length} long-term. </span>}
        This is what every roster is worth for the years ahead, draft picks included. <span className="hidden lg:inline">The small numbers are ranks in the league.</span>
        <span className="lg:hidden">Tap a team to see each position.</span>
      </p>
      <div className="overflow-hidden rounded-2xl bg-panel">
        <div className={`${GRID} border-b border-line px-3 py-2.5 text-[12px] font-semibold text-muted sm:px-4`}>
          <span>#</span>
          <span>Team</span>
          {GROUPS.map((g) => <span key={g} className="hidden text-right lg:block">{g}</span>)}
          <span className="text-right">Total</span>
        </div>
        {rows.map(({ t, assets, by, total }, i) => (
          <div key={t.rosterId} className={`border-b border-line last:border-b-0 ${t.rosterId === meRosterId ? 'bg-brand/[0.06]' : ''}`}>
            <button type="button" aria-expanded={open === t.rosterId} onClick={() => setOpen(open === t.rosterId ? null : t.rosterId)} className={`${GRID} w-full px-3 py-3 text-left transition hover:bg-panel-2 sm:px-4`}>
              <span className="tabular text-[15px] font-bold">{i + 1}</span>
              <span className="flex min-w-0 items-center gap-2.5">
                <TeamAvatar url={t.avatarUrl} name={t.name} size={32} />
                <span className="min-w-0 break-words text-[14px] font-semibold">
                  {t.name} {t.rosterId === meRosterId && <span className="rounded bg-brand/20 px-1.5 text-[10px] font-bold text-brand">YOU</span>}
                </span>
              </span>
              {GROUPS.map((g) => (
                <span key={g} className="tabular hidden text-right text-[13px] lg:block">
                  {n(by[g])} <span className={`block text-[11px] ${tone(place(g, by[g]))}`}>#{place(g, by[g])}</span>
                </span>
              ))}
              <span className="tabular text-right text-[14px] font-semibold">{n(total)}</span>
            </button>
            {open === t.rosterId && (
              <div className="space-y-3 border-t border-line/60 px-3 py-3 sm:px-4">
                <div className="grid grid-cols-5 gap-1.5 lg:hidden">
                  {GROUPS.map((g) => (
                    <div key={g} className="rounded-lg bg-panel-2 px-1 py-1.5 text-center">
                      <div className="text-[11px] text-muted">{g}</div>
                      <div className="tabular text-[12.5px] font-semibold">{n(by[g])}</div>
                      <div className={`tabular text-[11px] ${tone(place(g, by[g]))}`}>#{place(g, by[g])}</div>
                    </div>
                  ))}
                </div>
                <div>
                  <h4 className="text-[12px] font-semibold text-muted">Worth the most</h4>
                  <div className="gap-x-8 sm:columns-2">
                    {assets.slice(0, 12).filter((id) => data.worth(id) > 0).map((id) => (
                      <div key={id} className="break-inside-avoid"><Asset id={id} players={players} nameOf={nameOf} owner={t.rosterId} value={data.worth(id)} /></div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
      <Credit day={data.day} />
    </section>
  )
}

/** Players by long-term value: the Players list's other order in a dynasty league. */
export function LongTermPlayers({ data, players, ownerOf, meRosterId, passes, onOpen }: {
  data: LongTerm
  players: Map<string, Player>
  ownerOf: Map<string, Team>
  meRosterId: number
  passes: (id: string) => boolean
  onOpen: (id: string) => void
}) {
  // The first screenful shows at once; the rest is drawn in the background.
  const whole = useDeferredValue(true, false)
  const rows = data.players.filter(passes)
  if (!rows.length) return <div className="rounded-2xl bg-panel px-5 py-10 text-center text-[13px] text-muted">No players match. Try a different filter.</div>
  return (
    <div data-long-term className="space-y-3">
      <Credit day={data.day} />
      <div className="overflow-hidden rounded-2xl bg-panel">
        <div className="flex justify-between border-b border-line px-3 py-2.5 text-[12px] font-semibold text-muted sm:px-4">
          <span># Player</span>
          <span>Long-term value</span>
        </div>
        {(whole ? rows : rows.slice(0, 20)).map((id) => {
          const p = players.get(id)
          const owner = ownerOf.get(id)
          const r = data.rank(id)!
          return (
            <button key={id} type="button" onClick={() => onOpen(id)} className="flex w-full items-center gap-3 border-b border-line/60 px-3 py-2.5 text-left transition last:border-b-0 hover:bg-panel-2 sm:px-4">
              <span className="tabular w-7 shrink-0 text-[13px] text-muted">{r.overall}</span>
              <PlayerAvatar id={id} pos={p?.pos ?? '?'} size={32} />
              <span className="min-w-0 flex-1">
                <span className="block break-words text-[14px] font-semibold">{shortName(p, id)}<InjuryTag player={p} /></span>
                <Dots className="text-[11.5px] text-muted">
                  <span><PosText pos={p?.pos ?? '?'} />{r.pos}</span>
                  {p?.team ?? 'FA'}
                  {owner ? <span className={owner.rosterId === meRosterId ? 'font-semibold text-brand' : ''}>{owner.rosterId === meRosterId ? 'You' : owner.name}</span> : <span className="font-semibold text-up">Free agent</span>}
                </Dots>
              </span>
              <span className="tabular shrink-0 text-[14px] font-semibold">{n(data.worth(id))}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** On a player's card: what he's worth, and where that puts him. */
export function LongTermLine({ id, pos }: { id: string; pos: string }) {
  const { data } = useLongTerm()
  if (!data) return null
  const r = data.rank(id)
  return (
    <div className="flex items-baseline justify-between gap-4 text-[13px]">
      <span className="text-muted">{r ? <Dots>{`${pos}${r.pos}`}{`${r.overall} overall`}</Dots> : "Not rated, so he has no trade value"}</span>
      <span className="tabular text-[16px] font-semibold">{n(data.worth(id))}</span>
    </div>
  )
}
