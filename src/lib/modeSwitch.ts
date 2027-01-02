import { createContext, use } from 'react'
import type { ProjectionMode } from './scoring'

/** Changes the projections on every tab, and remembers it: the same choice as in Settings. */
export const ModeSwitch = createContext<(mode: ProjectionMode) => void>(() => undefined)
export const useModeSwitch = () => use(ModeSwitch)
