#!/usr/bin/env node
// Rebuilds three parts of data/lending-rules.json from federal records that anyone may use:
//   pmi          what mortgage insurance costs
//   pricingFees  how score, down payment, condos and large loans move the rate
//   closing      what lenders charge by kind of loan, title and settlement fees by place, and the average tax on buyers
//   node scripts/data/build-costs.mjs [local copy of the loan file]
// The loan file is every home purchase loan that US lenders reported for one year (HMDA), 1.4 GB. It is kept in data/.cache.
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { loadEngine, root } from '../lib/engine.mjs'
import { CACHE, table } from './census.mjs'

/** For another year, change these three. Its loans come out in the spring after it, and FHFA's report with their scores in October. */
const YEAR = 2025
/** That year's loan limit in most counties. Loans above it are the large ones. */
const BASELINE = 806_500
/**
 * Percent of the loans that Fannie Mae and Freddie Mac bought that year, from the lowest score of each group.
 * FHFA, Annual Housing Report 2026, table B3b: https://www.fhfa.gov/document/d/ahr/annual-housing-report-2026
 */
const SCORES = { 0: 0.22, 620: 2.79, 660: 14.69, 720: 16.5, 750: 65.45 }

// ---- The federal capital rule for Fannie Mae and Freddie Mac: https://www.ecfr.gov/current/title-12/section-1240.33 ----

/** Table 2: risk weights in percent. Each row is a lowest score, each column a highest loan-to-value ratio. */
const RISK_LTV = [50, 60, 70, 75, 80, 85, 90, 95, 97]
const RISK = {
  780: [3, 7, 10, 14, 21, 25, 33, 43, 50],
  760: [4, 9, 13, 19, 27, 32, 43, 56, 65],
  740: [5, 11, 16, 23, 33, 40, 54, 69, 80],
  720: [6, 13, 19, 28, 41, 50, 66, 84, 96],
  700: [8, 15, 22, 33, 47, 57, 75, 94, 110],
  680: [9, 18, 26, 38, 55, 67, 88, 109, 125],
  660: [10, 20, 29, 44, 63, 78, 98, 119, 141],
  640: [12, 23, 34, 51, 73, 89, 111, 133, 159],
  620: [14, 27, 39, 58, 84, 102, 127, 151, 178],
  0: [18, 34, 49, 72, 105, 129, 159, 188, 218],
}
/** Table 8: the share of that risk still left with them when insurance covers the usual part of a 30-year loan. */
const LEFT = { 85: 0.867, 90: 0.551, 95: 0.412, 97: 0.322 }

/**
 * Two of their one-time fees, as a report to Congress gives them for 15 to 20% down: 0.625% of the loan at a score of 760 to 779
 * and 2.25% at 640 to 659. We set both at 20% down, the column for loans up to 80%. https://www.everycrsreport.com/reports/IN12151.html
 */
const FEES = [[760, 0.625], [640, 2.25]]
/** FHFA counts 0.25% of the loan, paid once, as 0.05 points of rate. https://www.fhfa.gov/news/fact-sheet/results-of-fannie-mae-and-freddie-mac-guarantee-fee-review */
const POINTS_PER_RATE = 5

/**
 * Premiums rise a little faster than the risk an insurer takes on. This power fits best how far they spread in 2025's loans, when
 * the lowest premiums are put down to the highest scores. It was fitted once, with the scores of newly insured loans that MGIC gives
 * in its annual report for 2025. This script doesn't fit it again.
 */
const POWER = 1.3

// ---- Small tools ----

const sum = (list) => list.reduce((a, b) => a + b, 0)
const mean = (list) => sum(list) / list.length
const round = (n, digits) => Number(n.toFixed(digits))
const need = (ok, what) => { if (!ok) throw new Error(`${what}. Nothing was changed.`) }

