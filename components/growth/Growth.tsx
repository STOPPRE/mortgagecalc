'use client'

import { useCallback, useMemo } from 'react'
import { compareGrowth, describeOutcome } from '@/engine/growth'
import { accentOf } from '@/components/suite/calculators'
import { Colophon } from '@/components/suite/Colophon'
import { CopyLink } from '@/components/suite/CopyLink'
import { moneyWhole } from '@/components/suite/format'
import { Masthead } from '@/components/suite/Masthead'
import { typedEarly, useDebounced, useHeld, useSavedForm, type Saving } from '@/components/suite/use-saved-form'
import { Breakdown, ScenarioFigures } from './Breakdown'
import { Finding } from './Finding'
import { GrowthChart } from './GrowthChart'
import { GrowthHero } from './Hero'
import { cloneState, DEFAULT_STATE, validate, type FormState, type TypedScenario } from './inputs'
import { GrowthSchedule } from './Schedule'
import { decodeState, encodeState, STORAGE_KEY } from './share'
import { TermsForm } from './TermsForm'

const SAVING: Saving<FormState> = {
  key: STORAGE_KEY, example: DEFAULT_STATE, encode: encodeState, decode: decodeState,
  typed: (state) => {
    const [first, second] = state.scenarios
    return {
      ...state,
      years: typedEarly('years', state.years),
      scenarios: [
        { name: typedEarly('name0', first.name), rate: typedEarly('rate0', first.rate), start: typedEarly('shared-start', first.start), monthly: typedEarly('shared-monthly', first.monthly) },
        { ...second, name: typedEarly('name1', second.name), rate: typedEarly('rate1', second.rate) },
      ],
    }
  },
}

export function Growth() {
  const { state, setState, edition, getUrl } = useSavedForm(SAVING)
  const { errors, values } = useMemo(() => validate(state), [state])
  // While a field is being corrected the results hold their last valid frame.
  const shown = useHeld(values)
  const model = useMemo(() => (shown ? compareGrowth(shown) : null), [shown])

  const onChange = useCallback((patch: Partial<FormState>) => setState((now) => ({ ...now, ...patch })), [setState])
  const onScenarioChange = useCallback((index: number, patch: Partial<TypedScenario>) => setState((now) => ({
    ...now, scenarios: now.scenarios.map((scenario, i) => (i === index ? { ...scenario, ...patch } : scenario)),
  })), [setState])
  const onReset = useCallback(() => setState(cloneState(DEFAULT_STATE)), [setState])

  const announcement = useDebounced(model ? describeOutcome(model, moneyWhole) : '', 900)
  const stale = values === null

  return (
    <div className="page" id="top">
      <a className="skip-link" href="#results">Skip to the results</a>
      <Masthead here="growth" tagline="Monthly compounding · No sign-in">
        <CopyLink getUrl={getUrl} />
      </Masthead>

      <main data-accent={accentOf('growth')}>
        <GrowthHero />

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

        {model?.hasMoney && <div className="restorable"><GrowthSchedule model={model} /></div>}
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
