import type { Page } from '@playwright/test'
import { parseMoney, usd } from '@/engine'
import { answerFor, expect, open, shownPrice, test, type } from './support/test'

const TRAVIS = 'place=fips-48453'
const verdict = (page: Page) => page.getByTestId('home-verdict')

test.describe('one story from top to bottom', () => {
  test('for someone who needs no loan', async ({ page }) => {
    await open(page, `income=30000&debts=0&cash=700000&${TRAVIS}`)
    await expect(page.getByTestId('reason')).toHaveText('Income decides this price')
    await expect(page.getByTestId('terms')).toHaveText(/^That is \$[\d,]+ a month to own, with no loan\.$/)
    await expect(page.getByTestId('loan-conventional')).toContainText('no loan needed')
    await expect(page.getByTestId('loan-cash')).toContainText('no lender’s limits')
    await expect(page.getByTestId('bill-title')).toHaveText(/^With no loan/)
    await expect(page.getByTestId('history-title')).toHaveText('Rates have never moved this price: there is no loan in it')
    await expect(page.getByTestId('roof-notes')).toContainText('After that, nothing.')
  })

  test('for someone who set the down payment', async ({ page }) => {
    await open(page, `income=200000&cash=120000&down=20&${TRAVIS}`)
    await expect(page.getByTestId('reason')).toHaveText('Cash decides this price')
    await expect(page.getByTestId('move-income')).toContainText('adds $0')
    await expect(page.getByTestId('move-down')).toContainText('+$')
    await expect(page.getByTestId('loan-fha')).toContainText('% down')
    await type(page, 'down', '3.5')
    await expect(page.getByTestId('loan-conventional')).toContainText('Needs at least 5% down.')
    await expect(page.getByTestId('loan-jumbo')).toContainText('Needs at least 20% down.')
  })

  test('for a raise that would cost the loan', async ({ page }) => {
    await open(page, `income=161500&debts=0&cash=40000&rural=yes&${TRAVIS}`)
    const before = await shownPrice(page)
    const lost = parseMoney((await page.getByTestId('move-income').innerText()).match(/−(\$[\d,]+)/)![1])!
    expect(lost).toBeGreaterThan(50_000)
    await page.getByTestId('move-income').getByRole('button').click()
    await expect(page.getByTestId('price')).toHaveText(usd(before - lost))
  })
})

test('the list of moves says what the loan behind one of them depends on, before anyone takes it', async ({ page, request }) => {
  const condo = { homeType: 'condo', firstTimeBuyer: true, annualIncome: 110_000, monthlyDebts: 0, cash: 60_000, hoaPerMonth: 200 } as const
  const [now, then] = [await answerFor(request, { ...condo, down: { kind: 'percent', value: 3 } }, 'austin-tx'), await answerFor(request, condo, 'austin-tx')]
  expect([now.best!.program, then.best!.program]).toEqual(['conventional', 'fha'])
  await open(page, 'income=110000&debts=0&cash=60000&home=condo&hoa=200&first=yes&down=3%25&place=austin-tx')
  await expect(page.getByTestId('moves-note')).toHaveText('FHA only lends on condos in a building HUD has approved, or with approval for the single unit.')
  await page.getByTestId('move-down').getByRole('button').click()
  await expect(page.getByTestId('price')).toHaveText(usd(then.price))
  // From here on it is about their own loan, so it stands under the price instead.
  await expect(page.getByTestId('caution')).toContainText('FHA only lends on condos')
  await expect(page.getByTestId('moves-note')).toHaveCount(0)
})

test('the purchase on screen still fits once it is typed in as it is shown', async ({ page }) => {
  // The down payment had cents that nobody saw. Rounded to a dollar and typed in, it could be a few cents more than the savings allow.
  const own = 'debts=650&score=720&rate=6.5&tax=1.8&insurance=4200&closing=2.5&hoa=150'
  // The last one gets an FHA loan, whose fee is added to the balance. The address counts its first score.
  for (const buyer of ['income=85000&cash=50000', 'income=100000&cash=55000', 'income=105000&cash=45000', 'income=100000&cash=55000&score=620']) {
    await page.goto('about:blank')
    await open(page, `${buyer}&${own}`)
    const price = await shownPrice(page)
    const down = (await page.getByTestId('terms').innerText()).match(/(\$[\d,]+) down/)![1]
    await type(page, 'home-price', String(price))
    await page.keyboard.press('Tab')
    await expect(verdict(page)).toContainText('Yes, it fits.')
    await type(page, 'down', down)
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('down')).toHaveValue(down)
    await expect.soft(verdict(page), `${buyer}: ${usd(price)} with ${down} down`).toContainText('Yes, it fits.')
    // The highest price passes to the last cent. With the down payment in whole dollars, about 1 buyer in 4 gets a few dollars less.
    expect(await shownPrice(page)).toBeGreaterThanOrEqual(price - 1)
  }
})