/** Least squares: how much of each column adds up closest to y. */
function fit(columns, y) {
  const n = columns.length
  const m = columns.map((a) => [...columns, y].map((b) => { let s = 0; for (let i = 0; i < y.length; i++) s += a[i] * b[i]; return s }))
  for (let i = 0; i < n; i++) {
    const p = m.reduce((best, row, r) => (r >= i && Math.abs(row[i]) > Math.abs(m[best][i]) ? r : best), i)
    ;[m[i], m[p]] = [m[p], m[i]]
    for (let r = 0; r < n; r++) if (r !== i) { const f = m[r][i] / m[i][i]; for (let c = i; c <= n; c++) m[r][c] -= f * m[i][c] }
  }
  return m.map((row, i) => row[n] / row[i])
}

/** Each number less the average of its group, so that only differences within a group count. */
function within(groups, list) {
  const totals = new Map()
  list.forEach((v, i) => { const t = totals.get(groups[i]) ?? [0, 0]; t[0] += v; t[1]++; totals.set(groups[i], t) })
  return list.map((v, i) => v - totals.get(groups[i])[0] / totals.get(groups[i])[1])
}

/** The APR, in percent, of a loan with insurance at `premium` percent a year until 78% of the price is owed. One point is paid up front. */
function apr(rate, ltv, premium, months) {
  const r = rate / 1200
  const payment = r / (1 - (1 + r) ** -months)
  const paid = []
  for (let balance = 1; paid.length < months; balance = balance * (1 + r) - payment) paid.push(payment + (balance * ltv > 78 ? premium / 1200 : 0))
  let [low, high] = [rate, rate + 5]
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2
    let worth = 0
    for (let t = months; t > 0; t--) worth = (worth + paid[t - 1]) / (1 + middle / 1200)
    if (worth > 0.99) low = middle
    else high = middle
  }
  return low
}
/** How far one percent of insurance moves the APR. Worked out once for each half point of either. */
const moves = new Map()
function aprPerPremium(rate, ltv, months) {
  const [r, l] = [Math.round(rate * 2) / 2, Math.round(ltv * 2) / 2]
  const key = `${r} ${l} ${months}`
  if (!moves.has(key)) moves.set(key, (apr(r, l, 0.5, months) - apr(r, l, 0, months)) * 2)
  return moves.get(key)
}

// ---- The loans ----

const file = process.argv[2] ?? `${CACHE}hmda-${YEAR}-purchases.csv`
if (!existsSync(file)) {
  console.log('Downloading 1.4 GB from the CFPB …')
  const answer = await fetch(`https://ffiec.cfpb.gov/v2/data-browser-api/view/nationwide/csv?years=${YEAR}&actions_taken=1&loan_purposes=1`)
  need(answer.ok, `The CFPB answered ${answer.status}`)
  await mkdir(CACHE, { recursive: true })
  await pipeline(Readable.fromWeb(answer.body), createWriteStream(`${file}.part`))
  await rename(`${file}.part`, file)
}

/** Fixed-rate loans that Fannie Mae or Freddie Mac bought, by length in months, in the file's order. */
const bought = { 180: [], 360: [] }
const KINDS = { 1: 'conventional', 2: 'fha', 3: 'va', 4: 'usda' }
/** The program's own fee is counted among the services, as a share of a loan that has it added. The VA's differs too much from one buyer to the next. */
const OWN_FEE = { conventional: 0, fha: 0.0175 / 1.0175, va: NaN, usda: 0.01 }
/** Every purchase by kind of loan: state, county, price, loan, what the lender charged without points, and what was paid for title, settlement and other services. */
const purchases = { conventional: [], fha: [], va: [], usda: [] }

