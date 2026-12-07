// AutoDS API docs — LMP-style UI (5 tabs, copy buttons on every example,
// per-endpoint examples in curl/Python/JS/PHP/Go), filled with AutoDS's
// own content: live OpenAPI rows (static snapshot fallback in canned-data mode),
// real request bodies derived from the DRF serializers, AutoDS auth
// (JWT + API keys + WHMCS HMAC signing) and AutoDS webhooks.
import { useEffect, useMemo, useState } from 'react'
import { apiGet } from '../api'
import { useApp } from '../context'
import { useLiveQuery } from '../components/widgets'
import { CopyButton } from '../components/CopyButton'
import { t, type TranslationKey } from '../i18n'
import { API_ROUTES_SNAPSHOT, type ApiRouteSnapshot } from '../apiSnapshot'
import { purposeFor } from '../apiPurpose'
import { PageIntro } from './shared'

type TabId = 'auth' | 'endpoints' | 'examples' | 'webhooks' | 'guides'
type LangId = 'curl' | 'python' | 'javascript' | 'php' | 'go'
type GuideLangId = LangId | 'ruby' | 'java' | 'csharp'

const DOCS_BASE = 'https://autods.example.com'

/** Example URLs: snapshot/live paths already start with /api/v1, so the
 * base must NOT add it again (the old page printed
 * .../api/v1/api/v1/...). */
function docsUrl(path: string): string {
  return path.startsWith('/api/v1') ? `${DOCS_BASE}${path}` : `${DOCS_BASE}/api/v1${path}`
}

const EXAMPLE_LANGS: { id: LangId; label: string; key: TranslationKey }[] = [
  { id: 'curl', label: 'cURL', key: 'exampleCurl' },
  { id: 'python', label: 'Python', key: 'examplePython' },
  { id: 'javascript', label: 'JavaScript', key: 'exampleJavascript' },
  { id: 'php', label: 'PHP', key: 'examplePhp' },
  { id: 'go', label: 'Go', key: 'exampleGo' },
]

const GUIDE_LANGS: { id: GuideLangId; label: string; key: TranslationKey }[] = [
  ...EXAMPLE_LANGS,
  { id: 'ruby', label: 'Ruby', key: 'exampleRuby' },
  { id: 'java', label: 'Java', key: 'exampleJava' },
  { id: 'csharp', label: 'C#', key: 'exampleCsharp' },
]

function methodClass(method: string): string {
  return `docs-method docs-method-${method.toLowerCase()}`
}

function DocsExample({ label, code, testId }: { label: string; code: string; testId?: string }) {
  return (
    // minWidth: 0 on the example and its <pre>: a long unbroken code line
    // must scroll inside the <pre> (overflow-x: auto), never force an
    // ancestor wider — see the root div below.
    <div className="docs-example" data-testid={testId} style={{ minWidth: 0 }}>
      <div className="docs-example-head">
        <span className="docs-example-lang">{label}</span>
        <CopyButton text={code} />
      </div>
      <pre className="docs-code" style={{ minWidth: 0 }}>{code}</pre>
    </div>
  )
}

function SubTabs<T extends string>({
  options,
  value,
  onChange,
  testId,
}: {
  options: { id: T; label: string }[]
  value: T
  onChange: (id: T) => void
  testId?: string
}) {
  return (
    <div className="docs-subtabs" data-testid={testId}>
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          className={`docs-subtab${value === opt.id ? ' active' : ''}`}
          onClick={() => onChange(opt.id)}
          aria-pressed={value === opt.id}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}

// -- literal converters: one request body rendered in every language ----

function toPyLiteral(value: unknown): string {
  if (value === null) return 'None'
  if (typeof value === 'boolean') return value ? 'True' : 'False'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(toPyLiteral).join(', ')}]`
  if (typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${JSON.stringify(k)}: ${toPyLiteral(v)}`)
      .join(', ')}}`
  }
  return 'None'
}

function toPhpLiteral(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(toPhpLiteral).join(', ')}]`
  if (typeof value === 'object') {
    return `[${Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${JSON.stringify(k)} => ${toPhpLiteral(v)}`)
      .join(', ')}]`
  }
  return 'null'
}

function toGoLiteral(value: unknown): string {
  if (value === null) return 'nil'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string') return JSON.stringify(value)
  if (Array.isArray(value)) return `[]any{${value.map(toGoLiteral).join(', ')}}`
  if (typeof value === 'object') {
    return `map[string]any{${Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${JSON.stringify(k)}: ${toGoLiteral(v)}`)
      .join(', ')}}`
  }
  return 'nil'
}

/** One request, rendered in all 5 example languages. `body` omitted means
 * the call takes no body (e.g. POST logout / suspend). `withAuth=false`
 * drops the Bearer header (public calls like login); pass HMAC headers
 * via `extraHeaders` for WHMCS module calls. */
function exampleFor(
  method: string,
  path: string,
  lang: LangId,
  body?: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
  withAuth = true,
): string {
  const url = docsUrl(path)
  const headers: Record<string, string> = {
    ...(withAuth ? { Authorization: 'Bearer <token>' } : {}),
    ...(extraHeaders ?? {}),
  }
  const bodyJson = body ? JSON.stringify(body, null, 2) : null
  const headerLines = Object.entries(headers)
    .map(([k, v]) => `  -H ${JSON.stringify(`${k}: ${v}`)}`)
    .join(' \\\n')
  if (lang === 'curl') {
    const data = bodyJson ? ` \\\n  -d '${JSON.stringify(body)}'` : ''
    return `curl -X ${method} ${JSON.stringify(url)} \\\n${headerLines}${data}`
  }
  if (lang === 'python') {
    const data = body ? `, json=${toPyLiteral(body)}` : ''
    return `import requests\n\nresp = requests.${method.toLowerCase()}(${JSON.stringify(url)}, headers=${toPyLiteral(headers)}${data})\nprint(resp.status_code)\nprint(resp.json())`
  }
  if (lang === 'javascript') {
    const data = body ? `,\n  body: JSON.stringify(${JSON.stringify(body, null, 2)}),` : ''
    return `const resp = await fetch(${JSON.stringify(url)}, {\n  method: ${JSON.stringify(method)},\n  headers: ${JSON.stringify(headers, null, 2)}${data}\n});\nconsole.log(resp.status);\nconsole.log(await resp.json());`
  }
  if (lang === 'php') {
    const data = body ? `\n$data = ${toPhpLiteral(body)};\ncurl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($data));` : ''
    return `<?php\n$ch = curl_init(${JSON.stringify(url)});\ncurl_setopt($ch, CURLOPT_CUSTOMREQUEST, ${JSON.stringify(method)});\ncurl_setopt($ch, CURLOPT_RETURNTRANSFER, true);\ncurl_setopt($ch, CURLOPT_HTTPHEADER, [\n${Object.entries(headers)
      .map(([k, v]) => `  ${JSON.stringify(`${k}: ${v}`)},`)
      .join('\n')}\n]);${data}\n$resp = curl_exec($ch);\necho $resp;`
  }
  // go
  const data = body
    ? `\n  body, _ := json.Marshal(${toGoLiteral(body)})\n  req, _ := http.NewRequest(${JSON.stringify(method)}, ${JSON.stringify(url)}, bytes.NewReader(body))`
    : `\n  req, _ := http.NewRequest(${JSON.stringify(method)}, ${JSON.stringify(url)}, nil)`
  return `package main\n\nimport (\n  "bytes"\n  "encoding/json"\n  "fmt"\n  "net/http"\n)\n\nfunc main() {${data}\n${Object.entries(headers)
    .map(([k, v]) => `  req.Header.Set(${JSON.stringify(k)}, ${JSON.stringify(v)})`)
    .join('\n')}\n  resp, err := http.DefaultClient.Do(req)\n  if err != nil {\n    panic(err)\n  }\n  defer resp.Body.Close()\n  fmt.Println(resp.Status)\n}`
}

