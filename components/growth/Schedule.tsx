import { useMemo, useState } from 'react'
import { scheduleRows, type GrowthModel } from '@/engine/growth'
import { roundCents, toCsv } from '@/components/suite/csv'
import { money } from '@/components/suite/format'
import { Schedule, type Step } from '@/components/suite/Schedule'

const signed = (value: number) => {
  if (Math.abs(value) < 0.005) return money(0)
  return `${value < 0 ? '−' : '+'}${money(Math.abs(value))}`
}

export function GrowthSchedule({ model }: { model: GrowthModel }) {
  const [step, setStep] = useState<Step>('year')
  const [a, b] = model.scenarios
  const rows = useMemo(() => scheduleRows(a.points, b.points, step), [a.points, b.points, step])
  return (
    <Schedule
      eyebrow="03 — The schedule" step={step} onStep={setStep} file="schedule"
      caption={`${model.real ? 'Today’s dollars. ' : ''}Difference is ${b.name} minus ${a.name}.`}
      columns={[a.name, b.name, 'Difference']}
      rows={rows.map((row) => [row.period, money(row.balanceA), money(row.balanceB), signed(row.difference)])}
      csv={() => toCsv(
        [step === 'year' ? 'Year' : 'Month', `${a.name} balance`, `${b.name} balance`, `${a.name} put in`, `${b.name} put in`, 'Difference'],
        rows.map((row) => [row.period, ...[row.balanceA, row.balanceB, row.contributedA, row.contributedB, row.difference].map(roundCents)]),
      )}
    />
  )
}
