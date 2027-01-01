import { getArea } from '@/server/places'

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const area = getArea((await params).id)
  if (!area) return Response.json({ error: 'No such place.' }, { status: 404 })
  return Response.json({ area }, { headers: { 'Cache-Control': 'public, max-age=3600' } })
}
