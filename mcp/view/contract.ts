import type { Area, RatesByTerm, Scenario, Unknown } from '@/engine'

/** What the server and the view inside a chat have to agree on. */

export const VIEW_URI = 'ui://home-affordability/view.html'
/** Where a tool result carries the view's numbers. Hosts pass this to the view and keep it from the model. */
export const VIEW_KEY = 'app.web.afford-calc/view'
/** The one place with the public address. After a change, run `npm run mcp:view`. */
export const SITE = 'https://afford-calc--financial-calculators-2026.us-central1.hosted.app'

/** Enough to work out everything again when someone moves a number, without asking the server. */
export interface Given {
  scenario: Scenario
  area: Area
  market: {
    weekOf: string
    byTerm: RatesByTerm
    insuranceIndex: number
    /** The day that index was read. Answers from before December 30, 2026 don't say. */
    retrieved?: string
  }
  /** The home in question, or null when the question is the highest price. */
  price: number | null
  /** Which amounts nobody gave, if any. The view works them out from the home's price. */
  unknown?: Unknown
}

/** What the chat app keeps for the next time someone looks at the same answer. */
export interface Kept {
  /** The numbers as a link has them. */
  numbers: string
  unknown?: Unknown
}
