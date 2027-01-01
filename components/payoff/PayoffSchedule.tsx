import { useMemo, useState } from 'react'
import { payoffRows, type PayoffModel } from '@/engine/payoff'
import { roundCents, toCsv } from '@/components/suite/csv'
import { money } from '@/components/suite/format'
import { Schedule, type Step } from '@/components/suite/Schedule'

const COLUMNS = ['Interest', 'To the loan', 'Still owed']

export function PayoffSchedule({ model }: { model: PayoffModel }) {
  const [step, setStep] = useState<Step>('year')
  const { points } = model.plan
  const rows = useMemo(() => payoffRows(points, step), [points, step])
  const named = (period: number) => (period === 0 ? 'Today' : period)
  return (
    <Schedule
      eyebrow="03 — The schedule" step={step} onStep={setStep} file="payoff"
      caption={model.hasExtra ? 'With the extra you entered. “To the loan” includes it.' : 'The loan as agreed.'}
      columns={COLUMNS}
      rows={rows.map((row) => [named(row.period), money(row.interest), money(row.principal), money(row.balance)])}
      csv={() => toCsv([step === 'year' ? 'Year' : 'Month', ...COLUMNS], rows.map((row) => [named(row.period), ...[row.interest, row.principal, row.balance].map(roundCents)]))}
    />
  )
}
