import { createHash } from 'node:crypto'
import { getOAuthProtectedResourceMetadataUrl, OAuthError, OAuthErrorCode, requireBearerAuth, type AuthInfo } from '@modelcontextprotocol/server'
import { grantOf, hash, makeRefresh, random, readAccess, signAccess } from './tokens'
import { REFRESH_LASTS, type Grant, type Store } from './store'

/**
 * Who may use the MCP server: people on a list, signed in with Google. It follows the MCP rules for OAuth 2.1, so an app such as
 * Claude finds its own way: it registers, opens /connect in the browser, gets a code for a yes, and trades that for tokens.
 * Built after the sign-in of our Payments Manager.
 */

export const SCOPE = 'calculators'

const SECOND = 1000
const MINUTE = 60 * SECOND
const ACCESS_LASTS = 60 * MINUTE
const CODE_LASTS = 2 * MINUTE
const PENDING_LASTS = 10 * MINUTE
const MOST_BYTES = 16 * 1024

/** Who a Google sign-in belongs to, or null when it proves nothing. */
export type CheckSignIn = (idToken: string) => Promise<{ uid: string; email: string } | null>

interface Options {
  /** The public address, without a path. */
  site: string
  secret: string
  store: Store
  checkSignIn: CheckSignIn
  now?: () => number
}

/** What the sign-in page shows. */
export type Start =
  | { kind: 'ask'; request: string; app: string; returnsTo: string }
  | { kind: 'back'; to: string }
  | { kind: 'wrong'; message: string }

type Params = Record<string, string | string[] | undefined>

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
const fail = (error: string, error_description: string, status = 400) => json({ error, error_description }, status)
/** Anyone may read the two documents that say how to sign in, also from a web page. */
const open = { 'Access-Control-Allow-Origin': '*' }

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]']
/** Schemes a browser would run or open itself, instead of handing them to an app. */
const NOT_APPS = /^(javascript|data|vbscript|file|blob|about|ftp|wss?|mailto|tel|sms|view-source|filesystem|intent):$/

/** An address an app may have people sent back to: a secure website, this computer, or an app's own scheme. */
export function goodRedirect(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 512 || !URL.canParse(value)) return false
  const url = new URL(value)
  if (url.hash || url.username || url.password) return false
  if (url.protocol === 'http:') return LOOPBACK.includes(url.hostname)
  return url.protocol === 'https:' || !NOT_APPS.test(url.protocol)
}

/** The same address as a registered one. An app on this computer gets another port each time (RFC 8252, 7.3). */
function sameRedirect(registered: string, asked: string): boolean {
  if (registered === asked) return true
  if (!goodRedirect(asked)) return false
  const [a, b] = [new URL(registered), new URL(asked)]
  if (a.protocol !== 'http:') return false
  a.port = b.port = ''
  return a.href === b.href
}

/** Apps name themselves, so nothing in a name may hide or reorder text. */
const cleanName = (name: unknown) =>
  (typeof name === 'string' ? name : '').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'An app'

export function returnsTo(redirect: string): string {
  const url = new URL(redirect)
  if (url.protocol === 'https:') return url.host
  return url.protocol === 'http:' ? 'an app on this computer' : `the “${url.protocol.slice(0, -1)}” app on this device`
}

const withParams = (address: string, params: Record<string, string | undefined>) => {
  const url = new URL(address)
  for (const [name, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(name, value)
  return url.href
}

/** At most so many in an hour, for everyone together. Each one writes to the database, and anyone can ask. */
function limit(most: number, now: () => number) {
  let since = 0
  let count = 0
  return () => {
    if (now() - since > 60 * MINUTE) [since, count] = [now(), 0]
    return ++count <= most
  }
}

/** The body as text, or null when it is too long. */
async function read(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > MOST_BYTES) return null
  const text = await request.text()
  return text.length > MOST_BYTES ? null : text
}

async function readObject(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = JSON.parse((await read(request)) ?? '')
    return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null
  } catch {
    return null
  }
}

