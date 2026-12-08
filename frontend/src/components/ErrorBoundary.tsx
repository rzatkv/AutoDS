import { Component, type ReactNode } from 'react'
import { t, type Lang } from '../i18n'

/**
 * Last-resort render guard (black-page fix, user 2026-12-08): until now
 * the frontend had NO error boundary anywhere, so any render crash
 * (e.g. AdminsPage on the bare-array /admins response) unmounted the
 * whole app and — with the dark default theme — showed a black page.
 * The crashes themselves are fixed at the source (useLiveQuery adapts
 * every list shape; /admins returns a keyed object); this boundary only
 * makes sure a future crash can never again present as a black page:
 * it shows a message with a reload button instead.
 */
export class ErrorBoundary extends Component<
  { lang: Lang; children: ReactNode },
  { error: Error | null }
> {
  constructor(props: { lang: Lang; children: ReactNode }) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    // Kept visible in the console for diagnosis; the UI shows the reload card.
    // eslint-disable-next-line no-console
    console.error('AutoDS render error:', error, errorInfo)
  }

  render() {
    if (this.state.error) {
      const { lang } = this.props
      return (
        <div className="glass-card chart-card" data-testid="render-error">
          <h3 className="chart-title">{t(lang, 'pageCrashed')}</h3>
          <p>{t(lang, 'pageCrashedHint')}</p>
          <button
            type="button"
            className="btn-primary"
            data-testid="render-error-reload"
            onClick={() => window.location.reload()}
          >
            {t(lang, 'reloadPage')}
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
