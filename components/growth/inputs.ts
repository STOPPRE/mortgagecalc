/**
 * Form state: defaults, text sanitising and validation. Pure functions, no DOM.
 * Every field is held as the text the person typed; validate() turns it into numbers.
 */

import { GROWTH_LIMITS, type GrowthInput } from '@/engine/growth'
import { toNumber } from '@/components/suite/typed'

export const LIMITS = { ...GROWTH_LIMITS, name: { max: 40 } }

export interface TypedScenario {
  name: string
  start: string
  monthly: string
  rate: string
}

export interface FormState {
  years: string
  /** Both scenarios use the first one's amounts. */
  linked: boolean
  inflationOn: boolean
  inflation: string
  scenarios: TypedScenario[]
}

export const DEFAULT_STATE: FormState = Object.freeze({
  years: '20',
  linked: true,
  inflationOn: false,
  inflation: '3',
  scenarios: [
    { name: 'Scenario 1', start: '10000', monthly: '500', rate: '5' },
    { name: 'Scenario 2', start: '10000', monthly: '500', rate: '8' },
  ],
})

export function cloneState(state: FormState): FormState {
  return { ...state, scenarios: state.scenarios.map((s) => ({ ...s })) }
}

/** Digits only, at most two of them. */
export function sanitizeYears(raw: string) {
  return raw.replace(/\D/g, '').slice(0, 2)
}

export function sanitizeName(raw: string) {
  // Strip control characters, keep the rest as typed.
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, LIMITS.name.max)
}

type Checked = { value: number; error?: undefined } | { value?: undefined; error: string }

function checkMoney(text: string, label: string): Checked {
  if (text === '') return { value: 0 }
  const value = toNumber(text)
  if (!Number.isFinite(value) || value < 0) return { error: `Enter ${label} as a dollar amount.` }
  if (value > LIMITS.money.max) return { error: 'Enter an amount up to $1,000,000,000.' }
  return { value }
}

function checkRange(text: string, { min, max }: { min: number; max: number }, message: string): Checked {
  const value = toNumber(text)
  if (!Number.isFinite(value) || value < min || value > max) return { error: message }
  return { value }
}

/** `values` is null while any field is invalid. */
export function validate(state: FormState): { errors: Record<string, string>; values: GrowthInput | null } {
  const errors: Record<string, string> = {}

  const yearsNumber = toNumber(state.years)
  let years = NaN
  if (!Number.isInteger(yearsNumber) || yearsNumber < LIMITS.years.min || yearsNumber > LIMITS.years.max) {
    errors.years = `Enter a whole number of years from ${LIMITS.years.min} to ${LIMITS.years.max}.`
  } else {
    years = yearsNumber
  }

  let inflationPct = 0
  if (state.inflationOn) {
    const result = checkRange(
      state.inflation,
      LIMITS.inflation,
      `Enter an inflation rate from ${LIMITS.inflation.min}% to ${LIMITS.inflation.max}%.`,
    )
    if (result.error) errors.inflation = result.error
    else inflationPct = result.value ?? 0
  }

  const scenarios = state.scenarios.map((scenario, index) => {
    const source = state.linked ? state.scenarios[0] : scenario
    const amountsKey = state.linked ? 0 : index
    const start = checkMoney(source.start, 'the starting amount')
    const monthly = checkMoney(source.monthly, 'the monthly contribution')
    const rate = checkRange(
      scenario.rate,
      LIMITS.rate,
      `Enter a return from −${Math.abs(LIMITS.rate.min)}% to ${LIMITS.rate.max}%.`,
    )
    if (start.error) errors[`start${amountsKey}`] = start.error
    if (monthly.error) errors[`monthly${amountsKey}`] = monthly.error
    if (rate.error) errors[`rate${index}`] = rate.error
    return {
      name: scenario.name.trim() || `Scenario ${index + 1}`,
      start: start.value ?? 0,
      monthly: monthly.value ?? 0,
      ratePct: rate.value ?? 0,
    }
  })

  if (Object.keys(errors).length > 0) return { errors, values: null }
  return { errors, values: { years, inflationPct, scenarios: scenarios as GrowthInput['scenarios'] } }
}
