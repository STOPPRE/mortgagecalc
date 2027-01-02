import type { Page } from '@playwright/test'
import { usd } from '@/engine'
import { fromHash } from '@/lib/link'
import { answerFor, copiedText, dragBy, expect, expectPrice, mapBox, NOW, numberIn, open, ownClipboard, shownPrice, test, type } from './support/test'

const numbersInAddress = (url: string) => fromHash(new URL(url).hash)

test.describe('the answer', () => {
  test('follows what is typed', async ({ page, request }) => {
    await open(page)
    await expectPrice(page, (await answerFor(request)).price)
    await type(page, 'income', '140k')
    await expectPrice(page, (await answerFor(request, { annualIncome: 140_000 })).price)
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('income')).toHaveValue('$140,000')
    await type(page, 'debts', '1250.50')
    await type(page, 'cash', '95,000')
    await page.keyboard.press('Tab')
    await expectPrice(page, (await answerFor(request, { annualIncome: 140_000, monthlyDebts: 1_250.5, cash: 95_000 })).price)
    await expect(page.getByTestId('debts')).toHaveValue('$1,250.5')
  })

  test('explains a number it can’t use, and keeps the last good one', async ({ page }) => {
    await open(page)
    const before = await shownPrice(page)
    await page.getByTestId('income').fill('$99,999,999,999')
    await expect(page.getByTestId('income-problem')).toBeVisible()
    await expect(page.getByTestId('income')).toHaveAttribute('aria-invalid', 'true')
    await expectPrice(page, before)
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('income')).toHaveValue('$110,000')
    // The number it can't use is gone, and what was wrong with it stays for a while.
    await expect(page.getByTestId('income-problem')).toBeVisible()
    await expect(page.getByTestId('income-problem')).toHaveCount(0)
    // Letters never get into a dollar box.
    await type(page, 'income', 'abc')
    await expect(page.getByTestId('income')).toHaveValue('')
    await expectPrice(page, before)
    await type(page, 'score', '9000')
    await expect(page.getByTestId('score-problem')).toContainText('850')
    await expectPrice(page, before)
  })

  test('never pulls someone back to a box they have left', async ({ page }) => {
    await open(page)
    // All within one frame, the way it happens on a computer that is falling behind.
    await page.evaluate(() => { for (const id of ['income', 'score', 'debts', 'place']) document.querySelector<HTMLElement>(`[data-testid=${id}]`)!.focus() })
    await page.waitForTimeout(150)
    await expect(page.getByTestId('place')).toBeFocused()
  })

  test('replaces everything in a box, however soon someone types', async ({ page, request }) => {
    await open(page)
    // A computer so busy that the next frame never comes.
    await page.evaluate(() => { window.requestAnimationFrame = () => 0 })
    await page.getByTestId('place').click()
    await page.keyboard.type('travis')
    await expect(page.getByTestId('place')).toHaveValue('travis')
    await page.keyboard.press('Escape')
    await page.getByTestId('income').click()
    await page.keyboard.type('95000')
    await expectPrice(page, (await answerFor(request, { annualIncome: 95_000 })).price)
  })

  test('says what it would take when no loan works, and lists no change that adds nothing', async ({ page }) => {
    await open(page, 'income=0')
    await expect(page.getByTestId('price')).toHaveText('$0')
    await expect(page.getByTestId('reason')).toHaveText('No income to support a loan')
    await expect(page.getByText(/A \$100,000 home here would take \$[\d,]+ a year, or \$[\d,]+ saved to pay for it in cash\./)).toBeVisible()
    await expect(page.getByText('What would raise it')).toHaveCount(0)
    await type(page, 'income', '90000')
    await expect(page.getByText('What would raise it')).toBeVisible()
  })

  test('uses your own rate, taxes and insurance, and goes back to the estimates', async ({ page, request }) => {
    await open(page, 'place=fips-48453')
    const before = await shownPrice(page)
    await type(page, 'rate', '5.5')
    await type(page, 'tax', '2.1%')
    await type(page, 'insurance', '$4,200')
    await page.keyboard.press('Tab')
    await expectPrice(page, (await answerFor(request, { ratePercent: 5.5, propertyTaxPercent: 2.1, insurancePerYear: 4_200 }, 'fips-48453')).price)
    for (let left = 3; left > 0; left--) await page.getByRole('button', { name: 'Yours. Use the estimate' }).first().click()
    await expectPrice(page, before)
  })

  test('knows every setting in the details', async ({ page, request }) => {
    await open(page)
    await page.getByTestId('first').selectOption('yes')
    await page.getByTestId('va').selectOption('later')
    await page.getByTestId('reserve').selectOption('2')
    await page.getByTestId('limit').selectOption('43')
    await page.getByTestId('term').selectOption('15')
    await page.getByTestId('home').selectOption('condo')
    await type(page, 'score', '690')
    await type(page, 'hoa', '310')
    await page.keyboard.press('Tab')
    const change = { firstTimeBuyer: true, va: 'later', reserveMonths: 2, debtLimitPercent: 43, termYears: 15, homeType: 'condo', creditScore: 690, hoaPerMonth: 310 } as const
    await expectPrice(page, (await answerFor(request, change)).price)
    await type(page, 'down', '20%')
    await page.keyboard.press('Tab')
    await expectPrice(page, (await answerFor(request, { ...change, down: { kind: 'percent', value: 20 } })).price)
    await expect.poll(() => numbersInAddress(page.url()).scenario).toMatchObject({ ...change, down: { kind: 'percent', value: 20 } })
  })
})

