import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { useApp } from '../context'
import { t } from '../i18n'

/** Copy a value (code example, webhook URL, secret) with "Copied"
 * feedback — LMP's CopyButton pattern (clipboard + textarea
 * fallback, 2 s feedback), adapted to AutoDS's i18n. Every docs
 * example renders one of these. */
export function CopyButton({ text, label }: { text: string; label?: string }) {
  const { lang } = useApp()
  const [copied, setCopied] = useState(false)

  async function handleCopy() {
    const value = String(text ?? '')
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(value)
      } else {
        const ta = document.createElement('textarea')
        ta.value = value
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
      }
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard unavailable (e.g. non-secure context): silently ignore.
    }
  }

  return (
    <button
      type="button"
      className={`copy-btn${copied ? ' copied' : ''}`}
      onClick={handleCopy}
      data-testid="docs-copy-button"
    >
      {copied ? (
        <>
          <Check size={14} />
          {t(lang, 'copied')}
        </>
      ) : label ? (
        <>
          <Copy size={14} />
          {label}
        </>
      ) : (
        <Copy size={14} />
      )}
    </button>
  )
}
