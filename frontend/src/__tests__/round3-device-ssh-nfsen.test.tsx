import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { cannedGet, resetCannedRound } from '../cannedData'
import { resetLiveCanned } from '../cannedData'

// Round 3, worker B — device SSH connection + NfSen servers (user,
// 2026-12-01) + the device-form typing defect (live report
// 2026-12-01 ~11:20 Tehran: typing kept only the first character
// per focus). Same live stub as the other suites.
vi.mock('../live/useLiveData', () => import('./live-stub'))

// Fail-next-call hooks for the modal-failure tests (user,
// 2026-12-08): the canned layer never rejects a create, so failed
// POSTs are injected here. The wrapper delegates everything else to
// the real api module untouched, so the other suites in this file
// see no difference. vi.hoisted: the mock factory runs before the
// file's top-level statements, so the shared state must be hoisted.
// failError: next POST /nfsen-sources/create. failDeviceError: next
// device call (POST /devices/create or PUT /devices/<id>) — the
// credentials step. deviceCalls records every device create/update
// so tests can prove the credentials step ran (or did not run).
const apiMock = vi.hoisted(() => ({
  failError: null as Error | null,
  failDeviceError: null as Error | null,
  createCalls: [] as string[],
  deviceCalls: [] as { method: string; path: string; body: unknown }[],
}))
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>()
  return {
    ...actual,
    apiPost: async <T,>(path: string, body: unknown) => {
      if (path.includes('/nfsen-sources/create')) {
        apiMock.createCalls.push(path)
        if (apiMock.failError) {
          const err = apiMock.failError
          apiMock.failError = null
          throw err
        }
      }
      if (path === '/devices/create') {
        apiMock.deviceCalls.push({ method: 'POST', path, body })
        if (apiMock.failDeviceError) {
          const err = apiMock.failDeviceError
          apiMock.failDeviceError = null
          throw err
        }
      }
      return actual.apiPost<T>(path, body)
    },
    apiPut: async <T,>(path: string, body: unknown) => {
      if (path.startsWith('/devices/')) {
        apiMock.deviceCalls.push({ method: 'PUT', path, body })
        if (apiMock.failDeviceError) {
          const err = apiMock.failDeviceError
          apiMock.failDeviceError = null
          throw err
        }
      }
      return actual.apiPut<T>(path, body)
    },
  }
})

beforeEach(() => {
  resetCannedRound()
  resetLiveCanned()
  apiMock.failError = null
  apiMock.failDeviceError = null
  apiMock.createCalls = []
  apiMock.deviceCalls = []
})

function renderRoute(route: string) {
  window.location.hash = '#/' + route
  return render(<App />)
}

function renderAuthed(route: string) {
  window.localStorage.setItem('autods.token', 'test-token')
  return renderRoute(route)
}

async function renderWithTable(route: string, testId: string) {
  renderAuthed(route)
  await waitFor(() => expect(screen.getByTestId(testId)).toBeInTheDocument())
}

const SRC_1_UUID = '11111111-1111-4111-8111-111111111111'

