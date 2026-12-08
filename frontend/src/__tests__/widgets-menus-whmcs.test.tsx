import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { cannedGet, resetCannedRound, resetCannedWidgetsRound } from '../cannedData'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

beforeEach(() => {
  resetCannedRound()
  resetCannedWidgetsRound()
})

function renderAuthed(route: string) {
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', email: 'canned@autods.local', role: 'super_admin' }))
  window.location.hash = '#/' + route
  return render(<App />)
}

async function renderWithTable(route: string, testId: string) {
  renderAuthed(route)
  await waitFor(() => expect(screen.getByTestId(testId)).toBeInTheDocument())
}

function widgetOrder(): string[] {
  const shells = screen.getByTestId('dashboard-widgets').querySelectorAll('.widget-shell')
  return Array.from(shells).map((el) => el.getAttribute('data-testid') || '')
}

describe('widgets round: dashboard — exactly 4 cards, exactly 6 widgets', () => {
  it('has exactly the 4 stat cards with the mock counts', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('dashboard-summary')).toBeInTheDocument())
    const boxes = screen.getByTestId('dashboard-summary').querySelectorAll('.summary-box')
    expect(boxes).toHaveLength(4)
    const numbers = Array.from(screen.getByTestId('dashboard-summary').querySelectorAll('.summary-text p')).map((el) => el.textContent)
    expect(numbers).toEqual(['4', '2', '4', '2'])
    // Card 1/2 navigate to services, 3/4 to customers.
    fireEvent.click(screen.getByTestId('summary-active-services'))
    await waitFor(() => expect(screen.getByTestId('services-table')).toBeInTheDocument())
  })

  it('has exactly the 6 widgets and no old widgets', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('dashboard-widgets')).toBeInTheDocument())
    expect(widgetOrder()).toEqual([
      'widget-service-status', 'widget-recent-customers', 'widget-high-usage',
      'widget-active-devices', 'widget-last-packages', 'widget-hourly-traffic',
    ])
    expect(screen.queryByTestId('usage-widget')).not.toBeInTheDocument()
    expect(screen.queryByTestId('alerts-widget')).not.toBeInTheDocument()
    expect(screen.queryByTestId('reports-widget')).not.toBeInTheDocument()
  })

  it('groups services by status with a count per status', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('service-status-widget')).toBeInTheDocument())
    // Mock: 4 active, 0 activating, 0 exhausted, 2 not-renewed.
    expect(screen.getByTestId('service-status-count-active')).toHaveTextContent('4')
    expect(screen.getByTestId('service-status-count-activating')).toHaveTextContent('0')
    expect(screen.getByTestId('service-status-count-exhausted')).toHaveTextContent('0')
    expect(screen.getByTestId('service-status-count-not-renewed')).toHaveTextContent('2')
    fireEvent.click(screen.getByTestId('service-status-group-active'))
    await waitFor(() => expect(screen.getByTestId('services-table')).toBeInTheDocument())
  })

  it('drags a widget to reorder it (measured DOM order)', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('dashboard-widgets')).toBeInTheDocument())
    expect(widgetOrder()[0]).toBe('widget-service-status')
    // Pointer drag (round 3 item 6): the grip resolves the drop target
    // with elementFromPoint, which jsdom has no implementation of —
    // assign it directly. The pointerdown is a MouseEvent typed
    // 'pointerdown': jsdom has no PointerEvent constructor, so
    // fireEvent.pointerDown never reaches the React handler.
    const target = screen.getByTestId('widget-last-packages')
    const doc = document as unknown as Record<string, unknown>
    const prev = doc.elementFromPoint
    doc.elementFromPoint = () => target
    try {
      act(() => {
        fireEvent(screen.getByTestId('widget-drag-service-status'),
          new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }))
        window.dispatchEvent(new MouseEvent('pointermove', { clientX: 10, clientY: 200 }))
        window.dispatchEvent(new MouseEvent('pointerup', { clientX: 10, clientY: 200 }))
      })
    } finally {
      if (prev === undefined) delete doc.elementFromPoint
      else doc.elementFromPoint = prev
    }
    expect(widgetOrder()[0]).toBe('widget-recent-customers')
    expect(widgetOrder()[3]).toBe('widget-service-status')
  })

  it('resizes a widget with the mouse (measured geometry)', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('dashboard-widgets')).toBeInTheDocument())
    const shell = screen.getByTestId('widget-service-status')
    expect(shell.style.width).toBe('')
    // Pointer resize (round 3 item 6): jsdom reports a 0 rect, so the
    // drag starts from the 400x300 fallback; +100x50 commits span 2
    // (any positive drag spans two in jsdom, where the grid is 0 wide)
    // and a 350px height — the persisted size model is the backend's
    // span contract, not pixels.
    fireEvent(screen.getByTestId('widget-resize-service-status'),
      new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 0, clientY: 0 }))
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 100, clientY: 50 }))
    window.dispatchEvent(new MouseEvent('pointerup', { clientX: 100, clientY: 50 }))
    await waitFor(() => expect(screen.getByTestId('widget-service-status').style.height).toBe('350px'))
    expect(screen.getByTestId('widget-service-status').style.gridColumn).toBe('span 2')
  })

  it('collapses and expands a widget', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('service-status-widget')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('widget-collapse-service-status'))
    expect(screen.queryByTestId('service-status-group-active')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('widget-collapse-service-status'))
    expect(screen.getByTestId('service-status-group-active')).toBeInTheDocument()
  })
})

