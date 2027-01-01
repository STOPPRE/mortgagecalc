import type { Dispatch, SetStateAction } from 'react'
import { PAYOFF_LIMITS } from '@/engine/payoff'
import { NumberField, Switch } from '@/components/suite/Fields'
import { sanitizeMoney } from '@/components/suite/typed'
import { sanitizeYears, switchTerms, unsignedRate, validate, type FormState } from './inputs'

const RATE_SLIDER = { min: 0, max: 30, step: 0.25 }
const YEARS_SLIDER = { ...PAYOFF_LIMITS.years, step: 1 }
const EXTRA_SLIDER = { min: 0, max: 1000, step: 25 }

export function LoanForm({ state, errors, setState, onReset }: {
  state: FormState
  errors: ReturnType<typeof validate>['errors']
  setState: Dispatch<SetStateAction<FormState>>
  onReset: () => void
}) {
  const box = (id: Exclude<keyof FormState, 'byPayment'>) => ({
    id, value: state[id], error: errors[id], onChange: (text: string) => setState((now) => ({ ...now, [id]: text })),
  })
  const dollars = { prefix: '$', grouped: true, sanitize: sanitizeMoney }
  return (
    <form className="terms" aria-labelledby="terms-title" onSubmit={(event) => event.preventDefault()}>
      <p className="eyebrow">01 &mdash; The loan</p>
      <h2 id="terms-title" className="terms-title">What you owe.</h2>

      <fieldset className="fieldset">
        <legend className="visually-hidden">The loan</legend>
        <NumberField {...box('balance')} {...dollars} label="Owed today" />
        <NumberField {...box('rate')} label="Yearly interest rate" suffix="%" sanitize={unsignedRate} slider={RATE_SLIDER} />
        {state.byPayment
          ? <NumberField {...box('payment')} {...dollars} label="Monthly payment" />
          : <NumberField {...box('years')} label="Years left" suffix="yrs" inputMode="numeric" sanitize={sanitizeYears} slider={YEARS_SLIDER} />}
        <Switch
          id="byPayment" label="I know my payment instead" help="Leave out taxes and insurance if your payment includes them."
          checked={state.byPayment} onChange={(on) => setState((now) => switchTerms(now, on))}
        />
      </fieldset>

      <fieldset className="scenario">
        <legend className="visually-hidden">Paying extra</legend>
        <NumberField {...box('extraMonthly')} {...dollars} label="Extra every month" slider={EXTRA_SLIDER} />
        <NumberField {...box('extraNow')} {...dollars} label="One-time extra, today" />
      </fieldset>

      <button type="button" className="button text" onClick={onReset}>Reset to the example</button>
    </form>
  )
}
