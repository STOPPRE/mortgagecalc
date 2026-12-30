import fc from 'fast-check'
import { closingOf } from '@/engine/closing-taxes'
import type { Layer, Place, Step } from '@/engine/place'
import { DEFAULT_SCENARIO, type DownPayment, type Scenario } from '@/engine/scenario'
import { between } from './numbers'

export const RATES = { 10: 0.0684, 15: 0.0667, 20: 0.069, 30: 0.072 }

export const PLACE: Place = {
  id: 'US', name: 'United States', state: null,
  tax: [{ rate: 0.0094, exempt: 0 }], ownerTaxRate: 0.0094,
  insurance: { premium: 2_414, value: 402_900 },
  limits: { baseline: 855_400, conforming: 855_400, fha: 556_010 },
  closing: { settlement: 2_140, settlementRate: 0.0032, transfer: [{ rate: 0.0012, exempt: 0 }] },
}

type Taxes = Pick<Place, 'tax' | 'residentTax'>

/** Taxes on the whole price: New York's, New York City's, and made-up ones low enough for most buyers to meet. Some also end an exemption. */
const stepsArb: fc.Arbitrary<Step[]> = fc.oneof(
  { weight: 5, arbitrary: fc.constant<Step[]>([]) },
  { weight: 1, arbitrary: fc.constantFrom(closingOf({ fips: '36063', state: 'NY' }).steps!, closingOf({ fips: '36061', state: 'NY' }).steps!) },
  {
    weight: 2,
    arbitrary: fc.tuple(fc.integer({ min: 80_000, max: 700_000 }), between(0.001, 0.02), fc.integer({ min: 1_000, max: 400_000 }), between(0, 0.01), fc.constantFrom(0, 0, 2_500, 10_000))
      .map(([from, rate, gap, more, flat]) => [{ from, rate }, { from: from + gap, rate: rate + more, ...(flat ? { flat } : {}) }]),
  },
)

const transferArb: fc.Arbitrary<Layer[]> = fc.oneof(
  between(0, 0.022).map((rate) => [{ rate, exempt: 0 }]),
  // Vermont charges more on the part above $200,000, and some towns only tax the part above an amount.
  fc.constantFrom<Layer[]>([{ rate: 0.005, exempt: 0 }, { rate: 0.0097, exempt: 200_000 }], [{ rate: 0.025, exempt: 400_000 }]),
)

/** Taxes on the mortgage: none, one rate, or New York City's, where a larger loan is taxed more on all of it. Some lines are low enough for most buyers to meet. */
const loanTaxArb: fc.Arbitrary<Pick<Place['closing'], 'loan' | 'loanStep'>> = fc.oneof(
  { weight: 3, arbitrary: fc.constant({}) },
  { weight: 1, arbitrary: between(0.001, 0.02).map((loan) => ({ loan })) },
  {
    weight: 2, arbitrary: fc.tuple(between(0, 0.02), fc.oneof(fc.constant(500_000), fc.integer({ min: 60_000, max: 900_000 })), fc.oneof(fc.constant(0.00125), between(0.0005, 0.01)))
      .map(([loan, from, rate]) => ({ loan, loanStep: { from, rate } })),
  },
)

/** First-time buyers pay part of the tax, up to an income and a price, as in Washington, DC, whose own lines are among these. */
const firstTimeArb = fc.option(fc.record({
  income: fc.oneof(fc.constant(209_340), fc.integer({ min: 30_000, max: 250_000 })),
  part: between(0, 1),
  from: fc.oneof(fc.constant(794_001), fc.integer({ min: 90, max: 900 }).map((n) => n * 1_000 + 1)),
}), { nil: null, freq: 2 })
const relief = ([{ rate, exempt }, ...more]: Layer[], steps: Step[], first: { income: number; part: number; from: number } | null): Pick<Place['closing'], 'firstTime'> =>
  (first && !exempt && !more.length && !steps.length ? { firstTime: { income: first.income, transfer: [{ rate: rate * first.part, exempt }], steps: [{ from: first.from, rate: rate * (1 - first.part) }] } } : {})

