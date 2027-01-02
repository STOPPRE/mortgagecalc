import { registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server'
import { completable, McpServer, ResourceNotFoundError, ResourceTemplate, type McpServerFactory } from '@modelcontextprotocol/server'
import * as z from 'zod'
import { INSURANCE_INDEX, PROGRAM_NAMES, RULES } from '@/engine'
import { getMarket } from '@/server/market'
import { searchPlaces } from '@/server/places'
import { Fixable } from './context'
import { methodology, programGuide } from './guides'
import { PROGRAMS } from './inputs'
import type { Tool } from './tool'
import { compareScenarios } from './tools/compare-scenarios'
import { compareStartAges } from './tools/compare-start-ages'
import { estimateAffordability } from './tools/estimate-affordability'
import { evaluateHome } from './tools/evaluate-home'
import { findAffordablePlaces } from './tools/find-affordable-places'
import { getHousingMarketData } from './tools/get-housing-market-data'
import { planLoanPayoff } from './tools/plan-loan-payoff'
import { projectGrowth } from './tools/project-growth'
import { projectLoan } from './tools/project-loan'
import { VIEW_KEY, VIEW_URI } from './view/contract'
import { viewPage } from './view/page'

export const TOOLS = [
  estimateAffordability, evaluateHome, compareScenarios, findAffordablePlaces, projectLoan, getHousingMarketData,
  projectGrowth, planLoanPayoff, compareStartAges,
] as unknown as Tool[]

const HOUR = 3_600_000
const INSTRUCTIONS = `FinCast: calculators for big money decisions. US home-buying math with this week's average mortgage rates, local property tax and insurance estimates, and ${RULES.loanLimits.year} loan limits.
- "How much house can I afford?": estimate_affordability
- One home at a known price, or the income needed for it: evaluate_home
- Several homes, loans, terms or point offers: compare_scenarios
- Where a budget goes far enough: find_affordable_places
- An existing mortgage, extra payments, when mortgage insurance ends: project_loan
- The rates, taxes and limits themselves: get_housing_market_data
- What savings become, one plan or two: project_growth
- Paying off a car, student or other loan: plan_loan_payoff
- Investing early and stopping, or starting late: compare_start_ages
Not covered: renting compared with buying, refinancing, selling costs, income tax, investment taxes and fees, second homes, rentals, and multi-unit or manufactured homes. Say so instead of stretching a tool to fit.
Percent fields take 6.5 for 6.5%. Every result lists what it assumed. Read mortgage://methodology for how the home-buying numbers are made.
${RULES.loanLimits.notice} Home insurance follows a price index of the Bureau of Labor Statistics; get_housing_market_data says when it was retrieved. ${INSURANCE_INDEX.notice}`

/** Runs a tool and turns whatever happens into an answer an agent can act on. */
async function answer(tool: Tool, input: Record<string, unknown>) {
  try {
    const { text, data, view } = await tool.run(input)
    return {
      content: [{ type: 'text' as const, text: text.filter(Boolean).join('\n') }], structuredContent: data as Record<string, unknown>,
      ...(view ? { _meta: { [VIEW_KEY]: view } } : {}),
    }
  } catch (e) {
    if (!(e instanceof Fixable)) console.error(`${tool.name} failed:`, e)
    const text = e instanceof Fixable ? e.message : 'The calculation failed because of a problem on the server, not with the input. Trying again may work.'
    return { isError: true, content: [{ type: 'text' as const, text }] }
  }
}

export const createServer: McpServerFactory = () => {
  // For the app that asked, not for caches on the way: online, only people on a list may have the answers.
  const cache = { ttlMs: HOUR, cacheScope: 'private' as const }
  const server = new McpServer(
    { name: 'home-affordability', title: 'FinCast', version: '2.1.0' },
    {
      instructions: INSTRUCTIONS,
      capabilities: { tools: { listChanged: false }, resources: { listChanged: false }, prompts: { listChanged: false } },
      cacheHints: { 'tools/list': cache, 'resources/list': cache, 'prompts/list': cache, 'server/discover': cache },
    },
  )

  for (const tool of TOOLS) {
    const about = {
      title: tool.title, description: tool.description, inputSchema: tool.input, outputSchema: tool.output,
      // Nothing is stored or changed. The same question only gets a new answer when the week's rates change.
      annotations: { title: tool.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: tool.live },
    }
    const run = (input: Record<string, unknown>) => answer(tool, input)
    if (tool.hasView) registerAppTool(server, tool.name, { ...about, _meta: { ui: { resourceUri: VIEW_URI } } }, run)
    else server.registerTool(tool.name, about, run)
  }

  // Chat apps that can show views load this page next to the answer. Others only see the text.
  server.registerResource('view', VIEW_URI, {
    title: 'Interactive calculator', description: 'Shown next to an estimate or a home check in apps that support views', mimeType: RESOURCE_MIME_TYPE, cacheHint: cache,
  }, () => ({
    contents: [{ uri: VIEW_URI, mimeType: RESOURCE_MIME_TYPE, text: viewPage(), _meta: { ui: { prefersBorder: false, availableDisplayModes: ['inline', 'fullscreen'] } } }],
  }))

  server.registerResource('methodology', 'mortgage://methodology', {
    title: 'How the numbers are made', description: 'Data sources, what is estimated and what is left out', mimeType: 'text/markdown', cacheHint: cache,
  }, async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: methodology((await getMarket()).insuranceIndexFrom.retrieved) }] }))

  server.registerResource('loan-program', new ResourceTemplate('mortgage://programs/{program}', {
    list: () => ({ resources: PROGRAMS.map((id) => ({ uri: `mortgage://programs/${id}`, name: `program-${id}`, title: `${PROGRAM_NAMES[id]} rules`, mimeType: 'text/markdown' })) }),
    complete: { program: (typed) => PROGRAMS.filter((id) => id.startsWith(typed.toLowerCase())) },
  }), {
    title: 'Loan program rules', description: 'Down payment, credit score, debt ratio, fees and limits for one loan type, with sources', mimeType: 'text/markdown', cacheHint: cache,
  }, (uri, { program }) => {
    const id = PROGRAMS.find((p) => p === program)
    if (!id) throw new ResourceNotFoundError(uri.href)
    return { contents: [{ uri: uri.href, mimeType: 'text/markdown', text: programGuide(id) }] }
  })

  server.registerPrompt('home_buying_checkup', {
    title: 'Home-buying checkup',
    description: 'A full look at what a household can buy, what holds it back and what to do about it',
    argsSchema: z.object({
      income: z.string().describe('Household income per year, before tax'),
      savings: z.string().describe('Savings for the purchase'),
      debts: z.string().optional().describe('Monthly debt payments'),
      location: completable(z.string().describe('City, county, ZIP code or state'), (typed) => searchPlaces(typed, 10).map((m) => m.label)).optional(),
    }),
  }, ({ income, savings, debts, location }) => ({
    messages: [{
      role: 'user',
      content: {
        type: 'text',
        text: `Give me a home-buying checkup.
My household earns ${income} a year before tax, has ${savings} saved${debts ? ` and pays ${debts} a month on debts` : ''}.${location ? ` We are looking in ${location}.` : ''}
1. How much home can we afford, and what is holding the price down?
2. What would the full monthly payment and the cash needed be?
3. Which two or three changes would help most, and which would not help at all?
4. Compare our two best loan types over the next 7 years.
Tell me which of your assumptions I should replace with real numbers.`,
      },
    }],
  }))

  return server
}
