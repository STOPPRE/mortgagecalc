'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { compareGrowth, describeOutcome } from '@/engine/growth'
import { accentOf } from '@/components/suite/calculators'
import { Colophon } from '@/components/suite/Colophon'
import { CopyLink } from '@/components/suite/CopyLink'
import { moneyWhole } from '@/components/suite/format'
import { Masthead } from '@/components/suite/Masthead'
import { Breakdown, ScenarioFigures } from './Breakdown'
import { Finding } from './Finding'
import { GrowthChart } from './GrowthChart'
import { Hero } from './Hero'
import { cloneState, DEFAULT_STATE, validate, type FormState, type TypedScenario } from './inputs'
import { Schedule } from './Schedule'
import { decodeState, encodeState, STORAGE_KEY } from './share'
import { TermsForm } from './TermsForm'

/** A shared link wins, then the last visit. */
function readSaved(): FormState | null {
  const linked = decodeState(location.hash)
  if (linked) return linked
  // Private windows can refuse storage.
  try { return decodeState(localStorage.getItem(STORAGE_KEY) ?? '') } catch { return null }
}

/** What someone typed in the example's boxes before this script was here. */
function readTyped(state: FormState): FormState {
  const typed = (id: string, have: string) => {
    const box = document.getElementById(id)
    return box instanceof HTMLInputElement && box.value !== box.defaultValue ? box.value.replace(/,/g, '') : have
  }
  const [first, second] = state.scenarios
  return {
    ...state,
    years: typed('years', state.years),
    scenarios: [
      { name: typed('name0', first.name), rate: typed('rate0', first.rate), start: typed('shared-start', first.start), monthly: typed('shared-monthly', first.monthly) },
      { ...second, name: typed('name1', second.name), rate: typed('rate1', second.rate) },
    ],
  }
}

function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

export function Growth() {
  const [state, setState] = useState<FormState>(DEFAULT_STATE)
  /** Goes up when saved numbers arrive, so that the results start from those and don't count up from the example. */
  const [edition, setEdition] = useState(0)
  const latest = useRef(state)
  const loaded = useRef(false)

  useLayoutEffect(() => {
    const open = (saved: FormState) => {
      setState(saved)
      setEdition((n) => n + 1)
      // A link has done its job once it is open. Left there, it would undo later changes when the page is loaded again.
      if (location.hash.length > 1) history.replaceState(history.state, '', location.pathname + location.search)
    }
    // React runs this twice while developing, and by then the link is gone.
    if (!loaded.current) {
      loaded.current = true
      const saved = readSaved()
      if (saved) open(saved)
      else setState(readTyped)
      delete document.documentElement.dataset.restoring
    }
    const onHash = () => {
      const linked = decodeState(location.hash)
      if (linked) open(linked)
    }
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])

  const { errors, values } = useMemo(() => validate(state), [state])
  // While a field is being corrected the results hold their last valid frame.
  const [held, setHeld] = useState(values)
  if (values && values !== held) setHeld(values)
  const shown = values ?? held
  const model = useMemo(() => (shown ? compareGrowth(shown) : null), [shown])

  useEffect(() => {
    latest.current = state
    if (state === DEFAULT_STATE) return
    const timer = setTimeout(() => {
      try { localStorage.setItem(STORAGE_KEY, encodeState(state)) } catch {}
    }, 300)
    return () => clearTimeout(timer)
  }, [state])

  const onChange = useCallback((patch: Partial<FormState>) => setState((now) => ({ ...now, ...patch })), [])
  const onScenarioChange = useCallback((index: number, patch: Partial<TypedScenario>) => setState((now) => ({
    ...now, scenarios: now.scenarios.map((scenario, i) => (i === index ? { ...scenario, ...patch } : scenario)),
  })), [])
  const onReset = useCallback(() => setState(cloneState(DEFAULT_STATE)), [])
  const getUrl = useCallback(() => `${location.origin}${location.pathname}#${encodeState(latest.current)}`, [])

  const announcement = useDebounced(model ? describeOutcome(model, moneyWhole) : '', 900)
  const stale = values === null

  return (
    <div className="page" id="top">
      <a className="skip-link" href="#results">Skip to the results</a>
      <Masthead here="growth" tagline="Monthly compounding · No sign-in">
        <CopyLink getUrl={getUrl} />
      </Masthead>

      <main data-accent={accentOf('growth')}>
        <Hero />

        <div className="workspace restorable">
          <TermsForm state={state} errors={errors} onChange={onChange} onScenarioChange={onScenarioChange} onReset={onReset} />

          <div className="results" id="results" tabIndex={-1}>
            <p className="visually-hidden" role="status">{announcement}</p>
            {stale && (
              <p className="notice" role="alert">
                {model ? 'Showing the last valid forecast. Correct the highlighted field to update it.' : 'Correct the highlighted fields to see a forecast.'}
              </p>
            )}
            {model && (
              <div className={stale ? 'results-body is-stale' : 'results-body'} key={edition}>
                <Finding model={model} />
                {model.hasMoney && (
                  <>
                    <GrowthChart model={model} />
                    <ScenarioFigures model={model} />
                    <Breakdown model={model} />
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {model?.hasMoney && <div className="restorable"><Schedule model={model} /></div>}
      </main>

      <Colophon credit="Your numbers stay in this browser.">
        <ul>
          <li>Returns compound monthly: the annual return divided by twelve, applied each month.</li>
          <li>Contributions are added at the end of each month and stay the same throughout.</li>
          <li>With inflation on, every figure is in today’s dollars, including the money put in. Inflation is treated as an annual rate.</li>
          <li>Taxes, fees and changing returns are not modeled.</li>
        </ul>
      </Colophon>
    </div>
  )
}
