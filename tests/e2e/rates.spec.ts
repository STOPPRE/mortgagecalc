import type { APIRequestContext, Page } from '@playwright/test'
import { DEFAULT_SCENARIO, evaluate, percent, placeOf, type Area, type Scenario } from '@/engine'
import { fromHash } from '@/lib/link'
import type { Market } from '@/server/market'
import { expect, expectPrice, open, shownPrice, test, type } from './support/test'

/** The page is made once and comes with the rates of that day. This week's arrive a moment later, when someone may already be using it. */

/** Rates half a point higher and an insurance index 5% higher, which the page gets when the test lets them go. */
async function newRates(page: Page, request: APIRequestContext) {
  const real = await (await request.get('/api/rates')).json() as Market
  const byTerm = Object.fromEntries(Object.entries(real.byTerm).map(([years, rate]) => [years, Math.round((rate + 0.005) * 1e5) / 1e5])) as Market['byTerm']
  const next: Market = { ...real, weekOf: '2099-03-02', byTerm, insuranceIndex: real.insuranceIndex * 1.05, insuranceIndexFrom: { month: '2099-01', retrieved: '2099-03-03' } }
  let release = () => {}
  const gate = new Promise<void>((done) => { release = done })
  await page.route('**/api/rates', async (route) => { await gate; await route.fulfill({ json: next }).catch(() => {}) })
  return {
    rate: percent(byTerm[30]),
    come: async () => { release(); await expect(page.getByTestId('rate-label')).toContainText('week of Mar 2') },
    /** What the engine says with them. */
    priceFor: async (change: Partial<Scenario> = {}, id = 'us') => {
      const { area } = await (await request.get(`/api/places/${id}`)).json() as { area: Area }
      return evaluate({ ...DEFAULT_SCENARIO, ...change }, placeOf(area, next.insuranceIndex), byTerm).best!.price
    },
  }
}

for (const place of [undefined, 'austin-tx']) test(`newer rates move the whole page at once${place ? ', also one from a link' : ''}`, async ({ page, request }) => {
  const { rate, come, priceFor } = await newRates(page, request)
  await open(page, place && `income=150000&place=${place}`)
  const before = await shownPrice(page)
  // Every picture of the page from here on: no old price next to a new rate.
  await page.evaluate(() => {
    const seen = new Set<string>()
    const look = () => {
      const texts = ['rate-label', 'price'].map((id) => document.querySelector(`[data-testid="${id}"]`)!.textContent)
      seen.add([...texts, document.querySelector<HTMLInputElement>('[data-testid=rate]')!.placeholder, document.querySelector('#sources ~ dl dd')!.textContent].join(' | '))
      requestAnimationFrame(look)
    }
    look()
    Object.assign(window, { seen })
  })
  await come()
  const price = await priceFor(place ? { annualIncome: 150_000 } : {}, place)
  await expectPrice(page, price)
  expect(before - price).toBeGreaterThan(5_000)
  await expect(page.getByTestId('rate')).toHaveAttribute('placeholder', rate)
  await expect(page.locator('#sources ~ dl')).toContainText(`${rate} for 30 years in the week of Mar 2`)
  const seen = await page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen])
  expect(seen, seen.join('\n')).toHaveLength(2)
  expect(new URL(page.url()).hash).toBe(place ? `#income=150000&place=${place}` : '')
})

test('newer rates leave the ones someone typed alone', async ({ page, request }) => {
  const { come } = await newRates(page, request)
  await open(page, 'rate=6.5&insurance=2400')
  const before = await shownPrice(page)
  await come()
  await page.waitForTimeout(300)
  await expectPrice(page, before)
  await expect(page.getByTestId('rate')).toHaveValue('6.5%')
})

test('newer rates take nothing from someone who is typing', async ({ page, request }) => {
  const { come, priceFor } = await newRates(page, request)
  await open(page)
  await type(page, 'income', '15')
  await come()
  await page.keyboard.type('0000')
  await expect(page.getByTestId('income')).toHaveValue(/^\$?150,?000$/)
  await expectPrice(page, await priceFor({ annualIncome: 150_000 }))
})

test('newer rates show in the empty box of the rate, also while someone is in it', async ({ page, request }) => {
  const { rate, come, priceFor } = await newRates(page, request)
  await open(page)
  await page.getByTestId('rate').click()
  await come()
  await expect(page.getByTestId('rate')).toHaveAttribute('placeholder', rate)
  await page.keyboard.type('5')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('rate')).toHaveValue(/^5(\.0+)?%$/)
  await expectPrice(page, await priceFor({ ratePercent: 5 }))
})

test('newer rates leave the house in the hand that moves it', async ({ page, request }) => {
  const { come, priceFor } = await newRates(page, request)
  await open(page)
  const pin = () => page.getByTestId('pin').evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
  const { x, y } = await pin()
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 30, y - 10, { steps: 6 })
  await come()
  for (const by of [30, 45, 60]) {
    await page.mouse.move(x + by, y - 10, { steps: 4 })
    await expect.poll(async () => Math.abs((await pin()).x - x - by)).toBeLessThan(1)
  }
  await page.mouse.up()
  await page.waitForTimeout(600)
  const { scenario } = fromHash(new URL(page.url()).hash)
  expect(scenario.annualIncome).toBeGreaterThan(DEFAULT_SCENARIO.annualIncome)
  await expectPrice(page, await priceFor(scenario))
})

test('the page asks for this week’s rates before its own scripts are here, once, and then has the places loaded', async ({ page }) => {
  const asked: string[] = []
  page.on('request', (r) => { const { pathname, search } = new URL(r.url()); if (pathname.startsWith('/api/')) asked.push(pathname + search) })
  let letGo = () => {}
  const gate = new Promise<void>((done) => { letGo = done })
  await page.route('**/_next/static/**/*.js', async (route) => { await gate; await route.continue().catch(() => {}) })
  await page.goto('/mortgage', { waitUntil: 'commit' })
  await expect.poll(() => asked).toEqual(['/api/rates'])
  letGo()
  await expect.poll(() => asked).toEqual(['/api/rates', '/api/places?q='])
  // An answer that nobody reads stays open, and holds on to its connection.
  await page.waitForLoadState('networkidle')
})

test.describe('when this week’s rates don’t come', () => {
  test.use({ expected: [/Failed to load resource/] })

  test('the page keeps its own, and says so once they are old', async ({ page, request }) => {
    const { weekOf } = await (await request.get('/api/rates')).json() as Market
    await page.route('**/api/rates', (r) => r.fulfill({ status: 500, body: '' }))
    await open(page)
    const before = [await page.getByTestId('rate-label').innerText(), await shownPrice(page)]
    await expect(page.getByText(/days old/)).toHaveCount(0)
    await page.clock.setFixedTime(Date.parse(`${weekOf}T15:00:00Z`) + 40 * 86_400_000)
    await page.reload()
    await expect(page.getByText(/This one is 4\d days old\./)).toBeVisible()
    expect([await page.getByTestId('rate-label').innerText(), await shownPrice(page)]).toEqual(before)
  })
})

test('the server hands out a finished page, which only the browser may keep', async ({ request }) => {
  test.skip(!process.env.BASE_URL, 'The development server makes the page for each visit.')
  const headers = (await request.get('/mortgage')).headers()
  expect(headers).toMatchObject({ 'cache-control': 'private, no-cache', 'x-nextjs-cache': 'HIT' })
  expect((await request.get('/mortgage', { headers: { 'If-None-Match': headers.etag } })).status()).toBe(304)
})
