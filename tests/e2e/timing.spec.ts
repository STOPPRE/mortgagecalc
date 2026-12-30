import type { Page } from '@playwright/test'
import { copiedText, expect, numberIn, open, ownClipboard, test, type } from './support/test'

/**
 * What only goes wrong at a certain moment. Recording a test makes every click take longer, enough to miss that moment,
 * so nothing is recorded here.
 */
test.use({ trace: 'off' })

test('the page says that its link was copied, also when a place arrives during the click', async ({ page }) => {
  await ownClipboard(page, true)
  await open(page)
  await type(page, 'place', '33139')
  await expect(page.getByTestId('place-option').first()).toContainText('33139, FL')
  await page.waitForTimeout(500)
  // Pressing the mouse leaves the box, which goes to the place. The page is still drawing that when the mouse comes up.
  // The new numbers then wiped out the words before anyone could read them.
  await page.getByTestId('copy-link').hover()
  await page.mouse.down()
  await page.waitForTimeout(90)
  await page.mouse.up()
  await page.waitForTimeout(1_000)
  await expect(page.getByText('Copied. Anyone you send it to will see these numbers.')).toBeVisible()
  expect(new URL(await copiedText(page)).hash).toBe('#place=33139')
})

test.describe('the main chart, while something else on the page is changing', () => {
  /** Names a place that takes a while to come. Manhattan's map takes the longest to draw. */
  const askFor = async (page: Page, place: string, ms: number) => {
    await page.route('**/api/places/*', async (route) => { await new Promise((done) => setTimeout(done, ms)); await route.continue().catch(() => {}) })
    await type(page, 'place', place)
    await expect(page.getByTestId('place-option').first()).toContainText(/manhattan/i)
  }
  /** Keeps what every picture of the page showed, and where the mouse was then. */
  const film = (page: Page) => page.evaluate(() => {
    const box = (id: string) => document.querySelector<HTMLInputElement>(`[data-testid="${id}"]`)!
    const film = { steps: 0, mouse: 0, rolling: true, frames: [] as { t: number; income: number; place: string; pin: number; mouse: number }[] }
    addEventListener('pointermove', (e) => { film.mouse = e.clientX }, true)
    addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') film.steps++ }, true)
    const look = () => {
      const pin = box('pin').getBoundingClientRect()
      film.frames.push({ t: performance.now(), income: Number(box('income').value.replace(/\D/g, '')), place: box('place').value, pin: pin.x + pin.width / 2, mouse: film.mouse })
      if (film.rolling) requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
    Object.assign(window, { film })
  })
  const developed = (page: Page) => page.evaluate(() => {
    const { film } = window as unknown as { film: { steps: number; rolling: boolean; frames: { t: number; income: number; place: string; pin: number; mouse: number }[] } }
    film.rolling = false
    return film
  })
  const pinAt = (page: Page) => page.getByTestId('pin').evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })

  test('a held arrow key loses no steps when a place arrives', async ({ page }) => {
    await open(page, 'income=140000&cash=60000&place=austin-tx')
    await askFor(page, 'manhattan', 400)
    await film(page)
    // Leaving the box goes to the place in it, and the next stop with Tab is this slider.
    await page.getByTestId('roof-income').focus()
    // A key doesn't wait for the page. As long as the chart stood still, every step started from the same old number.
    for (let i = 0; i < 50; i++) { page.keyboard.down('ArrowRight').catch(() => {}); await page.waitForTimeout(33) }
    await page.keyboard.up('ArrowRight')
    await expect(page.getByTestId('place')).toHaveValue('Manhattan, NY')
    await page.waitForTimeout(500)
    const { steps, frames } = await developed(page)
    expect(steps).toBeGreaterThan(30)
    expect(await numberIn(page, 'income')).toBe(140_000 + steps * 1_000)
    const amounts = frames.map((f) => f.income)
    expect(amounts, 'never back').toEqual([...amounts].sort((a, b) => a - b))
  })

  test('the house stays under the hand when a place arrives during a drag', async ({ page }) => {
    await open(page, 'income=140000&cash=60000&place=austin-tx')
    await askFor(page, 'manhattan', 600)
    await page.keyboard.press('Enter')
    const pin = await pinAt(page)
    await page.mouse.move(pin.x, pin.y)
    await film(page)
    await page.mouse.down()
    for (const start = Date.now(); Date.now() - start < 4_000;) {
      page.mouse.move(pin.x + 70 * Math.sin((Date.now() - start) / 330), pin.y).catch(() => {})
      await page.waitForTimeout(16)
    }
    const { frames } = await developed(page)
    await page.mouse.up()
    const after = frames.filter((f) => f.place === 'Manhattan, NY')
    expect(after.at(-1)!.t - after[0].t).toBeGreaterThan(1_500)
    // Its map takes a moment to draw. From then on the hand has it again, and doesn't have to stop for that.
    const last = after.filter((f) => f.t > after.at(-1)!.t - 1_000)
    const off = last.map((f) => Math.abs(f.pin - f.mouse)).sort((a, b) => a - b)
    expect(new Set(last.map((f) => Math.round(f.pin))).size, 'places where the house was').toBeGreaterThan(5)
    expect(off[Math.floor(off.length / 2)], 'pixels from the mouse, for half of the time').toBeLessThan(15)
  })

  test('a press means what is on screen, also when a new scale is on its way', async ({ page }) => {
    await open(page, 'income=140000&cash=60000&place=manhattan-ny')
    const pin = await pinAt(page)
    await page.mouse.move(pin.x, pin.y)
    await page.getByTestId('income').focus()
    await page.waitForTimeout(100)
    // Ten times as much needs a longer scale. The press went by that one, and the house on screen still by the old one.
    await page.keyboard.type('500000')
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) { await page.mouse.move(pin.x + i * 5, pin.y); await page.waitForTimeout(30) }
    await expect.poll(async () => Math.abs((await pinAt(page)).x - pin.x - 50), 'pixels from the mouse').toBeLessThan(25)
    await page.mouse.up()
    expect(Number(await page.getByTestId('roof-income').inputValue())).toBeCloseTo((await numberIn(page, 'income')), -3)
  })

  test('savings typed a moment ago stay when the income is moved', async ({ page }) => {
    await open(page, 'income=140000&cash=60000&place=manhattan-ny')
    await type(page, 'cash', '95000')
    await page.getByTestId('roof-income').focus()
    await page.keyboard.press('ArrowRight')
    // The slider sent its own savings along, from before.
    await expect(page.getByTestId('income')).toHaveValue('$141,000')
    await expect(page.getByTestId('cash')).toHaveValue('$95,000')
  })
})

