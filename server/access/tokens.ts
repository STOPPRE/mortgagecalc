import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * What the sign-in hands out. An access token is signed and lasts an hour. A refresh token and a code are random, and only
 * their hashes are kept.
 */

const ACCESS = 'fc_at_v1'
const REFRESH = 'fc_rt_v1'
const SECRET_BYTES = 32
const LONGEST = 2048

export interface Claims {
  /** This site, which gave it out. */
  iss: string
  /** The MCP address, the only place it opens. */
  aud: string
  /** The Firebase user. */
  sub: string
  /** The app it was given to. */
  cid: string
  /** The connection it belongs to. */
  gid: string
  iat: number
  exp: number
}

export const usableSecret = (secret: string | undefined): secret is string => Buffer.byteLength(secret ?? '') >= SECRET_BYTES
export const random = (bytes = 32) => randomBytes(bytes).toString('base64url')
export const hash = (value: string) => createHash('sha256').update(value).digest('hex')

function signature(payload: string, secret: string): Buffer {
  const key = createHmac('sha256', secret).update(ACCESS).digest()
  return createHmac('sha256', key).update(`${ACCESS}.${payload}`).digest()
}

export function signAccess(claims: Claims, secret: string): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
  return `${ACCESS}.${payload}.${signature(payload, secret).toString('base64url')}`
}

/** What a token says, or null when it isn't ours, is for another place or has run out. */
export function readAccess(token: string, secret: string, expected: { iss: string; aud: string; now: number }): Claims | null {
  if (token.length > LONGEST) return null
  const [, payload, signed] = /^fc_at_v1\.([\w-]+)\.([\w-]{43})$/.exec(token) ?? []
  if (!payload || !timingSafeEqual(Buffer.from(signed, 'base64url'), signature(payload, secret))) return null
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Claims
  return claims.iss === expected.iss && claims.aud === expected.aud && claims.exp * 1000 > expected.now ? claims : null
}

export const makeRefresh = (grantId: string) => `${REFRESH}.${grantId}.${random()}`
/** The connection a refresh token names. That alone doesn't prove it is good. */
export const grantOf = (refresh: string): string | null => /^fc_rt_v1\.([\w-]{22})\.[\w-]{43}$/.exec(refresh)?.[1] ?? null
