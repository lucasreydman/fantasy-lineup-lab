import type { Team } from '../lib/types'
import type { Choice } from './Picker'
import { TeamAvatar } from './ui'

/** A team, as a choice in a picker. */
export const teamChoice = (t: Team, you = false): Choice<number> => ({
  value: t.rosterId,
  label: t.name,
  note: [t.ownerName !== t.name && `@${t.ownerName}`, you && 'your team'].filter(Boolean).join(' · ') || undefined,
  icon: <TeamAvatar url={t.avatarUrl} name={t.name} size={32} />,
})
