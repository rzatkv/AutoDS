// Per-admin weather location persistence (user, 2026-12-02): the
// admin's own city + country (weather is per-admin) is stored
// server-side in the same preferences row as the theme and the calendar
// system (GET/PUT /users/me/preferences, fields weather_city,
// weather_country, weather_latitude, weather_longitude) in real mode,
// and in localStorage in demo/mock mode — the same split as
// calendarPrefs.ts. Server wins after login; demo stays session-local.
//
// The Settings default city + country (set by the main admin) lives in
// localStorage only here; the Settings section agent owns the PUT
// /settings/weather/update call that persists it server-side.
import { apiGet, apiPut, getToken, isMockMode } from './api'
import { isDemoMode } from './config'
import { getCurrentThemePrefs } from './theme'
import { getStoredCalendarSystem } from './calendarPrefs'
import { TEHRAN_LOCATION, type WeatherLocation } from './weather'
import {
  displayName, findCityAnywhere, findCountryByName,
} from './locationData'
import type { Lang } from './i18n'

// ---------------------------------------------------------------------------
// City / country name localization (language purity, user 2026-12-02).
//
// The stored location (server prefs, localStorage, mock defaults) keeps
// the name exactly as the geocoding result returned it — Latin when the
// city was picked in the en UI, Persian when picked in the fa UI — so
// the record itself is language-neutral storage. Display localizes at
// render time: the bundled dataset (locationData.ts) is the first
// authority for cities/countries it covers, the map below covers
// legacy / reverse-geocoded names outside the dataset. Either way the
// same stored Tehran shows «تهران، ایران» in the fa UI and
// «Tehran, Iran» in the en UI, and a city picked in one language still
// reads correctly after a switch.
//
// The map covers common Iranian + world cities and countries. A name
// with no map entry is shown as stored (the fa name from the geocoding
// result when the city was searched in fa; the Latin name otherwise) —
// never blanked, never guessed. Provider brand names (Open-Meteo,
// OpenWeatherMap, WeatherAPI) are proper nouns and never pass through
// here.
// ---------------------------------------------------------------------------

