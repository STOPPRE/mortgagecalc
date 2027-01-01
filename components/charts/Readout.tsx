import type { ReactNode } from 'react'

/**
 * A small floating panel about one point of a chart. `left` and `top` are percentages of the chart.
 * It opens beside the point, and slides back over it where it would otherwise leave the chart: the empty
 * space in front of it gives way, the panel does not.
 */
export function Readout({ left, top, flip, below, children }: { left: number; top: number; flip: boolean; below?: boolean; children: ReactNode }) {
  return (
    <div
      className={`no-print pointer-events-none absolute inset-x-0 z-20 flex ${flip ? 'flex-row-reverse' : ''}`}
      style={{ top: `${top}%`, transform: `translateY(${below ? '14px' : 'calc(-100% - 14px)'})` }}
    >
      <span aria-hidden style={{ flex: `0 1 calc(${flip ? 100 - left : left}% + 14px)` }} />
      <div className="w-max max-w-[min(15rem,100%)] shrink-0 rounded-[5px] border border-line bg-sheet shadow-[0_10px_30px_rgba(0,0,0,.14)] px-3 py-2 text-sm leading-snug text-ink" data-testid="readout">
        {children}
      </div>
    </div>
  )
}