test.describe('places', () => {
  test('are found as you type and picked with the keyboard', async ({ page, request }) => {
    await open(page)
    const box = page.getByTestId('place')
    await type(page, 'place', 'franklin county, oh')
    await expect(page.getByTestId('place-option').first()).toContainText('Franklin County, OH')
    await page.keyboard.press('Enter')
    await expect(box).toHaveValue('Franklin County, OH')
    await expectPrice(page, (await answerFor(request, {}, 'franklin-county-oh')).price)
    await expect(page).toHaveURL(/#place=franklin-county-oh$/)
  })

  test('can be a ZIP code, a click, or a change of mind', async ({ page }) => {
    await open(page)
    const box = page.getByTestId('place')
    await type(page, 'place', '78704')
    // Until this list is here, the one for less of the text stays up, and a click takes what it shows.
    await expect(page.getByTestId('place-option').first()).toContainText('78704, TX')
    await page.getByTestId('place-option').first().click()
    await expect(box).toHaveValue('78704, TX')
    await expect(page.getByTestId('area-notes')).toBeVisible()
    await type(page, 'place', 'zzzzqx')
    await expect(page.getByText('No match for “zzzzqx”. Small towns are not all listed, so try the ZIP code or the county.').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(box).toHaveValue('78704, TX')
  })

  test('can be picked on the map, and taken back', async ({ page }) => {
    await open(page)
    const before = await shownPrice(page)
    const at = await mapBox(page)
    // Somewhere around Chicago, where there are plenty of lights.
    await page.mouse.move(at.x + at.width * 0.64, at.y + at.height * 0.37)
    const name = await page.getByTestId('night-map').locator('strong').innerText()
    await page.mouse.down()
    await page.mouse.up()
    await expect(page.getByTestId('place')).toHaveValue(name)
    await expect(page.getByTestId('note')).toContainText(`Moved to ${name}`)
    expect(await shownPrice(page)).not.toBe(before)
    await page.getByTestId('note-action').click()
    await expect(page.getByTestId('place')).toHaveValue('the United States')
    await expectPrice(page, before)
  })
})

test.describe('the roof', () => {
  test('moves with the house, and the price with it', async ({ page, request }) => {
    await open(page)
    await dragBy(page, 'pin', 70, -45)
    const [income, cash] = [await numberIn(page, 'income'), await numberIn(page, 'cash')]
    expect(income).toBeGreaterThan(110_000)
    expect(cash).toBeGreaterThan(60_000)
    await expectPrice(page, (await answerFor(request, { annualIncome: income, cash })).price)
    await dragBy(page, 'knob-income', -60, 0)
    expect(await numberIn(page, 'income')).toBeLessThan(income)
    expect(await numberIn(page, 'cash')).toBe(cash)
    await dragBy(page, 'knob-cash', 0, 40)
    expect(await numberIn(page, 'cash')).toBeLessThan(cash)
  })

  test('works with the keyboard alone', async ({ page, request }) => {
    await open(page)
    const income = page.getByTestId('roof-income')
    await income.focus()
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
    await page.keyboard.press('PageUp')
    await page.getByTestId('roof-cash').focus()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByTestId('income')).toHaveValue('$123,000')
    await expect(page.getByTestId('cash')).toHaveValue('$59,000')
    const { price } = await answerFor(request, { annualIncome: 123_000, cash: 59_000 })
    await expectPrice(page, price)
    await expect(income).toHaveAttribute('aria-valuetext', new RegExp(`\\$123,000\\. Price \\${usd(price)}\\. .+ decides\\.`))
  })

  test('has its prices in a table too', async ({ page }) => {
    await open(page)
    const table = page.getByTestId('roof-table')
    await table.getByText('Prices as a table').click()
    await expect(table.getByRole('table')).toBeVisible()
    expect(await table.getByRole('row').count()).toBeGreaterThan(4)
  })
})

test.describe('suggestions', () => {
  test('give the gain they promise, and can be undone', async ({ page }) => {
    await open(page)
    const before = await shownPrice(page)
    await page.getByTestId('more-moves').click()
    const moves = page.locator('[data-testid^=move-]').filter({ has: page.getByRole('button') })
    const texts = await moves.allInnerTexts()
    expect(texts.length).toBeGreaterThan(4)
    for (const [i, text] of texts.entries()) {
      const gain = Number(/\+\$([\d,]+)/.exec(text)?.[1].replaceAll(',', '') ?? 0)
      await moves.nth(i).getByRole('button').click()
      await expect(page.getByTestId('price'), text).toHaveText(usd(before + gain))
      await page.getByTestId('note-action').click()
      await expectPrice(page, before)
      await expect.poll(() => moves.allInnerTexts()).toEqual(texts)
    }
  })

  test('say what would make a home fit, and then it does', async ({ page, request }) => {
    await open(page, 'place=fips-48453')
    await type(page, 'home-price', '425000')
    const verdict = page.getByTestId('home-verdict')
    await expect(verdict).toContainText('Not yet.')
    const { needs } = (await answerFor(request, {}, 'fips-48453')).home(425_000)!
    await expect(page.getByTestId('way-income')).toContainText(`Earn ${usd(Math.ceil(needs.annualIncome!))} a year`)
    for (const way of ['income', 'cash']) {
      await page.getByTestId(`way-${way}`).getByRole('button').click()
      await expect(verdict).toContainText('Yes, it fits.')
      await page.getByTestId('note-action').click()
      await expect(verdict).toContainText('Not yet.')
    }
  })

  test('let you choose a loan, and go back to the best one', async ({ page, request }) => {
    await open(page)
    const { price, offers } = await answerFor(request)
    const conventional = offers.find((o) => o.program === 'conventional')!
    await page.getByTestId('loan-conventional').getByRole('button').click()
    await expectPrice(page, conventional.price)
    await expect(page.getByTestId('program')).toHaveValue('conventional')
    await page.getByTestId('best-loan').click()
    await expectPrice(page, price)
  })
})

test.describe('the bill', () => {
  test('shows any year, and what paying extra saves', async ({ page }) => {
    await open(page)
    const ledger = page.getByTestId('bill-ledger')
    await expect(ledger).toContainText('Year 1')
    await page.getByTestId('bill-year').focus()
    // Coming this close brings in the map above, which is taller than the room kept for it. A drag in that moment misses the knob.
    await expect(page.getByTestId('map-title')).toBeVisible()
    await page.getByTestId('knob-year').scrollIntoViewIfNeeded()
    await page.keyboard.press('End')
    await expect(ledger).toContainText('Year 30')
    await dragBy(page, 'knob-year', -200, 0)
    await expect(ledger).not.toContainText('Year 30')
    await expect(page.getByTestId('bill-saved')).toHaveCount(0)
    await type(page, 'extra', '300')
    await expect(page.getByTestId('bill-saved')).toContainText('$')
    await page.getByTestId('bill-table').getByText('Every year').click()
    await expect(page.getByTestId('bill-table').getByRole('row')).toHaveCount(31)
  })
})

test.describe('the link', () => {
  const numbers = 'income=185000&debts=900&cash=140000&score=705&limit=43&reserve=3&first=yes&home=condo&term=20&hoa=350&place=denver-co&price=520000&extra=200&rise=2.5'

  test('brings every number back', async ({ page, request }) => {
    await open(page, numbers)
    const saved = fromHash(numbers)
    await expectPrice(page, (await answerFor(request, saved.scenario, 'denver-co')).price)
    await expect(page.getByTestId('place')).toHaveValue('Denver, CO')
    await expect(page.getByTestId('home-price')).toHaveValue('$520,000')
    await expect(page.getByTestId('extra')).toHaveValue('$200')
    await expect(page.getByTestId('rise')).toHaveValue('2.5%')
    await type(page, 'debts', '0')
    await expect.poll(() => numbersInAddress(page.url())).toEqual({ ...saved, scenario: { ...saved.scenario, monthlyDebts: 0 } })
  })

  const copied = (page: Page) => page.getByText('Copied. Anyone you send it to will see these numbers.')

  test('is copied with the numbers on screen, and opens the same for someone else', async ({ page, context }) => {
    await ownClipboard(page)
    await open(page, 'place=austin-tx')
    await type(page, 'income', '162000')
    await page.getByTestId('copy-link').click()
    await expect(copied(page)).toBeVisible()
    const link = await copiedText(page)
    const other = await context.newPage()
    await other.goto(link)
    await expect(other.getByTestId('income')).toHaveValue('$162,000')
    await expectPrice(other, await shownPrice(page))
  })

  for (const hash of ['', 'place=austin-tx']) test.describe(hash ? 'after its own place didn’t load' : 'on a page like any other', () => {
    test.use({ expected: hash ? [/Failed to load resource/] : [] })

    test('is copied with the place that is still on its way', async ({ page, request }) => {
      await ownClipboard(page)
      await page.route('**/api/places/austin-tx', (route) => route.abort())
      await open(page, hash)
      if (hash) await expect(page.getByTestId('note')).toContainText('didn’t load')
      let letGo = () => {}
      const gate = new Promise<void>((done) => { letGo = done })
      await page.route('**/api/places/33139', async (route) => { await gate; await route.continue() })
      await type(page, 'place', '33139')
      await expect(page.getByTestId('place-option').first()).toContainText('33139, FL')
      // It copied the link right away, without the place, and said that anyone would see these numbers.
      await page.getByTestId('copy-link').click()
      await page.waitForTimeout(400)
      await expect(copied(page)).toHaveCount(0, NOW)
      letGo()
      await expect(copied(page)).toBeVisible()
      await expect(page.getByTestId('place')).toHaveValue('33139, FL')
      expect(new URL(await copiedText(page)).hash).toBe('#place=33139')
      await expectPrice(page, (await answerFor(request, {}, '33139')).price)
      // Numbers typed from here on aren't in it.
      await type(page, 'debts', '700')
      await expect(copied(page)).toHaveCount(0, NOW)
    })
  })

  test('is copied by two presses while a place loads, as by one', async ({ page }) => {
    // Safari drops the first copy when the second begins. The page took that for a browser that blocks copying.
    await ownClipboard(page)
    let letGo = () => {}
    const gate = new Promise<void>((done) => { letGo = done })
    await page.route('**/api/places/33139', async (route) => { await gate; await route.continue() })
    await open(page)
    await type(page, 'place', '33139')
    await expect(page.getByTestId('place-option').first()).toContainText('33139, FL')
    await page.getByTestId('copy-link').click()
    await page.waitForTimeout(700)
    await page.getByTestId('copy-link').click()
    await page.waitForTimeout(300)
    await expect(page.getByText('This browser blocked copying')).toHaveCount(0, NOW)
    letGo()
    await expect(copied(page)).toBeVisible()
    expect(new URL(await copiedText(page)).hash).toBe('#place=33139')
  })

  test('is in the address by the time the page says that it can’t be copied', async ({ page }) => {
    await page.addInitScript(() => {
      const no = async () => { throw new DOMException('Not allowed.', 'NotAllowedError') }
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: no, write: no, readText: no } })
    })
    let letGo = () => {}
    const gate = new Promise<void>((done) => { letGo = done })
    await page.route('**/api/places/33139', async (route) => { await gate; await route.continue() })
    await open(page)
    await type(page, 'place', '33139')
    await expect(page.getByTestId('place-option').first()).toContainText('33139, FL')
    await page.getByTestId('copy-link').click()
    await page.waitForTimeout(400)
    const blocked = page.getByText('This browser blocked copying. The address bar has the same link.')
    await expect(blocked).toHaveCount(0, NOW)
    letGo()
    await expect(blocked).toBeVisible()
    expect(new URL(page.url()).hash).toBe('#place=33139')
  })

  test.describe('whose own place didn’t load', () => {
    test.use({ expected: [/Failed to load resource/] })

    test('is copied with that place, and the page says so', async ({ page }) => {
      // "Anyone you send it to will see these numbers" was wrong: they'd see that place, and these are US averages.
      await ownClipboard(page)
      await page.route('**/api/places/austin-tx', (route) => route.abort())
      await open(page, 'income=150000&place=austin-tx')
      await expect(page.getByTestId('note')).toContainText('didn’t load')
      await page.getByTestId('copy-link').click()
      await expect(page.getByText('Copied. It opens with the link’s own place, which hasn’t loaded here.')).toBeVisible()
      await expect(copied(page)).toHaveCount(0, NOW)
      expect(new URL(await copiedText(page)).hash).toBe('#income=150000&place=austin-tx')
    })
  })

  test('survives a jump to the sources', async ({ page }) => {
    await open(page, 'income=150000')
    await page.getByTestId('rate-label').click()
    await expect(page.locator('#sources')).toBeInViewport()
    expect(new URL(page.url()).hash).toBe('#income=150000')
  })

  /** Stops the page on its way down, as Safari does by itself when the page gets longer meanwhile. With `turned`, someone turns the mouse wheel then. */
  const stopOnTheWay = (page: Page, turned = false) => page.evaluate((turned) => new Promise<number>((done) => {
    const look = () => {
      if (scrollY < 1_000) return requestAnimationFrame(look)
      scrollTo({ top: scrollY, behavior: 'instant' })
      if (turned) dispatchEvent(new WheelEvent('wheel'))
      done(scrollY)
    }
    look()
  }), turned)

  test('to the sources arrives, even when the browser stops on the way', async ({ page }) => {
    await open(page, 'income=150000')
    const stopped = stopOnTheWay(page)
    await page.getByTestId('rate-label').click()
    await stopped
    await expect(page.locator('#sources')).toBeInViewport()
  })

  test('to the sources arrives, even when no smooth scroll gets far', async ({ page }) => {
    await open(page, 'income=150000')
    // On a busy device, each new try can stop the one before it after a few pixels.
    await page.evaluate(() => addEventListener('scroll', () => scrollTo({ top: scrollY, behavior: 'instant' })))
    await page.getByTestId('rate-label').click()
    await expect(page.locator('#sources')).toBeInViewport()
  })

  test('to the sources ends when someone scrolls by themselves', async ({ page }) => {
    await open(page, 'income=150000')
    const stopped = stopOnTheWay(page, true)
    await page.getByTestId('rate-label').click()
    const there = await stopped
    await page.waitForTimeout(1_000)
    // The page can get a little longer above this spot meanwhile.
    expect(Math.abs(await page.evaluate(() => scrollY) - there)).toBeLessThan(300)
    await expect(page.locator('#sources')).not.toBeInViewport()
  })

  test('starts over when asked, and can take that back', async ({ page, request }) => {
    await open(page, 'income=150000&place=austin-tx')
    const before = await shownPrice(page)
    await page.getByTestId('start-over').click()
    await expectPrice(page, (await answerFor(request)).price)
    await expect(page).toHaveURL(/\/mortgage$/)
    await page.getByTestId('note-action').click()
    await expectPrice(page, before)
  })

  test('ignores nonsense in the address', async ({ page, request }) => {
    await open(page, 'income=abc&cash=-5&score=9999&loan=free&down=%3Cscript%3E&rate=1e9&price=-1')
    await expectPrice(page, (await answerFor(request)).price)
  })
})