export function createAccess({ site, secret, store, checkSignIn, now = Date.now }: Options) {
  const resource = `${site}/api/mcp`
  const mayRegister = limit(60, now)
  const mayStart = limit(300, now)
  /** Never who or what, only what happened. */
  const note = (event: string) => console.info(JSON.stringify({ component: 'mcp-access', event }))
  const sameResource = (asked: string | undefined) => asked === undefined || asked.replace(/\/$/, '') === resource

  const protectedResource = () =>
    json({ resource, authorization_servers: [site], scopes_supported: [SCOPE], bearer_methods_supported: ['header'], resource_name: 'FinCast' }, 200, open)

  const authorizationServer = () => json({
    issuer: site,
    authorization_endpoint: `${site}/connect`,
    token_endpoint: `${site}/api/oauth/token`,
    registration_endpoint: `${site}/api/oauth/register`,
    revocation_endpoint: `${site}/api/oauth/revoke`,
    scopes_supported: [SCOPE],
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    // Apps keep no secret here. The PKCE challenge ties a code to whoever asked for it.
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    authorization_response_iss_parameter_supported: true,
  }, 200, open)

  /** An app introduces itself (RFC 7591). */
  async function register(request: Request): Promise<Response> {
    const body = await readObject(request)
    if (!body) return fail('invalid_client_metadata', 'Send a JSON object.')
    const redirects = body.redirect_uris
    if (!Array.isArray(redirects) || redirects.length < 1 || redirects.length > 10 || !redirects.every(goodRedirect)) {
      return fail('invalid_redirect_uri', 'redirect_uris needs 1 to 10 addresses: https, http on this computer, or an app’s own scheme.')
    }
    if (!mayRegister()) return fail('temporarily_unavailable', 'Too many apps were registered in the last hour. Try again later.', 429)
    const app = { id: random(24), name: cleanName(body.client_name), redirects, createdAt: now() }
    await store.addApp(app)
    return json({
      client_id: app.id, client_id_issued_at: Math.floor(app.createdAt / SECOND), client_name: app.name, redirect_uris: redirects,
      token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope: SCOPE,
    }, 201)
  }

  /** Someone arrives at /connect. Until the app and the way back are known to belong together, nobody is sent anywhere. */
  async function start(params: Params): Promise<Start> {
    const one = (name: string) => (typeof params[name] === 'string' ? params[name] : undefined)
    const id = one('client_id')
    const redirect = one('redirect_uri')
    if (!id) return { kind: 'wrong', message: 'Open this page from the app you want to connect.' }
    const app = /^[\w-]{32}$/.test(id) ? await store.app(id) : null
    if (!app) return { kind: 'wrong', message: 'This app isn’t registered here, or hasn’t been used for a long time. Remove the connector in the app and add it again.' }
    if (!redirect || !app.redirects.some((known) => sameRedirect(known, redirect))) return { kind: 'wrong', message: 'This app asked to send you to an address it never registered, so nothing was connected.' }

    const state = one('state')
    const back = (error: string, error_description: string): Start => ({ kind: 'back', to: withParams(redirect, { error, error_description, state, iss: site }) })
    const challenge = one('code_challenge')
    if (one('response_type') !== 'code') return back('unsupported_response_type', 'response_type has to be code')
    if (!challenge || !/^[\w-]{43}$/.test(challenge) || one('code_challenge_method') !== 'S256') return back('invalid_request', 'An S256 code_challenge is needed')
    if (!sameResource(one('resource'))) return back('invalid_target', `This sign-in is only for ${resource}`)
    if ((state?.length ?? 0) > 2048) return { kind: 'wrong', message: 'The app’s request is too long.' }
    if (!mayStart()) return back('temporarily_unavailable', 'Too many sign-ins in the last hour')
    const request = random()
    await store.addPending({ id: request, appId: app.id, redirect, state, challenge, expiresAt: now() + PENDING_LASTS })
    return { kind: 'ask', request, app: app.name, returnsTo: returnsTo(redirect) }
  }

  /** The answer given on /connect. */
  async function decide(request: Request): Promise<Response> {
    const say = (error: string, status: number) => json({ error }, status)
    if (request.headers.get('origin') !== site) return say('This didn’t come from the sign-in page.', 403)
    const body = await readObject(request)
    if (!body || typeof body.request !== 'string' || !/^[\w-]{43}$/.test(body.request)) return say('That request can’t be read. Start again from the app.', 400)
    const late = () => say('This sign-in took too long. Start again from the app.', 410)
    if (body.allow !== true) {
      const pending = await store.takePending(body.request, now())
      if (!pending) return late()
      note('declined')
      return json({ to: withParams(pending.redirect, { error: 'access_denied', error_description: 'The person said no', state: pending.state, iss: site }) })
    }
    if (!(await store.pending(body.request, now()))) return late()
    const person = typeof body.idToken === 'string' && body.idToken.length < 8192 ? await checkSignIn(body.idToken) : null
    if (!person) return say('That sign-in can’t be confirmed. Sign in with Google again.', 403)
    const email = person.email.toLowerCase()
    if (!(await store.allowed(email))) {
      note('refused')
      return say('This Google account isn’t on the list for this connector. Try another one, or ask the owner to add it.', 403)
    }
    const pending = await store.takePending(body.request, now())
    if (!pending) return late()
    const code = random()
    await store.addCode({ id: hash(code), appId: pending.appId, uid: person.uid, email, redirect: pending.redirect, challenge: pending.challenge, expiresAt: now() + CODE_LASTS })
    note('allowed')
    return json({ to: withParams(pending.redirect, { code, state: pending.state, iss: site }) })
  }

  function tokens(grant: Grant, refresh_token: string): Response {
    const iat = Math.floor(now() / SECOND)
    const expires_in = ACCESS_LASTS / SECOND
    const access_token = signAccess({ iss: site, aud: resource, sub: grant.uid, cid: grant.appId, gid: grant.id, iat, exp: iat + expires_in }, secret)
    return json({ access_token, token_type: 'Bearer', expires_in, refresh_token, scope: SCOPE })
  }

  /** A code or a refresh token for new tokens. */
  async function token(request: Request): Promise<Response> {
    const text = await read(request)
    if (text === null) return fail('invalid_request', 'The request is too large.', 413)
    const form = new URLSearchParams(text)
    const one = (name: string) => form.get(name) ?? undefined
    const appId = one('client_id') ?? ''
    if (!/^[\w-]{32}$/.test(appId) || !(await store.app(appId))) return fail('invalid_client', 'This app isn’t registered. Register again.', 401)
    if (!sameResource(one('resource'))) return fail('invalid_target', `Tokens are only for ${resource}`)
    const bad = () => fail('invalid_grant', 'This code or token is no good any more. Sign in again.')

    if (one('grant_type') === 'authorization_code') {
      const code = await store.code(hash(one('code') ?? ''))
      const proof = createHash('sha256').update(one('code_verifier') ?? '').digest('base64url')
      if (!code || code.appId !== appId || code.challenge !== proof || code.redirect !== (one('redirect_uri') ?? code.redirect)) return bad()
      if (!code.grantId && (code.expiresAt <= now() || !(await store.allowed(code.email)))) return bad()
      const id = random(16)
      const refresh = makeRefresh(id)
      const grant: Grant = { id, appId, uid: code.uid, email: code.email, createdAt: now(), usedAt: now(), refresh: hash(refresh), expiresAt: now() + REFRESH_LASTS }
      const redeemed = await store.redeem(code.id, grant)
      if (redeemed.ok) return tokens(grant, refresh)
      // A code that comes twice has leaked, so what the first one opened is closed.
      if (redeemed.grantId) await store.revoke(redeemed.grantId, 'code used again', now())
      return bad()
    }

    if (one('grant_type') === 'refresh_token') {
      const presented = one('refresh_token') ?? ''
      const id = grantOf(presented)
      const grant = id && (await store.grant(id))
      if (!grant || !(await store.allowed(grant.email))) return bad()
      const next = makeRefresh(grant.id)
      const turned = await store.rotate({ grantId: grant.id, appId, presented: hash(presented), next: hash(next), now: now() })
      return turned ? tokens(turned, next) : bad()
    }
    return fail('unsupported_grant_type', 'Use authorization_code or refresh_token.')
  }

  /** An app says goodbye (RFC 7009). It hears the same whether or not the token was any good. */
  async function revoke(request: Request): Promise<Response> {
    const form = new URLSearchParams((await read(request)) ?? '')
    const given = form.get('token') ?? ''
    const id = grantOf(given) ?? readAccess(given, secret, { iss: site, aud: resource, now: now() })?.gid
    const grant = id ? await store.grant(id) : null
    const proven = grant && (!grantOf(given) || [grant.refresh, grant.previous].includes(hash(given)))
    if (proven && grant.appId === form.get('client_id')) await store.revoke(grant.id, 'disconnected by the app', now())
    return json({})
  }

  async function verifyAccessToken(given: string): Promise<AuthInfo> {
    const no = () => new OAuthError(OAuthErrorCode.InvalidToken, 'Sign in again to use FinCast.')
    const claims = readAccess(given, secret, { iss: site, aud: resource, now: now() })
    const grant = claims && (await store.grant(claims.gid))
    if (!grant || grant.revokedAt !== undefined || !(await store.allowed(grant.email))) throw no()
    return { token: given, clientId: grant.appId, scopes: [SCOPE], expiresAt: claims.exp, resource: new URL(claims.aud) }
  }

  /** Who is asking, or the answer that tells an app where to sign in. */
  const check = requireBearerAuth({
    verifier: { verifyAccessToken }, requiredScopes: [SCOPE], expectedResource: new URL(resource),
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(new URL(resource)),
  })

  return { protectedResource, authorizationServer, register, start, decide, token, revoke, check }
}

export type Access = ReturnType<typeof createAccess>
