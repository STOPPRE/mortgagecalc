import type { Page } from '@playwright/test'
import { usd, type Area } from '@/engine'
import { fromHash } from '@/lib/link'
import { answerFor, expect, expectPrice, mapBox, NOW, offScreen, open, shownPrice, sticksOut, test, type } from './support/test'

/** What a person types, picks, links to or takes back is what the page uses. */

const inAddress = (page: Page) => fromHash(new URL(page.url()).hash)
/** Types into a box and leaves it, for nowhere in particular. */
const enter = async (page: Page, box: string, text: string) => { await type(page, box, text); await page.keyboard.press('Enter') }
const restoring = (page: Page) => page.evaluate(() => 'restoring' in document.documentElement.dataset)

/** Keeps the server's answers from an address waiting until the test lets them go. */
async function hold(page: Page, url: string) {
  let letGo = () => {}
  const gate = new Promise<void>((done) => { letGo = done })
  await page.route(url, async (route) => { await gate; await route.continue().catch(() => {}) })
  return letGo
}
/** The same, but every answer is only this much late. */
const delay = (page: Page, url: string, ms: number) =>
  page.route(url, async (route) => { await new Promise((done) => setTimeout(done, ms)); await route.continue().catch(() => {}) })

/** Notes everything a screen reader would be told, and how long after the last key. */
const listen = (page: Page) => page.evaluate(() => {
  const heard: { text: string; alert: boolean; after: number }[] = []
  let key = performance.now()
  addEventListener('input', () => { key = performance.now() }, true)
  addEventListener('keydown', () => { key = performance.now() }, true)
  const LIVE = '[role=alert], [role=status], [aria-live], output'
  new MutationObserver((changes) => {
    const regions = new Set<Element>()
    for (const { target, addedNodes } of changes) {
      const around = (target instanceof Element ? target : target.parentElement)?.closest(LIVE)
      if (around) regions.add(around)
      for (const node of addedNodes) if (node instanceof Element) for (const e of [node, ...node.querySelectorAll('*')]) if (e.matches(LIVE)) regions.add(e)
    }
    for (const e of regions) {
      if (e.getAttribute('aria-live') === 'off' || !e.textContent) continue
      heard.push({ text: e.textContent, alert: e.getAttribute('role') === 'alert', after: performance.now() - key })
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true })
  Object.assign(window, { heard })
})
const heard = (page: Page) => page.evaluate(() => (window as unknown as { heard: { text: string; alert: boolean; after: number }[] }).heard)

/** A buyer with something of their own in every box. */
const BUYER = 'income=130000&debts=650&cash=90000&score=720&rate=6.5&tax=1.8&insurance=4200&closing=2.5&hoa=150&down=20%25&price=400000&extra=100&rise=2'
const IN_THE_BOX: Record<string, string> = {
  income: '$130,000', debts: '$650', cash: '$90,000', score: '720', rate: '6.5%', tax: '1.8%', insurance: '$4,200', closing: '2.5%',
  hoa: '$150', down: '20%', 'home-price': '$400,000', extra: '$100', rise: '2%',
}

test.describe('a number box', () => {
  /** All of these begin like a number that would do. None may leave that beginning in use, or be read as something else. */
  const REFUSED: [box: string, text: string, says: string][] = [
    ['rate', '0.065', 'For 6.5%, enter 6.5, not 0.065.'], ['rate', '.065', 'For 6.5%, enter 6.5'],
    ['rate', '0,065', 'For 6.5%, enter 6.5'], ['rate', '6.8.7', 'Type a percent, like 6.5%.'], ['rate', '6 7', 'Type a percent'], ['rate', '65', 'between 0% and 25%'],
    ['tax', '0.018', 'For 1.8%, enter 1.8'], ['closing', '0.03', 'For 3%, enter 3'], ['rise', '3 5', 'Type a percent, like 2%.'],
    ['income', '60.000', 'Type $60,000 instead of $60.000.'], ['income', '1.200.000', 'Type $1,200,000 instead of $1.200.000.'],
    ['income', '12O000', 'Type dollars, like $130,000.'], ['income', '100-120k', 'Type dollars'],
    ['cash', '12,5', 'Type dollars, like $90,000.'], ['cash', '1,2M', 'Type $1.2M instead of $1,2M.'], ['cash', '1,20,000', 'Type dollars, like $90,000.'],
    ['debts', '-400', 'Type dollars, like $650.'], ['debts', '1250,50', 'Type dollars'], ['insurance', '4.200', 'Type $4,200 instead of $4.200.'], ['insurance', '1.2', 'for a whole year, in dollars'], ['hoa', '3 00', 'Type dollars'],
    ['score', '74', 'between 300 and 850'], ['score', '7400', 'between 300 and 850'], ['score', '7 40', 'Type a whole number, like 720.'],
    ['home-price', '425', 'between $1,000 and'], ['home-price', '425.000', 'Type $425,000 instead of $425.000.'], ['extra', '1e3', 'Type dollars, like $100.'],
    ['down', '3,5%', 'Type 3.5% instead of 3,5%.'], ['down', '40.000', 'Type 40,000 instead of 40.000.'], ['down', '3,5', 'Type a percent, like 10%'], ['down', '10-15%', 'Type a percent, like 10%, or dollars, like $40,000.'],
    ['down', '0.2', 'For 20%, enter 20'], ['down', '150%', 'between 0% and 100%'], ['down', '3 1/', 'Type a percent, like 10%'],
  ]
  test('gives back the number from before when it can’t use the text, and says why', async ({ page }) => {
    test.slow()
    await open(page, BUYER)
    const before = await shownPrice(page)
    for (const [box, text, says] of REFUSED) {
      const which = `"${text}" typed as ${box}`
      await enter(page, box, text)
      await expect.soft(page.getByTestId(box), which).toHaveValue(IN_THE_BOX[box], { timeout: 1_000 })
      await expect.soft(page.getByTestId(`${box}-problem`), which).toContainText(says, { timeout: 1_000 })
      await expect.soft(page.getByTestId('price'), which).toHaveText(usd(before), { timeout: 1_000 })
    }
    await page.waitForTimeout(500)
    expect(inAddress(page)).toEqual(fromHash(BUYER))
  })

  test('goes back to the estimate when that is what it had', async ({ page, request }) => {
    await open(page)
    const { price } = await answerFor(request)
    for (const [box, text] of [['rate', '0.065'], ['tax', '0.018'], ['closing', '0.03'], ['insurance', '4.200'], ['down', '3,5%'], ['home-price', '425.000']]) {
      await enter(page, box, text)
      await expect(page.getByTestId(box), box).toHaveValue('')
      await expectPrice(page, price)
    }
    await page.waitForTimeout(500)
    expect(new URL(page.url()).hash).toBe('')
  })

  test('never has half of a refused number in use, not even while it is typed', async ({ page, request }) => {
    await open(page)
    const { price } = await answerFor(request)
    await type(page, 'rate', '0.065')
    await expectPrice(page, price)
    await page.waitForTimeout(500)
    expect(new URL(page.url()).hash).toBe('')
  })

  test('understands the ways people write a number', async ({ page }) => {
    await open(page, BUYER)
    for (const [box, text, shown] of [
      ['rate', '6 7/8', '6.875%'], ['rate', '6,875', '6.875%'], ['rise', '3,5%', '3.5%'], ['rate', '6-1/2%', '6.5%'], ['tax', '1.75 %', '1.75%'], ['cash', '60 000', '$60,000'], ['cash', '1 250 000', '$1,250,000'], ['cash', '95,000', '$95,000'], ['income', '1.25M', '$1,250,000'],
      ['income', '$ 120k', '$120,000'], ['debts', '1,250.50', '$1,250.5'], ['score', '680', '680'], ['down', '3 1/2%', '3.5%'], ['down', '45k', '$45,000'], ['down', '1,250.50', '$1,250.5'],
    ]) {
      await enter(page, box, text)
      await expect(page.getByTestId(box), text).toHaveValue(shown)
      await expect(page.locator('main [role=alert]'), text).toHaveCount(0, NOW)
    }
    await expect.poll(() => inAddress(page).scenario).toMatchObject({ ratePercent: 6.5, cash: 95_000, annualIncome: 120_000, monthlyDebts: 1_250.5, down: { kind: 'dollars', value: 1_250.5 } })
  })

  test('raises no alarm while a number that will do is being typed', async ({ page }) => {
    await open(page)
    await listen(page)
    for (const [box, text] of [
      ['score', '680'], ['home-price', '425000'], ['rate', '0.25'], ['rate', '6 7/8'], ['tax', '.5'], ['closing', '0.5'], ['cash', '95,000'], ['income', '1,250,000'], ['down', '$40,000'], ['down', '3 1/2%'],
    ]) {
      await type(page, box, '')
      await page.keyboard.type(text, { delay: 60 })
      await page.keyboard.press('Enter')
    }
    expect((await heard(page)).filter((h) => h.alert)).toEqual([])
  })

  test('calls a number too small only once someone stops typing or leaves, and too large at once', async ({ page }) => {
    await open(page)
    await listen(page)
    await type(page, 'home-price', '42')
    await expect(page.getByTestId('home-price-problem')).toContainText('between $1,000 and')
    await expect(page.getByTestId('home-price')).toHaveAttribute('aria-invalid', 'true')
    expect((await heard(page)).filter((h) => h.alert)).toEqual([expect.objectContaining({ after: expect.closeTo(1_000, -2.7) })])
    // On the way to a number that will do, it goes away again.
    await page.keyboard.type('5')
    await expect(page.getByTestId('home-price-problem')).toHaveCount(0, NOW)

    await type(page, 'score', '9000')
    await expect(page.getByTestId('score-problem')).toBeVisible()
    expect((await heard(page)).at(-1)!.after).toBeLessThan(300)
    await page.keyboard.press('Enter')
    await enter(page, 'score', '70')
    await expect(page.getByTestId('score-problem')).toBeVisible()
    expect((await heard(page)).at(-1)!.after).toBeLessThan(300)
    // It stays for as long as it takes to read. The number it was about is gone.
    await page.waitForTimeout(2_500)
    await expect(page.getByTestId('score-problem')).toBeVisible()
    await expect(page.getByTestId('score-problem')).toHaveCount(0)
  })

  for (const width of [320, 390]) {
    test(`keeps every message on a screen ${width} wide`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await open(page)
      await page.getByTestId('details-toggle').click()
      for (const box of Object.keys(IN_THE_BOX)) {
        await type(page, box, box === 'down' ? 'ten percent' : '99999999999999')
        await expect(page.locator('main [role=alert]'), box).toBeVisible()
        await page.locator('main [role=alert]').evaluate((e) => { e.dataset.testid = 'message' })
        expect(await offScreen(page, 'message'), box).toBe(0)
        expect(await sticksOut(page), box).toBe(0)
        await page.keyboard.press('Enter')
      }
    })
  }

  for (const theme of ['light', 'dark']) {
    test(`shows an example as clearly as any estimate, ${theme}`, async ({ page }) => {
      await page.addInitScript((t) => { try { localStorage.setItem('theme', t) } catch {} }, theme)
      await open(page)
      await page.getByTestId('place').fill('')
      const [estimate, ...others] = await page.evaluate(() => ['tax', 'home-price', 'place'].map((id) => getComputedStyle(document.querySelector(`[data-testid=${id}]`)!, '::placeholder').color))
      expect(others).toEqual([estimate, estimate])
    })
  }
})

