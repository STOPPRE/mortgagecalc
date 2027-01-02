import type { Page } from '@playwright/test'
import { draw, spread, swipe, type Point, type Stroke } from './support/finger'
import { answerFor, expect, expectPrice, mapBox, numberIn, offScreen, open, sticksOut, test } from './support/test'

const middleOf = async (page: Page, id: string) => {
  const b = (await page.getByTestId(id).boundingBox())!
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
/** A point on a chart, as shares of its width and height, with the chart in the middle of the screen. */
async function pointOn(page: Page, chart: string, across: number, down: number): Promise<Point> {
  const drawing = page.getByTestId(chart).locator('[role=img]').first()
  await drawing.evaluate((e) => e.scrollIntoView({ block: 'center' }))
  const b = (await drawing.boundingBox())!
  return { x: b.x + b.width * across, y: b.y + b.height * down }
}
const scrolled = (page: Page) => page.evaluate(() => scrollY)
/** Waits until a flick of the finger has run out. */
const standing = (page: Page) => expect(async () => {
  const top = await scrolled(page)
  await page.waitForTimeout(80)
  expect(await scrolled(page)).toBe(top)
}).toPass()

/** Writes down everything that changes on the page from now on, even for a moment, and every new address. */
const watch = (page: Page) => page.evaluate(() => {
  const seen: string[] = []
  Object.assign(window, { seen })
  new MutationObserver((all) => seen.push(...all.map(({ type, target, attributeName }) => {
    const el = target instanceof Element ? target : target.parentElement!
    return `${type} ${attributeName ?? ''} on ${el.closest('[data-testid]')?.getAttribute('data-testid')}`
  }))).observe(document.querySelector('main')!, { subtree: true, childList: true, characterData: true, attributes: true })
  const write = history.replaceState.bind(history)
  history.replaceState = (state, title, to) => { seen.push(`address ${to}`); write(state, title, to) }
})
const changes = (page: Page) => page.evaluate(() => [...new Set((window as unknown as { seen: string[] }).seen)])

const CHROME_ONLY = 'Only Chrome can be sent a finger that moves'
const SCREENS = [['a phone', 412, 839], ['a tablet', 1180, 820]] as const

test('a tap leaves nothing looking as if a mouse were over it', async ({ page }) => {
  await open(page)
  const toggle = page.getByTestId('details-toggle')
  await toggle.tap()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(toggle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  const score = page.getByTestId('score')
  await score.tap()
  await expect(score).toBeFocused()
  await expect(page.locator('.cell', { has: score })).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
})
test('a finger moves the house, and the page stays still', async ({ page, request, browserName }) => {
  test.skip(browserName !== 'chromium', CHROME_ONLY)
  await open(page)
  await page.getByTestId('pin').scrollIntoViewIfNeeded()
  const top = await page.evaluate(() => scrollY)
  await swipe(page, await middleOf(page, 'pin'), { x: 40, y: -50 })
  const [annualIncome, cash] = [await numberIn(page, 'income'), await numberIn(page, 'cash')]
  expect(annualIncome).toBeGreaterThan(110_000)
  expect(cash).toBeGreaterThan(60_000)
  await expectPrice(page, (await answerFor(request, { annualIncome, cash })).price)
  expect(await page.evaluate(() => scrollY)).toBe(top)
})

test('a finger anywhere else on the roof scrolls the page', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', CHROME_ONLY)
  await open(page)
  await page.getByTestId('pin').scrollIntoViewIfNeeded()
  const pin = await middleOf(page, 'pin')
  const top = await page.evaluate(() => scrollY)
  await swipe(page, { x: pin.x + 90, y: pin.y - 40 }, { x: 0, y: -160 })
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(top + 60)
  await expect(page.getByTestId('income')).toHaveValue('$110,000')
})

/** Where a finger can land: the chart, and how far across and down it. */
const LANDINGS = [
  ['roof', 0.15, 0.83], ['roof', 0.5, 0.83], ['roof', 0.72, 0.83], ['roof', 0.6, 0.2], ['roof', 0.92, 0.35],
  ['street', 0.3, 0.6], ['street', 0.7, 0.4], ['night-map', 0.64, 0.37], ['bill', 0.4, 0.4], ['bill', 0.85, 0.3], ['history', 0.3, 0.5], ['history', 0.8, 0.6],
] as const
/** Straight up, leaning over like a thumb does, and slowly after a rest. */
const SCROLLS: [Point, Stroke?][] = [[{ x: 0, y: -180 }], [{ x: 70, y: -180 }], [{ x: -4, y: -130 }, { rest: 500, steps: 26, every: 12 }]]

for (const [screen, width, height] of SCREENS) {
  test(`scrolling past the charts leaves no trace on ${screen}`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', CHROME_ONLY)
    test.slow()
    await page.setViewportSize({ width, height })
    await open(page)
    await mapBox(page)
    await page.waitForTimeout(600)
    const address = page.url()
    await watch(page)
    let before: string[] = []
    for (const [i, [chart, across, down]] of LANDINGS.entries()) {
      const where = `${chart}, ${across} across and ${down} down`
      const from = await pointOn(page, chart, across, down)
      const top = await scrolled(page)
      await swipe(page, from, ...SCROLLS[i % 3])
      await expect.poll(() => scrolled(page), where).toBeGreaterThan(top + 60)
      await standing(page)
      const after = await changes(page)
      expect.soft(after.filter((c) => !before.includes(c)), where).toEqual([])
      before = after
    }
    // Long enough for the address to follow.
    await page.waitForTimeout(600)
    expect(page.url()).toBe(address)
    expect([await numberIn(page, 'income'), await numberIn(page, 'cash')]).toEqual([110_000, 60_000])
    await expect(page.getByTestId('bill-ledger')).toContainText('Year 1$')
  })
}