test('the price fills its column and never runs past it', async ({ page }) => {
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    // Six digits, seven and eight.
    for (const numbers of ['income=95000', 'income=99000&cash=88000', 'income=400000&cash=500000', 'income=2400000&cash=9000000&place=fips-36061']) {
      await page.goto('about:blank')
      await open(page, numbers)
      const [text, column] = await page.getByTestId('price').evaluate((e) => {
        const range = document.createRange()
        range.selectNodeContents(e)
        return [range.getBoundingClientRect().width, e.parentElement!.clientWidth]
      })
      expect(text, `${numbers} at ${width}`).toBeLessThan(column + 2)
      if (width < 400) expect(text, `${numbers} at ${width}`).toBeGreaterThan(column * 0.8)
    }
  }
})

test.describe('what the numbers can’t show', () => {
  test('a condo needs an approved building, or another loan', async ({ page, request }) => {
    const condo = 'income=95000&cash=30000&score=680&home=condo&hoa=350&place=fips-12086'
    await open(page, condo)
    const { offers } = await answerFor(request, { annualIncome: 95_000, cash: 30_000, creditScore: 680, homeType: 'condo', hoaPerMonth: 350 }, 'fips-12086')
    const most = offers.find((o) => o.program === 'conventional')!.price
    await expect(page.getByTestId('caution')).toHaveText(`FHA only lends on condos in a building HUD has approved, or with approval for the single unit. In any other building the most is ${usd(most)}, with a conventional loan.`)
    await type(page, 'home-price', String(most + 5_000))
    await expect(verdict(page)).toContainText('Yes, it fits.')
    await expect(page.getByTestId('home-caution')).toContainText('HUD has approved')
    await page.getByTestId('loan-conventional').getByRole('button').click()
    await expect(page.getByTestId('caution')).toHaveCount(0)
    // This loan doesn't reach that home. The advice is to take the other one, and that still goes for some buildings only.
    const approval = 'FHA only lends on condos in a building HUD has approved, or with approval for the single unit.'
    await expect(page.getByTestId('way-loan')).toContainText('Use an FHA loan')
    await expect(page.getByTestId('home-caution')).toHaveText(approval)
    await expect(page.getByTestId('loans-note')).toHaveText(approval)
    await type(page, 'home-price', '160000')
    await expect(verdict(page)).toContainText('Yes, it fits.')
    await expect(page.getByTestId('home-caution')).toHaveCount(0)
  })

  test('a rural loan that is only advised isn’t for everyone either', async ({ page }) => {
    const rural = 'debts=0&cash=35000&rural=yes&loan=conventional&price=380000&place=tyler-tx'
    const theirs = 'In most counties USDA\'s income limit is $122,800 a year for one to four people, and $162,100 for five to eight. A smaller household can\'t get the USDA loan here.'
    await open(page, `income=140000&${rural}`)
    await expect(page.getByTestId('way-loan')).toContainText('Use a USDA loan')
    await expect(page.getByTestId('home-caution')).toHaveText(theirs)
    await expect(page.getByTestId('loans-note')).toHaveText(theirs)
    await type(page, 'income', '122000')
    await expect(page.getByTestId('loans-note')).toHaveCount(0)
    await expect(page.getByTestId('home-caution')).toHaveCount(0)
  })

  test('few lenders make a very small loan', async ({ page }) => {
    await open(page, `income=45000&debts=250&cash=8000&${TRAVIS}`)
    await expect(page.getByTestId('caution')).toHaveCount(2)
    const goal = (await page.getByTestId('caution').nth(1).innerText()).match(/^A \$100,000 home here would take (\$[\d,]+) saved\.$/)![1]
    await type(page, 'cash', goal)
    await expect.poll(() => shownPrice(page)).toBeGreaterThanOrEqual(100_000)
  })
})

