import type { Frame, Page } from '@playwright/test'

/**
 * What would go wrong on white paper: words too pale to read, and boxes whose color says something but which a
 * browser would print empty. Browsers leave out every background that isn't marked as needed.
 */
export const badOnPaper = (page: Page | Frame) => page.evaluate(() => {
  const dot = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  /** Red, green, blue and opacity of any color a style can name. */
  const parts = (color: string) => {
    dot.clearRect(0, 0, 1, 1)
    dot.fillStyle = color
    dot.fillRect(0, 0, 1, 1)
    return [...dot.getImageData(0, 0, 1, 1).data]
  }
  /** A color laid over another, which shows through as far as the top one lets it. */
  const over = (color: string, under: number[]) => {
    const [r, g, b, a] = parts(color)
    return [r, g, b].map((v, i) => (v * a + under[i] * (255 - a)) / 255)
  }
  const light = (color: number[]) => {
    const [r, g, b] = color.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const paper = [255, 255, 255]
  const filled = (e: Element) => parts(getComputedStyle(e).backgroundColor)[3] > 0
  const needed = (e: Element) => ['print-color-adjust', '-webkit-print-color-adjust'].some((name) => getComputedStyle(e).getPropertyValue(name) === 'exact')
  /** What a word is printed on: every background under it that gets printed, down to the paper. */
  const ground = (e: Element | null): number[] => (!e ? paper : needed(e) ? over(getComputedStyle(e).backgroundColor, ground(e.parentElement)) : ground(e.parentElement))
  const words = (e: Element) => (e instanceof HTMLInputElement ? e.value || e.placeholder : [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('')).trim()

  const [pale, empty] = [new Set<string>(), new Set<string>()]
  for (const e of document.querySelectorAll('header *, main *')) {
    const { width, height } = e.getBoundingClientRect()
    if (!e.checkVisibility({ visibilityProperty: true }) || width <= 1 || height <= 1) continue
    const { color, fill, stroke, backgroundColor } = getComputedStyle(e)
    if (words(e)) {
      // A label on a chart has a halo in the color it stands on.
      const [ink, on] = e instanceof SVGElement ? [fill, stroke === 'none' ? ground(e) : over(stroke, ground(e))] : [color, ground(e)]
      const [a, b] = [light(over(ink, on)), light(on)].sort((p, q) => q - p)
      if ((a + 0.05) / (b + 0.05) < 4.5) pale.add(`"${words(e)}" ${ink} on ${on.map(Math.round)}`)
    }
    if (filled(e) && !needed(e) && light(over(backgroundColor, paper)) < 0.98) empty.add(`${e.closest<HTMLElement>('[data-testid]')?.dataset.testid}: ${e.tagName} ${backgroundColor}`)
  }
  return { pale: [...pale], empty: [...empty] }
})
