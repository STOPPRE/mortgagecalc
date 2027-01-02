import type { Page } from '@playwright/test'
import { badOnPaper } from './support/paper'
import { answerFor, crowdedLabels, dragBy, expect, mapBox, numberIn, open, shownPrice, strays, test } from './support/test'
import { usd } from '@/engine'

/** What the drawings say about themselves, and how they behave under a mouse and on paper. */

test('the roof says what it shows and how to read it', async ({ page, request }) => {
  await open(page, 'income=150000&cash=90000&place=travis-county-tx')
  const { price } = await answerFor(request, { annualIncome: 150_000, cash: 90_000 }, 'travis-county-tx')
  const roof = page.getByTestId('roof')
  await expect(roof.getByRole('heading', { level: 2 })).toHaveText('What each mix of income and savings buys')
  const how = page.getByTestId('roof-how')
  await expect(how).toHaveText(`The small numbers are home prices. Every mix on the heavy line buys ${usd(price)}.`)
  // Above the drawing, which starts right under it.
  const [words, drawing] = [(await how.boundingBox())!, (await roof.locator('svg').first().boundingBox())!]
  expect(words.y + words.height).toBeLessThan(drawing.y)
  expect(drawing.y - words.y - words.height).toBeLessThan(32)

  await dragBy(page, 'knob-income', 60, 0)
  await expect(how).toContainText(`buys ${usd(await shownPrice(page))}.`)
  await page.goto('about:blank')
  await open(page, 'income=0&cash=0')
  await expect(page.getByTestId('price-line')).toHaveCount(0)
  await expect(how).toHaveText('The small numbers are home prices.', { useInnerText: true })
})

for (const width of [320, 390, 1280]) {
  test(`the roof holds still under its title while the price changes, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await open(page, 'income=300000&cash=200000&place=travis-county-tx')
    const roof = page.getByTestId('roof')
    /** How far down the drawing starts, seen from the top of its own block. */
    const top = () => roof.evaluate((e) => e.querySelector('svg')!.getBoundingClientRect().top - e.getBoundingClientRect().top)
    const before = await top()
    const pin = page.getByTestId('pin')
    await pin.scrollIntoViewIfNeeded()
    const [at, map] = [(await pin.boundingBox())!, (await roof.locator('svg').first().boundingBox())!]
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2)
    await page.mouse.down()
    const seen = new Set<string>()
    for (const [across, down] of [[0.02, 0.6], [0.2, 0.4], [0.5, 0.3], [0.65, 0.06]]) {
      // The page above can move on a phone, so look where the map is each time.
      const now = (await roof.locator('svg').first().boundingBox())!
      await page.mouse.move(now.x + map.width * across, now.y + map.height * down, { steps: 4 })
      seen.add(String((await page.getByTestId('price').innerText()).length))
      expect.soft(await top(), `at ${across}, ${down}`).toBe(before)
    }
    await page.mouse.up()
    // From nothing at all to more than a million, or this would prove nothing.
    expect(seen.size).toBeGreaterThan(2)
  })
}

for (const width of [390, 1280]) {
  test(`a loan that ends at some income is drawn inside its frame, ${width} wide`, async ({ page }) => {
    // The scale came from the highest income in the drawing, where a rural loan buys nothing. A band of color ran over the whole page.
    await page.setViewportSize({ width, height: 900 })
    for (const numbers of ['', 'loan=usda&rural=yes', 'loan=usda&rural=yes&income=150000&cash=20000&place=travis-county-tx']) {
      await open(page, numbers)
      await expect(page.getByTestId('pin')).toBeVisible()
      expect.soft(await strays(page), numbers).toEqual([])
      expect.soft(await crowdedLabels(page), numbers).toEqual([])
      await page.goto('about:blank')
    }
  })
}

test('the names of the lines hide neither houses nor rates', async ({ page }) => {
  /** How many points of a drawing lie behind the text that starts with these words. */
  const behind = (chart: string, words: string, lines: string) => page.getByTestId(chart).evaluate((e, [words, lines]) => {
    const text = [...e.querySelectorAll('svg text')].find((t) => t.textContent!.startsWith(words))!
    const r = text.getBoundingClientRect()
    let [all, hidden] = [0, 0]
    for (const path of e.querySelectorAll<SVGGeometryElement>(lines)) {
      const [toScreen, length] = [path.getScreenCTM()!, path.getTotalLength()]
      for (let at = 0; at < length; at += 2) {
        const p = path.getPointAtLength(at).matrixTransform(toScreen)
        all++
        if (p.x > r.left && p.x < r.right && p.y > r.top + 3 && p.y < r.bottom - 3) hidden++
      }
    }
    return { all, hidden, says: text.textContent! }
  }, [words, lines] as const)
  const said: string[] = []
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    // From half of all homes within reach to almost none.
    for (const link of ['', 'place=austin-tx', 'place=san-francisco-ca', 'income=60000&cash=20000&place=san-francisco-ca']) {
      await page.goto('about:blank')
      await open(page, link)
      const street = await behind('street', 'Your limit', 'path[stroke="var(--unlit)"], path[stroke="var(--lit)"]')
      const rates = await behind('history', 'Today', 'path[stroke="var(--ink)"]')
      for (const drawn of [street, rates]) {
        expect(drawn.all).toBeGreaterThan(200)
        expect(drawn.hidden, `${drawn.says} at ${width}, ${link}`).toBe(0)
      }
      said.push(rates.says)
    }
  }
  // With the price where there is room for it, and without where there isn't.
  expect(said.filter((s) => s.includes('$')).length).toBeGreaterThan(5)
  expect(said).toContain('Today')
})

/** The plan of the roof, without the views beside and below it. */
const planOf = async (page: Page) => (await page.getByTestId('roof').locator('svg rect').first().boundingBox())!

/** The heavy line of the price runs all the way up to the top of the plan and out to its right side. */
async function expectWholeLine(page: Page) {
  const [line, plan] = [(await page.getByTestId('price-line').boundingBox())!, await planOf(page)]
  expect(Math.abs(line.y - plan.y), 'up to the top').toBeLessThan(5)
  expect(Math.abs(plan.x + plan.width - line.x - line.width), 'out to the right').toBeLessThan(5)
}

// The flat part is too slim for its name on a phone, so the key explains it there.
for (const [width, named] of [[360, 'in the key'], [1280, 'on the roof']] as const) {
  test(`where a typed down payment decides, the roof says so ${named} and has its heavy line, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await open(page, 'income=250000&cash=150000&down=40000&place=travis-county-tx')
    const name = page.getByTestId('roof').locator('svg').first().getByText('Down payment decides')
    await expect(name).toHaveCount(named === 'on the roof' ? 1 : 0)
    await expect(page.getByTestId('roof-key').filter({ hasText: 'Down payment decides' })).toHaveCount(named === 'on the roof' ? 0 : 1)
    // The house stands on a flat part of the roof. The line runs around it, up to the top and out to the right.
    await expectWholeLine(page)
    await page.getByTestId('pin').scrollIntoViewIfNeeded()
    const plan = await planOf(page)
    await page.mouse.move(plan.x + plan.width * 0.8, plan.y + plan.height * 0.4)
    await expect(page.getByTestId('readout')).toContainText('Your down payment decides')
  })
}