/** Latin key (lowercased, diacritics stripped) → fa/en names. */
const CITY_NAMES: Record<string, { fa: string; en: string }> = {
  // Iranian cities.
  tehran: { fa: 'تهران', en: 'Tehran' },
  mashhad: { fa: 'مشهد', en: 'Mashhad' },
  isfahan: { fa: 'اصفهان', en: 'Isfahan' },
  shiraz: { fa: 'شیراز', en: 'Shiraz' },
  tabriz: { fa: 'تبریز', en: 'Tabriz' },
  karaj: { fa: 'کرج', en: 'Karaj' },
  qom: { fa: 'قم', en: 'Qom' },
  ahvaz: { fa: 'اهواز', en: 'Ahvaz' },
  kermanshah: { fa: 'کرمانشاه', en: 'Kermanshah' },
  urmia: { fa: 'ارومیه', en: 'Urmia' },
  rasht: { fa: 'رشت', en: 'Rasht' },
  zahedan: { fa: 'زاهدان', en: 'Zahedan' },
  hamadan: { fa: 'همدان', en: 'Hamadan' },
  ardabil: { fa: 'اردبیل', en: 'Ardabil' },
  'bandar abbas': { fa: 'بندرعباس', en: 'Bandar Abbas' },
  arak: { fa: 'اراک', en: 'Arak' },
  yazd: { fa: 'یزد', en: 'Yazd' },
  qazvin: { fa: 'قزوین', en: 'Qazvin' },
  zanjan: { fa: 'زنجان', en: 'Zanjan' },
  sanandaj: { fa: 'سنندج', en: 'Sanandaj' },
  khorramabad: { fa: 'خرم‌آباد', en: 'Khorramabad' },
  sari: { fa: 'ساری', en: 'Sari' },
  gorgan: { fa: 'گرگان', en: 'Gorgan' },
  bushehr: { fa: 'بوشهر', en: 'Bushehr' },
  kerman: { fa: 'کرمان', en: 'Kerman' },
  dezful: { fa: 'دزفول', en: 'Dezful' },
  nishapur: { fa: 'نیشابور', en: 'Nishapur' },
  babol: { fa: 'بابل', en: 'Babol' },
  amol: { fa: 'آمل', en: 'Amol' },
  kashan: { fa: 'کاشان', en: 'Kashan' },
  'bandar-e anzali': { fa: 'بندر انزلی', en: 'Bandar-e Anzali' },
  ilam: { fa: 'ایلام', en: 'Ilam' },
  yasuj: { fa: 'یاسوج', en: 'Yasuj' },
  shahrekord: { fa: 'شهرکرد', en: 'Shahrekord' },
  birjand: { fa: 'بیرجند', en: 'Birjand' },
  bojnord: { fa: 'بجنورد', en: 'Bojnord' },
  semnan: { fa: 'سمنان', en: 'Semnan' },
  damghan: { fa: 'دامغان', en: 'Damghan' },
  chabahar: { fa: 'چابهار', en: 'Chabahar' },
  kish: { fa: 'کیش', en: 'Kish' },
  qeshm: { fa: 'قشم', en: 'Qeshm' },
  abadan: { fa: 'آبادان', en: 'Abadan' },
  khorramshahr: { fa: 'خرمشهر', en: 'Khorramshahr' },
  maragheh: { fa: 'مراغه', en: 'Maragheh' },
  khoy: { fa: 'خوی', en: 'Khoy' },
  mahabad: { fa: 'مهاباد', en: 'Mahabad' },
  saveh: { fa: 'ساوه', en: 'Saveh' },
  varamin: { fa: 'ورامین', en: 'Varamin' },
  islamshahr: { fa: 'اسلامشهر', en: 'Islamshahr' },
  najafabad: { fa: 'نجف‌آباد', en: 'Najafabad' },
  sabzevar: { fa: 'سبزوار', en: 'Sabzevar' },
  // World cities.
  london: { fa: 'لندن', en: 'London' },
  paris: { fa: 'پاریس', en: 'Paris' },
  berlin: { fa: 'برلین', en: 'Berlin' },
  madrid: { fa: 'مادرید', en: 'Madrid' },
  rome: { fa: 'رم', en: 'Rome' },
  istanbul: { fa: 'استانبول', en: 'Istanbul' },
  dubai: { fa: 'دبی', en: 'Dubai' },
  moscow: { fa: 'مسکو', en: 'Moscow' },
  beijing: { fa: 'پکن', en: 'Beijing' },
  tokyo: { fa: 'توکیو', en: 'Tokyo' },
  toronto: { fa: 'تورنتو', en: 'Toronto' },
  sydney: { fa: 'سیدنی', en: 'Sydney' },
  'new york': { fa: 'نیویورک', en: 'New York' },
  'los angeles': { fa: 'لس‌آنجلس', en: 'Los Angeles' },
  chicago: { fa: 'شیکاگو', en: 'Chicago' },
  'san francisco': { fa: 'سان‌فرانسیسکو', en: 'San Francisco' },
  vienna: { fa: 'وین', en: 'Vienna' },
  amsterdam: { fa: 'آمستردام', en: 'Amsterdam' },
  stockholm: { fa: 'استکهلم', en: 'Stockholm' },
  oslo: { fa: 'اسلو', en: 'Oslo' },
  copenhagen: { fa: 'کپنهاگ', en: 'Copenhagen' },
  helsinki: { fa: 'هلسینکی', en: 'Helsinki' },
  athens: { fa: 'آتن', en: 'Athens' },
  cairo: { fa: 'قاهره', en: 'Cairo' },
  baghdad: { fa: 'بغداد', en: 'Baghdad' },
  damascus: { fa: 'دمشق', en: 'Damascus' },
  beirut: { fa: 'بیروت', en: 'Beirut' },
  amman: { fa: 'امان', en: 'Amman' },
  doha: { fa: 'دوحه', en: 'Doha' },
  riyadh: { fa: 'ریاض', en: 'Riyadh' },
  jeddah: { fa: 'جده', en: 'Jeddah' },
  mecca: { fa: 'مکه', en: 'Mecca' },
  medina: { fa: 'مدینه', en: 'Medina' },
  ankara: { fa: 'آنکارا', en: 'Ankara' },
  izmir: { fa: 'ازمیر', en: 'Izmir' },
  baku: { fa: 'باکو', en: 'Baku' },
  yerevan: { fa: 'ایروان', en: 'Yerevan' },
  tbilisi: { fa: 'تفلیس', en: 'Tbilisi' },
  tashkent: { fa: 'تاشکند', en: 'Tashkent' },
  kabul: { fa: 'کابل', en: 'Kabul' },
  karachi: { fa: 'کراچی', en: 'Karachi' },
  lahore: { fa: 'لاهور', en: 'Lahore' },
  islamabad: { fa: 'اسلام‌آباد', en: 'Islamabad' },
  delhi: { fa: 'دهلی', en: 'Delhi' },
  mumbai: { fa: 'بمبئی', en: 'Mumbai' },
  bangkok: { fa: 'بانکوک', en: 'Bangkok' },
  singapore: { fa: 'سنگاپور', en: 'Singapore' },
  'hong kong': { fa: 'هنگ‌کنگ', en: 'Hong Kong' },
  seoul: { fa: 'سئول', en: 'Seoul' },
  shanghai: { fa: 'شانگهای', en: 'Shanghai' },
  melbourne: { fa: 'ملبورن', en: 'Melbourne' },
  auckland: { fa: 'اوکلند', en: 'Auckland' },
  'mexico city': { fa: 'مکزیکوسیتی', en: 'Mexico City' },
  'sao paulo': { fa: 'سائوپائولو', en: 'São Paulo' },
  'buenos aires': { fa: 'بوئنوس‌آیرس', en: 'Buenos Aires' },
  dublin: { fa: 'دوبلین', en: 'Dublin' },
  brussels: { fa: 'بروکسل', en: 'Brussels' },
  zurich: { fa: 'زوریخ', en: 'Zurich' },
  geneva: { fa: 'ژنو', en: 'Geneva' },
  munich: { fa: 'مونیخ', en: 'Munich' },
  hamburg: { fa: 'هامبورگ', en: 'Hamburg' },
  barcelona: { fa: 'بارسلونا', en: 'Barcelona' },
  lisbon: { fa: 'لیسبون', en: 'Lisbon' },
  warsaw: { fa: 'ورشو', en: 'Warsaw' },
  prague: { fa: 'پراگ', en: 'Prague' },
  budapest: { fa: 'بوداپست', en: 'Budapest' },
  kyiv: { fa: 'کی‌یف', en: 'Kyiv' },
  'saint petersburg': { fa: 'سن‌پترزبورگ', en: 'Saint Petersburg' },
}

