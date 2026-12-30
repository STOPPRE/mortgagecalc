import { aSum, betterDown, capital, enough, evaluateHome, inTheWay, onlyInCash, onTheseTerms, usd, type Area, type HomeOffer, type Offer, type Scenario, type Unknown } from '@/engine'
import type { Numbers, useAnswer } from '@/components/calculator/use-answer'
import { aLoan, billOf } from '@/components/calculator/words'

const VA = { none: 'none', first: 'first_use', later: 'later_use', exempt: 'fee_exempt' } as const satisfies Record<Scenario['va'], string>

/** The numbers on screen as tool input, so an assistant can carry on from exactly where the user is. Amounts nobody gave are left out. */
export function toolInput(s: Scenario, area: Area, homePrice: number | null, unknown?: Unknown) {
  const own = (name: string, value: number | null) => (value === null ? {} : { [name]: value })
  return {
    ...(unknown?.income ? {} : { annual_income_usd: s.annualIncome }), ...(unknown?.cash ? {} : { cash_available_usd: s.cash }),
    monthly_debts_usd: s.monthlyDebts, credit_score: s.creditScore,
    first_time_buyer: s.firstTimeBuyer, va_benefit: VA[s.va], usda_rural_area: s.usdaArea, florida_resident: s.floridaResident,
    ...(area.id === 'us' ? {} : { location: area.label }), home_type: s.homeType,
    max_debt_to_income_percent: s.debtLimitPercent, reserve_months: s.reserveMonths, loan_program: s.program, term_years: s.termYears,
    ...own('interest_rate_percent', s.ratePercent),
    ...(s.down.kind === 'percent' ? { down_payment_percent: s.down.value } : s.down.kind === 'dollars' ? { down_payment_usd: s.down.value } : {}),
    ...own('property_tax_percent', s.propertyTaxPercent), ...own('home_insurance_annual_usd', s.insurancePerYear),
    hoa_monthly_usd: s.hoaPerMonth, ...own('closing_cost_percent', s.closingPercent), ...own('home_price_usd', homePrice),
  }
}

const how = ({ name, position }: Offer | HomeOffer) => (position!.loan > 0 ? `with ${aLoan(name)}` : 'without a loan')

type Shown = Pick<ReturnType<typeof useAnswer>, 'answer' | 'words' | 'place' | 'rates'>

/** What to tell the assistant after the user has changed something. `said`: the buyer without the amounts that were worked out. */
export function report({ scenario: s, area, homePrice, extra, rise, unknown }: Numbers, { answer, words, place, rates }: Shown, said = s): string {
  const { best } = answer
  const looked = homePrice === null ? null : evaluateHome(s, place, rates, homePrice)
  const home = looked?.best ?? null
  const lines = ['The user changed the numbers in the home affordability view. It now shows:']
  if (looked && unknown) {
    const takes = [unknown.income && `an income of ${usd(s.annualIncome)} a year`, unknown.cash && `${usd(s.cash)} in cash`].filter(Boolean).join(' and ')
    const what = [unknown.income && 'earn', unknown.cash && 'have saved'].filter(Boolean).join(' or ')
    // Savings that cover all of it: the income is only what it takes to keep the home.
    const outright = !unknown.income || unknown.cash ? null : home?.position?.loan === 0 ? home : onlyInCash(s, looked) ? looked.offers.find((o) => o.program === 'cash')! : null
    if (outright) {
      const { cash, monthly } = outright.position!
      lines.push([
        `The ${usd(s.cash)} saved can pay for ${aSum(usd(looked.price))} home without a loan, whatever they earn: it takes ${usd(enough(cash.total))} in all, and then ${usd(monthly.total)} a month.`,
        ...(home?.affordable ? [] : inTheWay(s, unknown, place, rates, looked)), 'The user has not said what they earn.',
      ].join(' '))
    } else lines.push(home?.affordable ? `${capital(aSum(usd(looked.price)))} home takes ${takes}, ${how(home)} and ${usd(home.position!.monthly.total)} a month. The view worked this out: the user has not said what they ${what}.`
      : `${capital(aSum(usd(looked.price)))} home does not fit. ${inTheWay(s, unknown, place, rates, looked).join(' ')}`)
  } else {
    const p = best?.position
    lines.push(p ? `Highest price ${usd(p.price)} ${how(best)}, ${usd(p.monthly.total)} a month${p.loan > 0 ? ` and ${usd(p.down)} down` : ''}.` : 'No home price works.', `${words.title}. ${words.detail}`)
    if (looked) {
      const down = betterDown(s, looked)
      const but = [down !== null && `with ${usd(down)} down`, looked.payCash !== null && `without a loan: paying cash takes ${usd(enough(looked.payCash))} in all`].filter(Boolean)
      lines.push(`The ${usd(looked.price)} home they are checking ${home?.affordable ? `fits, at ${usd(home.position!.monthly.total)} a month`
        : onlyInCash(s, looked) ? `only works ${but.join()}` : `does not fit${onTheseTerms(s, looked)}${but.length ? `, but would ${but.join(', or ')}` : ''}`}.`)
    }
  }
  // The yearly costs on screen are for the home in mind when it fits, and for the highest price otherwise.
  const billed = home?.affordable ? home : best
  if (rise) lines.push(`They let taxes, insurance and dues rise ${rise}% a year.`)
  if (extra && billed?.position?.loan) lines.push(`${billOf(billed.position, s.termYears, extra, rise).words.saved ?? `They pay ${usd(extra)} extra a month toward the loan.`} To follow that loan, use project_loan.`)
  lines.push(`The same numbers as tool input: ${JSON.stringify(toolInput(said, area, homePrice, unknown))}`)
  return lines.join('\n')
}
