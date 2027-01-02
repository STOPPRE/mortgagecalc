import { expect, test } from '@playwright/test'
import { SITE } from '@/mcp/view/contract'
import { ask } from './support/chat'

const buyer = { annual_income_usd: 110_000, cash_available_usd: 60_000, monthly_debts_usd: 500 }

test('the page has an icon for every browser, and a picture for shared links', async ({ request }) => {
  const html = await (await request.get('/mortgage')).text()
  const found = [...html.matchAll(/<(?:link|meta)[^>]*(?:rel="(?:icon|apple-touch-icon)"|property="og:image"|name="twitter:image")[^>]*>/g)].map(([tag]) => /(?:href|content)="([^"]+)"/.exec(tag)![1])
  expect(found.length).toBeGreaterThanOrEqual(5)
  for (const address of [...found, '/favicon.ico']) {
    const { pathname, search } = new URL(address, SITE)
    const answer = await request.get(pathname + search)
    expect(answer.status(), address).toBe(200)
    expect(answer.headers()['content-type'], address).toMatch(/^image\//)
  }
})

test('rates say which week they are from', async ({ request }) => {
  const market = await (await request.get('/api/rates')).json()
  expect(market.weekOf).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  for (const term of [10, 15, 20, 30]) expect(market.byTerm[term]).toBeGreaterThan(0.01)
  expect(market.source).toBeTruthy()
  expect(market.insuranceIndex).toBeGreaterThan(0)
})

test('places are found, opened, or honestly missing', async ({ request }) => {
  const { matches } = await (await request.get('/api/places?q=austin')).json()
  expect(matches[0]).toEqual({ id: 'austin-tx', label: 'Austin, TX', detail: 'Travis County' })
  const { area } = await (await request.get('/api/places/austin-tx')).json()
  expect(area).toMatchObject({ label: 'Austin, TX', state: 'TX', fips: '48453' })
  for (const id of ['nowhere-zz', '__proto__', 'constructor', '%2e%2e%2fetc', '99999']) expect((await request.get(`/api/places/${id}`)).status(), id).toBe(404)
  for (const q of ['', '%00', '%F0%9F%8F%A0', 'x'.repeat(4_000)]) expect(await (await request.get(`/api/places?q=${q}`)).json()).toEqual({ matches: [] })
})

test('the first address still takes the old fields', async ({ request }) => {
  const old = { annualIncome: 120_000, assets: 80_000, monthlyDebts: 500, maxLTV: 80, propertyTaxRate: 1.2, insuranceRate: 0.5, maxDTI: 43, interestRate: 6.5, requiredReserves: 6 }
  const answer = await (await request.post('/api/calculate', { data: old })).json()
  expect(answer.purchasePrice).toBeGreaterThan(100_000)
  expect(answer.downPayment + answer.loanAmount).toBeCloseTo(answer.purchasePrice, 2)
  expect(answer.principalAndInterest + answer.homeownersInsurance + answer.propertyTax).toBeCloseTo(answer.monthlyPayment, 6)
  for (const bad of [{ ...old, annualIncome: 'abc' }, { ...old, monthlyDebts: -1 }, {}, null, [], 'text']) expect((await request.post('/api/calculate', { data: bad as object })).status(), JSON.stringify(bad)).toBe(400)
})

test('the page that connects an assistant says so when nobody asked for it, and no other site can frame it', async ({ page }) => {
  const answer = (await page.goto('/connect'))!
  expect(answer.headers()['content-security-policy']).toContain("frame-ancestors 'none'")
  await expect(page.getByTestId('connect-notice')).toBeVisible()
})

test('a server with a sign-in says where it is', async ({ request }) => {
  const answer = await request.post('/api/mcp', { data: {} })
  test.skip(answer.status() !== 401, 'This server is open.')
  const document = /resource_metadata="([^"]+)"/.exec(answer.headers()['www-authenticate'])![1]
  const { resource, authorization_servers: [issuer] } = await (await request.get(new URL(document).pathname)).json()
  expect(resource).toBe(`${SITE}/api/mcp`)
  expect(issuer).toBe(SITE)
  expect((await (await request.get('/.well-known/oauth-authorization-server')).json()).issuer).toBe(SITE)
})

test.describe('for agents', () => {
  test.beforeEach(async ({ request }) => {
    test.skip((await request.post('/api/mcp', { data: {} })).status() === 401, 'This server needs a sign-in.')
  })

  test('only pages from chat apps and this site may call it', async ({ request }) => {
    const call = (origin?: string) => request.post('/api/mcp', {
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(origin ? { Origin: origin } : {}) },
      data: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } } },
    })
    expect((await call()).status()).toBe(200)
    expect((await call('https://claude.ai')).status()).toBe(200)
    expect((await call('https://example.com')).status()).toBe(403)
  })

  test('answers over the network', async ({ baseURL }) => {
    const { result, html } = await ask(baseURL!, 'estimate_affordability', { ...buyer, location: 'Austin, TX' })
    expect(result.isError).toBeFalsy()
    expect((result.structuredContent as { max_price_usd: number }).max_price_usd).toBeGreaterThan(100_000)
    expect(html).toContain('<div id="root">')
  })

  test('explains a mistake instead of failing', async ({ baseURL }) => {
    const { result } = await ask(baseURL!, 'estimate_affordability', { ...buyer, location: 'Atlantis' })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('Atlantis')
  })
})
