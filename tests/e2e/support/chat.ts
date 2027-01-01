import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { FrameLocator, Page } from '@playwright/test'
import { build } from 'esbuild'
import type { Asked } from './chat-page'

/**
 * A stand-in for a chat app. It asks the real server over HTTP, then shows the view the server names, in a
 * sandbox that blocks every outside address, as the MCP Apps rules ask of chat apps.
 */

const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'"

/** The colors Claude's own chat hands to views. */
const COLORS = {
  light: { '--color-background-primary': '#FFFFFF', '--color-background-secondary': '#F5F4ED', '--color-text-primary': '#141413', '--color-text-secondary': '#3D3D3A' },
  dark: { '--color-background-primary': '#30302E', '--color-background-secondary': '#262624', '--color-text-primary': '#FAF9F5', '--color-text-secondary': '#C2C0B6' },
}

export interface Options {
  theme?: 'light' | 'dark'
  /** Leave out the chat's colors, as a bare-bones chat app would. */
  plain?: boolean
  fullscreen?: boolean
  viewState?: Record<string, unknown>
  /** What this chat app can do. Default: everything. */
  capabilities?: Record<string, unknown>
  /** Change the server's answer before the view sees it. */
  edit?: (result: Record<string, unknown>) => Record<string, unknown> | null
}

const everything = { openLinks: {}, updateModelContext: { text: {} }, viewState: { maxBytes: 16_384 }, serverTools: {} }

export async function ask(base: string, tool: string, input: Record<string, unknown>) {
  const client = new Client({ name: 'stand-in', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } })
  await client.connect(new StreamableHTTPClientTransport(new URL('/api/mcp', base)))
  try {
    const about = (await client.listTools()).tools.find((t) => t.name === tool)
    const uri = (about?._meta?.ui as { resourceUri?: string } | undefined)?.resourceUri
    const [result, page] = await Promise.all([client.callTool({ name: tool, arguments: input }), uri ? client.readResource({ uri }) : null])
    return { result: result as Record<string, unknown>, html: page?.contents[0] && 'text' in page.contents[0] ? page.contents[0].text as string : null }
  } finally {
    await client.close()
  }
}

let script: Promise<string> | null = null
const chatScript = () => (script ??= build({
  entryPoints: [join(process.cwd(), 'tests/e2e/support/chat-page.ts')], bundle: true, write: false, format: 'iife', platform: 'browser', target: 'es2022', logLevel: 'warning',
}).then((r) => r.outputFiles[0].text))

/** Asks a question in the stand-in chat and returns the view that comes back. */
export async function openInChat(page: Page, base: string, tool: string, input: Record<string, unknown>, o: Options = {}) {
  const { result, html } = await ask(base, tool, input)
  if (!html) throw new Error(`${tool} has no view`)
  const theme = o.theme ?? 'light'
  await page.setContent(`<!doctype html><html style="color-scheme:${theme}"><body style="margin:0;padding:12px;background:${theme === 'dark' ? '#262624' : '#FAF9F5'}"><div id="chat"></div>`)
  await page.addScriptTag({ content: await chatScript() })
  await page.evaluate((m) => window.mount(m), {
    html: html.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${CSP}">`),
    input, result: o.edit ? o.edit(result) : result, capabilities: o.capabilities ?? everything,
    context: {
      theme, displayMode: 'inline', availableDisplayModes: o.fullscreen === false ? ['inline'] : ['inline', 'fullscreen'],
      ...(o.plain ? {} : { styles: { variables: COLORS[theme] } }), viewState: o.viewState ?? null,
    },
  })
  const view: FrameLocator = page.frameLocator('iframe[title=view]')
  return { view, result, asked: (): Promise<Asked> => page.evaluate(() => window.asked) }
}
