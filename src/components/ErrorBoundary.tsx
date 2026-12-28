import { Component, type ReactNode } from 'react'
import { VERSION } from '../lib/update'

/** A render error anywhere shows this instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { broken: boolean; why: string }> {
  state = { broken: false, why: '' }

  static getDerivedStateFromError(e: unknown) {
    return { broken: true, why: e instanceof Error ? e.message : String(e) }
  }

  render() {
    if (!this.state.broken) return this.props.children
    return (
      <div role="alert" className="mx-auto max-w-md px-4 pt-24 text-center">
        <h1 className="text-[20px] font-bold">Something broke on this page.</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-muted">Reloading usually fixes it. If it doesn't, open your league again.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={() => location.reload()} className="rounded-xl bg-brand px-5 py-3 text-[14px] font-semibold text-bg hover:brightness-110">
            Reload
          </button>
          <button
            type="button"
            onClick={() => {
              // `pick`: show the league picker, not the last league again (see App).
              history.pushState({ pick: true }, '', location.pathname)
              location.reload()
            }}
            className="rounded-xl bg-panel-3 px-5 py-3 text-[14px] font-semibold hover:bg-line"
          >
            Choose a league
          </button>
        </div>
        {/* So a screenshot of this says what went wrong. */}
        <p className="mt-8 text-[11px] break-words text-muted">{[VERSION, this.state.why.slice(0, 200)].filter(Boolean).join(' · ')}</p>
      </div>
    )
  }
}
