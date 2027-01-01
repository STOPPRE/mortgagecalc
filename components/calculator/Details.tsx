'use client'

import { useId, useRef, type ReactNode } from 'react'
import {
  areaNotes, checkNumber, HOME_TYPES, LOAN_TERMS, percent, placeOf, PROGRAM_NAMES, RANGES, annualInsurance, annualTax, usd,
  type Area, type DownPayment, type Offer, type Scenario,
} from '@/engine'
import { typedDown } from '@/lib/link'
import type { Market } from '@/server/market'
import { Choice, Message, NumberField, readTyped, show, useEarly, useSwapped, useTyped, type Reading } from './fields'
import { Opener, useOpen } from './Fold'
import type { Change } from './use-answer'
import { weekName } from './words'

/** The rest of the inputs, in three groups. */

interface Props {
  scenario: Scenario
  area: Area
  market: Pick<Market, 'weekOf' | 'byTerm' | 'insuranceIndex'>
  best: Offer | null
  /** Closed until someone opens them, on a screen of any size. Without this, only on a small one. */
  folded?: boolean
  onChange: (change: Change) => void
}

const FLORIDA = 'Living in Florida by December 31, 2026?'

const withCurrent = (options: [string, string][], value: string, name: string): [string, string][] =>
  options.some(([v]) => v === value) ? options : [[value, name], ...options]

