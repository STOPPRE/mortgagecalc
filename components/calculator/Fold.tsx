'use client'

import { useLayoutEffect, useState, type ReactNode } from 'react'
import { OPENED } from '@/components/charts/use-width'

const KEY = 'fincast.mortgage.open'
const saved = (): string[] => {
  try { return JSON.parse(sessionStorage.getItem(KEY) ?? '[]') } catch { return [] }
}

/**
 * Whether a part of the page is open. It starts closed, and stays the way someone left it until the tab is closed. The script
 * in app/(mortgage)/layout.tsx lists the open ones in `data-open`, so that they are there from the first paint: what was
 * open may be typed in before the page's own script is here.
 */
export function useOpen(id: string): [open: boolean, flip: () => void] {
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => { if (saved().includes(id)) setOpen(true) }, [id])
  useLayoutEffect(() => { if (open) dispatchEvent(new Event(OPENED)) }, [open])
  const flip = () => {
    const now = [...saved().filter((o) => o !== id), ...(open ? [] : [id])]
    setOpen(!open)
    document.documentElement.dataset.open = now.join(' ')
    // Private windows and chat apps can refuse storage.
    try { sessionStorage.setItem(KEY, JSON.stringify(now)) } catch {}
  }
  return [open, flip]
}

interface OpenerProps {
  id: string
  name: string
  /** What is inside, in a few words. */
  hint: string
  open: boolean
  onFlip: () => void
}

/** The line that opens a part. What it opens comes right after it: paper shows that open and leaves this out. */
export const Opener = ({ id, name, hint, open, onFlip }: OpenerProps) => (
  <button type="button" className="opener group flex min-h-16 w-full items-center gap-4 border-y border-rule py-3 text-left" aria-expanded={open} onClick={onFlip} data-testid={`${id}-toggle`}>
    <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-5 gap-y-0.5">
      <span className="opener-name">{name}</span>
      <span className="text-[0.9375rem] leading-snug text-soft">{hint}</span>
    </span>
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden className="shrink-0 text-accent">
      <path d={open ? 'M2 9H16' : 'M2 9H16M9 2V16'} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  </button>
)

/** A part of the page that opens when someone asks for it. It is there all along, so printing has it too. */
export function Fold({ id, name, hint, children }: Pick<OpenerProps, 'id' | 'name' | 'hint'> & { children: ReactNode }) {
  const [open, flip] = useOpen(id)
  return (
    <div>
      <Opener {...{ id, name, hint, open }} onFlip={flip} />
      <div className={`pb-4 pt-8 ${open ? '' : 'hidden'}`} data-fold={id}>{children}</div>
    </div>
  )
}
