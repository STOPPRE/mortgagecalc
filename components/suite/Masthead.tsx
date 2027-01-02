import Link from 'next/link'
import type { ReactNode } from 'react'
import { CALCULATORS, type CalculatorId } from './calculators'
import { ThemeButton } from './ThemeButton'

interface Props {
  here?: CalculatorId
  /** A few words, or a link, at the end of the menu. */
  tagline: ReactNode
  /** This page has a layout of its own, so every other page is loaded as a new one. */
  ownLayout?: boolean
  children?: ReactNode
}

/** The top of every page: the name, which leads home, the calculators, and what this page lets you do. */
export function Masthead({ here, tagline, ownLayout: apart = false, children }: Props) {
  const home = { className: 'wordmark', href: '/', 'aria-label': 'FinCast, home', 'data-testid': 'suite-home', children: 'FinCast' }
  return (
    <header className="site-header">
      <div className="masthead">
        {apart ? <a {...home} /> : <Link {...home} />}
        <div className="masthead-tools">
          {children}
          <ThemeButton />
        </div>
      </div>
      <div className="edition">
        <nav className="suite-nav" aria-label="Calculators">
          {CALCULATORS.map(({ id, name, href, ownLayout, accent }) => {
            const props = { href, 'data-accent': accent, 'aria-current': id === here ? ('page' as const) : undefined }
            return apart || ownLayout ? <a key={id} {...props}>{name}</a> : <Link key={id} {...props}>{name}</Link>
          })}
        </nav>
        {typeof tagline === 'string' ? <p className="tagline">{tagline}</p> : tagline}
      </div>
    </header>
  )
}
