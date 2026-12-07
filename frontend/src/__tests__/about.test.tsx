import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { resetCannedRound, resetCannedWidgetsRound } from '../cannedData'

// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

beforeEach(() => {
  resetCannedRound()
  resetCannedWidgetsRound()
  window.localStorage.clear()
})

function renderAuthed(route: string) {
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', email: 'canned@autods.local', role: 'super_admin' }))
  window.location.hash = '#/' + route
  return render(<App />)
}

describe('about page rebuild (2026-12-01): LMP look, AutoDS content', () => {
  it('fa: hero shows the panel version (1.0.0), never the module version', async () => {
    renderAuthed('about')
    await waitFor(() => expect(screen.getByTestId('about-version')).toBeInTheDocument())
    expect(screen.getByTestId('about-version')).toHaveTextContent('1.0.0')
    expect(screen.getByTestId('about-version')).not.toHaveTextContent('1.1.4')
    expect(screen.getByTestId('about-hero')).toHaveTextContent('سامانه پایش ترافیک AutoDS')
  })

  it('fa: whats-new tab lists the AutoDS features', async () => {
    renderAuthed('about')
    await waitFor(() => expect(screen.getByTestId('about-features')).toBeInTheDocument())
    const features = screen.getByTestId('about-features')
    expect(features.querySelectorAll('li')).toHaveLength(4)
    expect(features).toHaveTextContent('سفارش در WHMCS تا فعال‌سازی خودکار سرویس')
    expect(features).toHaveTextContent('پایش مصرف واقعی ترافیک با NfSen')
    expect(features).toHaveTextContent('هشدار و اجرای سیاست‌ها هنگام اتمام ترافیک')
    expect(features).toHaveTextContent('اجرای اکشن روی دستگاه‌ها از راه SSH')
  })

  it('fa: system info shows panel and module versions under their own labels', async () => {
    renderAuthed('about')
    fireEvent.click(screen.getByTestId('about-tab-systemInfo'))
    await waitFor(() => expect(screen.getByTestId('about-panel-version')).toBeInTheDocument())
    expect(screen.getByTestId('about-panel-version')).toHaveTextContent('1.0.0')
    expect(screen.getByTestId('about-module-version')).toHaveTextContent('1.1.4')
    expect(screen.getByTestId('about-system-info')).toHaveTextContent('AutoDS Traffic WHMCS Module')
  })

  it('fa: links tab has the GitHub link and internal links; credits names the author', async () => {
    renderAuthed('about')
    fireEvent.click(screen.getByTestId('about-tab-links'))
    await waitFor(() => expect(screen.getByTestId('about-github-link')).toBeInTheDocument())
    expect(screen.getByTestId('about-github-link')).toHaveAttribute('href', 'https://github.com/rzatkv/AutoDS')
    fireEvent.click(screen.getByTestId('about-tab-credits'))
    await waitFor(() => expect(screen.getByTestId('about-credit')).toBeInTheDocument())
    expect(screen.getByTestId('about-credit')).toHaveTextContent('Reza Karimi')
    expect(screen.getByTestId('about-tab-panel')).toHaveTextContent('نسخه پنل از package.json خوانده می‌شود')
  })

  it('en: renders the panel version, module version and feature sections', async () => {
    window.localStorage.setItem('autods.lang', 'en')
    renderAuthed('about')
    await waitFor(() => expect(screen.getByTestId('about-version')).toBeInTheDocument())
    expect(screen.getByTestId('about-version')).toHaveTextContent('1.0.0')
    expect(screen.getByTestId('about-features')).toHaveTextContent('WHMCS order to automatic service activation')
    expect(screen.getByTestId('about-features')).toHaveTextContent('Real traffic-usage monitoring with NfSen')
    fireEvent.click(screen.getByTestId('about-tab-systemInfo'))
    await waitFor(() => expect(screen.getByTestId('about-panel-version')).toBeInTheDocument())
    expect(screen.getByTestId('about-panel-version')).toHaveTextContent('1.0.0')
    expect(screen.getByTestId('about-module-version')).toHaveTextContent('1.1.4')
    fireEvent.click(screen.getByTestId('about-tab-credits'))
    await waitFor(() => expect(screen.getByTestId('about-credit')).toBeInTheDocument())
    expect(screen.getByTestId('about-credit')).toHaveTextContent('Built with')
  })
})
