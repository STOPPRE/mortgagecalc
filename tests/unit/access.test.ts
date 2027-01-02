import { createHash } from 'node:crypto'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SITE } from '@/mcp/view/contract'
import { createAccess, goodRedirect, returnsTo } from '@/server/access/access'
import { MemoryStore } from '@/server/access/store'

/** The sign-in for the MCP server, through the same functions its routes call, and the real MCP route behind it. */

const SECRET = 'a signing secret only for the tests, over 32 bytes'
const BACK = 'https://claude.ai/api/mcp/auth_callback'
const MCP = `${SITE}/api/mcp`
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const verifier = 'v'.repeat(50)
const challenge = createHash('sha256').update(verifier).digest('base64url')

const setup = () => {
  const store = new MemoryStore()
  store.people.add('owner@example.com')
  // The MCP library looks at the real time too.
  const clock = { now: Date.now() }
  const people: Record<string, { uid: string; email: string }> = { owner: { uid: 'u1', email: 'Owner@Example.com' }, stranger: { uid: 'u2', email: 'stranger@example.com' } }
  const access = createAccess({ site: SITE, secret: SECRET, store, checkSignIn: async (t) => people[t] ?? null, now: () => clock.now })
  return { store, clock, access }
}
let s: ReturnType<typeof setup>
beforeEach(() => {
  s = setup()
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

const send = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${SITE}${path}`, { method: 'POST', body: body instanceof URLSearchParams ? body : JSON.stringify(body), headers })
// Tests read many shapes of answer.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = async (r: Response) => ({ status: r.status, body: (await r.json()) as any })

const register = async (more: object = {}) => read(await s.access.register(send('/api/oauth/register', { client_name: 'Claude', redirect_uris: [BACK], ...more })))
const ask = (client_id: string, more: Record<string, string | undefined> = {}) =>
  s.access.start({ response_type: 'code', client_id, redirect_uri: BACK, code_challenge: challenge, code_challenge_method: 'S256', state: 'st', resource: MCP, ...more })
const decide = async (body: object, headers: Record<string, string> = { origin: SITE }) => read(await s.access.decide(send('/api/oauth/decide', body, headers)))
const token = async (form: Record<string, string>) => read(await s.access.token(send('/api/oauth/token', new URLSearchParams(form))))
const trade = (client_id: string, code: string, more = {}) => token({ grant_type: 'authorization_code', client_id, code, code_verifier: verifier, redirect_uri: BACK, resource: MCP, ...more })
const refresh = (client_id: string, refresh_token: string) => token({ grant_type: 'refresh_token', client_id, refresh_token })
const status = async (bearer?: string) => {
  const r = await s.access.check(new Request(MCP, { method: 'POST', headers: bearer ? { authorization: `Bearer ${bearer}` } : {} }))
  return r instanceof Response ? r.status : 200
}
const opened = async (id: string) => {
  const start = await ask(id)
  if (start.kind !== 'ask') throw new Error(JSON.stringify(start))
  return start
}
async function getCode() {
  const id: string = (await register()).body.client_id
  const yes = await decide({ request: (await opened(id)).request, allow: true, idToken: 'owner' })
  return { id, code: new URL(yes.body.to).searchParams.get('code')!, to: new URL(yes.body.to) }
}
async function connect() {
  const { id, code } = await getCode()
  return { id, code, ...(await trade(id, code)).body as { access_token: string; refresh_token: string } }
}

describe('connecting', () => {
  it('tells an app where to sign in, in the way Claude looks for it', async () => {
    const r = await s.access.check(new Request(MCP, { method: 'POST' })) as Response
    expect(r.status).toBe(401)
    expect(r.headers.get('www-authenticate')).toContain(`resource_metadata="${SITE}/.well-known/oauth-protected-resource/api/mcp"`)
    expect(await s.access.protectedResource().json()).toMatchObject({ resource: MCP, authorization_servers: [SITE] })
    expect(await s.access.authorizationServer().json()).toMatchObject({ issuer: SITE, authorization_endpoint: `${SITE}/connect`, code_challenge_methods_supported: ['S256'] })
  })

  it('goes from nothing to a working connection', async () => {
    const { id, code, to } = await getCode()
    expect(to.origin + to.pathname).toBe(BACK)
    expect(Object.fromEntries(to.searchParams)).toEqual({ code, state: 'st', iss: SITE })
    const { status: ok, body } = await trade(id, code)
    expect(ok).toBe(200)
    expect(body).toMatchObject({ token_type: 'Bearer', expires_in: 3600 })
    expect(await status(body.access_token)).toBe(200)
    // Nothing that opens a door is kept as it is.
    expect(JSON.stringify([...s.store.codes, ...s.store.grants])).not.toMatch(new RegExp(`${code}|${body.refresh_token}`))
  })

  it('works for a real MCP client, and for nobody without a token', async () => {
    vi.resetModules()
    vi.doMock('@/server/access', () => ({ door: async () => ({ access: s.access }) }))
    const { POST, GET } = await import('@/app/api/mcp/route')
    const { access_token } = await connect()
    const through = (bearer?: string) => {
      const client = new Client({ name: 't', version: '1' }, { versionNegotiation: { mode: 'auto' } })
      const transport = new StreamableHTTPClientTransport(new URL(MCP), {
        fetch: (url, init) => { const r = new Request(url, init); return (r.method === 'GET' ? GET : POST)(r) },
        requestInit: bearer ? { headers: { authorization: `Bearer ${bearer}` } } : {},
      })
      return client.connect(transport).then(() => client.listTools())
    }
    expect((await through(access_token)).tools).toHaveLength(9)
    await expect(through()).rejects.toThrow()
    await expect(through(`${access_token.slice(0, -2)}xx`)).rejects.toThrow()
    vi.doUnmock('@/server/access')
  })
})

describe('the list', () => {
  it('refuses a Google account that is not on it, and lets another one try', async () => {
    const { request } = await opened((await register()).body.client_id)
    expect(await decide({ request, allow: true, idToken: 'stranger' })).toMatchObject({ status: 403, body: { error: expect.stringContaining('isn’t on the list') } })
    expect(await decide({ request, allow: true, idToken: 'made up' })).toMatchObject({ status: 403, body: { error: expect.stringContaining('can’t be confirmed') } })
    expect(s.store.codes.size).toBe(0)
    expect((await decide({ request, allow: true, idToken: 'owner' })).status).toBe(200)
  })

  it('counts at every request, so taking someone off works at once', async () => {
    const pending = await getCode()
    const c = await connect()
    s.store.people.clear()
    expect(await status(c.access_token)).toBe(401)
    expect(await refresh(c.id, c.refresh_token)).toMatchObject({ status: 400, body: { error: 'invalid_grant' } })
    expect((await trade(pending.id, pending.code)).status).toBe(400)
  })
})

describe('the answer on the page', () => {
  it('can be no', async () => {
    const { request } = await opened((await register()).body.client_id)
    const { body } = await decide({ request, allow: false })
    expect(Object.fromEntries(new URL(body.to).searchParams)).toMatchObject({ error: 'access_denied', state: 'st' })
    expect((await decide({ request, allow: true, idToken: 'owner' })).status).toBe(410)
  })
  it('counts once, for ten minutes, and only from our own page', async () => {
    const id = (await register()).body.client_id
    const yes = { request: (await opened(id)).request, allow: true, idToken: 'owner' }
    for (const headers of [{}, { origin: 'https://evil.example' }, { origin: 'null' }]) expect((await decide(yes, headers as Record<string, string>)).status).toBe(403)
    expect((await decide(yes)).status).toBe(200)
    expect((await decide(yes)).status).toBe(410)
    const late = (await opened(id)).request
    s.clock.now += 10 * MINUTE
    expect((await decide({ ...yes, request: late })).status).toBe(410)
    for (const bad of [[], { allow: true }, { request: 'x', allow: true }]) expect((await decide(bad)).status).toBe(400)
  })
})

describe('apps', () => {
  it('are sent nowhere unless they and the address are known', async () => {
    const id = (await register()).body.client_id
    expect(await s.access.start({})).toMatchObject({ message: expect.stringContaining('Open this page from the app') })
    expect((await ask('x'.repeat(32))).kind).toBe('wrong')
    expect((await ask('../people/owner')).kind).toBe('wrong')
    for (const redirect_uri of [undefined, 'https://evil.example/', `${BACK}/more`, `${BACK}?a=b`]) expect((await ask(id, { redirect_uri })).kind, redirect_uri).toBe('wrong')
  })
  it('hear what is wrong with the rest of their request', async () => {
    const id = (await register()).body.client_id
    const error = async (more: Record<string, string | undefined>) => {
      const start = await ask(id, more)
      return start.kind === 'back' ? new URL(start.to).searchParams.get('error') : start.kind
    }
    expect(await error({ response_type: 'token' })).toBe('unsupported_response_type')
    expect(await error({ code_challenge: undefined })).toBe('invalid_request')
    expect(await error({ code_challenge_method: 'plain' })).toBe('invalid_request')
    expect(await error({ resource: 'https://other.example/mcp' })).toBe('invalid_target')
    expect(await error({ resource: undefined })).toBe('ask')
  })
  it('on this computer may come back on another port, as Claude Code does', async () => {
    const id = (await register({ redirect_uris: ['http://localhost:3118/callback'] })).body.client_id
    expect((await ask(id, { redirect_uri: 'http://localhost:50123/callback' })).kind).toBe('ask')
    expect((await ask(id, { redirect_uri: 'http://localhost:50123/other' })).kind).toBe('wrong')
    expect((await ask(id, { redirect_uri: 'http://127.0.0.1:3118/callback' })).kind).toBe('wrong')
    const web = (await register()).body.client_id
    expect((await ask(web, { redirect_uri: BACK.replace('claude.ai', 'claude.ai:8443') })).kind).toBe('wrong')
  })
  it('can only register safe addresses, and names that hide nothing', async () => {
    for (const good of [BACK, 'http://127.0.0.1:9/cb', 'http://[::1]/cb', 'cursor://anysphere/cb']) expect(goodRedirect(good), good).toBe(true)
    for (const bad of ['http://evil.example/', 'javascript:alert(1)', 'data:text/html,x', 'https://a@b.example/', `${BACK}#x`, 'nonsense', 5, `https://a.example/${'x'.repeat(600)}`]) expect(goodRedirect(bad), String(bad)).toBe(false)
    expect((await register({ redirect_uris: ['javascript:alert(1)'] })).body.error).toBe('invalid_redirect_uri')
    expect((await register({ redirect_uris: [] })).status).toBe(400)
    expect((await register({ client_name: 'Cla\u202eude\n\u200b  AI' })).body.client_name).toBe('Claude AI')
    expect((await register({ client_name: 7 })).body.client_name).toBe('An app')
    expect(returnsTo(BACK)).toBe('claude.ai')
    expect(returnsTo('http://localhost:1/x')).toBe('an app on this computer')
  })
  it('cannot fill the database', async () => {
    for (let i = 0; i < 60; i++) expect((await register()).status).toBe(201)
    expect((await register()).status).toBe(429)
    s.clock.now += 61 * MINUTE
    expect((await register()).status).toBe(201)
    expect((await read(await s.access.register(send('/api/oauth/register', { client_name: 'x'.repeat(20_000), redirect_uris: [BACK] })))).status).toBe(400)
  })
})

