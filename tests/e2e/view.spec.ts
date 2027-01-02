import type { Frame, Page } from '@playwright/test'
import { usd } from '@/engine'
import { SITE } from '@/mcp/view/contract'
import { ask, openInChat } from './support/chat'
import { swipe } from './support/finger'
import { badOnPaper } from './support/paper'
import { accessibilityProblems, expect, sticksOut, strays, test } from './support/test'

const buyer = { annual_income_usd: 110_000, cash_available_usd: 60_000, monthly_debts_usd: 500, location: 'Travis County, TX' }
const home = { ...buyer, home_price_usd: 425_000 }

const priceOf = (result: Record<string, unknown>) => (result.structuredContent as { max_price_usd: number }).max_price_usd
const inside = async (page: Page): Promise<Frame> => (await (await page.locator('iframe[title=view]').elementHandle())!.contentFrame())!

/** Drags inside the view. The mouse works in page coordinates, which boundingBox gives even through a frame. */
async function dragPin(page: Page, dx: number, dy: number) {
  const at = (await page.frameLocator('iframe[title=view]').getByTestId('pin').boundingBox())!
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2)
  await page.mouse.down()
  await page.mouse.move(at.x + at.width / 2 + dx, at.y + at.height / 2 + dy, { steps: 6 })
  await page.mouse.up()
}

test('shows the same price as the written answer', async ({ page, baseURL }) => {
  const { view, result, asked } = await openInChat(page, baseURL!, 'estimate_affordability', buyer)
  await expect(view.getByTestId('price')).toHaveText(usd(priceOf(result)))
  await expect(view.getByText('In Travis County, TX you could pay up to')).toBeVisible()
  // Only looking changes nothing, so there is nothing to tell the assistant.
  await page.waitForTimeout(1_000)
  expect(await asked()).toMatchObject({ told: [], saved: [], links: [], modes: [] })
})

test('tells the assistant what changed, in words it can send straight back', async ({ page, baseURL }) => {
  const { view, asked } = await openInChat(page, baseURL!, 'estimate_affordability', buyer)
  await expect(view.getByTestId('pin')).toBeVisible()
  await dragPin(page, 45, -30)
  await view.getByTestId('debts').fill('$150')
  await expect.poll(async () => (await asked()).told.length).toBeGreaterThan(0)
  await expect.poll(async () => (await asked()).told.at(-1)).toContain('"monthly_debts_usd":150')
  const told = (await asked()).told.at(-1)!
  const shown = await view.getByTestId('price').innerText()
  expect(told).toContain(`Highest price ${shown} `)
  const again = await ask(baseURL!, 'estimate_affordability', JSON.parse(/tool input: (\{.*\})/.exec(told)![1]))
  expect(usd(priceOf(again.result))).toBe(shown)
})

test('starts a step or a move from the amount on screen, also where nobody gave one', async ({ page, baseURL }) => {
  const { view, asked } = await openInChat(page, baseURL!, 'evaluate_home', { location: 'Travis County, TX', home_price_usd: 425_000, cash_available_usd: 90_000 })
  const income = async () => Number((await view.getByTestId('income').inputValue()).replace(/\D/g, ''))
  // The box is empty, and the home check and the chart go by the least that would do.
  expect(await income()).toBe(0)
  const least = Number(/You would need to earn \$([\d,]+) a year/.exec(await view.getByTestId('home-verdict').innerText())![1].replace(/,/g, ''))
  expect(least).toBeGreaterThan(50_000)
  await view.getByTestId('roof-income').focus()
  await page.keyboard.press('ArrowRight')
  const next = Math.round(least / 1000) * 1000 + 1_000
  await expect.poll(income).toBe(next)
  await view.getByTestId('full').click()
  await view.getByTestId('move-income').getByRole('button').click()
  await expect.poll(income).toBe(next + 10_000)
  await expect.poll(async () => (await asked()).told.at(-1)).toContain(`"annual_income_usd":${next + 10_000}`)
})

test('draws a rural loan, which ends at some income, inside its frame', async ({ page, baseURL }) => {
  const { view } = await openInChat(page, baseURL!, 'estimate_affordability', { ...buyer, loan_program: 'usda' })
  await expect(view.getByTestId('pin')).toBeVisible()
  expect(await strays(await inside(page))).toEqual([])
})

