import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test as base, type APIRequestContext, type Frame, type Page } from '@playwright/test'
import { DEFAULT_SCENARIO, evaluate, evaluateHome, parseMoney, placeOf, usd, type Area, type Scenario } from '@/engine'
import type { Market } from '@/server/market'

/** Every test also fails if the page reports an error, unless it lists that error as expected. */
export const test = base.extend<{ expected: RegExp[]; quiet: void; unfolded: boolean; unfold: void }>({
  /** The mortgage page with its parts open, as someone left them earlier in the same tab. On a phone the details stay closed. */
  unfolded: [true, { option: true }],
  unfold: [async ({ page, unfolded }, use) => {
    if (unfolded) await page.addInitScript(() => {
      try { sessionStorage.setItem('fincast.mortgage.open', JSON.stringify(['loans', 'map', 'history', ...(!/Android|iPhone/.test(navigator.userAgent) && innerWidth >= 768 ? ['details'] : [])])) } catch {}
    })
    await use()
  }, { auto: true }],
  expected: [[], { option: true }],
  quiet: [async ({ page, expected }, use) => {
    const errors: string[] = []
    // In development the server's own log shows up here too. A feed being down is handled, so it isn't an error.
    // And React reports the notes that the small script in the page's head keeps in boxes someone typed in early. Any other difference it finds still counts.
    const fine = [/Market data:/, /^A tree hydrated but some attributes(?!.*\n[-+] {2,}(?! |data-early=))/s, ...expected]
    page.on('console', (m) => { if (m.type() === 'error' && !fine.some((f) => f.test(m.text()))) errors.push(m.text()) })
    page.on('pageerror', (e) => errors.push(String(e)))
    await use()
    expect(errors, 'errors in the page').toEqual([])
  }, { auto: true }],
})
export { expect }

/** Opens the page, with a buyer's numbers in the address if given, and waits until it answers to clicks and has its place. Without `place` it doesn't wait for that. */
export async function open(page: Page, numbers = '', { place = true } = {}) {
  await page.goto(`/mortgage${numbers && `#${numbers}`}`)
  await page.waitForFunction(() => {
    const box = document.querySelector('[data-testid=income]')
    return box && Object.keys(box).some((k) => k.startsWith('__reactProps')) && !('restoring' in document.documentElement.dataset)
  })
  // A busy computer can take longer for the place than the page waits for it. It shows US averages by then and says so, and those aren't the answer.
  if (place) await expect(page.getByText('The place in this link is loading.')).toHaveCount(0, { timeout: 15_000 })
}

/** What the engine says for a buyer, with the rates and local costs the server is using right now. */
export async function answerFor(request: APIRequestContext, change: Partial<Scenario> = {}, areaId = 'us') {
  const [market, { area }] = await Promise.all([
    request.get('/api/rates').then((r) => r.json() as Promise<Market>),
    request.get(`/api/places/${areaId}`).then((r) => r.json() as Promise<{ area: Area }>),
  ])
  const place = placeOf(area, market.insuranceIndex)
  const scenario = { ...DEFAULT_SCENARIO, ...change }
  const { best, offers } = evaluate(scenario, place, market.byTerm)
  return { price: best?.price ?? 0, best, offers, home: (price: number) => evaluateHome(scenario, place, market.byTerm, price).best }
}

export const expectPrice = (page: Page, price: number) => expect(page.getByTestId('price')).toHaveText(usd(price))
export const shownPrice = async (page: Page) => parseMoney(await page.getByTestId('price').innerText())!
export const numberIn = async (page: Page, id: string) => parseMoney(await page.getByTestId(id).inputValue())!

/** For messages that leave by themselves after some seconds: they have to be gone now. */
export const NOW = { timeout: 1_500 }

/**
 * Something to copy to. Chrome gives each test a clipboard of its own. Safari's engine would use this computer's, so it gets
 * a stand-in, which gives up on a copy that is still waiting once there is another one, the way Safari does.
 */
export async function ownClipboard(page: Page, standIn = page.context().browser()!.browserType().name() !== 'chromium') {
  if (!standIn) return page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.addInitScript(() => {
    let text = ''
    let giveUp = () => {}
    const start = () => {
      giveUp()
      return new Promise<never>((_, no) => { giveUp = () => no(new DOMException('The request is not allowed.', 'NotAllowedError')) })
    }
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async (t: string) => { start().catch(() => {}); text = t }, readText: async () => text,
      write: async ([item]: ClipboardItem[]) => { text = await Promise.race([start(), item.getType('text/plain').then((b) => b.text())]) },
    } })
  })
}
export const copiedText = (page: Page) => page.evaluate(() => navigator.clipboard.readText())