function read(get) {
  const kind = KINDS[get('loan_type')]
  if (!kind || get('lien_status') !== '1' || get('occupancy_type') !== '1' || get('construction_method') !== '1' || get('total_units') !== '1') return
  if (get('business_or_commercial_purpose') === '1' || get('reverse_mortgage') === '1' || get('open-end_line_of_credit') === '1') return
  const [price, loan, costs, charges] = ['property_value', 'loan_amount', 'total_loan_costs', 'origination_charges'].map((c) => Number.parseFloat(get(c)))
  if (!(price >= 50_000 && price <= 5_000_000 && loan >= 30_000 && costs >= charges)) return
  const paid = Number.parseFloat(get('discount_points')) || 0
  purchases[kind].push({
    state: get('state_code'), county: get('county_code'), price, loan, services: costs - charges - OWN_FEE[kind] * loan,
    // Points are part of the lender's charges. Where they are more than all of them, one of the two was reported wrongly.
    lender: paid > charges + 1 ? NaN : charges - paid,
  })
  if (kind !== 'conventional') return

  const list = bought[get('loan_term')]
  if (!list || !['1', '3'].includes(get('purchaser_type')) || Number.parseFloat(get('intro_rate_period')) > 0 || get('interest_only_payment') === '1') return
  const [ltv, rate, spread] = ['loan_to_value_ratio', 'interest_rate', 'rate_spread'].map((c) => Number.parseFloat(get(c)))
  const [points, credits] = ['discount_points', 'lender_credits'].map((c) => ((Number.parseFloat(get(c)) || 0) / loan) * 100)
  const [charged, services] = [(charges / loan) * 100, ((costs - charges) / loan) * 100]
  if (!(rate >= 3.5 && rate <= 9.5 && spread > -2 && spread < 4 && ltv <= 97.01 && loan >= 60_000 && charged < 6 && credits < 4 && services < 4)) return
  // Price and loan are rounded to $10,000. If the ratio is higher than they allow, there is a second loan.
  if (Math.abs((loan / price) * 100 - ltv) > (5_000 / price + (5_000 * loan) / price ** 2) * 100 + 0.6) return
  const debts = get('debt_to_income_ratio')
  list.push({
    lender: get('lei'), county: get('county_code'), tract: get('census_tract'), conforming: get('conforming_loan_limit') === 'C',
    ltv, rate, spread, loan, points, credits, charged, services, small: 10_000 / loan, over45: debts === '50%-60%' || (debts > '45' && debts <= '49'),
  })
}

let header
let rest = ''
for await (const chunk of createReadStream(file, { encoding: 'latin1', highWaterMark: 1 << 22 })) {
  const lines = (rest + chunk).split('\n')
  rest = lines.pop()
  for (const line of lines) {
    const cells = line.split(',')
    if (header) read((name) => cells[header[name]])
    else header = Object.fromEntries(cells.map((name, i) => [name.trim(), i]))
  }
}
const { conventional } = purchases
need(conventional.length > 1_000_000 && bought[360].length > 500_000 && bought[180].length > 10_000, `Only ${conventional.length} loans were readable`)

// ---- Mortgage insurance ----

const BANDS = [85, 90, 95, 97]
const bandOf = (ltv) => BANDS.findIndex((top) => ltv <= top + 0.01)

/** What is left of APR less rate once the lender's charges are out: the week's benchmark, and any mortgage insurance. */
function gaps(loans) {
  const columns = (list) => [list.map(() => 1), ...['charged', 'credits', 'small', 'services'].map((c) => list.map((l) => l[c]))]
  const plain = loans.filter((l) => l.ltv <= 80)
  const [, ...effect] = fit(columns(plain), plain.map((l) => l.spread - l.rate))
  for (const l of loans) l.gap = l.spread - l.rate - effect[0] * l.charged - effect[1] * l.credits - effect[2] * l.small - effect[3] * l.services
  return effect
}
const [aprPerPoint] = gaps(bought[360])
gaps(bought[180])

/**
 * Many lenders report their loans in order of date. There, each insured loan is compared with the twelve uninsured ones around it,
 * from the same lender and the same weeks. What is left is the insurance.
 */
const insured = []
const lenders = Map.groupBy(bought[360], (l) => l.lender)
let inOrder = 0
for (const loans of lenders.values()) {
  const plain = loans.filter((l) => l.ltv <= 80).map((l) => l.gap)
  if (plain.length < 150) continue
  const middle = mean(plain)
  const alike = sum(plain.slice(1).map((g, i) => (g - middle) * (plain[i] - middle))) / sum(plain.map((g) => (g - middle) ** 2))
  if (alike < 0.7) continue
  inOrder++
  let before = 0
  for (const l of loans) {
    if (l.ltv <= 80) { before++; continue }
    const around = plain.slice(Math.max(0, before - 6), before + 6)
    insured.push({ ...l, extra: Math.min(1.6, Math.max(-1, l.gap - mean(around))) })
  }
}
const premiumOf = (list, months = 360) => sum(list.map((l) => l.extra)) / sum(list.map((l) => aprPerPremium(l.rate, l.ltv, months)))
/** Average premium for each band, with debts up to 45% of income and above. */
const premiums = [false, true].map((over45) => BANDS.map((_, b) => premiumOf(insured.filter((l) => l.over45 === over45 && bandOf(l.ltv) === b))))

