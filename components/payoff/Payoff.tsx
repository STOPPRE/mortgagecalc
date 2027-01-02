'use client'

import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { comparePayoff, describePayoff } from '@/engine/payoff'
import { usDay } from '@/engine/rates'
import { accentOf } from '@/components/suite/calculators'
import { Colophon } from '@/components/suite/Colophon'
import { CopyLink } from '@/components/suite/CopyLink'
import { moneyWhole } from '@/components/suite/format'
import { Hero } from '@/components/suite/Hero'
import { Masthead } from '@/components/suite/Masthead'
import { TimeChart } from '@/components/suite/TimeChart'
import { typedEarly, useDebounced, useHeld, useSavedForm, type Saving } from '@/components/suite/use-saved-form'
import { decodeState, DEFAULT_STATE, encodeState, validate, type FormState } from './inputs'
import { LoanForm } from './LoanForm'
import { PayoffSchedule } from './PayoffSchedule'
import { AddMore, Finding, PlanFigures, TotalPaid } from './Results'
import { Payments } from './Payments'

const SAVING: Saving<FormState> = {
  key: 'fincast.payoff', example: DEFAULT_STATE, encode: encodeState, decode: decodeState,
  typed: (state) => ({
    ...state,
    ...Object.fromEntries((['balance', 'rate', 'years', 'extraMonthly', 'extraNow'] as const).map((id) => [id, typedEarly(id, state[id])])),
  }),
}

const never = () => () => {}
/** Null in the page the server made, which can be weeks old. */
const useToday = () => useSyncExternalStore(never, () => usDay(Date.now()), () => null)

export function Payoff() {
  const { state, setState, edition, getUrl } = useSavedForm(SAVING)
  const { errors, values } = useMemo(() => validate(state), [state])
  const shown = useHeld(values)
  const model = useMemo(() => (shown ? comparePayoff(shown) : null), [shown])
  const today = useToday()
  const onReset = useCallback(() => setState({ ...DEFAULT_STATE }), [setState])
  const announcement = useDebounced(model ? describePayoff(model, moneyWhole) : '', 900)
  const stale = values === null

  return (
    <div className="page" id="top">
      <a className="skip-link" href="#results">Skip to the results</a>
      <Masthead here="payoff" tagline="Any fixed-rate loan · No sign-in">
        <CopyLink getUrl={getUrl} />
      </Masthead>

      <main data-accent={accentOf('payoff')}>
        <Hero
          eyebrow="Loan payoff · Extra payments" title="Pay it off" accented="sooner." caption="One loan / two ways out"
          study={<>
            <path className="hero-wash" d="M16,26 C110,66 190,132 250,226 L16,226 Z" fill="url(#hero-wash)" />
            <path className="hero-path hero-path-slate" d="M16,26 C160,62 300,130 384,226" />
            <path className="hero-path hero-path-gold" d="M16,26 C110,66 190,132 250,226" stroke="url(#hero-gold)" />
          </>}
          dots={<>
            <span className="hero-dot hero-dot-start" style={{ top: '10.4%' }} />
            <span className="hero-dot hero-dot-slate" style={{ top: '90.4%' }} />
            <span className="hero-dot hero-dot-gold" style={{ left: '62.5%', top: '90.4%' }} />
          </>}
        >
          Enter what you owe and the rate. FinCast shows when the loan ends, what it costs in interest, and how much time and money a little extra saves.
        </Hero>

        <div className="workspace restorable">
          <LoanForm state={state} errors={errors} setState={setState} onReset={onReset} />
          <div className="results" id="results" tabIndex={-1}>
            <p className="visually-hidden" role="status">{announcement}</p>
            {stale && (
              <p className="notice" role="alert">
                {model ? 'Showing the last valid result. Correct the highlighted field to update it.' : 'Correct the highlighted fields to see a result.'}
              </p>
            )}
            {model && (
              <div className={stale ? 'results-body is-stale' : 'results-body'} key={edition}>
                <Finding model={model} today={today} />
                <TimeChart
                  lines={[
                    { name: 'As agreed', points: model.agreed.points, value: `${moneyWhole(model.agreed.interest)} interest` },
                    { name: 'Paying extra', points: model.plan.points, value: `${moneyWhole(model.plan.interest)} interest` },
                  ].slice(0, model.hasExtra ? 2 : 1)}
                  years={Math.ceil(model.agreed.months / 12)} maxBalance={model.input.balance}
                  title="Fig. 01 — Still owed" basis="After each payment"
                  label="Inspect what is still owed over time. Use the arrow keys." testId="payoff-chart"
                />
                <PlanFigures model={model} today={today} />
                <AddMore model={model} />
                <TotalPaid model={model} />
                {model.plan.months > 0 && <Payments model={model} />}
              </div>
            )}
          </div>
        </div>

        {model && <div className="restorable"><PayoffSchedule model={model} /></div>}
      </main>

      <Colophon credit="Your numbers stay in this browser.">
        <ul>
          <li>Interest is charged monthly: the yearly rate divided by twelve, on what is still owed.</li>
          <li>The next payment is due a month from today. A one-time extra is paid today.</li>
          <li>Extra money goes straight to what you owe, and the monthly payment stays the same. Ask your lender to apply it that way, and whether paying early has a fee.</li>
          <li>The rate stays the same throughout. Fees, and lenders that count interest by the day, are not modeled.</li>
        </ul>
      </Colophon>
    </div>
  )
}
