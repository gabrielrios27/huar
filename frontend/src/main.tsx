import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { I18nProvider } from './i18n'
import { isViewFragment } from './chain/viewLink'
import { ViewShell } from './ui/ViewShell'

// A read-only link pasted into a tab where the app is already open changes only
// the hash: load the page again, so the right view starts from scratch.
const startedAsView = isViewFragment(location.hash)
addEventListener('hashchange', () => {
  if (isViewFragment(location.hash) !== startedAsView || startedAsView) location.reload()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      {isViewFragment(location.hash) ? <ViewShell hash={location.hash} /> : <App />}
    </I18nProvider>
  </StrictMode>,
)