export function Details({ scenario: s, area, market, best, folded, onChange }: Props) {
  const [open, flip] = useOpen('details')
  const place = placeOf(area, market.insuranceIndex)
  const at = best?.position ?? null
  // With no price to work from, show the estimates for a typical home here.
  const price = at?.price ?? place.insurance.value
  const estimates = {
    rate: percent(market.byTerm[s.termYears]),
    tax: percent(annualTax(place, price, s.floridaResident) / price),
    insurance: usd(annualInsurance(place, price, s.homeType)),
    closing: at ? percent(at.cash.closing / at.price, 1) : '3.0%',
  }
  /** A city or ZIP code often has only its county's figure, so an estimate says whose it is. */
  const from = (whose: string) => (area.id === 'us' ? 'US average' : `Estimate for ${whose}`)
  const yours = (field: 'ratePercent' | 'propertyTaxPercent' | 'insurancePerYear' | 'closingPercent', estimate: string) =>
    s[field] === null ? estimate : <button type="button" className="link text-left" onClick={() => onChange({ [field]: null })}>Yours. Use the estimate</button>
  const typed = { tax: s.propertyTaxPercent, insurance: s.insurancePerYear, closing: s.closingPercent, place: null }
  const notes = areaNotes(area, s.floridaResident).filter((n) => typed[n.topic] === null)

  return (
    <section aria-label="Details behind this price">
      {folded ? <Opener id="details" name="Your details" hint="Credit score, loan, rate, taxes and more" open={open} onFlip={flip} /> : (
        <button type="button" className="btn w-full md:hidden" aria-expanded={open} onClick={flip} data-testid="details-toggle">
          {open ? 'Hide the details' : 'Credit score, loan, rate, taxes and more'}
        </button>
      )}
      <div className={`${open ? 'block' : 'hidden'} ${folded ? 'pb-4' : 'mt-3 md:mt-0 md:block'}`} data-fold={folded && 'details'}>
        <Row name="You">
          <Cell label="Credit score"><NumberField label="Credit score" kind="plain" field="creditScore" step={20} value={s.creditScore} onChange={(v) => v !== null && onChange({ creditScore: Math.round(v) })} testId="score" /></Cell>
          <Cell label="First home?" note={s.firstTimeBuyer ? '3% down is possible' : undefined}>
            <Choice label="First home?" testId="first" value={s.firstTimeBuyer ? 'yes' : 'no'} options={[['no', 'No'], ['yes', 'Yes']]} onChange={(v) => onChange({ firstTimeBuyer: v === 'yes' })} />
          </Cell>
          <Cell label="Military benefit (VA)">
            <Choice label="Military benefit (VA)" testId="va" value={s.va} options={[['none', 'None'], ['first', 'Yes, first use'], ['later', 'Yes, used before'], ['exempt', 'Yes, no funding fee']]} onChange={(va) => onChange((now) => ({ va, ...(va === 'none' && now.program === 'va' ? { program: 'best' } : {}) }))} />
          </Cell>
          <Cell label="Kept in the bank" note={at && s.reserveMonths ? `${usd(at.cash.reserves)} after closing` : 'After closing'}>
            <Choice
              label="Months of housing payments kept in the bank" testId="reserve" value={String(s.reserveMonths)} onChange={(v) => onChange({ reserveMonths: Number(v) })}
              options={withCurrent([['0', 'Nothing'], ['2', '2 months'], ['3', '3 months'], ['6', '6 months'], ['12', '12 months']], String(s.reserveMonths), `${s.reserveMonths} months`)}
            />
          </Cell>
          <Cell wide label="Housing plus debts, at most" note="Share of income before tax">
            <Choice
              label="Housing plus debts, at most" testId="limit" value={String(s.debtLimitPercent)} onChange={(v) => onChange({ debtLimitPercent: Number(v) })}
              options={withCurrent([['28', '28%, cautious'], ['36', '36%, comfortable'], ['43', '43%, a stretch'], ['50', '50%, lender’s limit']], String(s.debtLimitPercent), `${s.debtLimitPercent}%`)}
            />
          </Cell>
        </Row>
        <Row name="The loan">
          <Cell wide label="Type" note={s.program === 'best' && best ? `${best.name} reaches furthest` : undefined}>
            <Choice
              label="Loan type" testId="program" value={s.program}
              options={[['best', 'Whichever is best'], ...(Object.entries(PROGRAM_NAMES) as [Scenario['program'], string][])]}
              // Choosing one of these says the buyer can get it.
              onChange={(program) => onChange((now) => ({ program, ...(program === 'va' && now.va === 'none' ? { va: 'first' } : {}), ...(program === 'usda' ? { usdaArea: true } : {}) }))}
            />
          </Cell>
          <Cell label="Length">
            <Choice label="Loan length" testId="term" value={String(s.termYears)} options={[...LOAN_TERMS].reverse().map((t) => [String(t), `${t} years`] as const)} onChange={(v) => onChange({ termYears: Number(v) as Scenario['termYears'] })} />
          </Cell>
          <Cell label="Down payment" note={s.down.kind === 'best' ? 'Best for price. Or type 10% or $40,000' : <button type="button" className="link text-left" onClick={() => onChange({ down: { kind: 'best' } })}>Use the best one</button>}>
            <DownField scenario={s} best={best} onChange={onChange} />
          </Cell>
          <Cell label="Interest rate" note={yours('ratePercent', `Market average, week of ${weekName(market)}`)}>
            <NumberField label="Interest rate" kind="percent" field="ratePercent" step={0.125} value={s.ratePercent} estimate={estimates.rate} onChange={(ratePercent) => onChange({ ratePercent })} testId="rate" />
          </Cell>
          <Cell label="Closing costs" note={yours('closingPercent', 'Share of price, estimate')}>
            <NumberField label="Closing costs, percent of price" kind="percent" field="closingPercent" step={0.25} value={s.closingPercent} estimate={estimates.closing} onChange={(closingPercent) => onChange({ closingPercent })} testId="closing" />
          </Cell>
        </Row>
        <Row name="The home">
          <Cell label="Kind">
            <Choice label="Kind of home" testId="home" value={s.homeType} options={(Object.entries(HOME_TYPES) as [Scenario['homeType'], { label: string }][]).map(([v, t]) => [v, t.label] as const)} onChange={(homeType) => onChange({ homeType })} />
          </Cell>
          <Cell label="HOA dues a month" note={s.homeType === 'condo' && !s.hoaPerMonth && area.dues
            ? <button type="button" className="link text-left" data-testid="use-dues" onClick={() => onChange({ hoaPerMonth: area.dues! })}>Condos have dues. Use {usd(area.dues)}, typical here</button> : undefined}
          >
            <NumberField label="HOA dues a month" kind="money" field="hoaPerMonth" step={50} value={s.hoaPerMonth} onChange={(v) => v !== null && onChange({ hoaPerMonth: v })} testId="hoa" />
          </Cell>
          <Cell label="Property tax a year" note={yours('propertyTaxPercent', `${from(area.taxFrom ?? area.label)}${area.taxOver ? ': at least this' : ''}`)}>
            <NumberField label="Property tax a year, percent of price" kind="percent" field="propertyTaxPercent" step={0.1} value={s.propertyTaxPercent} estimate={estimates.tax} onChange={(propertyTaxPercent) => onChange({ propertyTaxPercent })} testId="tax" />
          </Cell>
          <Cell label="Insurance a year" note={yours('insurancePerYear', from(area.county ?? area.label))}>
            <NumberField label="Home insurance a year" kind="money" field="insurancePerYear" step={100} value={s.insurancePerYear} estimate={estimates.insurance} onChange={(insurancePerYear) => onChange({ insurancePerYear })} testId="insurance" />
          </Cell>
          <Cell wide label="Rural area (USDA)" note={s.usdaArea ? <a className="link" href="https://eligibility.sc.egov.usda.gov" target="_blank" rel="noreferrer">Check the address</a> : undefined}>
            <Choice label="Rural area (USDA)" testId="rural" value={s.usdaArea ? 'yes' : 'no'} options={[['no', 'No'], ['yes', 'Yes']]} onChange={(v) => onChange((now) => ({ usdaArea: v === 'yes', ...(v === 'no' && now.program === 'usda' ? { program: 'best' } : {}) }))} />
          </Cell>
        </Row>
      </div>
      {/* Worth thousands a year, so a phone shows it without the details. */}
      {area.residentTax && s.propertyTaxPercent === null && (
        <div>
          <Row name="Florida">
            <Cell wide="always" label={FLORIDA}>
              <Choice label={FLORIDA} testId="florida" value={s.floridaResident ? 'yes' : 'no'} options={[['no', 'No'], ['yes', 'Yes']]} onChange={(v) => onChange({ floridaResident: v === 'yes' })} />
            </Cell>
          </Row>
        </div>
      )}
      {notes.length > 0 && (
        <ul className="my-4 max-w-[75ch] space-y-1.5 text-[0.9375rem] leading-relaxed text-soft" data-testid="area-notes">
          {notes.map((n) => <li key={n.text}>{n.text}</li>)}
        </ul>
      )}
    </section>
  )
}