/** Latin key (lowercased, diacritics stripped) → fa/en names. */
const COUNTRY_NAMES: Record<string, { fa: string; en: string }> = {
  iran: { fa: 'ایران', en: 'Iran' },
  'united states': { fa: 'ایالات متحده', en: 'United States' },
  usa: { fa: 'ایالات متحده', en: 'United States' },
  'united kingdom': { fa: 'بریتانیا', en: 'United Kingdom' },
  uk: { fa: 'بریتانیا', en: 'United Kingdom' },
  france: { fa: 'فرانسه', en: 'France' },
  germany: { fa: 'آلمان', en: 'Germany' },
  turkey: { fa: 'ترکیه', en: 'Turkey' },
  'united arab emirates': { fa: 'امارات متحده عربی', en: 'United Arab Emirates' },
  uae: { fa: 'امارات متحده عربی', en: 'United Arab Emirates' },
  canada: { fa: 'کانادا', en: 'Canada' },
  china: { fa: 'چین', en: 'China' },
  japan: { fa: 'ژاپن', en: 'Japan' },
  russia: { fa: 'روسیه', en: 'Russia' },
  italy: { fa: 'ایتالیا', en: 'Italy' },
  spain: { fa: 'اسپانیا', en: 'Spain' },
  netherlands: { fa: 'هلند', en: 'Netherlands' },
  sweden: { fa: 'سوئد', en: 'Sweden' },
  norway: { fa: 'نروژ', en: 'Norway' },
  denmark: { fa: 'دانمارک', en: 'Denmark' },
  finland: { fa: 'فنلاند', en: 'Finland' },
  austria: { fa: 'اتریش', en: 'Austria' },
  switzerland: { fa: 'سوئیس', en: 'Switzerland' },
  belgium: { fa: 'بلژیک', en: 'Belgium' },
  ireland: { fa: 'ایرلند', en: 'Ireland' },
  poland: { fa: 'لهستان', en: 'Poland' },
  greece: { fa: 'یونان', en: 'Greece' },
  egypt: { fa: 'مصر', en: 'Egypt' },
  iraq: { fa: 'عراق', en: 'Iraq' },
  syria: { fa: 'سوریه', en: 'Syria' },
  lebanon: { fa: 'لبنان', en: 'Lebanon' },
  jordan: { fa: 'اردن', en: 'Jordan' },
  qatar: { fa: 'قطر', en: 'Qatar' },
  'saudi arabia': { fa: 'عربستان سعودی', en: 'Saudi Arabia' },
  armenia: { fa: 'ارمنستان', en: 'Armenia' },
  azerbaijan: { fa: 'آذربایجان', en: 'Azerbaijan' },
  georgia: { fa: 'گرجستان', en: 'Georgia' },
  afghanistan: { fa: 'افغانستان', en: 'Afghanistan' },
  pakistan: { fa: 'پاکستان', en: 'Pakistan' },
  india: { fa: 'هند', en: 'India' },
  thailand: { fa: 'تایلند', en: 'Thailand' },
  singapore: { fa: 'سنگاپور', en: 'Singapore' },
  'south korea': { fa: 'کره جنوبی', en: 'South Korea' },
  australia: { fa: 'استرالیا', en: 'Australia' },
  'new zealand': { fa: 'نیوزیلند', en: 'New Zealand' },
  brazil: { fa: 'برزیل', en: 'Brazil' },
  argentina: { fa: 'آرژانتین', en: 'Argentina' },
  mexico: { fa: 'مکزیک', en: 'Mexico' },
  ukraine: { fa: 'اوکراین', en: 'Ukraine' },
}

