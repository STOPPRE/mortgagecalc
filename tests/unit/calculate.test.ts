import { describe, expect, it } from 'vitest'
import { POST } from '@/app/api/calculate/route'

/** The original endpoint: what callers may still send, and the defects it used to have. */

const OLD_FORM = { annualIncome: '120,000', assets: '80,000', monthlyDebts: '500', maxLTV: '95', propertyTaxRate: '1.8', insuranceRate: '0.5', maxDTI: '36', interestRate: '6.5', requiredReserves: '6' }
const call = async (body: unknown) => {
  const r = await POST(new Request('http://test.local/api/calculate', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }))
  return { status: r.status, ...(await r.json()) }
}
/** The payment by the textbook formula, written out here on purpose. */
const payment = (loan: number, percent: number) => {
  const r = percent / 1200
  return r === 0 ? loan / 360 : (loan * r) / (1 - (1 + r) ** -360)
}

describe('/api/calculate', () => {
  it('answers the old form with the old fields, and the parts add up', async () => {
    const a = await call(OLD_FORM)
    expect(a.status).toBe(200)
    expect(Object.keys(a).sort()).toEqual(['availableDownPayment', 'debtToIncomeRatio', 'downPayment', 'homeownersInsurance', 'interestRate', 'loanAmount', 'ltvRatio', 'monthlyPayment', 'principalAndInterest', 'propertyTax', 'purchasePrice', 'reservedAssets', 'status'])
    expect(a.principalAndInterest).toBeCloseTo(payment(a.loanAmount, 6.5), 2)
    expect(a.propertyTax).toBeCloseTo((a.purchasePrice * 0.018) / 12, 2)
    expect(a.principalAndInterest + a.propertyTax + a.homeownersInsurance).toBeCloseTo(a.monthlyPayment, 6)
    expect(a.downPayment + a.loanAmount).toBeCloseTo(a.purchasePrice, 6)
    // 36% of $10,000 a month, less $500 of debts, is all used; so is every dollar of the $80,000.
    expect(a.monthlyPayment).toBeCloseTo(3_100, 1)
    expect(a.downPayment + a.reservedAssets).toBeCloseTo(80_000, 0)
    expect(a.interestRate).toBe(0.065)
  })

  it('puts extra cash to work, which it used to ignore', async () => {
    const some = await call({ ...OLD_FORM, assets: 80_000 })
    const more = await call({ ...OLD_FORM, assets: 500_000 })
    expect(some.purchasePrice).toBeGreaterThan(391_349)
    expect(more.purchasePrice).toBeGreaterThan(some.purchasePrice + 200_000)
  })

  it('has no $10 million ceiling', async () => {
    expect((await call({ ...OLD_FORM, annualIncome: 9_000_000, assets: 9_000_000 })).purchasePrice).toBeGreaterThan(12_000_000)
  })

  it('reads amounts the way people write them, and a 0% rate', async () => {
    expect((await call({ ...OLD_FORM, annualIncome: '$120k' })).purchasePrice).toBe((await call(OLD_FORM)).purchasePrice)
    const free = await call({ ...OLD_FORM, interestRate: 0 })
    expect(free.principalAndInterest).toBeCloseTo(free.loanAmount / 360, 2)
  })

  it('says no home fits, without failing', async () => {
    expect(await call({ ...OLD_FORM, monthlyDebts: 4_000 })).toMatchObject({ status: 200, purchasePrice: 0, monthlyPayment: 0, debtToIncomeRatio: 0.4 })
  })

  it.each([
    ['not JSON', '{oops'], ['null', 'null'], ['an empty box', { ...OLD_FORM, maxDTI: '' }], ['a missing field', { ...OLD_FORM, maxLTV: undefined }],
    ['words', { ...OLD_FORM, assets: 'lots' }], ['negative debts, which used to raise the price', { ...OLD_FORM, monthlyDebts: -500 }],
    ['a rate as a fraction', { ...OLD_FORM, interestRate: 0.065 }], ['more than 100% financing', { ...OLD_FORM, maxLTV: 120 }],
  ])('turns away %s with a reason', async (_, body) => {
    const a = await call(body)
    expect(a.status).toBe(400)
    expect(a.error).toMatch(/\w+.{8}/)
  })
})
