import type { ReactNode } from 'react'
import { describeOutcome, type GrowthModel } from '@/engine/growth'
import { CountedMoney } from '@/components/suite/CountedMoney'
import { moneyWhole, pct } from '@/components/suite/format'

/**
 * The finding leads the story (Atelier chart rule): one editorial sentence that
 * says who ends ahead and by how much, with the plot beside or beneath it.
 */
export function Finding({ model }: { model: GrowthModel }) {
  const sentence = describeOutcome(model, moneyWhole)

  let first: string
  let second: ReactNode
  let detail: string
  if (!model.hasMoney) {
    first = 'Add an amount'
    second = 'to begin.'
    detail = sentence
  } else if (model.leader === null) {
    first = 'Both paths end'
    second = 'in the same place.'
    detail = sentence
  } else {
    const lead = model.scenarios[model.leader]
    const growthShare = lead.summary.finalBalance > 0 ? lead.summary.growth / lead.summary.finalBalance : 0
    first = `${lead.name} finishes`
    second = (
      <>
        <CountedMoney value={model.gap} /> ahead.
      </>
    )
    detail =
      lead.summary.growth > 0
        ? `${sentence} ${pct(growthShare)} of that balance is growth, not money put in.`
        : `${sentence} It still ends below what was put in.`
  }

  return (
    <header className="finding" data-testid="finding">
      <p className="eyebrow">02 &mdash; The finding</p>
      <h2 className="finding-title">
        <span>{first}</span> <em>{second}</em>
      </h2>
      <p className="finding-detail">{detail}</p>
    </header>
  )
}