/** A click the way a hand makes it: the button stays down for a moment, and the pointer is rarely still. `meanwhile` happens before it is up. */
async function press(page: Page, id: string, { from = 0.3, by = 2, meanwhile = async () => {} } = {}) {
  // Only what is on the screen can be pressed.
  await page.getByTestId(id).scrollIntoViewIfNeeded()
  const at = (await page.getByTestId(id).boundingBox())!
  const [x, y] = [at.x + at.width * from, at.y + at.height / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.waitForTimeout(50)
  await page.mouse.move(x + by, y + 1)
  await meanwhile()
  await page.waitForTimeout(50)
  await page.mouse.up()
}

test.describe('a click the way a hand makes it', () => {
  // Playwright's own clicks are over in an instant and perfectly still. One pixel was enough to undo the selection.
  for (const by of [1, 8]) {
    test(`selects what is in the box, ${by} pixels off`, async ({ page }) => {
      await open(page, BUYER)
      for (const [id, text, whole] of [['income', '95000', '$95,000'], ['home-price', '350000', '$350,000'], ['down', '15%', '15%'], ['score', '690', '690'], ['place', '78704', '78704']]) {
        await press(page, id, { by })
        await page.keyboard.type(text)
        await expect.soft(page.getByTestId(id), id).toHaveValue(whole)
      }
    })
  }

  test('keeps the part that someone drags over', async ({ page }) => {
    await open(page, BUYER)
    const box = page.getByTestId('income')
    await press(page, 'income', { by: (await box.boundingBox())!.width * 0.4 })
    await page.waitForTimeout(100)
    const part = await box.evaluate((e: HTMLInputElement) => e.value.slice(e.selectionStart!, e.selectionEnd!))
    expect(part.length, part).toBeGreaterThan(1)
    expect(part.length, part).toBeLessThan('$130,000'.length)
  })
})

test('a number that changes under someone is selected, for the next one to replace', async ({ page }) => {
  // Going back while in the box left the cursor behind the number from before: "$11,000,088,000".
  for (const [id, first, second, back, text, whole] of [['income', 'income=70000', 'income=80000', '$70,000', '88000', '$88,000'], ['down', 'down=10%25', 'down=20%25', '10%', '15%', '15%']]) {
    await open(page, first)
    await page.evaluate((hash) => { location.hash = hash }, second)
    const box = page.getByTestId(id)
    await expect(box).not.toHaveValue(back)
    await type(page, id, '')
    await page.goBack()
    await expect(box).toHaveValue(back)
    await page.keyboard.type(text)
    await expect.soft(box, id).toHaveValue(whole)
    await page.goto('about:blank')
  }
  await open(page)
  await type(page, 'income', '')
  await page.keyboard.press('ArrowUp')
  await expect(page.getByTestId('income')).toHaveValue('$115,000')
  await page.keyboard.type('95000')
  await expect(page.getByTestId('income')).toHaveValue('$95,000')
})

test('stays quiet while someone types slowly', async ({ page, request }) => {
  await open(page)
  await page.getByTestId('income').click()
  await page.keyboard.press('ControlOrMeta+a')
  await listen(page)
  // "Debts already use up the limit" is true of $1,250 a year, and nobody asked about that.
  await page.keyboard.type('125000', { delay: 300 })
  const { price } = await answerFor(request, { annualIncome: 125_000 })
  await expect.poll(async () => (await heard(page)).length).toBeGreaterThan(0)
  await page.waitForTimeout(1_200)
  expect((await heard(page)).map((h) => h.text)).toEqual([expect.stringMatching(new RegExp(`^Highest price \\${usd(price)}\\. `))])
})

test('reads the answer out once, after the numbers settle', async ({ page, request }) => {
  await open(page)
  await page.getByTestId('roof-income').focus()
  await listen(page)
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight')
  const { price } = await answerFor(request, { annualIncome: 115_000 })
  await expectPrice(page, price)
  await expect.poll(async () => (await heard(page)).length).toBeGreaterThan(0)
  await page.waitForTimeout(1_500)
  expect((await heard(page)).map((h) => h.text)).toEqual([expect.stringMatching(new RegExp(`^Highest price \\${usd(price)}\\. .+\\.$`))])
})

test.describe('the place box', () => {
  test('left by pressing a button, lets that press finish before the page moves', async ({ page }) => {
    // The new place came while the mouse button was down. The page moved under it, and the press did nothing.
    await page.setViewportSize({ width: 390, height: 900 })
    await open(page, 'income=130000&debts=400&cash=90000&price=450000&place=austin-tx')
    await type(page, 'place', '60614')
    await expect(page.getByTestId('place-option').first()).toContainText('60614, IL')
    await press(page, 'details-toggle', { meanwhile: () => page.waitForTimeout(500) })
    await expect(page.getByTestId('details-toggle')).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByTestId('place')).toHaveValue('60614, IL')
  })

  const PLACES = '**/api/places?q=*'

  test('is selected when a place comes while someone is in it, for the next one to replace', async ({ page }) => {
    // The cursor was left behind the new name, and "Tulsa, OK33139" is nowhere.
    await delay(page, '**/api/places/tulsa-ok', 1_800)
    await open(page, 'income=95000&place=tulsa-ok', { place: false })
    const box = page.getByTestId('place')
    await expect(box).toHaveValue('the United States')
    await type(page, 'place', '')
    await expect(box).toHaveValue('Tulsa, OK')
    await page.keyboard.type('33139')
    await expect(box).toHaveValue('33139')
    await page.keyboard.press('Enter')
    await expect(box).toHaveValue('33139, FL')
  })

  test('keeps a long text without spaces on a small screen', async ({ page }) => {
    // The address of a listing pushed the button that closes the message off the screen.
    await page.setViewportSize({ width: 320, height: 700 })
    await open(page)
    await type(page, 'place', 'https://www.example.com/homedetails/1234-Long-Example-Street-Austin-TX-78704/29384756_zpid/')
    await expect(page.getByTestId('place-list')).toContainText('No match for')
    expect(await sticksOut(page)).toBe(0)
    await page.getByTestId('income').click()
    const note = page.getByTestId('note')
    await expect(note).toContainText('No match for')
    expect(await offScreen(page, 'note')).toBe(0)
    expect(await note.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
    await note.getByRole('button', { name: 'Close' }).click()
    await expect(note).toHaveCount(0, NOW)
  })

  test('goes to the first line for the whole text, however soon Enter comes', async ({ page, request }) => {
    test.slow()
    await delay(page, PLACES, 150)
    await open(page)
    for (const text of ['portland, me', 'santa fe', 'st louis', 'austin, mn', '78704', 'franklin county, oh']) {
      const { matches } = await (await request.get(`/api/places?q=${encodeURIComponent(text)}`)).json()
      await type(page, 'place', '')
      await page.keyboard.type(text, { delay: 90 })
      await page.keyboard.press('Enter')
      await expect.soft(page.getByTestId('place'), text).toHaveValue(matches[0].label)
      await page.keyboard.press('Escape')
    }
    await expectPrice(page, (await answerFor(request, {}, 'franklin-county-oh')).price)
  })

  test('keeps the old list up while it waits, and typing on calls it off', async ({ page }) => {
    await open(page)
    const before = await shownPrice(page)
    await type(page, 'place', 'san')
    const options = page.getByTestId('place-option')
    await expect(options.first()).toBeVisible()
    const old = await options.allInnerTexts()
    const letGo = await hold(page, PLACES)
    await page.keyboard.type(' diego county, ca')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(400)
    expect(await options.allInnerTexts()).toEqual(old)
    await page.keyboard.type('x')
    letGo()
    await expect(page.getByText('“san diego county, cax”').first()).toBeVisible()
    await expect(page.getByTestId('place')).toBeFocused()
    await expect(page.getByTestId('place')).toHaveValue('san diego county, cax')
    await expectPrice(page, before)
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('place')).toHaveValue('San Diego County, CA')
  })

  test('still goes there when someone presses Enter and moves on', async ({ page, request }) => {
    await open(page)
    const letGo = await hold(page, PLACES)
    await type(page, 'place', 'travis county, tx')
    await page.keyboard.press('Enter')
    await page.getByTestId('income').click()
    letGo()
    await expect(page.getByTestId('place')).toHaveValue('Travis County, TX')
    await expect(page.getByTestId('income')).toBeFocused()
    await expectPrice(page, (await answerFor(request, {}, 'travis-county-tx')).price)
  })

  for (const [way, soon] of [['Tab', false], ['the next box', false], ['Tab', true]] as const) {
    test(`goes to what was typed when someone moves on with ${way}${soon ? ', before the list is here' : ''}`, async ({ page, request }) => {
      await open(page, 'cash=80000')
      const before = await shownPrice(page)
      const letGo = await hold(page, PLACES)
      await type(page, 'place', '60614')
      if (!soon) {
        letGo()
        await expect(page.getByTestId('place-option').first()).toContainText('60614, IL')
      }
      if (way === 'Tab') await page.keyboard.press('Tab')
      await type(page, 'income', '120000')
      letGo()
      await expect(page.getByTestId('place')).toHaveValue('60614, IL')
      await expect(page.getByTestId('place-list')).toHaveCount(0)
      await expect(page.getByTestId('income')).toBeFocused()
      await expectPrice(page, (await answerFor(request, { annualIncome: 120_000, cash: 80_000 }, '60614')).price)
      if (soon) return
      // It may not have been meant that way, so it says so and offers the way back.
      await page.keyboard.press('Tab')
      await type(page, 'income', '110000')
      await type(page, 'place', 'springfield')
      const options = page.getByTestId('place-option')
      await expect(options.first()).toContainText('Springfield')
      for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowDown')
      const [third] = (await options.nth(2).innerText()).split('\n')
      await page.getByTestId('cash').click()
      await expect(page.getByTestId('note')).toContainText(`Moved to ${third}`)
      await expect(page.getByTestId('place')).toHaveValue(third)
      await page.getByTestId('note-action').click()
      await expect(page.getByTestId('place')).toHaveValue('60614, IL')
      await page.getByTestId('start-over').click()
      await type(page, 'cash', '80000')
      await expectPrice(page, before)
    })
  }

  test('goes nowhere on Escape, or when the text is wiped or left as it was', async ({ page }) => {
    await open(page, 'place=travis-county-tx')
    for (const text of ['60614', '', 'Travis County, TX']) {
      await type(page, 'place', '')
      await page.keyboard.press('Backspace')
      await page.keyboard.type(text)
      if (text === '60614') await expect(page.getByTestId('place-option').first()).toContainText('60614, IL')
      await page.keyboard.press(text === '60614' ? 'Escape' : 'Tab')
      await expect(page.getByTestId('place'), `after “${text}”`).toHaveValue('Travis County, TX')
      await page.waitForTimeout(300)
      await expect(page.getByTestId('place'), `after “${text}”`).toHaveValue('Travis County, TX')
      await expect(page.getByTestId('note')).toHaveCount(0)
    }
  })

  test('is as wide as what is typed in it', async ({ page }) => {
    await open(page)
    const box = page.getByTestId('place')
    // Typing at the end of a full box slides the text to the left. In a box 10 pixels smaller it has to.
    for (const [less, slides] of [[0, false], [10, true]] as const) {
      await box.evaluate((e, less) => { e.style.width = `calc(100% - ${less}px)` }, less)
      for (const text of ['00000', '78704', 'Miami-Dade County, FL', 'winston-salem']) {
        await box.fill(text.slice(0, -1))
        await page.keyboard.type(text.slice(-1))
        // Safari keeps 2 pixels for the cursor.
        await expect.poll(() => box.evaluate((e) => e.scrollLeft > 2), `${text}, ${less} pixels less`).toBe(slides)
      }
    }
  })

  test('says what to try when nothing matches', async ({ page }) => {
    await open(page)
    await type(page, 'place', 'zzzzqx')
    const list = page.getByTestId('place-list')
    await expect(list).toContainText('No match for “zzzzqx”. Small towns are not all listed, so try the ZIP code or the county.')
    await page.keyboard.press('Escape')
    await type(page, 'place', '00000')
    await expect(list).toContainText('No match for “00000”. Some ZIP codes have no homes, so try the city or the county.')
    await page.keyboard.press('Escape')
    // Enter, and off to the next box before the answer is here.
    const letGo = await hold(page, PLACES)
    await type(page, 'place', 'qxzzz')
    await page.keyboard.press('Enter')
    await page.getByTestId('income').click()
    letGo()
    await expect(page.getByTestId('note')).toContainText('No match for “qxzzz”.')
    await expect(page.getByTestId('place')).toHaveValue('the United States')
    // The same for someone who only moves on.
    await type(page, 'place', 'qxzzy')
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('note')).toContainText('No match for “qxzzy”.')
    await expect(page.getByTestId('place')).toHaveValue('the United States')
  })

  test.describe('when a place won’t load', () => {
    test.use({ expected: [/Failed to load resource/] })
    test('says so, and offers another try', async ({ page, request }) => {
      await open(page)
      await page.route('**/api/places/travis-county-tx', (r) => r.fulfill({ status: 503, body: '' }))
      await type(page, 'place', 'travis county, tx')
      await page.getByTestId('place-option').first().click()
      await expect(page.getByTestId('note')).toContainText('Travis County, TX didn’t load.')
      await expect(page.getByTestId('place')).toHaveValue('the United States')
      await page.unroute('**/api/places/travis-county-tx')
      await page.getByTestId('note-action').click()
      await expect(page.getByTestId('place')).toHaveValue('Travis County, TX')
      await expect(page.getByTestId('note')).toHaveCount(0)
      await expectPrice(page, (await answerFor(request, {}, 'travis-county-tx')).price)
    })
  })
})

