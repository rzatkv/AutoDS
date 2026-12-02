// Shared city search for the weather location pickers (Profile +
// Settings, user 2026-12-02): debounced suggestions from the Open-Meteo
// geocoding API via searchCities(). The city MUST come from a
// suggestion — coordinates are required for the weather fetch, so there
// is no free-text save. When the geocoding fetch fails (or returns
// nothing for a non-empty query) the translated unavailable note shows
// and the parent disables its save button via onUnavailable.
import { useEffect, useRef, useState } from 'react'
import { searchCities, type CitySuggestion, type WeatherLocation } from '../weather'
import { t, type Lang } from '../i18n'

const SEARCH_DEBOUNCE_MS = 300

export type CitySearchProps = {
  lang: Lang
  /** A suggestion was picked (coordinates included). */
  onSelect: (location: WeatherLocation) => void
  /** The query changed after a pick, so the previous selection is stale. */
  onClear?: () => void
  /** Search availability changed (failure / no results for a non-empty query). */
  onUnavailable?: (unavailable: boolean) => void
  inputTestId?: string
  listTestId?: string
}

function toLocation(suggestion: CitySuggestion): WeatherLocation {
  return {
    city: suggestion.name,
    country: suggestion.country,
    latitude: suggestion.latitude,
    longitude: suggestion.longitude,
  }
}

export function CitySearch({
  lang,
  onSelect,
  onClear,
  onUnavailable,
  inputTestId = 'city-search-input',
  listTestId = 'city-search-list',
}: CitySearchProps) {
  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<CitySuggestion[]>([])
  const [searching, setSearching] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [open, setOpen] = useState(false)
  const requestId = useRef(0)
  const selected = useRef(false)
  const unavailableRef = useRef(false)

  function reportUnavailable(value: boolean) {
    if (unavailableRef.current === value) return
    unavailableRef.current = value
    setUnavailable(value)
    onUnavailable?.(value)
  }

  useEffect(() => {
    const trimmed = query.trim()
    if (!trimmed) {
      setSuggestions([])
      setSearching(false)
      setOpen(false)
      reportUnavailable(false)
      return undefined
    }
    setSearching(true)
    const id = ++requestId.current
    const timer = setTimeout(() => {
      searchCities(trimmed, lang === 'fa' ? 'fa' : 'en')
        .then((results) => {
          if (requestId.current !== id) return
          setSuggestions(results)
          setSearching(false)
          setOpen(results.length > 0)
          // searchCities never throws (it returns [] on failure), so
          // an empty result for a non-empty query covers both the
          // failed fetch and the no-match case.
          reportUnavailable(results.length === 0)
        })
    }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, lang])

  function pick(suggestion: CitySuggestion) {
    selected.current = true
    setQuery(suggestion.country ? `${suggestion.name}, ${suggestion.country}` : suggestion.name)
    setSuggestions([])
    setOpen(false)
    reportUnavailable(false)
    onSelect(toLocation(suggestion))
  }

  function changeQuery(value: string) {
    if (selected.current) {
      selected.current = false
      onClear?.()
    }
    setQuery(value)
  }

  return (
    <div className="form-group">
      <label htmlFor={inputTestId}>{t(lang, 'weatherCity')}</label>
      <input
        id={inputTestId}
        data-testid={inputTestId}
        value={query}
        onChange={(event) => changeQuery(event.target.value)}
        placeholder={t(lang, 'weatherCityPlaceholder')}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={listTestId}
      />
      {searching && (
        <p className="settings-meta" data-testid="city-search-searching">{t(lang, 'weatherSearching')}</p>
      )}
      {!searching && unavailable && query.trim() && (
        <p className="settings-meta" data-testid="city-search-unavailable" role="note">
          {t(lang, 'weatherSearchUnavailable')}
        </p>
      )}
      {open && suggestions.length > 0 && (
        <ul data-testid={listTestId} role="listbox" className="city-search-list">
          {suggestions.map((suggestion) => (
            <li key={`${suggestion.name}|${suggestion.country}|${suggestion.latitude}|${suggestion.longitude}`} role="option" aria-selected="false">
              <button
                type="button"
                data-testid="city-search-option"
                onClick={() => pick(suggestion)}
              >
                {suggestion.country ? `${suggestion.name}, ${suggestion.country}` : suggestion.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
