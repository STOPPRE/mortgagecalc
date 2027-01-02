import { withAccess } from '@/server/access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = withAccess((access, request) => access.register(request))
