import type { Metadata } from 'next'
import { Payoff } from '@/components/payoff/Payoff'

export const metadata: Metadata = {
  title: 'When will my loan be paid off? | FinCast',
  description: 'When a loan ends, what it costs in interest, and how much time and money extra payments save. With a schedule by year or month.',
}

export default function PayoffPage() {
  return <Payoff />
}
