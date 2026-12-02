import { useEffect, useState } from 'react'
import { ChangePasswordSection } from '../components/ChangePasswordSection'
import { CitySearch } from '../components/CitySearch'
import { ConnectedAccountsSection } from '../components/ConnectedAccountsSection'
import { TwoFactorSection } from '../components/TwoFactorSection'
import { useApp } from '../context'
import { t, type Lang, type TranslationKey } from '../i18n'
import {
  cacheProfileLocation,
  getStoredDefaultLocation,
  getStoredProfileLocation,
  loadProfileLocationFromServer,
  resolveLocation,
  saveProfileLocation,
} from '../locationPrefs'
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


function formatLocation(location: WeatherLocation): string {
  return location.country ? `${location.city}, ${location.country}` : location.city
}

/** Weather location (user, 2026-12-02) — the ONE editable section on
 * this otherwise read-only page. Each admin picks their own city +
 * country for the seasonal/live-weather background; clearing it falls
 * back to the Settings default, and with no city anywhere the
 * background uses Tehran. A save dispatches
 * 'autods-weather-location-change' so the background refetches
 * immediately instead of waiting for the next refresh. */
function WeatherLocationSection({ lang }: { lang: Lang }) {
  const [profileLoc, setProfileLoc] = useState<WeatherLocation | null>(() => getStoredProfileLocation())
  const [defaultLoc, setDefaultLoc] = useState<WeatherLocation | null>(() => getStoredDefaultLocation())
  const [selected, setSelected] = useState<WeatherLocation | null>(null)
  const [searchUnavailable, setSearchUnavailable] = useState(false)
  const [saved, setSaved] = useState(false)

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
    if (!selected || searchUnavailable) return
    saveProfileLocation(selected)
    setProfileLoc(selected)
    setSaved(true)
    window.dispatchEvent(new Event('autods-weather-location-change'))
  }

  function clear() {
    saveProfileLocation(null)
    setProfileLoc(null)
    setSelected(null)
    setSaved(true)
    window.dispatchEvent(new Event('autods-weather-location-change'))
  }

  return (
    <section data-testid="profile-weather-section" className="glass-card profile-card" aria-label={t(lang, 'weatherLocation')}>
      <h3>{t(lang, 'weatherLocation')}</h3>
      <p className="settings-meta" data-testid="profile-weather-current">
        {isTehranFallback
          ? `${formatLocation(TEHRAN_LOCATION)} — ${sourceLabel}`
          : sourceLabel
            ? `${formatLocation(effective)} — ${sourceLabel}`
            : formatLocation(effective)}
      </p>
      <CitySearch
        lang={lang}
        onSelect={(location) => { setSelected(location); setSaved(false) }}
        onClear={() => { setSelected(null); setSaved(false) }}
        onUnavailable={setSearchUnavailable}
        inputTestId="profile-weather-city-search"
        listTestId="profile-weather-city-list"
      />
      <div className="toolbar">
        <button
          data-testid="profile-weather-save"
          type="button"
          className="btn-primary"
          disabled={!selected || searchUnavailable}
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
          <TwoFactorSection lang={lang} />
          <WeatherLocationSection lang={lang} />
          <ConnectedAccountsSection lang={lang} />
          <ChangePasswordSection lang={lang} />
        </div>
      </div>
    </>
  )
}
