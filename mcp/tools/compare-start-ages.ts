import * as z from 'zod'
import { compareStart, describeStart, START_LIMITS as LIMITS, startRows, type StartModel } from '@/engine/start'
import { Fixable, round } from '../context'
import { smallPercent } from '../inputs'
import { cutShort, money, shortFooter, words } from '../outputs'
import { calculator } from '../tool'

const age = (about: string) => z.int().min(LIMITS.age.min).max(LIMITS.age.max).describe(about)
const monthly = (about: string) => z.number().min(0).max(LIMITS.money.max).describe(about)
const Saver = z.object({ from_age: z.number(), to_age: z.number(), monthly_amount_usd: z.number(), put_in_usd: z.number(), growth_usd: z.number().describe('Negative for a loss'), final_balance_usd: z.number() })
const saver = ({ from, to, monthly: each, summary: s }: StartModel['early']): z.output<typeof Saver> => ({
  from_age: from, to_age: to, monthly_amount_usd: each, put_in_usd: Math.round(s.contributed), growth_usd: Math.round(s.growth), final_balance_usd: Math.round(s.finalBalance),
})
const COMPARED_AT = 65

export const compareStartAges = calculator({
  name: 'compare_start_ages',
  title: 'Compare starting early or late',
  description: 'Sets someone who invests every month from an early age and then stops beside someone who starts later and keeps going, and says who ends with more. '
    + 'It also gives the monthly amount the late one needs to end level, and what someone who never stops ends with for each five years of waiting. '
    + 'Use it for "is it too late to start investing at 40", "what does waiting ten years cost me" and "can I stop contributing at 35". '
    + 'For one plan, or two plans over the same years, use project_growth.',
  input: z.strictObject({
    early_start_age: age('When the early saver starts'),
    early_stop_age: age('When the early saver stops adding money. What is there stays invested. To never stop, send the age of compare_at_age'),
    late_start_age: age('When the late saver starts. They keep going until compare_at_age'),
    compare_at_age: age(`When the two are compared. Default ${COMPARED_AT}`).optional(),
    monthly_amount_usd: monthly('What the early saver adds at the end of every month, and the late one too unless late_monthly_amount_usd is sent'),
    late_monthly_amount_usd: monthly('What the late saver adds every month. Default: the same').optional(),
    annual_return_percent: smallPercent(LIMITS.rate.min, LIMITS.rate.max, 'Yearly return for both, 7 for 7%. Applied monthly. Nobody can know it: say which one you picked'),
    inflation_percent: smallPercent(LIMITS.inflation.min, LIMITS.inflation.max, 'Yearly inflation, 3 for 3%. Turns every figure into dollars of the day the early saver starts. Default 0: future dollars').optional(),
    every_year: z.boolean().optional().describe('True for a row per year instead of milestones only'),
  }),
  output: z.object({
    compared_at_age: z.number(),
    dollars: z.enum(['future', 'early_start']).describe('"early_start" when every figure is in dollars of the day the early saver starts'),
    early: Saver, late: Saver,
    ahead: z.enum(['early', 'late', 'level']), ahead_by_usd: z.number(),
    late_passes_early_at_age: z.number().describe('Age').nullable().describe('null if the late saver never passes the early one'),
    late_monthly_to_end_level_usd: z.number().describe('What the late saver would have to add every month to end with as much as the early one'),
    never_stopping: z.array(z.object({ start_age: z.number(), put_in_usd: z.number(), final_balance_usd: z.number() }))
      .describe('What monthly_amount_usd becomes for someone who starts at this age and never stops'),
    ages: z.array(z.object({ age: z.number(), early_balance_usd: z.number(), late_balance_usd: z.number() })),
    ...shortFooter,
  }),
  live: false,
  async run(i) {
    const { early_start_age: from, early_stop_age: stop, late_start_age: lateFrom, compare_at_age: end = COMPARED_AT, monthly_amount_usd: each, inflation_percent: inflationPct = 0 } = i
    const wrong = stop <= from ? 'early_stop_age has to be over early_start_age.'
      : lateFrom <= from ? 'late_start_age has to be over early_start_age.'
        : end <= lateFrom ? `compare_at_age (${end}) has to be over late_start_age.`
          : end < stop ? `compare_at_age (${end}) has to be early_stop_age or later.` : null
    if (wrong) throw new Fixable(wrong)
    const model = compareStart({
      early: { from, stop, monthly: each }, late: { from: lateFrom, monthly: i.late_monthly_amount_usd ?? each }, end, ratePct: i.annual_return_percent, inflationPct,
    })
    if (!model.hasMoney) throw new Fixable('Send a monthly_amount_usd above 0. Without any money there is nothing to compare.')
    const assumptions = [
      ...(i.compare_at_age === undefined ? [{ field: 'compare_at_age', value: end, source: 'Default' }] : []),
      ...(i.late_monthly_amount_usd === undefined ? [{ field: 'late_monthly_amount_usd', value: each, source: 'The same as monthly_amount_usd' }] : []),
      ...(i.inflation_percent === undefined ? [{ field: 'inflation_percent', value: 0, source: 'Default. Every figure is in future dollars' }] : []),
    ]
    const notes = [
      'The return is the same every month here. Real returns go up and down and are not guaranteed. Taxes and fees are not counted.',
      ...(model.real ? ['What was put in is in those dollars too, so it comes to less than the dollars paid.'] : []),
    ]
    const data = {
      compared_at_age: end, dollars: model.real ? 'early_start' as const : 'future' as const,
      early: saver(model.early), late: saver(model.late),
      ahead: model.leader ?? 'level' as const, ahead_by_usd: Math.round(model.gap),
      late_passes_early_at_age: model.passedAt, late_monthly_to_end_level_usd: round(model.toMatch),
      never_stopping: each > 0 ? model.waits.map((w) => ({ start_age: w.from, put_in_usd: Math.round(w.contributed), final_balance_usd: Math.round(w.finalBalance) })) : [],
      ages: cutShort(startRows(model, 'year'), (r) => r.period, i.every_year)
        .map((r) => ({ age: from + r.period, early_balance_usd: Math.round(r.early.balance), late_balance_usd: Math.round(r.late.balance) })),
      assumptions, notes,
    }
    const text = [
      describeStart(model, money),
      each > 0 ? `To end level, Late would have to put in ${data.late_monthly_to_end_level_usd.toLocaleString('en-US', { style: 'currency', currency: 'USD' })} a month.` : '',
      data.never_stopping.length ? `Putting in ${money(each)} a month until ${end} without stopping: ${data.never_stopping.map((w) => `from ${w.start_age}, ${money(w.final_balance_usd)}`).join('; ')}.` : '',
      ...data.ages.map((a) => `Age ${a.age}: Early ${money(a.early_balance_usd)}, Late ${money(a.late_balance_usd)}.`),
      words.assumed(assumptions),
      ...notes.map((n) => `Note: ${n}`),
    ]
    return { text, data }
  },
})