describe('widgets round: menu groups + Profile from the avatar', () => {
  it('has no Profile button in the sidebar; groups expand/collapse', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('main-nav')).toBeInTheDocument())
    expect(screen.queryByTestId('nav-profile')).not.toBeInTheDocument()
    for (const route of ['customers', 'sent-notifications', 'purchased-traffic', 'customer-groups', 'devices', 'device-actions', 'nfsen', 'consumed-traffic', 'action-logs', 'services', 'service-groups', 'about', 'downloads', 'usage-guide', 'roles']) {
      expect(screen.getByTestId(`nav-${route}`)).toBeInTheDocument()
    }
    const groupBtns = document.querySelectorAll('.layout-nav-group-btn')
    expect(groupBtns.length).toBe(5)
    const customersSubmenu = screen.getByTestId('nav-sent-notifications').closest('.layout-nav-submenu')
    expect(customersSubmenu?.classList.contains('open')).toBe(false)
    fireEvent.click(groupBtns[0])
    expect(screen.getByTestId('nav-sent-notifications').closest('.layout-nav-submenu')?.classList.contains('open')).toBe(true)
    fireEvent.click(groupBtns[0])
    expect(screen.getByTestId('nav-sent-notifications').closest('.layout-nav-submenu')?.classList.contains('open')).toBe(false)
  })

  it('Profile page still loads from the header avatar dropdown', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('profile-menu-button')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('profile-menu-button'))
    fireEvent.click(screen.getByTestId('profile-menu-profile'))
    expect(screen.getByTestId('profile-card')).toBeInTheDocument()
  })

  it('global search finds the new pages', async () => {
    renderAuthed('dashboard')
    fireEvent.change(screen.getByTestId('global-search-input'), { target: { value: 'دانلودها' } })
    await waitFor(() => expect(screen.getAllByTestId('global-search-item')[0]).toHaveTextContent('دانلودها'))
  })
})

