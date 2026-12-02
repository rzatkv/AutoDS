import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Dropdown chevron spacing (user, 2026-12-02): the down-arrow in every
// <select> sat too close to the side edge. The chevron now stands 20px in
// from the edge (both directions) and every select rule keeps 44px of
// padding-inline-end room (20 offset + 16 icon + 8 text clearance), so the
// text can never touch the chevron. Vitest runs with css:false, so these
// rules are pinned by reading styles.css directly (same pattern as the
// parity.test.tsx stylesheet guards).
describe('select chevron spacing', () => {
  const css: string = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8')

  function ruleBlock(selector: string): string {
    const start = css.indexOf(selector)
    expect(start, `${selector} rule exists in styles.css`).toBeGreaterThanOrEqual(0)
    const end = css.indexOf('}', start)
    return css.slice(start, end)
  }

  it('global select: chevron 20px from the edge, 44px room', () => {
    // '\nselect {' anchors to the line-start global rule — a bare
    // 'select {' would match '.form-group select {' first (line 412).
    const block = ruleBlock('\nselect {')
    expect(block).toMatch(/background-position:\s*right 20px center/)
    expect(block).toMatch(/padding-inline-end:\s*44px/)
  })

  it('RTL select: chevron 20px from the left edge', () => {
    const block = ruleBlock('[dir="rtl"] select {')
    expect(block).toMatch(/background-position:\s*left 20px center/)
  })

  it('form-group select keeps the 44px chevron room', () => {
    const block = ruleBlock('.form-group select {')
    expect(block).toMatch(/padding-inline-end:\s*44px/)
  })

  it('toolbar select keeps the 44px chevron room', () => {
    const block = ruleBlock('.toolbar select {')
    expect(block).toMatch(/padding-inline-end:\s*44px/)
  })

  it('chevron room is consistent: 20px offset + 16px icon + 8px clearance = 44px', () => {
    // The global rule's padding must fit the offset plus the 16px SVG
    // chevron plus breathing room for the text — if any of the three
    // values changes, this test forces the other two to be re-checked.
    const block = ruleBlock('\nselect {')
    expect(block).toMatch(/background-position:\s*right 20px center/)
    expect(block).toMatch(/padding-inline-end:\s*44px/)
    expect(block).toMatch(/width='16' height='16'/)
  })
})
