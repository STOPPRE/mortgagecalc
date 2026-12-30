'use client'

import { useState } from 'react'
import { leverAsides, usd, type Lever, type Scenario } from '@/engine'
import type { Change } from './use-answer'

interface Props {
  levers: Lever[]
  /** The buyer they are for. */
  scenario: Scenario
  /** What the headline says about loans already. */
  said: string[]
  onApply: (change: Change, label: string) => void
}

/**
 * What would raise the price, biggest first. Ones that add nothing stay in, because that is worth knowing, and so do ones
 * that lower it: a raise can close a loan with an income ceiling. When no loan works either way, the reason above says what it would take.
 */
export function Moves({ levers, scenario, said, onApply }: Props) {
  const [all, setAll] = useState(false)
  if (levers.every((l) => l.price === 0)) return null
  const most = Math.max(1, ...levers.map((l) => l.gain))
  const better = levers.filter((l) => !l.riskier)
  const riskier = levers.filter((l) => l.riskier)
  // Income and cash are what people ask about first, so they always show, even at $0.
  const top = better.filter((l, i) => i < 3 || l.id === 'income' || l.id === 'cash')

  const row = (l: Lever) => {
    const text = (
      <>
        <span className="flex flex-wrap items-baseline justify-between gap-x-4">
          <span className="min-w-0 flex-1 basis-32">{l.label}</span>
          <span className="ml-auto shrink-0 tabular-nums">{l.gain > 0 ? `+${usd(l.gain)}` : l.gain < 0 ? `−${usd(-l.gain)}` : 'adds $0'}</span>
        </span>
        {l.because ? <span className="mt-0.5 block text-sm leading-snug text-soft">{l.because}</span>
          : <span className="mt-1.5 block h-1.5 bg-ink forced-colors:bg-[CanvasText]" style={{ width: `${Math.max(0, l.gain / most) * 100}%` }} />}
      </>
    )
    return (
      <li key={l.id} data-testid={`move-${l.id}`}>
        {/* Nobody can choose the market rate, so that row only informs. After a click the row offers the next step, which the second half of a double click must not take. */}
        {l.id === 'rate' && scenario.ratePercent === null
          ? <div className="min-h-11 py-1.5">{text}</div>
          : <button type="button" className="-mx-2 block min-h-11 w-[calc(100%+1rem)] px-2 py-1.5 text-left hover:bg-board" onClick={(e) => { if (e.detail < 2) onApply(l.change, l.label) }}>{text}</button>}
      </li>
    )
  }

  return (
    <div>
      <h2 className="text-lg font-medium">{levers.some((l) => l.gain > 0) ? 'What would raise it' : 'None of these would raise it'}</h2>
      <ul className="mt-2 space-y-1">{(all ? better : top).map(row)}</ul>
      {all && riskier.length > 0 && (
        <>
          <h3 className="mt-4 font-medium">By cutting it closer</h3>
          <ul className="mt-1 space-y-1">{riskier.map(row)}</ul>
        </>
      )}
      {levers.length > top.length && (
        <button type="button" className="link mt-1 min-h-11 text-soft" aria-expanded={all} onClick={() => setAll(!all)} data-testid="more-moves">
          {all ? 'Show fewer' : `Show all ${levers.length}`}
        </button>
      )}
      {leverAsides(scenario, all ? levers : top, said).map((note) => <p key={note} className="mt-2 border-l-2 border-ink pl-3 leading-relaxed" data-testid="moves-note">{note}</p>)}
    </div>
  )
}