test('what someone types shows before the main chart is drawn anew, and a move on the chart shows on both at once', async ({ page }) => {
  // In Manhattan every digit waited a quarter of a second for the chart, and three times as long on a phone.
  await open(page, 'place=new-york-county-ny')
  /** What changes on the page after something is done, in turn. */
  const changes = async (act: () => Promise<void>) => {
    await page.evaluate(() => {
      const seen: string[] = []
      Object.assign(window, { seen })
      const within = (id: string, all: MutationRecord[]) => all.some(({ target }) => (target instanceof Element ? target : target.parentElement!).closest(`[data-testid=${id}]`))
      new MutationObserver((all) => seen.push(['price', 'roof'].filter((id) => within(id, all)).join(' and '))).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
    })
    await act()
    await page.waitForTimeout(1_000)
    return (await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).filter(Boolean)
  }
  await page.getByTestId('roof-income').focus()
  await page.waitForTimeout(300)
  expect((await changes(() => page.keyboard.press('ArrowRight')))[0]).toBe('price and roof')
  // The chart has just set these numbers. In another place they still take another map.
  await type(page, 'place', '78704')
  await expect(page.getByTestId('place-option').first()).toContainText('78704, TX')
  expect((await changes(() => page.keyboard.press('Enter'))).slice(0, 2)).toEqual(['price', 'roof'])
  for (const box of ['debts', 'income']) {
    await page.getByTestId(box).click()
    await page.waitForTimeout(300)
    expect((await changes(() => page.keyboard.type('9'))).slice(0, 2), box).toEqual(['price', 'roof'])
  }
})