/** Places of every kind: plain tax, Florida with its two homestead exemptions, high-cost limits, Alaska-style baselines, New York. */
export const placeArb: fc.Arbitrary<Place> = fc.record({
  taxes: fc.oneof(
    between(0, 0.03).map((rate): Taxes => ({ tax: [{ rate, exempt: 0 }] })),
    fc.tuple(between(0.002, 0.008), between(0.004, 0.015)).map(([school, other]): Taxes => ({
      tax: [{ rate: school, exempt: 25_000 }, { rate: other, exempt: 50_000 }],
      residentTax: [{ rate: school, exempt: 25_000 }, { rate: other, exempt: 250_000 }],
    })),
  ),
  premium: between(600, 9_000),
  value: between(90_000, 1_600_000),
  limits: fc.constantFrom(
    { baseline: 855_400, conforming: 855_400, fha: 556_010 },
    { baseline: 855_400, conforming: 1_283_100, fha: 1_283_100 },
    { baseline: 855_400, conforming: 977_500, fha: 977_500 },
    { baseline: 855_400, conforming: 855_400, fha: 760_000 },
    { baseline: 1_283_100, conforming: 1_283_100, fha: 1_283_100 },
  ),
  settlement: between(1_500, 6_000),
  settlementRate: between(0, 0.006),
  transfer: transferArb,
  steps: stepsArb,
  loanTax: loanTaxArb,
  firstTime: firstTimeArb,
}).map(({ taxes, premium, value, limits, settlement, settlementRate, transfer, steps, loanTax, firstTime }) => ({
  id: 'test', name: 'Test County', state: 'TX', ...taxes, ownerTaxRate: 0.01, insurance: { premium, value }, limits,
  closing: { settlement, settlementRate, transfer, ...(steps.length ? { steps } : {}), ...loanTax, ...relief(transfer, steps, firstTime) },
}))

/** A down payment as people type one. */
export const typedDown: fc.Arbitrary<DownPayment> = fc.oneof(
  fc.oneof(fc.constantFrom(0, 3, 3.5, 5, 10, 15, 20, 25, 50, 100), fc.integer({ min: 0, max: 10_000 }).map((n) => n / 100))
    .map((value) => ({ kind: 'percent' as const, value })),
  fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 60_000 }), fc.integer({ min: 1, max: 1_500_000 })).map((value) => ({ kind: 'dollars' as const, value })),
)

/** An optional percent, to three decimals: what a person could actually type. */
const maybe = (min: number, max: number) => fc.option(fc.integer({ min: min * 1000, max: max * 1000 }).map((n) => n / 1000), { nil: null, freq: 5 })

/** Every kind of buyer, from broke to very rich. Every third one asks about one kind of loan, whether they can have it or not. */
export const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  annualIncome: fc.oneof(between(0, 60_000), between(60_000, 250_000), between(250_000, 1_500_000)),
  monthlyDebts: fc.oneof(fc.constant(0), between(0, 3_500)),
  cash: fc.oneof(between(0, 40_000), between(40_000, 300_000), between(300_000, 3_000_000)),
  creditScore: fc.integer({ min: 480, max: 850 }),
  firstTimeBuyer: fc.boolean(),
  va: fc.constantFrom('none' as const, 'none' as const, 'first' as const, 'later' as const, 'exempt' as const),
  usdaArea: fc.boolean(),
  homeType: fc.constantFrom('house' as const, 'townhouse' as const, 'condo' as const),
  debtLimitPercent: fc.constantFrom(28, 36, 41, 43, 45, 47, 50),
  reserveMonths: fc.integer({ min: 0, max: 12 }),
  termYears: fc.constantFrom(10 as const, 15 as const, 20 as const, 30 as const, 30 as const),
  program: fc.oneof({ weight: 2, arbitrary: fc.constant('best' as const) }, { weight: 1, arbitrary: fc.constantFrom('conventional' as const, 'fha' as const, 'va' as const, 'usda' as const, 'jumbo' as const, 'cash' as const) }),
  down: fc.oneof({ weight: 3, arbitrary: fc.constant({ kind: 'best' as const }) }, { weight: 1, arbitrary: typedDown }),
  ratePercent: maybe(0.5, 14),
  propertyTaxPercent: maybe(0, 3),
  insurancePerYear: fc.option(fc.integer({ min: 0, max: 12_000 }), { nil: null, freq: 5 }),
  closingPercent: maybe(0, 6),
  pointsPercent: fc.oneof({ weight: 4, arbitrary: fc.constant(0) }, { weight: 1, arbitrary: fc.integer({ min: 1, max: 5_000 }).map((n) => n / 1000) }),
  hoaPerMonth: fc.oneof(fc.constant(0), between(0, 900)),
  floridaResident: fc.boolean(),
})

export const buyer = (change: Partial<Scenario> = {}): Scenario => ({ ...DEFAULT_SCENARIO, ...change })