describe('round 3 worker B: device SSH connection fields', () => {
  it('create form collects SSH port, username, password and NfSen server', async () => {
    await renderWithTable('devices', 'devices-table')
    fireEvent.click(screen.getByTestId('device-create'))
    await expect(screen.getByTestId('device-create-modal')).toBeInTheDocument()
    expect(screen.getByTestId('device-create-port')).toHaveValue('22')
    expect(screen.getByTestId('device-create-ssh-username')).toBeInTheDocument()
    expect(screen.getByTestId('device-create-ssh-password')).toHaveAttribute('type', 'password')
    const select = screen.getByTestId('device-create-nfsen-source')
    expect(select).toBeInTheDocument()
    expect(select).toHaveTextContent('lab-src-01')
    expect(select).toHaveTextContent('edge-src-01')
  })

  it('creating a device stores the NfSen assignment + credential flag, never the password', async () => {
    await renderWithTable('devices', 'devices-table')
    fireEvent.click(screen.getByTestId('device-create'))
    fireEvent.change(screen.getByTestId('device-create-hostname'), { target: { value: 'fw-02' } })
    fireEvent.change(screen.getByTestId('device-create-address'), { target: { value: '10.200.0.99' } })
    fireEvent.change(screen.getByTestId('device-create-ssh-username'), { target: { value: 'netops' } })
    fireEvent.change(screen.getByTestId('device-create-ssh-password'), { target: { value: 'S3cret-ssh-pw' } })
    fireEvent.change(screen.getByTestId('device-create-nfsen-source'), { target: { value: SRC_1_UUID } })
    fireEvent.click(screen.getByTestId('device-create-submit'))
    await waitFor(() => expect(screen.getByTestId('devices-table')).toHaveTextContent('fw-02'))
    const devices = (cannedGet('/devices') as { devices: Array<Record<string, unknown>> }).devices
    const created = devices.find((d) => d.hostname === 'fw-02')
    expect(created).toBeDefined()
    expect(created?.nfsen_source_id).toBe(SRC_1_UUID)
    expect(created?.credential_set).toBe(true)
    expect(created?.ssh_username).toBe('netops')
    // The password must never land in mock state (or any payload).
    expect(JSON.stringify(devices)).not.toContain('S3cret-ssh-pw')
  })

  it('edit form prefills the SSH username and the assigned NfSen server', async () => {
    await renderWithTable('devices', 'devices-table')
    fireEvent.click(screen.getByTestId('device-edit-1'))
    await expect(screen.getByTestId('device-edit-modal')).toBeInTheDocument()
    expect(screen.getByTestId('device-edit-ssh-username')).toHaveValue('netops')
    expect(screen.getByTestId('device-edit-ssh-password')).toHaveValue('')
    expect(screen.getByTestId('device-edit-nfsen-source')).toHaveValue(SRC_1_UUID)
  })

  it('row test-connection shows an inline result labelled TCP-only (mock)', async () => {
    await renderWithTable('devices', 'devices-table')
    fireEvent.click(screen.getByTestId('device-test-1'))
    await waitFor(() => expect(screen.getByTestId('device-test-result-1')).toBeInTheDocument())
    expect(screen.getByTestId('device-test-result-1')).toHaveTextContent('Mock: TCP connection')
    expect(screen.getByTestId('device-test-result-1')).toHaveTextContent('TCP reachability only')
  })

  it('create-form test-connection reports inline without saving', async () => {
    await renderWithTable('devices', 'devices-table')
    fireEvent.click(screen.getByTestId('device-create'))
    fireEvent.change(screen.getByTestId('device-create-address'), { target: { value: '10.200.0.99' } })
    fireEvent.click(screen.getByTestId('device-create-test'))
    await waitFor(() => expect(screen.getByTestId('device-create-test-result')).toBeInTheDocument())
    expect(screen.getByTestId('device-create-test-result')).toHaveTextContent('10.200.0.99')
    expect(screen.getByTestId('device-create-test-result')).toHaveTextContent('TCP reachability only')
  })
})

