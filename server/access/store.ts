/** What the sign-in keeps. Whatever may happen only once is one call, so that Firestore can do it in a transaction. */

/** An app that asked to be connected, such as Claude. Anyone can register one, and that alone opens nothing. */
export interface App {
  id: string
  name: string
  redirects: string[]
  createdAt: number
}

/** A sign-in page that is open and waits for an answer. */
export interface Pending {
  id: string
  appId: string
  redirect: string
  state?: string
  challenge: string
  expiresAt: number
}

/** What an app trades for its first tokens. `id` is the code's hash. */
export interface Code {
  id: string
  appId: string
  uid: string
  email: string
  redirect: string
  challenge: string
  expiresAt: number
  /** The connection it was traded for. */
  grantId?: string
}

/** One connection: one person, one app. */
export interface Grant {
  id: string
  appId: string
  uid: string
  email: string
  createdAt: number
  usedAt: number
  refresh: string
  /** The refresh token before this one, and when it was replaced. */
  previous?: string
  rotatedAt?: number
  expiresAt: number
  revokedAt?: number
  reason?: string
}

export interface Rotation {
  grantId: string
  appId: string
  presented: string
  next: string
  now: number
}

export interface Store {
  /** Is this address on the list? Asked at every request, so taking someone off works at once. */
  allowed(email: string): Promise<boolean>
  app(id: string): Promise<App | null>
  addApp(app: App): Promise<void>
  addPending(pending: Pending): Promise<void>
  pending(id: string, now: number): Promise<Pending | null>
  /** Gives it out once. */
  takePending(id: string, now: number): Promise<Pending | null>
  addCode(code: Code): Promise<void>
  code(id: string): Promise<Code | null>
  /** Trades a code for its connection, once. A second try says which connection the first one made. */
  redeem(codeId: string, grant: Grant): Promise<{ ok: true } | { ok: false; grantId?: string }>
  grant(id: string): Promise<Grant | null>
  rotate(rotation: Rotation): Promise<Grant | null>
  revoke(grantId: string, reason: string, now: number): Promise<void>
}

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
/** A connection nobody uses ends after this long. */
export const REFRESH_LASTS = 90 * DAY
/** An answer can get lost on the way, and the app then sends the old token again. */
const GRACE = MINUTE

/** What to do with a refresh token: the connection as it is from now on, 'stolen', or null when it is no good. */
export function rotated(grant: Grant | null, r: Rotation): Grant | 'stolen' | null {
  if (!grant || grant.appId !== r.appId || grant.revokedAt !== undefined || grant.expiresAt <= r.now) return null
  if (r.presented === grant.refresh) return { ...grant, refresh: r.next, previous: grant.refresh, rotatedAt: r.now, usedAt: r.now, expiresAt: r.now + REFRESH_LASTS }
  if (r.presented !== grant.previous) return null
  // Trying again doesn't make the time to try again any longer.
  return r.now - grant.rotatedAt! <= GRACE ? { ...grant, refresh: r.next, usedAt: r.now } : 'stolen'
}

/** For tests: everything in memory. */
export class MemoryStore implements Store {
  readonly people = new Set<string>()
  readonly apps = new Map<string, App>()
  readonly open = new Map<string, Pending>()
  readonly codes = new Map<string, Code>()
  readonly grants = new Map<string, Grant>()

  async allowed(email: string) { return this.people.has(email) }
  async app(id: string) { return this.apps.get(id) ?? null }
  async addApp(app: App) { this.apps.set(app.id, app) }
  async addPending(pending: Pending) { this.open.set(pending.id, pending) }
  async pending(id: string, now: number) {
    const found = this.open.get(id)
    return found && found.expiresAt > now ? found : null
  }
  async takePending(id: string, now: number) {
    const found = await this.pending(id, now)
    this.open.delete(id)
    return found
  }
  async addCode(code: Code) { this.codes.set(code.id, code) }
  async code(id: string) { return this.codes.get(id) ?? null }
  async redeem(codeId: string, grant: Grant) {
    const code = this.codes.get(codeId)
    if (!code || code.grantId) return { ok: false as const, grantId: code?.grantId }
    this.codes.set(codeId, { ...code, grantId: grant.id })
    this.grants.set(grant.id, grant)
    return { ok: true as const }
  }
  async grant(id: string) { return this.grants.get(id) ?? null }
  async rotate(r: Rotation) {
    const next = rotated(await this.grant(r.grantId), r)
    if (next === 'stolen') return this.revoke(r.grantId, 'refresh token used again', r.now).then(() => null)
    if (next) this.grants.set(next.id, next)
    return next
  }
  async revoke(grantId: string, reason: string, now: number) {
    const grant = this.grants.get(grantId)
    if (grant && grant.revokedAt === undefined) this.grants.set(grantId, { ...grant, revokedAt: now, reason })
  }
}
