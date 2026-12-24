import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { startEarly } from './lib/early.ts'
import { startTheme } from './lib/themes.ts'
import { watchTyping } from './lib/typing.ts'
import { keepUpdated } from './lib/update.ts'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'

startTheme()
startEarly()
keepUpdated()
watchTyping()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
