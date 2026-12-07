import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

function renderAuthed(route: string) {
  window.localStorage.setItem('autods.token', 'test-token')
  // A signed-in user record, like a real login leaves behind — the
  // profile menu (which holds logout) only renders when user exists.
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', email: 'canned@autods.local', role: 'super_admin' }))
  window.location.hash = '#/' + route
  return render(<App />)
}

/**
 * Design-parity guards (2026-11-29): every visible difference
 * found in the side-by-side source comparison, pinned so a later
 * edit cannot silently reopen it.
 * Layout bugs cannot be caught by computed style (vitest runs with
 * css:false), so the stylesheet rules are pinned by reading styles.css
 * from disk, and the rendered chrome is pinned by testid.
 */
describe('LMP parity: topbar chrome', () => {
  it('has every LMP topbar control and no page title or user chip', () => {
    renderAuthed('dashboard')
    expect(screen.getByTestId('global-search')).toBeInTheDocument()
    expect(screen.getByTestId('notifications-bell')).toBeInTheDocument()
    expect(screen.getByTestId('theme-toggle')).toBeInTheDocument()
    expect(screen.getByTestId('language-toggle')).toBeInTheDocument()
    expect(screen.getByTestId('profile-menu-button')).toBeInTheDocument()
    expect(screen.getByTestId('live-badge')).toBeInTheDocument()
    // The preset picker lives in Settings now: no topbar
    // button and no dialog on any page.
    expect(screen.queryByTestId('theme-picker-toggle')).not.toBeInTheDocument()
    expect(screen.queryByTestId('theme-picker')).not.toBeInTheDocument()
    // No page title in the header (the page heading below
    // suffices); no username chip / logout text button either — the
    // profile menu owns those.
    expect(screen.queryByTestId('page-title')).not.toBeInTheDocument()
    expect(screen.queryByTestId('header-user')).not.toBeInTheDocument()
    expect(screen.queryByTestId('logout')).not.toBeInTheDocument()
    // The PWA install button was removed from the header (2026-11-29):
    // the app stays installable via the browser's own prompt.
    expect(screen.queryByTestId('install-button')).not.toBeInTheDocument()
    expect(screen.queryByTestId('install-dismiss')).not.toBeInTheDocument()
  })

  it('theme toggle is an icon button cycling dark -> auto -> light -> dark', () => {
    renderAuthed('dashboard')
    const toggle = screen.getByTestId('theme-toggle')
    expect(toggle.querySelector('svg')).not.toBeNull()
    // Mounted mode is dark (the default); the cycle from here is
    // dark -> auto -> light -> dark (auto resolves to light here).
    fireEvent.click(toggle)
    expect(document.documentElement.dataset.theme).toBe('light')
    // Auto mode carries the "A" badge.
    expect(toggle).toHaveTextContent('A')
    fireEvent.click(toggle)
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(toggle).not.toHaveTextContent('A')
    fireEvent.click(toggle)
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('language menu opens and switches the language', () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('language-toggle'))
    fireEvent.click(screen.getByTestId('language-option-en'))
    expect(document.documentElement.dir).toBe('ltr')
    expect(screen.getByTestId('nav-services')).toHaveTextContent('Services')
  })

  it('profile menu shows initials + email and holds the logout action', () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('profile-menu-button'))
    expect(screen.getByTestId('logout')).toBeInTheDocument()
    expect(screen.getByTestId('profile-menu-profile')).toBeInTheDocument()
    expect(screen.getByTestId('profile-menu-settings')).toBeInTheDocument()
  })
})

describe('LMP parity: profile page (LMP Profile.js)', () => {
  it('has the LMP avatar header and the account fields as a labelled read-only form', () => {
    renderAuthed('profile')
    const card = screen.getByTestId('profile-card')
    expect(card).toBeInTheDocument()
    // Gradient avatar circle with initials.
    expect(card.querySelector('.avatar-initials')).toHaveTextContent('D')
    expect(card.querySelector('.avatar-preview')).not.toBeNull()
    expect(card).toHaveTextContent('canned@autods.local')
    // Same data as the old stat-list, now as profile-form fields.
    const username = screen.getByDisplayValue('demo')
    const email = screen.getByDisplayValue('canned@autods.local')
    const role = screen.getByDisplayValue('مدیر ارشد')
    const language = screen.getByDisplayValue('FA')
    for (const input of [username, email, role, language]) {
      expect(input).toHaveAttribute('readOnly')
    }
    // No install button anywhere on the page either.
    expect(screen.queryByTestId('install-button')).not.toBeInTheDocument()
  })
})

