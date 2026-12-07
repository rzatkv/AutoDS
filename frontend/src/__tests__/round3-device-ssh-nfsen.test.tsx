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

beforeEach(() => {
  resetCannedRound()
  resetLiveCanned()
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
})
