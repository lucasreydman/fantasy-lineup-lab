import { useEffect, useRef } from 'react'
import { useBackCloses } from './backCloses'

const STOPS = 'a[href], button:not(:disabled), input, select, [tabindex="0"]'

/** Where Tab goes from stop `at` (-1: none of them) of `n`, when the browser would leave the dialog; else null. */
export function wrapTab(at: number, n: number, back: boolean): number | null {
  if (at < 0) return back ? n - 1 : 0
  if (back) return at === 0 ? n - 1 : null
  return at === n - 1 ? 0 : null
}

/**
 * For a dialog: Escape and Back close it, focus moves in and stays, then returns to what opened it.
 * Put the ref on the role="dialog" element, with tabIndex -1.
 */
export function useDialog(onClose: () => void) {
  useBackCloses(onClose)
  const box = useRef<HTMLDivElement>(null)
  const latest = useRef(onClose)
  useEffect(() => {
    latest.current = onClose
  })
  useEffect(() => {
    const opener = document.activeElement
    box.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return latest.current()
      if (e.key !== 'Tab' || !box.current) return
      const stops = [...box.current.querySelectorAll<HTMLElement>(STOPS)]
      const to = wrapTab(stops.indexOf(document.activeElement as HTMLElement), stops.length, e.shiftKey)
      if (to === null) return
      e.preventDefault()
      stops[to]?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true })
    }
  }, [])
  return box
}
