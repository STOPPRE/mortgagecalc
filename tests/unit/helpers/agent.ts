import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { DELETE, GET, POST } from '@/app/api/mcp/route'

/** A real MCP client talking to the real route, without a network in between. */
export async function connect() {
  const client = new Client({ name: 'test-agent', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } })
  const send = (url: string | URL, init?: RequestInit) => {
    const request = new Request(url, init)
    return Promise.resolve((request.method === 'GET' ? GET : request.method === 'DELETE' ? DELETE : POST)(request))
  }
  await client.connect(new StreamableHTTPClientTransport(new URL('http://test.local/api/mcp'), { fetch: send }))
  return client
}

export interface Answer {
  isError: boolean
  text: string
  // Tests read many shapes of answer; the client already checked each against the tool's own schema.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any
}

export async function ask(client: Client, name: string, input: Record<string, unknown>): Promise<Answer> {
  const r = await client.callTool({ name, arguments: input })
  const text = (r.content as { type: string; text?: string }[]).map((c) => c.text ?? '').join('\n')
  return { isError: r.isError === true, text, data: r.structuredContent }
}
