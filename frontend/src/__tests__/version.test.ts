import { describe, expect, it } from 'vitest'
import packageJson from '../../package.json'
import { PANEL_VERSION } from '../version'

describe('panel version (single source of truth: package.json)', () => {
  it('PANEL_VERSION is exactly the version in package.json', () => {
    expect(PANEL_VERSION).toBe(packageJson.version)
    expect(PANEL_VERSION).toBe('1.0.0')
  })

  it('is a semver triplet', () => {
    expect(PANEL_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it('differs from the WHMCS module version (1.1.0) — the two must never be confused', () => {
    expect(PANEL_VERSION).not.toBe('1.1.0')
  })
})
