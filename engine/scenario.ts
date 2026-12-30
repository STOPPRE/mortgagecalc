import { ANY_RATE, assessHome, easier, nearestDown, NO_WAY, whatItTakes, whatItTakesAt, type Check, type Requirements } from './home'
import { costPieces, pieceAt, type CostPiece, type HomeType, type Overrides, type Place } from './place'
import { usd } from './format'
import { buildPrograms, leastDown, leastShareDown, PROGRAM_NAMES, type Borrower, type PriceSheet, type Program, type ProgramId } from './programs'
import type { LoanTerm, RatesByTerm } from './rates'
import {
  HAIR, LTV_GRACE, NO_SOLUTION, priceOut, solveAtDownPayment, solveAtLtv, solveMaxPrice, type KnownTerms, type Position, type Solution, type SolveSpec,
} from './solver'

/** Everything a person can tell us. The web page, the URL, the API and the MCP tools all use this shape. */
export interface Scenario {
  annualIncome: number
  monthlyDebts: number
  /** All the cash available for the down payment, closing costs and reserves. */
  cash: number
  creditScore: number
  firstTimeBuyer: boolean
  /** VA loan benefit: not eligible, first use, used before, or exempt from the funding fee. */
  va: Borrower['va']
  usdaArea: boolean
  /** Changes insurance, and the fee on conventional condo loans. */
  homeType: HomeType
  /** The most of their gross income to commit to housing plus debts. */
  debtLimitPercent: number
  /** Months of housing payments to keep in the bank after closing. */
  reserveMonths: number
  termYears: LoanTerm
  program: 'best' | ProgramId
  down: DownPayment
  /** Overrides. null = use the market or local estimate. */
  ratePercent: number | null
  propertyTaxPercent: number | null
  insurancePerYear: number | null
  closingPercent: number | null
  /** Discount points paid at closing to get `ratePercent`, in percent of the loan. */
  pointsPercent: number
  hoaPerMonth: number
  /** Lived in Florida by December 31, 2026. A home there then gets a far larger tax exemption. Ignored elsewhere. */
  floridaResident: boolean
}

export type DownPayment = { kind: 'best' } | { kind: 'percent'; value: number } | { kind: 'dollars'; value: number }

export const DEFAULT_SCENARIO: Scenario = {
  annualIncome: 110_000, monthlyDebts: 500, cash: 60_000,
  creditScore: 740, firstTimeBuyer: false, va: 'none', usdaArea: false, homeType: 'house',
  debtLimitPercent: 36, reserveMonths: 6, termYears: 30,
  program: 'best', down: { kind: 'best' },
  ratePercent: null, propertyTaxPercent: null, insurancePerYear: null, closingPercent: null, pointsPercent: 0, hoaPerMonth: 0,
  floridaResident: false,
}

export interface Offer {
  program: ProgramId
  name: string
  /** Why this program can't be used, in plain words. null = it can. */
  unavailable: string | null
  /** Why it reaches no price at all, closed or not. null = it does. */
  problem: string | null
  /** The highest price, in whole dollars, rounded down so it still passes every rule. 0 = none. */
  price: number
  /** The exact optimum the price was rounded from. */
  solution: Solution
  /** The full cost breakdown at `price`. */
  position: Position | null
}

/** `down`: the dollars down that the buyer typed, which no longer cover the minimum at a higher price. */
export type Decider = 'income' | 'cash' | 'loanLimit' | 'down' | 'nothing'

export interface Answer {
  /**
   * The headline: the loan that reaches the highest price. null when no loan works. An all-cash
   * purchase is never swapped in here, because it ignores the buyer's monthly limit: the headline
   * would jump up when their finances got worse. It is listed in `offers` instead.
   */
  best: Offer | null
  /** Every program, in a fixed order. */
  offers: Offer[]
  /** The rule that holds the price down. */
  decidedBy: Decider
}

export function borrowerOf(s: Scenario): Borrower {
  return {
    annualIncome: s.annualIncome, creditScore: s.creditScore, firstTimeBuyer: s.firstTimeBuyer,
    va: s.va, usdaArea: s.usdaArea, condo: s.homeType === 'condo', debtLimit: s.debtLimitPercent / 100, termYears: s.termYears,
    rate: s.ratePercent === null ? null : s.ratePercent / 100,
  }
}

