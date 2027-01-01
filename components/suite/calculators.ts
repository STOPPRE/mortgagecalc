/** Every calculator in the suite. The home page and the menu read this list, so a new one needs a line here and a page.
 * `accent` is its color: gold, blue, green, clay or plum, from app/styles/frame.css. */
export const CALCULATORS = [
  // The mortgage page has a layout of its own for now, so the browser loads it as a new page.
  { id: 'mortgage', name: 'Mortgage', href: '/mortgage', accent: 'blue', ownLayout: true },
  { id: 'growth', name: 'Growth', href: '/growth', accent: 'green', ownLayout: false },
  { id: 'payoff', name: 'Loan payoff', href: '/payoff', accent: 'clay', ownLayout: false },
  { id: 'early', name: 'Early or late', href: '/early-or-late', accent: 'plum', ownLayout: false },
] as const

export type CalculatorId = (typeof CALCULATORS)[number]['id']

export const accentOf = (id: CalculatorId) => CALCULATORS.find((c) => c.id === id)!.accent
