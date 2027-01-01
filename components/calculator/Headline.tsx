'use client'

import type { ReactNode } from 'react'
import { percent, usd, type Answer, type Explanation, type Scenario, type Unknown } from '@/engine'
import { Swatch } from '../charts/Swatch'
import { NumberField } from './fields'
import { aLoan } from './words'

interface BuyerProps {
  scenario: Scenario
  /** Which amounts nobody gave. They look like the other estimates: typing replaces them. */
  unknown?: Unknown
  onChange: (change: Partial<Scenario>) => void
}

const amount = (n: number, isEstimate?: boolean) => (isEstimate ? { value: null, estimate: usd(n) } : { value: n })

/** The buyer in a sentence. Every number in it can be changed. */
export const Buyer = ({ scenario: s, unknown, onChange }: BuyerProps) => (
  <>
    {unknown ? 'Say you' : 'You'} earn <NumberField inline label="Household income a year" kind="money" field="annualIncome" step={5000} {...amount(s.annualIncome, unknown?.income)} onChange={(v) => v !== null && onChange({ annualIncome: v })} testId="income" /> a year,
    owe <NumberField inline label="Debt payments a month" kind="money" field="monthlyDebts" step={50} value={s.monthlyDebts} onChange={(v) => v !== null && onChange({ monthlyDebts: v })} testId="debts" /> a month
    and have <NumberField inline label="Cash saved" kind="money" field="cash" step={5000} {...amount(s.cash, unknown?.cash)} onChange={(v) => v !== null && onChange({ cash: v })} testId="cash" /> saved.
  </>
)

/** How wide a price runs, in units of its type size. Wide digits are assumed, so the size holds still while they change. The page's own type is slimmer: `--price-slim`. */
const ems = (price: string) => price.length * 0.87 - (price.split(',').length - 1) * 0.6 - 0.1

interface Props extends BuyerProps {
  answer: Answer
  words: Explanation
  /** Where the home is: a search box on the page, plain words in a chat. */
  where: ReactNode
  /** The page reads the answer out by itself once the numbers settle, so the price shouldn't speak at every step. */
  quiet?: boolean
}

/** The answer: who is buying, the highest price, what decides it and what it costs a month. */
export function Headline({ scenario, unknown, answer, words, where, quiet, onChange }: Props) {
  const { best } = answer
  const price = usd(best?.price ?? 0)
  return (
    <div>
      <p className="text-[clamp(1.25rem,2.1vw,1.625rem)] leading-[1.6]">
        <Buyer scenario={scenario} unknown={unknown} onChange={onChange} /> In {where} you could pay up to
      </p>
      <div className="[container-type:inline-size]">
        {/* As large as the column allows. */}
        <output aria-live={quiet ? 'off' : undefined} className="mt-2 block whitespace-nowrap font-price leading-none tracking-[-0.02em] text-accent" style={{ fontSize: `min(var(--price-most, 4.5rem), calc(${(100 / ems(price)).toFixed(2)}cqw * var(--price-slim, 1)))` }} data-testid="price">{price}</output>
      </div>
      <p className="mt-5 flex items-center gap-2.5 text-xl font-medium" data-testid="reason">
        <Swatch decidedBy={words.decidedBy} />
        {words.title}
      </p>
      <p className="mt-1.5 leading-relaxed text-soft">{words.detail}</p>
      {best?.position && (
        <p className="mt-3 leading-relaxed" data-testid="terms">
          That is <strong className="font-semibold tabular-nums">{usd(best.position.monthly.total)} a month</strong>{' '}
          {best.position.loan <= 0 ? 'to own, with no loan.' : <>with {aLoan(best.name)} at {percent(best.position.annualRate)} and {usd(best.position.down)} down ({percent(best.position.down / best.position.price, 1)}).</>}
        </p>
      )}
      {words.cautions.map((c) => <p key={c} className="mt-3 border-l-2 border-accent pl-3 leading-relaxed" data-testid="caution">{c}</p>)}
    </div>
  )
}
