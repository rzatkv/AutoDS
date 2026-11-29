import { useId } from 'react'

export type ChartPoint = { label: string; value: number }
export type ChartType = 'line' | 'area' | 'bar'

/**
 * Dependency-free SVG chart in LicenseManagerPro's chart style
 * (LMP Dashboard.js uses recharts; AutoDS has no chart lib and adds none).
 * Accent-driven series, dashed horizontal grid, muted axis labels, glass
 * tooltip via <title>, gradient area fill (accent 0.35 -> 0.02, same as
 * LMP's trend chart). Every plotted point carries data-testid="chart-point".
 */
export function Chart({ data, type = 'line', height = 200, testId, formatValue }: {
  data: ChartPoint[]
  type?: ChartType
  height?: number
  testId?: string
  formatValue?: (value: number) => string
}) {
  const gradientId = useId()
  const width = 560
  const padL = 8
  const padR = 8
  const padT = 12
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

  return (
    <div data-testid={testId} className="chart-wrap">
      <svg
        role="img"
        viewBox={`0 0 ${width} ${height}`}
        className="chart-svg"
        preserveAspectRatio="none"
        aria-label="chart"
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
              <text x={width - padR} y={y - 3} textAnchor="end" className="chart-axis">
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
        {data.map((d, i) =>
          i % labelEvery === 0 || i === data.length - 1 ? (
            <text
              key={d.label}
              x={xAt(i)}
              y={height - 8}
              textAnchor="middle"
              className="chart-axis"
            >
              {d.label}
            </text>
          ) : null,
        )}
      </svg>
    </div>
  )
}
