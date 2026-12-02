// GPS auto-detect for the Profile weather location (user, 2026-12-02).
//
// Two steps, both ONLY on tap of the detect button — never on page load:
//   1. navigator.geolocation (browser GPS prompt) → coordinates.
//   2. Reverse-geocode the coordinates to country / province / city.
//
// Reverse-geocode service: Nominatim (OpenStreetMap), free, no API key.
// Reachability VERIFIED from this environment 2026-12-02 (curl):
//   reverse?lat=35.6892&lon=51.389&accept-language=fa → HTTP 200 with
//   address { city: 'تهران', state: 'استان تهران', country: 'ایران' }.
//   (BigDataCloud's free endpoint returned nothing from here, so it was
//   NOT picked.) Nominatim is OSM community data, not a sanctioned US
//   service, and it serves Persian names with accept-language=fa.
// The call is best-effort and never throws: any failure returns null
// and the UI shows the translated message instead, saving nothing.
export type DetectedPlace = {
  /** Country name as returned (fa when the fa call succeeded). */
  country: string
  /** Province/state name as returned (may carry an «استان» prefix). */
  state: string
  /** City/town/village name as returned. */
  city: string
  /** ISO 3166-1 alpha-2 code, lowercased by Nominatim (e.g. 'ir'). */
  countryCode: string
}

const NOMINATIM_REVERSE = 'https://nominatim.openstreetmap.org/reverse'
const REVERSE_TIMEOUT_MS = 8000

type NominatimAddress = {
  country?: unknown
  state?: unknown
  city?: unknown
  town?: unknown
  village?: unknown
  municipality?: unknown
  county?: unknown
  country_code?: unknown
}

/**
 * Reverse-geocode coordinates to a place. Tries Persian names first
 * (accept-language=fa — the fa UI then needs no transliteration), and
 * falls back to English names when the fa response has no usable
 * country/city. Never throws: null on any failure.
 */
export async function reverseGeocode(
  latitude: number, longitude: number,
): Promise<DetectedPlace | null> {
  for (const lang of ['fa', 'en'] as const) {
    const place = await reverseGeocodeIn(latitude, longitude, lang)
    if (place && place.country && place.city) return place
  }
  return null
}

async function reverseGeocodeIn(
  latitude: number, longitude: number, lang: 'fa' | 'en',
): Promise<DetectedPlace | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REVERSE_TIMEOUT_MS)
  try {
    const url =
      `${NOMINATIM_REVERSE}?format=jsonv2&lat=${latitude}&lon=${longitude}` +
      `&zoom=10&addressdetails=1&accept-language=${lang}`
    const response = await fetch(url, { signal: controller.signal })
    if (!response.ok) return null
    const payload = (await response.json()) as { address?: NominatimAddress }
    const address = payload?.address
    if (!address || typeof address !== 'object') return null
    const str = (value: unknown): string => (typeof value === 'string' ? value : '')
    const city =
      str(address.city) || str(address.town) || str(address.village) ||
      str(address.municipality) || str(address.county)
    return {
      country: str(address.country),
      state: str(address.state),
      city,
      countryCode: str(address.country_code),
    }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export type GpsResult =
  | { ok: true; latitude: number; longitude: number }
  | { ok: false; reason: 'unsupported' | 'denied' | 'unavailable' | 'timeout' }

/**
 * One-shot browser geolocation read (GPS prompt appears only because
 * the user tapped Detect). Never throws; permission denial, timeout
 * and unavailability are reported as a reason, not an exception.
 */
export function getGpsCoordinates(timeoutMs = 10000): Promise<GpsResult> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve({ ok: false, reason: 'unsupported' })
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({
        ok: true,
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      }),
      (error) => resolve({
        ok: false,
        reason:
          error.code === 1 ? 'denied'
          : error.code === 3 ? 'timeout'
          : 'unavailable',
      }),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
    )
  })
}
