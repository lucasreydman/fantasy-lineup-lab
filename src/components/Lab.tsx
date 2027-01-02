import { Arrow, Picker } from './Picker'
import { teamChoice } from './teamChoice'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { lazerGap, useLazer, withOpponents } from '../lib/lazer'
import { irEligible, rosterLimit, starterSlots } from '../lib/lineup'
import { tradesClosed } from '../lib/labWords'
import type { LiveWeek } from '../lib/live'
import { makeScorer, weekLock, withLive, type ProjectionMode } from '../lib/scoring'
import { LAST_NFL_WEEK, playoffWeeks } from '../lib/season'
import { getProjectionsFor, preloadProjections } from '../lib/sleeper'
import { emptyPlan, evaluateTeam, type EvalContext, type TeamEnv, type TeamPlan } from '../lib/trade'
import type { League, Player, PlayerProjections, Team } from '../lib/types'
import { freeAgentShortlist, positionLimit } from '../lib/waivers'
import { HorizonPicker, Impact, type Horizon } from './Impact'
import { useAbsences, useOdds, withOdds } from '../lib/useProjections'
import { playerFlags, type Flag } from '../lib/flags'
import { DropDock } from './DropDock'
import { opponentLabel } from './PlayerRow'
import { PlayerSheet } from './PlayerSheet'
import { CompareSwitch } from './Compare'
import { NoNumbers, PlainRoster } from './NoNumbers'
import { ProjectionNote } from './ProjectionNote'
import { TradeAlerts } from './TradeAlerts'
import { useArrived } from '../lib/arrive'
import { Loader } from './Loader'
import { FA, IR, TeamPanel, type MoveKey } from './TeamPanel'
import { TradeBar } from './TradeBar'
import { Dots, TeamAvatar } from './ui'
import { keepWorth, readPickId } from '../lib/dynasty'
import { useLongTerm } from '../lib/useLongTerm'
import { LongTermTrade } from './LongTerm'

export interface LabState {
  me: number
  partner: number
  send: string[]
  receive: string[]
  horizon: Horizon
}

interface Props {
  league: League
  teams: Team[]
  players: Map<string, Player>
  currentWeek: number
  initial: LabState
  mode: ProjectionMode
  onStateChange: (s: LabState) => void
  /** The week in progress: game states and stat lines so far. */
  live?: LiveWeek | null
  /** Changes when the slow feeds (projections, lines) should be fetched again. */
  refresh?: number
}

type Moves = Omit<TeamPlan, 'incoming' | 'outgoing'>

const owns = (t: Team, id: string) => t.active.includes(id) || t.reserve.includes(id) || t.taxi.includes(id)
const isPick = (id: string) => !!readPickId(id)
const allPlayers = (t: Team) => [...t.active, ...t.reserve, ...t.taxi]
const toggle = (list: string[], id: string, on: boolean) =>
  on ? (list.includes(id) ? list : [...list, id]) : list.filter((x) => x !== id)
const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i)