/** Types like a person: click the box, which selects what is in it, then press keys. */
export async function type(page: Page, id: string, text: string) {
  const box = page.getByTestId(id)
  await box.click()
  await expect.poll(() => box.evaluate((e: HTMLInputElement) => e.selectionEnd! - e.selectionStart! === e.value.length)).toBe(true)
  await page.keyboard.type(text)
}

/** The map loads its lights only when the reader gets close to it. */
export async function mapBox(page: Page) {
  await page.getByTestId('night-map').scrollIntoViewIfNeeded()
  const map = page.getByTestId('night-map').locator('canvas')
  await map.scrollIntoViewIfNeeded()
  return (await map.boundingBox())!
}

export async function dragBy(page: Page, id: string, dx: number, dy: number) {
  const at = (await page.getByTestId(id).boundingBox())!
  const [x, y] = [at.x + at.width / 2, at.y + at.height / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 8 })
  await page.mouse.up()
}

export const sticksOut = (page: Page | Frame) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/** How much of something that has opened is off the screen, left or right, in pixels. Null when it isn't open. */
export const offScreen = (page: Page, id: string) => page.evaluate((id) => {
  const box = document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect()
  return box ? Math.max(0, -box.left, box.right - document.documentElement.clientWidth) : null
}, id)

/** What the charts draw outside of their own frame. Labels may hang out of it, see below. */
export const strays = (page: Page | Frame) => page.evaluate(() => [...document.querySelectorAll('main svg')].flatMap((chart) => {
  const frame = chart.getBoundingClientRect()
  return [...chart.querySelectorAll('path, line, rect, circle')].filter((e) => !e.closest('defs')).flatMap((e) => {
    const box = e.getBoundingClientRect()
    const out = Math.max(frame.left - box.left, box.right - frame.right, frame.top - box.top, box.bottom - frame.bottom)
    return box.width + box.height > 0 && out > 3 ? [`${chart.closest<HTMLElement>('[data-testid]')?.dataset.testid}: a ${e.tagName} is ${Math.round(out)} pixels outside`] : []
  })
}))

/** Chart labels printed on one another or off the screen, and color names that were cut off. */
export const crowdedLabels = (page: Page | Frame) => page.evaluate(() => {
  const problems: string[] = []
  const screen = document.documentElement.clientWidth
  for (const chart of document.querySelectorAll('main svg')) {
    if (chart.getBoundingClientRect().width < 100) continue
    const name = chart.closest<HTMLElement>('[data-testid]')?.dataset.testid
    const labels = [...chart.querySelectorAll('text')].filter((t) => t.textContent!.trim()).map((t) => ({ text: t.textContent!, box: t.getBoundingClientRect() }))
    const [axis] = [...chart.querySelectorAll('line')].map((l) => l.getBoundingClientRect()).filter((r) => r.width > 100 && r.height < 3).sort((a, b) => b.top - a.top)
    labels.forEach((a, i) => {
      if (a.box.left < -1 || a.box.right > screen + 1) problems.push(`${name}: "${a.text}" runs off the screen`)
      if (axis && a.box.right > axis.left + 4 && a.box.left < axis.right - 4 && a.box.top < axis.top - 4 && a.box.bottom > axis.top + 4) problems.push(`${name}: "${a.text}" on the axis`)
      for (const b of labels.slice(i + 1)) {
        const across = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left)
        const down = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top)
        // The boxes are a little taller than the letters.
        if (across > -2 && down > 3) problems.push(`${name}: "${a.text}" and "${b.text}"`)
      }
    })
  }
  const roof = document.querySelector('[data-testid=roof] svg')!.getBoundingClientRect()
  for (const key of document.querySelectorAll('[data-testid=roof-key]')) {
    const [box, row] = [key.getBoundingClientRect(), key.parentElement!.getBoundingClientRect()]
    const onTheMap = getComputedStyle(key.parentElement!).position === 'absolute' && box.bottom > roof.top + 26
    if (box.left < row.left - 1 || box.right > row.right + 1 || onTheMap) problems.push(`key: "${key.textContent}" is cut off`)
  }
  return problems
})

const axe = readFileSync(join(process.cwd(), 'node_modules/axe-core/axe.min.js'), 'utf8')
/** Runs the axe checker for WCAG 2.2 A and AA, and returns one line for each problem. */
export async function accessibilityProblems(page: Page | Frame): Promise<string[]> {
  await page.evaluate(axe)
  return page.evaluate(async () => {
    const run = (window as unknown as { axe: { run: (what: object, how: object) => Promise<{ violations: { id: string; help: string; nodes: { target: string[]; failureSummary: string }[] }[] }> } }).axe.run
    const { violations } = await run({ exclude: ['nextjs-portal'] }, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] })
    return violations.map((v) => `${v.id} (${v.help}): ${v.nodes.slice(0, 4).map((n) => `${n.target.join(' ')} ${n.failureSummary.split('\n')[1] ?? ''}`).join(' | ')}`)
  })
}
