import * as z from 'zod'
import { compareGrowth, describeOutcome, GROWTH_LIMITS as LIMITS } from '@/engine/growth'
import { Fixable, round } from '../context'
import { smallPercent } from '../inputs'
import { cutShort, money, shortFooter, words } from '../outputs'
import { calculator } from '../tool'

const amount = (about: string) => z.number().min(0).max(LIMITS.money.max).describe(about)
const plan = {
  starting_amount_usd: amount('Invested on the first day. Default 0').optional(),
  monthly_contribution_usd: amount('Added at the end of every month. Default 0').optional(),
  annual_return_percent: smallPercent(LIMITS.rate.min, LIMITS.rate.max, 'Yearly return, 7 for 7%. Applied monthly. Nobody can know it: say which one you picked'),
  label: z.string().trim().min(1).max(40).optional().describe('A short name for it in the answer, such as "Index fund"'),
}

export const projectGrowth = calculator({
  name: 'project_growth',
  title: 'Project how savings grow',
  description: 'Works out what savings or investments become at a steady yearly return, from a starting amount, a monthly contribution or both, and how much of it is growth. '
    + 'Send compare_with to set a second plan beside it, with another return or other amounts. '
    + 'Use it for "what will $500 a month become in 20 years", "how much difference do two points of return make" and "what is that in today\'s dollars". '
    + 'To weigh starting early against starting late, use compare_start_ages.',
  input: z.strictObject({
    years: z.int().min(LIMITS.years.min).max(LIMITS.years.max).describe('Whole years to project'),
    ...plan,
    compare_with: z.strictObject({
      ...plan,
      starting_amount_usd: amount('Invested on the first day. Default: the same as the first plan').optional(),
      monthly_contribution_usd: amount('Added at the end of every month. Default: the same as the first plan').optional(),
    }).optional().describe('A second plan to compare with the first'),
    inflation_percent: smallPercent(LIMITS.inflation.min, LIMITS.inflation.max, 'Yearly inflation, 3 for 3%. Turns every figure into today\'s dollars. Default 0: future dollars').optional(),
    every_year: z.boolean().optional().describe('True for a row per year instead of milestones only'),
  }),
  output: z.object({
    dollars: z.enum(['future', 'today']).describe('"today" when inflation was taken out of every figure'),
    plans: z.array(z.object({
      label: z.string(), final_balance_usd: z.number(), put_in_usd: z.number(), growth_usd: z.number().describe('Negative for a loss'),
      growth_percent: z.number().describe('Growth as a percent of what was put in').nullable(),
      years: z.array(z.object({ year: z.number(), balance_usd: z.number(), put_in_usd: z.number() })).describe('At the end of each year, all put in so far'),
    })),
    difference: z.object({ ahead: z.string().describe('Label of the plan that ends with more').nullable().describe('null when they end level'), by_usd: z.number() }).nullable().describe('null for a single plan'),
    ...shortFooter,
  }),
  live: false,
  async run(i) {
    const { starting_amount_usd: start = 0, monthly_contribution_usd: monthly = 0, compare_with: other, inflation_percent: inflationPct = 0 } = i
    const first = { name: i.label ?? (other ? 'Plan 1' : 'This plan'), start, monthly, ratePct: i.annual_return_percent }
    const second = other && {
      name: other.label ?? 'Plan 2', start: other.starting_amount_usd ?? start, monthly: other.monthly_contribution_usd ?? monthly, ratePct: other.annual_return_percent,
    }
    if (first.name === second?.name) throw new Fixable('Give each plan its own label.')
    // The engine always sets two side by side. A single plan is set beside itself, and only told once.
    const model = compareGrowth({ years: i.years, inflationPct, scenarios: [first, second ?? first] })
    const plans = second ? model.scenarios : model.scenarios.slice(0, 1)
    if (!model.hasMoney) throw new Fixable('Send starting_amount_usd, monthly_contribution_usd or both. Without any money there is nothing to grow.')
    const assumptions = [
      ...(i.starting_amount_usd === undefined ? [{ field: 'starting_amount_usd', value: 0, source: 'Default' }] : []),
      ...(i.monthly_contribution_usd === undefined ? [{ field: 'monthly_contribution_usd', value: 0, source: 'Default' }] : []),
      ...(i.inflation_percent === undefined ? [{ field: 'inflation_percent', value: 0, source: 'Default. Every figure is in future dollars' }] : []),
    ]
    const notes = [
      'The return is the same every month here. Real returns go up and down and are not guaranteed. Taxes and fees are not counted.',
      ...(model.real ? ['What was put in is in today\'s dollars too, so it comes to less than the dollars paid.'] : []),
    ]
    const data = {
      dollars: model.real ? 'today' as const : 'future' as const,
      plans: plans.map(({ name, points, summary: s }) => ({
        label: name, final_balance_usd: Math.round(s.finalBalance), put_in_usd: Math.round(s.contributed), growth_usd: Math.round(s.growth),
        growth_percent: s.roi === null ? null : round(s.roi * 100, 1),
        years: cutShort(points.filter((p) => p.month > 0 && p.month % 12 === 0).map((p) => ({ year: p.month / 12, balance_usd: Math.round(p.balance), put_in_usd: Math.round(p.contributed) })), (r) => r.year, i.every_year),
      })),
      difference: second ? { ahead: model.leader === null ? null : model.scenarios[model.leader].name, by_usd: Math.round(model.gap) } : null,
      assumptions, notes,
    }
    const [one] = data.plans
    const told = `After ${i.years} year${i.years === 1 ? '' : 's'}, ${one.label === 'This plan' ? 'this plan' : one.label} reaches ${money(one.final_balance_usd)}${model.real ? ', in today’s dollars' : ''}.`
    const text = [
      second ? describeOutcome(model, money) : told,
      ...data.plans.map((p, n) => `${p.label} (${plans[n].ratePct}% a year): ${money(p.put_in_usd)} put in, and ${p.growth_usd < 0 ? `a loss of ${money(-p.growth_usd)}` : `${money(p.growth_usd)} of growth`}.`),
      ...one.years.map((y, n) => `Year ${y.year}: ${data.plans.map((p) => `${second ? `${p.label} ` : ''}${money(p.years[n].balance_usd)}`).join(', ')}.`),
      words.assumed(assumptions),
      ...notes.map((n) => `Note: ${n}`),
    ]
    return { text, data }
  },
})