const Row = ({ name, children }: { name: string; children: ReactNode }) => (
  <div role="group" aria-label={name} className="border-b border-rule pb-3 pt-4">
    {/* The boxes have room around them, so that they can light up. On a phone their words still line up with the rest. */}
    <div className="-mx-[12px] grid grid-cols-2 lg:mx-0 lg:grid-cols-[8rem_repeat(5,minmax(0,1fr))]">
      <h3 className="subtitle col-span-2 px-[12px] pb-1 lg:col-span-1 lg:px-0 lg:pt-2">{name}</h3>
      {children}
    </div>
  </div>
)

/** Two cells to a line on small screens. The one with the longest answers takes a line of its own. */
const Cell = ({ label, note, wide, children }: { label: string; note?: ReactNode; wide?: boolean | 'always'; children: ReactNode }) => (
  <div className={`cell rounded-[5px] px-[12px] py-2.5 ${wide === 'always' ? 'col-span-2' : wide ? 'max-lg:col-span-2' : ''}`}>
    <span aria-hidden className="block text-sm leading-tight text-soft">{label}</span>
    {children}
    {note && <span className="mt-0.5 block text-[0.8125rem] leading-snug text-soft">{note}</span>}
  </div>
)

const BEST: DownPayment = { kind: 'best' }
const readBox = (text: string): Reading<DownPayment> | null => {
  const down = typedDown(text)
  if (!down) return null
  const field = down.kind === 'percent' ? 'downPercent' : 'downDollars'
  const problem = checkNumber(field, down.value)
  return problem ? { problem, sure: down.value > RANGES[field].max } : { value: down }
}

function DownField({ scenario: { down }, best, onChange }: Pick<Props, 'scenario' | 'best' | 'onChange'>) {
  const typed = useTyped(down, (down) => onChange({ down }))
  const box = useRef<HTMLInputElement>(null)
  const id = useId()
  const used = best?.position ? `${percent(best.position.down / best.position.price, 1)}` : 'Best'
  const shown = down.kind === 'best' ? '' : show(down.value, down.kind === 'percent' ? 'percent' : 'money')
  const change = (text: string, gone?: boolean) =>
    typed.type(text, text.trim() ? readTyped(text, readBox, 'Type a percent, like 10%, or dollars, like $40,000.') : { value: BEST }, gone)
  const early = useEarly(box, change, true)
  const text = early ?? typed.text ?? shown
  useSwapped(box, text, (early ?? typed.text) !== undefined)
  return (
    <span className="relative block">
      <input
        ref={box} type="text" autoComplete="off" spellCheck={false} data-testid="down"
        aria-label="Down payment, percent or dollars" aria-invalid={typed.invalid} aria-describedby={typed.message ? id : undefined}
        className="w-full bg-transparent text-lg tabular-nums text-ink placeholder:text-soft focus:outline-none"
        placeholder={used} value={text}
        {...typed.box}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
      />
      {typed.message && <Message id={id} testId="down">{typed.message}</Message>}
    </span>
  )
}