// -- real request bodies, derived from the DRF serializers --------------

type ExampleEntry = { body?: Record<string, unknown>; response?: string }

const EXAMPLE_BODIES: Record<string, ExampleEntry> = {
  'POST /api/v1/auth/login': {
    body: { identifier: 'admin@example.com', password: 'YourPassword123' },
    response: '{\n  "status": "ok",\n  "token": "<token>"\n}',
  },
  'POST /api/v1/auth/refresh': { response: '{\n  "status": "ok",\n  "token": "<token>"\n}' },
  'POST /api/v1/auth/logout': { response: '{\n  "status": "ok"\n}' },
  'POST /api/v1/auth/change-password': {
    body: { current_password: 'YourPassword123', new_password: 'NewPassword123' },
    response: '{\n  "status": "ok"\n}',
  },
  'POST /api/v1/auth/password/forgot': {
    body: { email: 'admin@example.com' },
    response: '{\n  "status": "ok"\n}',
  },
  'POST /api/v1/auth/password/reset': {
    body: { token: '<reset-token>', new_password: 'NewPassword123' },
    response: '{\n  "status": "ok"\n}',
  },
  'POST /api/v1/auth/2fa/verify': { body: { code: '123456' } },
  'POST /api/v1/auth/2fa/login-verify': {
    body: { pending_token: '<pending-token>', code: '123456' },
    response: '{\n  "status": "ok",\n  "token": "<token>"\n}',
  },
  'POST /api/v1/auth/social/google': { body: { id_token: '<id-token>' } },
  'POST /api/v1/auth/social/telegram': {
    body: { id: 7452907438, auth_date: 1764028800, hash: '<telegram-hash>' },
  },
  'POST /api/v1/services': {
    body: {
      origin: 'manual',
      package: 'PKG-STD',
      monthly_quota_bytes: 107374182400,
      customer_name: 'Example Customer',
    },
    response:
      '{\n  "service_public_id": "ADS-SRV-2026-000001",\n  "status": "active",\n  "monthly_quota_bytes": 107374182400\n}',
  },
  'POST /api/v1/services/{service_id}/renew': {
    body: { period_start: '2026-12-01', period_end: '2026-12-31', next_due_date: '2026-12-31' },
  },
  'POST /api/v1/services/{service_id}/reset-quota': { body: { period_start: '2026-12-01' } },
  'POST /api/v1/services/{service_id}/change-package': {
    body: { package: 'PKG-PRO', monthly_quota_bytes: 214748364800 },
  },
  'POST /api/v1/services/{service_id}/apply-policy': {
    body: { action: 'throttle', template_version_id: 1, params: {} },
  },
  'POST /api/v1/services/{service_id}/usage/corrections': {
    body: { delta_bytes: -1073741824, reason: 'meter correction' },
  },
  'POST /api/v1/devices/create': {
    body: {
      name: 'edge-router-01',
      mgmt_ip: '192.0.2.1',
      mgmt_port: 22,
      role: 'router',
      ios_version: '15.2',
      model: 'Cisco 7606',
      netflow_version: 'v9',
      export_destination: '192.0.2.10:9995',
      sampling_rate: 1000,
      ssh_username: 'autods',
      ssh_password: '<device-password>',
      nfsen_source_id: '11111111-2222-3333-4444-555555555555',
      is_active: true,
    },
  },
  'PUT /api/v1/devices/{device_id}': {
    body: {
      name: 'edge-router-01',
      mgmt_ip: '192.0.2.1',
      mgmt_port: 22,
      role: 'router',
      ios_version: '15.2',
      model: 'Cisco 7606',
      netflow_version: 'v9',
      export_destination: '192.0.2.10:9995',
      sampling_rate: 1000,
      ssh_username: 'autods',
      ssh_password: '<device-password>',
      nfsen_source_id: '11111111-2222-3333-4444-555555555555',
      is_active: true,
    },
  },
  'POST /api/v1/admins/create': {
    body: {
      username: 'operator1',
      email: 'op@example.com',
      full_name: 'Operator One',
      password: 'OperatorPass123',
      role_codes: ['operator'],
      is_active: true,
    },
  },
  'PUT /api/v1/admins/{admin_id}/update': {
    body: { full_name: 'Operator One', role_codes: ['operator'] },
  },
  'POST /api/v1/roles/create': {
    body: {
      code: 'operator',
      name_en: 'Operator',
      name_fa: 'اپراتور',
      permissions: ['services:read', 'services:write'],
    },
  },
  'PUT /api/v1/settings/webhooks/update': {
    body: {
      outbound: {
        enabled: true,
        url: 'https://whmcs.example.com/hooks/autods',
        events: ['usage.push', 'traffic.purchased'],
      },
      inbound: { enabled: true, accepted_events: ['service.purchased', 'client.updated'] },
    },
  },
  'PUT /api/v1/settings/captcha/update': { body: { enabled: true, provider: 'custom' } },
  'POST /api/v1/whmcs/create': {
    body: {
      whmcs_service_id: 123,
      client_id: 456,
      package: 'PKG-STD',
      monthly_quota_bytes: 107374182400,
      billing_cycle: 'monthly',
      period_start: '2026-12-01',
      period_end: '2026-12-31',
      next_due_date: '2026-12-31',
    },
  },
  // -- round 3 (2026-12-01): provision / release / quota-check --------
  // POST provision takes no body; the Shape shell (if a Shape limit is
  // set) runs on the service's router over SSH, otherwise the service
  // is marked provisioned with no shell. 202 + operation ref.
  'POST /api/v1/services/{service_id}/provision': {
    response:
      '{\n  "provisioned": true,\n  "shell_executed": true,\n  "execution_id": 42,\n  "output_tail": "service-policy output 100m"\n}',
  },
  'POST /api/v1/services/{service_id}/release': {
    response:
      '{\n  "released": false,\n  "reason_code": "no_limiting_action",\n  "reason": "no limiting action fired for this service",\n  "execution_id": null\n}',
  },
  'POST /api/v1/services/{service_id}/quota-check': {
    response: '{\n  "fired": false,\n  "reason": "usage below quota"\n}',
  },
  // PATCH service: the seized flow (status seized REQUIRES a reason;
  // leaving 'seized' clears the stored reason). quota_direction is
  // the service's explicit traffic basis ('in' / 'out' / 'total' /
  // 'inherit_customer' / 'inherit_group'); null clears it back to the
  // system default. The response carries the resolved basis.
  'PATCH /api/v1/services/{service_id}': {
    body: { status: 'seized', seized_reason: 'court order 1403/12345' },
    response:
      '{\n  "service_public_id": "ADS-SRV-2026-000001",\n  "status": "seized",\n  "seized_reason": "court order 1403/12345",\n  "traffic_basis": {\n    "direction": "total",\n    "basis": "both",\n    "resolved_from": "service_group"\n  }\n}',
  },
  // -- round 3: device connection test ---------------------------------
  // Per-device test takes no body (stored credentials are used when
  // present); the ad-hoc test takes the unsaved form's address. HTTP
  // 200 always — the test ran; `ok` carries the outcome.
  'POST /api/v1/devices/{device_id}/test-connection': {
    response:
      '{\n  "device_id": "11111111-2222-3333-4444-555555555555",\n  "host": "192.0.2.1",\n  "port": 22,\n  "ok": true,\n  "method": "tcp",\n  "ssh_attempted": false,\n  "ssh_available": true,\n  "tcp_reachable": true,\n  "ssh_banner": "SSH-2.0-OpenSSH_9.3"\n}',
  },
  'POST /api/v1/devices/test-connection': {
    body: { mgmt_ip: '192.0.2.1', mgmt_port: 22 },
    response:
      '{\n  "device_id": null,\n  "host": "192.0.2.1",\n  "port": 22,\n  "ok": true,\n  "method": "tcp",\n  "ssh_attempted": false,\n  "ssh_available": true,\n  "tcp_reachable": true,\n  "ssh_banner": "SSH-2.0-OpenSSH_9.3"\n}',
  },
  // -- round 3: traffic-basis cascade ----------------------------------
  // The system default a service with no explicit basis resolves from:
  // 'service_group' (initial default) / 'customer' / 'download' /
  // 'upload' / 'both'. Resolution order: service explicit ->
  // customer -> customer group -> service group -> system default.
  'GET /api/v1/settings/default-traffic-basis': {
    response:
      '{\n  "default_traffic_basis": "service_group",\n  "choices": ["service_group", "customer", "download", "upload", "both"]\n}',
  },
  'PUT /api/v1/settings/default-traffic-basis': {
    body: { default_traffic_basis: 'service_group' },
    response:
      '{\n  "default_traffic_basis": "service_group",\n  "choices": ["service_group", "customer", "download", "upload", "both"]\n}',
  },
  // -- round 3: API keys (secret shown only once, at creation) ---------
  'POST /api/v1/settings/api-keys': {
    body: {
      name: 'whmcs-module',
      scopes: ['whmcs', 'services.read'],
      expires_at: '2027-12-01T00:00:00Z',
    },
    response:
      '{\n  "id": 1,\n  "key_id": "ak_0123456789abcdef01234567",\n  "name": "whmcs-module",\n  "scopes": ["whmcs", "services.read"],\n  "expires_at": "2027-12-01T00:00:00Z",\n  "is_active": true,\n  "secret": "<secret-shown-once>"\n}',
  },
  'GET /api/v1/settings/api-keys': {
    response:
      '{\n  "keys": [\n    {\n      "id": 1,\n      "key_id": "ak_0123456789abcdef01234567",\n      "name": "whmcs-module",\n      "scopes": ["whmcs", "services.read"],\n      "is_active": true\n    }\n  ]\n}',
  },
  'DELETE /api/v1/settings/api-keys/{key_id}': {
    response: '{\n  "status": "deleted"\n}',
  },
  // -- round 3: panel name (public GET; PUT via site settings) ---------
  'GET /api/v1/settings/panel-name': {
    response: '{\n  "panel_name_fa": "AutoDS",\n  "panel_name_en": "AutoDS"\n}',
  },
  'PUT /api/v1/settings/site/update': {
    body: { panel_name_fa: 'AutoDS', panel_name_en: 'AutoDS' },
  },
  // -- round 3: admins ---------------------------------------------------
  'DELETE /api/v1/admins/{admin_id}': {
    response: '{\n  "status": "deleted"\n}',
  },
  // -- round 3: customers / customer groups (basis lives on both) -------
  'POST /api/v1/customers': {
    body: {
      full_name: 'Example Customer',
      email: 'customer@example.com',
      mobile: '09120000000',
      whmcs_client_id: 456,
      customer_type: 'individual',
      traffic_basis: 'both',
    },
  },
  'PUT /api/v1/customers/{customer_id}': {
    body: { traffic_basis: 'inherit_group' },
  },
  'POST /api/v1/customer-groups': {
    body: { name: 'VIP', description: 'High-priority customers', traffic_basis: 'both' },
  },
  'PUT /api/v1/customer-groups/{group_id}': {
    body: { traffic_basis: 'download' },
  },
  'POST /api/v1/customers/{customer_id}/actions': {
    body: { action_type: 'throttle' },
    response: '{\n  "customer_id": 7,\n  "action_id": 3,\n  "action_type": "throttle"\n}',
  },
  'POST /api/v1/services/{service_id}/actions': {
    body: { action_type: 'throttle' },
    response:
      '{\n  "service_id": 12,\n  "public_id": "ADS-SRV-2026-000001",\n  "action_id": 3,\n  "action_type": "throttle"\n}',
  },
  'POST /api/v1/service-groups/{group_id}/actions': {
    body: { action_type: 'throttle' },
    response: '{\n  "group_id": 2,\n  "action_id": 3,\n  "action_type": "throttle"\n}',
  },
  // -- round 3: per-device action shells ---------------------------------
  'POST /api/v1/devices/{device_id}/action-shells': {
    body: {
      action: 'throttle',
      action_type: 'throttle',
      shell: 'show run | include service-policy',
    },
  },
  'PUT /api/v1/devices/{device_id}/action-shells/{shell_id}': {
    body: { shell: 'show run | include service-policy' },
  },
  // -- round 3: WHMCS module lists + service-group assignment -----------
  'GET /api/v1/whmcs/service-groups': {
    response:
      '{\n  "service_groups": [\n    {\n      "id": 2,\n      "name": "Standard",\n      "description": "",\n      "traffic_basis": "both"\n    }\n  ]\n}',
  },
  'GET /api/v1/whmcs/devices': {
    response:
      '{\n  "devices": [\n    {\n      "name": "edge-router-01",\n      "mgmt_ip": "192.0.2.1",\n      "mgmt_port": 22,\n      "interfaces": [{ "ifname": "GigabitEthernet1/1", "ifindex": 1 }]\n    }\n  ]\n}',
  },
  'POST /api/v1/whmcs/services/{service_id}/service-group': {
    body: { service_group_id: 2 },
    response:
      '{\n  "service_group_id": 2,\n  "service_group_name": "Standard",\n  "traffic_basis": {\n    "direction": "total",\n    "basis": "both",\n    "resolved_from": "service_group"\n  }\n}',
  },
  'GET /api/v1/whmcs/services/{service_id}/admin': {
    response:
      '{\n  "service_public_id": "ADS-SRV-2026-000001",\n  "status": "seized",\n  "seized_reason": "court order 1403/12345"\n}',
  },
  'POST /api/v1/whmcs/services/{service_id}/provision': {
    body: {
      interface_on_device: 'GigabitEthernet1/1',
      router_device: 'edge-router-01',
      shaped_bandwidth_mbps: 100,
      ip_range: '192.0.2.0/24',
      interface_type: 'ethernet',
    },
    response:
      '{\n  "provisioned": true,\n  "shell_executed": true,\n  "execution_id": 42\n}',
  },
  'POST /api/v1/whmcs/services/{service_id}/shape-check': {
    body: { policy: 'POLICY-100M', direction: 'input' },
  },
  // -- round 3: WHMCS module packages / settings -------------------------
  'POST /api/v1/whmcs/module/packages': {
    body: { name: 'PKG-EXTRA-100', traffic_bytes: 107374182400, active: true },
  },
  'PUT /api/v1/whmcs/module/settings': {
    body: { show_usage_graph: true, show_usage_log: true, show_purchase_log: true },
  },
  // -- round 3: widget / sync / webhook settings -------------------------
  'PUT /api/v1/settings/widgets': {
    body: { rows_visible: 5 },
  },
  'PUT /api/v1/settings/sync-interval': {
    body: { interval_minutes: 5 },
  },
  'POST /api/v1/settings/webhooks/test-send': {
    body: { event: 'usage.push' },
  },
  'POST /api/v1/webhooks/inbound': {
    body: {
      event: 'service.purchased',
      sent_at: '2026-12-01T05:00:00Z',
      whmcs_service_id: 123,
      whmcs_client_id: 456,
      service_public_id: 'ADS-SRV-2026-000001',
      data: { package: 'PKG-STD', monthly_quota_bytes: 107374182400, billing_cycle: 'monthly' },
    },
  },
  'PUT /api/v1/dashboard/layout': {
    body: { order: ['stats', 'hourly-traffic'], sizes: {}, collapsed: {} },
  },
}