describe('tokens', () => {
  it('need the code, its app, its address and its proof', async () => {
    const other = (await register()).body.client_id
    const { id, code } = await getCode()
    expect((await trade(other, code)).body.error).toBe('invalid_grant')
    expect((await trade(id, code, { code_verifier: 'w'.repeat(50) })).body.error).toBe('invalid_grant')
    expect((await trade(id, code, { redirect_uri: 'https://claude.ai/other' })).body.error).toBe('invalid_grant')
    expect((await trade(id, code, { resource: 'https://other.example' })).body.error).toBe('invalid_target')
    expect(await trade('y'.repeat(32), code)).toMatchObject({ status: 401, body: { error: 'invalid_client' } })
    expect((await token({ grant_type: 'password', client_id: id })).body.error).toBe('unsupported_grant_type')
    expect((await trade(id, code)).status).toBe(200)
  })
  it('a code that is used again ends what it opened, and an old one opens nothing', async () => {
    const c = await connect()
    expect((await trade(c.id, c.code)).status).toBe(400)
    expect(await status(c.access_token)).toBe(401)
    const { id, code } = await getCode()
    s.clock.now += 2 * MINUTE
    expect((await trade(id, code)).status).toBe(400)
  })
  it('last an hour, and are renewed for as long as they are used', async () => {
    const c = await connect()
    s.clock.now += 61 * MINUTE
    expect(await s.access.check(new Request(MCP, { headers: { authorization: `Bearer ${c.access_token}` } }))).toMatchObject({ status: 401 })
    let last = c.refresh_token
    for (let i = 0; i < 3; i++) {
      s.clock.now += 80 * DAY
      const next = await refresh(c.id, last)
      expect(next.status).toBe(200)
      last = next.body.refresh_token
    }
    s.clock.now += 90 * DAY
    expect((await refresh(c.id, last)).body.error).toBe('invalid_grant')
  })
  it('forgive one lost answer, but not a stolen refresh token', async () => {
    const c = await connect()
    const first = await refresh(c.id, c.refresh_token)
    s.clock.now += 30_000
    const again = await refresh(c.id, c.refresh_token)
    expect([first.status, again.status]).toEqual([200, 200])
    s.clock.now += 31_000
    expect((await refresh(c.id, c.refresh_token)).status).toBe(400)
    // The thief's try ended the whole connection.
    expect((await refresh(c.id, again.body.refresh_token)).status).toBe(400)
  })
  it('that were changed or made for elsewhere are refused', async () => {
    const c = await connect()
    const elsewhere = createAccess({ site: 'https://other.example', secret: SECRET, store: s.store, checkSignIn: async () => null, now: () => s.clock.now })
    const key = createAccess({ site: SITE, secret: `${SECRET}!`, store: s.store, checkSignIn: async () => null, now: () => s.clock.now })
    const request = () => new Request(MCP, { headers: { authorization: `Bearer ${c.access_token}` } })
    for (const [name, door, expected] of [['ours', s.access, null], ['another site', elsewhere, 401], ['another key', key, 401]] as const) {
      const r = await door.check(request())
      expect(r instanceof Response ? r.status : null, name).toBe(expected)
    }
    for (const bad of ['', 'x', 'fc_at_v1.e30.' + 'A'.repeat(43), c.refresh_token]) expect(await status(bad || undefined)).toBe(401)
  })
  it('stop when the app says goodbye, but not when another app does', async () => {
    const c = await connect()
    const bye = async (client_id: string, given: string) => (await s.access.revoke(send('/api/oauth/revoke', new URLSearchParams({ client_id, token: given })))).status
    expect(await bye('z'.repeat(32), c.refresh_token)).toBe(200)
    const forged = `${c.refresh_token.slice(0, -3)}AAA`
    expect(await bye(c.id, forged)).toBe(200)
    expect(await status(c.access_token)).toBe(200)
    expect(await bye(c.id, c.refresh_token)).toBe(200)
    expect(await status(c.access_token)).toBe(401)
  })
})

describe('a server', () => {
  it('online is never open by accident', async () => {
    vi.doUnmock('@/server/access')
    vi.resetModules()
    const { mode } = await import('@/server/access')
    const ready = { MCP_SIGNING_SECRET: SECRET, FIREBASE_WEB_CONFIG: '{}' }
    expect(mode({ NODE_ENV: 'production' })).toBe('closed')
    expect(mode({ NODE_ENV: 'production', ...ready, MCP_SIGNING_SECRET: 'short' })).toBe('closed')
    expect(mode({ NODE_ENV: 'production', ...ready, FIREBASE_WEB_CONFIG: undefined })).toBe('closed')
    expect(mode({ NODE_ENV: 'production', ...ready })).toBe('locked')
    // Settings for a sign-in win over the switch that opens it for tests.
    expect(mode({ NODE_ENV: 'production', ...ready, MCP_OPEN: '1' })).toBe('locked')
    expect(mode({ NODE_ENV: 'production', MCP_OPEN: '1' })).toBe('open')
    expect(mode({ NODE_ENV: 'development' })).toBe('open')
  })
})
