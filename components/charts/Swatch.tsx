import type { Decider } from '@/engine'

export const DECIDER_FILL: Record<Decider, string> = { income: 'bg-income', cash: 'bg-cash', loanLimit: 'bg-limit', down: 'bg-plain', nothing: 'bg-board' }

/** The color a deciding rule has on the map. Like the map itself, it keeps that color in a high-contrast theme. */
export const Swatch = ({ decidedBy, size = 'h-4 w-4' }: { decidedBy: Decider; size?: string }) => (
  <span aria-hidden className={`inline-block shrink-0 rounded-[2px] border border-line forced-color-adjust-none ${size} ${DECIDER_FILL[decidedBy]}`} />
)
