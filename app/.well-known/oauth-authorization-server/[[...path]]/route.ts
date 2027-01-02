import { withAccess } from '@/server/access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Apps look here to find out how to sign in, some with the MCP address behind it and some without. */
export const GET = withAccess((access) => access.authorizationServer())
