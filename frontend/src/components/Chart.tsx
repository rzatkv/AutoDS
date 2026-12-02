import { useId } from 'react'
import { t, type Lang } from '../i18n'

export type ChartPoint = { label: string; value: number }
export type ChartType = 'line' | 'area' | 'bar'

/**
 * Dependency-free SVG chart (AutoDS has no chart lib and adds none).
 * Accent-driven series, dashed horizontal grid, muted axis labels, glass
 * tooltip via <title>, gradient area fill (accent 0.35 -> 0.02).
 * Every plotted point carries data-testid="chart-point".
 */
export function Chart({ data, type = 'line', height = 200, testId, formatValue, lang }: {
  data: ChartPoint[]
  type?: ChartType
  height?: number
  testId?: string
  formatValue?: (value: number) => string
  // Language for the svg aria-label. Callers inside the app pass the
  // AppProvider lang; standalone renders (tests) fall back to the
  // stored language, then fa — the chart must never call useApp()
  // because it is also rendered outside AppProvider.
  lang?: Lang
}) {
  const resolvedLang: Lang = lang
    ?? (typeof window !== 'undefined'
      ? ((window.localStorage.getItem('autods.lang') as Lang | null) ?? 'fa')
      : 'fa')
  const gradientId = useId()
  const width = 560
  // Margins sized for full axis labels in every theme/locale:
  // - padL leaves room for the Y values ("136.0 GB" is ~43 units wide
  //   in fa digits) on the LEFT of the plot, end-anchored.
  // - padT leaves room for the top Y label above the top gridline.
  // - padR keeps the last point off the right edge.
  // Previously padL/padR were 8: Y labels sat at the right edge and,
  // under the page's RTL direction, text-anchor="end" resolved
  // rightwards, so only the final glyph ("G") stayed inside the
  // viewport; edge X labels centred on the first/last point were
  // clipped to "1-18" / "12-0".
  const padL = 64
  const padR = 12
  const padT = 18
  const padB = 26
  const innerW = width - padL - padR
  const innerH = height - padT - padB
  const max = Math.max(1, ...data.map((d) => d.value))
  const format = formatValue ?? ((v: number) => String(Math.round(v)))

  if (data.length === 0) {
    return (
      <div data-testid={testId} className="dashboard-empty">
        —
      </div>
    )
  }

  const xAt = (index: number) =>
    data.length === 1
      ? padL + innerW / 2
      : padL + (index / (data.length - 1)) * innerW
  const yAt = (value: number) => padT + innerH - (value / max) * innerH

  const points = data.map((d, i) => `${xAt(i)},${yAt(d.value)}`).join(' ')
  const areaPath = `M ${xAt(0)},${yAt(data[0].value)} ` +
    data.slice(1).map((d, i) => `L ${xAt(i + 1)},${yAt(d.value)}`).join(' ') +
    ` L ${xAt(data.length - 1)},${padT + innerH} L ${xAt(0)},${padT + innerH} Z`
  const slot = innerW / data.length
  const barWidth = Math.max(4, Math.min(22, slot * 0.55))
  // X labels: show at most ~7, evenly spaced, so long series stay readable.
  const labelEvery = Math.max(1, Math.ceil(data.length / 7))
  const gridValues = [0.25, 0.5, 0.75, 1]
  // Label indices: evenly spaced plus the last point, then drop any
  // label that would collide with the one after it (the forced last
  // label is end-anchored, so it needs ~48 units clear of its neighbour
  // — without this, "11-30" and "12-01" overlap on a 14-day series).
  const labelIndices: number[] = []
  for (let i = 0; i < data.length; i += labelEvery) labelIndices.push(i)
  if (labelIndices[labelIndices.length - 1] !== data.length - 1) {
    labelIndices.push(data.length - 1)
  }
  const keptLabels: number[] = []
  for (let k = labelIndices.length - 1; k >= 0; k--) {
    const i = labelIndices[k]
    if (keptLabels.length === 0 || xAt(keptLabels[0]) - xAt(i) >= 48) {
      keptLabels.unshift(i)
    }
  }

  return (
    <div data-testid={testId} className="chart-wrap">
      <svg
        role="img"
        viewBox={`0 0 ${width} ${height}`}
        className="chart-svg"
        preserveAspectRatio="none"
        aria-label={t(resolvedLang, 'chartAriaLabel')}
        // Force LTR text layout inside the chart regardless of the
        // page direction: text-anchor start/end resolve against the
        // inline direction, and in RTL "end" flips to the left side,
        // which used to push the Y labels off the right edge.
        style={{ direction: 'ltr' }}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.35} />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        {gridValues.map((fraction) => {
          const y = padT + innerH - fraction * innerH
          return (
            <g key={fraction}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} className="chart-grid" />
              <text x={padL - 8} y={y - 3} textAnchor="end" className="chart-axis">
                {format(max * fraction)}
              </text>
            </g>
          )
        })}
        {type === 'bar' ? (
          data.map((d, i) => {
            const barHeight = (d.value / max) * innerH
            const x = padL + i * slot + (slot - barWidth) / 2
            return (
              <g key={d.label}>
                <title>{`${d.label}: ${format(d.value)}`}</title>
                <rect
                  data-testid="chart-point"
                  x={x}
                  y={padT + innerH - barHeight}
                  width={barWidth}
                  height={Math.max(1, barHeight)}
                  rx={3}
                  className="chart-bar"
                />
              </g>
            )
          })
        ) : (
          <>
            {type === 'area' && <path d={areaPath} fill={`url(#${gradientId})`} />}
            <polyline points={points} className="chart-line" />
            {data.map((d, i) => (
              <g key={d.label}>
                <title>{`${d.label}: ${format(d.value)}`}</title>
                <circle
                  data-testid="chart-point"
                  cx={xAt(i)}
                  cy={yAt(d.value)}
                  r={3.5}
                  className="chart-dot"
                />
              </g>
            ))}
          </>
        )}
        {keptLabels.map((i) => {
          const d = data[i]
          // Edge labels anchor inward so they never cross the viewBox
          // edge: first label starts at the plot's left edge, last
          // label ends at its right edge; middle labels stay centred.
          const anchor = data.length === 1
            ? 'middle'
            : i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'
          return (
            <text
              key={d.label}
              x={xAt(i)}
              y={height - 8}
              textAnchor={anchor}
              className="chart-axis"
            >
              {d.label}
            </text>
          )
        })}
      </svg>
    </div>
  )
}
