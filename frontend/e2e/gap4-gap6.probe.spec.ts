/**
 * Playwright probe for the GAP 4 (separate Roles page) + GAP 6
 * (functional Actions list page) fix round.
 *
 * Run it against the built demo (the coordinator owns the rebuild),
 * from frontend/:
 *
 *   VITE_BASE=/AutoDS/ npx vite preview --port 4173 &
 *   npx playwright test
 *
 * (The preview needs the same VITE_BASE the demo was built with, so
 * it serves under /AutoDS/; the spec's default base URL already
 * follows the preview's / -> /AutoDS/ redirect.)
 * playwright.config.ts pins workers: 1 — parallel Chromium tabs crash
 * under this VM's memory pressure (the probe ran 2/4 with failures
 * moving between runs until it was run serially). Do not raise it
 * without re-running the probe under load.
 *
 * (@playwright/test is installed in this tree and Chromium lives in
 * ~/.cache/ms-playwright. The probe seeds the demo session in
 * localStorage (the same keys the Vitest harness uses: autods.token +
 * autods.user) and drives the real built demo in a browser. Base URL
 * defaults to the local preview; point PLAYWRIGHT_BASE_URL at
 * https://rzatkv.github.io/AutoDS/ to probe the live Pages demo
 * instead.)
 */
import { test, expect } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173'

test.beforeEach(async ({ page }) => {
  // Seed the session BEFORE the app loads: the auth state is read on
  // mount, so setting localStorage after the first goto leaves the
  // app on the login page (hash-only navigation does not re-check).
  await page.addInitScript(() => {
    window.localStorage.setItem('autods.token', 'probe-token')
    window.localStorage.setItem(
      'autods.user',
      JSON.stringify({ username: 'demo', email: 'canned@autods.local', role: 'super_admin' }),
    )
  })
  await page.goto(base + '/#/dashboard')
  // Let the webfonts settle: font swap changes button metrics for ~1s
  // after load and makes Playwright's stability check retry clicks.
  await page.evaluate(() => document.fonts.ready)
})

test('GAP 4: Roles page loads from the sidebar; create/edit/delete work', async ({ page }) => {
  await page.goto(base + '/#/dashboard')
  await expect(page.getByTestId('main-nav')).toBeVisible()
  // Groups are accordions (display:none when closed) and only the
  // active route's group auto-opens — on the dashboard the Management
  // group is closed, so expand it first, like a user would.
  await page.locator('.layout-nav-group-btn', { hasText: 'مدیریت' }).click()
  await expect(page.getByTestId('nav-roles')).toBeVisible()
  await page.getByTestId('nav-roles').click()
  await expect(page.getByTestId('roles-list')).toBeVisible()
  await expect(page.getByTestId('role-super_admin')).toBeVisible()
  await expect(page.getByTestId('role-operator')).toBeVisible()

  // Create
  await page.getByTestId('role-add').click()
  await expect(page.getByTestId('role-form-modal')).toBeVisible()
  await page.getByTestId('role-code').fill('probe_agent')
  await page.getByTestId('role-name-en').fill('Probe Agent')
  await page.getByTestId('role-name-fa').fill('پروب')
  await page.getByTestId('role-perm-services.read').click()
  await page.getByTestId('role-form-submit').click()
  await expect(page.getByTestId('roles-notice')).toContainText('نقش ایجاد شد')
  await expect(page.getByTestId('role-probe_agent')).toBeVisible()

  // Edit
  await page.getByTestId('role-edit-probe_agent').click()
  await page.getByTestId('role-name-fa').fill('پروب ۲')
  await page.getByTestId('role-form-submit').click()
  await expect(page.getByTestId('roles-notice')).toContainText('نقش به‌روز شد')
  await expect(page.getByTestId('role-probe_agent')).toContainText('پروب ۲')

  // Delete
  await page.getByTestId('role-delete-probe_agent').click()
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('roles-notice')).toContainText('نقش حذف شد')
  await expect(page.getByTestId('role-probe_agent')).toHaveCount(0)

  // Admins page still works and carries no roles section.
  await page.goto(base + '/#/admins')
  await expect(page.getByTestId('admins-table')).toBeVisible()
  await expect(page.getByTestId('roles-section')).toHaveCount(0)
})

