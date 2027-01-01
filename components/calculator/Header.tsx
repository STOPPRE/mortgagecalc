'use client'

import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { percent } from '@/engine'
import type { Market } from '@/server/market'
import { weekName } from './words'

interface Props {
  market: Market
  /** The buyer's numbers as they are now, the way an address has them after its #. */
  hash: string
  /** The address names a place from a link that isn't on the page: it is still loading, or it never came. */
  missing: boolean
  /** The page address with the buyer's current numbers in it. A promise while a place is on its way. */
  link: () => string | Promise<string>
  onStartOver: () => void
}

export function Header({ market, hash, missing, link, onStartOver }: Props) {
  /** The link that was copied, or false when the browser wouldn't. */
  const [copied, setCopied] = useState<string | false | null>(null)
  useEffect(() => {
    if (copied === null) return
    const wait = setTimeout(() => setCopied(null), 6_000)
    return () => clearTimeout(wait)
  }, [copied])
  // The address holds the buyer's numbers, so jumping down the page must not replace them.
  const toSources = (e: MouseEvent) => {
    const target = document.getElementById('sources')
    if (!target || e.metaKey || e.ctrlKey || e.shiftKey) return
    e.preventDefault()
    target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    target.focus({ preventScroll: true })
  }
  const presses = useRef(0)
  const copy = async () => {
    const press = ++presses.current
    const text = link()
    let done = true
    try {
      if (typeof text === 'string') await navigator.clipboard.writeText(text)
      // Safari copies nothing after a wait, unless it was promised during the click.
      else await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then((t) => new Blob([t], { type: 'text/plain' })) })])
    } catch {
      done = false
    }
    const address = await text
    // Safari gives up on a copy that waits as soon as there is another one, so only the last one counts.
    if (press === presses.current) setCopied(done && address)
  }

  return (
    <header className="mx-auto flex max-w-[84rem] flex-wrap items-center justify-between gap-x-8 px-4 pt-4 sm:px-8">
      <div className="py-1">
        <a className="link no-print -mb-2.5 -mt-4 flex min-h-11 w-fit items-center text-[0.9375rem] text-soft" href="/" data-testid="suite-home">FinCast calculators</a>
        <h1 className="text-xl font-medium">How much house can you afford?</h1>
        <p className="no-print text-[0.9375rem] text-soft">Change any underlined number, or drag the house.</p>
      </div>
      <div className="no-print flex flex-wrap items-center gap-x-4 text-[0.9375rem] min-[380px]:gap-x-5">
        <a className="link inline-flex min-h-11 items-center text-soft" href="#sources" onClick={toSources} data-testid="rate-label">
          <span className="hidden min-[380px]:inline">30-year rate</span><span className="min-[380px]:hidden">Rate</span>&nbsp;{percent(market.byTerm[30])}<span className="hidden sm:inline">, week of {weekName(market)}</span>
        </a>
        <button type="button" className="link min-h-11" onClick={copy} data-testid="copy-link">Copy link</button>
        <button type="button" className="link min-h-11" onClick={onStartOver} data-testid="start-over">Start over</button>
        <ThemeButton />
      </div>
      <p role="status" className="basis-full text-right text-sm text-soft empty:hidden">
        {copied && copied.endsWith(`#${hash}`) && (missing ? 'Copied. It opens with the link’s own place, which hasn’t loaded here.' : 'Copied. Anyone you send it to will see these numbers.')}
        {copied === false && 'This browser blocked copying. The address bar has the same link.'}
      </p>
    </header>
  )
}

function ThemeButton() {
  // Nothing is known until the page is in a browser, so the button starts out neutral.
  const [dark, setDark] = useState<boolean | null>(null)
  useEffect(() => {
    const look = () => setDark(document.documentElement.dataset.theme === 'dark')
    look()
    // It also changes with the device, as long as nobody chose here. See the script in app/(mortgage)/layout.tsx.
    const changes = new MutationObserver(look)
    changes.observe(document.documentElement, { attributeFilter: ['data-theme'] })
    return () => changes.disconnect()
  }, [])
  const flip = () => {
    const theme = dark ? 'light' : 'dark'
    document.documentElement.dataset.theme = theme
    // Private windows can refuse storage. The choice still holds until the device's setting changes.
    try { localStorage.setItem('theme', theme) } catch {}
  }
  return (
    <button type="button" className="-mr-2 grid h-11 w-11 place-items-center" onClick={flip} aria-label={dark ? 'Use light colors' : 'Use dark colors'} data-testid="theme">
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
        <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="M10 2a8 8 0 0 1 0 16Z" fill="currentColor" />
      </svg>
    </button>
  )
}