test('half a number is still there after a look at another window', async ({ page, request }) => {
  await open(page)
  // What the browser tells the page when another window comes to the front, and when this one is back. The box keeps the focus.
  const lookAway = async (id: string) => {
    for (const what of ['focusout', 'focusin']) {
      await page.getByTestId(id).evaluate((box, what) => { box.dispatchEvent(new FocusEvent(what, { bubbles: true })) }, what)
      await page.waitForTimeout(100)
    }
  }
  // "$95," can't be read yet, and "12" would have become $12.
  for (const [id, half, rest, whole] of [['cash', '$95,', '000', '$95,000'], ['down', '12', '%', '12%']] as const) {
    await type(page, id, half)
    await lookAway(id)
    await expect(page.getByTestId(id)).toHaveValue(half)
    await page.keyboard.type(rest)
    await expect(page.getByTestId(id)).toHaveValue(whole)
    await page.keyboard.press('Tab')
  }
  await expectPrice(page, (await answerFor(request, { cash: 95_000, down: { kind: 'percent', value: 12 } })).price)
})

test.describe('the last thing someone did wins', () => {
  /** Picks a place from the list, and doesn't wait for it to load. */
  const goTo = async (page: Page, name: string) => {
    // The box may still have the focus, and the last text in it.
    await page.getByTestId('place').click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type(name)
    await expect(page.getByTestId('place-option').first()).toContainText(name)
    await page.keyboard.press('Enter')
  }
  const TRAVIS = '**/api/places/travis-county-tx'

  test('over a slower place', async ({ page, request }) => {
    await open(page)
    const letGo = await hold(page, TRAVIS)
    await goTo(page, 'Travis County, TX')
    await expect(page.getByTestId('note')).toContainText('Travis County, TX is loading.')
    await goTo(page, 'Franklin County, OH')
    await expect(page.getByTestId('place')).toHaveValue('Franklin County, OH')
    letGo()
    await page.waitForTimeout(500)
    await expect(page.getByTestId('place')).toHaveValue('Franklin County, OH')
    await expectPrice(page, (await answerFor(request, {}, 'franklin-county-oh')).price)
    await expect(page.getByTestId('note')).toHaveCount(0)
  })

  test('over the place that someone came back to the box for', async ({ page, request }) => {
    // Its text was not selected as long as the place was on the way: typing 33139 over 78704 gave 7833139704.
    const place = page.getByTestId('place')
    await open(page)
    const letGo = await hold(page, '**/api/places/78704')
    await type(page, 'place', '78704')
    await expect(page.getByTestId('place-option').first()).toContainText('78704, TX')
    await page.keyboard.press('Tab')
    await place.click()
    await page.waitForTimeout(100)
    await page.keyboard.type('33139')
    await expect(place).toHaveValue('33139')
    await page.keyboard.press('Enter')
    await expect(place).toHaveValue('33139, FL')
    letGo()
    await page.waitForTimeout(500)
    await expect(place).toHaveValue('33139, FL')
    await expectPrice(page, (await answerFor(request, {}, '33139')).price)
  })

  test('over a place that arrives while they are back in the box', async ({ page }) => {
    const place = page.getByTestId('place')
    await open(page)
    const letGo = await hold(page, '**/api/places/78704')
    await type(page, 'place', '78704')
    await expect(page.getByTestId('place-option').first()).toContainText('78704, TX')
    await page.keyboard.press('Tab')
    await place.click()
    letGo()
    await expect(place).toHaveValue('78704, TX')
    // The box used to lose the focus here, and what was typed next went nowhere.
    await expect(place).toBeFocused()
    await page.keyboard.type('33139')
    await expect(place).toHaveValue('33139')
    await page.keyboard.press('Enter')
    await expect(place).toHaveValue('33139, FL')
  })

  test('over a slower click on the map', async ({ page, request }) => {
    await open(page, 'income=150000')
    const letGo = await hold(page, '**/api/places/fips-*')
    const at = await mapBox(page)
    await page.mouse.click(at.x + at.width * 0.64, at.y + at.height * 0.37)
    await page.getByTestId('start-over').click()
    letGo()
    await page.waitForTimeout(500)
    await expect(page.getByTestId('place')).toHaveValue('the United States')
    await expect(page.getByTestId('note')).toContainText('Started over')
    await expectPrice(page, (await answerFor(request)).price)
    await page.getByTestId('note-action').click()
    await expect(page.getByTestId('income')).toHaveValue('$150,000')
  })

  test('over a list that comes after Start over', async ({ page, request }) => {
    await open(page, 'income=150000')
    const letGo = await hold(page, '**/api/places?q=*')
    await type(page, 'place', 'travis county, tx')
    await page.keyboard.press('Enter')
    await page.getByTestId('start-over').click()
    letGo()
    await page.waitForTimeout(500)
    await expect(page.getByTestId('place')).toHaveValue('the United States')
    await expectPrice(page, (await answerFor(request)).price)
  })

  test('over a slower place, when it is Undo', async ({ page, request }) => {
    await open(page, 'income=150000&place=franklin-county-oh')
    await page.getByTestId('start-over').click()
    const letGo = await hold(page, TRAVIS)
    await goTo(page, 'Travis County, TX')
    await page.waitForTimeout(300)
    await page.getByTestId('note-action').click()
    await expect(page.getByTestId('place')).toHaveValue('Franklin County, OH')
    letGo()
    await page.waitForTimeout(500)
    await expect(page.getByTestId('place')).toHaveValue('Franklin County, OH')
    await expectPrice(page, (await answerFor(request, { annualIncome: 150_000 }, 'franklin-county-oh')).price)
  })

  test('over the slower place in a link', async ({ page, request }) => {
    const letGo = await hold(page, TRAVIS)
    await open(page, 'income=150000&place=travis-county-tx')
    await goTo(page, 'Franklin County, OH')
    await expect(page.getByTestId('place')).toHaveValue('Franklin County, OH')
    letGo()
    await page.waitForTimeout(500)
    await expect(page.getByTestId('place')).toHaveValue('Franklin County, OH')
    await expect.poll(() => inAddress(page).areaId).toBe('franklin-county-oh')
    await expectPrice(page, (await answerFor(request, { annualIncome: 150_000 }, 'franklin-county-oh')).price)
  })
})

