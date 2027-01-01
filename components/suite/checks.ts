import { toNumber } from './typed'

const MOST = 1_000_000_000

/** A number, or what is wrong with the text. */
export type Checked = { value: number; error?: undefined } | { value?: undefined; error: string }

/** Empty counts as nothing at all. */
export function checkMoney(text: string, label: string): Checked {
  if (text === '') return { value: 0 }
  const value = toNumber(text)
  if (!Number.isFinite(value) || value < 0) return { error: `Enter ${label} as a dollar amount.` }
  if (value > MOST) return { error: 'Enter an amount up to $1,000,000,000.' }
  return { value }
}

export function checkRange(text: string, { min, max }: { min: number; max: number }, message: string): Checked {
  const value = toNumber(text)
  if (!Number.isFinite(value) || value < min || value > max) return { error: message }
  return { value }
}