export function Lab({ league, teams, players, currentWeek, initial, mode, onStateChange, live, refresh = 0 }: Props) {
  const [meId, setMeId] = useState(initial.me)
  const [partnerId, setPartnerId] = useState(initial.partner)
  const future = useLongTerm()
  // Players, and in a dynasty league draft picks. Only the players land on a roster.
  const [send, setSend] = useState(initial.send)
  const [receive, setReceive] = useState(initial.receive)
  // An old link can start in a week already played: today's rosters say nothing about those.
  const sentPlayers = useMemo(() => send.filter((id) => !isPick(id)), [send])
  const gotPlayers = useMemo(() => receive.filter((id) => !isPick(id)), [receive])
  const [horizon, setHorizon] = useState(() => {
    const start = Math.max(currentWeek, initial.horizon.start)
    return { start, end: Math.max(start, initial.horizon.end) }
  })
  const [viewWeek, setViewWeek] = useState(horizon.start)
  const [moves, setMoves] = useState<Record<number, Moves>>({})
  const [fetched, setProjections] = useState<Map<string, PlayerProjections>>(new Map())
  /** Everyone's weeks still to play, as every other tab has them: a backup's points depend on teammates nobody here has. */
  const [everyone, setEveryone] = useState<Map<string, PlayerProjections> | null>(null)
  const { lazer, settled, retry } = useLazer(refresh)
  const odds = useOdds(players, refresh)
  const lab = mode === 'lab'
  const gap = useMemo(
    () => (lab && settled ? lazerGap(lazer, league.season, range(currentWeek, Math.max(currentWeek, playoffWeeks(league.settings).end))) : null),
    [lab, settled, lazer, league, currentWeek],
  )
  /** The numbers picked are in. Until then nothing is counted or shown with Sleeper's in their place. */
  const ready = !lab || (!!lazer && !gap)
  const [freeAgents, setFreeAgents] = useState<string[] | null>(null)

  const me = teams.find((t) => t.rosterId === meId) ?? teams[0]
  const partner = teams.find((t) => t.rosterId === partnerId) ?? teams.find((t) => t.rosterId !== me.rosterId)!

  // Trade pieces must belong to the side sending them. A shared link can be stale (the
  // player has since been traded or dropped), and a piece the sender doesn't own would
  // otherwise land on a roster twice.
  useEffect(() => {
    // Who holds a pick isn't known until the values are in; in other leagues there are none.
    const has = (t: Team) => (id: string) => (isPick(id) ? !future.settled || !!future.data?.picks.get(t.rosterId)?.includes(id) : owns(t, id))
    setSend((s) => (s.every(has(me)) ? s : s.filter(has(me))))
    setReceive((r) => (r.every(has(partner)) ? r : r.filter(has(partner))))
  }, [me, partner, future])

  useEffect(() => {
    onStateChange({ me: me.rosterId, partner: partner.rosterId, send, receive, horizon })
  }, [me.rosterId, partner.rosterId, send, receive, horizon, onStateChange])

  /** Resolves to the ones that are loaded now. */
  const fetchProjections = async (ids: string[]) => {
    const need = ids.filter((id) => !fetched.has(id))
    if (!need.length) return ids
    const got = await getProjectionsFor(need, league.season)
    setProjections((prev) => new Map([...prev, ...got]))
    return ids.filter((id) => fetched.has(id) || got.has(id))
  }

  // Both rosters' projections, or no lineups at all: a player who couldn't be loaded would
  // count as 0 and move every number on the page.
  const [attempt, setAttempt] = useState(0)
  const wanted = useMemo(() => ({ ids: [...allPlayers(me), ...allPlayers(partner)], attempt }), [me, partner, attempt])
  const [tried, setTried] = useState<typeof wanted | null>(null)
  const missing = wanted.ids.filter((id) => !fetched.has(id)).length
  useEffect(() => {
    let live = true
    fetchProjections(wanted.ids).then(() => live && setTried(wanted))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, league.season])

  useEffect(() => {
    let on = true
    // Without it the page runs on what it asked for itself.
    preloadProjections(league, currentWeek).then((all) => on && setEveryone(all), () => undefined)
    return () => {
      on = false
    }
  }, [league, currentWeek, refresh])

  const known = useRef<string[]>([])
  useEffect(() => {
    known.current = [...new Set([...fetched.keys(), ...wanted.ids])]
  }, [fetched, wanted])
  // The slow beat: projections for later weeks move with the news, so fetch everyone on screen again.
  useEffect(() => {
    if (!refresh) return
    let on = true
    // A free agent scan that came back empty (the request failed) is tried again.
    setFreeAgents((cur) => (cur?.length ? cur : null))
    getProjectionsFor(known.current, league.season).then((got) => on && setProjections((cur) => new Map([...cur, ...got])))
    return () => {
      on = false
    }
  }, [refresh, league.season])

  useEffect(() => {
    if (viewWeek < horizon.start || viewWeek > horizon.end) setViewWeek(horizon.start)
  }, [horizon, viewWeek])

  const liveNow = live && live.week === currentWeek && live.season === league.season ? live : null
  // The per-player feed has no line both for a bye and for a player it doesn't project
  // (hurt, usually). This week's slate settles which: if his team has a game, it's no bye.
  const slateKey = liveNow ? [...liveNow.games.entries()].map(([team, g]) => `${team}:${g.home}`).sort().join() : ''
  const sleepers = useMemo(() => {
    const all = everyone ? new Map(everyone) : fetched
    if (everyone) {
      // A week the shared copy covers is its word alone: no line there means he isn't expected to play.
      const last = Math.max(currentWeek, playoffWeeks(league.settings).end)
      for (const [id, byWeek] of fetched)
        all.set(id, { ...Object.fromEntries(Object.entries(byWeek).filter(([w]) => Number(w) < currentWeek || Number(w) > last)), ...everyone.get(id) })
    }
    if (!slateKey) return all
    const homeOf = new Map(slateKey.split(',').map((x) => x.split(':') as [string, string]))
    let out: Map<string, PlayerProjections> | null = null
    for (const [id, byWeek] of all) {
      if (byWeek[currentWeek] !== null) continue
      const team = players.get(id)?.team ?? (players.get(id)?.pos === 'DEF' ? id : null)
      const home = team ? homeOf.get(team) : undefined
      if (!team || !home) continue
      const opponent = home === team ? ([...homeOf].find(([t, h]) => h === home && t !== team)?.[0] ?? null) : home
      out ??= new Map(all)
      out.set(id, { ...byWeek, [currentWeek]: { stats: {}, opponent, away: home !== team } })
    }
    return out ?? all
  }, [fetched, everyone, slateKey, players, currentWeek, league.settings])

  const projections = useMemo(() => (lab && lazer ? withOpponents(sleepers, lazer, range(currentWeek, LAST_NFL_WEEK)) : sleepers), [sleepers, lab, lazer, currentWeek])

  // Scored again only when its inputs change; the live week is a thin layer on top.
  const base = useMemo(
    // Before LAZER's numbers are in, `ready` keeps these off the screen.
    () => makeScorer(projections, league.scoring_settings, { lazer, players, odds, lab: lab && !!lazer }),
    [projections, league.scoring_settings, lab, lazer, odds, players],
  )
  const absences = useAbsences(league.season, currentWeek, refresh)
  const scorer = useMemo(
    () => withOdds(withLive(base, liveNow, players, league.scoring_settings), lab, players, currentWeek, absences, liveNow),
    [base, lab, liveNow, players, league.scoring_settings, currentWeek, absences],
  )
  const bestBall = league.settings.best_ball === 1

  const view: EvalContext = useMemo(
    () => ({
      slots: starterSlots(league.roster_positions),
      limit: rosterLimit(league.roster_positions),
      weeks: range(horizon.start, horizon.end),
      points: scorer.points,
      positionsOf: (id) => players.get(id)?.positions ?? [],
      noTeam: (id) => players.get(id)?.team === null,
      keep: future.data ? keepWorth(future.data.snap, league.roster_positions) : undefined,
    }),
    [league.roster_positions, horizon, scorer, players, future.data],
  )
  // Rest of season = through the league's last playoff week (from its settings).
  const playoffs = useMemo(() => playoffWeeks(league.settings), [league.settings])
  // Automatic drops, IR moves and pickups are judged on the rest of the season,
  // whatever window is on screen.
  const decide: EvalContext = useMemo(
    () => ({ ...view, weeks: range(currentWeek, Math.max(currentWeek, playoffs.end)) }),
    [view, currentWeek, playoffs.end],
  )

  const irSlots = Number(league.settings.reserve_slots ?? 0)
  const isIrEligible = useMemo(
    () => (id: string) => irEligible(players.get(id)?.injury, league.settings),
    [players, league.settings],
  )
  const movesOf = (rosterId: number): Moves => ({ ...emptyPlan(), ...moves[rosterId] })
  const posOf = (id: string) => players.get(id)?.pos ?? '?'

  // This week each team is locked where its manager had it: a player whose game has kicked
  // off keeps his slot and his points on the team that started him, and can't be started
  // by the team trading for him.
  const env = (pool: string[] | null, team: Team): TeamEnv => {
    const lock = weekLock(scorer, team, bestBall)
    return { view: { ...view, lock }, decide: { ...decide, lock }, irSlots, irEligible: isIrEligible, pool, posOf, positionLimit: positionLimit(league.settings) }
  }

  // You first, then your partner from whatever free agents you didn't take.
  const meEval = useMemo(
    () =>
      evaluateTeam(
        me,
        { ...movesOf(me.rosterId), incoming: gotPlayers, outgoing: sentPlayers },
        env(freeAgents?.filter((id) => !movesOf(partner.rosterId).adds.includes(id)) ?? null, me),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [me, partner.rosterId, gotPlayers, sentPlayers, moves, view, decide, freeAgents, isIrEligible],
  )
  const partnerEval = useMemo(() => {
    const taken = new Set([...meEval.adds, ...meEval.autoAdds])
    return evaluateTeam(
      partner,
      { ...movesOf(partner.rosterId), incoming: sentPlayers, outgoing: gotPlayers },
      env(freeAgents?.filter((id) => !taken.has(id)) ?? null, partner),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partner, gotPlayers, sentPlayers, moves, view, decide, freeAgents, meEval, isIrEligible])

  // The waiver wire is only scanned once a roster actually has room.
  const needWire = missing === 0 && (meEval.scanning || partnerEval.scanning)
  const [wireTry, setWireTry] = useState(0)
  useEffect(() => {
    if (!needWire || freeAgents) return
    let live = true
    let timer = 0
    const rostered = new Set(teams.flatMap(allPlayers))
    freeAgentShortlist(league.season, currentWeek, rostered, players, view.slots, league.scoring_settings, 8)
      .then(async (ids) => {
        const loaded = await fetchProjections(ids)
        // Some didn't load: one more go at all of them, then make do with the rest.
        if (loaded.length < ids.length && (!loaded.length || !wireTry)) throw new Error('waiver projections missing')
        if (live) setFreeAgents(loaded)
      })
      // Still scanning, as the panel says, until the wire can be read.
      .catch(() => {
        if (live) timer = window.setTimeout(() => setWireTry((n) => n + 1), 15_000)
      })
    return () => {
      live = false
      window.clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needWire, freeAgents, teams, league.season, players, wireTry])

  const horizonPoints = (id: string) => view.weeks.reduce((s, w) => s + scorer.points(id, w), 0)
  const pickerPoints = useCallback(
    (id: string) => (ready && projections.has(id) ? view.weeks.reduce((s, w) => s + scorer.points(id, w), 0) : null),
    [ready, projections, view.weeks, scorer],
  )

  // Injury / status / news flags, judged on the rest of the season like the roster moves.
  const flagsFor = useMemo(() => {
    const cache = new Map<string, Flag[]>()
    return (id: string) => {
      let f = cache.get(id)
      if (!f) {
        f = playerFlags(players.get(id), { currentWeek, rosWeeks: decide.weeks, points: base.points, proj: projections.get(id) })
        cache.set(id, f)
      }
      return f
    }
  }, [players, currentWeek, decide.weeks, base, projections])
  const [card, setCard] = useState<string | null>(null)
  const closeCard = useCallback(() => setCard(null), [])
  // Automatic moves you'd make without the trade aren't something it brings you.
  const { adds: addsAnyway, activations: offIrAnyway } = meEval.beforeMoves
  const incoming = [
    ...gotPlayers.map((id) => ({ id, via: 'trade' as const })),
    ...[...meEval.adds, ...meEval.autoAdds.filter((id) => !addsAnyway.includes(id))].map((id) => ({ id, via: 'pickup' as const })),
    ...[...meEval.activations, ...meEval.autoActivations.filter((id) => !offIrAnyway.includes(id))].map((id) => ({ id, via: 'ir' as const })),
  ]

  const setMove = (rosterId: number, key: MoveKey, id: string, on: boolean) =>
    setMoves((m) => {
      const cur = { ...emptyPlan(), ...m[rosterId] }
      const next: Moves = { ...cur, [key]: toggle(cur[key], id, on) }
      // Keeping or declining something overrides an earlier opposite choice.
      if (key === 'keeps' && on) next.drops = toggle(next.drops, id, false)
      if (key === 'drops' && on) next.keeps = toggle(next.keeps, id, false)
      return { ...m, [rosterId]: next }
    })

  const resetTrade = () => {
    setSend([])
    setReceive([])
    setMoves({})
  }

  // Reset button: everything back to how Sleeper has it, with a few seconds to undo.
  const dirty =
    send.length > 0 || receive.length > 0 || Object.values(moves).some((m) => Object.values(m).some((list) => list.length > 0))
  const [undo, setUndo] = useState<{ send: string[]; receive: string[]; moves: Record<number, Moves> } | null>(null)
  const resetAll = () => {
    setUndo({ send, receive, moves })
    resetTrade()
  }
  useEffect(() => {
    if (!undo) return
    const t = window.setTimeout(() => setUndo(null), 6000)
    return () => window.clearTimeout(t)
  }, [undo])
  useEffect(() => {
    // New changes after a reset: restoring the old state would now overwrite them.
    if (dirty) setUndo(null)
  }, [dirty])

  /** Something was dropped on `side`'s panel: a rostered player, a waiver pickup, or an IR player. */
  const placeOn = (side: 'me' | 'partner', data: string) => {
    const target = side === 'me' ? me : partner
    const other = side === 'me' ? partner : me
    if (data.startsWith(FA)) {
      const id = data.slice(FA.length)
      setMove(other.rosterId, 'adds', id, false)
      setMove(target.rosterId, 'adds', id, true)
      setMove(target.rosterId, 'declined', id, false)
      return
    }
    const id = data.startsWith(IR) ? data.slice(IR.length) : data
    if (data.startsWith(IR) && owns(target, id)) {
      setMove(target.rosterId, 'activations', id, true)
      return
    }
    if (owns(me, id)) setSend((s) => toggle(s, id, side === 'partner'))
    else if (owns(partner, id)) setReceive((r) => toggle(r, id, side === 'me'))
  }
  const moveAcross = (id: string) => {
    if (owns(me, id)) setSend((s) => toggle(s, id, !s.includes(id)))
    else if (owns(partner, id)) setReceive((r) => toggle(r, id, !r.includes(id)))
  }

  const arrived = useArrived(ready && missing === 0)
  const closed = tradesClosed(league, currentWeek)
  const weekIdx = view.weeks.indexOf(viewWeek)

  const panelFor = (team: Team, side: 'me' | 'partner') => ({
    side,
    week: viewWeek,
    players,
    projections,
    points: scorer.points,
    detail: scorer.detail,
    card: scorer.card,
    liveOf: (id: string) => (viewWeek === scorer.liveWeek ? scorer.live(id) : null),
    horizonPoints,
    showHorizon: view.weeks.length > 1,
    irEligible: isIrEligible,
    irRoom: Math.max(0, irSlots - (side === 'me' ? meEval : partnerEval).irAfter.length),
    flagsFor,
    onReceive: (data: string) => placeOn(side, data),
    onMoveAcross: moveAcross,
    onMove: (key: MoveKey, id: string, on: boolean) => setMove(team.rosterId, key, id, on),
  })

  return (
    <div className="space-y-4">
      {closed && (
        <p className="rounded-xl bg-warn/8 px-4 py-2.5 text-[12.5px] text-muted ring-1 ring-warn/35">
          <span className="font-semibold text-warn">{closed}</span> Anything you build here is only a what-if.
        </p>
      )}
      <h2 className="sr-only">Trade lab</h2>
      <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr]">
        <TeamSelect
          label="Your team"
          teams={teams}
          value={me.rosterId}
          exclude={partner.rosterId}
          onChange={(id) => {
            setMeId(id)
            resetTrade()
          }}
        />
        <div className="hidden self-center text-center text-[12px] font-semibold tracking-widest text-faint md:block">VS</div>
        <TeamSelect
          label="Trade partner"
          teams={teams}
          value={partner.rosterId}
          exclude={me.rosterId}
          onChange={(id) => {
            setPartnerId(id)
            resetTrade()
          }}
        />
      </div>

      <TradeBar
        hint={!gap}
        myName={me.name}
        partnerName={partner.name}
        myPool={allPlayers(me)}
        partnerPool={allPlayers(partner)}
        myPicks={future.data?.picks.get(me.rosterId)}
        partnerPicks={future.data?.picks.get(partner.rosterId)}
        worth={future.data?.worth}
        nameOf={(id) => teams.find((t) => t.rosterId === id)?.name ?? `Team ${id}`}
        me={me.rosterId}
        partner={partner.rosterId}
        send={send}
        receive={receive}
        players={players}
        onSend={(id, add) => setSend((s) => toggle(s, id, add))}
        onReceive={(id, add) => setReceive((r) => toggle(r, id, add))}
        dirty={dirty}
        onReset={resetAll}
        flagsFor={flagsFor}
        onOpen={setCard}
        points={pickerPoints}
        span={horizon.start === horizon.end ? `Week ${horizon.start}` : `Weeks ${horizon.start}–${horizon.end}`}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <HorizonPicker
          current={currentWeek}
          lastWeek={LAST_NFL_WEEK}
          playoffs={playoffs}
          value={horizon}
          onChange={setHorizon}
        />
        <ProjectionNote mode={mode} replay={league.replay} />
      </div>

      {gap ? (
        <>
          <NoNumbers gap={gap} without="A trade can't be judged without projections. Both rosters are below." retry={retry} />
          <div className="grid items-start gap-4 md:grid-cols-2">
            {[me, partner].map((t) => (
              <PlainRoster key={t.rosterId} league={league} team={t} players={players} live={live} />
            ))}
          </div>
        </>
      ) : missing > 0 && tried === wanted ? (
        <div className="rounded-2xl bg-panel px-5 py-8 text-center ring-1 ring-transparent">
          <p className="text-[13px] text-down">
            Couldn't load every player's projection, so there are no lineups to show.
          </p>
          <button
            type="button"
            onClick={() => setAttempt((a) => a + 1)}
            className="mt-3 rounded-full bg-panel-3 px-4 py-2 text-[13px] font-semibold hover:bg-line"
          >
            Try again
          </button>
        </div>
      ) : !arrived ? (
        <Loader
          id="trade"
          done={ready && missing === 0}
          bones={5}
          steps={[{ says: ['Reading both rosters…', "Projecting every player's week…", 'Setting both best lineups…'], done: 1 - missing / wanted.ids.length }, { says: ["Waiting for LAZER's projections…"], done: ready }]}
        />
      ) : (
        <>
          <Impact
            me={{ name: me.name, avatarUrl: me.avatarUrl, ev: meEval }}
            partner={{ name: partner.name, avatarUrl: partner.avatarUrl, ev: partnerEval }}
            week={viewWeek}
            onWeek={setViewWeek}
            hasTrade={sentPlayers.length + gotPlayers.length > 0}
            players={players}
            dynasty={future.dynasty}
          />

          <LongTermTrade me={me} partner={partner} send={send} receive={receive} players={players} nameOf={(id) => teams.find((t) => t.rosterId === id)?.name ?? `Team ${id}`} />

          <TradeAlerts incoming={incoming} players={players} flagsFor={flagsFor} onOpen={setCard} />

          <div className="flex items-center justify-between pt-2">
            <h3 className="min-w-0 text-[16px]">
              <Dots>{`Lineups after trade · Week ${viewWeek}`}</Dots>
            </h3>
            {view.weeks.length > 1 && (
              <div className="flex shrink-0 items-center gap-1">
                <WeekArrow dir={-1} disabled={weekIdx <= 0} onClick={() => setViewWeek(view.weeks[weekIdx - 1])} />
                <WeekArrow dir={1} disabled={weekIdx >= view.weeks.length - 1} onClick={() => setViewWeek(view.weeks[weekIdx + 1])} />
              </div>
            )}
          </div>

          <CompareSwitch lab={lab} className="rounded-xl bg-panel px-4" />
          <div className="grid items-start gap-4 xl:grid-cols-2">
            <TeamPanel {...panelFor(me, 'me')} label="You" team={me} otherTeamName={partner.name} ev={meEval} />
            <TeamPanel {...panelFor(partner, 'partner')} label="Trade partner" team={partner} otherTeamName={me.name} ev={partnerEval} />
          </div>
        </>
      )}

      <DropDock me={me} partner={partner} />
      {card && ready && (
        <PlayerSheet
          id={card}
          player={players.get(card)}
          flags={flagsFor(card)}
          week={viewWeek}
          opponent={opponentLabel(projections.get(card), viewWeek)}
          points={scorer.points(card, viewWeek)}
          blend={scorer.detail(card, viewWeek)}
          card={scorer.card?.(card, viewWeek)}
          live={viewWeek === scorer.liveWeek ? scorer.live(card) : null}
          onClose={closeCard}
        />
      )}
      {undo && (
        <div className="pop-in fixed inset-x-0 bottom-[calc(var(--bar-h)+0.75rem+var(--picked-h,0px))] sm:bottom-[calc(1rem+var(--picked-h,0px))] z-40 flex justify-center px-4" role="status">
          <div className="flex items-center gap-3 rounded-full bg-panel-3 py-2 pr-2 pl-4 text-[13px] shadow-2xl ring-1 ring-line">
            Everything reset
            <button
              type="button"
              onClick={() => {
                setSend(undo.send)
                setReceive(undo.receive)
                setMoves(undo.moves)
                setUndo(null)
              }}
              className="rounded-full bg-brand px-3 py-1.5 text-[12px] font-semibold text-bg transition hover:brightness-110 active:scale-95"
            >
              Undo
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function TeamSelect({
  label, teams, value, exclude, onChange,
}: { label: string; teams: Team[]; value: number; exclude: number; onChange: (id: number) => void }) {
  const t = teams.find((x) => x.rosterId === value)!
  return (
    <div className="relative flex cursor-pointer items-center gap-3 rounded-2xl bg-panel px-4 py-3 ring-1 ring-transparent transition hover:ring-faint">
      <TeamAvatar url={t.avatarUrl} name={t.name} />
      <div className="min-w-0 flex-1">
        <div className="text-[12px] font-semibold text-muted">{label}</div>
        <div className="break-words text-[15px] font-semibold">{t.name}</div>
        {t.ownerName !== t.name && <div className="break-words text-[11.5px] text-faint">@{t.ownerName}</div>}
      </div>
      <Arrow className="text-muted" />
      <Picker
        label={label}
        className="absolute inset-0 rounded-2xl"
        value={value}
        onChange={onChange}
        choices={teams.filter((x) => x.rosterId !== exclude).map((x) => teamChoice(x))}
      >
        {null}
      </Picker>
    </div>
  )
}

function WeekArrow({ dir, disabled, onClick }: { dir: 1 | -1; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={dir < 0 ? 'Previous week' : 'Next week'}
      className="flex h-8 w-8 items-center justify-center rounded-full bg-panel text-muted ring-1 ring-transparent transition hover:text-ink disabled:opacity-30"
    >
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d={dir < 0 ? 'M7.5 2.5L4 6l3.5 3.5' : 'M4.5 2.5L8 6l-3.5 3.5'} />
      </svg>
    </button>
  )
}