// 15-year loans are too few for that, so all of them count, against the average of the uninsured ones.
const plain15 = mean(bought[180].filter((l) => l.ltv <= 80).map((l) => l.gap))
const insured15 = bought[180].filter((l) => l.ltv > 80)
const upTo15Years = sum(insured15.map((l) => l.gap - plain15)) / sum(insured15.map((l) => aprPerPremium(l.rate, l.ltv, 180) * premiums[Number(l.over45)][bandOf(l.ltv)]))

/** Insurers' own price lists treat every score from 760 alike. */
const PMI_FLOORS = [760, 740, 720, 700, 680, 660, 640, 620, 0]
/** Loans at each of those scores. FHFA's groups are wider, so each is spread evenly over its points. */
const shares = PMI_FLOORS.map((from, i) => sum(Object.entries(SCORES).map(([low, percent], g, all) => {
  const [a, b] = [Number(low), Number(all[g + 1]?.[0] ?? 850)]
  return (percent * Math.max(0, Math.min(b, PMI_FLOORS[i - 1] ?? 850) - Math.max(a, from))) / (b - a)
})))
const taken = (score, top) => RISK[score][RISK_LTV.indexOf(top)] * (1 - LEFT[top])
const byScore = (premium, top) => {
  const steps = PMI_FLOORS.map((score) => (score === 760 ? mean([taken(760, top), taken(780, top)]) : taken(score, top)) ** POWER)
  const average = sum(steps.map((s, i) => s * shares[i])) / sum(shares)
  return steps.map((s) => round((premium * s) / average, 2))
}

// ---- What moves the rate ----

const left = (score, top) => RISK[score][RISK_LTV.indexOf(top)] * (LEFT[top] ?? 1)
const [[scoreA, feeA], [scoreB, feeB]] = FEES
const slope = (feeB - feeA) / (left(scoreB, 80) - left(scoreA, 80))
const FLOORS = Object.keys(RISK).map(Number).sort((a, b) => b - a)
const feeOf = (score, top) => Math.max(0, feeA + slope * (left(score, top) - left(scoreA, 80)))

/** Points of rate that `marked` loans pay beyond the others in the same county. */
function adds(loans, marked) {
  const counties = new Set(loans.filter(marked).map((l) => l.county))
  const list = loans.filter((l) => counties.has(l.county))
  const groups = list.map((l) => l.county)
  const column = (of) => within(groups, list.map(of))
  const [extra, points] = fit(
    [column((l) => Number(marked(l))), column((l) => l.points), column((l) => l.credits), column((l) => l.small)],
    column((l) => l.spread - aprPerPoint * l.charged),
  )
  return { extra, points, count: list.filter(marked).length }
}
const between = (low, high) => (l) => l.conforming && l.ltv > low && l.ltv <= high + 0.01

const large = [[0, 60], [60, 75], [75, 80]].map(([low, high]) => adds(bought[360].filter((l) => between(low, high)(l) && l.loan > 550_000), (l) => l.loan > BASELINE))

// Neighborhoods where at least 85% of owners live in a building of five homes or more, against those where 95% live in a house.
const owners = await table('b25032', 'tract', ['E002', 'E003', 'E004', 'E007', 'E008', 'E009', 'E010'])
const kind = (tract) => {
  const [all, detached, attached, ...flats] = owners.get(tract) ?? [0]
  return all < 50 ? null : sum(flats) / all >= 0.85 ? 'condo' : (detached + attached) / all >= 0.95 ? 'house' : null
}
const known = bought[360].filter((l) => l.conforming && l.ltv <= 80.01 && (l.kind = kind(l.tract)))
const condo = [[0, 75], [75, 80]].map(([low, high]) => adds(known.filter(between(low, high)), (l) => l.kind === 'condo'))

