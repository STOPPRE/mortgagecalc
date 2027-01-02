'use client'

import { memo, useMemo } from 'react'
import {
  asides, brokenRules, closedTo, enough, evaluateHome, homeCautions, inTheWay, lenderMightApprove, loansAtLimits, loansBehind, percent, placeName, PROGRAM_NAMES, usd, waysToReach, type Area, type HomeOffer,
  type Place, type RatesByTerm, type Scenario, type Unknown, type Way, type Ways,
} from '@/engine'
import { NumberField } from './fields'
import { aLoan, examplePrice, exampleWords, needWords, noLoanWords, room, roomWords } from './words'

interface Props {
  title?: string
  scenario: Scenario
  area: Area
  place: Place
  rates: RatesByTerm
  price: number | null
  /** Which amounts nobody gave. The scenario then has the least that buys this home. */
  unknown?: Unknown
  /** The question on the left and the answer on the right, where there is room. */
  wide?: boolean
  onPrice: (price: number | null) => void
  onApply: (change: Partial<Scenario>, label: string) => void
}

/** One real home: does it work, and if not, what single change would make it work. */
export const HomeCheck = memo(function HomeCheck({ title = 'Have a home in mind?', scenario, area, place, rates, price, unknown, wide, onPrice, onApply }: Props) {
  const example = examplePrice(area)
  const asked = price ?? example
  const answer = useMemo(() => evaluateHome(scenario, place, rates, asked), [scenario, place, rates, asked])
  const { best } = answer
  const ways = useMemo(() => waysToReach(scenario, answer), [scenario, answer])
  // The loan won't do, but this buyer doesn't need one.
  const outright = ways.ways.some((w) => w.id === 'payCash') ? answer.offers.find((o) => o.program === 'cash') : undefined
  const cautions = homeCautions(scenario, answer, place, rates, unknown)
  /** Only their own limit on debts stands in the way of this one. */
  const approved = best && !best.affordable && !unknown ? lenderMightApprove(scenario, place, rates, asked) : null
  /** The loans that the amounts below count on. */
  const advised = best?.affordable ? loansAtLimits(scenario, room(scenario, answer, unknown), place, rates, asked)
    : unknown ? [] : [...loansBehind(scenario, ways, place, rates, asked), ...(approved ? [approved] : [])]
  return (
    <section aria-labelledby="home-check" data-testid="home-check" className={wide ? 'lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-x-16' : undefined}>
      <div>
        <h2 id="home-check" className="title">{title}</h2>
        <p className="mt-3 text-lg leading-relaxed">
          Check a home that costs{' '}
          <NumberField inline label="Price of the home" kind="money" field="homePrice" step={5000} value={price} estimate={usd(example)} onChange={onPrice} testId="home-price" />
          {' '}in {placeName(area)}.
        </p>
        {price === null && <p className="mt-1 text-soft">{exampleWords(area)} Type the price of a home you’re looking at.</p>}
      </div>
      <div className={wide ? 'mt-5 lg:mt-2' : 'mt-5'} data-testid="home-verdict">
        {outright && <Works title="Yes, if you pay cash." offer={outright} saved={scenario.cash} room={noLoanWords(scenario, answer)} />}
        {best?.affordable ? <Works title={unknown ? needWords(scenario, unknown, answer) : 'Yes, it fits.'} offer={best} saved={scenario.cash} room={roomWords(scenario, answer, unknown)} />
          : unknown ? <Closed title={outright ? null : CLOSED} why={inTheWay(scenario, unknown, place, rates, answer).join(' ')} />
            : best === null ? <Closed title={outright ? null : CLOSED} why={closedTo(scenario, place, rates, asked, answer)!} />
              : <Short title={outright ? null : 'Not yet.'} offer={best} scenario={scenario} mightPass={approved !== null} />}
        {!best?.affordable && !unknown && <WayList {...ways} mix={best !== null} reserves={scenario.reserveMonths} onApply={onApply} />}
        {[...cautions, ...asides(scenario, advised, cautions)].map((c) => <p key={c} className="mt-3 border-l-2 border-accent pl-3 leading-relaxed" data-testid="home-caution">{c}</p>)}
      </div>
    </section>
  )
})

const CLOSED = 'Not with these settings.'

/** Not a matter of money: no loan can be used for this home, however much the buyer earns or saves. */
const Closed = ({ title, why }: { title: string | null; why: string }) => (
  <>
    {title && <p className="subtitle">{title}</p>}
    <p className="mt-1.5 leading-relaxed">{why}</p>
  </>
)

