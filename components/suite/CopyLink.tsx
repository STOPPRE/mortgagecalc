'use client'

import { useEffect, useState } from 'react'
import { CheckIcon, LinkIcon } from './Icons'

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // An older browser, or a page that isn't on https.
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    let copied = false
    try { copied = document.execCommand('copy') } catch {}
    area.remove()
    return copied
  }
}

/** Copies an address that opens the page with the same numbers in it. */
export function CopyLink({ getUrl }: { getUrl: () => string }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle')
  useEffect(() => {
    if (status === 'idle') return
    const timer = setTimeout(() => setStatus('idle'), 2600)
    return () => clearTimeout(timer)
  }, [status])
  return (
    <>
      <button type="button" className="button" onClick={async () => setStatus((await copyText(getUrl())) ? 'copied' : 'failed')} data-testid="copy-link">
        {status === 'copied' ? <CheckIcon /> : <LinkIcon />}
        <span>{status === 'copied' ? 'Link copied' : status === 'failed' ? 'Copy failed' : 'Copy link'}</span>
      </button>
      <span className="visually-hidden" role="status">
        {status === 'copied' ? 'A link with these numbers was copied.' : status === 'failed' ? 'The link could not be copied.' : ''}
      </span>
    </>
  )
}