// -- Examples tab: curated operations, each in all 5 languages ----------

type ExampleOp = { id: string; key: TranslationKey; method: string; path: string }

const EXAMPLE_OPS: ExampleOp[] = [
  { id: 'login', key: 'docsExampleOpLogin', method: 'POST', path: '/api/v1/auth/login' },
  { id: 'createService', key: 'docsExampleOpCreateService', method: 'POST', path: '/api/v1/services' },
  { id: 'getService', key: 'docsExampleOpGetService', method: 'GET', path: '/api/v1/services/{service_id}' },
  { id: 'suspendService', key: 'docsExampleOpSuspendService', method: 'POST', path: '/api/v1/services/{service_id}/suspend' },
  { id: 'createDevice', key: 'docsExampleOpCreateDevice', method: 'POST', path: '/api/v1/devices/create' },
  { id: 'usageSummary', key: 'docsExampleOpUsageSummary', method: 'GET', path: '/api/v1/usage/summary' },
  // Round 3 (2026-12-01): provision, connection test, API-key create,
  // traffic-basis default — the endpoints this round added/changed.
  { id: 'provisionService', key: 'docsExampleOpProvisionService', method: 'POST', path: '/api/v1/services/{service_id}/provision' },
  { id: 'testConnection', key: 'docsExampleOpTestConnection', method: 'POST', path: '/api/v1/devices/test-connection' },
  { id: 'createApiKey', key: 'docsExampleOpCreateApiKey', method: 'POST', path: '/api/v1/settings/api-keys' },
  { id: 'setTrafficBasis', key: 'docsExampleOpSetTrafficBasis', method: 'PUT', path: '/api/v1/settings/default-traffic-basis' },
]

