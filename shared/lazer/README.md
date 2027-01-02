# The contract

Copy this whole folder into an app (Playcaller: `src/lazer/`, Lineup Lab: `shared/lazer/`). Don't edit it there.

- `lazer.ts`: the types, the scorer, the client and the alert helper. One file, no imports.
- `cases.json`: seven lines with the points each has to give. Run them in the app's own tests.
- `check.mjs` and `HASH`: `node check.mjs` fails when the copy was changed by hand.

## Reading the numbers

On the app's server, where Vercel gives every function a short-lived token:

```ts
import { getVercelOidcToken } from '@vercel/oidc'
const lazer = createClient({ get: signed('https://lazer-projection-model.vercel.app', getVercelOidcToken), load, save })
const { copy, state, age, problem } = await lazer.refresh()
pointsOf(copy?.week.players[id], league.scoring_settings).points
```

A browser can't hold that token. Lineup Lab needs a small function of its own that passes `/v1/...` on with `signed`, and the browser's client reads that: `createClient({ get: (path) => fetch('/api/lazer' + path) })`.

## What the app must do

- Show `state`, `age` and `problem`. `stale` means the numbers are the last good ones, not today's.
- Never put other numbers in when LAZER is out. `state: 'none'` means show that there is none.
- Never adjust a number. Points are `pointsOf(...)` and nothing else. The one thing an app adds is the score of a game in progress.
- A player who isn't in the file is expected to do nothing. `null` is a bye, or a game that was cancelled or postponed.
- `tag` is Sleeper's own word, and Out or Doubtful can be about the last game. Check `carried` first, and treat an Out the app reads itself early in the week the same way. Never bench on `tag.is` alone before this week's reports are due.
- A tag the app reads itself after `tag.at` is newer when it was read past Sleeper's cache (a query used once, like `?_=<now>`). From the plain address it surely is only 15 minutes after `tag.at`, because Sleeper hands out copies up to that old.
- A game with `held` keeps earlier numbers because the new ones looked wrong. `manifest.heldGames` lists them, with the reason.

## Alerts

`/api/health` is public and holds no projections. Ask it from a timer, give the answer to `newAlerts` with the ids told before, push what is in `send`, keep `told`.

It sends every `bad` alert at once (the numbers are old, held back or stopped), and a `watch` one after 15 minutes (a source is missing, a game is held back). A `watch` without a time in `since` is only for showing and is never sent.