describe('widgets round: customers CRUD + popup delete', () => {
  it('creates, edits and deletes a customer (delete via popup)', async () => {
    await renderWithTable('customers', 'customers-table')
    expect(screen.getByTestId('customers-table')).toHaveTextContent('مشتری نمایشی ۰۱')
    fireEvent.click(screen.getByTestId('customer-create'))
    fireEvent.change(screen.getByTestId('customer-form-name'), { target: { value: 'Test Customer' } })
    fireEvent.change(screen.getByTestId('customer-form-email'), { target: { value: 'test@example.test' } })
    fireEvent.change(screen.getByTestId('customer-form-mobile'), { target: { value: '09120000099' } })
    fireEvent.change(screen.getByTestId('customer-form-whmcs'), { target: { value: '810099' } })
    fireEvent.click(screen.getByTestId('customer-form-submit'))
    await waitFor(() => expect(screen.getByTestId('customer-notice')).toHaveTextContent('مشتری ایجاد شد'))
    expect(screen.getByTestId('customers-table')).toHaveTextContent('Test Customer')
    // Edit the new row (id 7).
    fireEvent.click(screen.getByTestId('customer-edit-7'))
    fireEvent.change(screen.getByTestId('customer-form-name'), { target: { value: 'Test Customer 2' } })
    fireEvent.click(screen.getByTestId('customer-form-submit'))
    await waitFor(() => expect(screen.getByTestId('customer-notice')).toHaveTextContent('مشتری به‌روز شد'))
    expect(screen.getByTestId('customers-table')).toHaveTextContent('Test Customer 2')
    // Delete via the portaled confirm popup.
    fireEvent.click(screen.getByTestId('customer-delete-7'))
    expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await waitFor(() => expect(screen.getByTestId('customer-notice')).toHaveTextContent('مشتری حذف شد'))
    expect(screen.getByTestId('customers-table')).not.toHaveTextContent('Test Customer 2')
  })

  it('assigns an action to a customer', async () => {
    await renderWithTable('customers', 'customers-table')
    fireEvent.click(screen.getByTestId('customer-assign-1'))
    fireEvent.change(screen.getByTestId('customer-assign-action'), { target: { value: 'suspend' } })
    fireEvent.click(screen.getByTestId('customer-assign-submit'))
    await waitFor(() => expect(screen.getByTestId('customer-assign-done')).toBeInTheDocument())
  })
})

describe('widgets round: service form fields', () => {
  it('shows all §5 fields in the edit form and the auto ID on create', async () => {
    await renderWithTable('services', 'services-table')
    fireEvent.click(screen.getByTestId('service-edit-1'))
    await waitFor(() => expect(screen.getByTestId('service-edit-modal')).toBeInTheDocument())
    expect(screen.getByTestId('service-edit-id')).toHaveValue('ADS-SRV-2026-000001')
    expect(screen.getByTestId('service-edit-id')).toBeDisabled()
    expect(screen.getByTestId('service-edit-interface')).toHaveValue('Port-channel1')
    expect(screen.getByTestId('service-edit-router')).toHaveValue('rtr-edge-01')
    expect(screen.getByTestId('service-edit-shaped')).toHaveValue('100')
    expect(screen.getByTestId('service-edit-iprange')).toHaveValue('10.200.1.0/24')
    expect(screen.getByTestId('service-edit-iftype')).toHaveValue('port-channel')
    fireEvent.click(screen.getByTestId('modal-close'))
    fireEvent.click(screen.getByTestId('service-manual-create'))
    await waitFor(() => expect(screen.getByTestId('service-manual-modal')).toBeInTheDocument())
    expect(screen.getByTestId('service-id-auto')).toHaveValue(`ADS-SRV-${new Date().getFullYear()}-NNNNNN`)
    expect(screen.getByTestId('service-id-auto')).toBeDisabled()
  })

  it('edit-form router is a dropdown from the device list, keeping the stored value', async () => {
    await renderWithTable('services', 'services-table')
    fireEvent.click(screen.getByTestId('service-edit-1'))
    await waitFor(() => expect(screen.getByTestId('service-edit-modal')).toBeInTheDocument())
    const router = screen.getByTestId('service-edit-router')
    expect(router.tagName).toBe('SELECT')
    // Device list option (from /devices) is offered…
    expect(router).toHaveTextContent('srv-01')
    // …and the stored value (rtr-edge-01) is kept even though it is
    // not in the device list, so opening the form never wipes it.
    expect(router).toHaveValue('rtr-edge-01')
    fireEvent.change(router, { target: { value: 'srv-01' } })
    expect(router).toHaveValue('srv-01')
  })
})

