import { NumberField, Switch, TextField } from '@/components/suite/Fields'
import { SeriesKey } from '@/components/suite/SeriesKey'
import { sanitizeMoney, sanitizeRate } from '@/components/suite/typed'
import { LIMITS, sanitizeName, sanitizeYears, type FormState, type TypedScenario } from './inputs'

type Errors = Record<string, string>
type ChangeScenario = (index: number, patch: Partial<TypedScenario>) => void

const RATE_SLIDER = { min: 0, max: 15, step: 0.25 }
const YEARS_SLIDER = { min: LIMITS.years.min, max: LIMITS.years.max, step: 1 }
const signedRate = (raw: string) => sanitizeRate(raw)
const unsignedRate = (raw: string) => sanitizeRate(raw, { allowNegative: false })

function Amounts({ index, scenario, errors, onChange, idPrefix }: {
  index: number
  scenario: TypedScenario
  errors: Errors
  onChange: ChangeScenario
  idPrefix: string
}) {
  return (
    <>
      <NumberField
        id={`${idPrefix}-start`}
        label="Starting amount"
        prefix="$"
        grouped
        value={scenario.start}
        sanitize={sanitizeMoney}
        error={errors[`start${index}`]}
        onChange={(start) => onChange(index, { start })}
      />
      <NumberField
        id={`${idPrefix}-monthly`}
        label="Monthly contribution"
        prefix="$"
        grouped
        value={scenario.monthly}
        sanitize={sanitizeMoney}
        error={errors[`monthly${index}`]}
        onChange={(monthly) => onChange(index, { monthly })}
      />
    </>
  )
}

export function TermsForm({ state, errors, onChange, onScenarioChange, onReset }: {
  state: FormState
  errors: Errors
  onChange: (patch: Partial<FormState>) => void
  onScenarioChange: ChangeScenario
  onReset: () => void
}) {
  return (
    <form className="terms" aria-labelledby="terms-title" onSubmit={(event) => event.preventDefault()}>
      <p className="eyebrow">01 &mdash; The terms</p>
      <h2 id="terms-title" className="terms-title">
        Set the terms.
      </h2>

      <fieldset className="fieldset">
        <legend className="visually-hidden">Amounts and time</legend>
        {state.linked ? (
          <Amounts index={0} scenario={state.scenarios[0]} errors={errors} onChange={onScenarioChange} idPrefix="shared" />
        ) : null}
        <NumberField
          id="years"
          label="Years invested"
          suffix="yrs"
          inputMode="numeric"
          value={state.years}
          sanitize={sanitizeYears}
          error={errors.years}
          slider={YEARS_SLIDER}
          onChange={(years) => onChange({ years })}
        />
        <Switch
          id="linked"
          label="Same amounts for both"
          help="Turn off to give each scenario its own starting amount and contribution."
          checked={state.linked}
          onChange={(linked) => onChange({ linked })}
        />
      </fieldset>

      {state.scenarios.map((scenario, index) => (
        <fieldset className="scenario" key={index}>
          <legend className="visually-hidden">{`Scenario ${index + 1}`}</legend>
          <div className="scenario-head">
            <SeriesKey series={index} />
            <TextField
              id={`name${index}`}
              label={`Scenario ${index + 1} name`}
              hideLabel
              maxLength={LIMITS.name.max}
              value={scenario.name}
              onChange={(name) => onScenarioChange(index, { name: sanitizeName(name) })}
            />
          </div>
          <NumberField
            id={`rate${index}`}
            label="Annual return"
            suffix="%"
            value={scenario.rate}
            sanitize={signedRate}
            error={errors[`rate${index}`]}
            slider={RATE_SLIDER}
            onChange={(rate) => onScenarioChange(index, { rate })}
          />
          {state.linked ? null : (
            <Amounts index={index} scenario={scenario} errors={errors} onChange={onScenarioChange} idPrefix={`s${index}`} />
          )}
        </fieldset>
      ))}

      <fieldset className="fieldset">
        <legend className="visually-hidden">Inflation</legend>
        <Switch
          id="inflationOn"
          label="Adjust for inflation"
          help="Shows every figure in today&rsquo;s dollars."
          checked={state.inflationOn}
          onChange={(inflationOn) => onChange({ inflationOn })}
        />
        {state.inflationOn ? (
          <NumberField
            id="inflation"
            label="Annual inflation"
            suffix="%"
            value={state.inflation}
            sanitize={unsignedRate}
            error={errors.inflation}
            onChange={(inflation) => onChange({ inflation })}
          />
        ) : null}
      </fieldset>

      <button type="button" className="button text" onClick={onReset}>
        Reset to the example
      </button>
    </form>
  )
}
