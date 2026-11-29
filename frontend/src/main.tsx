import React from 'react'
import ReactDOM from 'react-dom/client'
import '@fontsource/vazirmatn/400.css'
import '@fontsource/vazirmatn/700.css'
import '@fontsource/inter/400.css'
import '@fontsource/inter/700.css'
import './styles.css'
import App from './App'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)

// PWA: register the service worker in production builds only, so dev
// and jsdom tests are unaffected. A failed registration is swallowed
// silently — offline support is best-effort and the app still works
// online without it. The relative URL works under /AutoDS/ (GitHub
// Pages demo) as well as under / (lab).
if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  import.meta.env.PROD
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* service worker unavailable — app still works online */
    })
  })
}