// In New York a tax starts there, and in Washington, DC it goes up.
for (const [place, numbers, price, label] of [['kings-county-ny', 'income=400000&cash=118000', 999_999, '$1M'], ['washington-dc', 'income=180000&cash=46000', 399_999, null]] as const) {
  test(`the roof shows how the price holds just under one where the tax jumps: ${place}`, async ({ page }) => {
    await open(page, `${numbers}&place=${place}`)
    // The line of $400k has no label: the one of their own price runs there.
    if (label) await expect(page.getByTestId('roof').locator('svg').first()).toContainText(label)
    expect(await shownPrice(page)).toBe(price)
    await expectWholeLine(page)
    const [plan, pin] = [await planOf(page), (await page.getByTestId('pin').boundingBox())!]
    await page.mouse.move(plan.x + plan.width * 0.8, pin.y + pin.height / 2)
    await expect(page.getByTestId('readout')).toContainText('Holding just under a jump in the tax on the price')
  })
}

test('the name of the lower view stays inside the drawing on the smallest phone, clear of the dotted line', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await open(page, 'place=travis-county-tx')
  for (const income of [70_000, 90_000, 97_000, 98_000, 99_000, 100_000, 104_000, 110_000, 118_000, 160_000]) {
    await page.getByTestId('roof-income').fill(String(income))
    // In Safari's engine, Playwright's boundingBox() still gives a label's old place after it has moved. The page itself knows better.
    const name = await page.getByText('Price as income grows').evaluate((e) => e.getBoundingClientRect().toJSON() as DOMRect)
    const [plan, pin] = [await planOf(page), (await page.getByTestId('pin').boundingBox())!]
    const [drop, right] = [pin.x + pin.width / 2, name.x + name.width]
    expect(right, `at ${income}`).toBeLessThanOrEqual(plan.x + plan.width + 1)
    expect(Math.max(name.x - drop, drop - right), `from the dotted line at ${income}`).toBeGreaterThan(2)
  }
})

