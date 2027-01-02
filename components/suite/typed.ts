/** What may be typed in a number box, and how it looks when nobody is typing. Shared by every calculator. */

/** Keep digits and one decimal point with at most two decimals. No sign, no letters. */
export function sanitizeMoney(raw: string) {
  const cleaned = raw.replace(/[^\d.]/g, '')
  const [whole, ...rest] = cleaned.split('.')
  const trimmedWhole = whole.replace(/^0+(?=\d)/, '').slice(0, 10)
  if (rest.length === 0) return trimmedWhole
  return `${trimmedWhole || '0'}.${rest.join('').slice(0, 2)}`
}

/** Keep an optional leading minus, digits and one decimal point with at most two decimals. */
export function sanitizeRate(raw: string, { allowNegative = true } = {}) {
  const text = raw.replace(/−/g, '-')
  const negative = allowNegative && text.trim().startsWith('-')
  const cleaned = text.replace(/[^\d.]/g, '')
  const [whole, ...rest] = cleaned.split('.')
  const body = rest.length === 0 ? whole.slice(0, 3) : `${whole.slice(0, 3)}.${rest.join('').slice(0, 2)}`
  return `${negative ? '-' : ''}${body}`
}

/** "1234567.5" -> "1,234,567.5" for display in a field that is not being edited. */
export function groupThousands(text: string) {
  if (text === '') return ''
  const [whole, decimals] = text.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return decimals === undefined ? grouped : `${grouped}.${decimals}`
}

export function toNumber(text: string): number {
  if (text === '' || text === '-' || text === '.' || text === '-.') return NaN
  return Number(text)
}
