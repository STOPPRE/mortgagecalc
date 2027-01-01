import { NextResponse } from 'next/server'
import { checkNumber, parseMoney, parsePercent, priceOut, solveMaxPrice, type RangeField, type SolveSpec } from '@/engine'

/**
 * The calculator's first address, kept for anything that still calls it: same fields in, same fields out.
 * The caller supplies every rate, so mortgage insurance, closing costs and loan limits are left out, as
 * they always were here. /api/mcp gives the full answer.
 */

/** Old field name -> how to read it, and which rule it must meet. */
const FIELDS = {
  annualIncome: ['money', 'annualIncome'], assets: ['money', 'cash'], monthlyDebts: ['money', 'monthlyDebts'],
  maxLTV: ['percent', null], propertyTaxRate: ['percent', 'propertyTaxPercent'], insuranceRate: ['percent', null],
  maxDTI: ['percent', 'debtLimitPercent'], interestRate: ['percent', 'ratePercent'], requiredReserves: ['money', 'reserveMonths'],
} as const satisfies Record<string, readonly ['money' | 'percent', RangeField | null]>
type Field = keyof typeof FIELDS

function read(body: Record<string, unknown>): Record<Field, number> | { error: string } {
  const out = {} as Record<Field, number>
  for (const name of Object.keys(FIELDS) as Field[]) {
    const [kind, rule] = FIELDS[name]
    const raw = body[name]
    const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? (kind === 'money' ? parseMoney : parsePercent)(raw) : null
    if (value === null || !Number.isFinite(value)) return { error: 'Please enter valid numbers for all fields' }
    const problem = rule ? checkNumber(rule, value) : value < 0 || value > 100 ? `${name} should be between 0 and 100.` : null
    if (problem) return { error: problem }
    out[name] = value
  }
  return out
}

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    body = null
  }
  if (typeof body !== 'object' || body === null) return NextResponse.json({ error: 'Please enter valid numbers for all fields' }, { status: 400 })
  const q = read(body as Record<string, unknown>)
  if ('error' in q) return NextResponse.json(q, { status: 400 })

  const spec: SolveSpec = {
    monthlyIncome: q.annualIncome / 12, monthlyDebts: q.monthlyDebts, cash: q.assets,
    frontEndLimit: null, backEndLimit: q.maxDTI / 100, reserveMonths: q.requiredReserves,
    taxRate: q.propertyTaxRate / 100, insuranceBase: 0, insuranceRate: q.insuranceRate / 100, hoaMonthly: 0,
    closingFixed: 0, closingRate: 0, termMonths: 360, loanLimit: null,
    tiers: [{ ltvLo: 0, ltvHi: q.maxLTV / 100, annualRate: q.interestRate / 100, miRate: 0, financedFeeRate: 0 }],
  }
  const best = solveMaxPrice(spec)
  const price = Math.floor(best.price + 1e-6)
  const home = price > 0 ? priceOut(spec, price, price * (1 - best.ltv)) : null
  return NextResponse.json({
    purchasePrice: price,
    downPayment: home?.down ?? 0,
    loanAmount: home?.loan ?? 0,
    monthlyPayment: home?.monthly.total ?? 0,
    principalAndInterest: home?.monthly.principalAndInterest ?? 0,
    homeownersInsurance: home?.monthly.homeInsurance ?? 0,
    propertyTax: home?.monthly.propertyTax ?? 0,
    debtToIncomeRatio: home?.backRatio ?? (q.annualIncome > 0 ? q.monthlyDebts / (q.annualIncome / 12) : 0),
    ltvRatio: home?.ltv ?? 0,
    reservedAssets: home?.cash.reserves ?? 0,
    availableDownPayment: home?.down ?? 0,
    interestRate: q.interestRate / 100,
  })
}
