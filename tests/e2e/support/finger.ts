import type { CDPSession, Page } from '@playwright/test'

/**
 * Real fingers and pens, sent the way Chrome gets them from a touchscreen, so the browser itself decides what
 * scrolls and what doesn't. Only Chrome can be sent these.
 */

export interface Point { x: number; y: number }

export interface Stroke {
  steps?: number
  /** Milliseconds between steps, and how long the finger lies still before the first one. */
  every?: number
  rest?: number
  /** The finger lifts, or it is taken away: a call comes in, or the phone keeps the gesture for itself. */
  end?: 'touchEnd' | 'touchCancel'
}

async function withTouch(page: Page, use: (cdp: CDPSession) => Promise<void>) {
  const cdp = await page.context().newCDPSession(page)
  await use(cdp)
  await cdp.detach()
}

/** A finger that touches down, moves and lifts. */
export const swipe = (page: Page, from: Point, by: Point, { steps = 8, every = 0, rest = 0, end = 'touchEnd' }: Stroke = {}) => withTouch(page, async (cdp) => {
  const at = (t: number) => [{ x: from.x + by.x * t, y: from.y + by.y * t }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
  if (rest) await page.waitForTimeout(rest)
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i / steps) })
    if (every) await page.waitForTimeout(every)
  }
  await cdp.send('Input.dispatchTouchEvent', { type: end, touchPoints: [] })
})

/** Two fingers that land side by side and move apart, one a moment after the other. */
export const spread = (page: Page, { x, y }: Point) => withTouch(page, async (cdp) => {
  const at = (far: number) => [{ x: x - far, y, id: 1 }, { x: x + far, y, id: 2 }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(30).slice(0, 1) })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(30) })
  for (let far = 38; far <= 142; far += 8) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(far) })
    await page.waitForTimeout(16)
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
})

/** A pen that is put down, moved and lifted. */
export const draw = (page: Page, from: Point, by: Point = { x: 0, y: 0 }) => withTouch(page, async (cdp) => {
  const send = (type: 'mouseMoved' | 'mousePressed' | 'mouseReleased', t: number) => cdp.send('Input.dispatchMouseEvent', {
    type, x: from.x + by.x * t, y: from.y + by.y * t, pointerType: 'pen', button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
  })
  await send('mousePressed', 0)
  if (by.x || by.y) for (let i = 1; i <= 8; i++) await send('mouseMoved', i / 8)
  await send('mouseReleased', 1)
})