describe('round 3 worker B: device-form typing defect', () => {
  it('typing hostname char by char keeps the full value and focus (create)', async () => {
    await renderWithTable('devices', 'devices-table')
    fireEvent.click(screen.getByTestId('device-create'))
    const hostname = screen.getByTestId('device-create-hostname') as HTMLInputElement
    hostname.focus()
    // One change event per keystroke, like real typing: before the
    // fix each re-render re-ran Modal's focus effect and stole focus
    // to the panel, so only the first character stuck.
    let typed = ''
    for (const ch of 'fw-02') {
      typed += ch
      fireEvent.change(hostname, { target: { value: typed } })
      expect(hostname).toHaveValue(typed)
      expect(document.activeElement).toBe(hostname)
    }
    expect(hostname).toHaveValue('fw-02')
    const address = screen.getByTestId('device-create-address') as HTMLInputElement
    address.focus()
    typed = ''
    for (const ch of '10.200.0.99') {
      typed += ch
      fireEvent.change(address, { target: { value: typed } })
      expect(address).toHaveValue(typed)
      expect(document.activeElement).toBe(address)
    }
  })

  it('typing hostname char by char keeps the full value and focus (edit)', async () => {
    await renderWithTable('devices', 'devices-table')
    fireEvent.click(screen.getByTestId('device-edit-1'))
    const hostname = screen.getByTestId('device-edit-hostname') as HTMLInputElement
    hostname.focus()
    fireEvent.change(hostname, { target: { value: '' } })
    let typed = ''
    for (const ch of 'srv-01-edited') {
      typed += ch
      fireEvent.change(hostname, { target: { value: typed } })
      expect(hostname).toHaveValue(typed)
      expect(document.activeElement).toBe(hostname)
    }
  })
})