function Works({ title, offer, saved, room }: { title: string; offer: HomeOffer; saved: number; room: string }) {
  const { monthly, cash, down, price, loan, annualRate } = offer.position!
  const toClose = enough(cash.toClose)
  return (
    <>
      <p className="subtitle">{title}</p>
      <dl className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-x-6 gap-y-3">
        <Fact name="A month, all in" value={usd(monthly.total)} note={loan > 0 ? `${aLoan(offer.name)} at ${percent(annualRate)}`.replace(/^a/, 'A') : 'No loan'} />
        <Fact name="Cash to close" value={usd(toClose)} note={loan > 0 ? `${usd(down)} of it is the down payment (${percent(down / price, 1)})` : 'Price plus closing costs'} />
      </dl>
      <p className="mt-3 leading-relaxed text-soft">
        That leaves {usd(Math.max(0, saved - toClose))} in the bank. {room}
      </p>
    </>
  )
}

const Fact = ({ name, value, note }: { name: string; value: string; note: string }) => (
  <div>
    <dt className="text-sm text-soft">{name}</dt>
    <dd className="title">{value}</dd>
    <dd className="text-sm leading-snug text-soft">{note}</dd>
  </div>
)

const putDown = (w: Way) => `Put ${usd(w.to)} down${w.loan ? `, with ${aLoan(PROGRAM_NAMES[w.loan])}` : ''}`
const CHANGE: Record<Way['id'], (w: Way, reserves: number) => { label: string; gap: string }> = {
  lessDown: (w) => ({ label: putDown(w), gap: `${usd(Math.max(1, w.by))} less` }),
  moreDown: (w) => ({ label: putDown(w), gap: `${usd(Math.max(1, w.by))} more` }),
  loan: (w) => ({ label: `Use ${aLoan(PROGRAM_NAMES[w.loan!])}`, gap: `${usd(w.to)} a month` }),
  payCash: (w, reserves) => ({ label: 'Pay cash, without a loan', gap: `${usd(w.to)} ${reserves ? 'with reserves' : 'in all'}` }),
  income: (w) => ({ label: `Earn ${usd(w.to)} a year`, gap: `${usd(w.by)} more` }),
  cash: (w) => ({ label: `Have ${usd(w.to)} saved${w.change?.program === 'cash' ? ' and pay cash' : ''}`, gap: `${usd(w.by)} more` }),
  debts: (w) => ({ label: w.to === 0 ? 'Pay off every debt' : `Owe ${usd(w.to)} a month or less`, gap: `${usd(w.by)} less` }),
  rate: (w) => ({ label: w.change ? `Get a rate of ${w.to.toFixed(2)}%` : 'Wait for rates to fall', gap: `${w.by.toFixed(2)} points less` }),
}

interface ListProps extends Ways {
  /** A mix of changes would work where no single one does. */
  mix: boolean
  reserves: number
  onApply: Props['onApply']
}

function WayList({ ways, notEnough, mix, reserves, onApply }: ListProps) {
  if (!ways.length) return mix ? <p className="mt-3">No single change gets there. It would take a mix.</p> : null
  return (
    <>
      <h3 className="mt-4 font-medium">{ways.length > 1 ? 'Any one of these would do it' : 'This would do it'}</h3>
      <ul className="mt-1">
        {ways.map((w) => {
          const { label, gap } = CHANGE[w.id](w, reserves)
          const text = <><span className="min-w-0 flex-1 basis-32">{label}</span><span className="ml-auto shrink-0 tabular-nums text-soft">{gap}</span></>
          return (
            <li key={w.id} className="border-b border-rule" data-testid={`way-${w.id}`}>
              {w.change
                ? <button type="button" className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] flex-wrap items-center justify-between gap-x-4 px-2 py-2 text-left hover:bg-board" onClick={(e) => { if (e.detail < 2) onApply(w.change!, label) }}>{text}</button>
                : <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 py-2">{text}</div>}
            </li>
          )
        })}
      </ul>
      {mix && notEnough.length > 0 && (
        <p className="mt-3 text-soft">More {notEnough.map((n) => (n === 'income' ? 'income' : 'savings')).join(' or ')} alone would not be enough.</p>
      )}
    </>
  )
}

interface ShortProps {
  title: string | null
  offer: HomeOffer
  scenario: Scenario
  /** Only the buyer's own limit on debts stands in the way, and a lender would allow more. */
  mightPass: boolean
}

function Short({ title, offer, scenario, mightPass }: ShortProps) {
  return (
    <>
      {title && <p className="subtitle">{title}</p>}
      <p className="mt-1.5 leading-relaxed text-soft">
        {offer.position!.loan > 0 && `${aLoan(offer.name).replace(/^a/, 'A')} comes closest. `}{brokenRules(offer, scenario).join(' ')}
      </p>
      {mightPass && <p className="mt-1.5 leading-relaxed" data-testid="lender-might">That {scenario.debtLimitPercent}% is your limit, not a lender’s. One might still approve this home.</p>}
    </>
  )
}
