/**
 * Playwright probe — device-form typing defect (user report via the
 * live-check browser task, 2026-12-01 ~11:20 Tehran).
 *
 * Defect: in the ADD-DEVICE dialog (#/devices), typing into the
 * hostname / address text fields only kept the FIRST character per
 * focus — typing "fw-02" produced hostname "f" and address "1".
 * Pasting the full value worked. The live-checker had to delete the
 * malformed row and re-create the device by pasting.
 *
 * The probe types CHARACTER BY CHARACTER (pressSequentially) — a
 * plain fill() sets the whole value in one event, exactly like a
 * paste, and does NOT reproduce the defect.
 *
 * Root cause (found by inspection, confirmed by this probe failing
 * before the fix): Modal's mount effect depends on `onClose`
 * (components/Modal.tsx: `useEffect(..., [onClose])` calls
 * `panelRef.current?.focus()`), and DevicesPage passed a fresh inline
 * `onClose={() => ...}` arrow on every render. Each keystroke sets
 * form state -> re-render -> new onClose identity -> the effect
 * re-runs -> focus is stolen from the input back to the modal panel,
 * so the remaining keystrokes land on the panel, not the input.
 * Fix (DevicesPage.tsx only): stable `useCallback` onClose handlers
 * for every modal on the page, so the effect runs once on mount.
 * The same pattern exists app-wide; the durable fix is to make
 * Modal's effect mount-only — flagged to the coordinator, not done
 * here (Modal.tsx is outside this worker's file list).
 *
 * Run it against the built demo (the coordinator owns the rebuild),
 * from frontend/:
 *
 *   VITE_BASE=/AutoDS/ npx vite preview --port 4173 &
 *   npx playwright test e2e/device-typing.probe.spec.ts
 *
 * (The preview needs the same VITE_BASE the demo was built with, so
 * it serves under /AutoDS/; the spec's default base URL already
 * follows the preview's / -> /AutoDS/ redirect.)
 * playwright.config.ts pins workers: 1 — parallel Chromium tabs crash
 * under this VM's memory pressure. Do not raise it.
 */
import { test, expect } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173'

async function seedSession(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('autods.token', 'probe-token')
    window.localStorage.setItem(
      'autods.user',
      JSON.stringify({ username: 'demo', email: 'canned@autods.local', role: 'super_admin' }),
    )
  })
}

test.describe('device form typing (add-device dialog)', () => {
  test.beforeEach(async ({ page }) => {
    await seedSession(page)
    await page.goto(base + '/#/devices')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('devices-table')).toBeVisible()
  })

  test('typing hostname + address char by char keeps the full value and focus', async ({ page }) => {
    await page.getByTestId('device-create').click()
    await expect(page.getByTestId('device-create-modal')).toBeVisible()

    const hostname = page.getByTestId('device-create-hostname')
    await hostname.click()
    // Character-by-character typing: the defect drops every
    // character after the first (focus is stolen to the modal panel).
    await hostname.pressSequentially('fw-02', { delay: 30 })
    await expect(hostname).toHaveValue('fw-02')
    await expect(hostname).toBeFocused()

    const address = page.getByTestId('device-create-address')
    await address.click()
    await address.pressSequentially('10.200.0.99', { delay: 30 })
    await expect(address).toHaveValue('10.200.0.99')
    await expect(address).toBeFocused()

    await page.getByTestId('device-create-submit').click()
    await expect(page.getByTestId('device-notice')).toContainText('دستگاه ایجاد شد')
    await expect(page.getByTestId('devices-table')).toContainText('fw-02')
  })

  test('typing in the edit-device dialog keeps the full value', async ({ page }) => {
    await page.getByTestId('device-edit-1').click()
    await expect(page.getByTestId('device-edit-modal')).toBeVisible()

    const hostname = page.getByTestId('device-edit-hostname')
    await hostname.click()
    await hostname.fill('')
    await hostname.pressSequentially('srv-01-edited', { delay: 30 })
    await expect(hostname).toHaveValue('srv-01-edited')
    await expect(hostname).toBeFocused()

    await page.getByTestId('device-edit-submit').click()
    await expect(page.getByTestId('devices-table')).toContainText('srv-01-edited')
  })
})
