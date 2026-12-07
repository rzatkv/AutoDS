import { useEffect, useState } from 'react'
import { ActiveSessionsSection } from '../components/ActiveSessionsSection'
import { ChangePasswordSection } from '../components/ChangePasswordSection'
import { ConnectedAccountsSection } from '../components/ConnectedAccountsSection'
import { LocationCascade, type DetectedCityOption } from '../components/LocationCascade'
import { TwoFactorSection } from '../components/TwoFactorSection'
import { useApp } from '../context'
import { t, type Lang, type TranslationKey } from '../i18n'
import {
  findCityByName, findCountryByName, findProvinceByName,
} from '../locationData'
import {
  cacheProfileLocation,
  formatWeatherLocation,
  getStoredDefaultLocation,
  getStoredProfileLocation,
  loadProfileLocationFromServer,
  resolveLocation,
  saveProfileLocation,
} from '../locationPrefs'
import { getGpsCoordinates, reverseGeocode, type DetectedPlace } from '../reverseGeocode'
import { TEHRAN_LOCATION, type WeatherLocation } from '../weather'
import { PageIntro } from './shared'

/** Role codes (e.g. 'super_admin') shown as translated labels;
 * genuinely unknown codes fall back to the raw value. */
const ROLE_LABEL: Record<string, TranslationKey> = {
  super_admin: 'roleSuperAdmin',
  operator: 'roleOperator',
  viewer: 'roleViewer',
  client: 'roleClient',
}


/** Weather location (user, 2026-12-02) — the ONE editable section on
 * this otherwise read-only page. Each admin picks their own city +
 * country for the seasonal/live-weather background via three cascading
 * dropdowns (Country → Province → City, bundled dataset, no typing);
 * clearing it falls back to the Settings default, and with no city
 * anywhere the background uses Tehran. The Detect button reads the
 * browser GPS (prompt only on tap) and reverse-geocodes it to fill +
 * save the location. A save dispatches
 * 'autods-weather-location-change' so the background refetches
 * immediately instead of waiting for the next refresh. */
