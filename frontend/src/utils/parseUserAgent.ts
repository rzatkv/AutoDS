/**
 * Minimal User-Agent parser (round 18, active sessions): turns a raw
 * User-Agent string into the Telegram-style device label the sessions
 * UI shows ("Windows • Chrome"). No dependencies — a handful of
 * substring checks covers the browsers/platforms the panel sees.
 *
 * The sessions API already returns `device` / `platform` / `browser`
 * per session, so this is a FALLBACK: it is only used when a session
 * row carries no `device` label but does carry a `user_agent` (older
 * rows), and for the unit tests. It never invents a location or an IP.
 */
export type ParsedUserAgent = {
  platform: string
  browser: string
  /** "Platform • Browser", e.g. "Windows • Chrome". */
  deviceLabel: string
}

function detectPlatform(ua: string): string {
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS'
  if (/Android/i.test(ua)) return 'Android'
  if (/Windows NT/i.test(ua)) return 'Windows'
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macOS'
  if (/CrOS/i.test(ua)) return 'ChromeOS'
  if (/Linux/i.test(ua)) return 'Linux'
  return 'Unknown'
}

function detectBrowser(ua: string): string {
  // Order matters: Edge and Opera both embed "Chrome", Samsung
  // Internet embeds "Chrome" too — check the specific tokens first.
  if (/Edg(e|A|iOS)?\//i.test(ua)) return 'Edge'
  if (/OPR\/|Opera/i.test(ua)) return 'Opera'
  if (/SamsungBrowser\//i.test(ua)) return 'Samsung Internet'
  if (/Firefox\//i.test(ua) || /FxiOS\//i.test(ua)) return 'Firefox'
  if (/Chrome\//i.test(ua) || /CriOS\//i.test(ua)) return 'Chrome'
  if (/Safari\//i.test(ua)) return 'Safari'
  return 'Unknown'
}

export function parseUserAgent(userAgent: string | null | undefined): ParsedUserAgent {
  const ua = (userAgent ?? '').trim()
  if (!ua) return { platform: 'Unknown', browser: 'Unknown', deviceLabel: 'Unknown' }
  const platform = detectPlatform(ua)
  const browser = detectBrowser(ua)
  return { platform, browser, deviceLabel: `${platform} • ${browser}` }
}
