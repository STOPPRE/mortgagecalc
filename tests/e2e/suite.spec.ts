import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, open, shownPrice, test } from './support/test'

/** The home page, the growth, loan payoff and early or late calculators, and what the calculators share. */

const awake = (page: Page, box: string) => page.waitForFunction((id) => {
  const el = document.querySelector(id)
  return el && Object.keys(el).some((k) => k.startsWith('__reactProps')) && !('restoring' in document.documentElement.dataset)
}, box)
const openGrowth = async (page: Page, hash = '') => { await page.goto(`/growth${hash}`); await awake(page, '#years') }
const openPayoff = async (page: Page, hash = '') => { await page.goto(`/payoff${hash}`); await awake(page, '#balance') }
const openStart = async (page: Page, hash = '') => { await page.goto(`/early-or-late${hash}`); await awake(page, '#from') }
const openHome = async (page: Page) => { await page.goto('/'); await awake(page, '[data-testid=card-growth] input') }
const SIZES = [320, 390, 768, 1440]

test.describe('the home page', () => {
  test('leads to each calculator with the numbers on its card', async ({ page }) => {
    await openHome(page)
    const growth = page.getByTestId('card-growth')
    await expect(growth).toContainText('$343,778 at 8%, or $232,643 at 5%.')
    await growth.getByRole('slider').fill('1000')
    await expect(growth.getByText('$1,000')).toBeVisible()
    const [promised] = /\$[\d,]+/.exec(await growth.locator('.calc-card-result').innerText())!
    await growth.getByRole('link').click()
    await expect(page).toHaveURL(/\/growth$/)
    await expect(page.locator('#shared-monthly')).toHaveValue('1,000')
    await expect(page.getByTestId('figures')).toContainText(promised)
  })
  test('has a loan card that agrees with the loan page', async ({ page }) => {
    await openHome(page)
    const card = page.getByTestId('card-payoff')
    await expect(card).toContainText('2 years 10 months sooner, with $3,656 less interest.')
    await card.getByRole('slider').fill('0')
    await expect(card).toContainText('$11,799 of interest over 10 years.')
    await card.getByRole('slider').fill('300')
    const [promised] = /\$[\d,]+/.exec(await card.locator('.calc-card-result').innerText())!
    await card.getByRole('link').click()
    await expect(page).toHaveURL(/\/payoff$/)
    await expect(page.locator('#extraMonthly')).toHaveValue('300')
    await expect(page.getByTestId('finding')).toContainText(`${promised} less interest`)
  })
  test('has an early or late card that agrees with its page', async ({ page }) => {
    await openHome(page)
    const card = page.getByTestId('card-early')
    await expect(card).toContainText('$55,461 more from starting early, with $36,000 put in against $108,000.')
    await card.getByRole('slider').fill('30')
    await expect(card).toContainText('Age 30')
    await expect(card).toContainText('$118,864 more from starting late')
    await card.getByRole('link').click()
    await expect(page).toHaveURL(/\/early-or-late$/)
    await expect(page.locator('#lateFrom')).toHaveValue('30')
    await expect(page.getByTestId('finding')).toContainText('Starting late finishes $118,864 ahead.')
  })
  test('draws what the sliders say', async ({ page }) => {
    await openHome(page)
    // Ten years as agreed, and 7 years 2 months with the extra money: two whole years have come off.
    const off = page.getByTestId('drawing-payoff').locator('[data-off]')
    await expect(off).toHaveCount(2)
    await page.getByTestId('card-payoff').getByRole('slider').fill('0')
    await expect(off).toHaveCount(0)
    for (const id of ['mortgage', 'growth', 'early']) {
      const [drawing, slider] = [page.getByTestId(`drawing-${id}`), page.getByTestId(`card-${id}`).getByRole('slider')]
      const before = await drawing.innerHTML()
      await slider.fill((await slider.getAttribute('max'))!)
      await expect.poll(() => drawing.innerHTML()).not.toBe(before)
    }
  })
  test('has a mortgage card that agrees with the mortgage page', async ({ page }) => {
    await openHome(page)
    const card = page.getByTestId('card-mortgage')
    await card.getByRole('slider').fill('150000')
    const promised = Number(/\$([\d,]+)/.exec(await card.locator('.calc-card-result').innerText())![1].replace(/,/g, ''))
    await card.getByRole('link').click()
    await expect(page).toHaveURL(/\/mortgage#income=150000&rate=6.5$/)
    await expect(page.getByTestId('income')).toHaveValue(/150,000/)
    // The card is from the day the site was built. The page may have a newer insurance index, which moves the price a little.
    await expect.poll(async () => Math.abs((await shownPrice(page)) / promised - 1)).toBeLessThan(0.02)
    await page.getByTestId('suite-home').click()
    await expect(page).toHaveURL(/\/$/)
  })
  test('sends links from before the suite on to the mortgage calculator', async ({ page }) => {
    await page.goto('/#income=95000&debts=0')
    await expect(page).toHaveURL(/\/mortgage#income=95000&debts=0$/)
    await expect(page.getByTestId('income')).toHaveValue(/95,000/)
  })
  test('names the agencies whose data its example uses', async ({ page }) => {
    await openHome(page)
    await expect(page.getByText('This product uses FHFA data but is neither endorsed nor certified by FHFA.')).toBeVisible()
    await expect(page.getByText(/retrieved \w+ \d+, \d{4}\. BLS\.gov cannot vouch for the data/)).toBeVisible()
  })
})

test.describe('the growth calculator', () => {
  test('answers as you type', async ({ page }) => {
    await openGrowth(page)
    await expect(page.getByTestId('finding')).toContainText('Scenario 2 finishes $111,135 ahead.')
    for (const text of ['$232,643', '79%', '164.4%', '2.64×']) await expect(page.getByTestId('figures')).toContainText(text)
    await page.fill('#rate1', '10')
    await expect(page.getByTestId('growth-chart')).toContainText('$452,965')
    await expect(page.getByTestId('finding')).toContainText('$220,322')
    await page.fill('#years', '30')
    await page.fill('#rate1', '8')
    await expect(page.getByTestId('growth-chart')).toContainText('$854,537')
    await page.getByRole('button', { name: 'By month' }).click()
    await expect(page.getByTestId('schedule').locator('tbody tr').last()).toContainText('360')
  })
  test('can be read year by year with the keyboard', async ({ page }) => {
    await openGrowth(page)
    await page.locator('.chart-hit').focus()
    await page.keyboard.press('Home')
    await page.keyboard.press('PageUp')
    await expect(page.locator('.tooltip')).toContainText('Year 5')
    await expect(page.locator('.tooltip')).toContainText('$51,636.89')
    await page.keyboard.press('Escape')
    await expect(page.locator('.tooltip')).toHaveCount(0)
  })
  test('takes separate amounts, inflation and a loss', async ({ page }) => {
    await openGrowth(page)
    await page.locator('#linked').uncheck()
    await page.fill('#s1-start', '20000')
    await page.fill('#rate1', '-5')
    await page.locator('#inflationOn').check()
    await expect(page.getByTestId('figures')).toContainText('Lost')
    await expect(page.getByTestId('growth-chart')).toContainText('Today’s dollars')
  })
  test('keeps the last forecast while a box holds something wrong', async ({ page }) => {
    await openGrowth(page)
    await page.fill('#years', '0')
    await expect(page.locator('#years-error')).toHaveText('Enter a whole number of years from 1 to 60.')
    await expect(page.locator('.notice')).toContainText('Showing the last valid forecast')
    await expect(page.getByTestId('figures')).toContainText('$343,778')
  })
  test('remembers the numbers, and a link wins over them', async ({ page }) => {
    await openGrowth(page)
    await page.fill('#years', '12')
    await expect.poll(() => page.evaluate(() => localStorage.getItem('fincast.growth'))).toContain('y=12')
    await page.reload()
    await expect(page.locator('#years')).toHaveValue('12')
    await page.goto('about:blank')
    await openGrowth(page, '#y=40&n1=Savings&r1=2')
    await expect(page.locator('#years')).toHaveValue('40')
    await expect(page.getByTestId('figures')).toContainText('Savings')
    await expect(page).toHaveURL(/\/growth$/)
    // A link can also be opened in a tab that has the page already.
    await page.evaluate(() => { location.hash = 'y=7' })
    await expect(page.locator('#years')).toHaveValue('7')
  })
  test('keeps what was typed before its script was here', async ({ page }) => {
    let letGo = () => {}
    const held = new Promise<void>((done) => { letGo = done })
    await page.route('**/*.js', async (route) => { await held; await route.continue() })
    await page.goto('/growth', { waitUntil: 'commit' })
    await page.fill('#years', '35')
    letGo()
    await awake(page, '#years')
    await expect(page.locator('#years')).toHaveValue('35')
    await expect(page.getByTestId('finding')).toContainText('After 35 years')
  })
})

test.describe('the loan payoff calculator', () => {
  test('opens with a worked example and answers as you type', async ({ page }) => {
    await openPayoff(page)
    const [finding, figures] = [page.getByTestId('finding'), page.getByTestId('figures')]
    await expect(finding).toContainText('Paid off 2 years 10 months sooner, with $3,656 less interest.')
    for (const text of ['$11,799', '$348.33', '$8,143', '$448.33', '7 years 2 months']) await expect(figures).toContainText(text)
    await page.fill('#extraMonthly', '0')
    await expect(finding).toContainText('Paid off in 10 years, after $11,799 of interest.')
    await expect(figures).not.toContainText('Paying extra')
    await page.fill('#extraNow', '30000')
    await expect(finding).toContainText('Paid off today,')
    await expect(page.getByTestId('payments')).toHaveCount(0)
    await page.fill('#extraNow', '5000')
    await expect(page.getByTestId('schedule').locator('tbody tr').first()).toContainText('Today')
    await page.getByRole('button', { name: 'By month' }).click()
    await expect(page.getByTestId('schedule').locator('tbody tr').last()).toContainText('$0.00')
  })
  test('says in which month the loan ends, counted from today', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2027-01-15T17:00:00Z'))
    await openPayoff(page)
    await expect(page.getByTestId('finding')).toContainText('Your last payment would be in March 2034.')
    await expect(page.getByTestId('figures')).toContainText('January 2037')
  })
  test('takes a payment instead of the years, and says when it is too small', async ({ page }) => {
    await openPayoff(page)
    await page.locator('#byPayment').check()
    // The payment for ten years, rounded up to the cent, so the answer stays the same.
    await expect(page.locator('#payment')).toHaveValue('348.33')
    await expect(page.getByTestId('figures')).toContainText('10 years')
    await page.fill('#payment', '175')
    await expect(page.locator('#payment-error')).toContainText('The first month’s interest is $175.00.')
    await expect(page.locator('.notice')).toContainText('Showing the last valid result')
    await expect(page.getByTestId('figures')).toContainText('$11,799')
    await page.fill('#payment', '600')
    await expect(page.locator('#payment-error')).toHaveCount(0)
    await expect(page.getByTestId('figures')).toContainText('$600.00')
  })
  test('can be read year by year, and a short loan month by month', async ({ page }) => {
    await openPayoff(page)
    await page.locator('.chart-hit').focus()
    await page.keyboard.press('Home')
    await expect(page.locator('.tooltip')).toContainText('$30,000.00')
    await page.keyboard.press('PageUp')
    await expect(page.locator('.tooltip')).toContainText('Year 5')
    await expect(page.locator('.tooltip')).toContainText('$10,431.84')
    await page.keyboard.press('End')
    await expect(page.locator('.tooltip')).toContainText('$0.00')
    await page.fill('#years', '2')
    await page.locator('.chart-hit').focus()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('.tooltip')).toContainText('Month 1')
  })
  test('remembers the numbers, and a link wins over them', async ({ page }) => {
    await openPayoff(page)
    await page.fill('#balance', '12000')
    await expect.poll(() => page.evaluate(() => localStorage.getItem('fincast.payoff'))).toContain('a=12000')
    await page.reload()
    await expect(page.locator('#balance')).toHaveValue('12,000')
    await page.goto('about:blank')
    await openPayoff(page, '#a=5000&r=20&by=payment&p=200')
    await expect(page.locator('#payment')).toHaveValue('200')
    await expect(page).toHaveURL(/\/payoff$/)
  })
})

