import { useId } from 'react'

interface Line {
  /** Evenly spaced from left to right. */
  values: number[]
  /** Gold is what the card measures, slate what it is compared with. */
  tone: 'gold' | 'slate'
  /** How far across the line runs, from 0 to 1. */
  end?: number
  /** How far across its dot is. At the end of the line unless said. */
  mark?: number
}

const TOP = 8
const BOTTOM = 92
const LEFT = 2
const RIGHT = 98

/** A small drawing without axes: the numbers that matter stand beside it. */
export function MiniChart({ lines, max }: { lines: Line[]; max: number }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '')
  const x = (share: number) => LEFT + share * (RIGHT - LEFT)
  const y = (value: number) => BOTTOM - (value / max) * (BOTTOM - TOP)
  const at = (values: number[], share: number) => {
    const place = share * (values.length - 1)
    const [i, rest] = [Math.floor(place), place % 1]
    return values[i] + (rest ? (values[i + 1] - values[i]) * rest : 0)
  }
  const path = ({ values, end = 1 }: Line) => values.map((v, i) => `${i ? 'L' : 'M'}${x((i / (values.length - 1)) * end).toFixed(2)},${y(v).toFixed(2)}`).join('')
  return (
    <div className="mini" aria-hidden="true">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
        <defs>
          <linearGradient id={`${id}-wash`} x1="0" y1="1" x2="0" y2="0">
            <stop offset="0" stopColor="var(--accent-shadow)" />
            <stop offset="0.55" stopColor="var(--accent-light)" />
            <stop offset="1" stopColor="var(--accent-body)" />
          </linearGradient>
        </defs>
        {lines.map((line) => line.tone === 'gold' && <path key="wash" className="chart-area" d={`${path(line)}L${x(line.end ?? 1).toFixed(2)},${BOTTOM}L${LEFT},${BOTTOM}Z`} fill={`url(#${id}-wash)`} />)}
        <line className="mini-rule" x1={LEFT} x2={RIGHT} y1={BOTTOM} y2={BOTTOM} />
        {lines.map((line) => line.tone === 'slate' && <path key="casing" className="chart-casing mini-casing" d={path(line)} />)}
        {lines.map((line) => <path key={line.tone} className={`mini-line ${line.tone}`} d={path(line)} />)}
      </svg>
      {lines.map(({ values, tone, end = 1, mark = end }) => <i key={tone} className={`mini-dot ${tone}`} style={{ left: `${x(mark)}%`, top: `${y(at(values, mark / end))}%` }} />)}
    </div>
  )
}
