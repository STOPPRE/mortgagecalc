import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { decider, evaluate, solveMaxPrice } from '@/engine'
import { placeArb, RATES, scenarioArb } from './helpers/people'
import { specArb } from './helpers/specs'

/**
 * The other tests are only as good as the random buyers they try. These once nearly all had $0 in cash and
 * a 0% rate, because of how the numbers were drawn, and every test still passed.
 * So many are drawn that chance hardly moves these shares: with 3,000, one seed in six failed.
 */
describe('the random buyers', () => {
  const shareOf = <T,>(all: T[], is: (one: T) => boolean) => all.filter(is).length / all.length

  it('are held back by every rule, often', () => {
    const all = fc.sample(specArb, 12_000).map((spec) => ({ spec, rule: decider(solveMaxPrice(spec)) }))
    for (const rule of ['income', 'cash', 'loanLimit'] as const) expect(shareOf(all, (b) => b.rule === rule), rule).toBeGreaterThan(0.08)
    expect(shareOf(all, (b) => b.rule === 'nothing')).toBeLessThan(0.6)
    expect(shareOf(all, (b) => b.spec.cash > 10_000)).toBeGreaterThan(0.5)
    expect(shareOf(all, (b) => b.spec.monthlyDebts > 100)).toBeGreaterThan(0.5)
    expect(shareOf(all, (b) => b.spec.taxRate > 0.004)).toBeGreaterThan(0.5)
    expect(shareOf(all, (b) => b.spec.tiers[0].annualRate > 0.02)).toBeGreaterThan(0.5)
    expect(shareOf(all, (b) => b.spec.tiers.at(-1)!.miRate > 0.001)).toBeGreaterThan(0.4)
  })
  it('try every loan program on a real home', () => {
    const all = fc.sample(fc.tuple(scenarioArb, placeArb), 12_000).map(([s, place]) => ({ s, answer: evaluate(s, place, RATES) }))
    for (const program of ['conventional', 'fha', 'va', 'usda', 'jumbo', 'cash'] as const) {
      expect(shareOf(all, (b) => b.answer.offers.find((o) => o.program === program)!.price > 60_000), program).toBeGreaterThan(0.02)
      if (program !== 'cash') expect(shareOf(all, (b) => b.answer.best?.program === program), `${program} is best`).toBeGreaterThan(0.001)
    }
    expect(shareOf(all.filter((b) => b.s.program === 'best'), (b) => b.answer.best === null)).toBeLessThan(0.4)
    // Many ask about a loan they can't have, but not most.
    expect(shareOf(all.filter((b) => b.s.program !== 'best'), (b) => b.answer.best === null)).toBeLessThan(0.75)
    expect(shareOf(all, (b) => b.s.monthlyDebts > 100)).toBeGreaterThan(0.3)
  })
})
