import { apiGet } from '../api'
import { API_ROUTES_SNAPSHOT } from '../apiSnapshot'
import { useApp } from '../context'
import { t } from '../i18n'
import { PageIntro } from './shared'
import { useEffect, useMemo, useState } from 'react'

type RouteRow = { method: string; path: string; summary: string; tag: string }

type OpenApiSpec = {
  paths?: Record<string, Record<string, { summary?: string; tags?: string[]; operationId?: string }>>
}

/** Turn a DRF-generated OpenAPI spec into route rows. */
function rowsFromSpec(spec: OpenApiSpec): RouteRow[] {
  const rows: RouteRow[] = []
  for (const [path, methods] of Object.entries(spec.paths ?? {})) {
    for (const [method, op] of Object.entries(methods)) {
      if (!op || typeof op !== 'object') continue
      rows.push({
        method: method.toUpperCase(),
        path,
        summary: op.summary || op.operationId || '',
        tag: op.tags?.[0] || path.split('/')[3] || 'misc',
      })
    }
  }
  return rows
}

/**
 * In-panel API documentation (§15), built from the live OpenAPI spec
 * (GET /api/v1/openapi.json — DRF's built-in schema generator, see
 * backend autods_project/urls.py). In demo mode the spec endpoint is
 * not reachable through the mock, so the page falls back to the static
 * snapshot extracted from the backend URL table (src/apiSnapshot.ts,
 * generated 2026-11-30) and says so — no routes are hand-written.
 */
export function ApiDocsPage() {
  const { lang } = useApp()
  const [routes, setRoutes] = useState<RouteRow[]>(API_ROUTES_SNAPSHOT)
  const [live, setLive] = useState(false)
  const [query, setQuery] = useState('')

  useEffect(() => {
    let cancelled = false
    apiGet<OpenApiSpec>('/openapi.json')
      .then((result) => {
        if (cancelled) return
        const rows = rowsFromSpec(result.data)
        if (rows.length > 0) {
          setRoutes(rows)
          setLive(true)
        }
      })
      .catch(() => {
        // Demo / unreachable backend: keep the static snapshot.
      })
    return () => { cancelled = true }
  }, [])

  const q = query.trim().toLowerCase()
  const filtered = useMemo(
    () => (q
      ? routes.filter((r) =>
          r.path.toLowerCase().includes(q)
          || r.method.toLowerCase().includes(q)
          || r.summary.toLowerCase().includes(q)
          || r.tag.toLowerCase().includes(q))
      : routes),
    [routes, q],
  )
  /** Sample code for a group (LMP pattern): cURL + one client-language
   * example per group, generated from the live OpenAPI schema rows. */
  function sampleFor(row: RouteRow): { curl: string; python: string; js: string } {
    const url = `https://autods.example.com/api/v1${row.path}`
    const curl = row.method === 'GET'
      ? `curl -H "Authorization: Bearer <token>" "${url}"`
      : `curl -X ${row.method} -H "Authorization: Bearer <token>" -H "Content-Type: application/json" -d '{}' "${url}"`
    const python = row.method === 'GET'
      ? `import requests\n\nresp = requests.get("${url}", headers={"Authorization": "Bearer <token>"})\nprint(resp.json())`
      : `import requests\n\nresp = requests.${row.method.toLowerCase()}("${url}", json={}, headers={"Authorization": "Bearer <token>"})\nprint(resp.json())`
    const js = row.method === 'GET'
      ? `const res = await fetch("${url}", { headers: { Authorization: "Bearer <token>" } });\nconst data = await res.json();`
      : `const res = await fetch("${url}", { method: "${row.method}", headers: { Authorization: "Bearer <token>", "Content-Type": "application/json" }, body: JSON.stringify({}) });\nconst data = await res.json();`
    return { curl, python, js }
  }

  const grouped = useMemo(() => {
    const groups = new Map<string, RouteRow[]>()
    for (const row of filtered) {
      const list = groups.get(row.tag) ?? []
      list.push(row)
      groups.set(row.tag, list)
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))
  }, [filtered])

  return (
    <>
      <PageIntro title={t(lang, 'apiDocs')} />
      <div className="col-span-full glass-card chart-card">
        <p data-testid="api-docs-source" className="settings-meta">
          {live ? t(lang, 'apiDocsLiveNote') : t(lang, 'apiDocsSnapshotNote')}
        </p>
        <input
          data-testid="api-docs-search"
          className="api-docs-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t(lang, 'apiDocsSearch')}
          aria-label={t(lang, 'apiDocsSearch')}
        />
        <p data-testid="api-docs-count" className="api-docs-count">
          {filtered.length} / {routes.length}
        </p>
        {filtered.length === 0 ? (
          <p data-testid="api-docs-empty" className="dashboard-empty">{t(lang, 'apiDocsNoRoutes')}</p>
        ) : (
          grouped.map(([tag, rows]) => {
            const sample = sampleFor(rows[0])
            return (
              <div key={tag} className="api-docs-group" data-testid={`api-docs-group-${tag}`}>
                <h3 className="api-docs-group-title">{tag}</h3>
                <ul className="api-route-list">
                  {rows.map((row) => (
                    <li key={`${row.method} ${row.path}`} className="api-route" data-testid="api-docs-route">
                      <span className={`api-method api-method-${row.method}`}>{row.method}</span>
                      <span className="api-route-path">{row.path}</span>
                      {row.summary && <span className="api-route-summary">{row.summary}</span>}
                    </li>
                  ))}
                </ul>
                <details data-testid={`api-docs-sample-${tag}`} className="api-docs-sample">
                  <summary>{t(lang, 'apiSampleCode')} — {rows[0].method} {rows[0].path}</summary>
                  <h4>{t(lang, 'sampleCurl')}</h4>
                  <pre data-testid={`api-docs-sample-curl-${tag}`} className="code-block">{sample.curl}</pre>
                  <h4>{t(lang, 'samplePython')}</h4>
                  <pre data-testid={`api-docs-sample-python-${tag}`} className="code-block">{sample.python}</pre>
                  <h4>{t(lang, 'sampleJavascript')}</h4>
                  <pre data-testid={`api-docs-sample-js-${tag}`} className="code-block">{sample.js}</pre>
                </details>
              </div>
            )
          })
        )}
      </div>
    </>
  )
}