test('pressing a handle anywhere moves nothing until the mouse does', async ({ page }) => {
  await open(page, 'place=travis-county-tx')
  const numbers = async () => [await numberIn(page, 'income'), await numberIn(page, 'cash'), await shownPrice(page)]
  const before = await numbers()
  for (const handle of ['pin', 'knob-income', 'knob-cash']) for (const [across, down] of [[-11, -9], [9, 11]]) {
    await page.getByTestId(handle).scrollIntoViewIfNeeded()
    const b = (await page.getByTestId(handle).boundingBox())!
    const [x, y] = [b.x + b.width / 2 + across, b.y + b.height / 2 + down]
    await page.mouse.move(x, y)
    await page.mouse.down()
    expect(await numbers(), `${handle} pressed`).toEqual(before)
    await page.mouse.up()
    expect(await numbers(), `${handle} let go`).toEqual(before)
    // It then goes exactly as far as the mouse does.
    await page.mouse.down()
    await page.mouse.move(x + 24, y + 18, { steps: 3 })
    const after = (await page.getByTestId(handle).boundingBox())!
    if (handle !== 'knob-cash') expect(Math.abs(after.x - b.x - 24), handle).toBeLessThan(1.5)
    if (handle !== 'knob-income') expect(Math.abs(after.y - b.y - 18), handle).toBeLessThan(1.5)
    await page.mouse.move(x, y, { steps: 3 })
    await page.mouse.up()
    expect(await numbers(), `${handle} brought back`).toEqual(before)
  }
})

for (const theme of ['light', 'dark']) {
  test(`every word and every color key can be read on paper, ${theme} on the screen`, async ({ page }) => {
    await page.addInitScript((t) => { try { localStorage.setItem('theme', t) } catch {} }, theme)
    await open(page, 'income=250000&cash=150000&down=40000&price=425000&extra=200&place=travis-county-tx')
    await mapBox(page)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await page.emulateMedia({ media: 'print' })
    expect(await badOnPaper(page)).toEqual({ pale: [], empty: [] })
  })
}

test('paper has no buttons and nothing that only works on a screen, but every number behind the price', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, 'rate=6.5&loan=fha&place=travis-county-tx')
  const paper = page.locator('header, main')
  // A page nobody scrolled has no map yet, only the words that say it is on its way.
  await expect(page.getByText('Turning on the lights…')).toHaveCount(1)
  await page.emulateMedia({ media: 'print' })
  const visible = (what: ReturnType<Page['locator']>) => what.evaluateAll((all) => all.filter((e) => e.checkVisibility() && e.getBoundingClientRect().width > 1).map((e) => e.textContent))
  expect(await visible(paper.getByRole('button').filter({ hasNot: page.locator('span') }))).toEqual([])
  expect(await visible(paper.locator('summary, details table'))).toEqual([])
  for (const words of ['Turning on the lights…', 'Where else your money goes', 'Change any underlined number']) expect(await visible(paper.getByText(words)), words).toEqual([])
  // The rows that are buttons on the screen, so that a click can apply them, are the answer itself.
  for (const row of ['move-income', 'loan-va', 'loan-cash']) await expect(page.getByTestId(row)).toBeVisible()
  // Closed on a phone's screen. On paper nobody can open them.
  for (const [box, value] of [['score', '740'], ['rate', '6.5%']]) await expect(page.getByTestId(box)).toHaveValue(value)
  for (const box of ['score', 'rate', 'limit', 'tax', 'insurance']) await expect(page.getByTestId(box)).toBeVisible()

  await page.emulateMedia({ media: null })
  await mapBox(page)
  await page.getByTestId('roof-table').locator('summary').click()
  await page.emulateMedia({ media: 'print' })
  expect(await visible(page.getByText('Pick any light to move there.'))).toEqual([])
  // A table that was opened on purpose is printed, and all of it.
  const table = page.getByTestId('roof-table').locator('table')
  await expect(table).toBeVisible()
  expect(await table.evaluate((t) => t.parentElement!.scrollHeight - t.parentElement!.clientHeight)).toBe(0)
})

test('the lights stay on the states at any size, before the map is drawn again', async ({ page }) => {
  await open(page, 'place=travis-county-tx')
  await mapBox(page)
  // In one go, so nothing can be redrawn in between. A printout is made the same way.
  const off = await page.evaluate(() => {
    const chart = document.querySelector<HTMLElement>('[data-testid=night-map]')!
    const [land, lights] = [chart.querySelector('svg')!, chart.querySelector('canvas')!]
    const { width, height } = land.viewBox.baseVal
    return [1, 0.62, 0.3].map((size) => {
      chart.style.width = `${size * 100}%`
      const [to, on] = [land.getScreenCTM()!, lights.getBoundingClientRect()]
      const corner = (x: number, y: number) => Math.hypot(to.a * x * width + to.e - on.left - x * on.width, to.d * y * height + to.f - on.top - y * on.height)
      return Math.round(Math.max(corner(0, 0), corner(1, 1)))
    })
  })
  expect(off).toEqual([0, 0, 0])
})

