import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { I18nProvider } from './i18n'
import { isViewFragment } from './chain/viewLink'
import { ViewShell } from './ui/ViewShell'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      {isViewFragment(location.hash) ? <ViewShell hash={location.hash} /> : <App />}
    </I18nProvider>
  </StrictMode>,
)