// -- Webhooks: HMAC verification in every guide language ---------------

const USAGE_PUSH_PAYLOAD = `{
  "event": "usage.push",
  "sent_at": "2026-12-01T05:00:00Z",
  "service_public_id": "ADS-SRV-2026-000001",
  "whmcs_service_id": 123,
  "whmcs_client_id": 456,
  "bytes_total": 1073741824,
  "window_start": "2026-12-01T04:55:00Z",
  "window_end": "2026-12-01T05:00:00Z",
  "period_start": "2026-12-01",
  "period_end": "2026-12-31",
  "status": "active"
}`

const INBOUND_PAYLOAD = `{
  "event": "service.purchased",
  "sent_at": "2026-12-01T05:00:00Z",
  "whmcs_service_id": 123,
  "whmcs_client_id": 456,
  "service_public_id": "ADS-SRV-2026-000001",
  "data": {
    "package": "PKG-STD",
    "monthly_quota_bytes": 107374182400,
    "billing_cycle": "monthly"
  }
}`

const HMAC_CANONICAL = `POST|/api/v1/whmcs/create|1764028800|9f2c41ab|a3f9…`

function hmacVerifySnippet(lang: GuideLangId): string {
  switch (lang) {
    case 'curl':
      return `# 1. Build the canonical string:\n#    METHOD|path|timestamp|nonce|sha256(body)\n# 2. Sign it with HMAC-SHA256 using the module secret:\n#    signature = HMAC-SHA256(secret, canonical)\n# 3. Send the headers:\n#    X-AutoDS-Timestamp: 1764028800\n#    X-AutoDS-Nonce: 9f2c41ab\n#    X-AutoDS-Signature: <hex>\n#\n# Canonical string for this call:\n${HMAC_CANONICAL}`
    case 'python':
      return `import hashlib, hmac, json\n\nsecret = b"<module-secret>"\nmethod = "POST"\npath = "/api/v1/whmcs/create"\ntimestamp = "1764028800"\nnonce = "9f2c41ab"\nbody = b'{"whmcs_service_id": 123}'\n\ncanonical = f"{method}|{path}|{timestamp}|{nonce}|{hashlib.sha256(body).hexdigest()}"\nsignature = hmac.new(secret, canonical.encode(), hashlib.sha256).hexdigest()\n\nheaders = {\n    "X-AutoDS-Timestamp": timestamp,\n    "X-AutoDS-Nonce": nonce,\n    "X-AutoDS-Signature": signature,\n}`
    case 'javascript':
      return `import crypto from "node:crypto";\n\nconst secret = "<module-secret>";\nconst method = "POST";\nconst path = "/api/v1/whmcs/create";\nconst timestamp = "1764028800";\nconst nonce = "9f2c41ab";\nconst body = '{"whmcs_service_id": 123}';\n\nconst bodyHash = crypto.createHash("sha256").update(body).digest("hex");\nconst canonical = \`\${method}|\${path}|\${timestamp}|\${nonce}|\${bodyHash}\`;\nconst signature = crypto.createHmac("sha256", secret).update(canonical).digest("hex");\n\nconst headers = {\n  "X-AutoDS-Timestamp": timestamp,\n  "X-AutoDS-Nonce": nonce,\n  "X-AutoDS-Signature": signature,\n};`
    case 'php':
      return `<?php\n$secret = "<module-secret>";\n$method = "POST";\n$path = "/api/v1/whmcs/create";\n$timestamp = "1764028800";\n$nonce = "9f2c41ab";\n$body = '{"whmcs_service_id": 123}';\n\n$canonical = $method . "|" . $path . "|" . $timestamp . "|" . $nonce . "|" . hash("sha256", $body);\n$signature = hash_hmac("sha256", $canonical, $secret);\n\n$headers = [\n  "X-AutoDS-Timestamp: " . $timestamp,\n  "X-AutoDS-Nonce: " . $nonce,\n  "X-AutoDS-Signature: " . $signature,\n];`
    case 'go':
      return `package main\n\nimport (\n  "crypto/hmac"\n  "crypto/sha256"\n  "encoding/hex"\n  "fmt"\n)\n\nfunc main() {\n  secret := []byte("<module-secret>")\n  body := []byte(\`{"whmcs_service_id": 123}\`)\n  bodyHash := sha256.Sum256(body)\n  canonical := fmt.Sprintf("POST|/api/v1/whmcs/create|1764028800|9f2c41ab|%x", bodyHash)\n  mac := hmac.New(sha256.New, secret)\n  mac.Write([]byte(canonical))\n  signature := hex.EncodeToString(mac.Sum(nil))\n  fmt.Println(signature)\n}`
    case 'ruby':
      return `require "openssl"\nrequire "digest"\n\nsecret = "<module-secret>"\nbody = '{"whmcs_service_id": 123}'\nbody_hash = Digest::SHA256.hexdigest(body)\ncanonical = "POST|/api/v1/whmcs/create|1764028800|9f2c41ab|#{body_hash}"\nsignature = OpenSSL::HMAC.hexdigest("SHA256", secret, canonical)\n\nheaders = {\n  "X-AutoDS-Timestamp" => "1764028800",\n  "X-AutoDS-Nonce" => "9f2c41ab",\n  "X-AutoDS-Signature" => signature,\n}`
    case 'java':
      return `import java.nio.charset.StandardCharsets;\nimport java.security.MessageDigest;\nimport javax.crypto.Mac;\nimport javax.crypto.spec.SecretKeySpec;\n\nString body = "{\"whmcs_service_id\": 123}";\nString bodyHash = HexFormat.of().formatHex(\n    MessageDigest.getInstance("SHA-256").digest(body.getBytes(StandardCharsets.UTF_8)));\nString canonical = "POST|/api/v1/whmcs/create|1764028800|9f2c41ab|" + bodyHash;\nMac mac = Mac.getInstance("HmacSHA256");\nmac.init(new SecretKeySpec("<module-secret>".getBytes(StandardCharsets.UTF_8), "HmacSHA256"));\nString signature = HexFormat.of().formatHex(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8)));`
    case 'csharp':
      return `using System.Security.Cryptography;\nusing System.Text;\n\nstring body = "{\"whmcs_service_id\": 123}";\nstring bodyHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(body))).ToLower();\nstring canonical = $"POST|/api/v1/whmcs/create|1764028800|9f2c41ab|{bodyHash}";\nusing var hmac = new HMACSHA256(Encoding.UTF8.GetBytes("<module-secret>"));\nstring signature = Convert.ToHexString(\n    hmac.ComputeHash(Encoding.UTF8.GetBytes(canonical))).ToLower();`
  }
}