function normalizeLatinName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
}

/** Persian spellings sometimes use the Arabic letters ي / ك — normalize
 * to the Persian ی / ک before a reverse lookup. */
function normalizePersianName(name: string): string {
  return name.trim().replace(/\u064A/g, '\u06CC').replace(/\u0643/g, '\u06A9')
}

/** Reverse lookup (fa → entry) built once from each map. */
function reverseMap(map: Record<string, { fa: string; en: string }>): Map<string, { fa: string; en: string }> {
  const out = new Map<string, { fa: string; en: string }>()
  for (const entry of Object.values(map)) out.set(normalizePersianName(entry.fa), entry)
  return out
}

const CITY_NAMES_BY_FA = reverseMap(CITY_NAMES)
const COUNTRY_NAMES_BY_FA = reverseMap(COUNTRY_NAMES)

function localizeName(
  name: string,
  lang: Lang,
  byLatin: Record<string, { fa: string; en: string }>,
  byFa: Map<string, { fa: string; en: string }>,
  datasetEntry?: { name: string; nameFa: string } | null,
): string {
  const trimmed = name.trim()
  if (!trimmed) return name
  // The bundled location dataset is the first authority: every city
  // the cascade can pick (and every country) has fa + en names there.
  if (datasetEntry) return displayName(datasetEntry, lang === 'fa' ? 'fa' : 'en')
  const entry = byLatin[normalizeLatinName(trimmed)] ?? byFa.get(normalizePersianName(trimmed))
  if (!entry) return trimmed
  return lang === 'fa' ? entry.fa : entry.en
}

/** City name in the UI language (dataset first, map fallback). */
export function localizeCityName(name: string, lang: Lang): string {
  return localizeName(name, lang, CITY_NAMES, CITY_NAMES_BY_FA, findCityAnywhere(name))
}

/** Country name in the UI language (dataset first, map fallback). */
export function localizeCountryName(name: string, lang: Lang): string {
  return localizeName(name, lang, COUNTRY_NAMES, COUNTRY_NAMES_BY_FA, findCountryByName(name))
}

/**
 * Display form of a weather location in the UI language:
 * «تهران، ایران» in fa, «Tehran, Iran» in en. The stored record is
 * untouched — only the rendered string is localized.
 */