export function overridesOf(s: Scenario): Overrides {
  return {
    taxRate: s.propertyTaxPercent === null ? null : s.propertyTaxPercent / 100,
    insurance: s.insurancePerYear,
    homeType: s.homeType,
    closingRate: s.closingPercent === null ? null : s.closingPercent / 100,
    points: s.pointsPercent / 100,
    floridaResident: s.floridaResident,
    ...(s.firstTimeBuyer ? { firstTimeIncome: s.annualIncome } : {}),
  }
}

const BEST: DownPayment = { kind: 'best' }
const NOTHING_LEFT = 'With all of it paid down, there is nothing to borrow.'

/** The down payment someone typed pays for all of it. */
const coversAll = (down: DownPayment, price = Infinity) =>
  down.kind === 'percent' ? down.value >= 100 : down.kind === 'dollars' && down.value >= price

/** Then there is no loan, whichever one they asked for, and so no lender with limits and fees. */
export const paysCash = (s: Scenario, price?: number) => s.program === 'cash' || coversAll(s.down, price)

/** Someone paying cash has no down payment to choose. */
const buyerFor = (s: Scenario, id: ProgramId): Scenario => (id === 'cash' && s.down.kind !== 'best' ? { ...s, down: BEST } : s)

/** `capped` stops at the end of a piece where costs jump. Without it, the piece's costs are taken to go on forever. */
function specFor(s: Scenario, place: Place, sheet: PriceSheet, piece: CostPiece, capped = false): SolveSpec {
  // Someone who types a share for closing costs has counted the lender's fee.
  const { fixed, share } = s.closingPercent === null && sheet.lender ? sheet.lender : { fixed: 0, share: 0 }
  const escrow = sheet.lender ? 1 : 0
  return {
    monthlyIncome: s.annualIncome / 12, monthlyDebts: s.monthlyDebts, cash: s.cash,
    frontEndLimit: sheet.frontEnd, backEndLimit: sheet.backEnd,
    reserveMonths: s.reserveMonths, hoaMonthly: s.hoaPerMonth, termMonths: s.termYears * 12,
    taxRate: piece.taxRate, taxBase: piece.taxBase,
    insuranceBase: piece.insuranceBase, insuranceRate: piece.insuranceRate,
    closingFixed: piece.closingFixed + fixed + escrow * piece.escrowFixed, closingRate: piece.closingRate + escrow * piece.escrowRate,
    closingLoanRate: piece.perLoan + share, mortgageTaxRate: piece.mortgageTax, ...(piece.loanStep ? { loanStep: piece.loanStep } : {}),
    loanLimit: sheet.limit(place.limits), loanFloor: sheet.floor(place.limits),
    ...(capped && piece.jump ? { priceCap: piece.to - HAIR } : {}),
    tiers: sheet.tiers,
  }
}

function solveSpec(spec: SolveSpec, down: DownPayment, known?: KnownTerms): Solution {
  if (down.kind === 'percent') return solveAtLtv(spec, 1 - down.value / 100)
  if (down.kind === 'dollars') return solveAtDownPayment(spec, down.value)
  return solveMaxPrice(spec, known)
}

/**
 * Solve one price sheet when costs bend or jump as the price rises. Each straight piece is solved exactly;
 * the answer is the one that lands inside its own piece, or right in front of a jump that costs more than
 * the buyer has left.
 *
 * With a free down payment, anything affordable stays affordable at a lower price, so walking from
 * a likely piece toward the answer is enough. A minimum loan or a fixed down payment breaks that,
 * so those check every piece.
 */