test.describe('Undo', () => {
  test('is gone once a home price or an extra payment is typed, and both stay', async ({ page }) => {
    await open(page)
    const suggest = () => page.getByTestId('move-cash').getByRole('button').click()
    await suggest()
    await expect(page.getByTestId('note-action')).toHaveText('Undo')
    await type(page, 'home-price', '325000')
    await expect(page.getByTestId('note')).toHaveCount(0)
    await suggest()
    await type(page, 'extra', '300')
    await expect(page.getByTestId('note')).toHaveCount(0)
    await suggest()
    await page.getByTestId('note-action').click()
    await expect(page.getByTestId('cash')).toHaveValue('$80,000')
    await expect(page.getByTestId('home-price')).toHaveValue('$325,000')
    await expect(page.getByTestId('extra')).toHaveValue('$300')
  })

  test('takes back a double click as one', async ({ page }) => {
    await open(page, 'income=150000&place=austin-tx')
    const before = await shownPrice(page)
    await page.getByTestId('start-over').dblclick()
    await expect(page.getByTestId('income')).toHaveValue('$110,000')
    await page.getByTestId('note-action').click()
    await expect(page.getByTestId('income')).toHaveValue('$150,000')
    await expect(page.getByTestId('place')).toHaveValue('Austin, TX')
    await expectPrice(page, before)

    await page.getByTestId('move-cash').getByRole('button').dblclick()
    await expect(page.getByTestId('cash')).toHaveValue('$70,000')
    await page.getByTestId('note-action').click()
    await expect(page.getByTestId('cash')).toHaveValue('$60,000')

    const at = await mapBox(page)
    await page.mouse.dblclick(at.x + at.width * 0.64, at.y + at.height * 0.37)
    await expect(page.getByTestId('note')).toContainText('Moved to ')
    await expect(page.getByTestId('place')).not.toHaveValue('Austin, TX')
    await page.waitForTimeout(400)
    await page.getByTestId('note-action').click()
    await expect(page.getByTestId('place')).toHaveValue('Austin, TX')
    await expectPrice(page, before)
  })

  test('takes back a double click on the map, even when the page moves in between', async ({ page }) => {
    await open(page, 'income=150000&place=austin-tx')
    const at = await mapBox(page)
    const [x, y] = [at.x + at.width * 0.64, at.y + at.height * 0.37]
    await page.mouse.click(x, y)
    await expect(page.getByTestId('note')).toContainText('Moved to ')
    const there = await page.getByTestId('place').inputValue()
    // A new place can make the text above the map a line longer or shorter.
    await page.evaluate(() => scrollBy(0, 40))
    const asked: string[] = []
    page.on('request', (r) => { if (r.url().includes('/api/places/')) asked.push(r.url()) })
    await page.mouse.down({ clickCount: 2 })
    await page.mouse.up({ clickCount: 2 })
    await page.waitForTimeout(400)
    // Going to a county starts with asking for it, however long the answer takes.
    expect(asked).toEqual([])
    await expect(page.getByTestId('place')).toHaveValue(there)
    await page.getByTestId('note-action').click()
    await expect(page.getByTestId('place')).toHaveValue('Austin, TX')
    // The same spot on the screen is another county by now, or this would prove nothing.
    await page.mouse.click(x, y)
    await expect(page.getByTestId('note')).toContainText('Moved to ')
    await expect(page.getByTestId('place')).not.toHaveValue(there)
  })

  test('stays while someone only types nonsense', async ({ page }) => {
    await open(page)
    await page.getByTestId('move-cash').getByRole('button').click()
    await type(page, 'home-price', '42')
    await expect(page.getByTestId('note-action')).toHaveText('Undo')
  })
})