test.describe('right after typing, while the chart and the lists still show the amount from before', () => {
  interface Hands { find: (id: string) => HTMLInputElement; typeIn: (id: string, text: string) => void; press: (type: string, dx: number) => void }
  /** Types and does the next thing in the same breath. Between two real events the page may draw, and nobody can tell when. */
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const find = (id: string) => document.querySelector<HTMLInputElement>(`[data-testid="${id}"]`)!
      const typeIn = (id: string, text: string) => {
        find(id).focus()
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(find(id), text)
        find(id).dispatchEvent(new InputEvent('input', { bubbles: true }))
      }
      const press = (type: string, dx: number) => {
        const { x, y, width, height } = find('pin').getBoundingClientRect()
        find('pin').dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, pointerType: 'mouse', buttons: 1, clientX: x + width / 2 + dx, clientY: y + height / 2 }))
      }
      Object.assign(window, { find, typeIn, press })
    })
    await open(page, 'income=140000&cash=60000&place=manhattan-ny')
  })

  test('a step on a slider counts from what was typed', async ({ page }) => {
    // It went to $61,000, as if nobody had typed anything.
    for (const [box, text, key, result] of [
      ['cash', '75000', 'ArrowRight', '$76,000'], ['cash', '82400', 'ArrowDown', '$81,000'], ['cash', '900000', 'ArrowUp', '$901,000'],
      ['income', '250000', 'PageUp', '$260,000'], ['income', '95000', 'PageDown', '$85,000'], ['income', '6000', 'PageDown', '$0'],
    ]) {
      await page.evaluate(([box, text, key]) => {
        const { find, typeIn } = window as unknown as Hands
        typeIn(box, text)
        find(`roof-${box}`).focus()
        find(`roof-${box}`).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      }, [box, text, key])
      await expect(page.getByTestId(box), `${text}, then ${key}`).toHaveValue(result)
      // The chart gets there too.
      await expect(page.getByTestId(`roof-${box}`)).toHaveValue(String(Number(result.replace(/\D/g, ''))))
    }
  })

  test('"$10,000 more" is more than what was typed, and Undo goes back to that', async ({ page }) => {
    await page.evaluate(() => {
      const { find, typeIn } = window as unknown as Hands
      typeIn('cash', '75000')
      find('move-cash').querySelector('button')!.click()
    })
    await expect(page.getByTestId('cash')).toHaveValue('$85,000')
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(page.getByTestId('cash')).toHaveValue('$75,000')
  })

  test('a drag that the browser takes away puts back what was typed', async ({ page }) => {
    const cancelled = (last: string) => page.evaluate((last) => {
      const { typeIn, press } = window as unknown as Hands
      typeIn('cash', '75000')
      press('pointerdown', 0)
      for (const dx of [20, 40, 60]) press('pointermove', dx)
      press(last, 60)
    }, last)
    await cancelled('pointercancel')
    await page.waitForTimeout(1_000)
    expect([await numberIn(page, 'income'), await numberIn(page, 'cash')]).toEqual([140_000, 75_000])
    // Let go in the usual way, it stays where the hand left it.
    await cancelled('pointerup')
    await expect.poll(() => numberIn(page, 'income')).toBeGreaterThan(145_000)
  })
})