test.describe('one home', () => {
  test('over your own limit is not over a lender’s', async ({ page }) => {
    await open(page, `income=150000&cash=90000&score=680&price=600000&${TRAVIS}`)
    await expect(verdict(page)).toContainText('Not yet.')
    await expect(verdict(page)).toContainText('An FHA loan comes closest.')
    await expect(page.getByTestId('lender-might')).toHaveText('That 36% is your limit, not a lender’s. One might still approve this home.')
    await type(page, 'home-price', '900000')
    await expect(verdict(page)).toContainText('Not yet.')
    await expect(page.getByTestId('lender-might')).toHaveCount(0)
  })

  test('each way to reach it is enough, and no more than enough', async ({ page }) => {
    await open(page, `income=70000&debts=300&cash=30000&price=250000&${TRAVIS}`)
    await expect(verdict(page)).toContainText('Not yet.')
    const goal = parseMoney((await page.getByTestId('way-cash').innerText()).match(/Have (\$[\d,]+) saved/)![1])!
    await page.getByTestId('way-cash').getByRole('button').click()
    await expect(page.getByTestId('cash')).toHaveValue(usd(goal))
    await expect(verdict(page)).toContainText('Yes, it fits.')
    await type(page, 'cash', String(goal - 50))
    await expect(verdict(page)).toContainText('Not yet.')
  })

  test('another down payment can be all it takes', async ({ page }) => {
    await open(page, `down=20&price=320000&${TRAVIS}`)
    await expect(verdict(page)).toContainText('Not yet.')
    await page.getByTestId('way-lessDown').getByRole('button', { name: /^Put \$[\d,]+ down/ }).click()
    await expect(verdict(page)).toContainText('Yes, it fits.')
    // The same offer where no loan takes what was typed.
    await page.goto('about:blank')
    await open(page, `down=2&price=250000&${TRAVIS}`)
    await expect(verdict(page)).toContainText('Not with these settings.')
    await page.getByTestId('way-moreDown').getByRole('button').click()
    await expect(verdict(page)).toContainText('Yes, it fits.')
  })

  test('the room it leaves is real', async ({ page }) => {
    await open(page, `income=160000&cash=120000&rate=6&price=400000&${TRAVIS}`)
    const words = await verdict(page).innerText()
    const income = parseMoney(words.match(/income fell to (\$[\d,]+\d)/)![1])!
    const points = Number(words.match(/rates rose ([\d.]+) points/)![1])
    await type(page, 'rate', String(6 + points))
    await expect(verdict(page)).toContainText('Yes, it fits.')
    await page.keyboard.press('Tab')
    await type(page, 'rate', (6 + points + 0.15).toFixed(2))
    await expect(verdict(page)).toContainText('Not yet.')
    await page.keyboard.press('Tab')
    await type(page, 'rate', '6')
    await type(page, 'income', String(income))
    await expect(verdict(page)).toContainText('Yes, it fits.')
    await page.keyboard.press('Tab')
    await type(page, 'income', String(income - 50))
    await expect(verdict(page)).toContainText('Not yet.')
  })

  test('no loan reaches can still be paid for in cash', async ({ page }) => {
    // A retiree with the money from an old home. This used to say "Not yet", and that only a higher income would do it.
    await open(page, 'income=0&debts=0&cash=500000&price=310000&place=tampa-fl')
    await expect(verdict(page)).toContainText('Yes, if you pay cash.')
    await expect(verdict(page)).toContainText('No loan works with these numbers.')
    await expect(verdict(page)).not.toContainText('Not yet.')
    const [, toClose] = (await verdict(page).innerText()).match(/Cash to close\s+(\$[\d,]+)/)!
    await page.getByTestId('way-payCash').getByRole('button').click()
    await expect(verdict(page)).toContainText('Yes, it fits.')
    await expect(verdict(page)).toContainText(toClose)
    await expect(page.getByTestId('program')).toHaveValue('cash')
    await page.getByTestId('note-action').click()
    await expect(verdict(page)).toContainText('Yes, if you pay cash.')
    // Not enough for that either.
    await type(page, 'cash', '290000')
    await expect(verdict(page)).toContainText('Not yet.')
    await expect(page.getByTestId('way-payCash')).toHaveCount(0)
  })

  test('someone who asked about one kind of loan hears that another one works', async ({ page }) => {
    // It said that no loan works, or that no single change gets there.
    await open(page, 'income=150000&debts=0&cash=500000&price=400000&loan=jumbo&place=austin-tx')
    await expect(verdict(page)).toContainText('A jumbo loan doesn’t work with these numbers.')
    const way = page.getByTestId('way-loan').getByRole('button')
    await expect(way).toContainText('Use a conventional loan')
    const [monthly] = (await way.innerText()).match(/\$[\d,]+(?= a month)/)!
    await way.click()
    await expect(verdict(page)).toContainText('Yes, it fits.')
    await expect(verdict(page)).toContainText(monthly)
    await expect(page.getByTestId('program')).toHaveValue('conventional')
    await page.getByTestId('note-action').click()
    await expect(page.getByTestId('program')).toHaveValue('jumbo')
    // The same when it is only the down payment.
    await page.goto('about:blank')
    await open(page, 'income=60000&debts=0&cash=600000&price=450000&down=20&place=austin-tx')
    await expect(verdict(page)).toContainText('No loan works with this down payment.')
    await expect(page.getByTestId('way-loan')).toHaveCount(0)
    await page.getByTestId('way-moreDown').getByRole('button').click()
    await expect(verdict(page)).toContainText('Yes, it fits.')
  })

  test('nearly enough to pay for all of it: says how much is missing', async ({ page }) => {
    // This said "More savings alone would not be enough", and "Yes, if you pay cash" once they were typed in.
    await open(page, 'income=24000&debts=0&cash=458000&price=450000&place=austin-tx')
    await expect(verdict(page)).toContainText('Not yet.')
    await expect(verdict(page)).not.toContainText('would not be enough')
    const way = page.getByTestId('way-cash').getByRole('button')
    const goal = parseMoney((await way.innerText()).match(/Have (\$[\d,]+) saved and pay cash/)![1])!
    await type(page, 'cash', String(goal - 1))
    await expect(verdict(page)).toContainText('Not yet.')
    await way.click()
    await expect(verdict(page)).toContainText('Yes, it fits.')
    await expect(page.getByTestId('cash')).toHaveValue(usd(goal))
    await expect(page.getByTestId('program')).toHaveValue('cash')
    await page.getByTestId('note-action').click()
    await expect(page.getByTestId('cash')).toHaveValue(usd(goal - 1))
    await expect(verdict(page)).toContainText('Not yet.')
  })

  test('a down payment larger than any home the income carries says so', async ({ page }) => {
    await open(page, 'income=24000&debts=0&cash=750000&down=700000&place=austin-tx')
    await expect(page.getByTestId('reason')).toHaveText('That down payment is too large')
    await expect(page.getByText(/With the best down payment, the answer is \$[\d,]+, paid in cash\./)).toBeVisible()
    await expect(page.getByTestId('roof')).toContainText('Not with this down payment')
  })

  test('the map blames the debts, not the down payment, when no other down payment would help', async ({ page }) => {
    await open(page, 'income=52000&debts=3000&cash=112000&down=10%25&place=austin-tx')
    await expect(page.getByTestId('price')).toHaveText('$0')
    await expect(page.getByTestId('roof')).toContainText('Too little left for a home')
    await expect(page.getByTestId('roof')).not.toContainText('Not with this down payment')
    // With the debts paid off, that same 10% down buys a home.
    await type(page, 'debts', '0')
    await expect(page.getByTestId('price')).toHaveText(/^\$[1-9]\d\d,\d{3}$/)
  })

  test('says why when no loan can be used at all', async ({ page }) => {
    await open(page, `down=2&price=350000&${TRAVIS}`)
    await expect(verdict(page)).toHaveText('Not with these settings.No loan takes 2% down on this home. The least is $12,250 (3.5%), with an FHA loan.')
    await type(page, 'down', '3.5')
    await expect(verdict(page)).toContainText('An FHA loan')
  })
})
