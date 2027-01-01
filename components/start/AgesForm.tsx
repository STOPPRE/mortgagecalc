import type { Dispatch, SetStateAction } from 'react'
import { NumberField, Switch } from '@/components/suite/Fields'
import { SeriesKey } from '@/components/suite/SeriesKey'
import { sanitizeMoney, sanitizeRate } from '@/components/suite/typed'
import { sanitizeAge, unsignedRate, type Box, type FormState, type validate } from './inputs'

const RATE_SLIDER = { min: 0, max: 15, step: 0.25 }
const LATE_SLIDER = { min: 18, max: 70, step: 1 }
const signedRate = (raw: string) => sanitizeRate(raw)

export function AgesForm({ state, errors, setState, onReset }: {
  state: FormState
  errors: ReturnType<typeof validate>['errors']
  setState: Dispatch<SetStateAction<FormState>>
  onReset: () => void
}) {
  const change = (patch: Partial<FormState>) => setState((now) => ({ ...now, ...patch }))
  const box = (id: Box) => ({ id, value: state[id], error: errors[id], onChange: (text: string) => change({ [id]: text }) })
  const age = { inputMode: 'numeric' as const, sanitize: sanitizeAge }
  const dollars = { prefix: '$', grouped: true, sanitize: sanitizeMoney }
  return (
    <form className="terms" aria-labelledby="terms-title" onSubmit={(event) => event.preventDefault()}>
      <p className="eyebrow">01 &mdash; The savers</p>
      <h2 id="terms-title" className="terms-title">Two ways to save.</h2>

      <fieldset className="scenario">
        <legend className="visually-hidden">Early</legend>
        <p className="scenario-head scenario-name"><SeriesKey series={1} />Early</p>
        <div className="pair">
          <NumberField {...box('from')} {...age} label="Starts at age" />
          <NumberField {...box('stop')} {...age} label="Stops at age" />
        </div>
      </fieldset>

      <fieldset className="scenario">
        <legend className="visually-hidden">Late</legend>
        <p className="scenario-head scenario-name"><SeriesKey series={0} />Late</p>
        <NumberField {...box('lateFrom')} {...age} label="Starts at age, and keeps going" slider={LATE_SLIDER} />
        {!state.same && <NumberField {...box('lateMonthly')} {...dollars} label="Late invests every month" />}
      </fieldset>

      <fieldset className="fieldset">
        <legend className="visually-hidden">Amounts and time</legend>
        <NumberField {...box('monthly')} {...dollars} label={state.same ? 'Invested every month' : 'Early invests every month'} />
        <Switch id="same" label="Same amount for both" checked={state.same} onChange={(same) => change({ same })} />
        <NumberField {...box('end')} {...age} label="Compare at age" />
        <NumberField {...box('rate')} label="Yearly return" suffix="%" sanitize={signedRate} slider={RATE_SLIDER} />
        <Switch
          id="inflationOn" label="Adjust for inflation" help="Shows every figure in the dollars of the day Early starts."
          checked={state.inflationOn} onChange={(inflationOn) => change({ inflationOn })}
        />
        {state.inflationOn && <NumberField {...box('inflation')} label="Yearly inflation" suffix="%" sanitize={unsignedRate} />}
      </fieldset>

      <button type="button" className="button text" onClick={onReset}>Reset to the example</button>
    </form>
  )
}