test('comes back the way it was left', async ({ page, baseURL }) => {
  const first = await openInChat(page, baseURL!, 'estimate_affordability', buyer)
  await first.view.getByTestId('income').fill('$150,000')
  await expect.poll(async () => (await first.asked()).saved.length).toBe(1)
  const shown = await first.view.getByTestId('price').innerText()
  const later = await openInChat(page, baseURL!, 'estimate_affordability', buyer, { viewState: (await first.asked()).saved[0] as Record<string, unknown> })
  await expect(later.view.getByTestId('income')).toHaveValue('$150,000')
  await expect(later.view.getByTestId('price')).toHaveText(shown)
  await later.view.getByTestId('first-numbers').click()
  await expect(later.view.getByTestId('price')).toHaveText(usd(priceOf(later.result)))
})

test('checks one home', async ({ page, baseURL }) => {
  const { view, result } = await openInChat(page, baseURL!, 'evaluate_home', home)
  expect((result.structuredContent as { fits: boolean }).fits).toBe(false)
  await expect(view.getByTestId('home-verdict')).toContainText('Not yet.')
  await expect(view.getByTestId('home-price')).toHaveValue('$425,000')
  await view.getByTestId('way-income').getByRole('button').click()
  await expect(view.getByTestId('home-verdict')).toContainText('Yes, it fits.')
})

test('says what a home takes when nobody gave an income, and never makes up a number for anyone', async ({ page, baseURL }) => {
  const { view, asked, result } = await openInChat(page, baseURL!, 'evaluate_home', { home_price_usd: 450_000, location: 'Denver, CO' })
  const verdict = view.getByTestId('home-verdict')
  const written = (result.content as { text: string }[])[0].text
  await expect(verdict).toContainText('You would need to earn $')
  const [, income, cash] = (await verdict.innerText()).match(/earn (\$[\d,]+) a year and have (\$[\d,]+) saved/)!
  expect(written).toContain(income)
  expect(written).toContain(cash)
  const told = async () => (await asked()).told.at(-1) ?? ''
  const input = async () => JSON.parse(/tool input: (\{.*\})/.exec(await told())![1])

  await view.getByTestId('debts').fill('$400')
  await expect.poll(told).toContain('"monthly_debts_usd":400')
  expect(await told()).toContain('the user has not said what they earn or have saved')
  expect(Object.keys(await input())).not.toEqual(expect.arrayContaining(['annual_income_usd']))
  expect(Object.keys(await input())).not.toEqual(expect.arrayContaining(['cash_available_usd']))

  // From then on the income is known, and only the savings are worked out.
  await view.getByTestId('income').fill('$170,000')
  await expect.poll(told).toContain('"annual_income_usd":170000')
  expect(await told()).toContain('the user has not said what they have saved')
  await expect(verdict).toContainText(/You would need to have \$[\d,]+ saved\./)
  await view.getByTestId('cash').fill('$20,000')
  await expect.poll(told).toContain('"cash_available_usd":20000')
  expect(await told()).toContain('The $450,000 home they are checking does not fit.')
  await expect(verdict).toContainText('Not yet.')
})

test('shows what FHFA wants to see with its limits, and with the bill what the Bureau of Labor Statistics asks for', async ({ page, baseURL }) => {
  const { view } = await openInChat(page, baseURL!, 'estimate_affordability', buyer)
  const notices = view.getByTestId('notices')
  await expect(notices).toHaveText('This product uses FHFA data but is neither endorsed nor certified by FHFA.')
  await view.getByTestId('full').click()
  await expect(notices).toContainText('This product uses FHFA data but is neither endorsed nor certified by FHFA.')
  await expect(notices).toContainText(/retrieved [A-Z][a-z]+ \d+, 20\d\d\. BLS\.gov cannot vouch for the data or analyses derived from these data after the data have been retrieved from BLS\.gov\./)
})