test('GAP 6: Actions list page buttons navigate to shells and templates', async ({ page }) => {
  await page.goto(base + '/#/device-actions')
  await expect(page.getByTestId('device-actions-table')).toBeVisible()
  await page.getByTestId('device-actions-manage-shells').click()
  await expect(page.getByTestId('devices-table')).toBeVisible()
  await page.goto(base + '/#/device-actions')
  await expect(page.getByTestId('device-actions-table')).toBeVisible()
  await page.getByTestId('device-actions-manage-templates').click()
  await expect(page.getByTestId('templates-table')).toBeVisible()
  await page.goto(base + '/#/device-actions')
  await expect(page.getByTestId('device-actions-table')).toBeVisible()
  // Round 3 tabbed the page (policies is the default tab): the template
  // manage buttons live on the templates tab.
  await page.getByTestId('device-actions-tab-templates').click()
  await expect(page.getByTestId('device-actions-template-manage-1')).toBeVisible()
  await page.getByTestId('device-actions-template-manage-1').click()
  // Round 3 (C2): manage opens the full edit modal, it no longer
  // navigates away to the templates page.
  await expect(page.getByTestId('device-actions-template-manage-modal')).toBeVisible()
})

test('GAP 6: per-device Shells button opens the modal; add/edit/delete work', async ({ page }) => {
  await page.goto(base + '/#/device-actions')
  await expect(page.getByTestId('device-actions-table')).toBeVisible()
  await page.getByTestId('device-actions-manage-shells').click()
  await expect(page.getByTestId('devices-table')).toBeVisible()
  await page.getByTestId('device-shells-1').click()
  await expect(page.getByTestId('device-shells-modal')).toBeVisible()
  await expect(page.getByTestId('device-action-shells-list')).toContainText('AUTODS-THROTTLE')

  // Add
  await page.getByTestId('action-shell-add').click()
  await expect(page.getByTestId('action-shell-form')).toBeVisible()
  await page.getByTestId('action-shell-name').fill('PROBE-SHELL')
  await page.getByTestId('action-shell-content').fill('echo probe')
  await page.getByTestId('action-shell-submit').click()
  await expect(page.getByTestId('device-notice')).toContainText('شل ایجاد شد')
  await expect(page.getByTestId('device-action-shells-list')).toContainText('PROBE-SHELL')

  // Edit (the mock assigns the next id; find the row by name, not id).
  const row = page.locator('[data-testid="device-action-shells-list"] li', { hasText: 'PROBE-SHELL' })
  await row.getByTestId(/^action-shell-edit-/).click()
  await expect(page.getByTestId('action-shell-form')).toBeVisible()
  await page.getByTestId('action-shell-name').fill('PROBE-SHELL-2')
  await page.getByTestId('action-shell-submit').click()
  await expect(page.getByTestId('device-action-shells-list')).toContainText('PROBE-SHELL-2')

  // Delete
  const row2 = page.locator('[data-testid="device-action-shells-list"] li', { hasText: 'PROBE-SHELL-2' })
  await row2.getByTestId(/^action-shell-delete-/).click()
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByTestId('device-action-shells-list')).not.toContainText('PROBE-SHELL')
})

test.describe('mobile 412px', () => {
  test.use({ viewport: { width: 412, height: 915 } })

  test('GAP 6 (412px): Shells button is reachable without horizontal scrolling', async ({ page }) => {
    await page.goto(base + '/#/device-actions')
    await expect(page.getByTestId('device-actions-table')).toBeVisible()
    await page.getByTestId('device-actions-manage-shells').click()
    await expect(page.getByTestId('devices-table')).toBeVisible()
    const box = await page.getByTestId('device-shells-1').boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(412)
    await page.getByTestId('device-shells-1').click()
    await expect(page.getByTestId('device-shells-modal')).toBeVisible()
    await expect(page.getByTestId('device-action-shells-list')).toContainText('AUTODS-THROTTLE')
  })
})
