import { searchPlaces } from '@/server/places'

export function GET(request: Request) {
  const q = new URL(request.url).searchParams.get('q') ?? ''
  // The page asks for nothing to have the places ready before someone searches. See `useMarket`. That has to get here every time.
  return Response.json({ matches: searchPlaces(q) }, { headers: { 'Cache-Control': q ? 'public, max-age=3600' : 'no-store' } })
}