function solveSheet(s: Scenario, place: Place, sheet: PriceSheet, pieces: CostPiece[], likely: { piece: number }, prepared?: Prepared): Solution {
  const at = (i: number, capped = false) => {
    if (!prepared) return solveSpec(specFor(s, place, sheet, pieces[i], capped), s.down)
    const { spec, known } = prepared[capped ? pieces.length + i : i] ??= { spec: specFor(s, place, sheet, pieces[i], capped), known: [] }
    spec.cash = s.cash
    return solveSpec(spec, s.down, known)
  }
  if (s.down.kind !== 'best' || sheet.floor(place.limits) > 0) {
    let best = NO_SOLUTION
    pieces.forEach((p, i) => {
      const found = at(i, true)
      if (found.price >= p.from && found.price <= p.to && found.price > best.price) best = found
    })
    return best
  }
  let i = likely.piece
  let previous: { found: Solution; step: number; i: number } | null = null
  for (;;) {
    const found = at(i)
    const step = found.price >= pieces[i].to ? 1 : found.price < pieces[i].from ? -1 : 0
    likely.piece = i
    if (step === 0) return found
    if (previous && step === -previous.step) {
      const lower = step === 1 ? i : previous.i
      if (pieces[lower].jump) return at(lower, true)
      // Without a jump, turning back means the answer is the bend itself, missed by a rounding error. The lower one is it.
      return found.price < previous.found.price ? found : previous.found
    }
    previous = { found, step, i }
    i += step
  }
}

/** Savings too small for a loan still "buy" a home for a few hundred dollars outright. That is no answer. */
const OUTRIGHT = 20_000

/**
 * What can be kept from one amount of savings to the next, with everything else about the buyer unchanged: the rules as
 * numbers, piece by piece, and where the last answer was. It saves most of the work, and the answers are the same without it.
 */
type Prepared = { spec: SolveSpec; known: KnownTerms }[]
export type Column = Map<PriceSheet, { likely: { piece: number }; prepared: Prepared }>

/** Highest price across a program's sheets, as an exact solution. The county map calls this thousands of times. */
export function solveProgram(buyer: Scenario, place: Place, program: Program, pieces = costPieces(place, overridesOf(buyer)), column?: Column) {
  const s = buyerFor(buyer, program.id)
  // The home that is typical here is as good a guess as any. After that, the answer for the sheet before.
  const likely = { piece: pieces.indexOf(pieceAt(pieces, place.insurance.value)) }
  const solve = (candidate: PriceSheet) => {
    if (!column) return solveSheet(s, place, candidate, pieces, likely)
    let kept = column.get(candidate)
    if (!kept) column.set(candidate, kept = { likely: { ...likely }, prepared: [] })
    return solveSheet(s, place, candidate, pieces, kept.likely, kept.prepared)
  }
  let best = NO_SOLUTION
  let sheet: PriceSheet | null = null
  for (const candidate of program.sheets) {
    if (!candidate.applies(place.limits)) continue
    const found = solve(candidate)
    if (found.price > best.price) [best, sheet] = [found, candidate]
  }
  // Needing no loan is always cheaper than an empty one, and sometimes than a small one.
  if (program.paid && s.cash > best.price) {
    const found = solve(program.paid)
    if (best.price && best.loan === 0 || found.price > Math.max(best.price, OUTRIGHT)) [best, sheet] = [found, program.paid]
  }
  return { solution: best, sheet }
}

function offerFor(s: Scenario, place: Place, program: Program, pieces: CostPiece[]): Offer {
  const closed = program.id !== 'cash' && coversAll(s.down)
  const { solution, sheet } = closed ? { solution: NO_SOLUTION, sheet: null } : solveProgram(s, place, program, pieces)
  // The tiny nudge keeps an exact $400,000 from printing as $399,999.
  const price = Math.floor(solution.price + 1e-6)
  let position: Position | null = null
  if (sheet && price > 0) {
    // One purchase has one price, so this is the very same one as for a home at this price.
    const home = homeOffer(s, place, program, price, null, pieces)
    const spec = specFor(s, place, sheet, pieceAt(pieces, price))
    const down = s.down.kind === 'dollars' && program.id !== 'cash' ? s.down.value : price * (1 - solution.ltv)
    position = home.affordable ? home.position : spec.loanFloor
      // Rounding the price down must not push a jumbo loan under its minimum size.
      ? priceOut(spec, price, Math.min(down, price - spec.loanFloor), LTV_GRACE)
      : priceOut(spec, price, down)
  }
  return {
    program: program.id, name: PROGRAM_NAMES[program.id], unavailable: program.unavailable, problem: position ? null : noPrice(s, place, program),
    price: position ? price : 0, solution, position,
  }
}

