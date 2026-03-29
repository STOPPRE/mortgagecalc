#!/usr/bin/env node

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { calculateAffordability, formatResult } from './calculate.js'

const server = new McpServer({
  name: 'afford-calc',
  version: '1.0.0',
})

server.tool(
  'calculate_affordability',
  'Calculate the maximum home purchase price a person can afford based on their income, assets, debts, and mortgage parameters. Returns purchase price, down payment, loan amount, monthly payment breakdown, and key financial ratios.',
  {
    annual_income: z.number().describe('Annual gross income in dollars'),
    total_assets: z.number().describe('Total liquid assets and savings in dollars'),
    monthly_debts: z.number().describe('Total existing monthly debt payments in dollars (car loans, student loans, credit cards, etc.)'),
    interest_rate: z.number().optional().describe('Mortgage interest rate as a percentage (e.g. 6.5 for 6.5%). Default: 6.5'),
    max_ltv: z.number().optional().describe('Maximum loan-to-value ratio as a percentage (e.g. 95 for 95%). Default: 95'),
    property_tax_rate: z.number().optional().describe('Annual property tax rate as a percentage (e.g. 1.8 for 1.8%). Default: 1.8'),
    insurance_rate: z.number().optional().describe('Annual homeowners insurance rate as a percentage (e.g. 0.5 for 0.5%). Default: 0.5'),
    max_dti: z.number().optional().describe('Maximum debt-to-income ratio as a percentage (e.g. 36 for 36%). Default: 36'),
    required_reserves: z.number().optional().describe('Number of months of mortgage payments required in reserves. Default: 6'),
  },
  async (params) => {
    try {
      const result = calculateAffordability(params)
      return {
        content: [{ type: 'text' as const, text: formatResult(result) }],
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Calculation failed'
      return {
        content: [{ type: 'text' as const, text: `Error: ${message}` }],
        isError: true,
      }
    }
  }
)

async function main() {
  const transport = new StdioServerTransport()
  await server.connect(transport)
}

main().catch((error) => {
  console.error('Server error:', error)
  process.exit(1)
})
