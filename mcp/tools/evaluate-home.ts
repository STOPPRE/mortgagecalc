import * as z from 'zod'
import {
  aLoan, asides, aSum, betterDown, brokenRules, buildSchedule, capital, countsHousehold, enough, evaluateHome as check, fillUnknowns, homeCautions, inTheWay, LENDER_MAXIMUM, lenderMightApprove, LOAN_NAMES, loansAtLimits, loansBehind,
  onlyInCash, onTheseTerms, placeName, roundNeeds, scheduleOf, usualDown, waysToReach, type HomeAnswer, type HomeOffer, type Scenario, type Unknown, type Way,
} from '@/engine'
import { assumeCosts, Fixable, programNotes, ratioNotes, round, understand, viewOf, type Context } from '../context'
import { budget, buyer, costs, homePrice, loan, place, taxBill, type Purchase } from '../inputs'
import { CashBlock, cashBlock, footer, footerOf, LoanBlock, loanBlock, money, MonthlyBlock, monthlyBlock, percent, program, usd, words } from '../outputs'
import { calculator } from '../tool'

interface Assessment {
  /** Which amounts nobody gave. */
  unknown: Unknown
  /** The buyer, with those filled in. */
  scenario: Scenario
  answer: HomeAnswer
  /** null = yes, for someone with the amounts that were filled in. */
  fits: boolean | null
  /** What stands in the way. */
  problems: string[]
  /** Paying for all of it, for a buyer who can do that but not get a loan as things stand. The figures to show are then these, not those of the loan. */
  inCash: HomeOffer | null
}

const missing = (p: Purchase): Unknown => ({ income: p.annual_income_usd === undefined, cash: p.cash_available_usd === undefined })
export const isKnown = (p: Purchase) => !missing(p).income && !missing(p).cash

/** One home for a buyer who may not have said what they earn or have. What they left out becomes the least that works. */
function look(c: Context, p: Purchase, price: number, asked: Scenario): Assessment {
  const { place: here, market: { byTerm } } = c
  const unknown = missing(p)
  const known = isKnown(p)
  const scenario = known ? asked : fillUnknowns(asked, unknown, here, byTerm, price) ?? asked
  const answer = check(scenario, here, byTerm, price)
  if (answer.best?.affordable) return { unknown, scenario, answer, fits: known ? true : null, problems: [], inCash: null }
  const inCash = !unknown.cash && onlyInCash(scenario, answer) ? answer.offers.find((o) => o.program === 'cash')! : null
  const problems = inTheWay(scenario, unknown, here, byTerm, answer)
  // Everything else in that answer is about paying cash, so this has to say which loan it means.
  if (inCash && answer.best?.position!.loan) problems[0] = `With ${aLoan(answer.best.program)}, ${problems[0][0].toLowerCase()}${problems[0].slice(1)}`
  // Whether a loan would do as well depends on an income nobody gave. Paying cash doesn't.
  return { unknown, scenario, answer, fits: inCash && unknown.income ? null : false, problems, inCash }
}

export function assess(c: Context, p: Purchase, price: number): Assessment {
  const found = look(c, p, price, c.scenario)
  const { down } = found.scenario
  if (c.scenario.down.kind === 'best' && down.kind === 'percent') {
    const usual = usualDown(c.scenario.program)
    c.assumptions.push({
      field: 'down_payment_percent', value: down.value,
      source: down.value === usual ? 'Default when neither income nor cash is given' : `The least that keeps the loan within its limit. The usual ${usual}% is not enough at this price`,
    })
  }
  return found
}

/** Each loan type on its own. With income or cash left out, every loan gets a buyer with just enough for it. */
function eachLoan(c: Context, p: Purchase, price: number, { scenario, answer }: Assessment) {
  const row = (offer: HomeOffer, fits: boolean | null, problem: string | null) => ({ offer, fits, problem })
  if (isKnown(p)) {
    return answer.offers.map((o) => row(o, o.affordable, o.unavailable ?? (o.affordable ? null : brokenRules(o, scenario).join(' '))))
  }
  return answer.offers.map(({ program: id }) => {
    const alone = look(c, p, price, { ...c.scenario, program: id })
    const offer = alone.answer.offers.find((o) => o.program === id)!
    // With all of it paid down the answer is a purchase in cash, whichever loan was asked about.
    return offer.unavailable ? row(offer, false, offer.unavailable) : row(offer, alone.fits, alone.problems.join(' ') || null)
  })
}

