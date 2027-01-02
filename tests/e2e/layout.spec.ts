import type { Page } from '@playwright/test'
import { usd } from '@/engine'
import { fromHash } from '@/lib/link'
import { accessibilityProblems, crowdedLabels, expect, mapBox, offScreen, open, sticksOut, test } from './support/test'

const BUYERS = {
  'the example': '',
  'large numbers': 'income=2400000&cash=9000000&debts=12500&place=new-york-county-ny&price=16500000&hoa=4500&extra=12000',
  'nothing to spend': 'income=0&cash=0&debts=0',
}

/** The tables under the charts, and on a phone the details too. */
async function openEverything(page: Page) {
  const closed = page.locator('details:not([open]) > summary, [data-testid=details-toggle][aria-expanded=false]:visible')
  while (await closed.count()) await closed.first().click()
}

for (const width of [320, 390, 768, 1280, 1920]) {
  test(`fits a screen ${width} wide without scrolling sideways`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    // One after the other in the same tab, the way someone opens a second link.
    for (const [who, numbers] of Object.entries(BUYERS)) {
      await open(page, numbers)
      await expect(page.getByTestId('income'), who).toHaveValue(usd(fromHash(numbers).scenario.annualIncome))
      await openEverything(page)
      expect(await sticksOut(page), who).toBe(0)
    }
  })
}

test('fits a phone without scrolling sideways when text is twice as large', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 })
  const examples: [numbers: string, parts: string[]][] = [
    ['price=1250000&place=austin-tx', ['home-check', 'way-cash', 'move-income', 'bill-ledger']],
    ['income=700000&cash=900000&place=new-york-county-ny', ['home-check', 'move-income', 'bill-ledger']],
    // The longest amounts, up to $20,462,020, and a home that fits.
    ['income=2400000&cash=9000000&place=new-york-county-ny&price=8000000', ['home-check', 'move-income', 'bill-ledger']],
    [BUYERS['nothing to spend'], ['home-check']],
  ]
  for (const [numbers, parts] of examples) {
    await open(page, numbers)
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
    await openEverything(page)
    await expect.poll(() => sticksOut(page), { message: numbers }).toBe(0)
    // The amounts are still there, and on the screen.
    for (const id of parts) expect(await offScreen(page, id), `${id}, ${numbers}`).toBe(0)
  }
})

/** Buyers whose charts are hard to label: flat ones, steep ones, very long numbers, and a home price close to the answer. */
const HARD_TO_LABEL = [
  '', 'income=0', 'cash=0', 'debts=5000', 'loan=cash&cash=420000', 'income=48000&cash=500000&debts=0', 'income=1000000&cash=40000',
  'income=400000&cash=150000&place=los-angeles-ca&price=1500000', 'income=85356&cash=845378&place=san-francisco-ca&rate=0',
  'place=austin-tx&price=425000&extra=300', 'income=300000&debts=0&cash=400000&place=san-francisco-ca&price=1200000', 'term=10&income=200000&cash=90000', 'rate=3&rise=4&extra=500',
  'income=2400000&cash=9000000&place=new-york-county-ny&price=8000000', 'score=560&cash=45000&price=250000',
  'income=190000&debts=0&cash=60000&first=yes&place=district-of-columbia-dc', 'income=350000&debts=0&cash=220000&place=brooklyn-ny',
]
for (const width of [320, 390, 768, 1280]) {
  test(`prints no chart label on another, ${width} wide`, async ({ page }) => {
    // So many pages take most of the usual time even on a computer that does nothing else.
    test.slow()
    await page.setViewportSize({ width, height: 900 })
    for (const numbers of HARD_TO_LABEL) {
      await open(page, numbers)
      await page.evaluate(() => document.fonts.ready)
      await expect.poll(() => crowdedLabels(page), { message: numbers || 'the example', timeout: 3_000 }).toEqual([])
      await page.goto('about:blank')
    }
  })
}

for (const theme of ['light', 'dark']) {
  for (const width of [390, 1280]) {
    test(`has no accessibility problems, ${theme}, ${width} wide`, async ({ page }) => {
      await page.addInitScript((t) => { try { localStorage.setItem('theme', t) } catch {} }, theme)
      await page.setViewportSize({ width, height: 900 })
      await open(page, 'place=miami-fl&price=300000&home=condo&extra=150')
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      if (width < 768) await page.getByTestId('details-toggle').click()
      await page.getByTestId('more-moves').click()
      for (const table of await page.locator('details > summary').all()) await table.click()
      expect(await accessibilityProblems(page)).toEqual([])
    })
  }
}

