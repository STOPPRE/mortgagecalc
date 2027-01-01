import { shareWithin } from './homes'
import { placeOf, typicalValue, type Area } from './locations'
import { buildPrograms, type ProgramId } from './programs'
import type { RatesByTerm } from './rates'
import { borrowerOf, maxPrice, shareAt, type Scenario } from './scenario'

/** How far one buyer's money goes in one place. */
export interface Reach {
  area: Area
  /** Highest price there, in whole dollars. */
  price: number
  /** The loan that price takes. null = no price works, or it takes no loan. */
  program: ProgramId | null
  /** The share of income that housing and debts take at that price. */
  debtRatio: number
  /** Share of owner-occupied homes worth that much or less. */
  share: number
  /** Today's typical home value there. */
  typical: number | null
}

export { typicalValue }

export function reachIn(s: Scenario, areas: Area[], rates: RatesByTerm, insuranceIndex?: number): Reach[] {
  const programs = buildPrograms(borrowerOf(s), rates)
  return areas.map((area) => {
    const place = placeOf(area, insuranceIndex)
    const most = maxPrice(s, place, programs)
    const { solution } = most
    return {
      area, program: solution.loan > 0 ? most.program : null, debtRatio: shareAt(s, place, most),
      price: Math.floor(solution.price + 1e-6),
      share: shareWithin(area.values, solution.price, area.valueIndex),
      typical: typicalValue(area),
    }
  })
}
