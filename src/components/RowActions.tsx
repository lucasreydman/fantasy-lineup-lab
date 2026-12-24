import type { ReactNode } from 'react'

export interface RowAction {
  key: string
  /** Full label: the button text on phones, the tooltip on desktop icon buttons. */
  label: string
  /** Desktop shows this compact icon instead of the label when given. */
  icon?: ReactNode
  tone?: 'muted' | 'down' | 'brand' | 'wr'
  /** A lone primary action stays inline on phones too (e.g. Add). */
  primary?: boolean
  onClick: () => void
}

const TONE = {
  muted: { icon: 'hover:bg-panel-3 hover:text-ink', text: 'bg-panel-3 text-ink hover:bg-line', sheet: 'bg-panel-3 text-ink' },
  down: { icon: 'hover:bg-down/15 hover:text-down', text: 'bg-down/10 text-down hover:bg-down/20', sheet: 'bg-down/12 text-down' },
  brand: { icon: 'hover:bg-brand/15 hover:text-brand', text: 'bg-brand/15 text-brand hover:bg-brand/25', sheet: 'bg-brand/15 text-brand' },
  wr: { icon: 'hover:bg-wr/15 hover:text-wr', text: 'bg-wr/15 text-wr hover:bg-wr/25', sheet: 'bg-wr/15 text-wr' },
}

/** Beside the row on wider screens. A phone's row has no room for them: a tap on it opens the card, which has them all. */
export function RowActionsInline({ actions }: { actions: RowAction[] }) {
  if (!actions.length) return null
  return (
    <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
      {actions.map((a) =>
        a.icon ? (
          <button
            key={a.key}
            type="button"
            onClick={a.onClick}
            title={a.label}
            aria-label={a.label}
            className={`flex h-8 w-8 items-center justify-center rounded-full text-[10px] font-bold text-muted ring-1 ring-line/70 transition active:scale-90 focus-visible:outline-2 focus-visible:outline-brand ${TONE[a.tone ?? 'muted'].icon}`}
          >
            {a.icon}
          </button>
        ) : (
          <TextButton key={a.key} action={a} />
        ),
      )}
    </div>
  )
}

/** On a phone, a lone primary action (Add, Keep, Undo) sits under the name. */
export function PhoneAction({ actions }: { actions: RowAction[] }) {
  if (actions.length !== 1 || !actions[0].primary) return null
  return (
    <div className="mt-1.5 sm:hidden">
      <TextButton action={actions[0]} />
    </div>
  )
}

function TextButton({ action: a }: { action: RowAction }) {
  return (
    <button
      type="button"
      onClick={a.onClick}
      className={`shrink-0 rounded-full px-3 py-1.5 text-[11.5px] font-semibold transition active:scale-95 focus-visible:outline-2 focus-visible:outline-brand ${TONE[a.tone ?? 'muted'].text}`}
    >
      {a.label}
    </button>
  )
}
