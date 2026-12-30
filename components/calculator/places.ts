import type { Area } from '@/engine'

/** Asking the server for places. Only what is typed in the place box, and the place picked, ever goes there. */

export interface Match {
  id: string
  label: string
  /** Tells two places with one name apart. */
  detail: string
}

/** Looks up where to go. A text instead of a place is what to tell the person; null is for when they have been told. */
export type Find = (stop: AbortSignal) => Promise<Area | string | null>

export async function findPlaces(text: string, stop: AbortSignal): Promise<Match[]> {
  const r = await fetch(`/api/places?q=${encodeURIComponent(text)}`, { signal: stop })
  if (!r.ok) throw new Error(String(r.status))
  return (await r.json()).matches
}

export async function loadArea(id: string, stop: AbortSignal): Promise<Area> {
  const r = await fetch(`/api/places/${id}`, { signal: stop })
  const { area } = r.ok ? await r.json() : {}
  if (!area) throw new Error(String(r.status))
  return area
}