const otherAmount = (w: Way) => `down payment, about ${money(w.to)}${w.loan ? `, with ${aLoan(w.loan)}` : ''} (leave it out and the best one is chosen)`
const change = (w: Way) => ({
  lessDown: `a smaller ${otherAmount(w)}`, moreDown: `a larger ${otherAmount(w)}`,
  loan: w.loan ? `${aLoan(w.loan)}, at ${money(w.to)} a month (send loan_program "${w.loan}")` : '',
  payCash: `paying cash, without a loan, which takes ${money(w.to)} in all (send loan_program "cash" and no down payment)`,
  income: `an income of ${money(w.to)} a year`,
  cash: `${money(w.to)} in cash${w.change?.program === 'cash' ? ', to pay for all of it without a loan (send loan_program "cash" and no down payment)' : ''}`, debts: w.to ? `debts of ${money(w.to)} a month or less` : 'no debts at all',
  rate: w.change ? `a rate of ${w.to}%` : `rates ${round(w.by)} points lower`,
})[w.id]

export const evaluateHome = calculator({
  name: 'evaluate_home',
  title: 'Evaluate a home at a known price',
  description: 'Works out the full monthly payment and cash to close for a US home at a known price, and whether the household can buy it under each loan type\'s rules. '
    + '"what_it_takes" gives the lowest income or cash, and the highest debts or interest rate, that still work. '
    + 'Use it for "can I afford this house", "what would the payment be" and "what salary do I need": leave out income or cash to have it worked out for every loan type. '
    + 'To weigh several homes or loans side by side, use compare_scenarios.',
  input: z.strictObject({
    home_price_usd: homePrice, ...buyer,
    annual_income_usd: buyer.annual_income_usd.optional().describe('Gross household income per year, before tax. Leave out to find the income needed'),
    cash_available_usd: buyer.cash_available_usd.optional().describe('Savings for the down payment, closing costs and reserves. Leave out to find the cash needed'),
    ...place, ...budget, ...loan, ...costs, ...taxBill,
  }),
  output: z.object({
    fits: z.boolean().describe('Every rule passes, including the household\'s own debt limit, with a loan the buyer is open to. If false, by_program tells whether another loan or paying cash would work. When paying cash is the only way, loan, monthly and cash describe that purchase').nullable().describe('null when income or cash was left out: the answer then shows a purchase that would work'),
    lender_might_approve: z.boolean().describe(`Passes if the debt limit is raised to ${LENDER_MAXIMUM}% of income, about the most lenders allow`).nullable().describe('null when income or cash was left out'),
    problems: z.array(z.string()).describe('What stands in the way'),
    what_it_takes: z.object({
      annual_income_usd: z.number().describe('Lowest yearly income').nullable(), cash_usd: z.number().describe('Least cash').nullable(),
      monthly_debts_usd: z.number().describe('Highest monthly debts').nullable(), rate_change_percent: z.number().describe('How far rates could move, in percentage points: 0.4 means up 0.4, -0.6 means they must fall 0.6').nullable(),
      other_down_payment_usd: z.number().describe('When only the down payment you sent stands in the way: the closest one that works. Leave the down payment out to have the best one chosen').nullable(),
    }).describe('Changing one thing at a time and leaving the rest as is, with any loan type the buyer is open to. null means that this alone is not enough or, when the home fits, that there is no limit. What paying cash takes is in by_program'),
    loan: LoanBlock.nullable(), monthly: MonthlyBlock.nullable(), cash: CashBlock.nullable(),
    debt_to_income_percent: percent.nullable(),
    over_time: z.object({
      mortgage_insurance_ends_after_months: z.number().describe('0 if there is none').nullable().describe('null if it lasts as long as the loan'),
      interest_over_loan_usd: usd, loan_balance_after_5_years_usd: usd, loan_balance_after_10_years_usd: usd,
    }).nullable(),
    by_program: z.array(z.object({
      loan_program: program, fits: z.boolean().describe('Every rule of this loan passes').nullable().describe('null when income or cash was left out: the row then shows what this loan takes'),
      income_needed_usd: z.number().describe('Lowest yearly income for this loan').nullable().describe('null when no income is enough'),
      cash_needed_usd: usd.nullable(), monthly_total_usd: usd.nullable(), down_payment_usd: usd.nullable(), interest_rate_percent: percent.nullable(),
      problem: z.string().describe('What stands in the way').nullable(),
    })),
    ...footer,
  }),
  live: true,
  hasView: true,
  async run(input) {
    const c = await understand(input)
    const price = input.home_price_usd
    if (input.down_payment_usd !== undefined && input.down_payment_usd > price) throw new Fixable('down_payment_usd is more than home_price_usd.')
    const known = isKnown(input)
    const found = assess(c, input, price)
    const { unknown, scenario: s, answer, fits, problems, inCash } = found
    const { ways, notEnough } = waysToReach(s, answer)
    const best = inCash ?? answer.best
    const p = best?.position ?? null
    const loans = eachLoan(c, input, price, found).map((o) => ({ ...o, needs: roundNeeds(o.offer.needs) }))
    // Also where only paying cash works: the answer then says which loan comes closest, and what it would take.
    const cautions = homeCautions(s, answer, c.place, c.market.byTerm, unknown)
    /** The row of the loan shown above. Where nobody said what they earn, it can take another income than the purchase above, and one that is too high for some. */
    const own = ({ program: id }: HomeOffer) => id === best?.program && (!unknown.income || countsHousehold(id, s))
    const others = loans.filter(({ offer: o, fits: works }) => works !== false && o.position!.loan > 0 && !own(o))
    const needs = roundNeeds(answer.needs)
    /** A loan over their own limit that one might still give them, and the ones behind each way out, or behind each amount that would still do. */
    const approved = known && !fits ? lenderMightApprove(s, c.place, c.market.byTerm, price) : null
    const behind = !known ? [] : fits ? loansAtLimits(s, needs, c.place, c.market.byTerm, price) : loansBehind(s, { ways }, c.place, c.market.byTerm, price)
    const about = (some: typeof others) => asides(s, [
      ...some.map(({ offer, needs: { income } }) => ({ program: offer.program, ...(unknown.income ? { income: income ?? 0 } : {}) })), ...(approved ? [approved] : []), ...behind,
    ], cautions)
    /** The text lists all kinds of loans, but for someone who asked for one kind only another that would do. */
    const listed = !input.loan_program || input.loan_program === 'best'
    const named = listed ? others : others.filter(({ offer: o }) => ways.some((w) => w.loan === o.program))
    if (p) assumeCosts(c, input, price, p.monthly, p.cash.closing, p.loan > 0)
    // Paying for all of it takes no lender. One could still approve another loan than the one shown.
    const lent = [best, approved].flatMap((o) => (o?.position?.loan ? programNotes(o.program, o.position, s) : []))
    const led = behind.flatMap((o) => ratioNotes(o.program, o.position.backRatio))
    /** The rows of the list as well. The least income for a loan is what it takes at their own limit. */
    const rows = (leastIncome: boolean) => loans.flatMap(({ offer: o, fits: works, needs: { income } }) => (!o.position?.loan ? [] : [
      ...(works === false ? [] : ratioNotes(o.program, o.position.backRatio)), ...(leastIncome && income !== null ? ratioNotes(o.program, s.debtLimitPercent / 100) : []),
    ]))
    c.notes.push(...cautions, ...about(named), ...new Set([...lent, ...led, ...(listed ? rows(false) : [])]))
    const schedule = p && p.loan > 0 ? buildSchedule(scheduleOf(p, s.termYears)) : null
    const after = (years: number) => Math.round(schedule?.years[years - 1]?.endBalance ?? 0)
    const otherDown = betterDown(s, answer)
    const incomeKnown = input.annual_income_usd !== undefined || best?.affordable === true
    const data = {
      fits,
      lender_might_approve: known ? fits === true || approved !== null : null,
      problems,
      what_it_takes: {
        annual_income_usd: needs.income, cash_usd: needs.cash, monthly_debts_usd: needs.debts,
        rate_change_percent: needs.ratePoints, other_down_payment_usd: otherDown === null ? null : Math.round(otherDown),
      },
      loan: p ? loanBlock(p, best!.program, s.termYears) : null, monthly: p ? monthlyBlock(p) : null, cash: p ? cashBlock(p) : null,
      debt_to_income_percent: p && incomeKnown && s.annualIncome > 0 ? round(p.backRatio * 100) : null,
      over_time: schedule ? {
        mortgage_insurance_ends_after_months: schedule.miLastMonth === schedule.payoffMonth ? null : schedule.miLastMonth,
        interest_over_loan_usd: Math.round(schedule.totals.interest), loan_balance_after_5_years_usd: after(5), loan_balance_after_10_years_usd: after(10),
      } : null,
      by_program: loans.map(({ offer: o, needs: { income }, ...row }) => ({
        loan_program: o.program, fits: row.fits, income_needed_usd: income,
        cash_needed_usd: o.position && enough(o.position.cash.total), monthly_total_usd: o.position && Math.round(o.position.monthly.total),
        down_payment_usd: o.position && Math.round(o.position.down), interest_rate_percent: o.position && o.position.loan > 0 ? round(o.position.annualRate * 100, 3) : null,
        problem: row.problem,
      })),
      ...footerOf(c),
      // `by_program` has every kind of loan, also those that the text leaves out, and the least income for each.
      notes: [...new Set([...c.notes, ...about(others), ...rows(true)])],
    }
    const home = `${aSum(money(price))} home in ${placeName(c.area)}`
    const terms = onTheseTerms(s, answer)
    const amounts = (income: number | null, cash: number | null) =>
      [unknown.income && income ? `an income of ${money(income)} a year` : '', unknown.cash && cash !== null ? `${money(cash)} in cash` : ''].filter(Boolean).join(' and ')
    const how = p && p.loan > 0 ? aLoan(best!.program) : 'no loan'
    const t = data.what_it_takes
    const spare = [
      t.annual_income_usd ? `an income of at least ${money(t.annual_income_usd)} a year` : '', t.cash_usd === null ? '' : `at least ${money(t.cash_usd)} in cash`,
      t.monthly_debts_usd === null ? '' : `debts of up to ${money(t.monthly_debts_usd)} a month`, t.rate_change_percent ? `rates up to ${t.rate_change_percent} points higher` : '',
    ].filter(Boolean)
    const might = `it passes at ${LENDER_MAXIMUM}%`
    const byLoan = data.by_program.map((o) => `${LOAN_NAMES[o.loan_program]} ${
      o.fits === null ? `takes ${amounts(o.income_needed_usd, o.cash_needed_usd) || 'no income'}`
        : o.fits ? `fits at ${money(o.monthly_total_usd!)} a month and ${money(o.cash_needed_usd!)} in cash` : `does not fit (${o.problem})`}`)
    /** Savings that cover all of the home, with an income nobody gave: it is only a matter of keeping the home, not of buying it. */
    const outright = fits === null && unknown.income && !unknown.cash && p?.loan === 0
    /** For someone who asked for a loan or a down payment that won't do. */
    const cashToo = fits === false && !inCash && answer.payCash !== null ? ` Paying cash works: it takes ${money(enough(answer.payCash))} in all.` : ''
    const text = [
      outright ? `This household can buy ${home} without a loan, whatever the income: paying cash takes ${money(enough(p.cash.total))} in all.`
        : fits === null ? `To buy ${home}, this household needs ${amounts(s.annualIncome, s.cash) || 'no income'}, with ${how}.`
        : fits ? `Yes, ${home} fits, with ${how}.`
          : inCash ? `This household can buy ${home}, but only without a loan: paying cash takes ${money(enough(inCash.position!.cash.total))} in all.${data.lender_might_approve ? ` With one it is over their limit of ${s.debtLimitPercent}% of income, though a lender might still approve it: ${might}.` : ''}`
            : data.lender_might_approve ? `${capital(home)}${terms} is over this household's limit of ${s.debtLimitPercent}% of income, but a lender might still approve it: ${might}.${cashToo}`
              : `No, ${home} does not fit${terms}.${cashToo}`,
      ...problems,
      ...(data.loan && data.monthly && data.cash ? [words.loan(data.loan), words.monthly(data.monthly), words.cash(data.cash, s.reserveMonths)] : []),
      data.debt_to_income_percent === null ? '' : outright ? `Housing plus debts would be ${data.debt_to_income_percent}% of an income of ${money(s.annualIncome)} a year.` : `Housing plus debts: ${data.debt_to_income_percent}% of income${inCash ? ' when paying cash' : ''}.`,
      fits && spare.length ? `Changing one thing at a time, it still works with: ${spare.join('; ')}.` : '',
      known && !fits && ways.length ? `${ways.length > 1 ? 'Any one of these would make it work' : 'This would make it work'}: ${ways.map(change).join('; ')}.` : '',
      known && !fits && answer.best ? `${ways.length ? '' : 'No single change is enough. '}${notEnough.length ? `More ${notEnough.join(' or ')} alone is not enough.` : ''}`.trim() : '',
      data.over_time ? `Over time: ${data.over_time.mortgage_insurance_ends_after_months === 0 ? 'no mortgage insurance' : data.over_time.mortgage_insurance_ends_after_months === null ? 'mortgage insurance lasts as long as the loan' : `mortgage insurance ends after ${data.over_time.mortgage_insurance_ends_after_months} months`}; ${money(data.over_time.interest_over_loan_usd)} of interest over the loan.` : '',
      !listed ? '' : `Each loan type: ${byLoan.join('; ')}.`,
      ...words.footer(c),
    ]
    return { text, data, view: viewOf(c, price, unknown) }
  },
})
