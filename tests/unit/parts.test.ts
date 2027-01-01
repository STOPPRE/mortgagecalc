import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { monthAt } from '@/engine/history'
import { shareWithin, VALUE_EDGES, valueAtShare } from '@/engine/homes'
import { annualInsurance, annualTax, costPieces, pieceAt } from '@/engine/place'
import { currentQuote, daysBetween, parseAporTable } from '@/engine/rates'
import { fhaBands, lenderFee, pmiBands, pricingBands, RULES } from '@/engine/rules'
import { checkNumber, checkScenario } from '@/engine/validate'
import fixedIndex from './fixtures/insurance-index.json'
import fixedRates from './fixtures/rates.json'
import { closingCosts } from './helpers/lender'
import { between } from './helpers/numbers'
import { buyer, placeArb } from './helpers/people'
import { runs } from './helpers/specs'

describe('weekly rate table', () => {
  const row = (date: string, r: number[]) => {
    const cells = Array(51).fill('7.000')
    cells[0] = date
    ;[10, 15, 20, 30].forEach((t, i) => (cells[t] = r[i].toFixed(3)))
    return cells.join('|')
  }
  const text = ['Rate Set Date|1|2', row('12/14/2026', [6.8, 6.6, 6.9, 7.15]), row('12/21/2026', [6.84, 6.67, 6.9, 7.2]), 'garbage', row('12/28/2026', [6.9, 6.7, 7, 7.25])].join('\r\n')

  it('reads every good row and skips the rest', () => {
    const table = parseAporTable(text)
    expect(table.map((q) => q.weekOf)).toEqual(['2026-12-14', '2026-12-21', '2026-12-28'])
    expect(table[1].byTerm).toEqual({ 10: 0.0684, 15: 0.0667, 20: 0.069, 30: 0.072 })
  })
  it("does not use next week's rate early", () => {
    const table = parseAporTable(text)
    expect(currentQuote(table, '2026-12-27')!.weekOf).toBe('2026-12-21')
    expect(currentQuote(table, '2026-12-28')!.weekOf).toBe('2026-12-28')
    expect(currentQuote(table, '2020-01-01')).toBeNull()
  })
  it('refuses rows with impossible rates', () => {
    expect(parseAporTable(row('12/21/2026', [6.8, 0, 6.9, 7.2]))).toEqual([])
    expect(parseAporTable(row('12/21/2026', [6.8, 6.6, 6.9, 72]))).toEqual([])
  })
  it('counts days and months', () => {
    expect(daysBetween('2026-12-21', '2027-01-04')).toBe(14)
    expect(monthAt('1986-01', 372)).toBe('2017-01')
  })
  it('ships a complete, plausible history, this week’s rates and an insurance index', () => {
    // The real files. What a test imports gets the copies in fixtures/, which stay as they are. The chat view and the local server are built from the real ones.
    const [rates, index] = ['rates', 'insurance-index'].map((name) => JSON.parse(readFileSync(`data/${name}.json`, 'utf8')))
    const plausible = (p: number) => p > 2 && p < 15
    expect(rates.history.percent.every(plausible)).toBe(true)
    expect(Object.keys(rates.latest.percent)).toEqual(['10', '15', '20', '30'])
    expect(Object.values<number>(rates.latest.percent).every(plausible)).toBe(true)
    expect(index.latest).toEqual({ month: expect.stringMatching(/^20\d\d-(0[1-9]|1[0-2])$/), value: expect.any(Number), retrieved: expect.stringMatching(/^20\d\d-\d\d-\d\d$/) })
    // The server judges a fresh one the same way.
    expect(index.latest.value / index.base.value).toBeGreaterThan(0.7)
    expect(index.latest.value / index.base.value).toBeLessThan(1.8)
    // A refresh changes nothing else in the index. `base` goes with the premiums, and the Bureau of Labor Statistics asks for its notice word by word.
    expect({ ...index, latest: null }).toEqual({ ...fixedIndex, latest: null })
    // Months that were over then stay as they were, apart from small corrections.
    const past = fixedRates.history.percent.slice(0, -1)
    expect(past.filter((p, k) => !(Math.abs(rates.history.percent[k] - p) < 0.05))).toEqual([])
    const last = monthAt(rates.history.start, rates.history.percent.length - 1)
    expect(rates.latest.weekOf.startsWith(last)).toBe(true)
    // The switch between sources is not a visible jump.
    const i = rates.history.switchIndex
    expect(Math.abs(rates.history.percent[i] - rates.history.percent[i - 1])).toBeLessThan(0.4)
  })
})