test('a page about to be printed fetches its map', async ({ page }) => {
  await open(page)
  await expect(page.getByTestId('night-map').locator('canvas')).toHaveCount(0)
  // React marks its boxes a moment before the page listens for anything.
  await page.waitForFunction(() => 'awake' in document.documentElement.dataset)
  await page.evaluate(() => dispatchEvent(new Event('beforeprint')))
  await expect(page.getByTestId('night-map').locator('canvas')).toBeAttached()
  expect(await page.evaluate(() => scrollY)).toBe(0)
})

const CHARTS = ['roof', 'street', 'bill', 'history']
/** How wide each chart was drawn, and how wide it is on the screen. */
const widths = (page: Page) => page.evaluate((charts) => charts.map((id) => {
  const svg = [...document.querySelectorAll<SVGSVGElement>(`[data-testid=${id}] svg`)].find((s) => s.getBoundingClientRect().width > 100)!
  return { id, drawn: svg.viewBox.baseVal.width, shown: Math.round(svg.getBoundingClientRect().width) }
}), CHARTS)

for (const width of [390, 1280, 1920]) {
  test(`charts are drawn to fit a sheet of paper, and then the screen again, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await open(page, 'place=travis-county-tx')
    const before = await widths(page)
    for (const { id, drawn, shown } of before) expect(Math.abs(drawn - shown), id).toBeLessThan(2)
    const price = await shownPrice(page)

    // A browser says when it starts, and then lays the page out for paper right away.
    const paper = await page.evaluate(() => { dispatchEvent(new Event('beforeprint')); return [...document.querySelectorAll('[data-testid=roof] svg, [data-testid=street] svg')].map((s) => (s as SVGSVGElement).viewBox.baseVal.width).filter((w) => w > 100) })
    for (const w of paper) { expect(w).toBeGreaterThanOrEqual(560); expect(w).toBeLessThanOrEqual(760) }
    // The dialog can stay open for a while.
    await page.waitForTimeout(300)
    for (const { id, drawn } of await widths(page)) { expect(drawn, id).toBeGreaterThanOrEqual(560); expect(drawn, id).toBeLessThanOrEqual(760) }

    await page.evaluate(() => dispatchEvent(new Event('afterprint')))
    await expect.poll(() => widths(page)).toEqual(before)
    // A browser that never says it is done must not leave the page like that either.
    await page.evaluate(() => dispatchEvent(new Event('beforeprint')))
    await page.mouse.click(5, 5)
    await expect.poll(() => widths(page)).toEqual(before)
    expect(await shownPrice(page)).toBe(price)
  })
}

test('prints the same few pages from a phone and a computer, light and dark', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chrome can make a PDF in a test.')
  const sheets: number[] = []
  for (const [width, theme] of [[390, 'light'], [1280, 'dark'], [1920, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 })
    await open(page, 'income=140000&cash=90000&price=425000&place=travis-county-tx')
    await page.evaluate((t) => { document.documentElement.dataset.theme = t }, theme)
    await mapBox(page)
    const margin = '0.4in'
    const pdf = (await page.pdf({ format: 'Letter', margin: { top: margin, right: margin, bottom: margin, left: margin } })).toString('latin1')
    sheets.push(pdf.match(/\/Type\s*\/Page\b/g)!.length)
    await page.goto('about:blank')
  }
  expect(new Set(sheets).size, sheets.join(', ')).toBe(1)
  expect(sheets[0]).toBeLessThanOrEqual(7)
})

// Safari draws text with letter-spacing one letter at a time, and the outline of each covers part of the one before it.
for (const path of ['/mortgage', '/growth', '/payoff', '/early-or-late']) {
  test(`no outlined label in a drawing has its letters spaced, on ${path}`, async ({ page }) => {
    await page.goto(path)
    await expect(page.locator('main svg text').first()).toBeAttached()
    const labels = await page.locator('main svg text').evaluateAll((all) => all.map((e) => {
      const { stroke, paintOrder, letterSpacing } = getComputedStyle(e)
      return { words: e.textContent, outlined: stroke !== 'none' && paintOrder.startsWith('stroke'), spaced: parseFloat(letterSpacing) !== 0 && letterSpacing !== 'normal' }
    }))
    if (path === '/mortgage') expect(labels.filter((l) => l.outlined).length).toBeGreaterThan(1)
    expect(labels.filter((l) => l.outlined && l.spaced)).toEqual([])
  })
}
