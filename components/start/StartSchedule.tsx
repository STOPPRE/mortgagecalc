import { useMemo, useState } from 'react'
import { startRows, type StartModel } from '@/engine/start'
import { roundCents, toCsv } from '@/components/suite/csv'
import { money } from '@/components/suite/format'
import { Schedule, type Step } from '@/components/suite/Schedule'

export function StartSchedule({ model }: { model: StartModel }) {
  const [step, setStep] = useState<Step>('year')
  const rows = useMemo(() => startRows(model, step), [model, step])
  const period = step === 'year' ? 'Age' : 'Month'
  const named = (n: number) => (step === 'year' ? model.early.from + n : n)
  return (
    <Schedule
      eyebrow="03 — The schedule" step={step} onStep={setStep} file="early-or-late" period={period}
      caption={`${model.real ? `In the dollars of age ${model.early.from}. ` : ''}${step === 'year' ? 'What each has on that birthday.' : `Month 1 follows the birthday at ${model.early.from}.`}`}
      columns={['Early', 'Late']}
      rows={rows.map((row) => [named(row.period), money(row.early.balance), money(row.late.balance)])}
      csv={() => toCsv([period, 'Early balance', 'Late balance', 'Early put in', 'Late put in'],
        rows.map((row) => [named(row.period), ...[row.early.balance, row.late.balance, row.early.contributed, row.late.contributed].map(roundCents)]))}
    />
  )
}