test('a finger going sideways under the roof moves the income, and nothing else', async ({ page, request, browserName }) => {
  test.skip(browserName !== 'chromium', CHROME_ONLY)
  await open(page)
  const from = await pointOn(page, 'roof', 0.4, 0.83)
  const top = await scrolled(page)
  await swipe(page, from, { x: 110, y: 14 })
  const [annualIncome, cash] = [await numberIn(page, 'income'), await numberIn(page, 'cash')]
  expect(annualIncome).toBeGreaterThan(125_000)
  expect(cash).toBe(60_000)
  await expectPrice(page, (await answerFor(request, { annualIncome, cash })).price)
  expect((await middleOf(page, 'knob-income')).x).toBeCloseTo(from.x + 110, -1)
  expect(await scrolled(page)).toBe(top)
})

test('a finger that takes a knob by its edge moves it as far as it goes itself', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', CHROME_ONLY)
  await page.setViewportSize({ width: 1180, height: 820 })
  await open(page)
  await pointOn(page, 'roof', 0.5, 0.5)
  for (const [knob, grip, by] of [['knob-income', { x: 14, y: 6 }, { x: 40, y: 5 }], ['knob-cash', { x: -6, y: 14 }, { x: 4, y: -40 }], ['pin', { x: -12, y: 10 }, { x: -30, y: 30 }]] as const) {
    const before = await middleOf(page, knob)
    await swipe(page, { x: before.x + grip.x, y: before.y + grip.y }, by)
    const after = await middleOf(page, knob)
    if (knob !== 'knob-cash') expect.soft(Math.abs(after.x - before.x - by.x), `${knob} sideways`).toBeLessThan(3)
    if (knob !== 'knob-income') expect.soft(Math.abs(after.y - before.y - by.y), `${knob} up and down`).toBeLessThan(3)
  }
})