test('opens up to the loans and the bill, and hands over to the web page', async ({ page, baseURL }) => {
  const { view, asked } = await openInChat(page, baseURL!, 'estimate_affordability', buyer)
  await view.getByTestId('income').fill('$125,000')
  await expect(view.getByTestId('loans')).toHaveCount(0)
  await view.getByTestId('full').click()
  await expect(view.getByTestId('loans')).toBeVisible()
  await expect(view.getByTestId('bill')).toBeVisible()
  await expect(view.getByTestId('income')).toHaveValue('$125,000')
  await view.getByTestId('open-site').click()
  await view.getByTestId('full').click()
  await expect(view.getByTestId('loans')).toHaveCount(0)
  const { modes, links } = await asked()
  expect(modes).toEqual(['fullscreen', 'inline'])
  expect(links).toEqual([`${SITE}/mortgage#income=125000&place=travis-county-tx`])
})

test.describe('in a chat app that', () => {
  test('has no full screen, it grows in place', async ({ page, baseURL }) => {
    const { view, asked } = await openInChat(page, baseURL!, 'estimate_affordability', buyer, { fullscreen: false })
    await view.getByTestId('full').click()
    await expect(view.getByTestId('loans')).toBeVisible()
    const { modes, heights } = await asked()
    expect(modes).toEqual([])
    await expect.poll(async () => (await asked()).heights.at(-1)! > heights[0] + 500).toBe(true)
  })

  test('can do nothing extra, it still works', async ({ page, baseURL }) => {
    const { view, result, asked } = await openInChat(page, baseURL!, 'estimate_affordability', buyer, { capabilities: {}, fullscreen: false, plain: true })
    await expect(view.getByTestId('price')).toHaveText(usd(priceOf(result)))
    await view.getByTestId('income').fill('$150,000')
    await expect(view.getByTestId('price')).not.toHaveText(usd(priceOf(result)))
    await view.getByTestId('full').click()
    await expect(view.getByTestId('loans')).toBeVisible()
    await expect(view.getByTestId('open-site')).toHaveCount(0)
    await page.waitForTimeout(1_000)
    expect(await asked()).toMatchObject({ told: [], saved: [], links: [] })
  })

  test('drops the numbers, it says so', async ({ page, baseURL }) => {
    const { view } = await openInChat(page, baseURL!, 'estimate_affordability', buyer, { edit: ({ _meta: _, ...rest }) => rest })
    await expect(view.getByRole('status')).toHaveText('The chart didn’t get its numbers. The written answer has everything.')
  })

  test('stops the question, it says so', async ({ page, baseURL }) => {
    const { view } = await openInChat(page, baseURL!, 'estimate_affordability', buyer, { edit: () => null })
    await expect(view.getByRole('status')).toHaveText('Working it out…')
    await page.evaluate(() => window.bridge.sendToolCancelled({ reason: 'user' }))
    await expect(view.getByRole('status')).toHaveText('Stopped before there was an answer.')
  })
})

test.describe('on a phone', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

  test('a finger that scrolls the conversation past a chart changes nothing', async ({ page, baseURL, browserName }) => {
    test.skip(browserName !== 'chromium', 'Only Chrome can be sent a finger that moves')
    const { view, asked } = await openInChat(page, baseURL!, 'estimate_affordability', buyer)
    await view.getByTestId('full').click()
    await expect(view.getByTestId('bill-ledger')).toContainText('Year 1$')
    await page.evaluate(() => { document.body.style.paddingBottom = '900px' })
    /** Puts a point of a chart in the middle of the screen. */
    const pointOn = async (chart: string, across: number, down: number) => {
      const drawing = view.getByTestId(chart).locator('[role=img]').first()
      const b = (await drawing.boundingBox())!
      await page.evaluate((by) => scrollBy(0, by), b.y + b.height * down - 422)
      const { x, y, width, height } = (await drawing.boundingBox())!
      return { x: x + width * across, y: y + height * down }
    }
    for (const [chart, across, down] of [['roof', 0.15, 0.83], ['roof', 0.5, 0.83], ['roof', 0.85, 0.83], ['roof', 0.8, 0.2], ['bill', 0.6, 0.4]] as const) {
      const from = await pointOn(chart, across, down)
      const top = await page.evaluate(() => scrollY)
      await swipe(page, from, { x: 20, y: -160 })
      const where = `${chart}, ${across} across and ${down} down`
      await expect.poll(() => page.evaluate(() => scrollY), where).toBeGreaterThan(top + 60)
      expect.soft([await view.getByTestId('income').inputValue(), await view.getByTestId('cash').inputValue()], where).toEqual(['$110,000', '$60,000'])
    }
    await expect.soft(view.getByTestId('bill-ledger')).toContainText('Year 1$')
    await page.waitForTimeout(1_000)
    expect(await asked()).toMatchObject({ told: [], saved: [] })

    // A finger that goes sideways means it, and so does a tap.
    await swipe(page, await pointOn('roof', 0.4, 0.83), { x: 100, y: 8 })
    await expect(view.getByTestId('income')).not.toHaveValue('$110,000')
    await expect(view.getByTestId('cash')).toHaveValue('$60,000')
    const above = await pointOn('roof', 0.7, 0.2)
    await page.touchscreen.tap(above.x, above.y)
    await expect(view.getByTestId('cash')).not.toHaveValue('$60,000')
  })
})

