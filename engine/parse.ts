/** Reading numbers people type or paste. Anything ambiguous is rejected, never guessed at. */

const SUFFIX: Record<string, number> = { k: 1e3, m: 1e6 }
/** What can stand between groups of three digits: a comma or some kind of space. A tab stands between two cells of a table. */
const GAP = '[, \\u00a0\\u2009\\u202f]'
const GAPS = new RegExp(GAP, 'g')
const AMOUNT = new RegExp(`^(\\d{1,3}(?:${GAP}\\d{3})+|\\d+)?(\\.\\d*)?\\s*([km])?$`)

/** "$1,250.50", "120k", "1.2M", "60 000", " 95000 " -> number. null for anything that isn't clearly one amount. */
export function parseMoney(text: string): number | null {
  const s = text.trim().replace(/^\$\s*/, '').toLowerCase()
  // Much of the world writes sixty thousand this way. Here it could also be sixty dollars.
  if (/^[1-9]\d{0,2}\.\d{3}$/.test(s)) return null
  // Commas and spaces count only as proper thousands separators, so "12,5" is an error and not 125. Someone who types
  // "1 250 000" has both in it by the end, because a dollar box puts its own comma in the first half.
  const m = AMOUNT.exec(s)
  if (!m || (!m[1] && !/\d/.test(m[2] ?? ''))) return null
  const n = Number((m[1] ?? '0').replace(GAPS, '') + (m[2] ?? '')) * (m[3] ? SUFFIX[m[3]] : 1)
  // Whole cents, as it will be shown. "4.03k" would otherwise be 4030.0000000000005.
  const cents = Math.round(n * 100)
  return Number.isFinite(cents) ? cents / 100 : null
}

/** "6.5", "6.5%", " .5 % " -> 6.5, and "6 7/8" -> 6.875. Stays in percent. */
export function parsePercent(text: string): number | null {
  const s = text.trim().replace(/\s*%$/, '')
  const [, whole, top, bottom] = (/^(\d+)[\s-]+(\d+)\/(\d+)$/.exec(s) ?? []).map(Number)
  if (top < bottom) return whole + top / bottom
  return /^(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : null
}

/** "60.000" -> "60,000" and "6,875" -> "6.875": the same number, for someone who learned commas and points the other way around. */
export const otherMarks = (text: string) => text.replace(/[.,]/g, (c) => (c === ',' ? '.' : ','))

/** Adds thousands separators while someone is typing, leaving the decimals alone. */
export function groupDigits(text: string): string {
  const cleaned = text.replace(/[^\d.kKmM]/g, '')
  const dot = cleaned.indexOf('.')
  const whole = (dot === -1 ? cleaned : cleaned.slice(0, dot)).replace(/^0+(?=\d)/, '')
  const rest = dot === -1 ? '' : '.' + cleaned.slice(dot + 1).replace(/\./g, '')
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + rest
}

/** What was put in to get from one text to the next. */
function added(was: string, text: string): string {
  let [start, end] = [0, 0]
  while (start < text.length && text[start] === was[start]) start++
  while (end < Math.min(text.length, was.length) - start && text.at(-1 - end) === was.at(-1 - end)) end++
  return text.slice(start, text.length - end)
}

/** Nobody put in a comma or a space to get from one text to the next. */
const onlyDigits = (was: string, text: string) => added(was, text).search(GAP) < 0

/** `ours`: the commas or spaces in it are the box's own. */
function tidied(text: string, ours: boolean): string {
  // Letters alone never get in, and a dollar sign alone is an empty box.
  if (!/\d/.test(text)) return text.replace(/[a-z]|^\$$/gi, '')
  const tidy = `$${groupDigits(text)}`
  if (parseMoney(text) !== null) return /\s$/.test(text) ? text : tidy
  return ours && /^\$?\d*\.?\d*[km]?$/i.test(text.replace(GAPS, '')) ? tidy : text
}

/**
 * What a dollar box shows once `was` has been changed to `text`. The box's own commas move as digits come and go.
 * Anything else someone puts in stays where they put it, so that nothing is dropped and then read as another amount.
 */
export const tidyMoney = (text: string, was: string): string => tidied(text, was === `$${groupDigits(was)}` && onlyDigits(was, text))

/** The same for all the texts a box has had, when nothing moved its commas in between. Typed ones become its own once the number is whole. */
export function tidyLate(texts: string[]): string {
  let ours = true
  // After a space at the end there is more to come: "60 0" isn't $600.
  const whole = (text: string) => parseMoney(text) !== null && !/\s$/.test(text)
  for (let i = 1; i < texts.length; i++) ours = whole(texts[i]) || (ours && onlyDigits(texts[i - 1], texts[i]))
  return tidied(texts[texts.length - 1], ours)
}