export function formatWeatherLocation(location: WeatherLocation, lang: Lang): string {
  const city = localizeCityName(location.city, lang)
  if (!location.country) return city
  return lang === 'fa'
    ? `${city}، ${localizeCountryName(location.country, lang)}`
    : `${city}, ${localizeCountryName(location.country, lang)}`
}

const PROFILE_LOCATION_KEY = 'autods.weather.profile'
const DEFAULT_LOCATION_KEY = 'autods.weather.default'

function validLocation(value: unknown): WeatherLocation | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (
    typeof v.city !== 'string' ||
    typeof v.country !== 'string' ||
    typeof v.latitude !== 'number' ||
    typeof v.longitude !== 'number' ||
    !Number.isFinite(v.latitude) ||
    !Number.isFinite(v.longitude) ||
    v.latitude < -90 ||
    v.latitude > 90 ||
    v.longitude < -180 ||
    v.longitude > 180
  ) {
    return null
  }
  return {
    city: v.city,
    country: v.country,
    latitude: v.latitude,
    longitude: v.longitude,
  }
}

function readStored(key: string): WeatherLocation | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    return validLocation(JSON.parse(raw))
  } catch {
    return null
  }
}

function writeStored(key: string, loc: WeatherLocation | null): void {
  if (typeof window === 'undefined') return
  if (loc === null) window.localStorage.removeItem(key)
  else window.localStorage.setItem(key, JSON.stringify(loc))
}

function serverSyncAllowed(): boolean {
  if (typeof window === 'undefined') return false
  if (isDemoMode() || isMockMode()) return false
  return getToken() !== null
}

function locationToPrefs(loc: WeatherLocation | null): Record<string, unknown> {
  return {
    ...getCurrentThemePrefs(),
    calendar_system: getStoredCalendarSystem(),
    weather_city: loc?.city ?? null,
    weather_country: loc?.country ?? null,
    weather_latitude: loc?.latitude ?? null,
    weather_longitude: loc?.longitude ?? null,
  }
}

/** The admin's own stored city, or null when none is set. */
export function getStoredProfileLocation(): WeatherLocation | null {
  return readStored(PROFILE_LOCATION_KEY)
}

/** Local-only cache of the profile location (used after a server sync
 * so the value survives without a PUT back to the server). */
export function cacheProfileLocation(loc: WeatherLocation | null): void {
  writeStored(PROFILE_LOCATION_KEY, loc)
}

/**
 * Persist the admin's own city: localStorage always (demo fallback),
 * plus a server PUT with the full preferences object in real mode.
 * Passing null clears the stored city (falls back to the default).
 */
export function saveProfileLocation(loc: WeatherLocation | null): void {
  writeStored(PROFILE_LOCATION_KEY, loc)
  if (!serverSyncAllowed()) return
  apiPut('/users/me/preferences', locationToPrefs(loc)).catch(() => undefined)
}

/** Pull the server profile location; null when unavailable (demo/mock
 * mode, no token, fetch failure, or no location stored server-side) —
 * the local value stays untouched. */
export async function loadProfileLocationFromServer(): Promise<WeatherLocation | null> {
  if (!serverSyncAllowed()) return null
  try {
    const { data } = await apiGet<{
      weather_city?: unknown
      weather_country?: unknown
      weather_latitude?: unknown
      weather_longitude?: unknown
    }>('/users/me/preferences')
    return validLocation({
      city: data?.weather_city,
      country: data?.weather_country,
      latitude: data?.weather_latitude,
      longitude: data?.weather_longitude,
    })
  } catch {
    return null
  }
}

/** The main admin's default city (Settings), localStorage only. */
export function getStoredDefaultLocation(): WeatherLocation | null {
  return readStored(DEFAULT_LOCATION_KEY)
}

/** Store the Settings default city (localStorage only; the Settings
 * section agent owns the server-side PUT). */
export function saveDefaultLocation(loc: WeatherLocation | null): void {
  writeStored(DEFAULT_LOCATION_KEY, loc)
}

/**
 * Effective location: the admin's own city wins, then the Settings
 * default, then Tehran when no city is set anywhere (user, 2026-12-02).
 */
export function resolveLocation(
  profile: WeatherLocation | null,
  def: WeatherLocation | null,
): WeatherLocation {
  return profile ?? def ?? TEHRAN_LOCATION
}
