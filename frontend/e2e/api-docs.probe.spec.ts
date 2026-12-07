/**
 * Playwright probe for the rebuilt API docs page (LMP-style UI, AutoDS
 * content). Run against a probe build from frontend/:
 *
 *   VITE_BASE=/AutoDS/ npx vite build --outDir /tmp/autods-docs-probe/AutoDS
 *   python3 -m http.server 4173 --directory /tmp/autods-docs-probe &
 *   npx playwright test e2e/api-docs.probe.spec.ts
 *
 * playwright.config.ts pins workers: 1 — do not raise it.
 */
import { test, expect } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('autods.token', 'probe-token')
    window.localStorage.setItem(
      'autods.user',
      JSON.stringify({ username: 'demo', email: 'canned@autods.local', role: 'super_admin' }),
    )
  })
  await page.goto(base + '/AutoDS/#/api-docs')
  await page.evaluate(() => document.fonts.ready)
  await expect(page.getByTestId('api-docs-page')).toBeVisible()
})

test.describe('docs page @ desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('all five tabs render; auth login sample has a real body and a working copy button', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    // Default tab is auth.
    await expect(page.getByTestId('api-docs-auth')).toBeVisible()
    const sample = page.getByTestId('docs-auth-login-example')
    await expect(sample).toContainText('canned@autods.local')
    await expect(sample).toContainText('https://autods.example.com/api/v1/auth/login')
    await expect(sample).not.toContainText('/api/v1/api/v1')
    await sample.getByTestId('docs-copy-button').click()
    await expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
      'canned@autods.local',
    )
    // The other four tabs render.
    for (const tab of ['endpoints', 'samples', 'webhooks', 'guides'] as const) {
      await page.getByTestId(`api-docs-tab-${tab}`).click()
      await expect(page.getByTestId(`api-docs-${tab}`)).toBeVisible()
    }
  })

  test('endpoints tab: search, paginate, per-endpoint sample in all 5 languages', async ({ page }) => {
    await page.getByTestId('api-docs-tab-endpoints').click()
    await expect(page.getByTestId('api-docs-count')).toHaveText('259')
    await expect(page.getByTestId('api-docs-route-row').first()).toBeVisible()
    await page.getByTestId('api-docs-search').fill('roles/create')
    await expect(page.getByTestId('api-docs-route-row')).toHaveCount(1)
    await page.getByTestId('api-docs-route-row').first().click()
    await expect(page.getByTestId('api-docs-endpoint-example')).toBeVisible()
    const sample = page.getByTestId('docs-endpoint-example')
    await expect(sample).toContainText('https://autods.example.com/api/v1/roles/create')
    await expect(sample).not.toContainText('/api/v1/api/v1')
    for (const [label, marker] of [
      ['Python', 'import requests'],
      ['JavaScript', 'fetch('],
      ['PHP', '<?php'],
      ['Go', 'package main'],
    ] as const) {
      await page.getByTestId('api-docs-endpoint-langs').getByText(label, { exact: true }).click()
      await expect(sample).toContainText(marker)
      await expect(sample).not.toContainText('/api/v1/api/v1')
    }
    // Pager: 259 routes, 6 per page at 800px height.
    await page.getByTestId('api-docs-search').fill('')
    await expect(page.getByTestId('docs-pager')).toContainText('1 / 44')
    await page.getByTestId('docs-pager').getByText('بعدی').click()
    await expect(page.getByTestId('docs-pager')).toContainText('2 / 44')
  })

  test('samples tab: all ten ops render real bodies; webhooks tab shows deliveries', async ({
    page,
  }) => {
    await page.getByTestId('api-docs-tab-examples').click()
    const ops = page.getByTestId('api-docs-example-ops').getByRole('button')
    await expect(ops).toHaveCount(10)
    const expected = [
      'canned@autods.local',
      'monthly_quota_bytes',
      'services/{service_id}',
      'suspend',
      'edge-router-01',
      '/api/v1/usage/summary',
      // Round 3 ops (SAMPLE_OPS order): provision, connection test,
      // API-key create, traffic-basis default — markers are the op paths.
      'services/{service_id}/provision',
      'devices/test-connection',
      'settings/api-keys',
      'settings/default-traffic-basis',
    ]
    for (let i = 0; i < 10; i++) {
      await ops.nth(i).click()
      await expect(page.getByTestId('docs-op-example')).toContainText(expected[i])
      await expect(page.getByTestId('docs-op-example')).not.toContainText('/api/v1/api/v1')
    }
    await page.getByTestId('api-docs-tab-webhooks').click()
    await expect(page.getByTestId('docs-webhook-outbound-payload')).toContainText('usage.push')
    await page.getByTestId('api-docs-webhook-views').getByText('تأیید امضا').click()
    await page.getByTestId('api-docs-verify-langs').getByText('Ruby', { exact: true }).click()
    await expect(page.getByTestId('docs-webhook-verify-example')).toContainText('OpenSSL::HMAC')
    await page.getByTestId('api-docs-webhook-views').getByText('گزارش تحویل').click()
    await expect(page.getByTestId('docs-webhook-delivery-row').first()).toBeVisible()
  })

  test('guides tab: quickstart login + WHMCS HMAC sample; no price strings anywhere', async ({
    page,
  }) => {
    await page.getByTestId('api-docs-tab-guides').click()
    await expect(page.getByTestId('docs-guide-login-example')).toContainText('canned@autods.local')
    await page.getByTestId('api-docs-guide-views').getByText('ماژول WHMCS').click()
    await expect(page.getByTestId('docs-guide-whmcs-example')).toContainText('X-AutoDS-Signature')
    const bodyText = await page.evaluate(() => document.body.innerText)
    for (const word of ['تومان', 'ریال', 'قیمت', 'amount', 'currency']) {
      expect(bodyText).not.toContain(word)
    }
  })
})

test.describe('docs page @ phone', () => {
  test.use({ viewport: { width: 412, height: 915 } })

  test('all five tabs render and samples show at 412px', async ({ page }) => {
    await expect(page.getByTestId('api-docs-page')).toBeVisible()
    await expect(page.getByTestId('docs-auth-login-example')).toContainText('canned@autods.local')
    await page.getByTestId('api-docs-tab-endpoints').click()
    await expect(page.getByTestId('api-docs-route-row').first()).toBeVisible()
    await page.getByTestId('api-docs-tab-examples').click()
    await expect(page.getByTestId('docs-op-example')).toContainText('canned@autods.local')
    await page.getByTestId('api-docs-tab-webhooks').click()
    await expect(page.getByTestId('docs-webhook-outbound-payload')).toContainText('usage.push')
    await page.getByTestId('api-docs-tab-guides').click()
    await expect(page.getByTestId('docs-guide-login-example')).toContainText('canned@autods.local')
  })
})