const share = (fraction: number) => `${Number((fraction * 100).toFixed(1))}%`

function noPrice(s: Scenario, place: Place, program: Program): string {
  if (program.unavailable) return program.unavailable
  if (program.id === 'cash') return `Closing costs${s.reserveMonths ? ' and reserves' : ''} take more cash than there is.`
  if (coversAll(s.down)) return NOTHING_LEFT
  const least = leastShareDown(program)
  if (s.down.kind === 'percent' && s.down.value / 100 < least - 1e-9) return `Needs at least ${share(least)} down.`
  if (program.id === 'jumbo') return `Starts above ${usd(place.limits.conforming)}, a larger loan than these numbers support.`
  return 'No price works with these numbers.'
}

/** Which rule holds this price down, in one word. */
export function decider({ price, binding }: Solution): Decider {
  if (!price) return 'nothing'
  if (binding.includes('loanLimit')) return 'loanLimit'
  if (binding.includes('income')) return 'income'
  // A tax that starts at this price or loan is paid in cash. With nothing used up at all, it is the down payment itself.
  return binding.some((b) => b === 'cash' || b === 'step' || b === 'loanStep') ? 'cash' : 'down'
}

/** Is the buyer open to this one? Paying cash is only that when they said so. */
export const inPlay = (s: Scenario, id: ProgramId, price?: number) =>
  (paysCash(s, price) ? id === 'cash' : s.program === 'best' ? id !== 'cash' : id === s.program)

export function evaluate(s: Scenario, place: Place, rates: RatesByTerm): Answer {
  const pieces = costPieces(place, overridesOf(s))
  const offers = buildPrograms(borrowerOf(s), rates).map((p) => offerFor(s, place, p, pieces))
  const best = offers
    .filter((o) => inPlay(s, o.program))
    .reduce<Offer | null>((a, b) => (b.price > (a?.price ?? 0) ? b : a), null)
  return { best, offers, decidedBy: best ? decider(best.solution) : 'nothing' }
}

export interface Headline {
  solution: Solution
  program: ProgramId | null
  sheet: PriceSheet | null
}

/** Just the headline price, unrounded. For charts and maps that solve many times. */
export function maxPrice(s: Scenario, place: Place, programs: Program[], pieces = costPieces(place, overridesOf(s)), column?: Column): Headline {
  let best: Headline = { solution: NO_SOLUTION, program: null, sheet: null }
  for (const p of programs) {
    if (!inPlay(s, p.id)) continue
    const { solution, sheet } = solveProgram(s, place, p, pieces, column)
    if (solution.price > best.solution.price) best = { solution, program: p.id, sheet }
  }
  return best
}

/** The share of income that housing and debts take at that price. */
export function shareAt(s: Scenario, place: Place, { solution: { price, down }, sheet }: Headline): number {
  if (!sheet) return 0
  return priceOut(specFor(s, place, sheet, pieceAt(costPieces(place, overridesOf(s)), price)), price, down, LTV_GRACE)!.backRatio
}

// ---- One specific home ----

export interface HomeOffer {
  program: ProgramId
  name: string
  /** Why this loan can't be used for this home, whatever the buyer earns or has. null = it can. */
  unavailable: string | null
  affordable: boolean
  position: Position | null
  checks: Check[]
  needs: Requirements
}

export interface HomeAnswer {
  price: number
  /** The cheapest loan that works; if none does, the one that is closest to working. */
  best: HomeOffer | null
  offers: HomeOffer[]
  /** What the home takes with any loan the buyer is open to, which may be another one than `best`. */
  needs: Requirements
  /** For a buyer who typed a down payment that doesn't work here: the closest one that does, in dollars. null = none does, or nothing to fix. */
  otherDown: number | null
  /** The loan that works with it. */
  otherLoan: ProgramId | null
  /** For a buyer who no loan works for, but who has enough to pay for all of it: what that takes. */
  payCash: number | null
  /** The same for a buyer who doesn't have enough, and who no savings would get a loan. null = more savings open one. */
  saveForAll: number | null
}

