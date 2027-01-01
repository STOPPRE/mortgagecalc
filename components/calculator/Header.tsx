'use client'

import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { LinkIcon } from '@/components/suite/Icons'
import { Masthead } from '@/components/suite/Masthead'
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
    <>
      <Masthead
        here="mortgage" ownLayout
        tagline={(
          <a className="link no-print inline-flex min-h-11 items-center whitespace-nowrap text-[0.8125rem] text-soft" href="#sources" onClick={toSources} data-testid="rate-label">
            <span className="hidden min-[380px]:inline">30-year rate</span><span className="min-[380px]:hidden">Rate</span>&nbsp;{percent(market.byTerm[30])}<span className="hidden sm:inline">, week of {weekName(market)}</span>
          </a>
        )}
      >
        <button type="button" className="button text no-print whitespace-nowrap" onClick={onStartOver} data-testid="start-over">Start over</button>
        <button type="button" className="button no-print whitespace-nowrap" onClick={copy} data-testid="copy-link"><span className="hidden min-[480px]:contents"><LinkIcon /></span><span>Copy<span className="max-[379px]:sr-only"> link</span></span></button>
      </Masthead>
      <p role="status" className="pt-2 text-right text-sm text-soft empty:hidden">
        {copied && copied.endsWith(`#${hash}`) && (missing ? 'Copied. It opens with the link’s own place, which hasn’t loaded here.' : 'Copied. Anyone you send it to will see these numbers.')}
        {copied === false && 'This browser blocked copying. The address bar has the same link.'}
      </p>
    </>
  )
}
