import * as z from 'zod'
import { aLoan, enough, holdings, homeCautions, leads, listed, scheduleOf, type Holding, type Lead } from '@/engine'
import { assumeCosts, Fixable, programNotes, round, understand, type Assumption } from '../context'
import { budget, buyer, costs, homePrice, loan, place, smallPercent, taxBill, type Purchase } from '../inputs'
import { footer, money, percent, program, usd, words, WORKED_OUT } from '../outputs'
import { calculator } from '../tool'
import { assess } from './evaluate-home'

const choices = { ...place, ...loan, ...costs, ...taxBill }
const PAIRS = [['down_payment_percent', 'down_payment_usd'], ['property_tax_percent', 'property_tax_annual_usd']] as const

/** What a scenario sets replaces the shared value, including the other way of saying the same thing. */
function merge(shared: Purchase, own: Purchase): Purchase {
  const out = { ...shared }
  for (const [a, b] of PAIRS) if (own[a] !== undefined || own[b] !== undefined) { delete out[a]; delete out[b] }
  return Object.assign(out, Object.fromEntries(Object.entries(own).filter(([, v]) => v !== undefined)))
}

/** "cheaper until month 47 and again from month 200 on" */
function ahead(list: Lead[]): string {
  if (!list.length) return 'never cheaper within 30 years'
  const months = ({ from, to }: Lead) => (to === null ? (from ? `from month ${from} on` : 'from closing day on')
    : from === 0 ? (to === 0 ? 'on closing day' : `until month ${to}`) : from === to ? `in month ${from}` : `from month ${from} to month ${to}`)
  return `cheaper ${list[list.length - 1].to === null ? '' : 'only '}${list.map(months).join(' and again ')}`
}