describe('lending rules, spot-checked against their sources', () => {
  it('private mortgage insurance follows the risk in the federal capital rule', () => {
    expect(pmiBands(760, 30, false).map((b) => Number((b.rate * 100).toFixed(6)))).toEqual([0.08, 0.14, 0.21, 0.29])
    // Table 2 of the rule, with 95% of the price borrowed: 69 for a score of 740, 94 for 700 and 151 for 620.
    const at = (score: number, over45 = false, term = 30) => pmiBands(score, term, over45)[2].rate
    expect(at(700) / at(740)).toBeCloseTo((94 / 69) ** 1.3, 1)
    expect(at(620) / at(740)).toBeCloseTo((151 / 69) ** 1.3, 1)
    // 2025's loans: debts above 45% of income cost about half as much again, and 15-year loans cost less. 20 years are no cheaper than 30.
    expect(at(700, true) / at(700)).toBeCloseTo(0.458 / 0.313, 1)
    expect(at(700, false, 15)).toBeCloseTo(at(700) * 0.73, 10)
    expect(at(700, false, 20)).toBe(at(700))
  })
  it('the agencies’ fees become rate shifts around the benchmark borrower', () => {
    const at = (score: number, ltv: number, term = 30, high = false, condo = false) => pricingBands(score, term, high, condo).find((b) => ltv <= b.maxLtv)!.rateShift
    // With 20% down the rule's risk is 27 at 760 and 73 at 640, and the fees are 0.625% and 2.25%. The rest lies on that line.
    const shift = (risk: number) => (((risk - 27) * (2.25 - 0.625)) / (73 - 27)) / 5 / 100
    expect(at(760, 0.8)).toBe(0)
    expect(at(740, 0.8)).toBeCloseTo(shift(33), 5)
    expect(at(620, 0.7)).toBeCloseTo(shift(39), 5)
    // Insurance leaves the agencies 41.2% of the risk with 5% down (table 8).
    expect(at(640, 0.95)).toBeCloseTo(shift(133 * 0.412), 5)
    // No fee is below zero.
    expect(at(780, 0.5)).toBeCloseTo(-0.625 / 500, 12)
    expect(at(620, 0.8, 15)).toBe(0)
    expect(at(760, 0.8, 30, true)).toBeCloseTo(0.002, 12)
    expect(at(760, 0.8, 30, false, true)).toBeCloseTo(0.0015, 12)
  })
  it('FHA annual premiums', () => {
    expect(fhaBands(30, false).map((b) => [b.maxLtv, b.rate, b.months])).toEqual([[0.9, 0.005, 132], [0.95, 0.005, null], [1, 0.0055, null]])
    expect(fhaBands(15, true).map((b) => b.rate)).toEqual([0.0015, 0.004, 0.0065])
  })
  it('every table is complete and gets worse with a lower score', () => {
    const { pmi, pricingFees: fees, closing } = RULES
    const rises = (list: number[], least = 0) => list.every((v, i) => i === 0 || v >= list[i - 1] + least)
    for (const table of [pmi.debtRatioUpTo45, pmi.debtRatioOver45]) {
      expect(table).toHaveLength(pmi.ltvCeilings.length)
      for (const row of table) expect(row.length === pmi.scoreFloors.length && rises(row, 0.01)).toBe(true)
      // Insurance also costs more with less down, and with more debts.
      for (const i of pmi.scoreFloors.keys()) expect(rises(table.map((row) => row[i]), 0.01)).toBe(true)
    }
    pmi.debtRatioUpTo45.forEach((row, b) => row.forEach((v, i) => expect(pmi.debtRatioOver45[b][i]).toBeGreaterThan(v)))
    expect(fees.percentOfLoan).toHaveLength(fees.scoreFloors.length)
    for (const i of fees.ltvCeilings.keys()) expect(rises(fees.percentOfLoan.map((row) => row[i]))).toBe(true)
    for (const list of [...fees.percentOfLoan, fees.largeLoan, fees.condo]) expect(list).toHaveLength(fees.ltvCeilings.length)
    // The country, its 50 states and Washington, DC. Then counties with fees of their own, and the rest of their states.
    expect(Object.keys(closing.settlement)).toHaveLength(52)
    const all: Record<string, number[]> = { ...closing.settlement, ...closing.counties, ...closing.elsewhere, ...closing.lender }
    for (const [whose, [dollars, percent]] of Object.entries(all)) expect(dollars > 600 && dollars < 5_000 && percent >= 0 && percent < 0.6, whose).toBe(true)
    expect(Object.keys(closing.lender)).toEqual(['conventional', 'fha', 'va', 'usda'])
  })
  it('is what scripts/data/build-costs.mjs made, digit for digit', () => {
    const { pmi, pricingFees, closing } = RULES
    expect(createHash('sha256').update(JSON.stringify([pmi, pricingFees, closing])).digest('hex')).toBe((RULES as unknown as { costsHash: string }).costsHash)
  })
  it('takes no price list from a company', () => {
    for (const { source } of [RULES.pmi, RULES.pricingFees, RULES.closing]) {
      expect(source).toMatch(/federal records of 20\d\d/)
      expect(source).not.toMatch(/Arch|Freddie Mac’s fee|LodeStar/)
    }
    for (const { source } of [RULES.pmi, RULES.pricingFees]) expect(source).toMatch(/^Our estimate\./)
  })
})