/** A check on all of this: rates by down payment in the records, against 20% down, next to what the table says. */
const plain = bought[360].filter((l) => l.conforming && l.ltv <= 80.01 && l.loan <= BASELINE)
const steps = [[0, 50], [50, 60], [60, 70], [70, 75]]
const inRecords = fit(
  [plain.map(() => 1), ...steps.map(([low, high]) => plain.map((l) => Number(l.ltv > low && l.ltv <= high))), ...['points', 'credits', 'small'].map((c) => plain.map((l) => l[c]))],
  plain.map((l) => l.spread - aprPerPoint * l.charged),
)
const mix = FLOORS.map((from, i) => sum(Object.entries(SCORES).map(([low, percent], g, all) => {
  const [a, b] = [Number(low), Number(all[g + 1]?.[0] ?? 850)]
  return (percent * Math.max(0, Math.min(b, FLOORS[i - 1] ?? 850) - Math.max(a, from))) / (b - a)
})))
const typicalFee = (top) => sum(FLOORS.map((score, i) => feeOf(score, top) * mix[i])) / sum(mix)
const expected = steps.map(([, high]) => (typicalFee(high) - typicalFee(80)) / POINTS_PER_RATE)
const pointsPerRate = -1 / inRecords[5]

// ---- Closing costs ----

/** Without the lowest and the highest 2%, and without the few homes above $1,500,000, which would tilt a line for all others. */
function middle(list, of) {
  const known = list.filter((p) => p.price <= 1_500_000 && !Number.isNaN(of(p)))
  const sorted = Float64Array.from(known, of).sort()
  const [low, high] = [0.02, 0.98].map((q) => sorted[Math.floor(q * (sorted.length - 1))])
  return known.filter((p) => of(p) >= low && of(p) <= high)
}
/** Dollars for any loan, and percent of the loan. Title insurance for the lender goes by the loan, not by the price. */
function line(list, of) {
  const usual = middle(list, of)
  const [dollars, share] = fit([usual.map(() => 1), usual.map((p) => p.loan)], usual.map(of))
  return [Math.round(dollars / 10) * 10, Math.max(0, round(share * 100, 2))]
}
const along = ([dollars, percent], loan) => dollars + (percent / 100) * loan
const services = (p) => p.services

const lender = Object.fromEntries(Object.entries(purchases).map(([kind, list]) => [kind, line(list, (p) => p.lender)]))

/** Counties where bills are far from their state's, often because buyers and sellers split them another way there, get a line of their own. So does the rest of the state. */
const LARGE = 1_500
const FAR = 500
/** Smaller ones only where they are very far: Kendall and Grundy Counties in Illinois pay Chicago's fees, $2,000 more than the rest of the state. */
const SMALLER = 300
const VERY_FAR = 1_000
const { taxesOf } = await loadEngine('engine/closing-taxes.ts')
const { states } = JSON.parse(await readFile(`${root}data/closing-taxes.json`, 'utf8'))
const placed = conventional.filter((p) => p.state in states)
const byState = Map.groupBy(placed, (p) => p.state)
const byCounty = Map.groupBy(placed, (p) => p.county)
const populous = [...byCounty].filter(([fips, list]) => /^\d{5}$/.test(fips) && list.length >= SMALLER)
/** Lines for the states without some of their counties, and then the counties that are far from them. */
function linesWithout(apart) {
  const lines = { US: line(conventional, services) }
  for (const state of Object.keys(states).sort()) {
    const list = byState.get(state)?.filter((p) => !apart.has(p.county))
    need(list?.length > 1_000, `Too few loans in ${state}`)
    lines[state] = line(list, services)
  }
  const gap = (list) => { const beyond = (p) => p.services - along(lines[p.state], p.loan); return mean(middle(list, beyond).map(beyond)) }
  return { lines, far: new Set(populous.filter(([, list]) => Math.abs(gap(list)) > (list.length < LARGE ? VERY_FAR : FAR)).map(([fips]) => fips)) }
}
let apart = new Set()
let { lines: settlement, far } = linesWithout(apart)
let without = settlement
for (let round = 0; far.size !== apart.size || [...far].some((fips) => !apart.has(fips)); round++) {
  need(round < 10, 'The counties with a line of their own keep changing')
  apart = far
  ;({ lines: without, far } = linesWithout(apart))
}
const counties = Object.fromEntries(populous.filter(([fips]) => apart.has(fips)).map(([fips, list]) => [fips, line(list, services)]))
const elsewhere = Object.fromEntries(Object.entries(without).filter(([state, fees]) => String(fees) !== String(settlement[state])))

