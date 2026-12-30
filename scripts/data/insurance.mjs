// Average home insurance by county, from what households told the Census Bureau they pay.
//   county average = weighted mean of the survey's premium brackets, for homes with a mortgage,
//   adjusted to a detached house and pulled toward the state average where few homes were sampled.
// The one-year survey where it exists (862 counties in 2025); elsewhere the five-year one, moved to the same year by state.
import { LATEST, table } from './census.mjs'

/** Mean premium inside each bracket ($100-300, $300-500, ... $4,000+), measured on Census microdata. */
const BRACKET_MEANS = [175, 375, 615, 868, 1183, 1651, 2132, 2622, 3086, 3618, 6500]
/** Average premium relative to a one-family house, used to take other home types out of the average. */
const OTHER_TYPES = { twoToFour: 0.82, fivePlus: 0.48, mobile: 0.66 }
/** Sampled homes needed before a county counts for as much as its state. */
const SHRINK = 400

const E = (n) => `E${String(n).padStart(3, '0')}`

function mean(row) {
  // Column 1 is "with a mortgage"; the first bracket (under $100) is mostly uninsured homes and is left out.
  const homes = row.slice(2).map((n) => n ?? 0)
  const total = homes.reduce((a, b) => a + b, 0)
  return total ? { mean: homes.reduce((sum, n, i) => sum + n * BRACKET_MEANS[i], 0) / total, homes: total } : null
}

function detachedFactor(types) {
  if (!types?.[0]) return 1
  const share = (...at) => at.reduce((sum, i) => sum + (types[i] ?? 0), 0) / types[0]
  return 1 / (1 - share(1, 2) * (1 - OTHER_TYPES.twoToFour) - share(3, 4, 5, 6) * (1 - OTHER_TYPES.fivePlus) - share(7, 8) * (1 - OTHER_TYPES.mobile))
}

export async function insuranceLevels() {
  const premiumColumns = [E(2), ...Array.from({ length: 12 }, (_, i) => E(i + 3))]
  const typeColumns = [E(2), ...[5, 6, 7, 8, 9, 10, 11, 12].map(E)]
  const load = async (level) => {
    const [p1, p5, t1, t5, v1, v5] = await Promise.all([
      table('b25141', level, premiumColumns, LATEST), table('b25141', level, premiumColumns),
      table('b25032', level, typeColumns, LATEST), table('b25032', level, typeColumns),
      table('b25097', level, [E(2)], LATEST), table('b25097', level, [E(2)]),
    ])
    const types = (id) => (t1.get(id)?.[0] ? t1.get(id) : t5.get(id))
    return { p1, p5, types, v1: (id) => v1.get(id)?.[0] || null, v5: (id) => v5.get(id)?.[0] || null }
  }
  const [us, st, co] = [await load('us'), await load('state'), await load('county')]

  const nation = { premium: mean(us.p1.get('')).mean * detachedFactor(us.types('')), value: us.v1('') }
  const states = new Map()
  for (const [id, row] of st.p1) {
    const [now, before] = [mean(row).mean, mean(st.p5.get(id)).mean]
    states.set(id, { premium: now * detachedFactor(st.types(id)), value: st.v1(id), growth: now / before, valueGrowth: st.v1(id) / st.v5(id) })
  }
  const counties = new Map()
  for (const [id, old] of co.p5) {
    const state = states.get(id.slice(0, 2))
    if (!state) continue
    const recent = co.p1.get(id)?.[0] && co.v1(id) ? mean(co.p1.get(id)) : null
    const found = recent ?? mean(old)
    if (!found) continue
    const premium = found.mean * detachedFactor(co.types(id)) * (recent ? 1 : state.growth)
    const value = recent ? co.v1(id) : co.v5(id) ? co.v5(id) * state.valueGrowth : state.value
    counties.set(id, { premium: (found.homes * premium + SHRINK * state.premium) / (found.homes + SHRINK), value })
  }
  const round = ({ premium, value }) => [Math.round(premium), Math.round(value / 100) * 100]
  const all = (map) => new Map([...map].map(([k, v]) => [k, round(v)]))
  return { nation: round(nation), states: all(states), counties: all(counties) }
}
