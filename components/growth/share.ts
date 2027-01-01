/**
 * Turning the form state into a link and back. The state travels in the URL
 * fragment (after #), which browsers do not send to the server.
 * Everything read back is treated as untrusted text and re-sanitised.
 */
import { sanitizeMoney, sanitizeRate } from '@/components/suite/typed'
import { DEFAULT_STATE, cloneState, sanitizeName, sanitizeYears, type FormState } from './inputs'

export const STORAGE_KEY = 'fincast.growth'

export function encodeState(state: FormState): string {
  const params = new URLSearchParams()
  params.set('y', state.years)
  params.set('l', state.linked ? '1' : '0')
  params.set('io', state.inflationOn ? '1' : '0')
  params.set('i', state.inflation)
  state.scenarios.forEach((scenario, index) => {
    const n = index + 1
    params.set(`n${n}`, scenario.name)
    params.set(`s${n}`, scenario.start)
    params.set(`m${n}`, scenario.monthly)
    params.set(`r${n}`, scenario.rate)
  })
  return params.toString()
}

/** Reads the part of an address after the #, with or without it. Null when that holds no numbers of ours. */
export function decodeState(fragment: string): FormState | null {
  const text = fragment.replace(/^#/, '')
  if (!text) return null
  const params = new URLSearchParams(text)
  if (!params.has('y') && !params.has('r1') && !params.has('r2')) return null
  return stateFromLookup((key) => params.get(key))
}

function stateFromLookup(get: (key: string) => string | null): FormState {
  const state = cloneState(DEFAULT_STATE)
  const read = <T,>(key: string, clean: (raw: string) => T, fallback: T): T => {
    const raw = get(key)
    return raw == null ? fallback : clean(raw)
  }
  state.years = read('y', sanitizeYears, state.years)
  state.linked = read('l', (v) => v !== '0', state.linked)
  state.inflationOn = read('io', (v) => v === '1', state.inflationOn)
  state.inflation = read('i', (v) => sanitizeRate(v, { allowNegative: false }), state.inflation)
  state.scenarios = state.scenarios.map((scenario, index) => {
    const n = index + 1
    return {
      name: read(`n${n}`, sanitizeName, scenario.name),
      start: read(`s${n}`, sanitizeMoney, scenario.start),
      monthly: read(`m${n}`, sanitizeMoney, scenario.monthly),
      rate: read(`r${n}`, sanitizeRate, scenario.rate),
    }
  })
  return state
}
