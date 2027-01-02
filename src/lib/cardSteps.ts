import { shownSteps, type Detail, type DetailStep } from './lazer'
import type { PlayerLive } from './scoring'

export interface CardSteps {
  /** His number before kickoff at one decimal, a step at a time. */
  steps: DetailStep[]
  /** What they add up to. */
  total: number
  /** He's done and there was no number on him before kickoff: his score is all there is to show. */
  scoreOnly: boolean
  /** Ruled out during the game: that isn't part of what he was projected for going in. */
  cleared: boolean
}

/** How his number came about, as his card and the comparison both show it. `playing`: his game, once it has kicked off. */
export function cardSteps(blend: Detail | null, playing: PlayerLive | null): CardSteps {
  const cleared = !!playing && !!blend && playing.before !== blend.points
  const scoreOnly = playing?.state === 'final' && (!!playing.late || playing.before <= 0)
  const total = cleared ? playing.before : (blend?.points ?? 0)
  const steps = scoreOnly || !blend ? [] : shownSteps(blend.steps.filter((s) => !cleared || (s.part !== 'hurt' && s.part !== 'sits')), total)
  return { steps, total, scoreOnly, cleared }
}