describe('widgets round: new pages render', () => {
  it.each([
    ['sent-notifications', 'sent-notifications-list'],
    ['purchased-traffic', 'purchased-traffic-table'],
    ['customer-groups', 'customer-groups-table'],
    ['device-actions', 'device-actions-table'],
    ['consumed-traffic', 'consumed-traffic-table'],
    ['action-logs', 'action-logs-table'],
    ['about', 'about-hero'],
    ['downloads', 'downloads-card'],
    ['usage-guide', 'usage-guide-panel'],
  ])('renders %s', async (route, testId) => {
    await renderWithTable(route, testId)
  })

  it('consumed traffic filters by interface and by IP range', async () => {
    await renderWithTable('consumed-traffic', 'consumed-traffic-table')
    expect(screen.getByTestId('consumed-traffic-table')).toHaveTextContent('10.200.1.10')
    fireEvent.change(screen.getByTestId('consumed-filter-interface'), { target: { value: 'Vlan100' } })
    await waitFor(() => expect(screen.getByTestId('consumed-traffic-table')).toHaveTextContent('10.200.3.30'))
    expect(screen.getByTestId('consumed-traffic-table')).not.toHaveTextContent('10.200.1.10')
    fireEvent.change(screen.getByTestId('consumed-filter-interface'), { target: { value: '' } })
    fireEvent.change(screen.getByTestId('consumed-filter-ip-start'), { target: { value: '10.200.3.0' } })
    fireEvent.change(screen.getByTestId('consumed-filter-ip-end'), { target: { value: '10.200.4.255' } })
    await waitFor(() => expect(screen.getByTestId('consumed-traffic-table')).toHaveTextContent('10.200.4.40'))
    expect(screen.getByTestId('consumed-traffic-table')).not.toHaveTextContent('10.200.1.10')
  })

  it('customer groups popup create works', async () => {
    await renderWithTable('customer-groups', 'customer-groups-table')
    fireEvent.click(screen.getByTestId('customer-group-create'))
    fireEvent.change(screen.getByTestId('customer-group-name'), { target: { value: 'Test Group' } })
    fireEvent.click(screen.getByTestId('customer-group-submit'))
    await waitFor(() => expect(screen.getByTestId('customer-group-notice')).toHaveTextContent('گروه مشتری ایجاد شد'))
    expect(screen.getByTestId('customer-groups-table')).toHaveTextContent('Test Group')
  })

  it('about shows the panel version and the module version, labelled separately, with no amounts', async () => {
    renderAuthed('about')
    await waitFor(() => expect(screen.getByTestId('about-version')).toBeInTheDocument())
    // Hero: the PANEL version (package.json, 1.0.0) — never the module's 1.1.4.
    expect(screen.getByTestId('about-version')).toHaveTextContent('1.0.0')
    expect(screen.getByTestId('about-version')).not.toHaveTextContent('1.1.4')
    // System info tab: panel and module versions under their own labels.
    fireEvent.click(screen.getByTestId('about-tab-systemInfo'))
    await waitFor(() => expect(screen.getByTestId('about-panel-version')).toBeInTheDocument())
    expect(screen.getByTestId('about-panel-version')).toHaveTextContent('1.0.0')
    expect(screen.getByTestId('about-module-version')).toHaveTextContent('1.1.4')
    fireEvent.click(screen.getByTestId('about-tab-links'))
    expect(screen.getByTestId('about-github-link')).toHaveAttribute('href', 'https://github.com/rzatkv/AutoDS')
  })

  it('purchased traffic has no amount column and no price text (user, 2026-11-30)', async () => {
    await renderWithTable('purchased-traffic', 'purchased-traffic-table')
    const table = screen.getByTestId('purchased-traffic-table')
    // Exactly 5 columns: package, customer, service, date, status — no amount.
    expect(table.querySelectorAll('thead th')).toHaveLength(5)
    expect(table).not.toHaveTextContent('مبلغ')
    expect(table).not.toHaveTextContent('تومان')
    expect(table).not.toHaveTextContent('ریال')
    expect(table).not.toHaveTextContent('Amount')
    expect(table).not.toHaveTextContent('1500000')
    // Rows still show package, customer, service, date, status.
    expect(table).toHaveTextContent('DS-PRO-256')
    expect(table).toHaveTextContent('مشتری نمایشی ۰۱')
    expect(table).toHaveTextContent('ADS-SRV-2026-000001')
    // No price/amount input anywhere on the page.
    expect(document.querySelector('input[name*="price"], input[name*="amount"]')).toBeNull()
  })

  it('downloads shows the module version and the repo link', async () => {
    renderAuthed('downloads')
    await waitFor(() => expect(screen.getByTestId('downloads-module-version')).toBeInTheDocument())
    expect(screen.getByTestId('downloads-module-version')).toHaveTextContent('1.1.4')
    expect(screen.getByTestId('downloads-module-link')).toHaveAttribute('href', expect.stringContaining('github.com/rzatkv/AutoDS-WHMCS'))
  })

  it('module logs show the webhook category', async () => {
    renderAuthed('downloads')
    await waitFor(() => expect(screen.getByTestId('module-logs-table')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('module-logs-filter'), { target: { value: 'webhook' } })
    await waitFor(() => expect(screen.getAllByTestId('module-log-category-webhook')).toHaveLength(2))
    expect(screen.getAllByTestId('module-log-row')).toHaveLength(2)
  })

  it('usage guide switches tabs', async () => {
    renderAuthed('usage-guide')
    await waitFor(() => expect(screen.getByTestId('usage-guide-panel')).toBeInTheDocument())
    // Default section: login, 5 steps; the screenshot is a small
    // thumbnail now, so no pins render until it is clicked open.
    expect(screen.getByTestId('guide-figure-login')).toBeInTheDocument()
    expect(screen.getByTestId('guide-step-5')).toBeInTheDocument()
    expect(screen.queryByTestId('guide-pin-4')).not.toBeInTheDocument()
    // Clicking the thumbnail opens the full shot in a popup, pins and all.
    fireEvent.click(screen.getByTestId('guide-figure-login'))
    await waitFor(() => expect(screen.getByTestId('guide-image-modal')).toBeInTheDocument())
    expect(screen.getByTestId('guide-pin-4')).toBeInTheDocument()
    expect(screen.queryByTestId('guide-pin-5')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('modal-close'))
    await waitFor(() => expect(screen.queryByTestId('guide-image-modal')).not.toBeInTheDocument())
    fireEvent.click(screen.getByTestId('guide-tab-nfsen'))
    expect(screen.getByTestId('guide-step-1')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('guide-figure-nfsen'))
    await waitFor(() => expect(screen.getByTestId('guide-image-modal')).toBeInTheDocument())
    expect(screen.getByTestId('guide-pin-2')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('modal-close'))
    await waitFor(() => expect(screen.queryByTestId('guide-image-modal')).not.toBeInTheDocument())
    fireEvent.click(screen.getByTestId('guide-tab-services'))
    expect(screen.getByTestId('guide-step-5')).toBeInTheDocument()
    // Policies: step 2 is pinned on the secondary device-actions shot.
    fireEvent.click(screen.getByTestId('guide-tab-policies'))
    expect(screen.getByTestId('guide-figure-policies-secondary')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('guide-figure-policies-secondary'))
    await waitFor(() => expect(screen.getByTestId('guide-image-modal')).toBeInTheDocument())
    expect(screen.getByTestId('guide-pin-2')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('modal-close'))
    await waitFor(() => expect(screen.queryByTestId('guide-image-modal')).not.toBeInTheDocument())
    // Settings: step 1 has no pin (the manifest omits it).
    fireEvent.click(screen.getByTestId('guide-tab-settings'))
    expect(screen.getByTestId('guide-step-1')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('guide-figure-settings'))
    await waitFor(() => expect(screen.getByTestId('guide-image-modal')).toBeInTheDocument())
    expect(screen.queryByTestId('guide-pin-1')).not.toBeInTheDocument()
    expect(screen.getByTestId('guide-pin-2')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('modal-close'))
    await waitFor(() => expect(screen.queryByTestId('guide-image-modal')).not.toBeInTheDocument())
    // Dashboard: step 1 has no pin (the hourly-traffic widget is below
    // the fold of dashboard.jpg); step 2 pins the high-usage widget.
    fireEvent.click(screen.getByTestId('guide-tab-dashboard'))
    expect(screen.getByTestId('guide-step-1')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('guide-figure-dashboard'))
    await waitFor(() => expect(screen.getByTestId('guide-image-modal')).toBeInTheDocument())
    expect(screen.queryByTestId('guide-pin-1')).not.toBeInTheDocument()
    expect(screen.getByTestId('guide-pin-2')).toBeInTheDocument()
  })

  it('usage guide FAQ answers admin questions', async () => {
    renderAuthed('usage-guide')
    await waitFor(() => expect(screen.getByTestId('guide-faq')).toBeInTheDocument())
    // Ten questions; all answers closed at first.
    expect(screen.getByTestId('guide-faq-q-10')).toBeInTheDocument()
    expect(screen.queryByTestId('guide-faq-a-1')).not.toBeInTheDocument()
    // One open at a time: opening Q2 closes Q1.
    fireEvent.click(screen.getByTestId('guide-faq-q-1'))
    expect(screen.getByTestId('guide-faq-a-1')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('guide-faq-q-2'))
    expect(screen.getByTestId('guide-faq-a-2')).toBeInTheDocument()
    expect(screen.queryByTestId('guide-faq-a-1')).not.toBeInTheDocument()
    // Clicking the open question closes it again.
    fireEvent.click(screen.getByTestId('guide-faq-q-2'))
    expect(screen.queryByTestId('guide-faq-a-2')).not.toBeInTheDocument()
  })

  it('api docs show sample code per group', async () => {
    renderAuthed('api-docs')
    await waitFor(() => expect(screen.getByTestId('api-docs-page')).toBeInTheDocument())
    // Samples tab: every op renders a real-body sample with a copy button.
    fireEvent.click(screen.getByTestId('api-docs-tab-examples'))
    const sample = screen.getByTestId('docs-op-example')
    expect(sample.textContent).toMatch(/curl/)
    expect(sample.textContent).toMatch(/admin@example\.com/)
    expect(sample.querySelectorAll('[data-testid="docs-copy-button"]')).toHaveLength(1)
    // The same op renders in Python and Go too.
    fireEvent.click(screen.getByText('Python'))
    expect(screen.getByTestId('docs-op-example').textContent).toMatch(/import requests/)
    fireEvent.click(screen.getByText('Go'))
    expect(screen.getByTestId('docs-op-example').textContent).toMatch(/package main/)
  })
})

describe('widgets round: settings — API keys, sync interval, webhooks', () => {
  function openSettingsTab(tab: string, sectionId: string) {
    renderAuthed('settings')
    fireEvent.click(screen.getByTestId(`settings-tab-${tab}`))
    return waitFor(() => expect(screen.getByTestId(sectionId)).toBeInTheDocument())
  }

  it('creates an API key and shows the secret once', async () => {
    await openSettingsTab('api-keys', 'api-keys-section')
    expect(screen.getByTestId('api-keys-table')).toHaveTextContent('WHMCS محیط واقعی')
    // Round 3 item 10: creation moved into the modal popup.
    fireEvent.click(screen.getByTestId('api-key-create-open'))
    await waitFor(() => expect(screen.getByTestId('api-key-create-modal')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('api-key-name'), { target: { value: 'Test key' } })
    fireEvent.click(screen.getByTestId('api-key-create-submit'))
    await waitFor(() => expect(screen.getByTestId('api-key-secret')).toBeInTheDocument())
    expect(screen.getByTestId('api-key-secret')).toHaveTextContent('autods_live_')
    // Closing the modal discards the once-only secret.
    fireEvent.click(screen.getByTestId('api-key-secret-done'))
    await waitFor(() => expect(screen.queryByTestId('api-key-secret')).not.toBeInTheDocument())
    expect(screen.getByTestId('api-keys-table')).toHaveTextContent('Test key')
  })

  it('sync interval renders with default 5 and persists a change', async () => {
    await openSettingsTab('sync', 'sync-interval-section')
    expect(screen.getByTestId('sync-interval-minutes')).toHaveValue(5)
    fireEvent.change(screen.getByTestId('sync-interval-minutes'), { target: { value: '10' } })
    fireEvent.click(screen.getByTestId('sync-interval-save'))
    await waitFor(() => expect(screen.getByTestId('sync-interval-saved')).toBeInTheDocument())
    expect(cannedGet('/settings/sync-interval')).toEqual({ interval_minutes: 10 })
    expect(window.localStorage.getItem('autods.sync.interval')).toBe('10')
  })

  it('webhooks tab renders both directions + the delivery log with a direction filter', async () => {
    await openSettingsTab('webhooks', 'webhooks-settings-section')
    expect(screen.getByTestId('webhooks-outbound')).toBeInTheDocument()
    expect(screen.getByTestId('webhooks-inbound')).toBeInTheDocument()
    expect(screen.getByTestId('webhook-outbound-url')).toHaveValue('https://whmcs.example.com/hooks/autods')
    expect((screen.getByTestId('webhook-inbound-url') as HTMLInputElement).value).toContain('/api/v1/webhooks/inbound')
    expect(screen.getByTestId('webhook-outbound-event-usage.push')).toBeChecked()
    // Inbound events are the backend's INBOUND set, not the outbound one.
    expect(screen.getByTestId('webhook-inbound-event-service.purchased')).toBeChecked()
    expect(screen.queryByTestId('webhook-inbound-event-service.created')).not.toBeInTheDocument()
    // Test-send shows an ok result and appends a delivery row.
    fireEvent.click(screen.getByTestId('webhook-test-send'))
    await waitFor(() => expect(screen.getByTestId('webhook-test-result')).toBeInTheDocument())
    expect(screen.getByTestId('webhook-test-result')).toHaveTextContent('موفق')
    // Delivery log: 8 seeded rows + the test-send row; inbound filter leaves 4.
    await waitFor(() => expect(screen.getAllByTestId('webhook-delivery-row')).toHaveLength(9))
    fireEvent.change(screen.getByTestId('webhook-deliveries-direction'), { target: { value: 'inbound' } })
    await waitFor(() => expect(screen.getAllByTestId('webhook-delivery-row')).toHaveLength(4))
    fireEvent.change(screen.getByTestId('webhook-deliveries-direction'), { target: { value: 'outbound' } })
    await waitFor(() => expect(screen.getAllByTestId('webhook-delivery-row')).toHaveLength(5))
  })

  it('webhook secret regenerates and is shown once', async () => {
    // No server-side regenerate exists: the frontend generates the new
    // secret, PUTs it as `secret`, and shows it once from local state.
    await openSettingsTab('webhooks', 'webhooks-settings-section')
    fireEvent.click(screen.getByTestId('webhook-outbound-regenerate'))
    await waitFor(() => expect(screen.getByTestId('webhook-outbound-secret-new')).toBeInTheDocument())
    expect(screen.getByTestId('webhook-outbound-secret-new')).toHaveTextContent('whsec_')
    // The mock never returns a secret in the PUT response (backend parity).
    const after = cannedGet('/settings/webhooks') as { outbound: { secret: unknown; secret_configured: boolean } }
    expect(after.outbound.secret).toBeNull()
    expect(after.outbound.secret_configured).toBe(true)
  })

  it('settings links to the admins list', async () => {
    renderAuthed('settings')
    await waitFor(() => expect(screen.getByTestId('settings-admins-link')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('settings-admins-link'))
    await waitFor(() => expect(screen.getByTestId('admins-table')).toBeInTheDocument())
  })
})

describe('widgets round: mock contracts', () => {
  it('dashboard endpoints return the contract shapes', () => {
    expect(cannedGet('/dashboard/stats')).toEqual({
      active_services: 4, inactive_services: 2,
      active_customers_with_active_service: 4, customers_with_expired_or_deleted_service: 2,
    })
    const hourly = cannedGet('/dashboard/hourly-traffic') as { hours: Array<{ hour: string }> }
    expect(hourly.hours[0].hour).toBe('00')
    expect(hourly.hours[hourly.hours.length - 1].hour).toBe(String(new Date().getHours()).padStart(2, '0'))
    const layout = cannedGet('/dashboard/layout') as { order: string[] }
    expect(layout.order).toHaveLength(6)
  })

  it('WHMCS module settings carry only the customer-visibility flags (defaults true) — no money keys', () => {
    const settings = cannedGet('/whmcs/module/settings') as Record<string, unknown>
    expect(settings.show_usage_graph).toBe(true)
    expect(settings.show_usage_log).toBe(true)
    expect(settings.show_purchase_log).toBe(true)
    // Money lives ONLY in the WHMCS module: no currency/VAT keys here.
    expect('currency' in settings).toBe(false)
    expect('vat_enabled' in settings).toBe(false)
    expect('vat_percent' in settings).toBe(false)
  })

  it('sync interval defaults to 5 with no stored value (probe-caught: Number(null) is 0, not NaN)', async () => {
    window.localStorage.removeItem('autods.sync.interval')
    vi.resetModules()
    const fresh = await import('../cannedData')
    expect(fresh.cannedGet('/settings/sync-interval')).toEqual({ interval_minutes: 5 })
    // A stored 0/negative still clamps to the minimum 1, not the default.
    window.localStorage.setItem('autods.sync.interval', '0')
    vi.resetModules()
    const freshZero = await import('../cannedData')
    expect(freshZero.cannedGet('/settings/sync-interval')).toEqual({ interval_minutes: 1 })
    window.localStorage.removeItem('autods.sync.interval')
    vi.resetModules()
    await import('../cannedData')
  })

  it('webhook settings + deliveries return the backend shapes', () => {
    const settings = cannedGet('/settings/webhooks') as {
      outbound: { secret: unknown; secret_configured: boolean; events: string[] }
      inbound: { secret: unknown; accepted_events: string[]; endpoint_url: string }
    }
    expect(Object.keys(settings).sort()).toEqual(['inbound', 'outbound'])
    expect(settings.outbound.secret).toBeNull()
    expect(settings.inbound.secret).toBeNull()
    expect(settings.inbound.accepted_events).toContain('service.purchased')
    expect(settings.inbound.endpoint_url).toContain('/api/v1/webhooks/inbound')
    const deliveries = cannedGet('/settings/webhooks/deliveries') as {
      items: Array<{ target_or_source: string; direction: string }>
    }
    expect(deliveries.items.length).toBeGreaterThan(0)
    expect(deliveries.items[0].target_or_source).toBeTruthy()
    expect('deliveries' in (deliveries as unknown as Record<string, unknown>)).toBe(false)
  })
})
