#!/usr/bin/env node
// Compares the engine with tests/reference/reference.py on random buyers.
//   node scripts/check/against-reference.mjs [cases=400] [seed=1]
// The reference finds each answer by brute force and shares no algebra with the engine.
import { spawn } from 'node:child_process'
import { loadEngine, root } from '../lib/engine.mjs'

const [cases, seed] = [Number(process.argv[2] ?? 400), Number(process.argv[3] ?? 1)]
const { solveMaxPrice } = await loadEngine('engine/solver.ts')

let state = seed
const random = () => {
  state = (state + 0x6d2b79f5) | 0
  let z = Math.imul(state ^ (state >>> 15), 1 | state)
  z = (z + Math.imul(z ^ (z >>> 7), 61 | z)) ^ z
  return ((z ^ (z >>> 14)) >>> 0) / 4294967296
}
const between = (lo, hi) => lo + (hi - lo) * random()
const pick = (list) => list[Math.floor(random() * list.length)]

function buyer() {
  const edges = pick([[0.8, 0.85, 0.9, 0.95, 0.97], [0.9, 0.95, 0.965], [0.8], [0.9, 0.95, 1]])
  const rate = between(0, 0.11)
  const fee = pick([0, 0.0175, 0.01, 0.033])
  let mi = 0
  return {
    monthlyIncome: between(1_500, 60_000), monthlyDebts: between(0, 3_000), cash: between(2_000, pick([60_000, 400_000, 2_000_000])),
    frontEndLimit: random() < 0.4 ? between(0.2, 0.5) : null, backEndLimit: between(0.28, 0.57), reserveMonths: Math.floor(between(0, 13)),
    taxRate: between(0, 0.035), insuranceBase: between(0, 3_000), insuranceRate: between(0, 0.02), hoaMonthly: random() < 0.5 ? 0 : between(0, 900),
    closingFixed: between(0, 8_000), closingRate: between(0, 0.05), termMonths: pick([120, 180, 240, 360]),
    ...(random() < 0.5 ? { closingLoanRate: between(0, 0.06) } : {}),
    ...(random() < 0.5 ? { mortgageTaxRate: between(0, 0.03) } : {}),
    ...(random() < 0.5 ? { loanStep: { from: between(60_000, 900_000), rate: between(0.0005, 0.02) } } : {}),
    loanLimit: random() < 0.5 ? between(100_000, 1_300_000) : null,
    ...(random() < 0.25 ? { priceCap: between(80_000, 1_200_000) } : {}),
    tiers: edges.map((hi, i) => ({
      ltvLo: i ? edges[i - 1] : 0, ltvHi: hi, annualRate: Math.max(0, rate + between(-0.004, 0.004)),
      miRate: i ? (mi += between(0, 0.004)) : 0, financedFeeRate: fee,
    })),
  }
}

const reference = (specs) => new Promise((done, fail) => {
  const child = spawn('python3', ['-I', `${root}tests/reference/reference.py`, '--no-marginals', '--no-certificate'])
  let out = ''
  let err = ''
  child.stdout.on('data', (d) => (out += d))
  child.stderr.on('data', (d) => (err += d))
  child.on('close', (code) => {
    if (code) return fail(new Error(err))
    const parsed = JSON.parse(out)
    done(Array.isArray(parsed) ? parsed : parsed.results ?? [parsed])
  })
  child.stdin.end(JSON.stringify(specs))
})

const specs = Array.from({ length: cases }, buyer)
const LANES = 4
const size = Math.ceil(cases / LANES)
const answers = (await Promise.all(Array.from({ length: LANES }, (_, i) => reference(specs.slice(i * size, (i + 1) * size))))).flat()

let worst = 0
let wrong = 0
let edges = 0
specs.forEach((spec, i) => {
  const { price: mine, ltv, loan, tier } = solveMaxPrice(spec)
  const theirs = answers[i].feasible ? answers[i].price : 0
  const gap = Math.abs(mine - theirs)
  // When a rate drops just past a tier edge, the best price is a limit nobody can reach exactly.
  // The engine stops 0.0001 points of LTV past the edge, and a cent under a loan that is taxed more; the reference creeps closer.
  const atOpenEdge = spec.tiers.some((t) => t.ltvLo > 0 && Math.abs(ltv - t.ltvLo - 1e-6) < 1e-9) ||
    (spec.loanStep && tier && Math.abs(loan - spec.loanStep.from / (1 + tier.financedFeeRate) + 0.01) < 1e-6)
  if (atOpenEdge) edges++
  else worst = Math.max(worst, gap)
  // The engine treats anything under a dollar as no purchase.
  if (gap > Math.max(0.01, theirs * (atOpenEdge ? 5e-6 : 1e-8)) && theirs > 1) {
    wrong++
    if (wrong <= 3) console.log('MISMATCH', { mine, theirs, spec: JSON.stringify(spec) })
  }
})
const bought = answers.filter((a) => a.feasible).length
console.log(`${cases - wrong}/${cases} match (${bought} with a workable purchase). Largest gap: $${worst.toFixed(6)}, or under 0.0005% for the ${edges} just past a tier edge`)
process.exit(wrong ? 1 : 0)
