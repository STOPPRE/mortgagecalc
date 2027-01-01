'use client'

import { memo } from 'react'
import { asides, closeCall, decider, DECIDER_WORDS, insuranceLasts, percent, usd, type Answer, type Offer, type ProgramId, type Scenario } from '@/engine'
import { DECIDER_FILL, Swatch } from '../charts/Swatch'

interface Props {
  answer: Answer
  scenario: Scenario
  onChoose: (program: ProgramId | 'best') => void
}

/** How long the monthly insurance lasts, which is the biggest difference between loans that price can't show. */
function insurance({ position }: Offer, termYears: number): string {
  const mi = position?.mi
  if (!mi) return 'no mortgage insurance'
  if (mi.end.kind === 'ltv') return 'mortgage insurance that ends'
  const lasts = insuranceLasts(mi, termYears)
  return `mortgage insurance ${/^\d/.test(lasts) ? `for ${lasts}` : lasts}`
}

/** Every kind of loan on one price scale, coloured by the limit that stops it. */
export const Loans = memo(function Loans({ answer, scenario, onChoose }: Props) {
  const { termYears, program: chosen } = scenario
  const top = Math.max(1, ...answer.offers.map((o) => o.price))
  const offers = [...answer.offers].sort((a, b) => b.price - a.price)
  const close = chosen === 'best' ? closeCall(answer, termYears) : null
  const notes = [...(close ? [close] : []), ...asides(scenario, offers.filter((o) => o !== answer.best && o.price > 0 && o.position!.loan > 0))]
  const shown = new Set(offers.filter((o) => o.price > 0).map((o) => decider(o.solution)))
  return (
    <section aria-labelledby="loans" data-testid="loans">
      <h2 id="loans" className="text-2xl font-medium">How far each loan goes</h2>
      <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-sm text-soft">
        {(['income', 'cash', 'loanLimit', 'down'] as const).filter((d) => shown.has(d)).map((d) => (
          <span key={d} className="flex items-center gap-1.5"><Swatch decidedBy={d} size="h-3 w-3" />{DECIDER_WORDS[d]}</span>
        ))}
      </p>
      <ul className="mt-3">
        {offers.map((o) => {
          const p = o.position
          // Someone who pays it all down uses no loan, whichever one they chose.
          const using = answer.best ? o === answer.best : o.program === chosen
          return (
            <li key={o.program} className="border-b border-rule" data-testid={`loan-${o.program}`}>
              <button type="button" disabled={!p} aria-pressed={using} onClick={() => onChoose(o.program)} className="-mx-2 block w-[calc(100%+1rem)] px-2 py-2.5 text-left enabled:hover:bg-board">
                <span className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <span className={`min-w-0 flex-1 basis-32 ${using ? 'font-semibold' : p ? '' : 'text-soft'}`}>{o.name}{using && <span className="font-normal text-soft"> in use</span>}</span>
                  {p && <span className="ml-auto tabular-nums">{usd(o.price)}</span>}
                </span>
                {p ? (
                  <>
                    <span aria-hidden className={`mt-1.5 block h-3 border border-fold forced-color-adjust-none ${DECIDER_FILL[decider(o.solution)]}`} style={{ width: `${Math.max(1, (o.price / top) * 100)}%` }} />
                    <span className="mt-1.5 block text-sm leading-snug text-soft tabular-nums">
                      {p.loan > 0
                        ? `${usd(p.monthly.total)} a month, ${percent(p.down / p.price, 1)} down, ${percent(p.annualRate)}, ${insurance(o, termYears)}`
                        : `${usd(p.monthly.total)} a month to own, ${o.program === 'cash' ? 'no lender’s limits' : 'no loan needed'}`}
                    </span>
                  </>
                ) : <span className="mt-0.5 block text-sm leading-snug text-soft">{o.problem}</span>}
              </button>
            </li>
          )
        })}
      </ul>
      {notes.map((text) => <p key={text} className="mt-3 leading-relaxed text-soft" data-testid="loans-note">{text}</p>)}
      {chosen !== 'best' && <button type="button" className="link mt-3 min-h-11" onClick={() => onChoose('best')} data-testid="best-loan">Go back to whichever loan is best</button>}
    </section>
  )
})