/** How far the middle bill of each kind of loan and range of prices is from ours. */
const RANGES = [150, 250, 400, 600, 1_000, 1_500].map((n) => n * 1_000)
const misses = Object.fromEntries(['conventional', 'fha', 'usda'].map((kind) => [kind, RANGES.slice(1).flatMap((to, i) => {
  const list = purchases[kind].filter((p) => p.price >= RANGES[i] && p.price < to && !Number.isNaN(p.lender))
  const off = list.map((p) => along(lender[kind], p.loan) + along(counties[p.county] ?? elsewhere[p.state] ?? settlement[p.state] ?? settlement.US, p.loan) - p.lender - p.services).sort((a, b) => a - b)
  return off.length > 1_000 ? [Math.round(off[off.length >> 1])] : []
})]))

/** What buyers paid in taxes across the country, by our own table: percent of all prices, and of all loans. */
const taxed = { price: 0, loan: 0, onPrice: 0, onLoan: 0 }
for (const [fips, list] of byCounty) {
  const { transfer, steps: lines = [], loan: rate = 0, loanStep } = taxesOf({ state: list[0].state, fips })
  for (const { price, loan } of list) {
    const line = lines.filter((s) => s.from <= price).pop()
    taxed.price += price
    taxed.loan += loan
    taxed.onPrice += sum(transfer.map((t) => t.rate * Math.max(0, price - t.exempt))) + (line ? line.rate * price + (line.flat ?? 0) : 0)
    taxed.onLoan += loan * (rate + (loanStep && loan >= loanStep.from ? loanStep.rate : 0))
  }
}

// ---- Checks, then the file ----

need(Math.abs(pointsPerRate - POINTS_PER_RATE) < 0.5, `One point of rate costs ${pointsPerRate.toFixed(2)} points in the records, not about ${POINTS_PER_RATE}`)
need(steps.every((_, i) => Math.abs(inRecords[i + 1] - expected[i]) < 0.04), 'Rates by down payment no longer follow the table')
need(Object.values(misses).flat().every((off) => Math.abs(off) < FAR), `Our bills are too far from the real ones: ${JSON.stringify(misses)}`)
need(insured.length > 50_000 && premiums.flat().every((p, i, all) => p > 0.05 && p < 1 && (i % 4 === 0 || p > all[i - 1])), 'The insurance averages look wrong')

