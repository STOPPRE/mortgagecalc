/** Form state: the example, what may be typed, links and validation. Pure functions, no DOM. */
import { endless, PAYOFF_LIMITS, paymentOf, type PayoffInput } from '@/engine/payoff'
import { checkMoney, checkRange } from '@/components/suite/checks'
import { money } from '@/components/suite/format'
import { sanitizeMoney, sanitizeRate, toNumber } from '@/components/suite/typed'

export interface FormState {
  balance: string
  rate: string
  /** The person knows the payment, not how long is left. */
  byPayment: boolean
  years: string
  payment: string
  extraMonthly: string
  extraNow: string
}
type Box = Exclude<keyof FormState, 'byPayment'>

export const DEFAULT_STATE: FormState = Object.freeze({
  balance: '30000', rate: '7', byPayment: false, years: '10', payment: '350', extraMonthly: '100', extraNow: '0',
})

export const sanitizeYears = (raw: string) => raw.replace(/\D/g, '').slice(0, 2)
export const unsignedRate = (raw: string) => sanitizeRate(raw, { allowNegative: false })

/** `values` is null while any field is invalid. */
export function validate(state: FormState): { errors: Partial<Record<Box, string>>; values: PayoffInput | null } {
  const errors: Partial<Record<Box, string>> = {}
  const take = (box: Box, { value, error }: ReturnType<typeof checkMoney>) => {
    if (error) errors[box] = error
    return value ?? 0
  }
  const balance = take('balance', checkMoney(state.balance, 'what you owe'))
  if (!errors.balance && balance < 1) errors.balance = 'Enter what you owe today.'
  const { rate, years } = PAYOFF_LIMITS
  const ratePct = take('rate', checkRange(state.rate, rate, `Enter a rate from ${rate.min}% to ${rate.max}%.`))
  const extraMonthly = take('extraMonthly', checkMoney(state.extraMonthly, 'the extra payment'))
  const extraNow = take('extraNow', checkMoney(state.extraNow, 'the one-time payment'))

  let terms: PayoffInput['terms'] = { years: toNumber(state.years) }
  if (state.byPayment) {
    terms = { payment: take('payment', checkMoney(state.payment, 'your monthly payment')) }
    const stuck = errors.balance || errors.rate || errors.payment ? null : endless({ balance, ratePct, terms })
    if (stuck?.why === 'interest') {
      errors.payment = stuck.interest > 0
        ? `The first month’s interest is ${money(stuck.interest)}. Enter a payment above that, or the loan never ends.`
        : 'Enter your monthly payment.'
    } else if (stuck) errors.payment = `At this payment the loan takes over ${PAYOFF_LIMITS.months / 12} years. Enter a higher one.`
  } else if (!Number.isInteger(terms.years) || terms.years < years.min || terms.years > years.max) {
    errors.years = `Enter a whole number of years from ${years.min} to ${years.max}.`
  }

  if (Object.keys(errors).length > 0) return { errors, values: null }
  return { errors, values: { balance, ratePct, terms, extraMonthly, extraNow } }
}

/** Switches between years and payment. The payment starts as the one for those years, so that nothing jumps. */
export function switchTerms(state: FormState, byPayment: boolean): FormState {
  const { values } = validate({ ...state, byPayment: false })
  const payment = byPayment && values ? String(Math.ceil(paymentOf(values) * 100 - 1e-6) / 100) : state.payment
  return { ...state, byPayment, payment }
}

const KEYS: [key: string, box: Box, clean: (raw: string) => string][] = [
  ['a', 'balance', sanitizeMoney], ['r', 'rate', unsignedRate], ['y', 'years', sanitizeYears],
  ['p', 'payment', sanitizeMoney], ['x', 'extraMonthly', sanitizeMoney], ['o', 'extraNow', sanitizeMoney],
]

/** The numbers as the part of a link after the #, which browsers don't send to the server. */
export function encodeState(state: FormState): string {
  const params = new URLSearchParams(KEYS.map(([key, box]) => [key, state[box]]))
  params.set('by', state.byPayment ? 'payment' : 'years')
  return params.toString()
}

/** Everything in a link is somebody's text, so it is cleaned like typing. Null when it holds no numbers of ours. */
export function decodeState(fragment: string): FormState | null {
  const params = new URLSearchParams(fragment.replace(/^#/, ''))
  if (!params.has('a') && !params.has('r')) return null
  const state = { ...DEFAULT_STATE, byPayment: params.get('by') === 'payment' }
  for (const [key, box, clean] of KEYS) {
    const raw = params.get(key)
    if (raw !== null) state[box] = clean(raw)
  }
  return state
}
