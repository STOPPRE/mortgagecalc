import { describe, expect, it } from 'vitest'
import { newest } from '@/components/calculator/use-market'
import type { Market } from '@/server/market'

const NOW = Date.parse('2027-01-05T15:00:00Z')
const market = (weekOf: string, thirty: number, retrieved: string, insuranceIndex: number): Market => ({
  weekOf, byTerm: { 10: 0.055, 15: 0.056, 20: 0.059, 30: thirty }, ageDays: 0, stale: false, source: 'CFPB', sourceUrl: 'https://example.test',
  insuranceIndex, insuranceIndexFrom: { month: retrieved.slice(0, 7), retrieved },
})
const page = market('2026-12-28', 0.061, '2026-12-29', 281.2)

describe('the rates on a page that was made earlier', () => {
  it('are replaced by a later week’s, and so is the insurance index', () => {
    const found = market('2027-01-04', 0.063, '2027-01-05', 283.9)
    expect(newest(page, found, NOW)).toEqual({ ...found, ageDays: 1 })
  })
  it('stay the same object when only the week is new, so nothing is worked out again', () => {
    const next = newest(page, market('2027-01-04', 0.061, '2027-01-05', 281.2), NOW)
    expect(next.weekOf).toBe('2027-01-04')
    expect(next.byTerm).toBe(page.byTerm)
  })
  it('follow a correction within the week', () => {
    expect(newest(page, market('2026-12-28', 0.0615, '2026-12-29', 281.2), NOW).byTerm[30]).toBe(0.0615)
  })
  it('stay when the server only has an older copy. The rates and the index each go by their own date', () => {
    expect(newest(page, market('2026-12-21', 0.07, '2026-12-27', 270), NOW)).toEqual({ ...page, ageDays: 8 })
    expect(newest(page, market('2027-01-04', 0.063, '2026-12-27', 270), NOW)).toMatchObject({ weekOf: '2027-01-04', byTerm: { 30: 0.063 }, insuranceIndex: 281.2, insuranceIndexFrom: { retrieved: '2026-12-29' } })
    expect(newest(page, market('2026-12-21', 0.07, '2027-01-05', 283.9), NOW)).toMatchObject({ weekOf: '2026-12-28', byTerm: { 30: 0.061 }, insuranceIndex: 283.9, insuranceIndexFrom: { retrieved: '2027-01-05' } })
  })
  it('stay without an answer, and say so once they are old', () => {
    expect(newest(page, null, NOW)).toEqual({ ...page, ageDays: 8 })
    expect(newest(page, null, Date.parse('2027-01-11T15:00:00Z'))).toMatchObject({ ageDays: 14, stale: false })
    expect(newest(page, null, Date.parse('2027-01-12T15:00:00Z'))).toMatchObject({ weekOf: '2026-12-28', ageDays: 15, stale: true })
  })
})
