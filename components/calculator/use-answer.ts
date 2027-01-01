import { useDeferredValue, useMemo } from 'react'
import { evaluate, evaluateHome, explain, placeOf, rankLevers, type Area, type Scenario, type Unknown } from '@/engine'
import type { Market } from '@/server/market'

/** Everything a person can change. All of it fits in the page address. */
export interface Numbers {
  scenario: Scenario
  area: Area
  homePrice: number | null
  extra: number
  rise: number
  /** The place a link asked for, until it is here. Meanwhile `area` stands in for it. */
  wanted?: string
  /** The buyer's numbers as the main chart set them, and the place it was drawn for. Anything else that changes the numbers makes new ones. */
  moved?: Pick<Numbers, 'scenario' | 'area'>
  /** The chat view only: which amounts nobody gave. Both given = left out. */
  unknown?: Unknown
}

/** New values for some of the buyer's numbers. One that depends on the others is a function of them. */
export type Change = Partial<Scenario> | ((now: Scenario) => Partial<Scenario>)
export const changed = (now: Scenario, change: Change) => (typeof change === 'function' ? change(now) : change)

/** Works out all that is shown for one set of numbers. The page and the chat view both draw from this. */
export function useAnswer(now: Numbers, market: Pick<Market, 'byTerm' | 'insuranceIndex'>) {
  const { scenario, area } = now
  const rates = market.byTerm
  const place = useMemo(() => placeOf(area, market.insuranceIndex), [area, market.insuranceIndex])
  const answer = useMemo(() => evaluate(scenario, place, rates), [scenario, place, rates])
  const words = useMemo(() => explain(scenario, place, rates, answer), [scenario, place, rates, answer])

  // The price follows every movement. Everything else catches up when there is time, all of it
  // together: the last buyer in the next place would be an answer nobody asked for.
  const { now: later, place: laterPlace } = useDeferredValue(useMemo(() => ({ now, place }), [now, place]))
  const { scenario: buyer, homePrice } = later
  const laterAnswer = useMemo(() => evaluate(buyer, laterPlace, rates), [buyer, laterPlace, rates])
  const levers = useMemo(() => rankLevers(buyer, laterPlace, rates), [buyer, laterPlace, rates])
  // The bill is for the home in mind when it fits, and for the highest price otherwise.
  const billed = useMemo(() => {
    const home = homePrice === null ? null : evaluateHome(buyer, laterPlace, rates, homePrice).best
    return home?.affordable && home.position ? home : laterAnswer.best
  }, [buyer, laterPlace, rates, homePrice, laterAnswer])

  const price = answer.best?.price ?? 0
  const laterPrice = laterAnswer.best?.price ?? 0
  // The main chart follows the hand that moves it, and otherwise catches up like the rest: a new map or a new scale takes
  // a while, in New York above all, and every digit someone types would wait for it. A place that arrives during a drag
  // comes with the next move. Until then the house stays where the hand has it.
  const held = now.moved?.scenario === scenario
  const under = held && now.moved!.area === area ? place : laterPlace
  const chart = held
    ? { scenario, place: under, rates, price: under === place ? price : evaluate(scenario, under, rates).best?.price ?? 0, homePrice: now.homePrice }
    : { scenario: buyer, place: laterPlace, rates, price: laterPrice, homePrice }

  return { rates, place, answer, words, price, chart, later, laterPlace, laterAnswer, laterPrice, levers, billed }
}
