# Lineup Lab

See a Sleeper trade in your actual lineup. Pick your league and a trade partner, drag players between the two rosters (or add them in the trade bar), and both starting lineups re-optimize for every week in the window you choose: who gets elevated off the bench, who gets cut or stashed on IR, who gets picked up, and what the trade does to projected points this week, over the next 3, or rest of season.

Live: https://fantasy-lineup-lab.vercel.app · installable as an app (PWA) on iPhone, Android and desktop.

## Run

```
npm install
npm run dev      # app + /api functions on one dev server
npm test         # lineup solver, trade evaluation, roster automation, projections, live scoring and locks, pickups, rankings, trade grades, server feeds, demo league
npm run build
```

Deploys to Vercel as-is (pushes to `main` deploy automatically): `api/*.ts` are Vercel functions, everything else is a static Vite app with a service worker.

## How it works

- **Data**: Sleeper's public API (CORS-open, no backend): league, rosters, users, the player DB (trimmed and cached for a day), and weekly projections for every week of the season. Leagues that start individual defenders get theirs too.
- **Demo league** (`src/lib/demo.ts`): made on the device, no Sleeper account or league needed. Ten invented teams draft real players by ADP; their records and bracket come from what those players really scored, on a schedule that keeps your team in the race. It comes with three trades to grade, a starter left on your bench and a healthy player in your IR slot. From Week 2 on, rosters stay the same all week. Before a new season has projections it is last season from Week 1.
- **Scoring**: projected stat lines are scored with the league's own `scoring_settings` (PPR, TE premium, custom bonuses).
- **Lineups** (`src/lib/lineup.ts`): the optimal lineup is a max-weight assignment of players to slots, solved exactly with the Hungarian algorithm, so overlapping flexes (W/R, W/T, SF) are handled. Byes count as 0. Bench reads QB, RB, WR, TE, K, DEF.
- **Roster moves** (`src/lib/trade.ts`): after a trade, both rosters are made legal automatically, judged on the **rest of the season** whatever window is on screen:
  - healthy but still on IR → activate now, first, so the slot he leaves can be used;
  - over the limit → stash IR-eligible players first (per the league's IR rules and free slots), then cut whoever costs the optimal lineups least, a player with no NFL team before anyone;
  - under the limit → fill each spot with the best pickup or IR activation, re-ranking after each pick.
  - on IR and coming back → activate once he may play. With a full roster that takes a cut, so he returns only when what he adds at his odds of playing beats what the cheapest cut costs from that week on; a 10% shot stays on IR.
  Before and after the trade are played out the same way, so a return you'd get anyway isn't credited to the trade, an open roster spot you could have filled anyway isn't either, and trading away a player on IR costs every week he'd have started. The moves already inside the "before" total are listed beside it.
  Every automatic move is tagged and reversible (Keep, Remove pickup, Keep on IR), and you can make your own (Drop, Move to IR, Add, Activate).
- **Pickups** (`src/lib/waivers.ts`): ranked by what each adds to the optimal lineups. Positionally aware by construction, plus hard caps (no third QB in a one-QB league, no third TE, no second K/DEF) and depth targets that favor the thinnest position. On My team, a better player at a full position is offered as a swap for the one it's best to lose there, judged over every week left (kickers and defenses only in keeper and dynasty leagues, where a QB is worth more than the weeks left). A kicker's or defense's edge over the one he replaces is shrunk to the share of such edges that has shown up (`EDGE_KEPT` in `src/lib/playerRanks.ts`: kickers 0.63 this week and 0.23 later, defenses all of it this week and 0.14 later).

## Links, and which team is yours

- **The address** carries the league, the tab, the trade and the projections, so a refresh or a shared link lands in the same place (`src/lib/links.ts`). Weeks already played are left out. A failed load leaves the address alone and offers Retry.
- **Your team** comes from your Sleeper username, or from your answer to "Which team is yours?", remembered per league on the device. A link never decides it: a trade sent to you opens with you on the left. A link's projections aren't saved over your own choice.
- **Start-up** without a league in the address opens the last league you had a team in. Switch goes back to the picker.
- **Back** closes an open player card or dialog first (`src/lib/backCloses.ts`), then returns to the previous tab.

## Live

The week in progress is live everywhere (`src/lib/live.ts`, layered onto the projections in `src/lib/scoring.ts`):

- **Before kickoff** a player is his projection. **During the game** he's the points he has plus his projection for the share of the game left (a defense leans from its projection to the scoreboard instead, since it starts with its shutout points and gives them back). **At the final whistle** he's what he scored, and a player who never got on the field is zero.
- **Locks** (`lineupAt` in `src/lib/lineup.ts`): once a player's game kicks off he's locked where his manager had him. A locked starter keeps his slot and his points on the team that started him, even if he's traded afterwards; a player who played from the bench can't be started; a player traded for after his game can't be started by his new team this week. Only the open slots are optimized, from players yet to play. Best-ball leagues have no locks, and their matchup is the best lineup on pace.
- **What follows from it**: My team shows the score so far, the pace, and a win chance that tightens as games finish. The trade lab values this week by what can still change. Rest-of-season player values count each player for the part of his own game still to come, against the same part of replacement; who starts and what replacement scores are still worked out on whole games, so the bar doesn't sink as the week's games finish. Season averages and trade history take a game in the moment it goes final. The power simulation takes points on the board as they stand, keeps a game in progress uncertain for the time it has left, and doesn't replay a week Sleeper has already scored.
- **How often**: scores and game clocks every 30 seconds while a game is on, waking at the next kickoff otherwise; rosters and the lineups set in Sleeper every minute during games and every five otherwise (Sleeper itself serves rosters up to five minutes behind); injury tags and practice reports every three minutes; projections, sportsbook lines and the NFL week every five. Polling stops while the tab is hidden and catches up the moment it's back.

## My team

The first tab (`src/components/MyTeam.tsx`, worked out in `src/lib/myTeam.ts`) opens with one list of what to do, in order (`src/lib/moves.ts`):

1. **Moves the roster needs**: a healthy player off IR, with the cut or IR stash that makes room for him. A swap that locks sooner and doesn't need the move goes above it.
2. **Who to start over whom**: the slot, the points it adds, and the first kickoff it has to beat, soonest first. Starters keep their slots unless a swap needs one moved.
3. **Who waits for news** (`src/lib/plan.ts`): a doubtful player whose replacement is on the bench and plays later gets one line, "Start Burrow; if he's out Saturday, McCarthy", with when to check (teams name who's inactive 90 minutes before kickoff). Its points are what waiting is worth over settling it now: his points if he plays at his odds of playing, the backup's the rest of the time. It rests on those odds, so it's marked "if you check" and left out of the projection and the list's total. Under a point there's no line, and the list never benches a player it says to wait on. The backup has to fit with everyone who has kicked off by then left where he is, and no two lines use the same player. If the best pickup would cut someone a line needs, whichever is worth more stands.
4. **The best pickup**, unless it's a toss-up. It goes where its lock puts it, after whatever makes its room or moves the players it's about. The rest stay under Waiver targets, which points back up to it.

The points at the top of the list are the lineup swaps' alone; a line that waits for news and the pickup carry their own.

Each step is legal once the ones above it are done, and following them all ends on the best lineup the roster can field. Nobody whose game has kicked off is moved; when the cut has, another one worth making now stands in, and whatever still has to wait is listed as "After this week's games" and counted from next week. Once every game of the week is final (`weekFinal` in `src/lib/myTeam.ts`; one postponed or missing from the scoreboard counts as unfinished), Sleeper stays on that week for a while, so the list and the league picker plan the next one: IR moves and the best pickup, with no lock and no start/sit swaps, and the lineup opens on that week. A team knocked out by the result gets no moves, going by the bracket or, until Sleeper posts it, the score. A gap under a point (three for kickers) is marked a toss-up, since the higher projection won only 51-54% of those in 2026; it still counts in the total. Best ball, a bye week and a finished season get no start/sit advice. In best ball, My team and Matchup say their projected total runs low: it adds up the likeliest lineup, while the power simulation counts whoever scores most. A player who only has to come off IR is already in the best lineup (which says so), the projection, "if both set their best" and the weeks to come.

**The league picker** shows that list's first move under every league where your team is still alive, with the number of moves, the points at stake and the first lock (`src/lib/leagueCheck.ts`). It's the same code on the same data as the tab, run on a background worker, four leagues at a time, and checked again when you come back to the picker after five minutes. If any part of a check fails the row says "Couldn't check your lineup", never "Nothing to do". Under it is this week's game as that league's Matchup tab has it (`gameFor`): the win chance and projected final before kickoff, the score and win chance during games, then the result. It comes from the same check, so it costs no extra requests, and it's as old as the time above the list. If a newer check fails, the last score stays with its own time. A league whose season hasn't kicked off gets no record, rank or first move, only "Not drafted yet" or "Season hasn't started".

Below the list on My team: this week's best lineup (of the slots a starter could fill, the latest kickoffs get the ones that take the most positions, so a late scratch is easier to cover; it's worth no points, so it's never a move in the list), the matchup and a win chance, where the roster ranks at each position, and the free agents that would actually add points to the lineup. Every player carries his grade and rest-of-season value from the player rankings, and on his own row his injury tag and anything else serious from his flags (not on an NFL team, nothing projected the rest of the season).

## Matchup and the playoffs

The Matchup tab (`src/components/Matchup.tsx`) is this week's game, live: both lineups as set in Sleeper, each starter's points so far (Sleeper's live scoring), his game clock, and a projected final, the points so far plus his projection for the part of his game still to play (`src/lib/liveMatchup.ts`). The win chance comes from how far the projections still in play typically miss, so it firms up as games finish. My team's tile shows the same figure from the same function (`gameFor`); where it differs, both add what the chance would be if both managers set their best lineup. The waiver weights use that best-lineup chance. It refreshes every minute while games are on, every five otherwise, whenever you come back to it and as each game ends; if a refresh fails the last numbers stay up and it says so. Once at most one player is left on either side, a line under the bar says what he needs. Every game in the league that week is one tap away.

Game clocks are the app's live week (`GET /api/live`, below). Points so far are Sleeper's own, from the week's matchup rows.

Once the playoffs start, everything reads Sleeper's own brackets (`src/lib/bracket.ts`): a team is in a playoff game, on a bye (with who it plays next), knocked out and playing for a place, in the consolation bracket, out, or finished (champion, runner-up, ...). That status shows on My team, the Matchup tab, and against every league in the league picker, which can be narrowed to the leagues where your team is still alive. Power rankings play out the rest of the real bracket, results so far standing and this week's points already on the board, and a team out of the title race is Eliminated or Missed playoffs, never Bubble; every team still in it shows its title chance, on a phone too.

The live numbers are as fresh as Sleeper's (`src/lib/useLiveWeek.ts`, shared by My team and Matchup):

- **Pairings and lineups** for the matchup come from the week's matchup rows, refreshed every minute while a game is on and every five otherwise, on coming back to the tab, as each game ends and again a minute later (Sleeper's rows trail the scoreboard).
- **Hurt mid-game.** For the starters in the game on screen, news since kickoff is read every two minutes. "Ruled out" or "won't return" ends his projection, "doubtful to return" keeps a fifth of what's left, "questionable to return" half, and "returned to the game" puts it all back. The player is tagged in the matchup.
- **Two-week rounds.** Where a playoff round spans two weeks, the matchup, the win chance and the power-rankings sim count both: the earlier week's points stand and the later week is projected. Sleeper lists no pairings for the second week, so the first week's carry over (`carryPairs`).
- **Seeds.** Seeds come from Sleeper's bracket: teams with a first-round bye on top, then standings. A tied playoff game goes to the better seed.
- **An injury tag is about this week.** Sleeper projects later weeks as if everyone's healthy, so weeks after the current one count a hurt player at his measured chance of playing and the share of his projection he scores when he does, by his status, his injury and how long he's been out (nflverse injury reports and snap counts 2019–26, bye weeks not counted as misses). Out for a first game: QB 0.21, others 0.35 play the next, times the injury's factor (concussion 1.34, groin/hip 1.36, shoulder 1.20, hamstring and knee 0.92, foot 0.72, ankle 0.71). Hurt during this week's game: concussion 0.46, hamstring 0.23, about 0.39 overall (QBs half). Doubtful plays 0.02. Out again after 2–3 misses 0.43, 4+ 0.36; on IR 0.10 a week. Back after 1–3 games out, a player scores about normal (0.95 the first game); after 4+, 0.75, 0.83, 0.93 of it over his first three; after playing hurt, 0.70 rising to 0.86 by the fourth; a concussion 0.9 for one game; a shoulder stays near 0.7–0.8 for four. His backup gets the measured share of what the starter would miss (QB 0.95, RB 0.46, TE 0.26, WR 0.18). A cut whose role hangs on a hurt teammate ahead of him is flagged to hold until that news is in. Lineups show a player who may sit at what he'd score if he plays, with his odds. The power-rankings simulation runs the same chain week by week. See `src/lib/availability.ts`.
- **Waiver targets are real moves.** Each one is played out on the whole roster with the trade lab's engine: a bench player whose tag the league's IR slots take (each league's own `reserve_allow_*` settings) goes into an open slot before anyone is cut, and a player in the IR slot comes back once he's worth more, at his odds, than the cheapest cut. Moves the roster needs anyway (a healthy player off IR, and the cut that takes) are in the list at the top of the page, apart from each target's own cuts. In keeper and dynasty leagues the card says the drops are judged on this season only. There, a team out of the title race is never told to cut anyone but a kicker or defense for a pickup: one that would, for a placement or consolation game, stays under Waiver targets, marked as losing him for good, and an activation that cuts someone says the same. The card lists those returns, and who stays on IR because he isn't worth the cut, and for each target who he'd start over each week, on both projections.
- **Waivers in the playoffs.** Waiver targets weigh each week by the chance the team is still playing then. This round counts in full, except a bye week, which counts for nothing. Each later round counts at the chance of winning every game before it. Free agents whose game has kicked off count for nothing this week. Out of the title race, only a placement game this week counts.

The live win chance was backtested on 2,503 real matchups (31 leagues, 2025 and 2026 Weeks 1–14) at five points from before kickoff to Monday night. A 75% favourite won 71–77% of the time at every point. Widening or narrowing the spread, and scaling projections by position, didn't help, so neither is done. (It was measured when the matchup still added a defense's points to its projection, and hasn't been re-run since that changed.)

## Before the season starts

Until Sleeper posts a season's projections, its feed lists every player with no opponent and no stats, which would read as everyone on bye with 0 points. So each week's feed is checked first (`feedReady` in `src/lib/season.ts`): at least 20 teams playing and 100 players with yards. The leanest 2026 week had 26 and 329.

- **Before kickoff** with no projections, every tab says so instead of giving lineups, ranks, odds or grades; My team still lists your roster (`src/components/NotStarted.tsx`).
- **Before the draft**, when no team can fill a lineup, My team, Matchup, Trade lab and Power rankings say the draft comes first. Player rankings work as soon as there are projections. A dynasty league waiting on its rookie draft keeps all its tabs.
- **During the season** a week that fails the check counts as a failed load: "Couldn't load", Try again, and numbers already on screen stay. The trade lab's player-by-player feed isn't checked. Nor are seasons before 2021, where Sleeper's archive has gaps, so their trades are still graded.

## When the season is over

A league is finished once Sleeper marks it complete, once its last playoff week has passed, or once Sleeper moves on to the next NFL season (`seasonOver` in `src/lib/season.ts`). From then on nothing is projected (`src/components/SeasonOver.tsx`): every tab but Trade history opens on where your team finished and who won, My team shows your lineups week by week as played, Matchup the final week's results, and Power rankings the final places. The trade lab and player rankings say there are no games left. Once the league has been renewed, a button above it all opens the new one, which is then the league the app starts on (looked up once, among your own leagues for the next season, and only for a finished league). Before a new season kicks off, the league picker also lists last season's leagues that haven't been renewed.

**Chopped leagues** (the lowest score each week is out) have no games or playoffs, so Power rankings rank strength alone. My team, Power rankings, Player rankings and the trade lab count only the teams still in. A team that's been chopped sees when it went out and its past lineups, and gets no lineup, waiver or trade advice.

## Player rankings

Every player ranked on points over replacement, sized to the league (`src/lib/playerRanks.ts`):

- **Starters.** Each week every team's slots are filled league-wide, best projections first: fixed slots, then each flex from the best players left. The count per position is that week's starters (a 10-team league with 2 RB, 2 WR and 2 flex starts about 26 RBs and 33 WRs; 12 teams start more).
- **Replacement** is the next man up at the position, averaged over the weeks. A player's value is his points above that in the games he plays, so a bye costs nothing extra. The edge is cut by how much of it has held up in results (`EDGE_KEPT`), except points already scored, which count in full.
- **Hurt players.** Per-game numbers are for the games he plays, whatever his odds of playing them; his total has the odds in it. "Projected back" names a week only if he's more likely than not to play it; otherwise the row gives his odds of being back by the last week.
- **Grades.** WR1 is the top `teams` receivers, WR2 the next `teams`, and so on.
- **Tiers** are natural breaks in value (Fisher-Jenks), capped at about a point a game wide at replacement level and wider at the top.

Rank on the rest of the season, per game, or this week; filter by position, free agents or your roster; view as a list or a tier board. Starters, replacement and how the value works are behind "What's Value?".

## Power rankings

The Power rankings tab ranks every team in the league for the rest of the season (`src/lib/power.ts`). Each team's season is played out 10,000 times in one run on a background worker, only while the tab is on screen and only again when its inputs change. That puts a 25% title chance within about half a point (standard error 0.4, measured). A run stops after 8 seconds, so a slow device, or a long season ahead, settles for fewer (at least 1,000: about 1.4 points); the page shows how many. It always uses Lineup Lab projections, whichever the toggle on the other tabs says, and doesn't pass a hurt starter's share on to his backup as the trade lab does:

- **Availability**: this week's projections already carry each player's odds of playing, so nothing more is taken off them. Every later week each player is in or out. A starter who played this week plays next week 91–95% of the time and six weeks out 79–87%, so injuries hit, and persist, at those rates by position.
- **Lineups**: the manager starts the best projected lineup from who's available, with the second-best free agent at each position on hand as a streamer. Best-ball leagues take the best lineup after the fact and get no streamer.
- **Scores**: each starter's result is drawn around his projection, scaled by how the position's projections have actually landed (0.94–0.97 at the skill positions), with the position's real spread (wider the bigger the projection).
- **Odds**: the record so far, the remaining schedule, the weekly median game where the league plays one, and the bracket give playoff and title odds and a projected record. Once the playoffs start, title odds come from Sleeper's actual bracket instead, and the tab says its win chances are simulated: they draw injuries at random and start best lineups, so this week's can differ from Matchup's.
- **Tiers**: Favorite, Contender, Bubble, Longshot by strength; a team with no path to the playoffs, or knocked out of them, is Eliminated, and one that never got there reads Missed playoffs. In the playoffs the teams still alive are graded on their title odds.

Points per week is the average simulated score, so depth and durability count, not just the starting nine. Position ranks and best players count a hurt player at his odds of playing. The rates were measured on Sleeper projections against results for 2025 Weeks 1–18 and 2026 Weeks 1–11. Blending a player's own season average into the projection was tested on the same data and added nothing, so it isn't done.

The **Standings & bracket** tab on the same page shows where that leaves the season: the projected final standings (projected record and points for, each team's chance of every finishing place, a bye and the playoffs) and the bracket those standings would produce, with the favourite advancing and each matchup's win chance from the two teams' simulated weekly scores.

Once the final is decided there is nothing left to simulate: the tab shows the champion and the final places from Sleeper's bracket (in a chopped league, from the order teams went out).

## Trade history

The Trade history tab lists every completed trade in the league's season, yours first and ten at a time, graded twice (`src/lib/history.ts`):

- **On the day**: the projection each player carried into the deal (the two weeks before it and the first week after), over the games he had left. A player dealt while hurt counts from the week he was projected back.
- **As it stands**: the points he has actually scored since, plus today's projection for the weeks still to come. A hurt player counts in those at his chance of playing and his next man up picks up his share, on the same odds as the rest of the app (`src/lib/availability.ts`). A finished season, or an earlier season's league, is graded on its real weeks alone.

Both are in points above replacement, and both are counted the same way, so a deal can't look better with hindsight just from how it's measured. On the day a player is worth his projected edge for every week he's expected to start. Since then he counts for every week he was projected to beat replacement (the weeks you'd have played him), for whatever he scored, a dud included, and not for the weeks he wasn't. Counting only the good weeks, as this once did, added about 1.3 points a game to every player short of a star (measured on 2026 Weeks 3-11) and handed a 2-for-1 to whoever got more bodies; counted this way the two agree to within 0.05 a game. A 2-for-1 isn't won on volume.

- **Replacement** is the projection of the player ranked half again past what the league really starts at the position (flexes go to whoever is best, so tight ends aren't credited with a third of every flex), taken over the whole season so the bar is the same for every week of every deal.
- **From each player's next kickoff**: a deal on Friday doesn't hand the buyer Thursday's score, and one on Sunday night still gets Monday's player this week. Kickoff times are exact, player by player; the same goes for the week a player was flipped or dropped, and for waiver claims.
- **Known absences aren't luck**: a week a player was already out for when the deal was made isn't part of what was paid for, so missing it isn't counted as an injury.
- **No verdict without a number**: a deal with draft picks in it, lists its players' values but isn't graded and isn't on anyone's record.
- **Three-team deals**: every side is judged on its own net, so two sides can both be ahead of the third. Each trade gets a week-by-week chart of the value each side has received, and a league table adds up who has come out ahead across all their deals.

Around that:

- **What kind of deal it was**: one label per trade. Fleece (lopsided on the day and still lopsided the same way with the injuries taken out), still ahead (the same side leads, but it's no fleece, and the card says why: it wasn't lopsided on the day, the gap has closed, or injuries made it), turned around (the side that was behind on the day is ahead), broke one way (even on the day, since tilted), evened out, or a fair deal. The sizes scale with how much season the trade covered: a gap is a lead at a point a week (never under 5) and lopsided at four a week (never under 20). Filter and sort by any of it.
- **Luck vs. sharp**: the games a traded player missed after the deal (and the ones he's projected to miss) are valued at what he was dealt for and counted as injury luck: against the side that got him, for the side that sent him. A week to come that he may sit counts for the share of it the odds take, once, as luck and not in the read. A player sold on while hurt for less than he was dealt for counts the same way. "Who has gained the most from trades?" adds up each manager's deals and splits the result three ways: the deal (what it was worth on the day), the read (how the players have done since, and are projected to do, injuries aside, against what they were dealt for, which is where buying before a breakout shows up) and luck (injuries). Byes aren't missed games: the weekly feed tells a team's week off from a player's.
- **"Who makes the best deals?"**: the other question about the same managers, so the order differs. They're ranked on sharp points per deal (the deal on the day plus the read, injuries out), graded A to F, with their record now and on the day, fleeces won and lost, and their best and worst deal.
- **Flipped players**: a player moved on in a later trade counts for the first deal only while he was held, plus what he was worth the day he left. What he does afterwards belongs to the later deal. A player the new team dropped counts only for the weeks it kept him, and the card says he was dropped.
- **Win-win / lose-lose**: a win-win is a deal where every side's players have beaten what they were dealt for by 15+ points; a lose-lose is one where every side's have fallen that far short. Neither label goes on a deal that's lopsided now.
- **The verdict in words**: each card leads with who did what to whom ("A fleeced B", "A has turned it around on B"), whether it was a bad deal or bad luck, and the player whose value moved most. The winning side is marked green and the losing side red.
- **Ranked lists**: behind one tap, like both manager tables. Every angle is a ranked list, not a single highlight: biggest wins, biggest fleeces, most lopsided on the day, turned around, broke one way, best win-wins, worst lose-loses, plus best pickups and biggest busts by player. Pick one and the trades below are numbered in that order with the figure they're ranked on; the team filter narrows any of them to one manager's deals.
- **FAAB**: priced from the league's own waiver wire. Every paid claim's player is credited with the points above replacement he gave the team that paid for him, while it kept him; that total over dollars times weeks of season left is what a dollar buys per week. FAAB in a deal is worth that rate times the weeks left when it changed hands. A league with too little spending to measure (under 8 claims or $50) gets the rate measured in leagues that have spent enough, 0.02 points per dollar per week in a $100 league, scaled to its budget: a few dollars in a deal counts for the point or two it's worth rather than holding up the verdict.
- **Reversed trades**: a commissioner move that sends every player in a deal straight back is a reversal; those trades are left out.

Draft picks are listed but not valued. Sleeper keeps each past week's final projection, not what it was forecasting for later weeks on a given day, so "on the day" is the projection a player carried into the trade rather than a stored rest-of-season forecast.

## Player news and trade alerts

- **Player card**: tap a player (or click a name on desktop) for injury and practice detail, this week's projection breakdown, the latest news from Sleeper's feed (Rotowire, FantasyPros, RotoBaller, with analysis), and that player's actions. On the Players tab, another team's player also gets a "Build a trade" link into the trade lab while the league can still trade.
- **Flags** (`src/lib/flags.ts`): injury designation with body part and notes, practice report, roster status, not on an NFL team, upcoming bye, a zero rest-of-season projection, news in the last 3 days.
- **Heads up before you trade**: every player the trade brings you (in the deal, or a pickup or IR activation that follows from it) with a problem is listed under the verdict with his latest headline. Recent news alone lists him only when the headline sounds like trouble, not for a game recap. Sleeper's injury tag can lag the news by a day, so when the newest headline says a tagged player is good to go (or ruled out) the alert says so.

## Projections: Sleeper or Lineup Lab

Lineup Lab's own projections are the default (`src/lib/blend.ts`); the toggle switches to Sleeper's. The choice applies to My team, the trade lab and the player rankings:

1. **Sportsbooks lead**: Pinnacle + Underdog player props set the stats they price, at 70–85% weight. A line is where the over and under are even, which is a player's median game, not his average one, and points are scored on the average. So the line is moved by the de-vigged juice and then from median to mean: nothing for passing yards, attempts and completions (measured 0.99–1.01 on every player-season of 8+ games, 2025 and 2026), 6% for rushing yards, 9% for receiving yards (20% for a back's), 4.5% for receptions and targets. Touchdown passes and interceptions are a handful of events, so their lines are inverted exactly as Poisson counts (0.5 at 62% over is 0.96 expected, not 0.65), as is anytime-TD.
2. **Sleeper + ESPN fill the gaps**: books price only some stats for some players (about 210 players this week, few kickers, no defenses), and only the current week. Every other stat comes from Sleeper's and ESPN's projections averaged 50/50. A player ESPN lists with no projection counts as a zero from ESPN once it has the week up (200+ players matched), since that's what a player who isn't expected to play looks like before his tag changes; never for a defense. When his status or practice already puts him in doubt, that zero isn't counted on top: his chance of playing is the lower of the two (at most 50%), and what he'd score if he plays is left whole. A sportsbook still pricing him overrules it.
3. **Game script**: implied team totals and spreads tilt everything the books didn't price.
4. **Matchup**: defense vs. position from Sleeper actuals, scored with the league's settings, regressed by measured year-over-year predictiveness, capped at ±10%.
5. **Health**: Out/IR zeroed, Doubtful 0.02×, and a Questionable player counts at his chance of playing, from the latest practice report. Before his team gives a game status: full 0.98 (QB 0.95), limited 0.80 (QB 0.50), none 0.11 (QB 0.07); with a concussion 0.93, 0.35, 0.02. A practice missed more than 60 hours before kickoff says less: 0.5, or 0.25 with a concussion, a judgement call, since the archive only keeps each week's last practice. Listed Questionable by his team: 0.89, 0.75, 0.50. Left without a status once his team's report is out: 0.98, or 0.43 if he didn't practice. No report: 0.73 (QB 0.52). A worse status from the reports or ESPN counts over Sleeper's unless a sportsbook is still pricing him. Someone on the field counts in full, whatever his tag said.

The reading and the odds are in `shared/whoPlays.ts`, one pure file that Playcaller copies byte for byte: change it here first. A kicker profile (team field-goal volume, accuracy, long makes) was tested on 969 kicker games, 2025 Weeks 1–18 and 2026 Weeks 1–15, on top of Sleeper's projections, and made them slightly worse, so it isn't done.

**How accurate it is.** Replayed on 2024–25 (8,703 player-weeks, half PPR), these projections miss by 4.856 points a player on average, Sleeper's by 4.889: better by 0.032 (95% interval 0.009 to 0.054). 2026 Weeks 1–15 agree: better by 0.036 (0.004 to 0.072). Where the two disagreed on which of two players at a position to start, this one was right 53.2% of the time in 2024–25 and 51.2% in 2026. So the edge is real but small, and nearly all of it comes from the sportsbooks: without props the two are level. The matchup tilt added nothing in any season. Injury odds couldn't be replayed, and past props were one book's opening lines.

Books only price the current week, so later weeks are Sleeper's projection plus the matchup tilt. Tap a player's points for the breakdown.

Books pull a game's lines and props at kickoff. The last prices seen before each kickoff are kept on the device for the week, so a player's pre-game number (and what he's expected to add in the time left) doesn't shift mid-game; opened for the first time after a kickoff, that game's players use the Sleeper + ESPN consensus.

The market feeds come from this app's own functions, no keys needed:

- `GET /api/market`: game lines (Pinnacle, ESPN backup), consensus props, ESPN projections for the week being priced (1–10 min cache). A source that fails, hangs past 6 seconds, or comes back empty within two days of a game still to come is named in `sources`; its last good copy stands in for up to 30 minutes (3 hours for ESPN's projections).
- `GET /api/injuries`: this week's practice reports and game statuses for offensive players, from ESPN's injury feed and NFL.com's official report, merged (3 min cache). Either one failing leaves the other.
- `GET /api/dvp`: stat totals allowed per defense × position, this season and last (hourly).
- `GET /api/live?season=&week=`: every game of the week as it stands (not started, quarter and clock, or final) from ESPN's scoreboard (10 second cache). If it can't be reached for two minutes the app falls back to Sleeper's schedule, which knows started and finished but not the clock.

## Phones

Installable PWA (manifest, icons, offline app shell; offline, Sleeper data falls back to the last copy for up to a week and market data for a day; past weeks' stats and headshots are kept on the device). "Get the app" walks through installing on each platform. Drag works by touch: press and hold a player, and a dock with both teams appears at the bottom of the screen. Tap any player for their actions. By keyboard, Enter or Space on a player opens his card; Escape or Back closes it and returns to him.
