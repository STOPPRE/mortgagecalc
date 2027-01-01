import * as z from 'zod'
import { asides, closeCall, enough, evaluate, explain, leverAsides, LOAN_NAMES, placeName, rankLevers, type Offer } from '@/engine'
import { assumeCosts, programNotes, ratioNotes, round, understand, viewOf } from '../context'
import { budget, buyer, costs, loan, place } from '../inputs'
import { CashBlock, cashBlock, footer, footerOf, LoanBlock, loanBlock, money, MonthlyBlock, monthlyBlock, percent, program, usd, words } from '../outputs'
import { calculator } from '../tool'

const LEVELS = [['comfortable', 36], ['stretch', 43], ['maximum', 50]] as const

export const estimateAffordability = calculator({
  name: 'estimate_affordability',
  title: 'Estimate affordable home price',
  description: 'Finds the highest US home price a household can buy from its income, savings and debts, and says which one is holding the price down. '
    + 'Checks conventional, FHA, VA, USDA and jumbo rules at every down payment, with mortgage insurance, local property tax and insurance, closing costs and reserves. '
    + 'Also returns what would raise the price most, and the price at comfortable, stretch and maximum debt levels. '
    + 'Use it for "how much house can I afford". When the user has a specific price or listing in mind, use evaluate_home. '
    + 'When they only name a monthly payment, send payment x 12 / 0.36 as the income, with no debts and the default debt limit.',
  input: z.strictObject({ ...buyer, ...place, ...budget, ...loan, ...costs }),
  output: z.object({
    max_price_usd: usd,
    limited_by: z.enum(['income', 'cash', 'loan_limit', 'down_payment', 'nothing_is_affordable']),
    why: z.string().describe('What holds the price down, in plain words'),
    next_1000_adds: z.object({ income_usd: usd, cash_usd: usd }).describe('How much the price rises with $1,000 more yearly income, or $1,000 more cash. Negative if it falls: more income can close a USDA loan, or end a lower tax for first-time buyers'),
    loan: LoanBlock.nullable(), monthly: MonthlyBlock.nullable(), cash: CashBlock.nullable(),
    debt_to_income_percent: percent.nullable(),
    price_levels: z.array(z.object({ level: z.enum(['comfortable', 'stretch', 'maximum']), debt_to_income_limit_percent: percent, max_price_usd: usd, monthly_total_usd: usd })),
    what_would_help: z.array(z.object({ change: z.string(), max_price_usd: usd, gain_usd: usd, because: z.string().describe('Why it lowers the price, or who can count on the gain').optional() })).describe('One change at a time, biggest gain first. A gain of 0 means that change does nothing for this buyer, and a negative one that it lowers the price'),
    by_program: z.array(z.object({ loan_program: program, max_price_usd: usd, monthly_total_usd: usd, cash_needed_usd: usd, unavailable_because: z.string().describe('Why this loan can\'t be used').nullable() })),
    ...footer,
  }),
  live: true,
  hasView: true,
  async run(input) {
    const c = await understand(input)
    const { scenario: s, place, market: { byTerm } } = c
    const answer = evaluate(s, place, byTerm)
    const { best } = answer
    const why = explain(s, place, byTerm, answer)
    const levels = LEVELS.map(([level, limit]) => ({ level, limit, at: evaluate({ ...s, debtLimitPercent: limit }, place, byTerm).best }))
    const levers = rankLevers(s, place, byTerm)
    const others = answer.offers.filter((o) => o !== best && o.price > 0 && o.position!.loan > 0)
    const close = best && closeCall(answer, s.termYears)
    if (best?.position) assumeCosts(c, input, best.price, best.position.monthly, best.position.cash.closing, best.position.loan > 0)
    // Also where the loan they asked for gives nothing: the answer names what the others give.
    const listed = asides(s, others, why.cautions)
    c.notes.push(...why.cautions, ...(close ? [close] : []), ...listed, ...leverAsides(s, levers, [...why.cautions, ...listed]), ...new Set([
      ...(best?.position?.loan ? programNotes(best.program, best.position, s) : []),
      // And for every other price and amount it gives.
      ...[...others, ...why.named, ...[...levels, ...levers].map(({ at }) => at)].flatMap((o) => (o?.position?.loan ? ratioNotes(o.program, o.position.backRatio) : [])),
    ]))
    const row = (o: Offer) => ({
      loan_program: o.program, max_price_usd: o.price, monthly_total_usd: Math.round(o.position?.monthly.total ?? 0),
      cash_needed_usd: o.position ? enough(o.position.cash.total) : 0, unavailable_because: o.problem,
    })
    const data = {
      max_price_usd: best?.price ?? 0,
      limited_by: ({ income: 'income', cash: 'cash', loanLimit: 'loan_limit', down: 'down_payment', nothing: 'nothing_is_affordable' } as const)[answer.decidedBy],
      why: `${why.title}. ${why.detail}`,
      next_1000_adds: { income_usd: Math.round(why.perThousand.income), cash_usd: Math.round(why.perThousand.cash) },
      loan: best?.position ? loanBlock(best.position, best.program, s.termYears) : null,
      monthly: best?.position ? monthlyBlock(best.position) : null,
      cash: best?.position ? cashBlock(best.position) : null,
      debt_to_income_percent: best?.position && s.annualIncome > 0 ? round(best.position.backRatio * 100) : null,
      price_levels: levels.map(({ level, limit, at }) => (
        { level, debt_to_income_limit_percent: limit, max_price_usd: at?.price ?? 0, monthly_total_usd: Math.round(at?.position?.monthly.total ?? 0) }
      )),
      what_would_help: levers.map((l) => ({ change: l.label, max_price_usd: l.price, gain_usd: l.gain, ...(l.because ? { because: l.because } : {}) })),
      by_program: answer.offers.map(row),
      ...footerOf(c),
    }
    const helps = data.what_would_help.filter((l) => l.gain_usd > 0).slice(0, 4)
    const wasted = data.what_would_help.filter((l) => l.gain_usd === 0)
    const hurts = data.what_would_help.filter((l) => l.gain_usd < 0)
    const text = [
      data.max_price_usd ? `Highest price in ${placeName(c.area)}: ${money(data.max_price_usd)}.` : `No home price works yet in ${placeName(c.area)}.`,
      data.why,
      ...(data.loan && data.monthly && data.cash ? [words.loan(data.loan), words.monthly(data.monthly), words.cash(data.cash, s.reserveMonths)] : []),
      data.debt_to_income_percent === null ? '' : `Housing plus debts: ${data.debt_to_income_percent}% of income.`,
      `By debt level: ${data.price_levels.map((l) => `${l.level} (${l.debt_to_income_limit_percent}%) ${money(l.max_price_usd)} at ${money(l.monthly_total_usd)} a month`).join('; ')}.`,
      helps.length ? `What would raise it: ${helps.map((l) => `${l.change} +${money(l.gain_usd)}${l.because ? ` (${l.because.replace(/\.$/, '')})` : ''}`).join('; ')}.` : '',
      wasted.length ? `Would not raise it: ${wasted.map((l) => l.change).join('; ')}.` : '',
      ...hurts.map((l) => `Would lower it: ${l.change} ${money(l.gain_usd)}. ${l.because ?? ''}`.trim()),
      `Each loan type: ${data.by_program.map((o) => `${LOAN_NAMES[o.loan_program]} ${o.max_price_usd ? money(o.max_price_usd) : `not possible (${o.unavailable_because})`}`).join('; ')}.`,
      ...words.footer(c),
    ]
    return { text, data, view: viewOf(c, null) }
  },
})