test('a drag that is taken away puts everything back', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', CHROME_ONLY)
  await page.setViewportSize({ width: 1180, height: 820 })
  await open(page, 'income=110250&cash=60150')
  await page.waitForTimeout(600)
  const address = page.url()
  await watch(page)
  const numbers = async () => [await numberIn(page, 'income'), await numberIn(page, 'cash')]
  await pointOn(page, 'roof', 0.5, 0.5)
  for (const [what, by] of [['pin', { x: 60, y: -50 }], ['knob-income', { x: -60, y: 4 }], ['knob-cash', { x: 0, y: 60 }]] as const) {
    await swipe(page, await middleOf(page, what), by, { end: 'touchCancel' })
    expect.soft(await numbers(), what).toEqual([110_250, 60_150])
    await expect(page.getByTestId('roof').locator('svg').first(), what).toHaveCSS('cursor', 'crosshair')
  }
  await swipe(page, await pointOn(page, 'roof', 0.2, 0.83), { x: 130, y: 6 }, { end: 'touchCancel', every: 60 })
  expect.soft(await numbers(), 'the view of price against income').toEqual([110_250, 60_150])
  // The price did follow each time, until the drag was taken away.
  expect(await changes(page)).toContain('characterData  on price')

  await swipe(page, await pointOn(page, 'bill', 0.4, 0.4), { x: 200, y: 6 }, { end: 'touchCancel' })
  await expect.soft(page.getByTestId('bill-ledger')).toContainText('Year 1$')
  for (const chart of ['street', 'history']) {
    const reading = page.getByTestId(chart).getByTestId('readout')
    const at = await pointOn(page, chart, 0.3, 0.6)
    await swipe(page, at, { x: 200, y: 6 }, { end: 'touchCancel' })
    await expect.soft(reading, chart).toHaveCount(0)
    await page.touchscreen.tap(at.x, at.y)
    const said = await reading.innerText()
    await swipe(page, at, { x: 200, y: 6 }, { end: 'touchCancel' })
    await expect.soft(reading, chart).toHaveText(said, { useInnerText: true })
  }
  await page.waitForTimeout(600)
  expect(page.url()).toBe(address)
})

test('the way back stays on offer while the page scrolls past the roof', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', CHROME_ONLY)
  await open(page)
  await page.getByTestId('move-income').getByRole('button').tap()
  await expect(page.getByTestId('income')).toHaveValue('$120,000')
  await swipe(page, await pointOn(page, 'roof', 0.3, 0.83), { x: 0, y: -150 })
  await page.waitForTimeout(300)
  await expect(page.getByTestId('note')).toBeVisible()
  await page.getByTestId('note-action').tap()
  await expect(page.getByTestId('income')).toHaveValue('$110,000')
})

test('two fingers zoom in on a chart and change nothing', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', CHROME_ONLY)
  for (const [chart, across, down] of [['roof', 0.5, 0.83], ['roof', 0.6, 0.2], ['street', 0.5, 0.5], ['night-map', 0.5, 0.5], ['bill', 0.6, 0.4], ['history', 0.5, 0.5]] as const) {
    await open(page)
    await mapBox(page)
    await page.waitForTimeout(500)
    const at = await pointOn(page, chart, across, down)
    await watch(page)
    await spread(page, at)
    const where = `${chart}, ${down} down`
    await expect.soft.poll(() => page.evaluate(() => visualViewport!.scale), { message: where, timeout: 1_500 }).toBeGreaterThan(1.3)
    expect.soft(await changes(page), where).toEqual([])
    await page.goto('about:blank')
  }
})

test('a tap picks a place on every view of the roof, but not through the house or a knob', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 })
  await open(page)
  const numbers = async () => [await numberIn(page, 'income'), await numberIn(page, 'cash')]
  for (const id of ['pin', 'knob-income', 'knob-cash']) {
    await pointOn(page, 'roof', 0.5, 0.5)
    const { x, y } = await middleOf(page, id)
    await page.touchscreen.tap(x + 9, y - 9)
    await page.waitForTimeout(100)
    expect.soft(await numbers(), id).toEqual([110_000, 60_000])
  }
  const front = await pointOn(page, 'roof', 0.3, 0.83)
  await page.touchscreen.tap(front.x, front.y)
  await expect.poll(() => numberIn(page, 'income')).toBeLessThan(90_000)
  expect((await numbers())[1]).toBe(60_000)
  const [income] = await numbers()
  const side = await pointOn(page, 'roof', 0.9, 0.2)
  await page.touchscreen.tap(side.x, side.y)
  await expect.poll(() => numberIn(page, 'cash')).toBeGreaterThan(90_000)
  expect((await numbers())[0]).toBe(income)
})

test('a pen taps, drags the house and moves the income like a finger does', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chrome can be sent a pen')
  await page.setViewportSize({ width: 1180, height: 820 })
  await open(page)
  const numbers = async () => [await numberIn(page, 'income'), await numberIn(page, 'cash')]
  // Up the page from the view below the roof, which on a tablet is how a pen scrolls.
  await draw(page, await pointOn(page, 'roof', 0.3, 0.83), { x: 5, y: -120 })
  expect(await numbers()).toEqual([110_000, 60_000])
  await draw(page, await pointOn(page, 'roof', 0.6, 0.2))
  const tapped = await numbers()
  expect(tapped[0]).toBeGreaterThan(125_000)
  expect(tapped[1]).toBeGreaterThan(90_000)
  await draw(page, await middleOf(page, 'pin'), { x: -60, y: 60 })
  const dragged = await numbers()
  expect(dragged[0]).toBeLessThan(tapped[0])
  expect(dragged[1]).toBeLessThan(tapped[1])
  await draw(page, await pointOn(page, 'roof', 0.3, 0.83), { x: 100, y: 5 })
  expect((await numbers())[0]).not.toBe(dragged[0])
  expect((await numbers())[1]).toBe(dragged[1])
})

