import type { Place } from '@/engine/place'
import places from '../fixtures/places.json'

/** Ten real places as they were on December 29, 2026. Frozen, so that checks against hand-worked amounts outlast the next survey. */
export const REAL = places as unknown as Record<keyof typeof places, Place>
