import type { ReactNode } from 'react'
import { createElement } from 'react'

/**
 * Shell-body security analysis (display + client-side pre-check only).
 *
 * The rule lives in the backend (backend/core/phase3_engine.py
 * FORBIDDEN_KEYWORDS + validate_body) and is NEVER weakened here:
 * the backend still rejects forbidden keywords, unknown/undeclared
 * placeholders and a missing end/write-memory footer with 400. This
 * module only mirrors the keyword list so the popup can (a) highlight
 * the flagged commands in red before saving and (b) name them in the
 * error shown inside the popup when the backend (or the canned layer)
 * rejects the body.
 *
 * Matching mirrors the backend exactly: case-insensitive, whole-word
 * (word-boundary) match, checked in the backend's order.
 */
export const FORBIDDEN_TEMPLATE_KEYWORDS = [
  'reload',
  'erase',
  'format',
  'write erase',
  'delete',
  'squeeze',
  'copy',
  'debug',
  'no logging',
  'username',
  'enable secret',
  'crypto key',
] as const

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function keywordPattern(keyword: string): RegExp {
  return new RegExp(`\\b${escapeRegExp(keyword)}\\b`, 'i')
}

/** Forbidden keywords present in the body, in backend order. */
export function findForbiddenKeywords(body: string): string[] {
  const text = body || ''
  return (FORBIDDEN_TEMPLATE_KEYWORDS as readonly string[]).filter((keyword) =>
    keywordPattern(keyword).test(text),
  )
}

/** Forbidden keyword named in a backend/canned error message, if any.
 * Backend shape: "forbidden keyword in template body: reload". */
export function extractForbiddenKeywords(message: string): string[] {
  const match = /forbidden keyword in template body:\s*(.+?)\s*$/.exec(message || '')
  if (!match) return []
  const named = match[1].trim().toLowerCase()
  return (FORBIDDEN_TEMPLATE_KEYWORDS as readonly string[]).filter(
    (keyword) => keyword === named,
  )
}

export type FlaggedLine = { line: string; keywords: string[] }

/** Lines of the body that contain a forbidden keyword, with the
 * keywords found on each line — the red-highlighted display. */
export function flaggedLines(body: string, keywords: string[]): FlaggedLine[] {
  if (keywords.length === 0) return []
  return (body || '')
    .split('\n')
    .map((line) => ({
      line,
      keywords: keywords.filter((keyword) => keywordPattern(keyword).test(line)),
    }))
    .filter((entry) => entry.keywords.length > 0)
}

/** Render one flagged line with every forbidden word wrapped in a
 * red span (class `template-flagged-word`, see styles.css). A
 * textarea cannot show coloured spans, so this highlighted rendering
 * is shown next to the textarea when a save is rejected. */
export function renderFlaggedLine(line: string, keywords: string[]): ReactNode[] {
  if (keywords.length === 0) return [line]
  const pattern = new RegExp(
    `\\b(${keywords.map(escapeRegExp).join('|')})\\b`,
    'gi',
  )
  const parts = line.split(pattern)
  return parts.map((part, index) =>
    keywords.some((keyword) => keyword.toLowerCase() === part.toLowerCase())
      ? createElement('span', { key: index, className: 'template-flagged-word' }, part)
      : part,
  )
}
