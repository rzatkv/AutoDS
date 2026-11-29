import { useApp } from '../context'
import { useInstallPrompt } from './useInstallPrompt'

/**
 * Install button for the PWA, shown only when the browser has offered
 * an install prompt (see useInstallPrompt). Bilingual labels are
 * literals in this file by design — src/i18n.ts belongs to another
 * track. The Layout track wires this into the header; it imports from
 * '../pwa/InstallButton'.
 */
const LABELS = {
  fa: { install: 'نصب برنامه', dismiss: 'بستن' },
  en: { install: 'Install app', dismiss: 'Dismiss' },
} as const

export function InstallButton() {
  const { lang } = useApp()
  const { installable, promptInstall, dismiss } = useInstallPrompt()
  if (!installable) return null
  const labels = LABELS[lang]
  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        data-testid="install-button"
        onClick={() => void promptInstall()}
        className="rounded-lg px-3 py-1 text-sm font-semibold text-white shadow-sm"
        style={{ background: 'var(--accent-gradient)' }}
      >
        {labels.install}
      </button>
      <button
        type="button"
        data-testid="install-dismiss"
        aria-label={labels.dismiss}
        title={labels.dismiss}
        onClick={dismiss}
        className="rounded-lg border border-slate-300 px-2 py-1 text-sm dark:border-slate-600"
      >
        ×
      </button>
    </span>
  )
}

export default InstallButton