// A window zoomed in four times is 320 wide, and still has a mouse.
for (const width of [320, 768, 1280]) {
  test(`keeps every reading on a screen ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await open(page)
    await mapBox(page)
    for (const [id, picture] of [['roof', 'svg'], ['street', 'svg'], ['night-map', 'canvas'], ['history', 'svg']]) {
      const chart = page.getByTestId(id).locator(picture).first()
      await chart.scrollIntoViewIfNeeded()
      const at = (await chart.boundingBox())!
      let seen = 0
      for (const down of [0.2, 0.5]) {
        for (let part = 0.02; part < 1; part += 0.06) {
          await page.mouse.move(at.x + at.width * part, at.y + at.height * down)
          const off = await offScreen(page, 'readout')
          if (off !== null) seen++
          expect(off ?? 0, `${id} at ${part.toFixed(2)}, ${down}`).toBe(0)
          expect(await sticksOut(page), `${id} at ${part.toFixed(2)}, ${down}`).toBe(0)
        }
      }
      expect(seen, id).toBeGreaterThan(12)
    }
  })
}

for (const width of [768, 1440]) {
  test(`the notes beside the main chart never run into what follows, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    // Where a lower tax ends at some income, there is one more thing to say than usual.
    await open(page, 'income=190000&debts=0&cash=60000&first=yes&place=district-of-columbia-dc')
    await expect(page.getByTestId('roof-notes')).toContainText('the lower tax for first-time buyers ends')
    await page.getByTestId('roof-table').locator('summary').click()
    const edges = (id: string) => page.getByTestId(id).evaluate((e) => { const { top, bottom, left, right } = e.getBoundingClientRect(); return { top, bottom, left, right } })
    const [notes, table, chart] = [await edges('roof-notes'), await edges('roof-table'), await page.getByTestId('roof').locator('svg').first().evaluate((e) => e.getBoundingClientRect().toJSON() as DOMRect)]
    expect(notes.bottom).toBeLessThanOrEqual(table.top)
    // They start in the corner of the drawing, beside the price as income grows.
    expect(notes.top).toBeLessThan(chart.bottom - 100)
    expect(notes.left).toBeGreaterThan(chart.left + chart.width * 0.7)
    expect(notes.right).toBeLessThanOrEqual(chart.right + 1)
  })
}

test('shows the whole address for assistants on the smallest phone', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 900 })
  await open(page)
  const address = page.getByTestId('mcp-address')
  await expect(address).toHaveText(`${baseURL}/api/mcp`)
  expect(await address.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
})

test('every control is big enough for a finger', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await open(page)
  await page.getByTestId('details-toggle').click()
  const small = await page.locator('main button:visible, header button:visible, header a:visible').evaluateAll((all) =>
    all.filter((e) => !e.closest('.cell') && e.getBoundingClientRect().height < 44).map((e) => `${e.textContent} ${Math.round(e.getBoundingClientRect().height)}`))
  expect(small).toEqual([])
})

test('a box lights up as a whole, with the drop-down in it', async ({ page }) => {
  await open(page)
  const choice = page.getByTestId('program')
  const box = page.locator('.cell', { has: choice })
  await expect(box).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await choice.hover()
  await expect(box).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(choice).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
})
test('color keys keep their colors in a high-contrast theme', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari has no such themes')
  await open(page)
  await page.getByTestId('more-moves').click()
  /** Everything without text that has a color of its own: the swatches of the keys, the marks in the lists and their bars. */
  const count = await page.evaluate(() => {
    const own = [...document.querySelectorAll<HTMLElement>('main span, main i, main div')].filter((e) => {
      const box = e.getBoundingClientRect()
      return !e.textContent && !e.children.length && box.width > 0 && box.height >= 3 && getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)' && !e.closest('[data-testid=pin]')
    })
    own.forEach((e) => { e.dataset.colored = getComputedStyle(e).backgroundColor })
    return own.length
  })
  expect(count).toBeGreaterThan(15)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ forcedColors: 'active', colorScheme })
    const lost = await page.evaluate(() => {
      const paper = getComputedStyle(document.body).backgroundColor
      return [...document.querySelectorAll<HTMLElement>('[data-colored]')].filter((e) => [paper, 'rgba(0, 0, 0, 0)'].includes(getComputedStyle(e).backgroundColor))
        .map((e) => `${e.closest('[data-testid]')?.getAttribute('data-testid')}: ${e.dataset.colored}`)
    })
    expect(lost, colorScheme).toEqual([])
  }
})
test('nothing moves by itself for people who ask for that', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page)
  // Smooth scrolling is no animation to the browser, so look at the page: one frame after the click it has arrived.
  const next = page.evaluate(() => new Promise<number>((done) => addEventListener('click', () => requestAnimationFrame(() => done(scrollY)))))
  await page.getByTestId('rate-label').click()
  await expect(page.locator('#sources')).toBeInViewport({ ratio: 0 })
  expect(await next).toBeGreaterThan(0)
  await page.waitForTimeout(1_000)
  expect(await next).toBe(await page.evaluate(() => scrollY))
  const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)
  expect(moving).toBe(0)
})