const path = `${root}data/lending-rules.json`
const rules = JSON.parse(await readFile(path, 'utf8'))
rules.pmi = {
  scoreFloors: PMI_FLOORS,
  ltvCeilings: BANDS.map((top) => top / 100),
  debtRatioUpTo45: BANDS.map((top, b) => byScore(premiums[0][b], top)),
  debtRatioOver45: BANDS.map((top, b) => byScore(premiums[1][b], top)),
  upTo15Years: round(upTo15Years, 2),
  unit: 'percent of the original loan per year',
  source: `Our estimate. The average by down payment and debts comes from federal records of ${YEAR} home loans (HMDA). How much more a lower score costs follows the risk that insurers take on in the federal capital rule for Fannie Mae and Freddie Mac, 12 CFR 1240.33. The level uses the scores that FHFA reports for loans those two bought that year, and how steeply it rises was fitted once with the scores in MGIC’s annual report, not with a price list`,
  sourceUrl: 'https://ffiec.cfpb.gov/data-browser/',
}
rules.pricingFees = {
  scoreFloors: FLOORS,
  ltvCeilings: RISK_LTV.map((top) => top / 100),
  percentOfLoan: FLOORS.map((score) => RISK_LTV.map((top) => round(feeOf(score, top), 3))),
  benchmark: feeA,
  pointsPerRatePercent: POINTS_PER_RATE,
  largeLoan: RISK_LTV.map((top) => round(large[top <= 60 ? 0 : top <= 75 ? 1 : 2].extra, 2)),
  condo: RISK_LTV.map((top) => round(condo[top <= 75 ? 0 : 1].extra, 2)),
  unit: 'percentOfLoan and benchmark: a one-time fee in percent of the loan. largeLoan and condo: points of rate',
  source: `Our estimate. The fee follows the risk by score and down payment in the federal capital rule, 12 CFR 1240.33, set to two fees in a report to Congress of June 2023: 0.625% and 2.25%. What large loans and condos add was measured in federal records of ${YEAR} home loans (HMDA), with condos told apart by neighborhood (Census table B25032)`,
  sourceUrl: 'https://www.everycrsreport.com/reports/IN12151.html',
}
const { prepaidMonths } = rules.closing
rules.closing = {
  lender, settlement, counties, elsewhere,
  averageTax: { deed: round((taxed.onPrice / taxed.price) * 100, 3), loan: round((taxed.onLoan / taxed.loan) * 100, 3) },
  prepaidMonths,
  unit: 'lender, settlement, counties and elsewhere: dollars for any loan, then percent of the loan. counties: those where the usual fees are far from their state’s, by FIPS code. elsewhere: the rest of those states. averageTax: percent of the price and of the loan, where no place is chosen',
  source: `What lenders charge without points, by kind of loan: the middle 96% of ${(sum(Object.values(purchases).map((list) => list.length)) / 1e6).toFixed(1)} million home purchases in federal records of ${YEAR} (HMDA). Title, settlement and other services, by state and in some counties: the same of the ${(conventional.length / 1e6).toFixed(1)} million of them with a conventional loan. Homes above $1.5 million are left out. Title insurance in them is the lender’s policy at its full price. The owner’s is optional and not in there. Taxes and recording fees: closing-taxes.json. Prepaid months are our assumption: a year of insurance, and 2 months of insurance and 4 months of tax for the escrow account`,
  sourceUrl: 'https://ffiec.cfpb.gov/data-browser/',
}
// A test compares this, so that no number here changes by hand unnoticed.
rules.costsHash = createHash('sha256').update(JSON.stringify([rules.pmi, rules.pricingFees, rules.closing])).digest('hex')
await writeFile(path, JSON.stringify(rules, null, 2) + '\n')

const show = (list, digits = 3) => list.map((n) => n.toFixed(digits)).join('  ')
console.log(`${Object.entries(purchases).map(([kind, list]) => `${list.length} ${kind}`).join(', ')} purchases, ${bought[360].length} 30-year loans bought by the agencies, ${insured.length} insured ones from ${inOrder} lenders that report in order`)
console.log(`Insurance at ${BANDS.join(', ')}% of the price: ${show(premiums[0])} | debts above 45%: ${show(premiums[1])} | 15 years: ${upTo15Years.toFixed(2)} of that`)
console.log(`Rate against 20% down at ${steps.map((s) => s[1]).join(', ')}%: ${show(inRecords.slice(1, 5))} in the records, ${show(expected)} in the table. One point of rate costs ${pointsPerRate.toFixed(2)} points.`)
console.log(`Large loans add ${show(large.map((l) => l.extra))} (${large.map((l) => l.count).join(', ')} loans), condos ${show(condo.map((c) => c.extra))} (${condo.map((c) => c.count).join(', ')})`)
console.log(`Lenders charge: ${JSON.stringify(lender)}`)
console.log(`Services: ${JSON.stringify(settlement)}`)
console.log(`Counties with a line of their own: ${JSON.stringify(counties)}, and the rest of their states: ${JSON.stringify(elsewhere)}`)
console.log(`Our bills less the middle real one, by price from $${RANGES.slice(0, -1).map((n) => n / 1_000).join(', ')} thousand: ${JSON.stringify(misses)}`)
console.log(`Average tax on buyers: ${JSON.stringify(rules.closing.averageTax)}`)