/** Without `today`, the market's rate or the one they typed, it leaves out what the home would take. That is most of the work. */
function homeOffer(
  s: Scenario, place: Place, program: Program, price: number, today: number | null, pieces = costPieces(place, overridesOf(s)), across = false,
): HomeOffer {
  const { limits } = place
  const typed = program.id === 'cash' ? BEST : s.down
  const down = typed.kind === 'dollars' ? typed.value : typed.kind === 'percent' ? (price * typed.value) / 100 : undefined
  const offer: HomeOffer = {
    program: program.id, name: PROGRAM_NAMES[program.id], unavailable: program.unavailable,
    affordable: false, position: null, checks: [], needs: NO_WAY,
  }
  if (coversAll(typed, price)) return { ...offer, unavailable: offer.unavailable ?? NOTHING_LEFT }
  const least = program.id === 'cash' ? 0 : leastDown(program, limits, price)
  // Jumbo is the only loan with a smallest size, and a cheaper home can't take one that large.
  if (least === null) return { ...offer, unavailable: offer.unavailable ?? `Jumbo loans start above ${usd(limits.conforming)} here.` }

  const piece = pieceAt(pieces, price)
  const sheets = program.sheets.filter((x) => x.applies(limits)).map((sheet) => ({ sheet, most: sheet.limit(limits) ?? Infinity, spec: specFor(s, place, sheet, piece) }))
  if (today !== null) for (const { spec } of sheets) offer.needs = easier(offer.needs, down === undefined ? whatItTakes(spec, price, today) : whatItTakesAt(spec, price, down, today))
  /** The price list this purchase gets, and how it does there. */
  const judge = (down?: number) => {
    const looks = sheets.map((x) => ({ ...x, ...assessHome(x.spec, price, down) }))
    // Every size of loan has its own price list: the costlier ones start where the ordinary one stops.
    const fits = looks.filter(({ sheet, position }) => position && position.loan > (sheet.above?.(limits) ?? -1))
    const right = fits.filter(({ position, most }) => position!.loan <= most + 0.005 || !fits.some((o) => o.most > most))
    let fewest = Infinity
    let chosen: Pick<HomeOffer, 'affordable' | 'position' | 'checks'> = { affordable: false, position: null, checks: [] }
    for (const { position, checks } of right) {
      const failures = checks.filter((c) => !c.ok).length
      const cheaper = !chosen.position || position!.monthly.total < chosen.position.monthly.total
      // A dearer list is for a debt ratio or a loan the ordinary one doesn't allow. When only cash is short, the ordinary one is meant.
      const allowsMore = chosen.checks.some(({ ok, rule, limit }) => (
        !ok && (rule === 'backRatio' || rule === 'frontRatio' || rule === 'loanLimit') && (checks.find((c) => c.rule === rule)?.limit ?? Infinity) > limit
      ))
      if (failures < fewest || (failures === fewest && (cheaper || allowsMore))) {
        fewest = failures
        chosen = { affordable: failures === 0, position, checks }
      }
    }
    return chosen
  }
  Object.assign(offer, judge(down))
  // Each list picks its own down payment. If none works, the one shown is judged by all of them, as it is for someone who types it.
  if (down === undefined && !offer.affordable && offer.position) Object.assign(offer, judge(offer.position.down))
  // The smallest down payments come with a lower limit than the rest.
  const tooBig = offer.checks.find((c) => c.rule === 'loanLimit' && !c.ok)
  const larger = tooBig && sheets.find(({ most }) => most > tooBig.limit)
  if (larger) tooBig.largerFrom = 1 - Math.max(...larger.sheet.tiers.map((t) => t.ltvHi))
  if (program.paid && down === undefined) {
    const spec = specFor(s, place, program.paid, piece)
    const { affordable, position, checks } = assessHome(spec, price)
    // For a home this cheap it doesn't take the place of a loan that won't do, so what it takes is no answer either.
    if (today !== null && price > OUTRIGHT) offer.needs = easier(offer.needs, whatItTakes(spec, price, today))
    // A loan smaller than what it costs at closing takes more cash than paying for all of the home.
    const pointless = offer.affordable && affordable && offer.position!.cash.total > position!.cash.total
    const instead = pointless || (offer.affordable || !affordable ? offer.position?.loan === 0 : price > OUTRIGHT)
    if (instead) Object.assign(offer, { affordable, position, checks })
  }
  if (!offer.position && !offer.unavailable) offer.unavailable = `Needs at least ${usd(Math.ceil(least - 1e-6))} down (${share(least / price)}).`
  // A first-time buyer's lower tax can stop at an income. If the one needed is on the other side of that line, so is the tax.
  const line = place.closing.firstTime?.income
  const { annualIncome } = offer.needs
  if (line !== undefined && s.firstTimeBuyer && annualIncome !== null && s.annualIncome <= line !== annualIncome <= line && !across) {
    const there = { ...s, annualIncome: s.annualIncome <= line ? line + 1 : line }
    offer.needs = { ...offer.needs, annualIncome: homeOffer(there, place, program, price, today, undefined, true).needs.annualIncome }
  }
  // Every rule lets half a cent pass. What works to the letter can take some cents more than this purchase does, or not exist. What does it today is enough.
  if (offer.affordable && today !== null) {
    const { loan, cash: { total } } = offer.position!
    // Right at a price line, this much cash can come with a dearer loan that is out of reach.
    const more = loan > 0 && offer.needs.cash !== null && offer.needs.cash - total >= 1
    offer.needs = easier(offer.needs, { annualIncome: s.annualIncome, cash: more ? s.cash : Math.min(total, s.cash), monthlyDebts: s.monthlyDebts, rateShift: loan ? 0 : ANY_RATE })
  }
  // Earning enough for the payment is no help if it closes the program.
  if ((offer.needs.annualIncome ?? 0) > (program.incomeCeiling ?? Infinity)) offer.needs = { ...offer.needs, annualIncome: null }
  return offer
}

