import { App, applyDocumentTheme, applyHostFonts, applyHostStyleVariables, type McpUiHostContext } from '@modelcontextprotocol/ext-apps'
import { createRoot } from 'react-dom/client'
import { SITE, VIEW_KEY, type Given, type Kept } from './contract'
import { View } from './View'

/** The page a chat app shows next to an answer. It runs the calculator itself, so moving a number needs no server. */

type Screen = { kind: 'waiting' } | { kind: 'ready'; given: Given; turn: number } | { kind: 'message'; text: string }

const app = new App({ name: 'home-affordability-view', version: '2.0.0' }, { availableDisplayModes: ['inline', 'fullscreen'] })
const root = createRoot(document.getElementById('root')!)

let screen: Screen = { kind: 'waiting' }
let host: McpUiHostContext = {}
/** Used where the chat app has no full screen: the card grows in place instead. */
let grown = false
let turn = 0

/** Takes on the chat's own theme, colors and type. */
function dress({ theme, styles }: McpUiHostContext) {
  if (theme) applyDocumentTheme(theme)
  if (styles?.variables) applyHostStyleVariables(styles.variables)
  if (styles?.css?.fonts) applyHostFonts(styles.css.fonts)
}

async function setFull(full: boolean) {
  if (host.availableDisplayModes?.includes('fullscreen')) {
    try {
      host = { ...host, displayMode: (await app.requestDisplayMode({ mode: full ? 'fullscreen' : 'inline' })).mode }
    } catch {
      grown = full
    }
  } else grown = full
  draw()
}

function settled(keep: Kept, text: string) {
  const can = app.getHostCapabilities()
  // Neither is needed for the view to work, so a refusal changes nothing on screen.
  if (can?.updateModelContext) app.updateModelContext({ content: [{ type: 'text', text }] }).catch(() => {})
  if (can?.viewState && !can.viewState.readOnly) app.setViewState({ ...keep }).catch(() => {})
}

/** What this view asked the chat app to keep, if that is what it is. */
function kept(state: Record<string, unknown> | null | undefined): Kept | null {
  if (typeof state?.numbers !== 'string') return null
  const { income, cash } = (state.unknown ?? {}) as Record<string, unknown>
  return { numbers: state.numbers, ...(income === true || cash === true ? { unknown: { income: income === true, cash: cash === true } } : {}) }
}

const open = (url: string) => { app.openLink({ url }).catch(() => {}) }
const openSite = (numbers: string) => open(`${SITE}/mortgage${numbers && `#${numbers}`}`)

function draw() {
  root.render(
    screen.kind === 'ready' ? (
      <View
        key={screen.turn} given={screen.given} saved={kept(host.viewState)} full={grown || host.displayMode === 'fullscreen'}
        onFull={setFull} onSettled={settled} onOpen={app.getHostCapabilities()?.openLinks ? openSite : null}
      />
    ) : (
      <main className="card"><p role="status" className="text-soft">{screen.kind === 'waiting' ? 'Working it out…' : screen.text}</p></main>
    ),
  )
}
const show = (next: Screen) => { screen = next; draw() }

app.ontoolresult = ({ _meta, isError, content }) => {
  const given = _meta?.[VIEW_KEY] as Given | undefined
  if (given) return show({ kind: 'ready', given, turn: ++turn })
  const said = content.find((c) => c.type === 'text')?.text
  show({ kind: 'message', text: isError && said ? said : 'The chart didn’t get its numbers. The written answer has everything.' })
}
app.ontoolcancelled = () => show({ kind: 'message', text: 'Stopped before there was an answer.' })
app.onhostcontextchanged = (next) => { dress(next); host = { ...host, ...next }; draw() }

// A view can't open pages by itself, so links go through the chat app.
document.addEventListener('click', (e) => {
  const link = (e.target as Element).closest?.('a[href^="http"]')
  if (!link) return
  e.preventDefault()
  open((link as HTMLAnchorElement).href)
})

applyDocumentTheme(matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
draw()
app.connect().then(() => {
  host = { ...app.getHostContext(), ...host }
  dress(host)
  draw()
}, () => show({ kind: 'message', text: 'This view only works inside a chat app.' }))