test.describe('a link', () => {
  const FIRST = 'income=90000&place=travis-county-tx'
  const SECOND = 'income=240000&cash=150000&place=franklin-county-oh&price=700000'

  test('opens in a tab that already has the page', async ({ page, request }) => {
    await open(page, FIRST)
    await expectPrice(page, (await answerFor(request, { annualIncome: 90_000 }, 'travis-county-tx')).price)
    await open(page, SECOND)
    await expect(page.getByTestId('place')).toHaveValue('Franklin County, OH')
    await expect(page.getByTestId('income')).toHaveValue('$240,000')
    await expect(page.getByTestId('home-price')).toHaveValue('$700,000')
    await expectPrice(page, (await answerFor(request, { annualIncome: 240_000, cash: 150_000 }, 'franklin-county-oh')).price)
    await type(page, 'debts', '700')
    await expect.poll(() => inAddress(page)).toEqual({ ...fromHash(SECOND), scenario: { ...fromHash(SECOND).scenario, monthlyDebts: 700 } })
    await page.goBack()
    await expect(page.getByTestId('place')).toHaveValue('Travis County, TX')
    await expect(page.getByTestId('income')).toHaveValue('$90,000')
    await expect(page.getByTestId('home-price')).toHaveValue('')
    // What Copy link gives for the example is an address with nothing after the #.
    await page.goto('/mortgage#')
    await expect(page.getByTestId('income')).toHaveValue('$110,000')
    await expectPrice(page, (await answerFor(request)).price)
  })

  test('can be written by hand, and says what it could not read', async ({ page, request }) => {
    await open(page, 'income=120,000&cash=$80k&place=Austin, TX')
    await expect(page.getByTestId('income')).toHaveValue('$120,000')
    await expect(page.getByTestId('cash')).toHaveValue('$80,000')
    await expect(page.getByTestId('place')).toHaveValue('Austin, TX')
    await expect(page.getByTestId('note')).toHaveCount(0)
    await expectPrice(page, (await answerFor(request, { annualIncome: 120_000, cash: 80_000 }, 'austin-tx')).price)
    await open(page, 'income=plenty&cash=80000&loan=balloon')
    await expect(page.getByTestId('note')).toContainText('This link’s yearly income and loan type can’t be read, so the page uses its own.')
    await expect(page.getByTestId('cash')).toHaveValue('$80,000')
    await expectPrice(page, (await answerFor(request, { cash: 80_000 })).price)
  })

  test('to the same place, or to none, needs nothing from the server', async ({ page, request }) => {
    await open(page, FIRST)
    const asked: string[] = []
    page.on('request', (r) => { if (r.url().includes('/api/')) asked.push(r.url()) })
    await page.goto('/mortgage#income=95000&place=travis-county-tx')
    await expectPrice(page, (await answerFor(request, { annualIncome: 95_000 }, 'travis-county-tx')).price)
    await page.goto('/mortgage#income=95000')
    await expectPrice(page, (await answerFor(request, { annualIncome: 95_000 })).price)
    expect(asked).toEqual([])
    expect(await restoring(page)).toBe(false)
  })

  test('takes back nothing: the last Undo is gone', async ({ page }) => {
    await open(page)
    await page.getByTestId('move-cash').getByRole('button').click()
    await expect(page.getByTestId('note-action')).toHaveText('Undo')
    await open(page, 'income=95000')
    await expect(page.getByTestId('income')).toHaveValue('$95,000')
    await expect(page.getByTestId('note')).toHaveCount(0)
  })

  /** Opens a link at the very moment the page has written some numbers into its address. */
  const linkRightAfter = (page: Page, numbers: string, link: string) => page.evaluate(([numbers, link]) => {
    const write = history.replaceState
    history.replaceState = (...what) => {
      write.apply(history, what)
      if (!`${what[2]}`.includes(numbers)) return
      history.replaceState = write
      location.hash = link
    }
  }, [numbers, link])
  /** Goes back soon after a link's income is on the page, and then forward again. */
  const backAndForth = async (page: Page, first: string, link: string) => {
    // Not at once: something late could still write into the link's address. But before the page writes the link's own numbers, which would put that right again.
    await page.waitForFunction((link) => document.querySelector<HTMLInputElement>('[data-testid=income]')!.value === link && setTimeout(() => history.back(), 100), link)
    await expect(page.getByTestId('income')).toHaveValue(first)
    await page.evaluate(() => history.forward())
    await expect(page.getByTestId('income')).toHaveValue(link)
    await expect(page.getByTestId('cash')).toHaveValue('$60,000')
  }

  test('leads back and forth, even when it was followed just before the page wrote its numbers into the address', async ({ page }) => {
    await open(page, 'income=70000')
    await type(page, 'cash', '65000')
    await page.evaluate(() => {
      setTimeout(() => { location.hash = 'income=80000' })
      // Too busy for anything until the page's write is due as well. Then the link comes first, and that write is usually next.
      const end = performance.now() + 600
      while (performance.now() < end);
    })
    await backAndForth(page, '$70,000', '$80,000')
  })

  test('leads back and forth, even when it was followed just after the page wrote its numbers into the address', async ({ page }) => {
    await open(page, 'income=70000')
    await linkRightAfter(page, 'cash=65000', 'income=80000')
    await type(page, 'cash', '65000')
    await backAndForth(page, '$70,000', '$80,000')
  })

  test('leads back and forth, even when it was followed just after the page wrote the numbers of another link', async ({ page }) => {
    await open(page, 'income=70000')
    await linkRightAfter(page, 'income=80000', 'income=90000')
    await page.evaluate(() => { location.hash = 'income=80000' })
    await backAndForth(page, '$80,000', '$90,000')
  })

  test('counts even when it was opened while the page was still waking up', async ({ page }) => {
    await page.addInitScript(() => {
      const [listen, write] = [document.addEventListener, history.replaceState]
      // When React starts to listen, Next has just read the address.
      document.addEventListener = (...what: Parameters<typeof listen>) => {
        listen.apply(document, what)
        if (what[0] !== 'click') return
        document.addEventListener = listen
        location.hash = 'income=90000'
      }
      // Next puts that one back as the page wakes up.
      history.replaceState = (...what) => {
        history.replaceState = write
        write.apply(history, what)
        Object.assign(window, { putBack: location.hash })
      }
    })
    await open(page, 'income=70000')
    // If this fails, Next no longer does that, and the rest of this test proves nothing.
    expect(await page.evaluate(() => (window as unknown as { putBack: string }).putBack)).toBe('#income=70000')
    await expect(page.getByTestId('income')).toHaveValue('$90,000')
    await expect.poll(() => new URL(page.url()).hash).toBe('#income=90000')
  })

  test('to a part of the page leaves the numbers alone', async ({ page }) => {
    await open(page, FIRST)
    await page.evaluate(() => { location.hash = '#sources' })
    await page.waitForTimeout(300)
    await expect(page.getByTestId('income')).toHaveValue('$90,000')
    expect(await restoring(page)).toBe(false)
  })

  test('has the last number, even when the page comes back from the browser’s memory', async ({ page }) => {
    await open(page, 'income=70000')
    await page.waitForTimeout(600)
    await type(page, 'cash', '65000')
    await page.evaluate(() => {
      // No browser keeps a page in its memory in a test, so this only says that it did.
      setTimeout(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
      // Time stood still meanwhile, so the page's write is overdue.
      const end = performance.now() + 600
      while (performance.now() < end);
    })
    await page.waitForTimeout(300)
    expect(inAddress(page).scenario.cash).toBe(65_000)
  })

  test('shows its numbers while its place is still on the way, and keeps what is typed meanwhile', async ({ page, request }) => {
    const letGo = await hold(page, '**/api/places/travis-county-tx')
    await open(page, 'income=150000&place=travis-county-tx', { place: false })
    await expect(page.getByTestId('income')).toHaveValue('$150,000')
    await expectPrice(page, (await answerFor(request, { annualIncome: 150_000 })).price)
    await expect(page.getByTestId('note')).toContainText('The place in this link is loading. These are US averages.')
    await type(page, 'cash', '90000')
    await page.waitForTimeout(600)
    await expect(page.getByTestId('note')).toContainText('loading')
    expect(inAddress(page)).toMatchObject({ areaId: 'travis-county-tx', scenario: { annualIncome: 150_000, cash: 90_000 } })
    letGo()
    await expect(page.getByTestId('place')).toHaveValue('Travis County, TX')
    await expect(page.getByTestId('cash')).toHaveValue('$90,000')
    await expectPrice(page, (await answerFor(request, { annualIncome: 150_000, cash: 90_000 }, 'travis-county-tx')).price)
    await expect(page.getByTestId('note')).toHaveCount(0)
  })

  test('never shows a price that isn’t its own on the way', async ({ page, request }) => {
    await delay(page, '**/api/places/*-county-*', 250)
    await page.addInitScript(() => {
      // After 0.8 seconds without the place the page shows itself and says that it is loading, and after 4 without its script it does so too.
      // On a busy computer even this short delay can take that long. This is about a quick answer, so both wait ten times longer here.
      const wait = window.setTimeout
      window.setTimeout = ((run: TimerHandler, ms = 0, ...rest: unknown[]) => wait(run, ms === 800 || ms === 4000 ? ms * 10 : ms, ...rest)) as typeof setTimeout
      const seen: string[] = []
      const look = () => {
        const price = document.querySelector('[data-testid=price]')
        if (price && getComputedStyle(price).visibility === 'visible' && seen.at(-1) !== price.textContent) seen.push(price.textContent!)
        requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
      Object.assign(window, { seen })
    })
    const seen = () => page.evaluate(() => (window as unknown as { seen: string[] }).seen)
    const first = usd((await answerFor(request, { annualIncome: 90_000 }, 'travis-county-tx')).price)
    const second = usd((await answerFor(request, { annualIncome: 240_000, cash: 150_000 }, 'franklin-county-oh')).price)
    await open(page, FIRST)
    await expect(page.getByTestId('price')).toHaveText(first)
    await expect.poll(seen).toEqual([first])
    await open(page, SECOND)
    await expect(page.getByTestId('price')).toHaveText(second)
    await expect.poll(seen).toEqual([first, second])
  })

  test('goes on to its place when another one is called off, or isn’t found', async ({ page, request }) => {
    // It stayed on the averages for the whole country, without a word.
    const { price } = await answerFor(request, { annualIncome: 90_000 }, 'travis-county-tx')
    for (const [text, how] of [['78704', 'Escape'], ['78704', 'Backspace'], ['qxzzy', 'Tab']] as const) {
      const letGo = await hold(page, '**/api/places/{travis-county-tx,78704}')
      await open(page, FIRST, { place: false })
      await expect(page.getByTestId('note')).toHaveText(/^The place in this link is loading/)
      await type(page, 'place', text)
      if (how !== 'Tab') await page.keyboard.press('Enter')
      await page.waitForTimeout(400)
      await page.keyboard.press(how)
      await page.waitForTimeout(400)
      letGo()
      if (how === 'Backspace') {
        // Someone who types on is left alone in the box, and the page goes on around them.
        await expectPrice(page, price)
        await expect(page.getByTestId('place')).toHaveValue('7870')
        await page.keyboard.press('Escape')
      }
      await expect.soft(page.getByTestId('place'), how).toHaveValue('Travis County, TX')
      await expectPrice(page, price)
      // Why the typed one was not used is still there to read.
      await expect.soft(page.getByTestId('note'), how).toHaveText(how === 'Tab' ? [/^No match for “qxzzy”\./] : [])
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  test.describe('whose place won’t load', () => {
    test.use({ expected: [/Failed to load resource/] })
    const TRAVIS = '**/api/places/travis-county-tx'

    test('leaves room to say that another one was not found', async ({ page, request }) => {
      await page.route(TRAVIS, (r) => r.fulfill({ status: 503, body: '' }))
      await open(page, FIRST)
      await expect(page.getByTestId('note')).toHaveText(/^The place in this link didn’t load/)
      await type(page, 'place', 'qxzzy')
      await page.getByTestId('income').click()
      const both = [/^The place in this link didn’t load\. These are US averages\.Try again/, /^No match for “qxzzy”\. Small towns are not all listed/]
      await expect(page.getByTestId('note')).toHaveText(both)
      await page.waitForTimeout(1_200)
      await expect(page.getByTestId('note')).toHaveText(both)
      // Each can be closed without the other, and none is off the screen or on top of the other.
      const [one, two] = await page.getByTestId('note').evaluateAll((all) => all.map((e) => e.getBoundingClientRect().toJSON() as DOMRect))
      expect(one.bottom).toBeLessThanOrEqual(two.top)
      expect(two.bottom).toBeLessThanOrEqual(page.viewportSize()!.height)
      await page.getByTestId('note').last().getByLabel('Close').click()
      await expect(page.getByTestId('note')).toHaveText([both[0]])
      await page.unroute(TRAVIS)
      await page.getByTestId('note-action').click()
      await expect(page.getByTestId('place')).toHaveValue('Travis County, TX')
      await expect(page.getByTestId('note')).toHaveCount(0)
      await expectPrice(page, (await answerFor(request, { annualIncome: 90_000 }, 'travis-county-tx')).price)
    })

    test('keeps the place in its address, so a reload or another try finds it', async ({ page, request }) => {
      await page.route(TRAVIS, (r) => r.fulfill({ status: 503, body: '' }))
      await open(page, 'income=150000&place=travis-county-tx')
      await expect(page.getByTestId('note')).toContainText('The place in this link didn’t load. These are US averages.')
      await type(page, 'debts', '650')
      await expect.poll(() => inAddress(page).scenario.monthlyDebts).toBe(650)
      expect(inAddress(page).areaId).toBe('travis-county-tx')
      const { price } = await answerFor(request, { annualIncome: 150_000, monthlyDebts: 650 }, 'travis-county-tx')
      await page.unroute(TRAVIS)
      await page.getByTestId('note-action').click()
      await expect(page.getByTestId('place')).toHaveValue('Travis County, TX')
      await expectPrice(page, price)
      await page.reload()
      await expect(page.getByTestId('place')).toHaveValue('Travis County, TX')
      await expectPrice(page, price)
    })

    for (const [what, answer] of [['nonsense', { status: 200, body: 'oops' }], ['nothing in it', { status: 200, json: {} }], ['not found', { status: 404, json: { error: 'No such place.' } }]] as const) {
      test(`never leaves the page hidden: ${what}`, async ({ page }) => {
        await page.route(TRAVIS, (r) => r.fulfill(answer))
        await open(page, 'income=150000&place=travis-county-tx')
        await expect(page.getByTestId('income')).toBeVisible()
        await expect(page.getByTestId('income')).toHaveValue('$150,000')
        await expect(page.getByTestId('note')).toContainText('These are US averages.')
      })
    }

    test('gives up on an answer that never comes, and offers another try', async ({ page }) => {
      await page.clock.install()
      await hold(page, TRAVIS)
      await page.goto('/mortgage#income=150000&place=travis-county-tx')
      await page.clock.runFor(2_000)
      await expect(page.getByTestId('note')).toContainText('is loading.')
      await page.clock.runFor(20_000)
      await expect(page.getByTestId('note')).toContainText('didn’t load.')
      await expect(page.getByTestId('note-action')).toHaveText('Try again')
    })
  })
})

test.describe('before the page’s script is here', () => {
  /** Everything the page runs. Next keeps its styles in the same folder, and without those there is nothing to see. */
  const SCRIPTS = '**/_next/static/chunks/**/*.js'
  /** A slow connection: the page is there to see and to type in, and its script is still on the way. */
  const early = async (page: Page, numbers = '', held = SCRIPTS) => {
    const letGo = await hold(page, held)
    await page.goto(`/mortgage${numbers && `#${numbers}`}`, { waitUntil: 'commit' })
    await expect(page.getByTestId('income')).toBeVisible()
    // With only the page's own part missing, React is already here and listens to everything.
    if (held !== SCRIPTS) await page.waitForFunction(() => Object.keys(document).some((key) => key.startsWith('_reactListening')))
    return letGo
  }
  /** Clicks, and gives the page its frame to select what is in the box. */
  const over = async (page: Page, id: string, text: string) => {
    await page.getByTestId(id).click()
    await page.waitForTimeout(60)
    await page.keyboard.type(text)
  }

  for (const width of [320, 390]) {
    test(`the key and the notes of the big drawing go below it, ${width} wide`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await hold(page, SCRIPTS)
      await page.goto('/mortgage', { waitUntil: 'commit' })
      await expect(page.getByTestId('roof-key').first()).toBeVisible()
      expect(await page.evaluate(() => 'awake' in document.documentElement.dataset)).toBe(false)
      const { gaps, notes } = await page.getByTestId('roof').evaluate((roof) => {
        const drawing = roof.querySelector('svg')!.getBoundingClientRect()
        const notes = [...roof.querySelectorAll('[data-testid=roof-notes]')].map((n) => n.getBoundingClientRect())
        const below = [...roof.querySelectorAll('[data-testid=roof-key]')].map((k) => k.getBoundingClientRect())
        return { gaps: [...below, ...notes].map((r) => r.top - drawing.bottom), notes: notes.map((r) => r.width / drawing.width) }
      })
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(0)
      expect(notes.length).toBeGreaterThan(0)
      expect(Math.min(...notes)).toBeGreaterThan(0.9)
    })
  }

  test('a link keeps its numbers when someone goes to a section of the page meanwhile', async ({ page, request }) => {
    const letGo = await hold(page, SCRIPTS)
    await page.goto('/mortgage#income=70000', { waitUntil: 'commit' })
    // The header is there to tap while the rest is still out of sight.
    await page.getByTestId('rate-label').click()
    await expect.poll(() => new URL(page.url()).hash).toBe('#sources')
    letGo()
    // Looks at every frame. The link is back in the address as soon as the page is awake, not only 400 ms later, when the page writes its numbers there.
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[data-testid=income]')!.value === '$70,000')
    await page.reload()
    await expect(page.getByTestId('income')).toHaveValue('$70,000')
    await expectPrice(page, (await answerFor(request, { annualIncome: 70_000 })).price)
  })

  for (const [screen, width] of [['a phone', 390], ['a computer', 1280]] as const) {
    test(`a link shows the example after four seconds, and its own numbers in the end, on ${screen}`, async ({ page, request }) => {
      await page.setViewportSize({ width, height: 844 })
      const letGo = await hold(page, SCRIPTS)
      await page.goto('/mortgage#income=95000', { waitUntil: 'commit' })
      await page.waitForTimeout(3_000)
      expect(await restoring(page)).toBe(true)
      // Nothing is asked of the page meanwhile, since a question makes it catch up. Left alone, Safari's engine painted nothing at all on a phone.
      await page.waitForTimeout(3_000)
      expect(await page.evaluate(() => ({
        painted: performance.getEntriesByType('paint').some((e) => e.name === 'first-contentful-paint'), main: getComputedStyle(document.querySelector('main')!).visibility,
      }))).toEqual({ painted: true, main: 'visible' })
      await expect(page.getByTestId('income')).toHaveValue('$110,000')
      letGo()
      await expect(page.getByTestId('income')).toHaveValue('$95,000')
      await expectPrice(page, (await answerFor(request, { annualIncome: 95_000 })).price)
      expect(await page.locator('main').getAttribute('style')).toBeNull()
    })
  }

  test('someone who has scrolled down sees the example too, and stays there', async ({ page }) => {
    // Browsers also go back to where someone was when a page is loaded again. Chrome went to the top. Safari's engine
    // painted nothing at all as long as the page asked for its place before it was back in sight.
    await page.setViewportSize({ width: 390, height: 844 })
    const letGo = await hold(page, SCRIPTS)
    await page.goto('/mortgage#income=95000', { waitUntil: 'commit' })
    await page.waitForTimeout(1_500)
    await page.evaluate(() => scrollTo(0, 900))
    expect(await restoring(page)).toBe(true)
    await page.waitForTimeout(4_500)
    expect(await page.evaluate(() => ({ painted: performance.getEntriesByType('paint').some((e) => e.name === 'first-contentful-paint'), y: scrollY }))).toEqual({ painted: true, y: 900 })
    letGo()
    await expect(page.getByTestId('income')).toHaveValue('$95,000')
    // The link's own sentences can be longer. The browser then moves along, so that what someone reads stays in place.
    expect(Math.abs(await page.evaluate(() => scrollY) - 900)).toBeLessThan(150)
  })

  test('a page that has read its link is left alone after four seconds', async ({ page }) => {
    // Taken out and put back in, it would lose an open menu, or the place in a box.
    await open(page, 'income=95000')
    await page.evaluate(() => {
      const main = document.querySelector('main')!
      new MutationObserver((all) => { for (const { attributeName } of all) if (attributeName === 'style') main.dataset.touched = '' }).observe(main, { attributes: true })
    })
    await page.getByTestId('income').click()
    await page.waitForTimeout(4_500)
    expect(await page.locator('main').getAttribute('data-touched')).toBeNull()
    await expect(page.getByTestId('income')).toBeFocused()
  })

  test('numbers can be typed, and count once it is', async ({ page, request }) => {
    const letGo = await early(page)
    await over(page, 'income', '200000')
    await over(page, 'cash', '90000')
    await over(page, 'debts', '$1,2')
    letGo()
    await expectPrice(page, (await answerFor(request, { annualIncome: 200_000, cash: 90_000 })).price)
    await expect(page.getByTestId('income')).toHaveValue(/^\$?200,?000$/)
    // The last box is still in use, with half a number in it.
    await expect(page.getByTestId('debts')).toBeFocused()
    await expect(page.getByTestId('debts')).toHaveValue('$1,2')
    await page.keyboard.type('00')
    await expectPrice(page, (await answerFor(request, { annualIncome: 200_000, cash: 90_000, monthlyDebts: 1_200 })).price)
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('income')).toHaveValue('$200,000')
  })

  test('so can a place and the details', async ({ page, request }) => {
    const letGo = await early(page)
    await page.getByTestId('program').selectOption('conventional')
    await over(page, 'score', '690')
    await over(page, 'down', '15%')
    await over(page, 'place', '60614')
    letGo()
    await expect(page.getByTestId('place-option').first()).toContainText('60614, IL')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('place')).toHaveValue('60614, IL')
    await expect(page.getByTestId('program')).toHaveValue('conventional')
    await expect(page.getByTestId('down')).toHaveValue('15%')
    await expectPrice(page, (await answerFor(request, { program: 'conventional', creditScore: 690, down: { kind: 'percent', value: 15 } }, '60614')).price)
  })

  test('two menus that belong together both count, in either order', async ({ page, request }) => {
    // Each was worked out from the numbers on the page as it was before the other, so the second undid the first.
    const exempt = await answerFor(request, { program: 'va', va: 'exempt' })
    for (const order of [['va', 'program'], ['program', 'va']]) {
      const letGo = await early(page)
      for (const id of order) await page.getByTestId(id).selectOption(id === 'va' ? 'exempt' : 'va')
      letGo()
      await expectPrice(page, exempt.price)
      await expect.soft(page.getByTestId('va'), order.join(' then ')).toHaveValue('exempt')
      await expect.soft(page.getByTestId('program'), order.join(' then ')).toHaveValue('va')
      await expect.poll(() => inAddress(page).scenario).toMatchObject({ program: 'va', va: 'exempt' })
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  test('an amount typed with its commas or spaces can still grow and shrink', async ({ page, request }) => {
    // "15,0000" can't be read, so $15,000 with one more zero went back to $60,000.
    const { price } = await answerFor(request, { cash: 150_000, monthlyDebts: 125 })
    for (const missing of MISSING) for (const mark of [',', ' ']) {
      const letGo = await early(page, '', missing)
      await over(page, 'cash', `15${mark}0000`)
      await over(page, 'debts', `1${mark}250`)
      await page.keyboard.press('Backspace')
      await waken(page, letGo)
      await expect.soft(page.getByTestId('cash'), `"${mark}", without ${missing}`).toHaveValue('$150,000')
      await expect.soft(page.getByTestId('debts'), `"${mark}", without ${missing}`).toHaveValue('$125')
      await expectPrice(page, price)
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  test('a number someone left in a box stays when the next text there can’t be read', async ({ page, request }) => {
    test.slow()
    // It went back to the $60,000 that the page came with, as if the $75,000 had never been there.
    const { price } = await answerFor(request, { cash: 75_000 })
    const said = page.getByTestId('cash-problem')
    for (const missing of MISSING) for (const [next, left] of [['$1,2', true], ['$1,2', false], ['', true]] as const) {
      const what = `"${next}", ${left ? 'left' : 'still there'}, without ${missing}`
      const letGo = await early(page, '', missing)
      await over(page, 'cash', '75000')
      await page.keyboard.press('Tab')
      await over(page, 'cash', next)
      if (!next) await page.keyboard.press('Backspace')
      if (left) await page.keyboard.press('Tab')
      await waken(page, letGo)
      await expect.soft(page.getByTestId('cash'), what).toHaveValue(left ? '$75,000' : next)
      await expectPrice(page, price)
      if (!left) await page.keyboard.press('Tab')
      if (next) await expect.soft(said, what).toHaveText('Type dollars, like $75,000.')
      else await expect.soft(said, what).toHaveCount(0, NOW)
      await expect.soft(page.getByTestId('cash'), what).toHaveValue('$75,000')
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  test('a number someone left in a box stays when they are back in it as the page wakes up', async ({ page, request }) => {
    test.slow()
    // Wiped after that, it went back to what the page or the link had come with.
    const link = 'income=80000&cash=70000'
    const cases = [
      ['', 'cash', '75000', '$75,000', { cash: 75_000 }, ['Backspace'], null], ['', 'cash', '75000', '$75,000', { cash: 75_000 }, ['1', ',', '2'], 'Type dollars, like $75,000.'],
      [link, 'income', '95000', '$95,000', { annualIncome: 95_000, cash: 70_000 }, ['Backspace'], null],
      ['', 'down', '15%', '15%', { down: { kind: 'percent', value: 15 } }, ['x'], 'Type a percent, like 10%, or dollars, like $40,000.'],
    ] as const
    for (const missing of MISSING) for (const [link, id, first, whole, buyer, then, said] of cases) {
      const what = `${id}, then ${then}, without ${missing}`
      const letGo = await early(page, link, missing)
      await over(page, id, first)
      await page.keyboard.press('Tab')
      await over(page, id, '')
      await waken(page, letGo)
      await expect.soft(page.getByTestId(id), what).toHaveValue(whole)
      for (const key of then) await page.keyboard.press(key)
      await page.keyboard.press('Tab')
      await expect.soft(page.getByTestId(id), what).toHaveValue(whole)
      const problem = page.getByTestId(`${id}-problem`)
      if (said) await expect.soft(problem, what).toHaveText(said)
      else await expect.soft(problem, what).toHaveCount(0, NOW)
      await expectPrice(page, (await answerFor(request, buyer)).price)
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  test('back in a box, the caret stays where someone puts it as the page wakes up', async ({ page }) => {
    for (const missing of MISSING) {
      const letGo = await early(page, '', missing)
      await over(page, 'cash', '75000')
      await page.keyboard.press('Tab')
      await over(page, 'cash', '')
      await page.keyboard.press('ArrowRight')
      await waken(page, letGo)
      await page.keyboard.type('0')
      await expect.soft(page.getByTestId('cash'), `without ${missing}`).toHaveValue('$750,000')
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  test('what a link had wrong can be read however often someone was in a box', async ({ page }) => {
    // The second number they typed there ended the message before anyone could see it.
    for (const left of [true, false]) {
      const letGo = await early(page, 'income=80000&cash=70000&loan=balloon')
      for (const text of ['75000', '85000']) {
        await over(page, 'cash', text)
        if (left || text === '75000') await page.keyboard.press('Tab')
      }
      await waken(page, letGo)
      await expect.soft(page.getByTestId('cash')).toHaveValue('$85,000')
      await expect(page.getByTestId('note')).toHaveText(/^This link’s loan type can’t be read, so the page uses its own\./)
      // One typed from here on does end it.
      await type(page, 'income', '90000')
      await expect(page.getByTestId('note')).toHaveCount(0, NOW)
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  test('a chart moved by key before the page is ready doesn’t keep that message for good', async ({ page }) => {
    // What happens in a box early is left for the box to take over. A slider took nothing over, so the message then stayed whatever was typed.
    for (const slider of ['roof-income', 'roof-cash', 'bill-year']) {
      const letGo = await early(page, 'income=80000&cash=70000&loan=balloon')
      await page.getByTestId(slider).focus()
      await page.keyboard.press('ArrowDown')
      await waken(page, letGo)
      await expect(page.getByTestId('note'), slider).toHaveText(/^This link’s loan type can’t be read, so the page uses its own\./)
      await type(page, 'income', '90000')
      await expect(page.getByTestId('note'), slider).toHaveCount(0, NOW)
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  test('what a link had wrong can be read next to where they went, and leaves out what was typed', async ({ page }) => {
    // "Moved to 78704" took its place after a seventh of a second. And the page didn't use its own income, but the one just typed.
    const letGo = await early(page, 'income=abc&loan=balloon&cash=50000')
    await over(page, 'income', '90000')
    await over(page, 'place', '78704')
    await page.keyboard.press('Tab')
    await waken(page, letGo)
    await expect(page.getByTestId('place')).toHaveValue('78704, TX')
    const notes = page.getByTestId('note')
    await expect(notes).toHaveText([/^This link’s loan type can’t be read, so the page uses its own\./, /^Moved to 78704, TX/])
    await expect(page.getByTestId('income')).toHaveValue('$90,000')
    await type(page, 'cash', '60000')
    await expect(notes).toHaveCount(0, NOW)
  })

  test('a number that is only half typed by then keeps all of its digits', async ({ page }) => {
    test.slow()
    // The page selected what was there when it woke up, so the next digit replaced it: 185000 became $85,000.
    // With only its own part still missing, React is already listening. It repeats the focus from then once the page is ready.
    const boxes = [['income', '18', '5000', '$185,000'], ['down', '$4', '0000', '$40,000'], ['score', '6', '90', '690'], ['place', 'aus', 'tin tx', 'Austin, TX']]
    for (const missing of MISSING) for (const [id, first, rest, whole] of boxes) {
      const letGo = await early(page, '', missing)
      await over(page, id, first)
      await waken(page, letGo)
      await page.keyboard.type(rest)
      await page.keyboard.press('Tab')
      await expect.soft(page.getByTestId(id), `${id}, without ${missing}`).toHaveValue(whole)
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  /** With all of the page's script missing, and with only its own part, when React is already listening and repeats the focus later. */
  const MISSING = [SCRIPTS]
  test.beforeAll(async ({ request }) => {
    // The page's own file has another name after every build, so it is found by a box that only it has.
    const files = new Set((await (await request.get('/mortgage')).text()).match(/\/_next\/static\/chunks\/[^"\\]+\.js/g))
    const own: string[] = []
    for (const file of files) if ((await (await request.get(file)).text()).includes('note-action')) own.push(file)
    expect(own).toHaveLength(1)
    MISSING[1] = `**${own[0]}`
  })
  const waken = async (page: Page, letGo: () => void) => { letGo(); await expect(page.locator('html[data-awake]')).toHaveCount(1); await page.waitForTimeout(300) }

  test('typing right after the click replaces what is in the box', async ({ page }) => {
    // No frame in between: on a slow computer the first key can come before the page gets to select anything.
    for (const missing of MISSING) for (const [id, whole] of [['income', '$95,000'], ['place', '95000']] as const) {
      const letGo = await early(page, '', missing)
      await page.getByTestId(id).click()
      await page.keyboard.type('95000')
      await waken(page, letGo)
      await expect.soft(page.getByTestId(id), `${id}, without ${missing}`).toHaveValue(whole)
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  test('a number changed in one spot reads as it does later on', async ({ page }) => {
    test.slow()
    // Its commas had not moved yet, so $60,0000 was refused.
    const edits: [keys: string[], whole: string][] = [[['ArrowRight', '0'], '$600,000'], [['ArrowRight', 'Backspace'], '$6,000'], [['ArrowLeft', 'ArrowRight', '1'], '$160,000']]
    for (const missing of MISSING) for (const [keys, whole] of edits) for (const left of [true, false]) {
      const letGo = await early(page, '', missing)
      await over(page, 'cash', '')
      for (const key of keys) await page.keyboard.press(key)
      if (left) await page.keyboard.press('Tab')
      await waken(page, letGo)
      await expect.soft(page.getByTestId('cash'), `${keys}, ${left ? 'left' : 'still there'}, without ${missing}`).toHaveValue(whole)
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  test('the caret and what is selected stay where they are when the page wakes up', async ({ page }) => {
    for (const missing of MISSING) {
      // Typed, left, and back in it to type something else.
      let letGo = await early(page, '', missing)
      await over(page, 'cash', '95000')
      await page.keyboard.press('Tab')
      await over(page, 'cash', '')
      await waken(page, letGo)
      await page.keyboard.type('88000')
      await expect.soft(page.getByTestId('cash'), `selected, without ${missing}`).toHaveValue('$88,000')
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      // At the end of a number that nobody has changed yet.
      letGo = await early(page, '', missing)
      await over(page, 'cash', '')
      await page.keyboard.press('ArrowRight')
      await waken(page, letGo)
      await page.keyboard.type('0')
      await expect.soft(page.getByTestId('cash'), `at the end, without ${missing}`).toHaveValue('$600,000')
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  test('what was typed counts for more than a link that could not be read yet', async ({ page, request }) => {
    test.slow()
    // After four seconds the example shows. Whatever someone typed over it was gone once the link was read.
    let letGo = await early(page, 'income=80000&cash=75000&place=tulsa-ok')
    await over(page, 'income', '95000')
    await over(page, 'place', '78704')
    await page.keyboard.press('Tab')
    await waken(page, letGo)
    await expect(page.getByTestId('place')).toHaveValue('78704, TX')
    await expect(page.getByTestId('income')).toHaveValue('$95,000')
    await expect(page.getByTestId('cash')).toHaveValue('$75,000')
    await expectPrice(page, (await answerFor(request, { annualIncome: 95_000, cash: 75_000 }, '78704')).price)
    await page.goto('about:blank')
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    // Emptied, and nothing typed yet: the link's number would come back under the hand that types.
    letGo = await early(page, 'income=80000&cash=75000&down=10%25')
    await over(page, 'income', '')
    await page.keyboard.press('Backspace')
    await waken(page, letGo)
    await expect(page.getByTestId('income')).toHaveValue('')
    await expectPrice(page, (await answerFor(request, { annualIncome: 80_000, cash: 75_000, down: { kind: 'percent', value: 10 } })).price)
    await page.keyboard.type('95000')
    await expect(page.getByTestId('income')).toHaveValue('$95,000')
    await page.keyboard.press('Tab')
    await expectPrice(page, (await answerFor(request, { annualIncome: 95_000, cash: 75_000, down: { kind: 'percent', value: 10 } })).price)
    await page.goto('about:blank')
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    // With nothing found for the place they typed, it is the one in the link.
    letGo = await early(page, 'income=80000&cash=75000&place=tulsa-ok')
    await over(page, 'place', 'qqqqqq')
    await page.keyboard.press('Tab')
    await waken(page, letGo)
    await expect(page.getByTestId('note')).toContainText('No match for “qqqqqq”.')
    await expect(page.getByTestId('place')).toHaveValue('Tulsa, OK')
    await expectPrice(page, (await answerFor(request, { annualIncome: 80_000, cash: 75_000 }, 'tulsa-ok')).price)
  })

  test('a page that someone is typing in stays in sight while its link and the place in it arrive', async ({ page, request }) => {
    const letGo = await early(page, 'income=80000&place=tulsa-ok')
    const arrive = await hold(page, '**/api/places/tulsa-ok')
    await over(page, 'cash', '7500')
    await page.evaluate(() => {
      const hidden: string[] = []
      Object.assign(window, { hidden })
      new MutationObserver(() => { if ('restoring' in document.documentElement.dataset) hidden.push('again') }).observe(document.documentElement, { attributes: true })
    })
    await waken(page, letGo)
    await expect(page.getByTestId('cash')).toBeFocused()
    await page.keyboard.type('0')
    arrive()
    await expect(page.getByTestId('place')).toHaveValue('Tulsa, OK')
    await expect(page.getByTestId('cash')).toBeFocused()
    await expectPrice(page, (await answerFor(request, { annualIncome: 80_000, cash: 75_000 }, 'tulsa-ok')).price)
    expect(await page.evaluate(() => (window as unknown as { hidden: string[] }).hidden)).toEqual([])
  })

  test('a number wiped or spoiled later goes back to the one in the link', async ({ page, request }) => {
    // It went back to the example's, and the link's own was gone from the address too.
    const LINK = 'income=70000&cash=33000'
    const { price } = await answerFor(request, { annualIncome: 70_000, cash: 33_000 })
    for (const [text, then] of [['95000', ['ControlOrMeta+a', 'Backspace']], ['95000.5.5', []], ['70000', ['Backspace', '.', '.']]] as const) {
      const letGo = await early(page, LINK)
      await over(page, 'income', text)
      await waken(page, letGo)
      for (const key of then) await page.keyboard.press(key)
      await page.keyboard.press('Tab')
      await expect.soft(page.getByTestId('income'), text).toHaveValue('$70,000')
      await expectPrice(page, price)
      await page.waitForTimeout(500)
      expect.soft(inAddress(page).scenario, text).toMatchObject({ annualIncome: 70_000, cash: 33_000 })
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  test('the example’s own number counts too, when someone types it over a link', async ({ page, request }) => {
    const letGo = await early(page, 'income=70000&cash=33000&loan=balloon')
    await over(page, 'income', '110000')
    await waken(page, letGo)
    await expect(page.getByTestId('income')).toHaveValue('$110,000')
    await expectPrice(page, (await answerFor(request, { cash: 33_000 })).price)
    // And typing early doesn't hide what the link had wrong.
    await expect(page.getByTestId('note')).toContainText('This link’s loan type can’t be read')
  })

  test('a later link replaces what was typed', async ({ page, request }) => {
    // The box went on showing what was typed, while the page worked with the link's number.
    const letGo = await early(page)
    await over(page, 'income', '95000')
    await waken(page, letGo)
    await expect(page.getByTestId('income')).toBeFocused()
    await page.evaluate(() => { location.hash = 'income=70000&cash=33000' })
    await expect(page.getByTestId('income')).toHaveValue('$70,000')
    await expectPrice(page, (await answerFor(request, { annualIncome: 70_000, cash: 33_000 })).price)
  })

  test('the box someone is in stays selected when a link puts another number in it', async ({ page, request }) => {
    for (const missing of MISSING) for (const held of [false, true]) {
      const letGo = await early(page, 'income=70000&cash=33000', missing)
      const wake = () => waken(page, letGo)
      if (held) await press(page, 'income', { meanwhile: wake })
      else { await over(page, 'income', ''); await wake() }
      await expect.soft(page.getByTestId('income')).toHaveValue('$70,000')
      await page.keyboard.type('95000')
      await expect.soft(page.getByTestId('income'), `${held ? 'held' : 'clicked'}, without ${missing}`).toHaveValue('$95,000')
      await expectPrice(page, (await answerFor(request, { annualIncome: 95_000, cash: 33_000 })).price)
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  test('Enter goes to a place, as it does later on', async ({ page, request }) => {
    // The box kept saying "78704" while every number was for Tulsa.
    for (const missing of MISSING) {
      const letGo = await early(page, 'income=95000&place=tulsa-ok', missing)
      await over(page, 'place', '78704')
      await page.keyboard.press('Enter')
      await waken(page, letGo)
      await expect.soft(page.getByTestId('place'), `without ${missing}`).toHaveValue('78704, TX')
      await expectPrice(page, (await answerFor(request, { annualIncome: 95_000 }, '78704')).price)
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  test('a click the way a hand makes it selects what is in the box, also when the page wakes up under it', async ({ page }) => {
    for (const during of [false, true]) {
      const letGo = await early(page)
      const wake = () => waken(page, letGo)
      await press(page, 'income', { meanwhile: during ? wake : undefined })
      await page.keyboard.type('95000')
      if (!during) await wake()
      await expect.soft(page.getByTestId('income'), during ? 'waking up during the click' : 'waking up later').toHaveValue(/^\$?95,?000$/)
      await page.goto('about:blank')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  test('what was typed and left reads as it does later on', async ({ page, request }) => {
    const letGo = await early(page)
    await over(page, 'income', '1.2m')
    await over(page, 'cash', '12,5')
    await over(page, 'debts', '300')
    await page.getByTestId('hoa').click()
    letGo()
    await expect(page.getByTestId('income')).toHaveValue('$1,200,000')
    await expect(page.getByTestId('cash')).toHaveValue('$60,000')
    await expect(page.getByTestId('cash-problem')).toContainText('Type dollars, like $60,000.')
    await expect(page.getByTestId('debts')).toHaveValue('$300')
    await expect(page.getByTestId('hoa')).toBeFocused()
    await expectPrice(page, (await answerFor(request, { annualIncome: 1_200_000, monthlyDebts: 300 })).price)
  })

  test('a place that was typed and left is gone to, as it is later on', async ({ page, request }) => {
    // The box kept saying "78704" while every number was for the whole country.
    const letGo = await early(page)
    await over(page, 'place', '78704')
    await over(page, 'income', '95000')
    letGo()
    await expect(page.getByTestId('place')).toHaveValue('78704, TX')
    await expect(page.getByTestId('note')).toContainText('Moved to 78704, TX')
    await expectPrice(page, (await answerFor(request, { annualIncome: 95_000 }, '78704')).price)
    // The other box is still in use.
    await expect(page.getByTestId('income')).toBeFocused()
    await page.getByTestId('note-action').click()
    await expect(page.getByTestId('place')).toHaveValue('the United States')
    await expectPrice(page, (await answerFor(request, { annualIncome: 95_000 })).price)
  })

  for (const [what, text, note] of [['is unknown', 'qqqqqq', 'No match for “qqqqqq”.'], ['was wiped', 'x', null]] as const) {
    test(`a place that ${what} leaves the box as it was`, async ({ page, request }) => {
      const letGo = await early(page)
      await over(page, 'place', text)
      if (!note) await page.keyboard.press('Backspace')
      await over(page, 'income', '95000')
      letGo()
      await expect(page.getByTestId('place')).toHaveValue('the United States')
      if (note) await expect(page.getByTestId('note')).toContainText(note)
      await expect(page.getByTestId('place-list')).toHaveCount(0)
      await expectPrice(page, (await answerFor(request, { annualIncome: 95_000 })).price)
    })
  }
})

test.describe('living in Florida', () => {
  for (const width of [390, 1280]) {
    test(`is asked right where its tax is explained, ${width} wide`, async ({ page, request }) => {
      await page.setViewportSize({ width, height: 900 })
      await open(page, 'place=miami-dade-county-fl')
      const question = page.getByLabel('Living in Florida by December 31, 2026?')
      await expect(question).toBeVisible()
      await expect(question).toHaveValue('no')
      expect(await question.locator('option').allTextContents()).toEqual(['No', 'Yes'])
      const [asked, note] = [(await question.boundingBox())!, (await page.getByTestId('area-notes').boundingBox())!]
      expect(Math.abs(note.y - asked.y - asked.height)).toBeLessThan(60)
      const [newcomer, resident] = [await answerFor(request, {}, 'miami-dade-county-fl'), await answerFor(request, { floridaResident: true }, 'miami-dade-county-fl')]
      expect(resident.price).toBeGreaterThan(newcomer.price + 5_000)
      await expectPrice(page, newcomer.price)
      await page.getByTestId('florida').selectOption('yes')
      await expectPrice(page, resident.price)
      await expect(page.getByTestId('area-notes')).toContainText('This assumes the $250,000 homestead exemption')
      await expect.poll(() => new URL(page.url()).hash).toBe('#florida=yes&place=miami-dade-county-fl')
      // Somewhere else the question is gone, and the answer changes nothing.
      await type(page, 'place', 'travis county, tx')
      await page.keyboard.press('Enter')
      await expect(page.getByTestId('place')).toHaveValue('Travis County, TX')
      await expect(page.getByTestId('florida')).toHaveCount(0)
      await expectPrice(page, (await answerFor(request, {}, 'travis-county-tx')).price)
    })
  }

  test('is not asked when the tax is the buyer’s own', async ({ page }) => {
    await open(page, 'place=miami-dade-county-fl&tax=1.1')
    await expect(page.getByTestId('florida')).toHaveCount(0)
    await page.getByRole('button', { name: 'Yours. Use the estimate' }).click()
    await expect(page.getByTestId('florida')).toBeVisible()
  })
})

test('every estimate says whose it is', async ({ page, request }) => {
  await open(page)
  const noteOf = (id: string) => page.getByTestId(id).locator('xpath=ancestor::*[contains(@class, "cell")]')
  await expect(noteOf('tax')).toContainText('US average')
  await expect(noteOf('insurance')).toContainText('US average')
  // One ZIP code with a tax rate of its own, one that borrows its county's, a city, a county and a state. In Manhattan the rate is only a minimum.
  for (const id of ['60657', '78704', 'austin-tx', 'travis-county-tx', 'tx', 'manhattan-ny', '10021']) {
    const { area } = await (await request.get(`/api/places/${id}`)).json() as { area: Area }
    await open(page, `place=${id}`)
    await expect(noteOf('tax'), id).toContainText(`Estimate for ${area.taxFrom ?? area.label}`)
    await expect(noteOf('insurance'), id).toContainText(`Estimate for ${area.county ?? area.label}`)
    await expect(page.getByText(': at least this'), id).toHaveCount(area.taxOver ? 1 : 0)
  }
  // A tax someone types is theirs, and nothing about it is a minimum.
  const notes = page.getByTestId('area-notes')
  await expect(notes).toContainText('at least 0.92%')
  await type(page, 'tax', '1.2')
  await expect(noteOf('tax')).toContainText('Yours. Use the estimate')
  await expect(notes).not.toContainText('at least')
  await noteOf('tax').getByRole('button').click()
  await expect(noteOf('tax')).toContainText('Estimate for New York County: at least this')
  await expect(notes).toContainText('at least 0.92%')
})