test('a tap on the roof puts the house there', async ({ page, request }) => {
  await open(page)
  await page.getByTestId('pin').scrollIntoViewIfNeeded()
  const pin = await middleOf(page, 'pin')
  await page.touchscreen.tap(pin.x + 70, pin.y - 50)
  await expect(page.getByTestId('income')).not.toHaveValue('$110,000')
  const [annualIncome, cash] = [await numberIn(page, 'income'), await numberIn(page, 'cash')]
  expect(annualIncome).toBeGreaterThan(130_000)
  expect(cash).toBeGreaterThan(75_000)
  await expectPrice(page, (await answerFor(request, { annualIncome, cash })).price)
})

test('a tap on the map shows the county first, then its button goes there', async ({ page }) => {
  await open(page)
  const at = await mapBox(page)
  await page.touchscreen.tap(at.x + at.width * 0.64, at.y + at.height * 0.37)
  const name = await page.getByTestId('night-map').locator('strong').innerText()
  await expect(page.getByTestId('place')).toHaveValue('the United States')
  await page.getByRole('button', { name: 'Use this county' }).tap()
  await expect(page.getByTestId('place')).toHaveValue(name)
})

test('a second quick tap on the map shows the county there, and doesn’t move', async ({ page }) => {
  await open(page)
  const at = await mapBox(page)
  const county = page.getByTestId('night-map').locator('strong')
  const [x, y] = [at.x + at.width * 0.64, at.y + at.height * 0.37]
  await page.touchscreen.tap(x, y)
  const first = await county.innerText()
  const asked: string[] = []
  page.on('request', (r) => { if (r.url().includes('/api/places/')) asked.push(r.url()) })
  // Near enough for Chrome to call it the second half of a double tap.
  await page.touchscreen.tap(x + 12, y)
  await expect(county).not.toHaveText(first)
  await page.waitForTimeout(400)
  // Going there would start with asking for the place.
  expect(asked).toEqual([])
  await expect(page.getByTestId('place')).toHaveValue('the United States')
})

test('a tap reads a house on the street, and the reading stays until the next tap elsewhere', async ({ page }) => {
  await open(page)
  const street = page.getByTestId('street')
  const svg = street.locator('svg').first()
  await svg.scrollIntoViewIfNeeded()
  const at = (await svg.boundingBox())!
  await page.touchscreen.tap(at.x + at.width * 0.4, at.y + at.height * 0.6)
  await expect(street.getByText('of 100 homes cost this or less')).toBeVisible()
  await page.waitForTimeout(300)
  await expect(street.getByText('of 100 homes cost this or less')).toBeVisible()
  await page.getByTestId('street-title').tap()
  await expect(street.getByText('of 100 homes cost this or less')).toHaveCount(0)
})

test('a reading stays open while the page scrolls, from the chart or from beside it', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', CHROME_ONLY)
  await open(page)
  await mapBox(page)
  for (const [chart, across, down] of [['street', 0.4, 0.6], ['night-map', 0.64, 0.37], ['history', 0.4, 0.5]] as const) {
    const at = await pointOn(page, chart, across, down)
    await page.touchscreen.tap(at.x, at.y)
    const reading = page.getByTestId(chart).getByTestId('readout')
    const said = await reading.innerText()
    await swipe(page, at, { x: 0, y: 60 })
    await standing(page)
    await expect.soft(reading, `${chart}, from the chart`).toHaveText(said, { useInnerText: true })
    const words = (await page.getByTestId(chart).locator('h2').first().boundingBox())!
    await swipe(page, { x: words.x + 80, y: words.y + 10 }, { x: 0, y: -60 })
    await standing(page)
    await expect.soft(reading, `${chart}, from its title`).toHaveText(said, { useInnerText: true })
    await page.getByTestId(chart).locator('h2').first().tap()
    await expect(reading, chart).toHaveCount(0)
  }
})

