/** Dollar amounts in words the page, the charts and the agent tools all share. */

export const usd = (n: number) => `${n < -0.5 ? '-' : ''}$${Math.round(Math.abs(n)).toLocaleString('en-US')}`

/** "a $310,000 home", but "an $800,000 home": the way the amount is said. */
export const aSum = (text: string) => `${/^\$(8|1[18](?!\d))/.test(text) ? 'an' : 'a'} ${text}`

export const capital = (text: string) => text[0].toUpperCase() + text.slice(1)

/** "$340k", "$1.25M": for axes and tight spots. */
export function usdShort(n: number): string {
  if (n >= 999_500) return `$${Number((n / 1e6).toFixed(2))}M`
  if (n >= 1_000) return `$${Number((n / 1e3).toFixed(n < 10_000 ? 1 : 0))}k`
  return `$${Math.round(n)}`
}

/** 0.0695 -> "6.95%" */
export const percent = (fraction: number, digits = 2) => `${(fraction * 100).toFixed(digits)}%`

/** 0.36 -> "36%", 0.495 -> "49.5%": only the decimals it has. */
export const share = (fraction: number) => `${Number((fraction * 100).toFixed(1))}%`

/** 76 -> "6 years 4 months" */
export function span(months: number): string {
  const [y, m] = [Math.floor(months / 12), months % 12]
  const say = (n: number, unit: string) => (n ? `${n} ${unit}${n === 1 ? '' : 's'}` : '')
  return [say(y, 'year'), say(m, 'month')].filter(Boolean).join(' ') || '0 months'
}

/** 53_900_000 -> "53.9 million" */
export function count(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')} million`
  return Math.round(n).toLocaleString('en-US')
}

/** A place's name as it stands in a sentence: "in Austin, TX", but "in the United States". */
export const inWords = (place: string) => (/^(United States|District of Columbia)$/.test(place) ? `the ${place}` : place)

/** "Clay County", "Clay County and Platte County", "Clay, Platte and Cass": the way people write a list. */
export const listed = (all: string[]) => [all.slice(0, -1).join(', '), ...all.slice(-1)].filter(Boolean).join(' and ')