describe('round 3 worker B: NfSen servers section', () => {
  it('shows name, host, port, status and last pull — never-pulled servers say so', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    const table = screen.getByTestId('nfsen-table')
    expect(table).toHaveTextContent('lab-src-01')
    expect(table).toHaveTextContent('127.0.0.1')
    expect(table).toHaveTextContent('2055')
    expect(table).toHaveTextContent('10.200.0.20')
    // lab-src-01 has a (mock, derived) last pull; edge-src-01 never pulled.
    expect(table).toHaveTextContent('برگرفته از آخرین داده ترافیک')
    expect(table).toHaveTextContent('هنوز دریافت نشده')
    // The mock-only note is shown: no live NfSen reading exists.
    expect(screen.getByText('فقط شبیه‌سازی')).toBeInTheDocument()
  })

  it('adding a server from the page works', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('nfsen-add'))
    fireEvent.change(screen.getByTestId('nfsen-add-name'), { target: { value: 'lab-src-99' } })
    fireEvent.change(screen.getByTestId('nfsen-add-server-address'), { target: { value: '10.200.0.99:9995' } })
    // SSH credentials are required on create (user 2026-12-08).
    fireEvent.change(screen.getByTestId('nfsen-add-ssh-username'), { target: { value: 'nfsen' } })
    fireEvent.change(screen.getByTestId('nfsen-add-ssh-password'), { target: { value: 'hunter2' } })
    fireEvent.click(screen.getByTestId('nfsen-add-submit'))
    await waitFor(() => expect(screen.getByTestId('nfsen-created')).toBeInTheDocument())
    expect(screen.getByTestId('nfsen-table')).toHaveTextContent('lab-src-99')
  })

  it('version is a dropdown of the supported versions, not free text (user 2026-12-07)', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('nfsen-add'))
    const select = screen.getByTestId('nfsen-add-flow')
    expect(select.tagName).toBe('SELECT')
    const options = [...select.querySelectorAll('option')].map((o) => o.value)
    expect(options).toEqual(['v9', 'v5', 'ipfix'])
    // The select only offers the three supported versions — an
    // unsupported version cannot be chosen at all.
    expect(select).toHaveValue('v9')
  })

  it('the server address field is labelled as a server address, not a collector', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('nfsen-add'))
    expect(screen.getByTestId('nfsen-add-modal')).toHaveTextContent('آدرس سرور')
    expect(screen.getByTestId('nfsen-add-modal')).not.toHaveTextContent('جمع‌کننده')
  })

  it('connection test opens a popup with the result, not inline text', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('source-test-connection-1'))
    await waitFor(() => expect(screen.getByTestId('nfsen-test-connection-modal')).toBeInTheDocument())
    const result = screen.getByTestId('nfsen-test-connection-result')
    expect(result).toHaveTextContent('تست موفق بود')
    expect(result).toHaveTextContent('Mock')
    // Nothing inline under the table: the result lives only in the popup.
    expect(screen.queryByTestId('nfsen-error')).not.toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('nfsen-test-connection-modal')).not.toBeInTheDocument()
  })

  it('collect test opens a popup with flows and bytes', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('source-test-collect-1'))
    await waitFor(() => expect(screen.getByTestId('nfsen-test-pull-modal')).toBeInTheDocument())
    const result = screen.getByTestId('nfsen-test-pull-result')
    expect(result).toHaveTextContent('تست موفق بود')
    expect(result).toHaveTextContent('ADS-SRV-2026-900001')
    expect(result).toHaveTextContent('Mock')
    expect(screen.queryByTestId('nfsen-error')).not.toBeInTheDocument()
  })

  it('a failed create keeps the modal open and shows the error inside it (user 2026-12-08)', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    apiMock.failError = new Error('API 400: data_root must be an absolute path')
    fireEvent.click(screen.getByTestId('nfsen-add'))
    fireEvent.change(screen.getByTestId('nfsen-add-name'), { target: { value: 'lab-src-99' } })
    fireEvent.change(screen.getByTestId('nfsen-add-server-address'), { target: { value: '10.200.0.99:9995' } })
    fireEvent.change(screen.getByTestId('nfsen-add-ssh-username'), { target: { value: 'nfsen' } })
    fireEvent.change(screen.getByTestId('nfsen-add-ssh-password'), { target: { value: 'hunter2' } })
    fireEvent.click(screen.getByTestId('nfsen-add-submit'))
    await waitFor(() => expect(screen.getByTestId('nfsen-add-submit-error')).toBeInTheDocument())
    // The modal stays open with the values kept, so the failure can
    // be corrected — it used to close and show only small inline
    // text under the table.
    expect(screen.getByTestId('nfsen-add-modal')).toBeInTheDocument()
    expect(screen.getByTestId('nfsen-add-submit-error')).toHaveTextContent('API 400: data_root must be an absolute path')
    expect(screen.getByTestId('nfsen-add-name')).toHaveValue('lab-src-99')
    expect(screen.queryByTestId('nfsen-error')).not.toBeInTheDocument()
    expect(screen.queryByTestId('nfsen-created')).not.toBeInTheDocument()
    expect(screen.getByTestId('nfsen-table')).not.toHaveTextContent('lab-src-99')
  })

  it('client-side validation blocks a Persian source name without submitting', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('nfsen-add'))
    fireEvent.change(screen.getByTestId('nfsen-add-name'), { target: { value: 'منبع-تست' } })
    fireEvent.change(screen.getByTestId('nfsen-add-server-address'), { target: { value: '10.200.0.99:9995' } })
    fireEvent.click(screen.getByTestId('nfsen-add-submit'))
    await waitFor(() => expect(screen.getByTestId('nfsen-add-name-error')).toBeInTheDocument())
    expect(screen.getByTestId('nfsen-add-name-error')).toHaveTextContent('انگلیسی')
    expect(screen.getByTestId('nfsen-add-modal')).toBeInTheDocument()
    expect(apiMock.createCalls).toHaveLength(0)
    expect(screen.queryByTestId('nfsen-created')).not.toBeInTheDocument()
  })

  it('client-side validation blocks a relative data path without submitting', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('nfsen-add'))
    fireEvent.change(screen.getByTestId('nfsen-add-name'), { target: { value: 'lab-src-99' } })
    fireEvent.change(screen.getByTestId('nfsen-add-server-address'), { target: { value: '10.200.0.99:9995' } })
    fireEvent.change(screen.getByTestId('nfsen-add-data-root'), { target: { value: 'var/cache/nfsen' } })
    fireEvent.click(screen.getByTestId('nfsen-add-submit'))
    await waitFor(() => expect(screen.getByTestId('nfsen-add-data-root-error')).toBeInTheDocument())
    expect(screen.getByTestId('nfsen-add-data-root-error')).toHaveTextContent('مطلق')
    expect(screen.getByTestId('nfsen-add-modal')).toBeInTheDocument()
    expect(apiMock.createCalls).toHaveLength(0)
    expect(screen.queryByTestId('nfsen-created')).not.toBeInTheDocument()
  })

  it('the edit modal contains a data-root field prefilled from the server', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('source-edit-1'))
    await waitFor(() => expect(screen.getByTestId('source-edit-modal')).toBeInTheDocument())
    const dataRoot = screen.getByTestId('source-edit-data-root')
    expect(dataRoot).toBeInTheDocument()
    // Canned rows carry no data_root, so the form falls back to the
    // same default as the add form; real rows prefill their own path.
    expect(dataRoot).toHaveValue('/var/cache/nfsen')
  })

  it('editing the data root to a relative path is blocked by validation', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('source-edit-1'))
    await waitFor(() => expect(screen.getByTestId('source-edit-modal')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('source-edit-data-root'), { target: { value: 'var/cache/nfsen' } })
    fireEvent.click(screen.getByTestId('source-edit-submit'))
    await waitFor(() => expect(screen.getByTestId('source-edit-data-root-error')).toBeInTheDocument())
    expect(screen.getByTestId('source-edit-modal')).toBeInTheDocument()
  })

  it('editing the data root to a valid absolute path saves and closes', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('source-edit-1'))
    await waitFor(() => expect(screen.getByTestId('source-edit-modal')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('source-edit-data-root'), { target: { value: '/data/nfsen' } })
    fireEvent.click(screen.getByTestId('source-edit-submit'))
    await waitFor(() => expect(screen.queryByTestId('source-edit-modal')).not.toBeInTheDocument())
  })
})

