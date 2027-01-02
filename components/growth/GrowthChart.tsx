import type { GrowthModel } from '@/engine/growth'
import { moneyWhole } from '@/components/suite/format'
import { TimeChart } from '@/components/suite/TimeChart'

/** Balance over time for both scenarios. */
export const GrowthChart = ({ model }: { model: GrowthModel }) => (
  <TimeChart
    lines={model.scenarios.map(({ name, points, summary }) => ({ name, points, value: moneyWhole(summary.finalBalance) }))}
    years={model.years}
    maxBalance={model.maxBalance}
    title="Fig. 01 — Balance by year"
    basis={model.real ? 'Today’s dollars' : 'Future dollars'}
    label="Inspect balances by year. Use the arrow keys."
    testId="growth-chart"
  />
)
