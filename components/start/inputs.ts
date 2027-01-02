/** Form state: the example, what may be typed, links and validation. Pure functions, no DOM. */
import { START_LIMITS, type StartInput } from '@/engine/start'
import { checkMoney, checkRange, type Checked } from '@/components/suite/checks'
import { sanitizeMoney, sanitizeRate, toNumber } from '@/components/suite/typed'

export interface FormState {
  from: string
  stop: string
  lateFrom: string
  end: string
  monthly: string
  /** Late puts in the same as Early. */
  same: boolean
  lateMonthly: string
  rate: string
  inflationOn: boolean
  inflation: string
}
export type Box = Exclude<keyof FormState, 'same' | 'inflationOn'>

export const DEFAULT_STATE: FormState = Object.freeze({
  from: '25', stop: '35', lateFrom: '35', end: '65', monthly: '300', same: true, lateMonthly: '300', rate: '7', inflationOn: false, inflation: '3',
})

export const sanitizeAge = (raw: string) => raw.replace(/\D/g, '').slice(0, 3)
export const unsignedRate = (raw: string) => sanitizeRate(raw, { allowNegative: false })

/** `values` is null while any field is invalid. */
export function validate(state: FormState): { errors: Partial<Record<Box, string>>; values: StartInput | null } {
  const errors: Partial<Record<Box, string>> = {}
  const take = (box: Box, { value, error }: Checked) => {
    if (error) errors[box] = error
    return value ?? 0
  }
  /** A whole age. Judged against another box only when that one is right. */
  const age = (box: Box, after?: Box, words?: string) => {
    const { min, max } = START_LIMITS.age
    const value = toNumber(state[box])
    if (!Number.isInteger(value) || value < min || value > max) errors[box] = `Enter a whole age from ${min} to ${max}.`
    else if (after && !errors[after] && value <= Number(state[after])) errors[box] = `Enter an age over ${Number(state[after])}, ${words}.`
    return value
  }
  const from = age('from')
  const stop = age('stop', 'from', 'when Early starts')
  const lateFrom = age('lateFrom', 'from', 'when Early starts')
  const end = age('end', 'lateFrom', 'when Late starts')
  if (!errors.end && !errors.stop && end < stop) errors.end = `Enter ${stop} or more, the age when Early stops.`

  const monthly = take('monthly', checkMoney(state.monthly, 'the monthly amount'))
  const lateMonthly = state.same ? monthly : take('lateMonthly', checkMoney(state.lateMonthly, 'the monthly amount'))
  const { rate, inflation } = START_LIMITS
  const ratePct = take('rate', checkRange(state.rate, rate, `Enter a return from −${-rate.min}% to ${rate.max}%.`))
  const inflationPct = state.inflationOn ? take('inflation', checkRange(state.inflation, inflation, `Enter an inflation rate from ${inflation.min}% to ${inflation.max}%.`)) : 0

  if (Object.keys(errors).length > 0) return { errors, values: null }
  return { errors, values: { early: { from, stop, monthly }, late: { from: lateFrom, monthly: lateMonthly }, end, ratePct, inflationPct } }
}

const KEYS: [key: string, box: Box, clean: (raw: string) => string][] = [
  ['f', 'from', sanitizeAge], ['s', 'stop', sanitizeAge], ['l', 'lateFrom', sanitizeAge], ['e', 'end', sanitizeAge],
  ['m', 'monthly', sanitizeMoney], ['n', 'lateMonthly', sanitizeMoney], ['r', 'rate', sanitizeRate], ['i', 'inflation', unsignedRate],
]

/** The numbers as the part of a link after the #, which browsers don't send to the server. */
export function encodeState(state: FormState): string {
  const params = new URLSearchParams(KEYS.map(([key, box]) => [key, state[box]]))
  params.set('same', state.same ? '1' : '0')
  params.set('io', state.inflationOn ? '1' : '0')
  return params.toString()
}

/** Everything in a link is somebody's text, so it is cleaned like typing. Null when it holds no numbers of ours. */
export function decodeState(fragment: string): FormState | null {
  const params = new URLSearchParams(fragment.replace(/^#/, ''))
  if (!params.has('f') && !params.has('l')) return null
  const state = { ...DEFAULT_STATE, same: params.get('same') !== '0', inflationOn: params.get('io') === '1' }
  for (const [key, box, clean] of KEYS) {
    const raw = params.get(key)
    if (raw !== null) state[box] = clean(raw)
  }
  return state
}
