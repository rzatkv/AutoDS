import { useCallback, useEffect, useState } from 'react'

/**
 * The browser's install prompt event. It carries no public DOM type,
 * so the shape used here is declared locally.
 */
export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

export interface InstallPrompt {
  /** True once a beforeinstallprompt event has been captured. */
  installable: boolean
  /** Show the browser's install prompt; no-op when not installable. */
  promptInstall: () => Promise<void>
  /** Hide the install affordance for this session. */
  dismiss: () => void
}

/**
 * Capture the `beforeinstallprompt` event so the app can offer its own
 * install button. The event is stored, not consumed immediately: the
 * browser only fires it once per session, and calling preventDefault()
 * keeps it available until promptInstall() (or dismiss()) runs.
 */
export function useInstallPrompt(): InstallPrompt {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null)

  useEffect(() => {
    const handler = (event: Event) => {
      event.preventDefault()
      setDeferredPrompt(event as BeforeInstallPromptEvent)
    }
    window.addEventListener('beforeinstallprompt', handler)
    return () => window.removeEventListener('beforeinstallprompt', handler)
  }, [])

  const promptInstall = useCallback(async () => {
    if (!deferredPrompt) return
    await deferredPrompt.prompt()
    try {
      await deferredPrompt.userChoice
    } catch {
      /* the choice promise may reject if the prompt is abandoned */
    }
    setDeferredPrompt(null)
  }, [deferredPrompt])

  const dismiss = useCallback(() => setDeferredPrompt(null), [])

  return { installable: deferredPrompt !== null, promptInstall, dismiss }
}