for (const width of [320, 390]) {
  test(`opens its tables inside the card, ${width} wide`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 844 })
    const { view } = await openInChat(page, baseURL!, 'estimate_affordability', buyer)
    const frame = await inside(page)
    for (const [full, tables] of [[false, ['Prices as a table']], [true, ['Prices as a table', 'Every year']]] as const) {
      if (full) {
        await view.getByText('Prices as a table').click()
        await view.getByTestId('full').click()
      }
      const card = () => frame.evaluate(() => document.querySelector('main')!.getBoundingClientRect().width)
      const before = await card()
      for (const name of tables) {
        await view.getByText(name).click()
        await expect(view.getByRole('table').last()).toBeVisible()
        const where = `${name}, ${full ? 'full' : 'card'}`
        expect.soft(await sticksOut(frame), where).toBe(0)
        expect.soft(await card(), where).toBe(before)
        expect.soft(await frame.evaluate(() => {
          const right = document.querySelector('main')!.getBoundingClientRect().right
          return [...document.querySelectorAll('main :is(p, h2, button, input, svg, text, [role=region])')].filter((e) => !e.closest('.sr-only') && e.getBoundingClientRect().right > right)
            .slice(0, 5).map((e) => `${e.tagName} ${e.textContent!.slice(0, 40)}`)
        }), where).toEqual([])
      }
    }
  })
}

test('repeats what went wrong with a question', async ({ page, baseURL }) => {
  const { view } = await openInChat(page, baseURL!, 'estimate_affordability', { ...buyer, location: 'Atlantis' })
  await expect(view.getByRole('status')).toContainText('Atlantis')
})

for (const theme of ['light', 'dark'] as const) {
  test(`fits every width and passes the accessibility check, ${theme}`, async ({ page, baseURL }) => {
    for (const [tool, input] of [['estimate_affordability', buyer], ['evaluate_home', home]] as const) {
      const { view } = await openInChat(page, baseURL!, tool, input, { theme })
      await expect(view.getByTestId('pin')).toBeVisible()
      const frame = await inside(page)
      expect(await frame.evaluate(() => document.documentElement.dataset.theme)).toBe(theme)
      for (const full of [false, true]) {
        if (full) await view.getByTestId('full').click()
        for (const width of [344, 700, 1_180]) {
          await page.setViewportSize({ width, height: 900 })
          await page.waitForTimeout(150)
          expect(await sticksOut(frame), `${tool} ${width}`).toBe(0)
        }
        expect(await accessibilityProblems(frame), `${tool} ${full ? 'full' : 'card'}`).toEqual([])
      }
    }
  })
}

test('a dark conversation prints it in light colors, without its buttons', async ({ page, baseURL }) => {
  const { view } = await openInChat(page, baseURL!, 'estimate_affordability', buyer, { theme: 'dark' })
  const frame = await inside(page)
  for (const full of [false, true]) {
    if (full) await view.getByTestId('full').click()
    await expect(view.getByTestId('pin')).toBeVisible()
    await page.emulateMedia({ media: 'print' })
    expect(await badOnPaper(frame), full ? 'full' : 'card').toEqual({ pale: [], empty: [] })
    await expect(view.getByTestId('full')).toBeHidden()
    await expect(view.getByText('Prices as a table')).toBeHidden()
    await page.emulateMedia({ media: null })
  }
})
