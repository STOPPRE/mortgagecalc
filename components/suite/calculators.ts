/** Every calculator in the suite. The home page and the menu read this list, so a new one needs a line here and a page. */
export const CALCULATORS = [
  // The mortgage page has a layout of its own for now, so the browser loads it as a new page.
  { id: 'mortgage', name: 'Mortgage', href: '/mortgage', ownLayout: true },
  { id: 'growth', name: 'Growth', href: '/growth', ownLayout: false },
] as const

export type CalculatorId = (typeof CALCULATORS)[number]['id']
