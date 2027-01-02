import { useEffect, useRef, useState } from 'react'
import { useLeave } from '../lib/leave'
import { justUpdated, VERSION } from '../lib/update'
import { solid } from './ui'

// Read once per load: the check also marks the version as seen.
const was = typeof window === 'undefined' ? null : justUpdated()

/** "Lineup Lab updated, v1.30 → v1.31", for a few seconds after a new version loads itself. */
export function UpdateNote() {
  const [on, setOn] = useState(!!was)
  useEffect(() => {
    if (!on) return
    const t = setTimeout(() => setOn(false), 5000)
    return () => clearTimeout(t)
  }, [on])
  return on && was ? <Note /> : null
}

function Note() {
  const box = useRef<HTMLDivElement>(null)
  useLeave(box)
  return (
    <div ref={box} className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--bar-h)+1rem+var(--picked-h,0px))] z-40 flex justify-center px-4 sm:bottom-[calc(1.5rem+var(--picked-h,0px))]">
      <p role="status" className="fades pop-in rounded-2xl bg-panel-3 px-4 py-2.5 text-center text-[13px] font-semibold shadow-lg ring-1 ring-line">
        Lineup Lab updated <span className="font-medium text-muted">{solid(`${was} → ${VERSION}`)}</span>
      </p>
    </div>
  )
}