// -- live OpenAPI rows (kept from the old page) --------------------------

type OpenApiSpec = {
  paths?: Record<string, Record<string, { summary?: string; tags?: string[]; operationId?: string }>>
}

function rowsFromSpec(spec: OpenApiSpec): ApiRouteSnapshot[] {
  const rows: ApiRouteSnapshot[] = []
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

function humanize(row: ApiRouteSnapshot): string {
  if (row.summary) return row.summary
  return row.path.replace(/^\/api\/v1\//, '').replace(/[-_]/g, ' ')
}

const HMAC_HEADERS: Record<string, string> = {
  'X-API-Key': '<key>',
  'X-AutoDS-Timestamp': '1764028800',
  'X-AutoDS-Nonce': '9f2c41ab',
  'X-AutoDS-Signature': '<hmac-hex>',
}

/** Login-family calls take no auth header; WHMCS module calls and the
 * inbound webhook receiver are HMAC signed instead of Bearer. */
function headersFor(path: string): { extra?: Record<string, string>; withAuth: boolean } {
  if (path.startsWith('/api/v1/whmcs/') || path === '/api/v1/webhooks/inbound') {
    return { extra: HMAC_HEADERS, withAuth: false }
  }
  if (
    path === '/api/v1/auth/login' ||
    path === '/api/v1/auth/password/forgot' ||
    path === '/api/v1/auth/password/reset' ||
    path.startsWith('/api/v1/auth/social/')
  ) {
    return { withAuth: false }
  }
  return { withAuth: true }
}

type WebhookOutbound = { enabled: boolean; url: string; secret_configured: boolean; events: string[] }
type WebhookInbound = { enabled: boolean; secret_configured: boolean; accepted_events: string[]; endpoint_url: string }
type WebhookShape = { outbound?: WebhookOutbound; inbound?: WebhookInbound }
type DeliveryRow = { id: number; direction: string; event: string; status: string; attempts: number; created_at: string; target_or_source: string }

const WEBHOOKS_FALLBACK: WebhookShape = {
  outbound: { enabled: false, url: '', secret_configured: false, events: [] },
  inbound: { enabled: false, secret_configured: false, accepted_events: [], endpoint_url: '' },
}

export function ApiDocsPage() {
  const { lang } = useApp()
  const [tab, setTab] = useState<TabId>('auth')
  const [authView, setAuthView] = useState<'auth' | 'apiKeys' | 'moduleAuth' | 'moduleSigning'>('auth')
  const [authLang, setAuthLang] = useState<LangId>('curl')
  const [signLang, setSignLang] = useState<GuideLangId>('python')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<ApiRouteSnapshot | null>(null)
  const [exampleLang, setExampleLang] = useState<LangId>('curl')
  const [exampleOp, setExampleOp] = useState(EXAMPLE_OPS[0].id)
  const [webhookView, setWebhookView] = useState<'payload' | 'verify' | 'deliveries'>('payload')
  const [verifyLang, setVerifyLang] = useState<GuideLangId>('python')
  const [guideView, setGuideView] = useState<'quickstart' | 'whmcs' | 'webhooks'>('quickstart')
  const [guideLang, setGuideLang] = useState<LangId>('curl')
  const [liveSpec, setLiveSpec] = useState<OpenApiSpec | null>(null)
  const [liveOk, setLiveOk] = useState(false)

  useEffect(() => {
    let cancelled = false
    apiGet<OpenApiSpec>('/api/v1/openapi.json')
      .then((r) => {
        if (!cancelled && r.data?.paths) {
          setLiveSpec(r.data)
          setLiveOk(true)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const wh = useLiveQuery<WebhookShape>('/settings/webhooks', WEBHOOKS_FALLBACK)
  const whOut = wh.data.outbound ?? WEBHOOKS_FALLBACK.outbound!
  const whIn = wh.data.inbound ?? WEBHOOKS_FALLBACK.inbound!
  const deliveries = useLiveQuery<{ items: DeliveryRow[] }>('/settings/webhooks/deliveries', { items: [] })

  const rows = useMemo(() => (liveSpec ? rowsFromSpec(liveSpec) : API_ROUTES_SNAPSHOT), [liveSpec])
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((r) =>
      `${r.method} ${r.path} ${humanize(r)} ${purposeFor(r, 'fa')} ${purposeFor(r, 'en')}`
        .toLowerCase().includes(q),
    )
  }, [rows, search])
  const pageSize = useMemo(
    () => (window.innerWidth < 640 ? 3 : window.innerHeight <= 900 ? 6 : 12),
    [],
  )
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, pageCount - 1)
  const pageRows = filtered.slice(safePage * pageSize, (safePage + 1) * pageSize)

  const selectedKey = selected ? `${selected.method} ${selected.path}` : ''
  const selectedExample = selected ? EXAMPLE_BODIES[selectedKey] : undefined
  const selectedHeaders = selected ? headersFor(selected.path) : { withAuth: true }

  const activeOp = EXAMPLE_OPS.find((o) => o.id === exampleOp) ?? EXAMPLE_OPS[0]
  const activeOpExample = EXAMPLE_BODIES[`${activeOp.method} ${activeOp.path}`]
  const activeOpHeaders = headersFor(activeOp.path)
  const loginExample = EXAMPLE_BODIES['POST /api/v1/auth/login']!

  const responseLabel = lang === 'fa' ? 'پاسخ' : 'Response'

  return (
    // ROOT CAUSE (round 3, item 12; user, 2026-12-01): this div is a
    // direct grid item of .page-grid, and it carries `margin: 0 auto`
    // from .docs-page in styles.css. Auto inline margins on a grid item
    // cancel stretch sizing, so the item sized to its max-content width
    // — the longest unbroken <pre> code line (~584px at 412px viewport).
    // In RTL the overflow spilled LEFT, .layout-content has
    // overflow-x: hidden, and there was no scroll path, so the Webhooks
    // tab was half off-screen and the Guides tab fully off-screen
    // (x=-128): untappable on a phone, while desktop (track wider than
    // the max-content width) and jsdom (no layout) never showed it.
    // width: 100% restores track sizing (auto margins compute to 0);
    // minWidth: 0 is the belt-and-braces guard for any other layout
    // context. Long code lines scroll inside their <pre> instead.
    <div className="docs-page" data-testid="api-docs-page" style={{ minWidth: 0, width: '100%' }}>
      <PageIntro title={t(lang, 'apiDocs')} note={t(lang, 'docsSubtitle')} />
      <div className="docs-tabs" data-testid="api-docs-tabs">
        {(
          [
            { id: 'auth', key: 'docsTabAuth' },
            { id: 'endpoints', key: 'docsTabEndpoints' },
            { id: 'examples', key: 'docsTabExamples' },
            { id: 'webhooks', key: 'docsTabWebhooks' },
            { id: 'guides', key: 'docsTabGuides' },
          ] as { id: TabId; key: TranslationKey }[]
        ).map((tabDef) => (
          <button
            key={tabDef.id}
            type="button"
            className={`docs-tab${tab === tabDef.id ? ' active' : ''}`}
            data-testid={`api-docs-tab-${tabDef.id}`}
            onClick={() => setTab(tabDef.id)}
            aria-pressed={tab === tabDef.id}
          >
            {t(lang, tabDef.key)}
          </button>
        ))}
      </div>

      {tab === 'auth' && (
        <section className="docs-section" data-testid="api-docs-auth">
          <SubTabs
            testId="api-docs-auth-views"
            value={authView}
            onChange={setAuthView}
            options={[
              { id: 'auth', label: t(lang, 'docsAuthViewAuth') },
              { id: 'apiKeys', label: t(lang, 'docsAuthViewApiKeys') },
              { id: 'moduleAuth', label: t(lang, 'docsAuthViewModuleAuth') },
              { id: 'moduleSigning', label: t(lang, 'docsAuthViewModuleSigning') },
            ]}
          />
          {authView === 'auth' && (
            <>
              <h3>{t(lang, 'docsAuthTitle')}</h3>
              <p>{t(lang, 'docsAuthText')}</p>
              <p>{t(lang, 'docsAuth2fa')}</p>
              <p>{t(lang, 'docsAuthLimits')}</p>
              <SubTabs
                testId="api-docs-auth-langs"
                value={authLang}
                onChange={setAuthLang}
                options={EXAMPLE_LANGS.map((l) => ({ id: l.id, label: l.label }))}
              />
              <DocsExample
                label={EXAMPLE_LANGS.find((l) => l.id === authLang)!.label}
                code={exampleFor('POST', '/api/v1/auth/login', authLang, loginExample.body, undefined, false)}
                testId="docs-auth-login-example"
              />
              {loginExample.response && (
                <DocsExample label={responseLabel} code={loginExample.response} testId="docs-auth-login-response" />
              )}
            </>
          )}
          {authView === 'apiKeys' && (
            <>
              <h3>{t(lang, 'docsApiKeysTitle')}</h3>
              <p>{t(lang, 'docsApiKeysText1')}</p>
              <p>{t(lang, 'docsApiKeysText2')}</p>
              <p>{t(lang, 'docsModuleTest')}</p>
              <SubTabs
                testId="api-docs-auth-langs"
                value={authLang}
                onChange={setAuthLang}
                options={EXAMPLE_LANGS.map((l) => ({ id: l.id, label: l.label }))}
              />
              <DocsExample
                label={EXAMPLE_LANGS.find((l) => l.id === authLang)!.label}
                code={exampleFor('GET', '/api/v1/auth/me', authLang, undefined, HMAC_HEADERS, false)}
                testId="docs-apikeys-example"
              />
              {/* Round 3: creating a key (the secret is returned only
                  here — store it now) and revoking one. */}
              <DocsExample
                label={EXAMPLE_LANGS.find((l) => l.id === authLang)!.label}
                code={exampleFor(
                  'POST',
                  '/api/v1/settings/api-keys',
                  authLang,
                  EXAMPLE_BODIES['POST /api/v1/settings/api-keys']!.body,
                )}
                testId="docs-apikeys-create-example"
              />
              {EXAMPLE_BODIES['POST /api/v1/settings/api-keys']!.response && (
                <DocsExample
                  label={responseLabel}
                  code={EXAMPLE_BODIES['POST /api/v1/settings/api-keys']!.response}
                  testId="docs-apikeys-create-response"
                />
              )}
              <DocsExample
                label={EXAMPLE_LANGS.find((l) => l.id === authLang)!.label}
                code={exampleFor('DELETE', '/api/v1/settings/api-keys/{key_id}', authLang)}
                testId="docs-apikeys-delete-example"
              />
              {EXAMPLE_BODIES['DELETE /api/v1/settings/api-keys/{key_id}']!.response && (
                <DocsExample
                  label={responseLabel}
                  code={EXAMPLE_BODIES['DELETE /api/v1/settings/api-keys/{key_id}']!.response}
                  testId="docs-apikeys-delete-response"
                />
              )}
            </>
          )}
          {authView === 'moduleAuth' && (
            <>
              <h3>{t(lang, 'docsModuleAuthTitle')}</h3>
              <p>{t(lang, 'docsModuleAuthText1')}</p>
              <p>{t(lang, 'docsModuleAuthText2')}</p>
              <p>{t(lang, 'docsModuleAuthText3')}</p>
              <p>{t(lang, 'docsModuleRotation')}</p>
            </>
          )}
          {authView === 'moduleSigning' && (
            <>
              <h3>{t(lang, 'docsModuleSigningTitle')}</h3>
              <p>{t(lang, 'docsModuleSigningText')}</p>
              <SubTabs
                testId="api-docs-signing-langs"
                value={signLang}
                onChange={setSignLang}
                options={GUIDE_LANGS.map((l) => ({ id: l.id, label: l.label }))}
              />
              <DocsExample
                label={GUIDE_LANGS.find((l) => l.id === signLang)!.label}
                code={hmacVerifySnippet(signLang)}
                testId="docs-signing-example"
              />
            </>
          )}
        </section>
      )}

      {tab === 'endpoints' && (
        <section className="docs-section" data-testid="api-docs-endpoints">
          <h3>{t(lang, 'docsEndpointsTitle')}</h3>
          <input
            className="docs-search"
            data-testid="api-docs-search"
            type="search"
            value={search}
            placeholder={t(lang, 'apiDocsSearch')}
            onChange={(e) => {
              setSearch(e.target.value)
              setPage(0)
            }}
          />
          <p className="docs-note">
            {liveOk ? t(lang, 'apiDocsLiveNote') : t(lang, 'apiDocsSnapshotNote')}{' '}
            <span data-testid="api-docs-count">{filtered.length}</span> / {rows.length}
          </p>
          {filtered.length === 0 ? (
            <p data-testid="api-docs-empty">{t(lang, 'apiDocsNoRoutes')}</p>
          ) : (
            <>
              <table className="docs-table">
                <thead>
                  <tr>
                    <th>{t(lang, 'docsMethod')}</th>
                    <th>{t(lang, 'docsPath')}</th>
                    <th>{t(lang, 'docsPurpose')}</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row) => (
                    <tr
                      key={`${row.method} ${row.path}`}
                      className={selected?.method === row.method && selected?.path === row.path ? 'selected' : ''}
                      onClick={() => setSelected(row)}
                      data-testid="api-docs-route-row"
                    >
                      <td>
                        <span className={methodClass(row.method)}>{row.method}</span>
                      </td>
                      <td className="docs-path-cell">{row.path}</td>
                      <td>{purposeFor(row, lang)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="docs-pager" data-testid="docs-pager">
                <button type="button" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
                  {t(lang, 'docsBack')}
                </button>
                <span>
                  {safePage + 1} / {pageCount}
                </span>
                <button type="button" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>
                  {t(lang, 'docsNext')}
                </button>
              </div>
              {selected && (
                <div className="docs-endpoint-example" data-testid="api-docs-endpoint-example">
                  <h4>
                    <span className={methodClass(selected.method)}>{selected.method}</span> {selected.path}
                  </h4>
                  <SubTabs
                    testId="api-docs-endpoint-langs"
                    value={exampleLang}
                    onChange={setExampleLang}
                    options={EXAMPLE_LANGS.map((l) => ({ id: l.id, label: l.label }))}
                  />
                  <DocsExample
                    label={EXAMPLE_LANGS.find((l) => l.id === exampleLang)!.label}
                    code={exampleFor(
                      selected.method,
                      selected.path,
                      exampleLang,
                      selectedExample?.body,
                      selectedHeaders.extra,
                      selectedHeaders.withAuth,
                    )}
                    testId="docs-endpoint-example"
                  />
                  {selectedExample?.response && (
                    <DocsExample label={responseLabel} code={selectedExample.response} testId="docs-endpoint-response" />
                  )}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {tab === 'examples' && (
        <section className="docs-section" data-testid="api-docs-examples">
          <h3>{t(lang, 'docsExamplesTitle')}</h3>
          <SubTabs
            testId="api-docs-example-ops"
            value={exampleOp}
            onChange={setExampleOp}
            options={EXAMPLE_OPS.map((o) => ({ id: o.id, label: t(lang, o.key) }))}
          />
          <p>
            <span className={methodClass(activeOp.method)}>{activeOp.method}</span> {activeOp.path}
          </p>
          <SubTabs
            testId="api-docs-example-langs"
            value={exampleLang}
            onChange={setExampleLang}
            options={EXAMPLE_LANGS.map((l) => ({ id: l.id, label: l.label }))}
          />
          <DocsExample
            label={EXAMPLE_LANGS.find((l) => l.id === exampleLang)!.label}
            code={exampleFor(
              activeOp.method,
              activeOp.path,
              exampleLang,
              activeOpExample?.body,
              activeOpHeaders.extra,
              activeOpHeaders.withAuth,
            )}
            testId="docs-op-example"
          />
          {activeOpExample?.response && (
            <DocsExample label={responseLabel} code={activeOpExample.response} testId="docs-op-response" />
          )}
        </section>
      )}

      {tab === 'webhooks' && (
        <section className="docs-section" data-testid="api-docs-webhooks">
          <h3>{t(lang, 'docsWebhooksTitle')}</h3>
          <p>{t(lang, 'docsWebhooksText')}</p>
          <SubTabs
            testId="api-docs-webhook-views"
            value={webhookView}
            onChange={setWebhookView}
            options={[
              { id: 'payload', label: t(lang, 'docsWebhookViewPayload') },
              { id: 'verify', label: t(lang, 'docsWebhookViewVerify') },
              { id: 'deliveries', label: t(lang, 'docsWebhookViewDeliveries') },
            ]}
          />
          {webhookView === 'payload' && (
            <>
              <h4>{t(lang, 'docsWebhookOutbound')}</h4>
              <p>
                {whOut.url || 'https://whmcs.example.com/hooks/autods'} — {whOut.events.join(', ')}
              </p>
              <p>{t(lang, 'docsWebhookPayloadNote')}</p>
              <DocsExample label="JSON" code={USAGE_PUSH_PAYLOAD} testId="docs-webhook-outbound-payload" />
              <h4>{t(lang, 'docsWebhookInbound')}</h4>
              <p>
                {whIn.endpoint_url || '/api/v1/webhooks/inbound'} — {whIn.accepted_events.join(', ')}
              </p>
              <DocsExample label="JSON" code={INBOUND_PAYLOAD} testId="docs-webhook-inbound-payload" />
            </>
          )}
          {webhookView === 'verify' && (
            <>
              <h4>{t(lang, 'docsVerifyTitle')}</h4>
              <p>{t(lang, 'docsVerifyHint')}</p>
              <SubTabs
                testId="api-docs-verify-langs"
                value={verifyLang}
                onChange={setVerifyLang}
                options={GUIDE_LANGS.map((l) => ({ id: l.id, label: l.label }))}
              />
              <DocsExample
                label={GUIDE_LANGS.find((l) => l.id === verifyLang)!.label}
                code={hmacVerifySnippet(verifyLang)}
                testId="docs-webhook-verify-example"
              />
              <p>{t(lang, 'docsWebhookRetry')}</p>
            </>
          )}
          {webhookView === 'deliveries' && (
            <>
              <h4>{t(lang, 'webhookDeliveries')}</h4>
              {deliveries.data.items.length === 0 ? (
                <p>{t(lang, 'webhookNoDeliveries')}</p>
              ) : (
                <table className="docs-table">
                  <thead>
                    <tr>
                      <th>{t(lang, 'webhookDirection')}</th>
                      <th>{t(lang, 'webhookEvent')}</th>
                      <th>{t(lang, 'webhookTargetUrl')}</th>
                      <th>{t(lang, 'webhookAttempts')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {deliveries.data.items.map((d) => (
                      <tr key={d.id} data-testid="docs-webhook-delivery-row">
                        <td>{t(lang, d.direction === 'inbound' ? 'directionInbound' : 'directionOutbound')}</td>
                        <td>{d.event}</td>
                        <td className="docs-path-cell">{d.target_or_source}</td>
                        <td>
                          {d.attempts} · {t(lang, d.status === 'delivered' ? 'delivered' : d.status === 'failed' ? 'failed' : 'pending')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </section>
      )}

      {tab === 'guides' && (
        <section className="docs-section" data-testid="api-docs-guides">
          <SubTabs
            testId="api-docs-guide-views"
            value={guideView}
            onChange={setGuideView}
            options={[
              { id: 'quickstart', label: t(lang, 'docsGuideViewQuickstart') },
              { id: 'whmcs', label: t(lang, 'docsGuideViewWhmcs') },
              { id: 'webhooks', label: t(lang, 'docsGuideViewWebhooks') },
            ]}
          />
          <SubTabs
            testId="api-docs-guide-langs"
            value={guideLang}
            onChange={setGuideLang}
            options={EXAMPLE_LANGS.map((l) => ({ id: l.id, label: l.label }))}
          />
          {guideView === 'quickstart' && (
            <>
              <h3>{t(lang, 'docsQuickstartTitle')}</h3>
              <p>{t(lang, 'docsQuickstartText')}</p>
              <DocsExample
                label={EXAMPLE_LANGS.find((l) => l.id === guideLang)!.label}
                code={exampleFor('POST', '/api/v1/auth/login', guideLang, loginExample.body, undefined, false)}
                testId="docs-guide-login-example"
              />
              <DocsExample
                label={EXAMPLE_LANGS.find((l) => l.id === guideLang)!.label}
                code={exampleFor('GET', '/api/v1/services', guideLang)}
                testId="docs-guide-list-example"
              />
              <p>{t(lang, 'docsConnectNote')}</p>
            </>
          )}
          {guideView === 'whmcs' && (
            <>
              <h3>{t(lang, 'docsWhmcsTitle')}</h3>
              <p>{t(lang, 'docsWhmcsText')}</p>
              <DocsExample
                label={EXAMPLE_LANGS.find((l) => l.id === guideLang)!.label}
                code={exampleFor(
                  'POST',
                  '/api/v1/whmcs/create',
                  guideLang,
                  EXAMPLE_BODIES['POST /api/v1/whmcs/create']!.body,
                  HMAC_HEADERS,
                  false,
                )}
                testId="docs-guide-whmcs-example"
              />
              {/* Round 3: the module's «راه اندازی سرویس» button calls
                  the HMAC provision endpoint (same signing scheme). */}
              <DocsExample
                label={EXAMPLE_LANGS.find((l) => l.id === guideLang)!.label}
                code={exampleFor(
                  'POST',
                  '/api/v1/whmcs/services/{service_id}/provision',
                  guideLang,
                  EXAMPLE_BODIES['POST /api/v1/whmcs/services/{service_id}/provision']!.body,
                  HMAC_HEADERS,
                  false,
                )}
                testId="docs-guide-whmcs-provision-example"
              />
              <p>{t(lang, 'docsModuleTest')}</p>
            </>
          )}
          {guideView === 'webhooks' && (
            <>
              <h3>{t(lang, 'docsWebhooksGuideTitle')}</h3>
              <p>{t(lang, 'docsWebhooksGuideText')}</p>
              <DocsExample label="JSON" code={USAGE_PUSH_PAYLOAD} testId="docs-guide-webhook-payload" />
              <p>{t(lang, 'docsVerifyHint')}</p>
            </>
          )}
        </section>
      )}
    </div>
  )
}
