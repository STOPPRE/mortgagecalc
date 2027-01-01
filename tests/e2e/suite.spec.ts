import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, open, shownPrice, test } from './support/test'

/** The home page, the growth calculator, and what the calculators share. */

const awake = (page: Page, box: string) => page.waitForFunction((id) => {
  const el = document.querySelector(id)
  return el && Object.keys(el).some((k) => k.startsWith('__reactProps')) && !('restoring' in document.documentElement.dataset)
}, box)
const openGrowth = async (page: Page, hash = '') => { await page.goto(`/growth${hash}`); await awake(page, '#years') }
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

for (const path of ['/', '/growth']) {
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