test.describe('the early or late calculator', () => {
  test('opens with a worked example and answers as you type', async ({ page }) => {
    await openStart(page)
    const [finding, figures] = [page.getByTestId('finding'), page.getByTestId('figures')]
    await expect(finding).toContainText('Starting early finishes $55,461 ahead.')
    for (const text of ['$421,453', '$36,000', 'Age 25 to 35', '$365,991', '$108,000', 'Age 35 to 65']) await expect(figures).toContainText(text)
    await expect(page.getByTestId('waiting')).toContainText('$345.46 a month')
    await page.fill('#lateFrom', '30')
    await expect(finding).toContainText('after passing Early at age 47')
    await page.locator('#same').uncheck()
    await page.fill('#lateMonthly', '100')
    await expect(finding).toContainText('Starting early finishes')
    await page.locator('#inflationOn').check()
    await expect(page.getByTestId('start-chart')).toContainText('Dollars of age 25')
    await page.fill('#monthly', '0')
    await page.fill('#lateMonthly', '0')
    await expect(finding).toContainText('Add an amount')
    await expect(page.getByTestId('start-chart')).toHaveCount(0)
  })
  test('says which age is wrong and keeps the last answer', async ({ page }) => {
    await openStart(page)
    await page.fill('#stop', '20')
    await expect(page.locator('#stop-error')).toHaveText('Enter an age over 25, when Early starts.')
    await expect(page.locator('.notice')).toContainText('Showing the last valid comparison')
    await expect(page.getByTestId('figures')).toContainText('$421,453')
  })
  test('is read by age, in the chart and in the schedule', async ({ page }) => {
    await openStart(page)
    await page.locator('.chart-hit').focus()
    await page.keyboard.press('Home')
    await expect(page.locator('.tooltip')).toContainText('Age 25')
    await page.keyboard.press('PageUp')
    await page.keyboard.press('PageUp')
    await expect(page.locator('.tooltip')).toContainText('Age 35')
    await expect(page.locator('.tooltip')).toContainText('$51,925.44')
    const last = page.getByTestId('schedule').locator('tbody tr').last()
    await expect(last).toContainText('65')
    await expect(last).toContainText('$421,45')
  })
  test('remembers the numbers, and a link wins over them', async ({ page }) => {
    await openStart(page)
    await page.fill('#end', '70')
    await expect.poll(() => page.evaluate(() => localStorage.getItem('fincast.early-or-late'))).toContain('e=70')
    await page.reload()
    await expect(page.locator('#end')).toHaveValue('70')
    await page.goto('about:blank')
    await openStart(page, '#f=20&s=22&l=40&m=50&n=75&same=0')
    await expect(page.locator('#lateMonthly')).toHaveValue('75')
    await expect(page.locator('#end')).toHaveValue('65')
    await expect(page).toHaveURL(/\/early-or-late$/)
  })
})

