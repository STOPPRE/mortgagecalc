'use client'

import { useEffect, useState } from 'react'
import { MoonIcon, SunIcon } from './Icons'

/** The script in app/(suite)/layout.tsx picks the theme before the first paint. CSS shows the icon that fits it. */
export function ThemeButton() {
  // Nothing is known until the page is in a browser, so the name starts out neutral.
  const [dark, setDark] = useState<boolean | null>(null)
  useEffect(() => {
    const look = () => setDark(document.documentElement.dataset.theme === 'dark')
    look()
    // It also changes with the device, as long as nobody chose here.
    const changes = new MutationObserver(look)
    changes.observe(document.documentElement, { attributeFilter: ['data-theme'] })
    return () => changes.disconnect()
  }, [])
  const flip = () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = theme
    // Private windows can refuse storage. The choice then lasts for this visit.
    try { localStorage.setItem('theme', theme) } catch {}
  }
  const label = dark === null ? 'Switch between light and dark' : dark ? 'Switch to the light theme' : 'Switch to the dark theme'
  return (
    <button type="button" className="button icon-only" onClick={flip} aria-label={label} data-testid="theme">
      <span className="when-dark"><SunIcon /></span>
      <span className="when-light"><MoonIcon /></span>
    </button>
  )
}
