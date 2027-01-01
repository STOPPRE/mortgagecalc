import {
  borrowerOf, buildPrograms, maxPrice, placeOf, valueAtShare, type Area, type Place, type RatesByTerm, type Scenario,
} from '@/engine'
import { roundUp } from './scale'

/** The arithmetic behind the night section, with nothing to draw. */

/** data/places/night-map.json: one light for every 10,000 owner-occupied homes. */
export interface NightMap {
  width: number
  height: number
  homesPerLight: number
  /** Outline of the states, as an SVG path. */
  land: string
  counties: [fips: string, name: string, state: string, tax: [number, number][], premium: number, premiumValue: number, conforming: number, fha: number, lights: number, residentTax?: [number, number][]][]
  /** Tenths of a map unit. Lights are listed county by county, cheapest first. */
  x: number[]
  y: number[]
  /** Home value today, in thousands of dollars. */
  value: number[]
}

export interface MapCounty {
  fips: string
  name: string
  state: string
  place: Place
  /** Its lights are numbers `from` up to, but not including, `to`. */
  from: number
  to: number
}

export function readCounties(map: NightMap, insuranceIndex: number): MapCounty[] {
  let from = 0
  return map.counties.map(([fips, name, state, tax, premium, premiumValue, conforming, fha, lights, residentTax]) => {
    const area: Area = {
      id: fips, label: `${name}, ${state}`, county: null, fips, state, medianValue: null, valueIndex: 1, ownerTaxPercent: 0,
      taxBasis: 'survey', tax, ...(residentTax ? { residentTax } : {}), premium, premiumValue, conforming, fha, dues: null, values: [], others: [],
    }
    const county = { fips, name, state, place: placeOf(area, insuranceIndex), from, to: from + lights }
    from += lights
    return county
  })
}

export interface Lit {
  /** The most this buyer could pay in each county, in whole dollars. */
  prices: number[]
  /** How many of each county's lights are on. They are sorted, so it is always the first few. */
  on: number[]
  total: number
}

/** Which lights this buyer could turn on. Each county has its own taxes, insurance and loan limits. */
export function lightUp(counties: MapCounty[], value: number[], s: Scenario, rates: RatesByTerm): Lit {
  const programs = buildPrograms(borrowerOf(s), rates)
  const prices: number[] = []
  const on: number[] = []
  let total = 0
  for (const c of counties) {
    const price = Math.floor(maxPrice(s, c.place, programs).solution.price + 1e-6)
    let i = c.from
    // A few homes round to $0. Someone who can pay nothing can't have those either.
    if (price > 0) while (i < c.to && value[i] * 1000 <= price) i++
    prices.push(price)
    on.push(i - c.from)
    total += i - c.from
  }
  return { prices, on, total }
}

export interface StateRow { state: string; on: number; all: number }

export function byState(counties: MapCounty[], lit: Lit): StateRow[] {
  const rows = new Map<string, StateRow>()
  counties.forEach((c, i) => {
    const row = rows.get(c.state) ?? { state: c.state, on: 0, all: 0 }
    row.on += lit.on[i]
    row.all += c.to - c.from
    rows.set(c.state, row)
  })
  return Array.from(rows.values()).sort((a, b) => b.on - a.on)
}

/** The light closest to a point on the map, if one is within `reach` map units. */
export function nearestLight(map: Pick<NightMap, 'x' | 'y'>, x: number, y: number, reach: number): number | null {
  let best = reach * reach
  let found: number | null = null
  for (let i = 0; i < map.x.length; i++) {
    const d = (map.x[i] / 10 - x) ** 2 + (map.y[i] / 10 - y) ** 2
    if (d <= best) { best = d; found = i }
  }
  return found
}

export interface House {
  value: number
  /** Drawn height as a share of the chart, 1 when it goes past the top. */
  tall: number
  cut: boolean
  on: boolean
}

export interface StreetView {
  houses: House[]
  /** Dollars at the top of the chart. */
  top: number
  /** Dollars per floor. */
  floor: number
}

const FLOORS = [10_000, 20_000, 25_000, 50_000, 100_000, 200_000, 250_000, 500_000, 1_000_000]

/** A county's homes boiled down to `n` houses, cheapest first. Each stands for an equal share of them. */
export function streetOf(area: Area, price: number, n: number, height: number): StreetView {
  const at = (share: number) => valueAtShare(area.values, share, area.valueIndex)
  // Room for the limit line and for most homes, without letting a few mansions flatten the rest.
  const top = roundUp(Math.min(Math.max(price * 1.6, at(0.5) * 1.9), Math.max(at(0.97), price * 1.15)))
  return {
    top,
    floor: FLOORS.find((f) => (f / top) * height >= 6.5) ?? FLOORS[FLOORS.length - 1],
    houses: Array.from({ length: n }, (_, i) => {
      const value = at((i + 0.5) / n)
      return { value, tall: Math.min(1, value / top), cut: value > top, on: price > 0 && value <= price }
    }),
  }
}
