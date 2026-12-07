/**
 * Playwright probe for the AutoDS core spec (user, 2026-12-01):
 * provision («راه اندازی سرویس») + paired release + the policy
 * release-action selector. Run against a probe build from frontend/:
 *
 *   VITE_BASE=/AutoDS/ npx vite build --outDir /tmp/autods-core-spec-probe/AutoDS
 *   python3 -m http.server 4173 --directory /tmp/autods-core-spec-probe &
 *   npx playwright test e2e/core-spec-provision.probe.spec.ts
 *
 * Two halves, both against the CANNED LAYER (no device is ever contacted):
 *  - canned-handler half: exercises cannedGet — the exact canned module the
 *    demo app calls — for provision (shape>0 logs the FULL shell
 *    output; shape=0 provisions with NO shell run) and release
 *    (paired release shell; plain no-op when nothing fired).
 *  - browser half: the release selector in the real UI — Policies page
 *    edit modal AND Device Actions manage modal — pick a release
 *    template, save, reopen, and the choice persisted.
 *
 * playwright.config.ts pins workers: 1 — do not raise it.
 */
import { test, expect } from '@playwright/test'
import { cannedGet } from '../src/cannedData'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173'

type ProvisionResult = {
  provisioned: boolean; shell_executed: boolean; execution_id: number | null
  reason?: string; output_tail?: string
}
type ExecutionRow = {
  id: number; template: string; device: string; service: string
  mode: string; status: string; simulated?: boolean; output?: string
}
type ReleaseResult = {
  released: boolean; reason_code: string; reason: string
  execution_id: number | null
}

test.describe('core-spec mock handlers (demo mock, no device)', () => {
  test('provision with shape>0 logs the full shell output', () => {
    const result = cannedGet('/services/1/provision', {}) as ProvisionResult
    expect(result.provisioned).toBe(true)
    expect(result.shell_executed).toBe(true)
    expect(result.execution_id).not.toBeNull()
    const { executions } = cannedGet('/command-executions') as { executions: ExecutionRow[] }
    const row = executions.find((e) => e.id === result.execution_id)
    expect(row).toBeDefined()
    expect(row!.template).toBe('PROVISION-SHAPE')
    expect(row!.simulated).toBe(true)
    expect(row!.mode).toBe('execute')
    for (const command of [
      'show run interface Port-channel 1',
      'conf t',
      'interface Port-channel 1',
      'service-policy output 100m',
      'end',
      'copy run st',
    ]) {
      expect(row!.output).toContain(command)
    }
    const { services } = cannedGet('/services') as {
      services: Array<{ id: number; provisioned_at?: string | null }>
    }
    expect(services.find((s) => s.id === 1)?.provisioned_at).toBeTruthy()
  })

  test('provision with shape=0 provisions without running the shell', () => {
    cannedGet('/services/2', { shaped_bandwidth_mbps: 0 })
    const before = (cannedGet('/command-executions') as { executions: ExecutionRow[] }).executions.length
    const result = cannedGet('/services/2/provision', {}) as ProvisionResult
    expect(result.provisioned).toBe(true)
    expect(result.shell_executed).toBe(false)
    expect(result.execution_id).toBeNull()
    expect(result.reason).toContain('no Shape limit set')
    const after = (cannedGet('/command-executions') as { executions: ExecutionRow[] }).executions.length
    expect(after).toBe(before)
  })

  test('release is a plain no-op when nothing limiting fired', () => {
    const result = cannedGet('/services/1/release', {}) as ReleaseResult
    expect(result.released).toBe(false)
    expect(result.reason_code).toBe('no_limiting_action')
    expect(result.reason).toContain('nothing to release')
  })

  test('release runs the paired release shell of the limiting action', () => {
    // Seed data: ADS-SRV-2026-000002 (service 2) has an executed
    // AUTODS-SUSPEND limiting action.
    const result = cannedGet('/services/2/release', {}) as ReleaseResult
    expect(result.released).toBe(true)
    expect(result.reason_code).toBe('released')
    expect(result.execution_id).not.toBeNull()
    const { executions } = cannedGet('/command-executions') as { executions: ExecutionRow[] }
    const row = executions.find((e) => e.id === result.execution_id)
    expect(row).toBeDefined()
    expect(row!.template).toBe('RELEASE-SHAPE')
    expect(row!.simulated).toBe(true)
    expect(row!.output).toContain('no service-policy output')
    expect(row!.output).toContain('copy run st')
  })
})

test.describe('core-spec release selector (browser UI)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('autods.token', 'probe-token')
      window.localStorage.setItem(
        'autods.user',
        JSON.stringify({ username: 'demo', email: 'canned@autods.local', role: 'super_admin' }),
      )
      window.localStorage.setItem('autods.lang', 'en')
    })
  })

  test('policies edit modal: release selector present, choice persists', async ({ page }) => {
    await page.goto(base + '/AutoDS/#/policies')
    await expect(page.getByTestId('policies-table')).toBeVisible()
    await page.getByTestId('policy-edit-3').click()
    await expect(page.getByTestId('policy-edit-modal')).toBeVisible()
    const release = page.getByTestId('policy-edit-release')
    await expect(release).toBeVisible()
    await expect(release.locator('option[value="3"]')).toContainText('AUTODS-RESUME')
    await release.selectOption('3')
    await page.getByTestId('policy-edit-submit').click()
    await expect(page.getByTestId('policy-edit-modal')).toBeHidden()
    // Reopen: the linked release action persisted through the mock.
    await page.getByTestId('policy-edit-3').click()
    await expect(page.getByTestId('policy-edit-modal')).toBeVisible()
    await expect(page.getByTestId('policy-edit-release')).toHaveValue('3')
  })

  test('device-actions manage modal: release selector present, choice persists', async ({ page }) => {
    await page.goto(base + '/AutoDS/#/device-actions')
    await page.getByTestId('device-actions-policy-manage-3').click()
    await expect(page.getByTestId('device-actions-policy-manage-modal')).toBeVisible()
    const release = page.getByTestId('device-actions-policy-manage-release')
    await expect(release).toBeVisible()
    await expect(release.locator('option[value="1"]')).toContainText('AUTODS-THROTTLE')
    await release.selectOption('3')
    await page.getByTestId('device-actions-policy-manage-submit').click()
    await expect(page.getByTestId('device-actions-policy-manage-modal')).toBeHidden()
    // Reopen: the linked release action persisted through the mock.
    await page.getByTestId('device-actions-policy-manage-3').click()
    await expect(page.getByTestId('device-actions-policy-manage-modal')).toBeVisible()
    await expect(page.getByTestId('device-actions-policy-manage-release')).toHaveValue('3')
  })
})
