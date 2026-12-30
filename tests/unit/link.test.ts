import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { checkNumber, DEFAULT_SCENARIO, type RangeField, type Scenario } from '@/engine'
import { fromHash, readDown, toHash, unread, type Saved } from '@/lib/link'
import { runs } from './helpers/specs'

const START: Saved = { scenario: DEFAULT_SCENARIO, areaId: null, homePrice: null, extra: 0, rise: 0 }
/** The order in which the page names what it could not read. */
const order = ['yearly income', 'cash', 'interest rate', 'loan type', 'place']
const cents = (max: number) => fc.integer({ min: 0, max: max * 100 }).map((n) => n / 100)
const maybe = <T>(a: fc.Arbitrary<T>) => fc.option(a, { nil: null })
/** Some small numbers are refused as likely slips, such as 0.065 for 6.5%, or $1.20 of insurance a year. */
const allowed = (field: RangeField, max: number) => maybe(cents(max).filter((n) => !checkNumber(field, n)))

/** Anything the page lets a person enter. */
const savedArb: fc.Arbitrary<Saved> = fc.record({
  scenario: fc.record({
    annualIncome: cents(5_000_000), monthlyDebts: cents(50_000), cash: cents(5_000_000),
    creditScore: fc.integer({ min: 300, max: 850 }), firstTimeBuyer: fc.boolean(),
    va: fc.constantFrom('none' as const, 'first' as const, 'later' as const, 'exempt' as const), usdaArea: fc.boolean(), floridaResident: fc.boolean(),
    homeType: fc.constantFrom('house' as const, 'townhouse' as const, 'condo' as const),
    debtLimitPercent: fc.integer({ min: 28, max: 50 }), reserveMonths: fc.integer({ min: 0, max: 24 }),
    termYears: fc.constantFrom(10 as const, 15 as const, 20 as const, 30 as const),
    program: fc.constantFrom('best' as const, 'conventional' as const, 'fha' as const, 'va' as const, 'usda' as const, 'jumbo' as const, 'cash' as const),
    down: fc.oneof(
      fc.constant({ kind: 'best' as const }),
      cents(100).map((value) => ({ kind: 'percent' as const, value })),
      fc.oneof(cents(100), cents(5_000_000)).map((value) => ({ kind: 'dollars' as const, value })),
    ),
    ratePercent: allowed('ratePercent', 15), propertyTaxPercent: allowed('propertyTaxPercent', 5), insurancePerYear: allowed('insurancePerYear', 20_000),
    closingPercent: allowed('closingPercent', 10), pointsPercent: fc.constant(0), hoaPerMonth: cents(2_000),
  }) as fc.Arbitrary<Scenario>,
  areaId: fc.constantFrom(null, 'travis-county-tx', '78704', 'san-francisco-ca'),
  homePrice: maybe(fc.integer({ min: 1_000, max: 5_000_000 })),
  extra: cents(5_000), rise: cents(10),
})

