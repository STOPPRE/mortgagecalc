import { createMcpHandler, originValidationResponse } from '@modelcontextprotocol/server'
import { createServer } from '@/mcp/server'
import { SITE } from '@/mcp/view/contract'
import { door } from '@/server/access'

/** The MCP server over HTTP, for people on the list (server/access/). It only does math on public data. */
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const handler = createMcpHandler(createServer)

/** Hosts whose web pages may call this. Agents and servers send no Origin and are always let through. */
const ORIGINS = [new URL(SITE).hostname, 'claude.ai', 'claude.com', 'chatgpt.com', 'localhost', '127.0.0.1']

/** Far more than any call needs. */
const MOST_BYTES = 256 * 1024
/** Newer versions of MCP have no lists of calls. An old client may send a few at once, but a long list could ask for the whole view again and again. */
const MOST_CALLS = 10

const refuse = (status: number, message: string) => Response.json({ jsonrpc: '2.0', id: null, error: { code: -32600, message } }, { status })

/** The body, or null when it is too long. */
async function read(request: Request): Promise<string | null> {
  const parts: Uint8Array[] = []
  let size = 0
  const from = request.body?.getReader()
  for (let next = await from?.read(); next && !next.done; next = await from!.read()) {
    size += next.value.length
    if (size > MOST_BYTES) return from!.cancel().then(() => null)
    parts.push(next.value)
  }
  return Buffer.concat(parts).toString('utf8')
}

function calls(body: string): number {
  try {
    const sent: unknown = JSON.parse(body)
    return Array.isArray(sent) ? sent.length : 1
  } catch {
    return 1
  }
}

async function serve(request: Request): Promise<Response> {
  const stranger = originValidationResponse(request, ORIGINS)
  if (stranger) return stranger
  const guard = await door()
  if (guard === 'closed') return refuse(503, 'Sign-in isn’t set up on this server, so nobody can use it yet.')
  const authInfo = guard === 'open' ? undefined : await guard.access.check(request)
  if (authInfo instanceof Response) return authInfo
  if (request.method !== 'POST') return handler.fetch(request, { authInfo })
  const body = await read(request)
  if (body === null) return refuse(413, 'The request is too large.')
  if (calls(body) > MOST_CALLS) return refuse(400, `Send at most ${MOST_CALLS} calls at once.`)
  return handler.fetch(new Request(request, { body }), { authInfo })
}

export { serve as GET, serve as POST, serve as DELETE }