for (const device of ['light', 'dark'] as const) {
  test(`light is white and dark is navy on every page, on a device set to ${device}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: device })
    const looks = () => page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      page: getComputedStyle(document.body).backgroundColor,
      // `only` keeps Safari's Adaptive Dark Mode from turning the light look into a dark one of its own. Engines write the words in either order.
      scheme: getComputedStyle(document.documentElement).colorScheme.split(' ').sort().join(' '),
      bar: [...new Set([...document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')].map((m) => m.content))],
      // Sections as wide as the page. The mortgage page once had a dark one in the light look.
      bands: [...new Set([...document.querySelectorAll('main section, main > *')].filter((e) => e.getBoundingClientRect().width >= innerWidth - 2)
        .map((e) => getComputedStyle(e).backgroundColor).filter((c) => c !== 'rgba(0, 0, 0, 0)'))],
    }))
    const LIGHT = { theme: 'light', scheme: 'light only', page: 'rgb(255, 255, 255)', bar: ['#ffffff'] }
    const DARK = { theme: 'dark', scheme: 'dark', page: 'rgb(13, 28, 39)', bar: ['#0d1c27'] }
    for (const path of ['/', '/mortgage', '/growth', '/payoff', '/early-or-late']) {
      await page.goto(path)
      await expect.poll(looks, path).toMatchObject(device === 'light' ? LIGHT : DARK)
      await page.getByTestId('theme').click()
      await expect.poll(looks, `${path} after the switch`).toMatchObject(device === 'light' ? DARK : LIGHT)
      if (device === 'dark') expect((await looks()).bands.filter((c) => c !== LIGHT.page), path).toEqual([])
      await page.evaluate(() => localStorage.clear())
    }
  })
}

test('one choice of theme holds on every page', async ({ page }) => {
  await openHome(page)
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme)
  expect(await theme()).toBe('light')
  await page.getByTestId('theme').click()
  expect(await theme()).toBe('dark')
  await openGrowth(page)
  expect(await theme()).toBe('dark')
  await open(page)
  expect(await theme()).toBe('dark')
})

test('an address without a page says so, and leads home', async ({ page }) => {
  // Chromium reports a page that answers 404 as an error, and these tests allow none.
  await page.route('**/no-such/page', async (route) => {
    const response = await route.fetch()
    expect(response.status()).toBe(404)
    await route.fulfill({ response, status: 200 })
  })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/no-such/page')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nothing is at this address.')
  await page.getByRole('link', { name: 'Go to the home page' }).click()
  await expect(page).toHaveURL(/\/$/)
  expect((await page.request.get('/api/nothing')).status()).toBe(404)
})

test('the menu takes one line on the smallest phone, on every page', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  for (const path of ['/', '/mortgage', '/early-or-late']) {
    await page.goto(path)
    const tops = await page.locator('.suite-nav a').evaluateAll((links) => links.map((a) => Math.round(a.getBoundingClientRect().top)))
    expect(tops.length).toBe(4)
    expect(new Set(tops).size, path).toBe(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(320)
  }
})

for (const path of ['/', '/growth', '/payoff', '/early-or-late']) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`${path} in ${colorScheme} fits every width and can be used by everyone`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.goto(path)
      await awake(page, 'input[type=range]')
      for (const width of SIZES) {
        await page.setViewportSize({ width, height: 900 })
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${width} px`).toBeLessThanOrEqual(0)
        const { violations } = await new AxeBuilder({ page }).analyze()
        expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0].target}`), `${width} px`).toEqual([])
      }
    })
  }
}
