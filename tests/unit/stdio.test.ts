import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ask } from './helpers/agent'

/** The local MCP server, bundled and started the way Claude Code or Claude Desktop would. */
describe('the bundled stdio server', () => {
  const dir = mkdtempSync(join(tmpdir(), 'afford-mcp-'))
  const client = new Client({ name: 'test-desktop', version: '1.0.0' })

  beforeAll(async () => {
    const { bundle } = await import('../../scripts/build-mcp.mjs')
    await bundle(join(dir, 'index.mjs'))
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(dir, 'index.mjs')], cwd: dir, stderr: 'ignore' }))
  })
  afterAll(async () => {
    await client.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('runs from one file, away from the project, with every tool', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(['compare_scenarios', 'compare_start_ages', 'estimate_affordability', 'evaluate_home', 'find_affordable_places', 'get_housing_market_data', 'plan_loan_payoff', 'project_growth', 'project_loan'])
  })

  it('answers with the place data it carries inside', async () => {
    const { data, text, isError } = await ask(client, 'estimate_affordability', { annual_income_usd: 110_000, cash_available_usd: 60_000, monthly_debts_usd: 500, location: 'Austin, TX', interest_rate_percent: 6.5 })
    expect(isError).toBe(false)
    expect(text).toContain('Highest price in Austin, TX')
    expect(data.max_price_usd).toBeGreaterThan(300_000)
    // It looks up this week's rates. With no network it falls back after six seconds, so leave room for that.
  })

  it('is built in a folder with a space in its name too', () => {
    // It used to say nothing and build nothing there. A copy of the scripts, with a small stand-in for the server.
    const project = mkdtempSync(join(tmpdir(), 'my projects '))
    const here = fileURLToPath(new URL('../../', import.meta.url))
    try {
      cpSync(join(here, 'scripts/lib'), join(project, 'scripts/lib'), { recursive: true })
      cpSync(join(here, 'scripts/build-mcp.mjs'), join(project, 'scripts/build-mcp.mjs'))
      symlinkSync(join(here, 'node_modules'), join(project, 'node_modules'))
      mkdirSync(join(project, 'mcp'))
      writeFileSync(join(project, 'mcp/stdio.ts'), "import { word } from '@/mcp/word'\nconsole.log(word)\n")
      writeFileSync(join(project, 'mcp/word.ts'), "export const word: string = 'started'\n")
      const run = (file: string) => execFileSync(process.execPath, [join(project, file)], { encoding: 'utf8' }).trim()
      expect(run('scripts/build-mcp.mjs')).toBe('Built mcp-server/dist/index.js')
      expect(run('mcp-server/dist/index.js')).toBe('started')
    } finally {
      unlinkSync(join(project, 'node_modules'))
      rmSync(project, { recursive: true, force: true })
    }
  })
})