describe('local costs', () => {
  it('straight pieces reproduce the real tax and insurance at every price', () => {
    fc.assert(fc.property(placeArb, between(1_000, 8_000_000), (place, price) => {
      const p = pieceAt(costPieces(place, { taxRate: null, insurance: null, homeType: 'house', closingRate: null, floridaResident: false }), price)
      expect(p.taxBase + p.taxRate * price).toBeCloseTo(annualTax(place, price), 4)
      expect(p.insuranceBase + p.insuranceRate * price).toBeCloseTo(annualInsurance(place, price), 4)
      expect(p.closingFixed + p.closingRate * price).toBeCloseTo(closingCosts(place, buyer(), price, 0), 4)
      // With a loan too small to be taxed, there is only what the lender charges for any loan, and the account for tax and insurance.
      const { fixed, share } = lenderFee('conventional')
      expect(p.closingFixed + fixed + p.escrowFixed + (p.closingRate + p.escrowRate) * price).toBeCloseTo(closingCosts(place, buyer(), price, 1e-6), 4)
      // And with one of $50,000, what grows with it.
      const taxed = 50_000 * ((place.closing.loan ?? 0) + (place.closing.loanStep && place.closing.loanStep.from <= 50_000 ? place.closing.loanStep.rate : 0))
      expect(50_000 * (p.perLoan + share) + taxed).toBeCloseTo(closingCosts(place, buyer(), price, 50_000) - closingCosts(place, buyer(), price, 1e-6), 4)
      expect(p.mortgageTax).toBe(place.closing.loan ?? 0)
    }), runs(3_000))
  })
})

describe('home values', () => {
  const travis = [1978, 876, 350, 641, 653, 770, 412, 1570, 1079, 1442, 731, 1130, 734, 2952, 1178, 2657, 2216, 12322, 13196, 45795, 52608, 73948, 39043, 25425, 8755, 11704]
  it('finds the published median inside its bracket', () => {
    expect(VALUE_EDGES).toHaveLength(26)
    // Census publishes $523,000 for this county.
    expect(valueAtShare(travis, 0.5)).toBeGreaterThan(500_000)
    expect(valueAtShare(travis, 0.5)).toBeLessThan(560_000)
  })
  it('share and value undo each other, and follow the price index', () => {
    fc.assert(fc.property(between(0.01, 0.95), between(0.8, 1.5), (q, index) => {
      expect(shareWithin(travis, valueAtShare(travis, q, index), index)).toBeCloseTo(q, 6)
    }), runs(500))
  })
  it('handles the ends and empty counties', () => {
    expect(shareWithin(travis, 0)).toBe(0)
    expect(shareWithin(travis, 9e9)).toBe(1)
    expect(shareWithin([], 300_000)).toBe(0)
  })
})

describe('input checks', () => {
  it('accepts a normal buyer', () => expect(checkScenario(buyer())).toEqual([]))
  it('catches fractions typed as percents', () => {
    expect(checkNumber('ratePercent', 0.065)).toBe('Interest rate is in percent. For 6.5%, enter 6.5, not 0.065.')
    expect(checkNumber('downPercent', 0.2)).toMatch(/enter 20/)
    expect(checkNumber('propertyTaxPercent', 0.0147)).toMatch(/enter 1.47/)
    // Real low values still pass: 0% loans exist, and some counties tax under 0.3%.
    expect(checkNumber('ratePercent', 0)).toBeNull()
    expect(checkNumber('propertyTaxPercent', 0.28)).toBeNull()
  })
  it('catches a yearly bill typed as a percent', () => {
    for (const slip of [0.35, 1.2, 24.99]) expect(checkNumber('insurancePerYear', slip)).toBe('Home insurance is for a whole year, in dollars. Enter at least $25, or 0 for none.')
    for (const bill of [0, 25, 1_800]) expect(checkNumber('insurancePerYear', bill)).toBeNull()
  })
  it('names the field and the allowed range', () => {
    expect(checkScenario(buyer({ creditScore: 900, monthlyDebts: -5 }))).toEqual([
      { field: 'monthlyDebts', message: 'Monthly debts should be between $0 and $1,000,000.' },
      { field: 'creditScore', message: 'Credit score should be between 300 and 850.' },
    ])
    expect(checkScenario(buyer({ cash: NaN }))[0].message).toBe('Cash needs a number.')
  })
})

describe('engine boundaries', () => {
  it('stays free of the network, the clock and randomness', () => {
    for (const f of ['solver', 'scenario', 'programs', 'place', 'levers', 'explain', 'roof', 'home', 'amortization', 'history', 'homes']) {
      expect(readFileSync(`engine/${f}.ts`, 'utf8'), f).not.toMatch(/\bfetch\(|Date\.now|new Date\(\)|Math\.random|process\.env/)
    }
  })
})
