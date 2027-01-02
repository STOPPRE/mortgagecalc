'use client'

import { useCallback, useMemo } from 'react'
import { compareStart, describeStart } from '@/engine/start'
import { accentOf } from '@/components/suite/calculators'
import { Colophon } from '@/components/suite/Colophon'
import { CopyLink } from '@/components/suite/CopyLink'
import { moneyWhole } from '@/components/suite/format'
import { Hero } from '@/components/suite/Hero'
import { Masthead } from '@/components/suite/Masthead'
import { TimeChart } from '@/components/suite/TimeChart'
import { typedEarly, useDebounced, useHeld, useSavedForm, type Saving } from '@/components/suite/use-saved-form'
import { AgesForm } from './AgesForm'
import { decodeState, DEFAULT_STATE, encodeState, validate, type FormState } from './inputs'
import { Finding, PutIn, SaverFigures, Waiting } from './Results'
import { StartSchedule } from './StartSchedule'

const SAVING: Saving<FormState> = {
  key: 'fincast.early-or-late', example: DEFAULT_STATE, encode: encodeState, decode: decodeState,
  typed: (state) => ({
    ...state,
    ...Object.fromEntries((['from', 'stop', 'lateFrom', 'end', 'monthly', 'rate'] as const).map((id) => [id, typedEarly(id, state[id])])),
  }),
}

export function Start() {
  const { state, setState, edition, getUrl } = useSavedForm(SAVING)
  const { errors, values } = useMemo(() => validate(state), [state])
  const shown = useHeld(values)
  const model = useMemo(() => (shown ? compareStart(shown) : null), [shown])
  const onReset = useCallback(() => setState({ ...DEFAULT_STATE }), [setState])
  const announcement = useDebounced(model ? describeStart(model, moneyWhole) : '', 900)
  const stale = values === null

  return (
    <div className="page" id="top">
      <a className="skip-link" href="#results">Skip to the results</a>
      <Masthead here="early" tagline="Monthly compounding · No sign-in">
        <CopyLink getUrl={getUrl} />
      </Masthead>

      <main data-accent={accentOf('early')}>
        <Hero
          eyebrow="Time in the market · Two savers" title="Start early," accented="or start late." caption="Ten years / or thirty"
          study={<>
            <path className="hero-wash" d="M16,226 C60,220 92,206 108,190 C220,176 310,120 384,26 L384,226 Z" fill="url(#hero-wash)" />
            <path className="hero-path hero-path-slate" d="M108,226 C210,214 310,160 384,62" />
            <path className="hero-path hero-path-gold" d="M16,226 C60,220 92,206 108,190 C220,176 310,120 384,26" stroke="url(#hero-gold)" />
          </>}
          dots={<>
            <span className="hero-dot hero-dot-start" />
            <span className="hero-dot hero-dot-slate" style={{ top: '24.8%' }} />
            <span className="hero-dot hero-dot-gold" />
          </>}
        >
          One saver invests for a few years and stops. The other waits, then keeps going. FinCast shows who ends with more, and what the wait costs.
        </Hero>

        <div className="workspace restorable">
          <AgesForm state={state} errors={errors} setState={setState} onReset={onReset} />
          <div className="results" id="results" tabIndex={-1}>
            <p className="visually-hidden" role="status">{announcement}</p>
            {stale && (
              <p className="notice" role="alert">
                {model ? 'Showing the last valid comparison. Correct the highlighted field to update it.' : 'Correct the highlighted fields to see a comparison.'}
              </p>
            )}
            {model && (
              <div className={stale ? 'results-body is-stale' : 'results-body'} key={edition}>
                <Finding model={model} />
                {model.hasMoney && (
                  <>
                    <TimeChart
                      lines={[
                        { name: 'Late', points: model.late.points, value: moneyWhole(model.late.summary.finalBalance) },
                        { name: 'Early', points: model.early.points, value: moneyWhole(model.early.summary.finalBalance) },
                      ]}
                      years={model.years} maxBalance={model.maxBalance} age={model.early.from}
                      title="Fig. 01 — Balance by age" basis={model.real ? `Dollars of age ${model.early.from}` : 'Future dollars'}
                      label="Inspect balances by age. Use the arrow keys." testId="start-chart"
                    />
                    <SaverFigures model={model} />
                    <PutIn model={model} />
                    <Waiting model={model} />
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {model?.hasMoney && <div className="restorable"><StartSchedule model={model} /></div>}
      </main>

      <Colophon credit="Your numbers stay in this browser.">
        <ul>
          <li>Returns compound monthly: the yearly return divided by twelve, applied each month.</li>
          <li>Each saver adds the same amount at the end of every month, from the birthday they start to the one they stop.</li>
          <li>Early leaves the money invested after stopping. Nobody takes anything out.</li>
          <li>With inflation on, every figure is in the dollars of the day Early starts, including the money put in.</li>
          <li>Taxes, fees and changing returns are not modeled.</li>
        </ul>
      </Colophon>
    </div>
  )
}
