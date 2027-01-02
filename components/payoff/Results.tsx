import { describePayoff, monthAfter, spell, type PayoffModel, type PayoffPlan } from '@/engine/payoff'
import { CountedMoney } from '@/components/suite/CountedMoney'
import { money, moneyWhole, pct } from '@/components/suite/format'
import { SeriesKey } from '@/components/suite/SeriesKey'
import { SplitBars, type BarRow } from '@/components/suite/SplitBars'

interface Props { model: PayoffModel; /** As 2027-01-31, or null until the browser says. */ today: string | null }

/** When the loan ends and what that saves, first. */
export function Finding({ model, today }: Props) {
  const { plan, hasExtra, monthsSaved, interestSaved } = model
  const interest = <><CountedMoney value={interestSaved} /> less interest</>
  const saves = interestSaved >= 0.5
  const [first, second] = plan.months === 0 ? ['Paid off today,', saves ? <>with {interest}.</> : 'and done.']
    : !hasExtra ? [`Paid off in ${spell(plan.months)},`, <>after <CountedMoney value={plan.interest} /> of interest.</>]
      : monthsSaved === 0 ? [`Paid off in ${spell(plan.months)},`, saves ? <>with {interest}.</> : 'as before.']
        : [`Paid off ${spell(monthsSaved)} sooner,`, saves ? <>with {interest}.</> : 'for the same money.']
  return (
    <header className="finding" data-testid="finding">
      <p className="eyebrow">02 &mdash; The finding</p>
      <h2 className="finding-title"><span>{first}</span> <em>{second}</em></h2>
      <p className="finding-detail">
        {describePayoff(model, moneyWhole)}
        {today && plan.months > 0 && ` Your last payment would be in ${monthAfter(today, plan.months)}.`}
      </p>
    </header>
  )
}

function Plan({ name, plan, payment, series, today }: { name: string; plan: PayoffPlan; payment: number; series: number; today: string | null }) {
  const ends = plan.months === 0 ? 'Today' : today ? monthAfter(today, plan.months) : ' '
  const facts = [
    ['Time to pay off', plan.months === 0 ? 'None' : spell(plan.months)], ['Last payment', ends],
    ['Each month', plan.months === 0 ? '—' : money(payment)], ['Paid in all', moneyWhole(plan.paid)],
  ]
  return (
    <section className="figure-card" aria-label={name}>
      <p className="figure-name"><SeriesKey series={series} /><span>{name}</span><span className="figure-rate">Interest</span></p>
      <p className="figure-value"><CountedMoney value={plan.interest} /></p>
      <dl className="figure-list">{facts.map(([term, fact]) => <div key={term}><dt>{term}</dt><dd>{fact}</dd></div>)}</dl>
    </section>
  )
}

export function PlanFigures({ model, today }: Props) {
  const { agreed, plan, payment, hasExtra, input } = model
  return (
    <div className="figures" data-testid="figures">
      <Plan name="As agreed" plan={agreed} payment={payment} series={hasExtra ? 0 : 1} today={today} />
      {hasExtra && <Plan name="Paying extra" plan={plan} payment={payment + input.extraMonthly} series={1} today={today} />}
    </div>
  )
}

/** What a bit more than now would do. */
export function AddMore({ model }: { model: PayoffModel }) {
  const { more, input, plan } = model
  if (plan.months === 0) return null
  return (
    <section className="signature" aria-labelledby="more-title" data-testid="add-more">
      <div className="signature-story">
        <p className="eyebrow">If you can add more</p>
        <h3 id="more-title" className="signature-title">A little extra <em>goes a long way.</em></h3>
        <p className="signature-detail">
          {input.ratePct > 0 ? 'Every extra dollar stops costing interest from the day you pay it.' : 'There is no interest to save, but the loan ends sooner.'}
          {input.extraMonthly > 0 && ` These come on top of the ${moneyWhole(input.extraMonthly)} you already add.`}
        </p>
      </div>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="What adding more saves">
        <table className="table">
          <caption>Saved compared with the loan as agreed.</caption>
          <thead><tr>{['Add a month', 'Paid off in', 'Interest saved'].map((name) => <th scope="col" key={name}>{name}</th>)}</tr></thead>
          <tbody>
            {more.map(({ add, months, interestSaved }) => (
              <tr key={add}><th scope="row">+{moneyWhole(add)}</th><td>{spell(months)}</td><td>{moneyWhole(interestSaved)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/** The loan itself, and what it costs on top. */
export function TotalPaid({ model }: { model: PayoffModel }) {
  const { agreed, plan, hasExtra, input } = model
  const row = (name: string, { interest }: PayoffPlan): BarRow => ({
    name, segments: [{ kind: 'put-in', label: 'The loan', value: input.balance }, { kind: 'growth', label: 'Interest', value: interest }],
  })
  return (
    <section className="signature" aria-labelledby="total-title">
      <div className="signature-story">
        <p className="eyebrow">What it costs in all</p>
        <h3 id="total-title" className="signature-title">What you borrowed, <em>and what it costs.</em></h3>
        <p className="signature-detail">
          {plan.interest < 0.5 ? `You pay back the ${moneyWhole(input.balance)} and no interest.`
            : `${hasExtra ? 'Paying extra' : 'As agreed'}, interest adds ${pct(plan.interest / input.balance)} to the ${moneyWhole(input.balance)} you owe${hasExtra ? `, instead of ${pct(agreed.interest / input.balance)}` : ''}.`}
        </p>
      </div>
      <SplitBars
        rows={[row('As agreed', agreed), ...(hasExtra ? [row('Paying extra', plan)] : [])]}
        legend={[{ kind: 'put-in', label: 'The loan' }, { kind: 'growth', label: 'Interest' }]}
      />
    </section>
  )
}