test('a finger sliding along the street, the bill or the rates reads them as it goes', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', CHROME_ONLY)
  await open(page)
  for (const chart of ['street', 'history']) {
    const at = await pointOn(page, chart, 0.25, 0.6)
    await page.touchscreen.tap(at.x, at.y)
    const reading = page.getByTestId(chart).getByTestId('readout')
    const said = await reading.innerText()
    await swipe(page, at, { x: 180, y: 14 })
    await expect(reading, chart).toBeVisible()
    expect(await reading.innerText(), chart).not.toBe(said)
  }
  const at = await pointOn(page, 'bill', 0.3, 0.4)
  await swipe(page, at, { x: 180, y: 14 })
  await expect(page.getByTestId('bill-ledger')).toContainText(/Year (2\d)\$/)
})

test('a tap picks a year on the bill', async ({ page }) => {
  await open(page)
  const at = await pointOn(page, 'bill', 0.55, 0.4)
  await page.touchscreen.tap(at.x, at.y)
  await expect(page.getByTestId('bill-ledger')).toContainText(/Year 1\d\$/)
})

test('a tap reads a month in the rate history', async ({ page }) => {
  await open(page)
  const history = page.getByTestId('history')
  const svg = history.locator('svg').first()
  await svg.scrollIntoViewIfNeeded()
  const at = (await svg.boundingBox())!
  await page.touchscreen.tap(at.x + at.width * 0.4, at.y + at.height * 0.5)
  await expect(history.getByText(/than today$/)).toBeVisible()
  await page.waitForTimeout(300)
  await expect(history.getByText(/than today$/)).toBeVisible()
})

for (const width of [320, 360, 402]) {
  test(`whatever opens stays on a screen ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await open(page)
    await page.getByTestId('place').fill('san')
    await expect(page.getByTestId('place-option').first()).toBeVisible()
    expect(await offScreen(page, 'place-list')).toBe(0)
    expect(await sticksOut(page)).toBe(0)
    await page.keyboard.press('Escape')

    await mapBox(page)
    // The map's last taps stop short of the open sea, where there is no light to read.
    for (const [id, picture, until] of [['street', 'svg', 0.96], ['night-map', 'canvas', 0.92], ['history', 'svg', 0.96]] as const) {
      const chart = page.getByTestId(id).locator(picture).first()
      await chart.scrollIntoViewIfNeeded()
      const at = (await chart.boundingBox())!
      for (let step = 0; step <= 12; step++) {
        const part = 0.04 + (step / 12) * (until - 0.04)
        const where = `${id} at ${part.toFixed(2)}`
        await page.touchscreen.tap(at.x + at.width * part, at.y + at.height * 0.55)
        await expect(page.getByTestId('readout'), where).toBeVisible()
        expect(await offScreen(page, 'readout'), where).toBe(0)
        expect(await sticksOut(page), where).toBe(0)
      }
    }
  })
}

test('a ZIP code counts when the next tap is on another box', async ({ page, request }) => {
  await open(page, 'cash=80000')
  await page.getByTestId('place').tap()
  await page.keyboard.type('60614')
  await expect(page.getByTestId('place-option').first()).toContainText('60614, IL')
  await page.getByTestId('income').tap()
  await expect(page.getByTestId('place')).toHaveValue('60614, IL')
  await expect(page.getByTestId('note')).toContainText('Moved to 60614, IL')
  await expectPrice(page, (await answerFor(request, { cash: 80_000 }, '60614')).price)
  // A tap on a line of the list is a pick like any other.
  await page.getByTestId('place').tap()
  await page.keyboard.type('travis county')
  await expect(page.getByTestId('place-option').first()).toContainText('Travis County, TX')
  await page.getByTestId('place-option').first().tap()
  await expect(page.getByTestId('place')).toHaveValue('Travis County, TX')
  await expect(page.getByTestId('note')).toHaveCount(0)
})

test('the details open and close', async ({ page }) => {
  await open(page)
  await expect(page.getByTestId('score')).toBeHidden()
  await page.getByTestId('details-toggle').tap()
  await expect(page.getByTestId('score')).toBeVisible()
  await page.getByTestId('details-toggle').tap()
  await expect(page.getByTestId('score')).toBeHidden()
})