/** Of the loans that work, the lowest payment. Two that cost the same a month, to the dollar, differ in the cash they need. */
export function cheapest(offers: HomeOffer[]): HomeOffer {
  const lowest = Math.min(...offers.map((o) => o.position!.monthly.total))
  return offers.filter((o) => o.position!.monthly.total <= lowest + 1).reduce((a, b) => (b.position!.cash.total < a.position!.cash.total ? b : a))
}

/**
 * Of the loans that don't work, the one a single change comes closest to fixing: the smallest raise or the smallest
 * addition to savings, next to what the buyer has now. Counting broken rules would favor loans nobody offers at this size.
 */
function closest(s: Scenario, offers: HomeOffer[]): HomeOffer | null {
  const times = (need: number | null, have: number) => (need === null ? Infinity : need / Math.max(1, have))
  const rank = ({ needs, checks, position }: HomeOffer) => {
    const broken = checks.filter((c) => !c.ok)
    const wrongSize = broken.find((c) => c.rule === 'loanFloor' || c.rule === 'loanLimit')
    return [
      Math.min(times(needs.annualIncome, s.annualIncome), times(needs.cash, s.cash)),
      wrongSize?.over ?? 0, broken.length, position!.monthly.total,
    ]
  }
  const ranked = offers.map((offer) => ({ offer, rank: rank(offer) })).sort((a, b) => {
    const i = a.rank.findIndex((n, k) => n !== b.rank[k])
    return i === -1 ? 0 : a.rank[i] < b.rank[i] ? -1 : 1
  })
  return ranked[0]?.offer ?? null
}