describe('LMP parity: search and bell', () => {
  it('global search finds a service by public id and navigates to it', async () => {
    renderAuthed('dashboard')
    const input = screen.getByTestId('global-search-input') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'ADS-SRV-2026-000001' } })
    expect(screen.getByTestId('global-search-item')).toHaveTextContent('ADS-SRV-2026-000001')
    fireEvent.click(screen.getByTestId('global-search-item'))
    await waitFor(() => expect(screen.getByTestId('services-table')).toBeInTheDocument())
  })

  it('global search navigates with Enter to the first match', async () => {
    renderAuthed('dashboard')
    const input = screen.getByTestId('global-search-input') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'سرویس' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(screen.getByTestId('services-table')).toBeInTheDocument())
  })

  it('bell shows the unread count and opens a panel; mark-all-read clears it', () => {
    renderAuthed('dashboard')
    // Mock feed: 3 alerts, all unread.
    expect(screen.getByTestId('notif-badge')).toHaveTextContent('3')
    fireEvent.click(screen.getByTestId('notifications-bell'))
    expect(screen.getByTestId('notif-panel')).toBeInTheDocument()
    expect(screen.getAllByTestId('notif-item')).toHaveLength(3)
    fireEvent.click(screen.getByTestId('notif-mark-all'))
    expect(screen.queryByTestId('notif-badge')).not.toBeInTheDocument()
  })
})

describe('LMP parity: sidebar, bottom nav, dashboard', () => {
  it('sidebar links and bottom nav links carry lucide icons', () => {
    renderAuthed('dashboard')
    expect(screen.getByTestId('nav-services').querySelector('svg')).not.toBeNull()
    expect(screen.getByTestId('nav-bottom-services').querySelector('svg')).not.toBeNull()
    // The bottom-nav sliding pill is rendered for the active item.
    expect(document.querySelector('.layout-bottomnav-indicator')).not.toBeNull()
  })

  it('dashboard summary is LMP gradient cards with the live counts', async () => {
    renderAuthed('dashboard')
    const summary = await waitFor(() => screen.getByTestId('dashboard-summary'))
    expect(summary.querySelectorAll('.summary-box')).toHaveLength(4)
    // Widgets round (user 2026-11-30): exactly these 4 cards — active
    // services, inactive services, active customers with an active
    // service, customers with an expired/deleted service. Mock data:
    // 4 active / 2 inactive services, 4 / 2 customers.
    expect(summary).toHaveTextContent('سرویس‌های فعال')
    expect(summary).toHaveTextContent('سرویس‌های غیرفعال')
    expect(summary).toHaveTextContent('مشتریان فعال')
    expect(summary).toHaveTextContent('مشتریان غیرفعال')
    const numbers = Array.from(summary.querySelectorAll('.summary-text p')).map((el) => el.textContent)
    expect(numbers).toEqual(['4', '2', '4', '2'])
  })

  it('card titles are centred with a gradient icon chip', async () => {
    renderAuthed('dashboard')
    await waitFor(() => expect(screen.getByTestId('widget-service-status')).toBeInTheDocument())
    // One title per widget: the WidgetShell head renders it; the inner
    // Card is bare (no second .chart-title inside the shell body).
    const shell = screen.getByTestId('widget-service-status')
    const title = shell.querySelector('.widget-shell-head .chart-title')
    expect(title).not.toBeNull()
    expect(title?.querySelector('.chart-title-icon svg')).not.toBeNull()
    expect(shell.querySelector('.widget-shell-body .chart-title')).toBeNull()
  })
})

