import { getMarket } from '@/server/market'

export const dynamic = 'force-dynamic'

export async function GET() {
  return Response.json(await getMarket(), { headers: { 'Cache-Control': 'public, max-age=3600' } })
}
