import { useLayoutEffect, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'

/**
 * How wide to draw a chart, in pixels: as wide as its place on the screen, or `guess` until that is known.
 * Its place on paper can't be measured in time, so there it is drawn `paper` wide and scaled to fit. Without
 * that, a printout would have tiny labels from a large screen and huge ones from a phone.
 */
export function useWidth(ref: RefObject<HTMLElement | null>, guess: number, paper = 720): number {
  const [width, setWidth] = useState(guess)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    let printing = false
    let closed = !el.getBoundingClientRect().width
    // A part that is closed has no width. It keeps the last one until it opens.
    const read = () => { const { width } = el.getBoundingClientRect(); if (!printing && width) setWidth(Math.max(200, Math.round(width))) }
    // The browser lays the page out for paper as soon as this returns.
    const print = () => { printing = true; flushSync(() => setWidth(paper)) }
    const done = () => { printing = false; read() }
    read()
    // A part that opens is measured and drawn again before anyone sees it, or it would show the old width for a moment.
    const watch = new ResizeObserver(() => {
      const opens = closed && el.getBoundingClientRect().width > 0
      closed = !el.getBoundingClientRect().width
      if (opens) flushSync(read)
      else read()
    })
    watch.observe(el)
    addEventListener('beforeprint', print)
    // In case a browser never says that it is done: a page that is touched is back on a screen.
    const back = ['afterprint', 'pointerdown']
    back.forEach((sign) => addEventListener(sign, done))
    return () => {
      watch.disconnect()
      removeEventListener('beforeprint', print)
      back.forEach((sign) => removeEventListener(sign, done))
    }
  }, [ref, paper])
  return width
}
