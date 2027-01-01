import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge'

/** Runs in the browser: the part of a chat app that shows a view and answers its requests. */

export interface Mount {
  html: string
  input: Record<string, unknown>
  /** Null means the answer never comes, so the waiting state stays. */
  result: Record<string, unknown> | null
  context: Record<string, unknown>
  capabilities: Record<string, unknown>
}
/** Everything the view asked the chat app to do, in order. */
export interface Asked { told: string[]; saved: unknown[]; links: string[]; modes: string[]; heights: number[] }

declare global {
  interface Window { mount: (m: Mount) => Promise<void>; asked: Asked; bridge: AppBridge }
}

window.mount = async ({ html, input, result, context, capabilities }) => {
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.title = 'view'
  frame.style.cssText = 'display:block;width:100%;height:120px;border:0'
  document.getElementById('chat')!.replaceChildren(frame)
  const asked: Asked = window.asked = { told: [], saved: [], links: [], modes: [], heights: [] }
  const bridge = window.bridge = new AppBridge(null, { name: 'stand-in', version: '1.0.0' }, capabilities, { hostContext: context })
  bridge.onupdatemodelcontext = async ({ content }) => { asked.told.push(content?.map((c) => (c.type === 'text' ? c.text : '')).join('') ?? ''); return {} }
  bridge.onsetviewstate = async ({ state }) => { asked.saved.push(state); return {} }
  bridge.onopenlink = async ({ url }) => { asked.links.push(url); return {} }
  bridge.onrequestdisplaymode = async ({ mode }) => { asked.modes.push(mode); return { mode } }
  bridge.onsizechange = ({ height }) => { if (height) { asked.heights.push(height); frame.style.height = `${height}px` } }
  bridge.oninitialized = () => {
    void bridge.sendToolInput({ arguments: input })
    if (result) void bridge.sendToolResult(result as Parameters<AppBridge['sendToolResult']>[0])
  }
  await bridge.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!))
  frame.srcdoc = html
}
