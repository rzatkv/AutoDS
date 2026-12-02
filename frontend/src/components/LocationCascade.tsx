// Cascading weather-location picker (user, 2026-12-02): THREE DROPDOWNS
// — Country → Province → City — replacing the CitySearch free-text
// search. The admin may not know how to type the city name, so there
// is NO typing anywhere in the picker: every option comes from the
// bundled offline dataset (locationData.ts), never from a live search
// call. Selecting a country resets province/city; selecting a province
// resets the city. A city pick reports the stored location (Latin
// city/country + coordinates); nothing is persisted here — the parent
// saves on its Save button (Profile) / form submit (Settings), exactly
// like the old picker. Labels are Persian in the fa UI (dataset fa
// names), Latin in the en UI.
import { useEffect, useState } from 'react'
import {
  displayName, findCityByName, findCityInCountry, findCountryByName,
  locationFromEntry, LOCATION_COUNTRIES,
  type LocationCity, type LocationCountry,
} from '../locationData'
import { t, type Lang } from '../i18n'
import type { WeatherLocation } from '../weather'

/** A GPS-detected city that is not in the dataset: offered as an extra
 * option in its province's city list so the dropdowns stay truthful
 * about what was detected and saved. */
export type DetectedCityOption = {
  /** Latin canonical country name (matches the dataset entry). */
  countryName: string
  /** Latin canonical province name (matches the dataset entry). */
  provinceName: string
  city: LocationCity
}

export type LocationCascadeProps = {
  lang: Lang
  /** Stored location to preselect (the admin's own city / the Settings
   * default). Null clears the three dropdowns. */
  value?: WeatherLocation | null
  /** A city was picked (coordinates included). */
  onSelect: (location: WeatherLocation) => void
  /** The selection became incomplete (country/province changed). */
  onClear?: () => void
  /** GPS-detected city outside the dataset (Profile detect only). */
  extraCity?: DetectedCityOption | null
  testIds?: { country: string; province: string; city: string }
}

export function LocationCascade({
  lang, value, onSelect, onClear, extraCity, testIds,
}: LocationCascadeProps) {
  const [countryCode, setCountryCode] = useState('')
  const [provinceName, setProvinceName] = useState('')
  const [cityName, setCityName] = useState('')

  const country: LocationCountry | undefined =
    LOCATION_COUNTRIES.find((c) => c.code === countryCode)
  const provinces = country?.provinces ?? []
  const province = provinces.find((p) => p.name === provinceName)
  const cities: LocationCity[] = province ? [...province.cities] : []
  // The detected city belongs to this province — offer it alongside
  // the dataset cities (it is already selected when it came from Detect).
  if (
    extraCity && province && country &&
    extraCity.countryName === country.name && extraCity.provinceName === province.name &&
    !cities.some((c) => c.name === extraCity.city.name)
  ) {
    cities.push(extraCity.city)
  }

  // Preselect from the stored value (mount, clear, GPS detect): resolve
  // the stored country + city to its dataset path. A stored city the
  // dataset does not know leaves the manual selection alone — the
  // current-location line above still shows it, localized.
  const valueCity = value?.city ?? null
  const valueCountry = value?.country ?? null
  useEffect(() => {
    if (!valueCity || !valueCountry) {
      setCountryCode('')
      setProvinceName('')
      setCityName('')
      return
    }
    const found = findCityInCountry(valueCountry, valueCity)
    if (found) {
      setCountryCode(found.country.code)
      setProvinceName(found.province.name)
      setCityName(found.city.name)
      return
    }
    if (
      extraCity && valueCity === extraCity.city.name && valueCountry === extraCity.countryName
    ) {
      const extraCountry = findCountryByName(extraCity.countryName)
      if (extraCountry) {
        setCountryCode(extraCountry.code)
        setProvinceName(extraCity.provinceName)
        setCityName(extraCity.city.name)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valueCity, valueCountry, extraCity])

  function pickCountry(code: string) {
    setCountryCode(code)
    setProvinceName('')
    setCityName('')
    onClear?.()
  }

  function pickProvince(name: string) {
    setProvinceName(name)
    setCityName('')
    onClear?.()
  }

  function pickCity(name: string) {
    setCityName(name)
    if (!country || !province) return
    const picked =
      cities.find((c) => c.name === name) ?? findCityByName(province, name)
    if (!picked) return
    onSelect(locationFromEntry(country, picked))
  }

  const ids = {
    country: testIds?.country ?? 'location-country-select',
    province: testIds?.province ?? 'location-province-select',
    city: testIds?.city ?? 'location-city-select',
  }

  return (
    <div className="location-cascade">
      <div className="form-group">
        <label htmlFor={ids.country}>{t(lang, 'weatherCountry')}</label>
        <select
          id={ids.country}
          data-testid={ids.country}
          value={countryCode}
          onChange={(event) => pickCountry(event.target.value)}
        >
          <option value="">{t(lang, 'weatherSelectCountry')}</option>
          {LOCATION_COUNTRIES.map((c) => (
            <option key={c.code} value={c.code}>{displayName(c, lang)}</option>
          ))}
        </select>
      </div>
      <div className="form-group">
        <label htmlFor={ids.province}>{t(lang, 'weatherProvince')}</label>
        <select
          id={ids.province}
          data-testid={ids.province}
          value={provinceName}
          disabled={!country}
          onChange={(event) => pickProvince(event.target.value)}
        >
          <option value="">{t(lang, 'weatherSelectProvince')}</option>
          {provinces.map((p) => (
            <option key={p.name} value={p.name}>{displayName(p, lang)}</option>
          ))}
        </select>
      </div>
      <div className="form-group">
        <label htmlFor={ids.city}>{t(lang, 'weatherCity')}</label>
        <select
          id={ids.city}
          data-testid={ids.city}
          value={cityName}
          disabled={!province}
          onChange={(event) => pickCity(event.target.value)}
        >
          <option value="">{t(lang, 'weatherSelectCity')}</option>
          {cities.map((c) => (
            <option key={c.name} value={c.name}>{displayName(c, lang)}</option>
          ))}
        </select>
      </div>
    </div>
  )
}