describe('a link to someone’s numbers', () => {
  it('is empty until something is changed', () => {
    expect(toHash(START)).toBe('')
    expect(fromHash('')).toEqual(START)
    expect(toHash({ ...START, areaId: 'us' })).toBe('')
  })
  it('brings every number back exactly', () => {
    fc.assert(fc.property(savedArb, (saved) => {
      expect(fromHash(`#${toHash(saved)}`)).toEqual(saved)
    }), runs(400))
  })
  it('reads the way a person would write it', () => {
    expect(fromHash('#income=140000&cash=90000&debts=0&first=yes&place=denver-co&down=10%25&rate=6.5')).toEqual({
      ...START, areaId: 'denver-co',
      scenario: { ...DEFAULT_SCENARIO, annualIncome: 140_000, cash: 90_000, monthlyDebts: 0, firstTimeBuyer: true, down: { kind: 'percent', value: 10 }, ratePercent: 6.5 },
    })
  })
  it('takes amounts and places as people type them, and says what it could not read', () => {
    const wanted = { ...START, areaId: 'austin-tx', scenario: { ...DEFAULT_SCENARIO, annualIncome: 120_000, cash: 80_000 } }
    for (const hash of ['#income=120,000&cash=80,000&place=austin-tx', '#income=120k&cash=$80,000&place=Austin-TX', '#income=$120000&cash=80 000&place=Austin, TX', '#income=0.12m&cash=80000.00&place= AUSTIN_TX ']) {
      expect(fromHash(hash), hash).toEqual(wanted)
      expect(unread(hash), hash).toEqual([])
    }
    expect(fromHash('#down=10%&rate=6 7/8%&first=YES&loan=FHA').scenario).toMatchObject({ down: { kind: 'percent', value: 10 }, ratePercent: 6.875, firstTimeBuyer: true, program: 'fha' })
    expect(unread('#income=1e5&cash=lots&place=!&loan=balloon&rate=99&debts=300')).toEqual(['cash', 'yearly income', 'interest rate', 'loan type', 'place'].sort((a, b) => order.indexOf(a) - order.indexOf(b)))
    expect(unread('#income=&unheard=of')).toEqual([])
    // "So the page uses its own", it said about the income, and that had been typed by then.
    expect(unread('#income=abc&cash=lots', 'income=90000&place=austin-tx')).toEqual(['cash'])
    expect(unread('')).toEqual([])
  })
  it('has nothing unread in a link the page made itself', () => {
    fc.assert(fc.property(savedArb, (saved) => { expect(unread(`#${toHash(saved)}`)).toEqual([]) }), runs(200))
  })
  it('survives anything, and never lets an impossible number through', () => {
    const keys = ['income', 'debts', 'cash', 'score', 'limit', 'reserve', 'rate', 'tax', 'insurance', 'closing', 'hoa', 'first', 'va', 'rural', 'home', 'term', 'loan', 'down', 'place', 'price', 'extra', 'rise']
    const junk = fc.oneof(fc.string(), fc.constantFrom('-1', '1e9', 'NaN', 'Infinity', '99999999999999', '0x10', '', ' 5', '%', '<script>', '../../etc', 'constructor', '__proto__'))
    fc.assert(fc.property(fc.array(fc.tuple(fc.constantFrom(...keys), junk), { maxLength: 12 }), (pairs) => {
      const { scenario: s, areaId, homePrice, extra, rise } = fromHash(new URLSearchParams(pairs).toString())
      for (const field of ['annualIncome', 'monthlyDebts', 'cash', 'creditScore', 'debtLimitPercent', 'reserveMonths', 'hoaPerMonth'] as const) expect(checkNumber(field, s[field])).toBeNull()
      for (const field of ['ratePercent', 'propertyTaxPercent', 'insurancePerYear', 'closingPercent'] as const) if (s[field] !== null) expect(checkNumber(field, s[field]!)).toBeNull()
      expect([10, 15, 20, 30]).toContain(s.termYears)
      if (areaId !== null) expect(areaId).toMatch(/^[a-z0-9-]+$/)
      if (homePrice !== null) expect(checkNumber('homePrice', homePrice)).toBeNull()
      expect(checkNumber('extraMonthly', extra) ?? checkNumber('yearlyRise', rise)).toBeNull()
    }), runs(400))
    expect(() => fromHash('#income=%E0%A4%A')).not.toThrow()
  })
})

describe('a down payment as typed', () => {
  it.each([
    ['10%', { kind: 'percent', value: 10 }], ['10', { kind: 'percent', value: 10 }], ['3.5', { kind: 'percent', value: 3.5 }], ['100', { kind: 'percent', value: 100 }],
    ['$45,000', { kind: 'dollars', value: 45_000 }], ['45000', { kind: 'dollars', value: 45_000 }], ['45k', { kind: 'dollars', value: 45_000 }], ['$50', { kind: 'dollars', value: 50 }],
    ['101', { kind: 'dollars', value: 101 }], ['0', { kind: 'percent', value: 0 }],
    ['3 1/2%', { kind: 'percent', value: 3.5 }], ['3 1/2', { kind: 'percent', value: 3.5 }], ['3.125%', { kind: 'percent', value: 3.125 }], ['0.5%', { kind: 'percent', value: 0.5 }],
    ['0.2M', { kind: 'dollars', value: 200_000 }], ['1,000', { kind: 'dollars', value: 1_000 }], ['40 000', { kind: 'dollars', value: 40_000 }], ['$1,250.50', { kind: 'dollars', value: 1_250.5 }],
  ])('%s', (text, down) => expect(readDown(text)).toEqual(down))
  it.each(['', 'ten', '-5', '150%', '10%%', '$', '1e5', '9999999999999'])('refuses "%s"', (text) => expect(readDown(text)).toBeNull())
  // Each of these used to be read as something nobody typed: 35%, 40%, 10%, $123.
  it.each(['3,5%', '3,5', '40.000', '$40.000', '10-15%', '1,23', '4,5,000', '10,00%', '$10%', '20%k', '3 1/', '100 1/2'])('refuses "%s" instead of guessing', (text) => expect(readDown(text)).toBeNull())
})
