'use client'

import Link from 'next/link'
import { useId, useMemo, useState, type ReactNode } from 'react'
import { compareGrowth, type GrowthInput } from '@/engine/growth'
import { cloneState, DEFAULT_STATE, validate } from '@/components/growth/inputs'
import { encodeState } from '@/components/growth/share'
import { DEFAULT_STATE as LOAN, encodeState as loanLink, validate as checkLoan } from '@/components/payoff/inputs'
import { comparePayoff, spell, type PayoffInput } from '@/engine/payoff'
import { DEFAULT_STATE as SAVERS, encodeState as saversLink, validate as checkSavers } from '@/components/start/inputs'
import { compareStart, type StartInput } from '@/engine/start'
import { accentOf, type CalculatorId } from '@/components/suite/calculators'
import { moneyWhole } from '@/components/suite/format'
import { Chain, Hourglasses, House, Plants } from './drawings'
import type { MortgageExample } from './mortgage-example'

function Card({ id, title, result, note, drawing, slider, link }: {
  id: CalculatorId
  title: ReactNode
  result: ReactNode
  note: string
  drawing: ReactNode
  slider: { label: string; min: number; max: number; step: number; value: number; onChange: (value: number) => void; format?: (value: number) => string }
  link: ReactNode
}) {
  const box = useId()
  const said = (slider.format ?? moneyWhole)(slider.value)
  return (
    <article className="calc-card" data-accent={accentOf(id)} data-testid={`card-${id}`}>
      {drawing}
      <div className="calc-card-body">
        <h2 className="calc-card-title">{title}</h2>
        <p className="calc-card-result" aria-live="polite">{result}</p>
        <div className="calc-card-slider">
          <label htmlFor={box}>{slider.label}</label>
          <output htmlFor={box}>{said}</output>
          <input
            id={box} className="slider" type="range" min={slider.min} max={slider.max} step={slider.step} value={slider.value}
            aria-valuetext={said} onChange={(e) => slider.onChange(Number(e.target.value))}
          />
        </div>
        <p className="field-help">{note}</p>
        {link}
      </div>
    </article>
  )
}

const HELD_BY = {
  income: 'Income sets the limit.', cash: 'Savings set the limit.', loanLimit: 'The loan limit sets it.', down: 'The down payment sets it.', nothing: '',
} as const

export function MortgageCard({ example: { steps, rate, cash, debts } }: { example: MortgageExample }) {
  const [income, setIncome] = useState(110_000)
  const [{ income: min }, { income: next }] = steps
  const step = steps.find((s) => s.income === income)!
  const max = steps[steps.length - 1]
  const most = Math.max(...steps.map((s) => s.price))
  return (
    <Card
      id="mortgage"
      title={<>How much house <em>can you afford?</em></>}
      drawing={<House bays={2 + Math.round((step.price / most) * 5)} />}
      result={<>Up to about <strong>{moneyWhole(Math.round(step.price / 1000) * 1000)}</strong>. {HELD_BY[step.decidedBy]}</>}
      slider={{ label: 'Yearly income', min, max: max.income, step: next - min, value: income, onChange: setIncome }}
      note={`Example: ${moneyWhole(cash)} saved, ${moneyWhole(debts)} of monthly debts and a ${rate}% rate, with US average taxes and insurance.`}
      link={<a className="button primary" href={step.href}>Open the mortgage calculator</a>}
    />
  )
}

export function GrowthCard() {
  const [monthly, setMonthly] = useState(500)
  const state = useMemo(() => {
    const next = cloneState(DEFAULT_STATE)
    next.scenarios[0].monthly = String(monthly)
    return next
  }, [monthly])
  const input = validate(state).values as GrowthInput
  const model = compareGrowth(input)
  const [slow, fast] = model.scenarios
  /** The root keeps the plant of someone who saves little from vanishing. */
  const tall = Math.min(1, Math.sqrt(fast.summary.finalBalance / 1_250_000))
  return (
    <Card
      id="growth"
      title={<>Two futures, <em>side by side.</em></>}
      drawing={<Plants lead={{ size: tall, label: `${fast.ratePct}%` }} other={{ size: (tall * slow.summary.finalBalance) / fast.summary.finalBalance, label: `${slow.ratePct}%` }} />}
      result={<><strong>{moneyWhole(fast.summary.finalBalance)}</strong> at {fast.ratePct}%, or {moneyWhole(slow.summary.finalBalance)} at {slow.ratePct}%.</>}
      slider={{ label: 'Saved every month', min: 100, max: 2000, step: 50, value: monthly, onChange: setMonthly }}
      note={`Example: ${moneyWhole(fast.start)} to start, then ${input.years} years.`}
      link={<Link className="button primary" href={`/growth#${encodeState(state)}`}>Open the growth calculator</Link>}
    />
  )
}

export function PayoffCard() {
  const [extra, setExtra] = useState(100)
  const state = { ...LOAN, extraMonthly: String(extra) }
  const input = checkLoan(state).values as PayoffInput
  const { agreed, plan, monthsSaved, interestSaved } = comparePayoff(input)
  return (
    <Card
      id="payoff"
      title={<>Pay it off <em>sooner.</em></>}
      drawing={<Chain years={Math.ceil(agreed.months / 12)} held={Math.ceil(plan.months / 12)} />}
      result={extra === 0 ? <><strong>{moneyWhole(agreed.interest)}</strong> of interest over {spell(agreed.months)}.</> : <><strong>{spell(monthsSaved)}</strong> sooner, with {moneyWhole(interestSaved)} less interest.</>}
      slider={{ label: 'Extra every month', min: 0, max: 500, step: 25, value: extra, onChange: setExtra }}
      note={`Example: ${moneyWhole(input.balance)} at ${input.ratePct}%, with ${spell(agreed.months)} left.`}
      link={<Link className="button primary" href={`/payoff#${loanLink(state)}`}>Open the loan calculator</Link>}
    />
  )
}

export function StartCard() {
  const [lateFrom, setLateFrom] = useState(35)
  const state = { ...SAVERS, lateFrom: String(lateFrom) }
  const input = checkSavers(state).values as StartInput
  const model = compareStart(input)
  const { early, late, leader, gap } = model
  return (
    <Card
      id="early"
      title={<>Start early, <em>or start late.</em></>}
      drawing={<Hourglasses lead={1} other={(input.end - lateFrom) / (input.end - early.from)} />}
      result={<><strong>{moneyWhole(gap)}</strong> more from starting {leader === 'late' ? 'late' : 'early'}, with {moneyWhole(early.summary.contributed)} put in against {moneyWhole(late.summary.contributed)}.</>}
      slider={{ label: 'The late one starts at', min: 26, max: 55, step: 1, value: lateFrom, onChange: setLateFrom, format: (age) => `Age ${age}` }}
      note={`Example: ${moneyWhole(early.monthly)} a month at ${input.ratePct}%. The early one invests from ${early.from} to ${early.to}. Compared at ${input.end}.`}
      link={<Link className="button primary" href={`/early-or-late#${saversLink(state)}`}>Open the early or late calculator</Link>}
    />
  )
}