function WeatherLocationSection({ lang }: { lang: Lang }) {
  const [profileLoc, setProfileLoc] = useState<WeatherLocation | null>(() => getStoredProfileLocation())
  const [defaultLoc, setDefaultLoc] = useState<WeatherLocation | null>(() => getStoredDefaultLocation())
  const [selected, setSelected] = useState<WeatherLocation | null>(null)
  const [saved, setSaved] = useState(false)
  const [detecting, setDetecting] = useState(false)
  const [detectError, setDetectError] = useState<TranslationKey | null>(null)
  const [detected, setDetected] = useState(false)
  const [extraCity, setExtraCity] = useState<DetectedCityOption | null>(null)

  // Real mode: the server value wins after login (same split as the
  // theme/calendar prefs); in demo/mock mode this is a no-op null.
  useEffect(() => {
    let cancelled = false
    loadProfileLocationFromServer().then((loc) => {
      if (cancelled || !loc) return
      cacheProfileLocation(loc)
      setProfileLoc(loc)
    })
    return () => { cancelled = true }
  }, [])

  // The Settings default can change while this page is open (same
  // event the saves dispatch) — re-read it so the fallback line stays
  // current.
  useEffect(() => {
    const refresh = () => setDefaultLoc(getStoredDefaultLocation())
    window.addEventListener('autods-weather-location-change', refresh)
    return () => window.removeEventListener('autods-weather-location-change', refresh)
  }, [])

  const effective = resolveLocation(profileLoc, defaultLoc)
  const sourceLabel = profileLoc
    ? null
    : defaultLoc
      ? t(lang, 'weatherUsingDefault')
      : t(lang, 'weatherUsingTehran')
  const isTehranFallback = !profileLoc && !defaultLoc

  function save() {
    if (!selected) return
    saveProfileLocation(selected)
    setProfileLoc(selected)
    setSaved(true)
    setDetected(false)
    window.dispatchEvent(new Event('autods-weather-location-change'))
  }

  function clear() {
    saveProfileLocation(null)
    setProfileLoc(null)
    setSelected(null)
    setExtraCity(null)
    setSaved(true)
    setDetected(false)
    setDetectError(null)
    window.dispatchEvent(new Event('autods-weather-location-change'))
  }

  /**
   * Match a reverse-geocoded place to the bundled dataset. The stored
   * location always carries the GPS coordinates (more precise than the
   * dataset city centre) and the canonical Latin names when the place
   * resolves to a dataset city. A detected city outside the dataset
   * is kept with its detected names + GPS coordinates and offered as
   * an extra option in its province's city list. Null when the country
   * cannot be matched at all — nothing is saved then.
   */
  function matchDetectedPlace(
    place: DetectedPlace, latitude: number, longitude: number,
  ): { location: WeatherLocation; extraCity?: DetectedCityOption } | null {
    const countryEntry =
      findCountryByName(place.country) ??
      (place.countryCode ? findCountryByName(place.countryCode) : null)
    if (!countryEntry) return null
    const provinceEntry = place.state ? findProvinceByName(countryEntry, place.state) : null
    if (provinceEntry) {
      const cityEntry = place.city ? findCityByName(provinceEntry, place.city) : null
      if (cityEntry) {
        return {
          location: { city: cityEntry.name, country: countryEntry.name, latitude, longitude },
        }
      }
      return {
        location: { city: place.city, country: countryEntry.name, latitude, longitude },
        extraCity: {
          countryName: countryEntry.name,
          provinceName: provinceEntry.name,
          city: { name: place.city, nameFa: place.city, latitude, longitude },
        },
      }
    }
    // Province unknown — the city may still resolve in another
    // province of the same country.
    if (place.city) {
      for (const p of countryEntry.provinces) {
        const cityEntry = findCityByName(p, place.city)
        if (cityEntry) {
          return {
            location: { city: cityEntry.name, country: countryEntry.name, latitude, longitude },
          }
        }
      }
    }
    return null
  }

  /** GPS auto-detect (user, 2026-12-02): GPS prompt only on tap, never
   * on load. On success the dropdowns fill, the location saves at once
   * and the confirmation shows. On ANY failure a translated message
   * shows and nothing is saved — the dropdowns stay for manual pick. */
  async function detect() {
    if (detecting) return
    setDetecting(true)
    setDetectError(null)
    setDetected(false)
    setSaved(false)
    const gps = await getGpsCoordinates()
    if (!gps.ok) {
      setDetecting(false)
      setDetectError(
        gps.reason === 'denied' ? 'weatherDetectDenied'
        : gps.reason === 'unsupported' ? 'weatherDetectUnsupported'
        : 'weatherDetectFailed',
      )
      return
    }
    const place = await reverseGeocode(gps.latitude, gps.longitude)
    const resolved = place
      ? matchDetectedPlace(place, gps.latitude, gps.longitude)
      : null
    if (!resolved) {
      setDetecting(false)
      setDetectError('weatherDetectFailed')
      return
    }
    setExtraCity(resolved.extraCity ?? null)
    setSelected(resolved.location)
    saveProfileLocation(resolved.location)
    setProfileLoc(resolved.location)
    setDetecting(false)
    setDetected(true)
    window.dispatchEvent(new Event('autods-weather-location-change'))
  }

  return (
    <section data-testid="profile-weather-section" className="glass-card profile-card" aria-label={t(lang, 'weatherLocation')}>
      <h3>{t(lang, 'weatherLocation')}</h3>
      <p className="settings-meta" data-testid="profile-weather-current">
        {isTehranFallback
          ? `${formatWeatherLocation(TEHRAN_LOCATION, lang)} — ${sourceLabel}`
          : sourceLabel
            ? `${formatWeatherLocation(effective, lang)} — ${sourceLabel}`
            : formatWeatherLocation(effective, lang)}
      </p>
      <LocationCascade
        lang={lang}
        value={profileLoc}
        onSelect={(location) => { setSelected(location); setSaved(false); setDetected(false) }}
        onClear={() => { setSelected(null); setSaved(false); setDetected(false) }}
        extraCity={extraCity}
        testIds={{
          country: 'profile-weather-country',
          province: 'profile-weather-province',
          city: 'profile-weather-city',
        }}
      />
      <div className="toolbar">
        <button
          data-testid="profile-weather-detect"
          type="button"
          className="btn-ghost"
          disabled={detecting}
          onClick={() => { void detect() }}
        >
          {t(lang, detecting ? 'weatherDetecting' : 'weatherDetect')}
        </button>
        <button
          data-testid="profile-weather-save"
          type="button"
          className="btn-primary"
          disabled={!selected}
          onClick={save}
        >
          {t(lang, 'save')}
        </button>
        <button
          data-testid="profile-weather-clear"
          type="button"
          className="btn-ghost"
          disabled={!profileLoc && !selected}
          onClick={clear}
        >
          {t(lang, 'weatherClearLocation')}
        </button>
      </div>
      {detected && <p data-testid="profile-weather-detected" className="success-message">{t(lang, 'weatherDetected')}</p>}
      {detectError && <p data-testid="profile-weather-detect-error" role="alert" className="error-message">{t(lang, detectError)}</p>}
      {saved && <p data-testid="profile-weather-saved" className="success-message">{t(lang, 'weatherSaved')}</p>}
    </section>
  )
}