describe('LMP parity: stylesheet guards (structural)', () => {
  const css: string = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8')

  function ruleBlock(selector: string): string {
    const start = css.indexOf(selector)
    expect(start, `${selector} rule exists in styles.css`).toBeGreaterThanOrEqual(0)
    const end = css.indexOf('}', start)
    return css.slice(start, end)
  }

  it('sidebar is 280px glass like LMP Layout.css', () => {
    const block = ruleBlock('.layout-sidebar {')
    expect(block).toMatch(/width:\s*280px/)
    expect(block).toMatch(/background:\s*var\(--glass-menu\)/)
  })

  it('table cells are centred like LMP index.css', () => {
    expect(ruleBlock('table th, table td')).toMatch(/text-align:\s*center/)
  })

  it('chart cards are 20px radius with 16px padding like LMP Dashboard.css', () => {
    const block = ruleBlock('.chart-card {')
    expect(block).toMatch(/border-radius:\s*20px/)
    expect(block).toMatch(/padding:\s*16px/)
  })

  it('topbar controls share the 38px LMP height', () => {
    expect(ruleBlock('.theme-toggle {')).toMatch(/height:\s*38px/)
    expect(ruleBlock('.language-menu-button {')).toMatch(/height:\s*38px/)
    expect(ruleBlock('.notif-bell-btn {')).toMatch(/height:\s*38px/)
    expect(ruleBlock('.profile-menu {')).toMatch(/height:\s*38px/)
  })

  it('bottom-nav pill and icon rules exist', () => {
    expect(ruleBlock('.layout-bottomnav-indicator {')).toMatch(/background:\s*var\(--accent-soft\)/)
    expect(ruleBlock('.layout-bottomnav-icon svg {')).toMatch(/width:\s*20px/)
  })

  it('summary gradient card rules exist', () => {
    expect(css).toContain('.summary-box.summary-box--violet')
    expect(css).toContain('.summary-box.summary-box--green')
    expect(ruleBlock('.summary-icon {')).toMatch(/width:\s*44px/)
  })

  it('page titles are gradient h1s like LMP Dashboard.js / Profile.js', () => {
    expect(ruleBlock('.page-intro h1 {')).toMatch(/font-size:\s*24px/)
  })

  it('profile card, avatar and empty-state rules exist; no install-button rules', () => {
    expect(ruleBlock('.profile-card {')).toMatch(/padding:\s*24px/)
    expect(ruleBlock('.avatar-preview {')).toMatch(/border-radius:\s*50%/)
    expect(ruleBlock('.empty-state {')).toMatch(/border:\s*1px dashed/)
    expect(css).not.toContain('install-button')
    expect(css).not.toContain('install-dismiss')
  })

  it('sidebar brand uses the logo image, not the letter mark', () => {
    expect(ruleBlock('.layout-brand-logo {')).toMatch(/width:\s*34px/)
    expect(css).not.toContain('.layout-brand-mark')
  })
})

describe('LMP parity: fonts', () => {
  it('Poppins is the Latin font and Vazirmatn the Persian font, like LMP', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8')
    const main = readFileSync(join(process.cwd(), 'src/main.tsx'), 'utf8')
    // Body is Poppins; html[lang="fa"] switches to Vazirmatn.
    expect(css).toMatch(/font-family:\s*'Poppins'/)
    expect(css).toContain('html[lang="fa"] body')
    expect(css).toMatch(/html\[lang="fa"\][\s\S]{0,400}'Vazirmatn'/)
    // Both fonts are actually imported (the old Inter Latin font is gone).
    expect(main).toContain("@fontsource/poppins")
    expect(main).toContain("@fontsource/vazirmatn")
    expect(main).not.toContain("@fontsource/inter")
  })
})

describe('login CSS consolidation', () => {
  it('the stale login block is gone from styles.css; only the documented remainder stays', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8')
    for (const gone of [
      '.login-container {',
      '.login-orbs {',
      '.login-orb-1 {',
      '.login-hero {',
      '.login-form {',
      '.login-anim {',
      "[data-theme='dark'] .login-orb-1",
    ]) {
      expect(css, `${gone} must live in login.css only`).not.toContain(gone)
    }
    // Remainder with no login.css equivalent yet (see the comment in
    // styles.css): the standalone .login-link (the forgot-password
    // and 2FA links on the live login page use it outside any form
    // group). The register 520px cap is gone with the register page
    // itself. (The demo-fill button was removed in the 2026-12-01
    // LMP-parity round: the demo credentials are pre-filled, and
    // LMP's login has no refill button.)
    expect(css).not.toContain('.login-layout-single {')
    expect(css).toContain('.login-link {')
    // login.css still owns the login page styling.
    const loginCss = readFileSync(join(process.cwd(), 'src/login.css'), 'utf8')
    expect(loginCss).toContain('.login-container {')
    expect(loginCss).toContain('.login-form {')
  })
})