/** Can this buyer afford a home at this price, and if not, what would it take? */
export function evaluateHome(s: Scenario, place: Place, rates: RatesByTerm, price: number): HomeAnswer {
  const programs = buildPrograms(borrowerOf(s), rates)
  const today = s.ratePercent === null ? rates[s.termYears] : s.ratePercent / 100
  const at = (down: DownPayment, rate: number | null = today) => {
    const buyer = { ...s, down }
    const offers = programs.map((p) => homeOffer(buyer, place, p, price, rate))
    const mine = offers.filter((o) => inPlay(buyer, o.program, price))
    return { offers, mine, working: mine.filter((o) => o.affordable) }
  }
  const { offers, mine, working } = at(s.down)
  const typed = s.down.kind !== 'best' && s.program !== 'cash'
  /** The loans that work with this much down. */
  const withDown = (value: number) => at({ kind: 'dollars', value }, null).working
  const otherDown = typed && !working.length ? closestDown(s, place, programs, price, (value) => withDown(value).length > 0) : null
  const outright = offers.find((o) => o.program === 'cash')!
  // Whatever the down payment: someone who typed one can still save more and put more down.
  const open = !working.length && !outright.affordable && (typed ? at(BEST).mine : mine).some((o) => o.needs.cash !== null)
  return {
    price, best: working.length ? cheapest(working) : closest(s, mine.filter((o) => o.position)), offers,
    needs: mine.reduce((all, o) => easier(all, o.needs), NO_WAY),
    otherDown, otherLoan: otherDown === null ? null : cheapest(withDown(otherDown)).program,
    payCash: !working.length && outright.affordable ? outright.position!.cash.total : null,
    saveForAll: working.length || outright.affordable || open ? null : outright.needs.cash,
  }
}

/** The down payment that works for some loan and changes the typed one the least, in whole dollars wherever a whole one works. */
function closestDown(s: Scenario, place: Place, programs: Program[], price: number, works: (value: number) => boolean): number | null {
  const wanted = s.down.kind === 'percent' ? (price * s.down.value) / 100 : s.down.kind === 'dollars' ? Math.min(s.down.value, price) : 0
  const free = { ...s, down: BEST }
  const piece = pieceAt(costPieces(place, overridesOf(s)), price)
  const downs = programs.filter((p) => inPlay(free, p.id) && !p.unavailable)
    .flatMap((p) => p.sheets.filter((x) => x.applies(place.limits)).flatMap((sheet) => {
      const spec = specFor(free, place, sheet, piece)
      const nearest = nearestDown(spec, price, wanted)
      if (nearest !== null) return [nearest]
      // Where none works to the letter, the one we would pick can still do, by half a cent. If it doesn't, it only shows how far off this loan is.
      const { affordable, down } = assessHome(spec, price)
      return affordable ? [down] : []
    }))
    .sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted))
  // Leaving it out has to do as well, so nothing is offered that only passes because a lender overlooks a few dollars.
  if (!downs.length) return null
  /** All of the price but some cents is all of it, and that is paying cash. */
  const offered = (value: number) => price - value >= 1 && works(value)
  // A percentage of the price is hardly ever a whole amount, and sometimes those cents are all that is in the way.
  const near = [Math.floor(wanted), Math.ceil(wanted)].find(offered)
  if (near !== undefined) return near
  // One dollar too many can be more than the cash there is, and one too few less than the loan asks for.
  for (const exact of downs) {
    const [whole, next] = exact > wanted ? [Math.ceil(exact - 1e-6), -1] : [Math.floor(exact + 1e-6), 1]
    const found = [whole, whole + next, exact].find(offered)
    if (found !== undefined) return found
  }
  return null
}

/** About the most lenders approve, in percent of income. The buyer's own limit is usually lower. */
export const LENDER_MAXIMUM = 50

/** A home can be over the buyer's own limit and still pass a lender's. This is the loan that does, or null. */
export function lenderMightApprove(s: Scenario, place: Place, rates: RatesByTerm, price: number): HomeOffer | null {
  if (s.debtLimitPercent >= LENDER_MAXIMUM) return null
  const at = (down: DownPayment) => evaluateHome({ ...s, down, debtLimitPercent: LENDER_MAXIMUM }, place, rates, price)
  const lent = ({ offers }: HomeAnswer, most = Infinity) => {
    const loans = offers.filter((o) => inPlay(s, o.program, price) && o.affordable && o.position!.loan > 0 && o.position!.cash.total <= most)
    return loans.length ? cheapest(loans) : null
  }
  const first = at(s.down)
  const loan = lent(first)
  // For someone who can pay for all of it, that passes too, and costs the least a month. It takes no lender, but can hide a loan that passes with less down.
  if (loan || !first.best?.affordable) return loan
  const usual = at({ kind: 'percent', value: 20 })
  return lent(usual.otherDown === null ? usual : at({ kind: 'dollars', value: usual.otherDown }), first.best.position!.cash.total)
}
