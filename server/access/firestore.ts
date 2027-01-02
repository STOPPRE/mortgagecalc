import { Timestamp, type DocumentReference, type Firestore, type Transaction } from 'firebase-admin/firestore'
import { rotated, type App, type Code, type Grant, type Pending, type Rotation, type Store } from './store'

/** `scripts/access.mjs` uses the same names. */
const PEOPLE = 'mcp_people'
const APPS = 'mcp_apps'
const PENDING = 'mcp_pending'
const CODES = 'mcp_codes'
const GRANTS = 'mcp_grants'

const DAY = 24 * 60 * 60_000
/** An app nobody has used for this long can go. Every refresh pushes it out, at most once a day. */
const APP_LASTS = 180 * DAY
/** Used codes and ended connections stay a while, so that a second use is noticed. */
const KEEP_CODE = DAY
const KEEP_GRANT = 30 * DAY

/** Every document that grows old says when it may go, in `deleteAt`, for a Firestore rule that deletes it. Nothing relies on that rule. */
const doc = <T extends object>(value: T, deleteAt: number) =>
  ({ ...Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)), deleteAt: Timestamp.fromMillis(deleteAt) })
const grantDoc = (grant: Grant) => doc(grant, (grant.revokedAt ?? grant.expiresAt) + KEEP_GRANT)

export class FirestoreStore implements Store {
  constructor(private readonly db: Firestore) {}

  private at(collection: string, id: string): DocumentReference { return this.db.collection(collection).doc(id) }
  private async read<T>(collection: string, id: string, tx?: Transaction): Promise<T | null> {
    const ref = this.at(collection, id)
    const data = (await (tx ? tx.get(ref) : ref.get())).data()
    if (!data) return null
    delete data.deleteAt
    return data as T
  }

  /** A person is a document named after their address, in small letters. What is in it doesn't matter. */
  async allowed(email: string) { return !email.includes('/') && (await this.at(PEOPLE, email).get()).exists }

  app(id: string) { return this.read<App>(APPS, id) }
  async addApp(app: App) { await this.at(APPS, app.id).create(doc(app, app.createdAt + APP_LASTS)) }

  async addPending(pending: Pending) { await this.at(PENDING, pending.id).create(doc(pending, pending.expiresAt)) }
  async pending(id: string, now: number) {
    const found = await this.read<Pending>(PENDING, id)
    return found && found.expiresAt > now ? found : null
  }
  takePending(id: string, now: number) {
    return this.db.runTransaction(async (tx) => {
      const found = await this.read<Pending>(PENDING, id, tx)
      if (found) tx.delete(this.at(PENDING, id))
      return found && found.expiresAt > now ? found : null
    })
  }

  async addCode(code: Code) { await this.at(CODES, code.id).create(doc(code, code.expiresAt + KEEP_CODE)) }
  code(id: string) { return this.read<Code>(CODES, id) }
  redeem(codeId: string, grant: Grant) {
    return this.db.runTransaction(async (tx) => {
      const code = await this.read<Code>(CODES, codeId, tx)
      if (!code || code.grantId) return { ok: false as const, grantId: code?.grantId }
      const keep = await this.keepApp(grant.appId, grant.usedAt, tx)
      tx.update(this.at(CODES, codeId), { grantId: grant.id })
      tx.create(this.at(GRANTS, grant.id), grantDoc(grant))
      keep()
      return { ok: true as const }
    })
  }

  grant(id: string) { return this.read<Grant>(GRANTS, id) }
  rotate(r: Rotation) {
    return this.db.runTransaction(async (tx) => {
      const grant = await this.read<Grant>(GRANTS, r.grantId, tx)
      const next = rotated(grant, r)
      if (!next) return null
      const ref = this.at(GRANTS, r.grantId)
      if (next === 'stolen') {
        tx.set(ref, grantDoc({ ...grant!, revokedAt: r.now, reason: 'refresh token used again' }))
        return null
      }
      const keep = await this.keepApp(next.appId, r.now, tx)
      tx.set(ref, grantDoc(next))
      keep()
      return next
    })
  }
  async revoke(grantId: string, reason: string, now: number) {
    await this.db.runTransaction(async (tx) => {
      const grant = await this.read<Grant>(GRANTS, grantId, tx)
      if (grant && grant.revokedAt === undefined) tx.set(this.at(GRANTS, grantId), grantDoc({ ...grant, revokedAt: now, reason }))
    })
  }

  /** Reads first and hands back the writing, because a transaction has to read everything before it writes. */
  private async keepApp(id: string, now: number, tx: Transaction) {
    const ref = this.at(APPS, id)
    const found = await tx.get(ref)
    const until = (found.get('deleteAt') as Timestamp | undefined)?.toMillis() ?? Infinity
    return () => { if (now + APP_LASTS - until > DAY) tx.update(ref, { deleteAt: Timestamp.fromMillis(now + APP_LASTS) }) }
  }
}
