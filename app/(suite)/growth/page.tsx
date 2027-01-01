import type { Metadata } from 'next'
import { Growth } from '@/components/growth/Growth'

export const metadata: Metadata = {
  title: 'Compare two investment futures | FinCast',
  description: 'Two investment scenarios side by side: what each ends with, how much of it is growth, and a schedule by year or month.',
}

export default function GrowthPage() {
  return <Growth />
}