export const compareScenarios = calculator({
  name: 'compare_scenarios',
  title: 'Compare homes or loans',
  description: 'Compares 2 to 12 ways to buy side by side: different homes, loan types, down payments, terms, rates, discount points or locations. '
    + 'For each it gives the monthly payment, cash at closing, whether the household can afford it, and the total cost over the years they expect to stay. '
    + 'The first scenario is the baseline: the others say how they differ from it, and in which months they are cheaper overall. '
    + 'Use it for "FHA or conventional", "15 or 30 years", "are points worth it" and for screening a list of homes. Put what is common to all at the top level, and only the differences in each scenario.',
  input: z.strictObject({
    home_price_usd: homePrice.optional().describe('Price for every scenario that does not set its own'),
    years_in_home: z.int().min(1).max(30).optional().describe('How long the buyer expects to stay. Default 7'),
    ...buyer,
    annual_income_usd: buyer.annual_income_usd.optional().describe('Gross household income per year. Needed, with cash, to say which ones fit'),
    cash_available_usd: buyer.cash_available_usd.optional().describe('Savings for the down payment, closing costs and reserves'),
    ...budget, ...choices,
    home_growth_percent: smallPercent(-10, 15, 'Yearly change in home value, 3 for 3%. Default 0: this tool does not forecast').optional(),
    savings_return_percent: smallPercent(0, 15, 'What cash could earn elsewhere, per year, 4 for 4%. Counts against options that need more cash up front. Default 0').optional(),
    scenarios: z.array(z.strictObject({
      label: z.string().min(1).max(60).describe('Short name, such as "FHA 3.5% down" or "12 Oak St"'),
      home_price_usd: homePrice.optional(), ...choices,
      points_percent: smallPercent(0, 5, 'Discount points paid at closing, as a percent of the loan: 1 for one point. Send interest_rate_percent as well: the rate those points buy').optional(),
      extra_monthly_payment_usd: z.number().min(0).max(1_000_000).optional().describe('Extra paid toward the loan every month'),
    })).min(2).max(12),
  }),
  output: z.object({
    years_in_home: z.number(),
    scenarios: z.array(z.object({
      label: z.string(), location: z.string(), fits: z.boolean().describe('Every rule passes for what was asked, including the household\'s own debt limit').nullable().describe('null when income or cash was not given, and some amount would do'),
      only_in_cash: z.boolean().describe('No loan works, but the household can pay for all of it. The figures are then those of a purchase without a loan, and it counts among the scenarios that work'),
      problem: z.string().describe('What stands in the way').nullable(), loan_program: program.nullable(), home_price_usd: usd, down_payment_usd: usd, down_payment_percent: percent, loan_amount_usd: usd,
      interest_rate_percent: percent, term_years: z.number(), monthly_total_usd: usd, principal_and_interest_usd: usd, mortgage_insurance_usd: usd, cash_at_closing_usd: usd,
      over_stay: z.object({
        paid_usd: usd, interest_usd: usd, mortgage_insurance_usd: usd, equity_usd: z.number().describe('Home value less what is still owed'),
        net_cost_usd: z.number().describe('Everything paid, less the equity left. The fairest single number for comparing. Costs of selling are not included'),
      }).describe('Totals at the end of years_in_home'),
      versus_first: z.object({
        monthly_usd: usd, cash_at_closing_usd: usd, net_cost_usd: usd,
        cheaper_during: z.array(z.object({ from_month: z.number(), to_month: z.number().describe('Last month it is cheaper').nullable().describe('null = still cheaper after 30 years') }))
          .describe('Months after closing in which its total cost is lower than the first scenario\'s. 0 is closing day. Empty = never within 30 years. A lead that ends means it is only the better choice for a shorter stay'),
      }).nullable().describe('Difference from the first scenario; negative means less'),
    })),
    best: z.object({ lowest_monthly: z.string(), least_cash_at_closing: z.string(), lowest_net_cost: z.string() }).nullable().describe('Labels of the winners, among scenarios that work'),
    ...footer,
  }),
  live: true,
  async run(input) {
    const { scenarios, years_in_home: years = 7, home_growth_percent: growth = 0, savings_return_percent: earns = 0, ...shared } = input
    if (new Set(scenarios.map((o) => o.label)).size < scenarios.length) throw new Fixable('Give every scenario its own label.')
    const used: { a: Assumption; labels: string[] }[] = []
    const notes = new Set<string>()
    /** Notes about one home and one loan, with the scenarios they are for. */
    const cautions = new Map<string, string[]>()
    const priced = []
    for (const { label, points_percent: points = 0, extra_monthly_payment_usd: extra = 0, ...own } of scenarios) {
      const p = merge(shared, own)
      const price = p.home_price_usd
      const fail = (text: string) => { throw new Fixable(`${label}: ${text}`) }
      if (price === undefined) throw new Fixable(`${label}: send home_price_usd, either here or for all scenarios.`)
      if (points > 0 && p.interest_rate_percent === undefined) fail('send interest_rate_percent with points_percent: the rate those points buy.')
      const c = await understand(p).catch((e) => (e instanceof Fixable ? fail(e.message) : Promise.reject(e)))
      c.scenario.pointsPercent = points
      const found = assess(c, p, price)
      const { inCash } = found
      const best = inCash ?? found.answer.best
      const at = best?.position ?? null
      if (at) assumeCosts(c, p, price, at.monthly, at.cash.closing - (at.loan * points) / 100, at.loan > 0)
      for (const a of c.assumptions) {
        const same = used.find((u) => u.a.field === a.field && u.a.value === a.value && u.a.source === a.source)
        if (same) same.labels.push(label)
        else used.push({ a, labels: [label] })
      }
      c.notes.forEach((n) => notes.add(n))
      if (at?.loan) programNotes(best!.program, at, found.scenario).forEach((n) => notes.add(n))
      if (!inCash || !found.answer.best) homeCautions(found.scenario, found.answer, c.place, c.market.byTerm, found.unknown).forEach((n) => cautions.set(n, [...(cautions.get(n) ?? []), label]))
      const problem = [inCash && (found.unknown.income ? 'Paying cash works, whatever the income.' : 'Paying cash works, but no loan does.'), ...found.problems].filter(Boolean).join(' ') || null
      const held = at && holdings(scheduleOf(at, found.scenario.termYears, { home: growth / 100, tax: 0, insurance: 0, hoa: 0 }, extra), at.cash.toClose, 360, earns / 100)
      priced.push({ label, where: c.area.label, price, best, at, held, problem, fits: found.fits, inCash: inCash !== null, closing: at ? enough(at.cash.toClose) : 0, term: found.scenario.termYears, extra })
    }
    const assumptions: Assumption[] = used.map(({ a, labels }) => (labels.length === scenarios.length ? a : { ...a, applies_to: labels }))
    const month = years * 12
    const first = priced[0]
    const rows = priced.map((o, i) => {
      const h: Holding | null = o.held?.[month] ?? null
      const n = (v: number | undefined) => Math.round(v ?? 0)
      const versus = i > 0 && o.held && first.held && o.at && first.at ? {
        monthly_usd: n(o.at.monthly.total + o.extra) - n(first.at.monthly.total + first.extra), cash_at_closing_usd: n(o.closing) - n(first.closing),
        net_cost_usd: n(h!.netCost) - n(first.held[month].netCost), cheaper_during: leads(o.held, first.held).map(({ from, to }) => ({ from_month: from, to_month: to })),
      } : null
      const down = n(o.at?.down)
      return {
        label: o.label, location: o.where, fits: o.fits, only_in_cash: o.inCash, problem: o.problem, loan_program: o.best?.program ?? null, home_price_usd: o.price,
        down_payment_usd: down, down_payment_percent: round((down / o.price) * 100), loan_amount_usd: o.at ? Math.round(o.price) - down : 0,
        interest_rate_percent: o.at && o.at.loan > 0 ? round(o.at.annualRate * 100, 3) : 0, term_years: o.at && o.at.loan > 0 ? o.term : 0,
        monthly_total_usd: n(o.at && o.at.monthly.total + o.extra || 0), principal_and_interest_usd: n(o.at?.monthly.principalAndInterest), mortgage_insurance_usd: n(o.at?.monthly.mortgageInsurance),
        cash_at_closing_usd: n(o.closing),
        over_stay: { paid_usd: n(h?.paid), interest_usd: n(h?.interest), mortgage_insurance_usd: n(h?.mortgageInsurance), equity_usd: n(h?.equity), net_cost_usd: n(h?.netCost) },
        versus_first: versus,
      }
    })
    if (input.home_growth_percent === undefined) assumptions.push({ field: 'home_growth_percent', value: 0, source: 'Default: no forecast' })
    if (input.savings_return_percent === undefined) assumptions.push({ field: 'savings_return_percent', value: 0, source: 'Default' })
    if (input.years_in_home === undefined) assumptions.push({ field: 'years_in_home', value: years, source: 'Default' })
    const inCash = priced.map((o) => o.inCash)
    // Paying cash is a way to buy it too.
    const working = rows.filter((r, i) => r.loan_program && (r.fits !== false || inCash[i]))
    const least = (pick: (r: (typeof rows)[number]) => number) => working.reduce((a, b) => (pick(b) < pick(a) ? b : a)).label
    const data = {
      years_in_home: years, scenarios: rows,
      best: working.length ? { lowest_monthly: least((r) => r.monthly_total_usd), least_cash_at_closing: least((r) => r.cash_at_closing_usd), lowest_net_cost: least((r) => r.over_stay.net_cost_usd) } : null,
      assumptions, notes: [...notes, ...[...cautions].map(([n, labels]) => (labels.length === scenarios.length ? n : `${listed(labels)}: ${n}`))],
    }
    const signed = (n: number) => `${money(Math.abs(n))} ${n < 0 ? 'less' : 'more'}`
    const text = [
      `Compared over ${years === 1 ? '1 year' : `${years} years`}:`,
      ...rows.map((r, i) => r.loan_program === null ? `- ${r.label}: not possible. ${r.problem}`
        : `- ${r.label} (${money(r.home_price_usd)}, ${r.location}): ${money(r.monthly_total_usd)} a month ${r.term_years ? `with ${aLoan(r.loan_program)} at ${r.interest_rate_percent}% for ${r.term_years} years` : 'without a loan'}, ${money(r.cash_at_closing_usd)} at closing (${r.down_payment_percent}% down). Net cost ${money(r.over_stay.net_cost_usd)}, with ${money(r.over_stay.interest_usd)} of interest and ${money(r.over_stay.equity_usd)} of equity left.`
          + `${inCash[i] ? ` ${r.problem}` : r.fits === null ? '' : r.fits ? ' Fits.' : ` Does not fit: ${r.problem}`}`
          + `${r.versus_first ? ` Against ${rows[0].label}: ${signed(r.versus_first.monthly_usd)} a month, ${signed(r.versus_first.net_cost_usd)} in all, ${ahead(r.versus_first.cheaper_during.map((l) => ({ from: l.from_month, to: l.to_month })))}.` : ''}`),
      data.best ? `Lowest monthly: ${data.best.lowest_monthly}. Least cash at closing: ${data.best.least_cash_at_closing}. Lowest net cost: ${data.best.lowest_net_cost}.` : 'None of these work.',
      words.assumed(assumptions),
      ...data.notes.map((x) => `Note: ${x}`),
      `${WORKED_OUT} Not loan offers.`,
    ]
    return { text, data }
  },
})
