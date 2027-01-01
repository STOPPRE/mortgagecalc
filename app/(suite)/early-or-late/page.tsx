import type { Metadata } from 'next'
import { Start } from '@/components/start/Start'

export const metadata: Metadata = {
  title: 'Start investing early or late? | FinCast',
  description: 'Someone who invests early and stops, against someone who starts later and keeps going: who ends with more, and what waiting costs.',
}

export default function EarlyOrLatePage() {
  return <Start />
}