export function ProfilePage() {
  const { lang, user } = useApp()
  // Gradient avatar circle with initials, name + role
  // badge + email in the header, then the account fields as a labelled
  // read-only form inside a glass card. AutoDS has no profile-update
  // endpoint and no OAuth, so the fields stay read-only — the same
  // data as before, presented the same way. Two-factor authentication
  // (TOTP authenticator app) lives in the section below.
  const name = user?.username || '—'
  const roleKey = user?.role ? ROLE_LABEL[user.role] : undefined
  const roleLabel = roleKey ? t(lang, roleKey) : (user?.role ?? '')
  const initials = name
    .split(/[@\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('') || '?'
  return (
    <>
      <PageIntro title={t(lang, 'profile')} />
      <div className="profile-container col-span-full">
        <div className="profile-cards">
          <div className="profile-column">
          <section data-testid="profile-card" className="glass-card profile-card" aria-label={t(lang, 'profile')}>
            <h3>{t(lang, 'profile')}</h3>
            <div className="avatar-row">
              <span className="avatar-preview" aria-hidden="true">
                <span className="avatar-initials">{initials}</span>
              </span>
              <div className="avatar-name">
                <span className="avatar-name-text">{name}</span>
                {user?.role && <span className="badge badge-accent">{roleLabel}</span>}
                {user?.email && <span className="avatar-email">{user.email}</span>}
              </div>
            </div>
            <form className="profile-form" onSubmit={(event) => event.preventDefault()}>
              <label className="field-label" htmlFor="profile-username">{t(lang, 'username')}</label>
              <input id="profile-username" type="text" value={user?.username || ''} readOnly />
              <label className="field-label" htmlFor="profile-email">{t(lang, 'email')}</label>
              <input id="profile-email" type="email" value={user?.email || ''} readOnly />
              <label className="field-label" htmlFor="profile-role">{t(lang, 'role')}</label>
              <input id="profile-role" type="text" value={roleLabel} readOnly />
              <label className="field-label" htmlFor="profile-language">{t(lang, 'language')}</label>
              <input id="profile-language" type="text" value={lang.toUpperCase()} readOnly />
            </form>
          </section>
          <ChangePasswordSection lang={lang} />
          <WeatherLocationSection lang={lang} />
          </div>
          <div className="profile-column">
          <TwoFactorSection lang={lang} />
          <ConnectedAccountsSection lang={lang} />
          <ActiveSessionsSection lang={lang} />
          </div>
        </div>
      </div>
    </>
  )
}