describe('NfSen SSH credentials on the page (user 2026-12-08)', () => {
  function fillAddSsh(username: string, password: string) {
    fireEvent.change(screen.getByTestId('nfsen-add-ssh-username'), { target: { value: username } })
    fireEvent.change(screen.getByTestId('nfsen-add-ssh-password'), { target: { value: password } })
  }
  function cannedDevices() {
    return (cannedGet('/devices') as { devices: Array<Record<string, unknown>> }).devices
  }

  it('the add modal has SSH username and password fields, both required on create', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('nfsen-add'))
    await waitFor(() => expect(screen.getByTestId('nfsen-add-modal')).toBeInTheDocument())
    expect(screen.getByTestId('nfsen-add-ssh-username')).toBeInTheDocument()
    expect(screen.getByTestId('nfsen-add-ssh-password')).toHaveAttribute('type', 'password')
    expect(screen.getByTestId('nfsen-add-modal')).toHaveTextContent('نام کاربری SSH')
    expect(screen.getByTestId('nfsen-add-modal')).toHaveTextContent('گذرواژه SSH')
    // Name + address filled, SSH left blank: both inline errors, no POST.
    fireEvent.change(screen.getByTestId('nfsen-add-name'), { target: { value: 'ssh-src-01' } })
    fireEvent.change(screen.getByTestId('nfsen-add-server-address'), { target: { value: '10.200.0.99:2055' } })
    fireEvent.click(screen.getByTestId('nfsen-add-submit'))
    await waitFor(() => expect(screen.getByTestId('nfsen-add-ssh-username-error')).toBeInTheDocument())
    expect(screen.getByTestId('nfsen-add-ssh-password-error')).toBeInTheDocument()
    expect(screen.getByTestId('nfsen-add-modal')).toBeInTheDocument()
    expect(apiMock.createCalls).toHaveLength(0)
    expect(screen.queryByTestId('nfsen-created')).not.toBeInTheDocument()
  })

  it('creating a source stores SSH credentials on a new device for its host', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('nfsen-add'))
    fireEvent.change(screen.getByTestId('nfsen-add-name'), { target: { value: 'ssh-src-01' } })
    fireEvent.change(screen.getByTestId('nfsen-add-server-address'), { target: { value: '10.200.0.99:2055' } })
    fillAddSsh('nfsen', 'hunter2')
    fireEvent.click(screen.getByTestId('nfsen-add-submit'))
    await waitFor(() => expect(screen.getByTestId('nfsen-created')).toBeInTheDocument())
    expect(screen.getByTestId('nfsen-table')).toHaveTextContent('ssh-src-01')
    // The device step ran once: a new device for the source host.
    expect(apiMock.deviceCalls).toHaveLength(1)
    expect(apiMock.deviceCalls[0].method).toBe('POST')
    expect(apiMock.deviceCalls[0].path).toBe('/devices/create')
    const body = apiMock.deviceCalls[0].body as Record<string, unknown>
    expect(body.mgmt_ip).toBe('10.200.0.99')
    expect(body.ssh_username).toBe('nfsen')
    expect(body.role).toBe('monitor')
    expect(body.mgmt_port).toBe(22)
    const created = cannedDevices().find((d) => d.address === '10.200.0.99')
    expect(created).toBeDefined()
    expect(created?.ssh_username).toBe('nfsen')
    expect(created?.credential_set).toBe(true)
    expect(created?.role).toBe('monitor')
    // The password must never land in mock state (or any payload).
    expect(JSON.stringify(cannedDevices())).not.toContain('hunter2')
  })

  it('the edit modal prefills the SSH username from the matched device and a blank password keeps the stored credentials', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    // Step 1: create a source on 10.200.0.11, where canned device 1
    // (srv-01) already lives — the credentials step updates it in
    // place instead of creating a second device.
    fireEvent.click(screen.getByTestId('nfsen-add'))
    fireEvent.change(screen.getByTestId('nfsen-add-name'), { target: { value: 'prefill-src-01' } })
    fireEvent.change(screen.getByTestId('nfsen-add-server-address'), { target: { value: '10.200.0.11:2055' } })
    fillAddSsh('ops-admin', 's3cret')
    fireEvent.click(screen.getByTestId('nfsen-add-submit'))
    await waitFor(() => expect(screen.getByTestId('nfsen-created')).toBeInTheDocument())
    expect(apiMock.deviceCalls).toHaveLength(1)
    expect(apiMock.deviceCalls[0].method).toBe('PUT')
    expect(apiMock.deviceCalls[0].path).toBe('/devices/1')
    const updated = cannedDevices().find((d) => d.id === 1)
    expect(updated?.ssh_username).toBe('ops-admin')
    expect(updated?.credential_set).toBe(true)
    // Step 2: edit that source — the username is prefilled from the
    // matched device, the password is blank with the keep-it hint.
    fireEvent.click(screen.getByText('prefill-src-01'))
    await waitFor(() => expect(screen.getByTestId('source-edit-modal')).toBeInTheDocument())
    expect(screen.getByTestId('source-edit-ssh-username')).toHaveValue('ops-admin')
    expect(screen.getByTestId('source-edit-ssh-password')).toHaveValue('')
    expect(screen.getByTestId('source-edit-ssh-password')).toHaveAttribute('placeholder', expect.stringContaining('خالی بگذارید'))
    const deviceCallsBeforeEdit = apiMock.deviceCalls.length
    // Change only the data root, leave the password blank, save.
    fireEvent.change(screen.getByTestId('source-edit-data-root'), { target: { value: '/data/nfsen' } })
    fireEvent.click(screen.getByTestId('source-edit-submit'))
    await waitFor(() => expect(screen.queryByTestId('source-edit-modal')).not.toBeInTheDocument())
    // No credentials call at all on an edit with a blank password:
    // the stored credentials are untouched.
    expect(apiMock.deviceCalls.length).toBe(deviceCallsBeforeEdit)
    const kept = cannedDevices().find((d) => d.id === 1)
    expect(kept?.ssh_username).toBe('ops-admin')
    expect(kept?.credential_set).toBe(true)
  })

  it('editing with a new password updates the stored credentials', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    // lab-src-01 (127.0.0.1) has no device yet: the edit username
    // starts empty and the password is blank.
    fireEvent.click(screen.getByTestId('source-edit-1'))
    await waitFor(() => expect(screen.getByTestId('source-edit-modal')).toBeInTheDocument())
    expect(screen.getByTestId('source-edit-ssh-username')).toHaveValue('')
    expect(screen.getByTestId('source-edit-ssh-password')).toHaveValue('')
    fireEvent.change(screen.getByTestId('source-edit-ssh-username'), { target: { value: 'root' } })
    fireEvent.change(screen.getByTestId('source-edit-ssh-password'), { target: { value: 'new-pw' } })
    fireEvent.click(screen.getByTestId('source-edit-submit'))
    await waitFor(() => expect(screen.queryByTestId('source-edit-modal')).not.toBeInTheDocument())
    expect(apiMock.deviceCalls).toHaveLength(1)
    expect(apiMock.deviceCalls[0].method).toBe('POST')
    expect(apiMock.deviceCalls[0].path).toBe('/devices/create')
    const created = cannedDevices().find((d) => d.address === '127.0.0.1')
    expect(created).toBeDefined()
    expect(created?.ssh_username).toBe('root')
    expect(created?.credential_set).toBe(true)
    expect(JSON.stringify(cannedDevices())).not.toContain('new-pw')
  })

  it('a failed credentials step keeps the modal open, shows the error, and rolls the source back', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    apiMock.failDeviceError = new Error('API 500: device store unavailable')
    fireEvent.click(screen.getByTestId('nfsen-add'))
    fireEvent.change(screen.getByTestId('nfsen-add-name'), { target: { value: 'fail-cred-src' } })
    fireEvent.change(screen.getByTestId('nfsen-add-server-address'), { target: { value: '10.200.0.98:2055' } })
    fillAddSsh('nfsen', 'hunter2')
    fireEvent.click(screen.getByTestId('nfsen-add-submit'))
    await waitFor(() => expect(screen.getByTestId('nfsen-add-submit-error')).toBeInTheDocument())
    // The modal stays open with the values kept and the exact error
    // inside it — and the source POST is rolled back, so the table
    // has no half-created source without SSH access.
    expect(screen.getByTestId('nfsen-add-modal')).toBeInTheDocument()
    expect(screen.getByTestId('nfsen-add-submit-error')).toHaveTextContent('API 500: device store unavailable')
    expect(screen.getByTestId('nfsen-add-name')).toHaveValue('fail-cred-src')
    expect(screen.queryByTestId('nfsen-created')).not.toBeInTheDocument()
    expect(screen.getByTestId('nfsen-table')).not.toHaveTextContent('fail-cred-src')
    expect(apiMock.deviceCalls).toHaveLength(1)
  })

  it('a hostname collector cannot store SSH credentials — blocked before submit', async () => {
    await renderWithTable('nfsen', 'nfsen-table')
    fireEvent.click(screen.getByTestId('nfsen-add'))
    fireEvent.change(screen.getByTestId('nfsen-add-name'), { target: { value: 'host-src-01' } })
    fireEvent.change(screen.getByTestId('nfsen-add-server-address'), { target: { value: 'nfsen.local:2055' } })
    fillAddSsh('nfsen', 'hunter2')
    fireEvent.click(screen.getByTestId('nfsen-add-submit'))
    await waitFor(() => expect(screen.getByTestId('nfsen-add-ssh-host-error')).toBeInTheDocument())
    expect(screen.getByTestId('nfsen-add-ssh-host-error')).toHaveTextContent('IP')
    expect(screen.getByTestId('nfsen-add-modal')).toBeInTheDocument()
    expect(apiMock.createCalls).toHaveLength(0)
    expect(apiMock.deviceCalls).toHaveLength(0)
    expect(screen.queryByTestId('nfsen-created')).not.toBeInTheDocument()
  })
})
