import { createContext, useContext } from 'react'

/** Opens the player comparison, on these players if any are given, else on whoever is picked. */
export type OpenTool = (ids?: string[]) => void
/** Null where there's nothing to compare with: before the draft, after the season. */
export const ToolContext = createContext<OpenTool | null>(null)
export const useTool = () => useContext(ToolContext)
