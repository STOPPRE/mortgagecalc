import { SITE } from '@/mcp/view/contract'
import { createAccess, type Access } from './access'
import { usableSecret } from './tokens'

/** What a browser needs to sign in with Google through Firebase. It names the project and is no secret. */
export interface WebConfig {
  apiKey: string
  authDomain: string
  projectId: string
  appId: string
  /** Only for trying it out with Firebase's emulator. */
  emulator?: string
}

interface Settings {
  access: Access
  web: WebConfig
}

/** 'open' lets everyone in, for working on this computer. 'closed' lets nobody in: a server online that isn't set up must not be open. */
export type Door = Settings | 'open' | 'closed'

type Env = Record<string, string | undefined>

export function mode(env: Env): 'locked' | 'open' | 'closed' {
  if (usableSecret(env.MCP_SIGNING_SECRET) && env.FIREBASE_WEB_CONFIG) return 'locked'
  return env.NODE_ENV !== 'production' || env.MCP_OPEN === '1' ? 'open' : 'closed'
}

async function build(env: Env): Promise<Door> {
  const kind = mode(env)
  if (kind !== 'locked') return kind
  // Loaded only where there is a sign-in, because they are large.
  const [{ getApps, initializeApp }, { getFirestore }, { checkGoogle }, { FirestoreStore }] = await Promise.all([
    import('firebase-admin/app'), import('firebase-admin/firestore'), import('./google'), import('./firestore'),
  ])
  const web = JSON.parse(env.FIREBASE_WEB_CONFIG!) as WebConfig
  const app = getApps()[0] ?? initializeApp({ projectId: web.projectId })
  const access = createAccess({ site: env.MCP_SITE ?? SITE, secret: env.MCP_SIGNING_SECRET!, store: new FirestoreStore(getFirestore(app)), checkSignIn: checkGoogle(app) })
  return { access, web }
}

let made: Promise<Door> | null = null
/** How the MCP server is guarded here. Made once, with the first request. */
export const door = (): Promise<Door> => (made ??= build(process.env))

/** A route that only exists where there is a sign-in. */
export const withAccess = (run: (access: Access, request: Request) => Response | Promise<Response>) => async (request: Request) => {
  const now = await door()
  return typeof now === 'string' ? Response.json({ error: 'not_found' }, { status: 404 }) : run(now.access, request)
}
