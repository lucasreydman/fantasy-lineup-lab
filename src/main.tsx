import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { startIntro } from './intro/Intro.tsx'
import { startEarly } from './lib/early.ts'
import { holdStill } from './lib/frame.ts'
import { ownTips } from './lib/tips.ts'
import { startTheme } from './lib/themes.ts'
import { watchTyping } from './lib/typing.ts'
import { keepUpdated } from './lib/update.ts'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'

/**
 * Runs once the stylesheet is in. Safari starts a module script without waiting for a stylesheet at the end of the
 * page (vite.config.ts), and anything measured before it comes out wrong: the opening's logo was twice its size.
 */
function whenStyled(run: () => void) {
  const link = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')
  if (!link || link.sheet) return run()
  link.addEventListener('load', run, { once: true })
  link.addEventListener('error', run, { once: true })
}

startTheme()
startEarly()
keepUpdated()
whenStyled(() => {
  startIntro()
  watchTyping()
  holdStill()
  ownTips()

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  )
})