test('says the same about the street on a phone and on a computer', async ({ page }) => {
  const said: string[] = []
  for (const width of [340, 700, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await open(page, 'place=san-francisco-ca&income=300000&cash=400000&debts=0')
    const street = page.getByTestId('street')
    await expect(page.getByTestId('street-title')).toHaveText(/^\d+ of every 100 homes in San Francisco County, CA are within reach$/)
    const labels = await street.locator('svg').first().locator('text').allTextContents()
    const prices = labels.filter((t) => / (less|more)$/.test(t))
    expect(prices).toHaveLength(3)
    said.push([await page.getByTestId('street-title').innerText(), ...prices].join(' | '))
    await page.goto('about:blank')
  }
  expect(new Set(said).size, said.join('\n')).toBe(1)
})

test('never sends anyone’s numbers anywhere', async ({ page, baseURL }) => {
  const sent: string[] = []
  page.on('request', (r) => sent.push(`${r.url().split('#')[0]} ${r.postData() ?? ''} ${JSON.stringify(r.headers())}`))
  await open(page, 'income=183457&cash=76543&debts=1234.56&price=398765&place=austin-tx')
  await type(page, 'income', '234567')
  await type(page, 'cash', '87654')
  await type(page, 'home-price', '512345')
  await type(page, 'place', 'denver')
  await page.getByTestId('place-option').first().click()
  await expect(page.getByTestId('place')).toHaveValue('Denver, CO')
  await dragBy(page, 'pin', 30, -20)
  await page.waitForTimeout(1_000)
  expect(sent.length).toBeGreaterThan(3)
  for (const secret of ['183457', '76543', '1234.56', '398765', '234567', '87654', '512345']) expect(sent.filter((s) => s.includes(secret)), secret).toEqual([])
  // Nothing on the page comes from, or reports to, anyone else.
  expect(sent.filter((s) => !s.startsWith(baseURL!) && !/^(data|blob):/.test(s))).toEqual([])
})

test.describe('when a place can’t be loaded', () => {
  test.use({ expected: [/Failed to load resource/] })

  test('a saved link says so and offers another try', async ({ page, request }) => {
    await page.route('**/api/places/austin-tx', (r) => r.fulfill({ status: 500, body: '' }))
    await open(page, 'income=150000&place=austin-tx')
    await expect(page.getByTestId('note')).toContainText('These are US averages.')
    await expectPrice(page, (await answerFor(request, { annualIncome: 150_000 })).price)
    await page.unroute('**/api/places/austin-tx')
    await page.getByTestId('note-action').click()
    await expect(page.getByTestId('place')).toHaveValue('Austin, TX')
    await expectPrice(page, (await answerFor(request, { annualIncome: 150_000 }, 'austin-tx')).price)
  })

  test('the search says so', async ({ page }) => {
    await page.route('**/api/places?q=*', (r) => r.abort())
    await open(page)
    await type(page, 'place', 'austin')
    await expect(page.getByText('Places can’t be looked up right now. Try again in a moment.').first()).toBeVisible()
  })
})

test('is light or dark like the device, also when that changes, until someone chooses here', async ({ page }) => {
  const shows = (theme: string) => expect(page.locator('html')).toHaveAttribute('data-theme', theme)
  const button = page.getByTestId('theme')
  await open(page)
  await shows('light')
  // A phone that turns dark in the evening left the page light until it was opened again.
  await page.emulateMedia({ colorScheme: 'dark' })
  await shows('dark')
  await expect(button).toHaveAccessibleName('Switch to the light theme')
  await button.click()
  await shows('light')
  await expect(button).toHaveAccessibleName('Switch to the dark theme')
  await page.emulateMedia({ colorScheme: 'light' })
  await button.click()
  await shows('dark')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.emulateMedia({ colorScheme: 'light' })
  await shows('dark')
  await page.reload()
  await shows('dark')
})

test.describe('the parts that open on request', () => {
  test.use({ unfolded: false })
  const PARTS = [['details', 'score'], ['loans', 'loan-fha'], ['map', 'night-map'], ['history', 'history-title']] as const

  for (const width of [390, 1280]) {
    test(`leave the answer, its reason and the chart in front, ${width} wide`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await open(page)
      for (const id of ['price', 'reason']) await expect(page.getByTestId(id)).toBeInViewport()
      for (const [, inside] of PARTS) await expect(page.getByTestId(inside)).toBeHidden()
      for (const [part, inside] of PARTS) {
        const toggle = page.getByTestId(`${part}-toggle`)
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await toggle.click()
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
        await expect(page.getByTestId(inside)).toBeVisible()
      }
      // A chart that had no width while it was closed is drawn to fit.
      const drawn = await page.getByTestId('history').locator('svg').first().evaluate((e: SVGSVGElement) => [e.viewBox.baseVal.width, Math.round(e.getBoundingClientRect().width)])
      expect(Math.abs(drawn[0] - drawn[1])).toBeLessThan(2)
      // They stay open in this tab, and close again.
      await page.getByTestId('loans-toggle').click()
      await expect(page.getByTestId('loan-fha')).toBeHidden()
      await page.reload()
      await expect(page.getByTestId('score')).toBeVisible()
      await expect(page.getByTestId('loan-fha')).toBeHidden()
    })
  }

  test('are all on paper', async ({ page }) => {
    await open(page)
    await page.emulateMedia({ media: 'print' })
    for (const id of ['score', 'loan-fha', 'history-title']) await expect(page.getByTestId(id)).toBeVisible()
  })
})
