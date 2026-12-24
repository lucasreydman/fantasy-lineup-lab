import { useEffect, useRef } from 'react'

// Dialogs on screen, newest last. While any is open the browser has one extra history
// entry, so Back closes the dialog instead of leaving the tab (or the app) behind it.
const open: (() => void)[] = []
const onDialogEntry = () => !!history.state?.dialog
const addEntry = () => onDialogEntry() || history.pushState({ ...history.state, dialog: true }, '')

if (typeof window !== 'undefined')
  window.addEventListener('popstate', () => {
    // An entry whose dialog is gone (Forward, or a dialog that led to another tab): step past it.
    if (onDialogEntry()) return void (open.length || history.back())
    open.pop()?.()
    if (open.length) addEntry()
  })

/** For a dialog: Back closes it. */
export function useBackCloses(onClose: () => void) {
  const latest = useRef(onClose)
  useEffect(() => {
    latest.current = onClose
  })
  useEffect(() => {
    const close = () => latest.current()
    open.push(close)
    addEntry()
    return () => {
      const i = open.indexOf(close)
      if (i >= 0) open.splice(i, 1)
      // Closed some other way: drop the extra entry, unless another dialog opens right behind this one.
      window.setTimeout(() => !open.length && onDialogEntry() && history.back())
    }
  }, [])
}
